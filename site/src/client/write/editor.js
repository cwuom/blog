import DOMPurify from 'dompurify';
import { createMarkdown, countWords, readingMinutes, extractText, escapeHtml } from '../../shared/markdown.js';
import { composeMarkdown, splitFrontmatter, splitTitle } from '../../shared/frontmatter.js';
import { isSafeRepoPath, relativeRepoPath, resolveRepoPath, slugify, titleToFilename } from '../../shared/slug.js';
import { encodePath } from './api.js';
import { commitFiles, ConflictError, loadFile } from './publish.js';
import { prepareImage } from './images.js';
import { h, clear, fmtTime, openDialog } from './ui.js';

const PURIFY = {
  FORBID_TAGS: ['style', 'form', 'input', 'button', 'textarea', 'select', 'iframe', 'object', 'embed', 'script'],
  FORBID_ATTR: ['style'],
  ADD_ATTR: ['target'],
  ALLOWED_URI_REGEXP: /^(?:(?:https?|mailto|blob):|[^a-z]|[a-z+.-]+(?:[^a-z+.\-:]|$))/i,
};

DOMPurify.addHook('afterSanitizeAttributes', (node) => {
  if (node.tagName === 'A' && node.getAttribute('target') === '_blank') node.setAttribute('rel', 'noopener noreferrer');
});

const RESERVED_NAMES = new Set(['readme.md', 'license.md', 'changelog.md']);

function validateFilename(name) {
  if (!name) return '请填写文件名。';
  if (!/\.md$/i.test(name)) return '文件名需要以 .md 结尾。';
  if (!isSafeRepoPath(name)) return '文件名里不能有 ..、开头的点、反斜杠或空的目录名。';
  if (name.includes('/') && !name.startsWith('posts/')) return '文章只能放在仓库根目录或 posts/ 目录下。';
  if (RESERVED_NAMES.has(name.split('/').pop().toLowerCase())) return '这个文件名是保留的，换一个吧。';
  return '';
}

export function mountEditor(root, { cfg, session, onLock, storage, images }) {
  const scope = `${cfg.owner}/${cfg.repo}`;
  // 每篇文章一份草稿（新文章共用一份），多个标签页编辑不同文章时互不覆盖
  const DRAFT_PREFIX = `writer.draft.v2:${scope}:`;
  const draftKey = () => DRAFT_PREFIX + (state.mode === 'edit' ? `edit:${state.path}` : 'new');
  const state = {
    mode: 'new',
    path: '',
    baseSha: null,
    fm: {},
    fmHadTitle: false,
    bodyHadH1: true,
    filenameTouched: false,
    // 待上传的图片由外层持有：锁定再解锁后仍然在，发布时一并上传
    images: images || new Map(),
    dirty: false,
  };
  let posts = [];

  // ---------- 界面 ----------
  const status = h('p', { class: 'w-status', role: 'status', 'aria-live': 'polite' });
  const docSelect = h('select', { class: 'w-doc', 'aria-label': '选择要写的文章' });
  const exp = session.user.expiresAt ? Math.ceil((new Date(session.user.expiresAt) - Date.now()) / 86400000) : null;
  const userBox = h(
    'div',
    { class: 'w-user' },
    session.user.avatar ? h('img', { src: session.user.avatar, alt: '', width: 24, height: 24, referrerpolicy: 'no-referrer' }) : null,
    h('span', { class: 'w-user-name', text: session.user.login }),
    exp != null ? h('span', { class: `w-user-exp${exp <= 7 ? ' is-soon' : ''}`, text: exp > 0 ? `令牌 ${exp} 天后过期` : '令牌今天过期' }) : null,
    h('button', { type: 'button', class: 'w-btn w-btn-quiet', text: '锁定', onclick: () => onLock() }),
  );

  const title = h('input', { class: 'w-title', type: 'text', placeholder: '标题', 'aria-label': '标题', maxlength: '200' });
  const filename = h('input', { id: 'f-name', type: 'text', spellcheck: 'false', autocomplete: 'off' });
  const slugInput = h('input', { id: 'f-slug', type: 'text', spellcheck: 'false', autocomplete: 'off', placeholder: '留空则由文件名生成' });
  const tags = h('input', { id: 'f-tags', type: 'text', placeholder: '用逗号分隔，例如：AI, 工程' });
  const summary = h('textarea', { id: 'f-sum', rows: '2', placeholder: '留空则自动取正文开头' });
  const draft = h('input', { id: 'f-draft', type: 'checkbox' });
  const urlPreview = h('code', { class: 'w-url' });
  const filenameHint = h('small', { class: 'w-field-hint' });
  const more = h(
    'details',
    { class: 'w-more' },
    h('summary', { text: '文件名、网址、标签与摘要' }),
    h('div', { class: 'w-fields' },
      h('div', { class: 'w-field' }, h('label', { for: 'f-name', text: '文件名' }), filename, filenameHint),
      h('div', { class: 'w-field' }, h('label', { for: 'f-slug', text: '网址' }), slugInput, h('small', { class: 'w-field-hint' }, '发布后的地址：', urlPreview)),
      h('div', { class: 'w-field' }, h('label', { for: 'f-tags', text: '标签' }), tags),
      h('div', { class: 'w-field w-field-wide' }, h('label', { for: 'f-sum', text: '摘要' }), summary),
      h('label', { class: 'w-check' }, draft, '草稿：提交到仓库，但不在博客上显示（仓库公开时任何人仍能在 GitHub 上看到）'),
    ),
  );

  const editor = h('textarea', {
    class: 'w-editor',
    spellcheck: 'false',
    'aria-label': '正文（Markdown）',
    placeholder: '从这里开始写。支持 Markdown，可以直接粘贴或拖入图片。',
  });
  const preview = h('div', { class: 'w-preview prose', 'aria-label': '预览', tabindex: '0' });
  const panes = h('div', { class: 'w-panes', 'data-view': window.matchMedia('(min-width: 960px)').matches ? 'split' : 'write' }, editor, preview);
  const fileInput = h('input', { type: 'file', accept: 'image/png,image/jpeg,image/gif,image/webp,image/avif', multiple: true, hidden: true });

  const count = h('span', { class: 'w-count' });
  const message = h('input', { class: 'w-message', type: 'text', 'aria-label': '提交说明', maxlength: '200' });
  const publishBtn = h('button', { type: 'button', class: 'w-btn w-btn-primary w-publish', text: '发布' });

  function tool(label, keys, fn) {
    return h('button', { type: 'button', class: 'w-tool', title: keys ? `${label}（${keys}）` : label, 'aria-label': label, text: label, onclick: fn });
  }
  const mod = /Mac|iPhone|iPad/.test(navigator.platform || '') ? '⌘' : 'Ctrl+';
  const viewBtns = ['write', 'split', 'preview'].map((v) =>
    h('button', {
      type: 'button',
      class: 'w-view',
      'data-v': v,
      'aria-pressed': String(panes.getAttribute('data-view') === v),
      text: { write: '写作', split: '分栏', preview: '预览' }[v],
      onclick: () => setView(v),
    }),
  );
  const toolbar = h(
    'div',
    { class: 'w-toolbar', role: 'toolbar', 'aria-label': '格式' },
    tool('粗体', `${mod}B`, () => wrap('**', '**', '粗体')),
    tool('斜体', `${mod}I`, () => wrap('*', '*', '斜体')),
    tool('标题', null, () => prefixLines('## ')),
    tool('链接', `${mod}K`, () => wrap('[', '](https://)', '链接文字')),
    tool('代码', null, () => codeAction()),
    tool('引用', null, () => prefixLines('> ')),
    tool('列表', null, () => prefixLines('- ')),
    tool('图片', null, () => fileInput.click()),
    h('span', { class: 'w-toolbar-gap' }),
    h('div', { class: 'w-views', role: 'group', 'aria-label': '视图' }, viewBtns),
  );

  const shell = h(
    'div',
    { class: 'w-shell' },
    h('header', { class: 'w-top' }, h('a', { class: 'w-back', href: cfg.base, text: '返回博客' }), docSelect, status, userBox),
    h('div', { class: 'w-head' }, title, more),
    toolbar,
    panes,
    h('footer', { class: 'w-bottom' }, count, message, publishBtn),
    fileInput,
  );
  root.appendChild(shell);

  // ---------- 预览 ----------
  const md = createMarkdown({
    resolveUrl(url, kind) {
      if (!url || url.startsWith('#') || /^[a-z][a-z0-9+.-]*:/i.test(url)) {
        return /^https?:/i.test(url) && kind === 'link' ? { href: url, external: true } : null;
      }
      const clean = url.split(/[?#]/)[0];
      let decoded = clean;
      try {
        decoded = decodeURIComponent(clean);
      } catch (e) {
        /* 保持原样 */
      }
      const repoPath = decoded.startsWith('/') ? decoded.slice(1) : resolveRepoPath(currentPath() || 'post.md', decoded);
      if (!repoPath) return null;
      const pending = state.images.get(repoPath);
      if (pending) return { href: pending.url };
      return { href: cfg.base + encodePath(repoPath) };
    },
  });

  let previewTimer = null;
  function renderPreview() {
    clearTimeout(previewTimer);
    previewTimer = setTimeout(() => {
      const env = {};
      const tokens = md.parse(editor.value, env);
      const html = md.renderer.render(tokens, md.options, env);
      const heading = title.value.trim() ? `<h1 class="w-preview-title">${escapeHtml(title.value.trim())}</h1>` : '';
      preview.innerHTML = DOMPurify.sanitize(heading + html, PURIFY);
      const { prose, code } = extractText(tokens);
      const words = countWords(prose).total;
      count.textContent = `${words.toLocaleString('zh-CN')} 字，约 ${readingMinutes(prose, code)} 分钟`;
    }, 120);
  }

  // ---------- 状态 ----------
  function currentPath() {
    return state.mode === 'edit' ? state.path : filename.value.trim();
  }

  function setStatus(text, tone) {
    status.textContent = text;
    status.setAttribute('data-tone', tone || '');
  }

  function updateMeta() {
    if (state.mode === 'new' && !state.filenameTouched) filename.value = titleToFilename(title.value);
    const base = (currentPath().split('/').pop() || '').replace(/\.md$/i, '');
    const slug = slugify(slugInput.value || base);
    urlPreview.textContent = slug ? `${cfg.base}posts/${slug}/` : '（填写标题后生成）';
    filename.readOnly = state.mode === 'edit';
    filenameHint.textContent = state.mode === 'edit' ? '编辑已有文章时不能改文件名（改名会丢失原有的发布时间与评论关联）。' : '保存在仓库根目录。默认由标题生成。';
    message.placeholder = defaultMessage();
    publishBtn.textContent = state.mode === 'edit' ? '更新' : '发布';
  }

  function defaultMessage() {
    const t = title.value.trim() || '未命名';
    return state.mode === 'edit' ? `docs(post): 更新《${t}》` : `docs(post): 发布《${t}》`;
  }

  function snapshot() {
    return {
      mode: state.mode,
      path: state.path,
      baseSha: state.baseSha,
      fm: state.fm,
      fmHadTitle: state.fmHadTitle,
      bodyHadH1: state.bodyHadH1,
      filenameTouched: state.filenameTouched,
      title: title.value,
      filename: filename.value,
      slug: slugInput.value,
      tags: tags.value,
      summary: summary.value,
      draft: draft.checked,
      body: editor.value,
      message: message.value,
      savedAt: new Date().toISOString(),
    };
  }

  function apply(s) {
    state.mode = s.mode === 'edit' ? 'edit' : 'new';
    state.path = s.path || '';
    state.baseSha = s.baseSha || null;
    state.fm = s.fm && typeof s.fm === 'object' ? s.fm : {};
    state.fmHadTitle = Boolean(s.fmHadTitle);
    state.bodyHadH1 = s.bodyHadH1 !== false;
    state.filenameTouched = Boolean(s.filenameTouched);
    title.value = s.title || '';
    filename.value = s.filename || '';
    slugInput.value = s.slug || '';
    tags.value = s.tags || '';
    summary.value = s.summary || '';
    draft.checked = Boolean(s.draft);
    editor.value = s.body || '';
    message.value = s.message || '';
    docSelect.value = state.mode === 'edit' ? state.path : '';
    updateMeta();
    renderPreview();
  }

  let saveTimer = null;
  function saveNow() {
    clearTimeout(saveTimer);
    if (!state.dirty) return true;
    try {
      storage.setItem(draftKey(), JSON.stringify(snapshot()));
      return true;
    } catch (e) {
      return false;
    }
  }

  function markDirty() {
    state.dirty = true;
    clearTimeout(saveTimer);
    saveTimer = setTimeout(() => {
      if (saveNow()) setStatus(`草稿已保存在本机 ${fmtTime()}`);
      else setStatus('草稿没能保存在本机（浏览器存储不可用），关闭页面前请先发布或复制内容', 'warn');
    }, 600);
  }

  function readDraft(key) {
    try {
      const d = JSON.parse(storage.getItem(key) || 'null');
      return d && (d.body || d.title) ? d : null;
    } catch (e) {
      return null;
    }
  }

  function clearDraft() {
    clearTimeout(saveTimer);
    try {
      storage.removeItem(draftKey());
    } catch (e) {
      /* 忽略 */
    }
    state.dirty = false;
  }

  /** 最近保存的一份草稿，用于打开写作页时恢复 */
  function latestDraft() {
    let best = null;
    try {
      for (let i = 0; i < storage.length; i++) {
        const k = storage.key(i);
        if (!k || !k.startsWith(DRAFT_PREFIX)) continue;
        const d = readDraft(k);
        if (d && (!best || d.savedAt > best.savedAt)) best = d;
      }
    } catch (e) {
      return null;
    }
    return best;
  }

  function newDoc() {
    saveNow();
    state.mode = 'new';
    const d = readDraft(draftKey());
    apply(d || { mode: 'new' });
    state.dirty = Boolean(d);
    setStatus(d ? `已恢复新文章草稿（${fmtTime(new Date(d.savedAt))} 保存）` : '新文章');
    title.focus();
  }

  async function openDoc(path) {
    saveNow();
    setStatus(`正在从 GitHub 读取 ${path}……`);
    try {
      const { sha, text } = await loadFile(session.client, path, cfg.branch);
      const { data, body } = splitFrontmatter(text);
      const { title: h1, rest } = splitTitle(body);
      const fm = { ...data };
      const fmTitle = typeof fm.title === 'string' ? fm.title : '';
      const s = {
        mode: 'edit',
        path,
        baseSha: sha,
        fm,
        fmHadTitle: Boolean(fmTitle),
        title: h1 || fmTitle,
        filename: path,
        slug: fm.slug || '',
        tags: Array.isArray(fm.tags) ? fm.tags.join(', ') : fm.tags || '',
        summary: fm.summary || fm.description || '',
        draft: fm.draft === true,
        body: h1 ? rest : body,
        bodyHadH1: Boolean(h1),
      };
      for (const k of ['title', 'slug', 'tags', 'summary', 'description', 'draft']) delete fm[k];
      // 本机有这篇文章未发布的修改：基于同一版本就恢复，远端已变则以远端为准并提示
      const local = readDraft(DRAFT_PREFIX + `edit:${path}`);
      if (local && local.baseSha === sha) {
        apply(local);
        state.dirty = true;
        setStatus(`已恢复这篇文章在本机未发布的修改（${fmtTime(new Date(local.savedAt))} 保存）`);
        return;
      }
      apply(s);
      if (local) {
        clearDraft();
        setStatus('GitHub 上的版本比本机草稿新，已载入最新版本并丢弃旧草稿', 'warn');
      } else {
        state.dirty = false;
        setStatus(`已打开 ${path}`);
      }
    } catch (e) {
      setStatus(e.message || String(e), 'error');
      docSelect.value = state.mode === 'edit' ? state.path : '';
    }
  }

  // ---------- 编辑操作 ----------
  function insert(text, selStart, selEnd) {
    editor.focus();
    const start = editor.selectionStart;
    const end = editor.selectionEnd;
    // execCommand 能保留撤销栈；不支持时退回 setRangeText
    let ok = false;
    try {
      ok = document.execCommand('insertText', false, text);
    } catch (e) {
      ok = false;
    }
    if (!ok) editor.setRangeText(text, start, end, 'end');
    if (selStart != null) editor.setSelectionRange(start + selStart, start + (selEnd != null ? selEnd : selStart));
    onBodyInput();
  }

  function wrap(before, after, placeholder) {
    const sel = editor.value.slice(editor.selectionStart, editor.selectionEnd) || placeholder;
    insert(before + sel + after, before.length, before.length + sel.length);
  }

  function prefixLines(prefix) {
    const v = editor.value;
    const lineStart = v.lastIndexOf('\n', editor.selectionStart - 1) + 1;
    let lineEnd = v.indexOf('\n', editor.selectionEnd);
    if (lineEnd === -1) lineEnd = v.length;
    editor.setSelectionRange(lineStart, lineEnd);
    const block = v.slice(lineStart, lineEnd);
    const out = block
      .split('\n')
      .map((l) => (l.startsWith(prefix) ? l.slice(prefix.length) : prefix + l))
      .join('\n');
    insert(out, 0, out.length);
  }

  function codeAction() {
    const sel = editor.value.slice(editor.selectionStart, editor.selectionEnd);
    if (sel.includes('\n') || !sel) {
      const body = sel || '代码';
      insert(`\n\`\`\`\n${body}\n\`\`\`\n`, 5, 5 + body.length);
    } else wrap('`', '`', '代码');
  }

  async function addImages(files) {
    const list = Array.prototype.filter.call(files, (f) => f && f.size >= 0);
    if (!list.length) return;
    if (state.mode === 'new' && !filename.value.trim()) {
      setStatus('先填写标题，再插入图片（图片路径相对于文章文件）。', 'warn');
      return;
    }
    for (const f of list) {
      try {
        const img = await prepareImage(f, { imageDir: cfg.imageDir });
        if (!state.images.has(img.path)) state.images.set(img.path, img);
        else URL.revokeObjectURL(img.url);
        const rel = relativeRepoPath(currentPath(), img.path);
        insert(`![${img.alt}](${encodeURI(rel)})\n`);
        setStatus(`已加入图片 ${img.alt}，发布时一起上传`);
      } catch (e) {
        setStatus(e.message || String(e), 'error');
      }
    }
  }

  function onBodyInput() {
    markDirty();
    renderPreview();
  }

  function setView(v) {
    panes.setAttribute('data-view', v);
    viewBtns.forEach((b) => b.setAttribute('aria-pressed', String(b.getAttribute('data-v') === v)));
  }

  // ---------- 发布 ----------
  function buildFile() {
    const t = title.value.trim();
    if (!t) throw new Error('请填写标题。');
    if (!editor.value.trim()) throw new Error('正文是空的。');
    const path = currentPath();
    const fnErr = validateFilename(path);
    if (fnErr) throw new Error(fnErr);
    const data = { ...state.fm };
    if (state.fmHadTitle) data.title = t;
    const slug = slugInput.value.trim();
    if (slug) data.slug = slug;
    const tagList = tags.value.split(/[,，]/).map((x) => x.trim()).filter(Boolean);
    if (tagList.length) data.tags = tagList;
    if (summary.value.trim()) data.summary = summary.value.trim();
    if (draft.checked) data.draft = true;
    // 原文用一级标题写标题就保持一级标题；只在 frontmatter 里写标题的文章保持原样
    const writeH1 = !state.fmHadTitle || state.bodyHadH1;
    const body = writeH1 ? `# ${t}\n\n${editor.value.replace(/^\s+/, '')}` : editor.value;
    const text = composeMarkdown(data, body);
    const images = [...state.images.values()].filter((img) => {
      const rel = relativeRepoPath(path, img.path);
      return editor.value.includes(rel) || editor.value.includes(encodeURI(rel));
    });
    return { path, text, images, title: t, writeH1 };
  }

  function confirmPublish() {
    let file;
    try {
      file = buildFile();
    } catch (e) {
      setStatus(e.message, 'error');
      return;
    }
    const msg = message.value.trim() || defaultMessage();
    const list = h('ul', { class: 'w-files' },
      h('li', null, h('span', { class: 'w-file-op', text: state.mode === 'edit' ? '修改' : '新增' }), h('code', { text: file.path })),
      file.images.map((img) => h('li', null, h('span', { class: 'w-file-op', text: '图片' }), h('code', { text: img.path }), h('small', { text: `${Math.ceil(img.size / 1024)} KB` }))),
    );
    const progress = h('p', { class: 'w-progress', role: 'status', 'aria-live': 'polite' });
    const ok = h('button', { type: 'button', class: 'w-btn w-btn-primary', text: state.mode === 'edit' ? '确认更新' : '确认发布', 'data-autofocus': true });
    const cancel = h('button', { type: 'button', class: 'w-btn w-btn-quiet', text: '取消' });
    const dlg = openDialog({
      title: state.mode === 'edit' ? '更新文章' : '发布文章',
      body: [h('p', null, '将以 ', h('strong', { text: session.user.login }), ' 的身份提交到 ', h('code', { text: `${scope}@${cfg.branch}` }), '：'), list, h('p', { class: 'w-hint' }, '提交说明：', h('code', { text: msg })), progress],
      actions: [cancel, ok],
    });
    cancel.addEventListener('click', () => dlg.close());
    ok.addEventListener('click', async () => {
      ok.disabled = true;
      cancel.disabled = true;
      dlg.setBusy(true);
      try {
        const files = [{ path: file.path, text: file.text }, ...file.images.map((img) => ({ path: img.path, base64: img.base64, sha: img.sha }))];
        const expect = [{ path: file.path, sha: state.mode === 'edit' ? state.baseSha : null }];
        const res = await commitFiles(session.client, {
          branch: cfg.branch,
          files,
          message: msg,
          expect,
          imageDir: cfg.imageDir,
          onStep: (s) => {
            progress.textContent = `${s}……`;
          },
        });
        clearDraft();
        const mdBlob = res.blobs.find((b) => b.path === file.path);
        for (const img of file.images) {
          URL.revokeObjectURL(img.url);
          state.images.delete(img.path);
        }
        state.mode = 'edit';
        state.path = file.path;
        state.baseSha = mdBlob ? mdBlob.sha : null;
        state.bodyHadH1 = file.writeH1;
        message.value = '';
        state.dirty = false;
        updateMeta();
        await refreshPosts(file.path);
        dlg.setBusy(false);
        dlg.close();
        showPublished(res, file);
      } catch (e) {
        dlg.setBusy(false);
        cancel.disabled = false;
        if (e instanceof ConflictError) {
          progress.textContent = '';
          const hint = e.path !== file.path ? '请删掉这张图片后重新插入。' : state.mode === 'edit' ? '为避免覆盖，请先复制你的修改，然后重新打开这篇文章。' : '请换一个文件名。';
          progress.appendChild(h('span', { class: 'w-error', text: `${e.message}${hint}` }));
        } else {
          progress.textContent = '';
          progress.appendChild(h('span', { class: 'w-error', text: e.message || String(e) }));
          ok.disabled = false;
          ok.textContent = '重试';
        }
      }
    });
  }

  function showPublished(res, file) {
    const base = (file.path.split('/').pop() || '').replace(/\.md$/i, '');
    const postUrl = `${cfg.base}posts/${encodePath(slugify(slugInput.value || base))}/`;
    const live = h('p', { class: 'w-progress', role: 'status', 'aria-live': 'polite' });
    const actions = [h('a', { class: 'w-btn w-btn-quiet', href: res.url, target: '_blank', rel: 'noopener noreferrer', text: '查看提交' })];
    const dlg = openDialog({
      title: '已提交到 GitHub',
      body: [h('p', null, '提交 ', h('code', { text: res.sha.slice(0, 7) }), ` 已推送到 ${cfg.branch}。`), live],
      actions,
    });
    setStatus(`已发布 ${fmtTime()}`, 'ok');
    const linkToPost = () => {
      const a = h('a', { class: 'w-btn w-btn-primary', href: postUrl, text: '打开文章' });
      dlg.panel.querySelector('.w-dialog-actions').appendChild(a);
      a.focus();
    };
    if (cfg.dev) {
      live.textContent = '正在同步本地预览……';
      fetch('/__dev/sync', { method: 'POST', credentials: 'same-origin' })
        .then((r) => {
          live.textContent = r.ok ? '本地预览已更新。' : '本地预览同步失败，可以手动运行 npm run sync。';
          if (r.ok) linkToPost();
        })
        .catch(() => {
          live.textContent = '本地预览同步失败，可以手动运行 npm run sync。';
        });
      return;
    }
    // 线上：轮询 build.json，等 GitHub Actions 部署出包含这次提交的版本
    live.textContent = 'GitHub Actions 正在构建，通常一两分钟后上线……';
    const started = Date.now();
    const poll = () => {
      if (!document.body.contains(dlg.layer)) return;
      fetch(`${cfg.base}build.json?t=${Date.now()}`, { cache: 'no-store' })
        .then((r) => (r.ok ? r.json() : null))
        .then((b) => {
          if (b && b.sha === res.sha) {
            live.textContent = '已上线。';
            linkToPost();
          } else if (Date.now() - started > 10 * 60000) {
            live.textContent = '部署时间比平时长，可以到仓库的 Actions 页面查看进度。';
          } else setTimeout(poll, 8000);
        })
        .catch(() => setTimeout(poll, 8000));
    };
    setTimeout(poll, 8000);
  }

  async function refreshPosts(select) {
    try {
      const r = await fetch(`${cfg.base}posts.json`, { cache: 'no-store', credentials: 'same-origin' });
      posts = r.ok ? await r.json() : [];
    } catch (e) {
      posts = [];
    }
    if (select && !posts.some((p) => p.path === select)) posts.unshift({ path: select, title: title.value.trim() || select });
    clear(docSelect);
    docSelect.appendChild(h('option', { value: '', text: '新文章' }));
    if (posts.length) {
      docSelect.appendChild(h('optgroup', { label: '编辑已有文章' }, posts.map((p) => h('option', { value: p.path, text: p.draft ? `${p.title}（草稿）` : p.title }))));
    }
    docSelect.value = state.mode === 'edit' ? state.path : '';
  }

  // ---------- 事件 ----------
  title.addEventListener('input', () => {
    updateMeta();
    markDirty();
    renderPreview();
  });
  filename.addEventListener('input', () => {
    state.filenameTouched = true;
    updateMeta();
    markDirty();
  });
  [slugInput, tags, summary, message].forEach((el) => el.addEventListener('input', () => {
    updateMeta();
    markDirty();
  }));
  draft.addEventListener('change', markDirty);
  editor.addEventListener('input', onBodyInput);
  editor.addEventListener('paste', (e) => {
    const files = e.clipboardData && e.clipboardData.files;
    if (files && files.length) {
      e.preventDefault();
      addImages(files);
    }
  });
  editor.addEventListener('dragover', (e) => {
    if (e.dataTransfer && Array.prototype.some.call(e.dataTransfer.types || [], (t) => t === 'Files')) e.preventDefault();
  });
  editor.addEventListener('drop', (e) => {
    if (e.dataTransfer && e.dataTransfer.files.length) {
      e.preventDefault();
      addImages(e.dataTransfer.files);
    }
  });
  fileInput.addEventListener('change', () => {
    addImages(fileInput.files);
    fileInput.value = '';
  });
  editor.addEventListener('scroll', () => {
    if (panes.getAttribute('data-view') !== 'split') return;
    const ratio = editor.scrollTop / Math.max(1, editor.scrollHeight - editor.clientHeight);
    preview.scrollTop = ratio * (preview.scrollHeight - preview.clientHeight);
  });
  docSelect.addEventListener('change', () => {
    const v = docSelect.value;
    if (v) openDoc(v);
    else newDoc();
  });
  publishBtn.addEventListener('click', confirmPublish);

  const onKey = (e) => {
    const m = e.metaKey || e.ctrlKey;
    if (!m) return;
    const k = e.key.toLowerCase();
    if (k === 's') {
      e.preventDefault();
      markDirty();
    } else if (k === 'enter') {
      e.preventDefault();
      confirmPublish();
    } else if (document.activeElement === editor && (k === 'b' || k === 'i' || k === 'k')) {
      e.preventDefault();
      if (k === 'b') wrap('**', '**', '粗体');
      else if (k === 'i') wrap('*', '*', '斜体');
      else wrap('[', '](https://)', '链接文字');
    }
  };
  document.addEventListener('keydown', onKey);
  const onBeforeUnload = (e) => {
    if (state.images.size) {
      e.preventDefault();
      e.returnValue = '';
    }
  };
  window.addEventListener('beforeunload', onBeforeUnload);

  // ---------- 启动 ----------
  const restored = latestDraft();
  refreshPosts().then(() => {
    if (restored && (restored.body || restored.title)) {
      apply(restored);
      state.dirty = true;
      setStatus(`已恢复本机草稿（${fmtTime(new Date(restored.savedAt))} 保存）`);
    } else {
      apply({ mode: 'new' });
      setStatus('新文章');
    }
    title.focus();
  });

  return function unmount() {
    saveNow();
    document.removeEventListener('keydown', onKey);
    window.removeEventListener('beforeunload', onBeforeUnload);
    clear(root);
  };
}
