import { h, clear, fmtDateTime } from './ui.js';
import { checkPassphrase, checkTokenFormat, forgetRecord, loadRecord, openToken, safeStorage, saveRecord, sealToken } from './vault.js';
import { createClient, verifyToken } from './api.js';
import { mountEditor } from './editor.js';

const root = document.getElementById('writer');

function boot() {
  if (!root) return;
  // GitHub Pages 无法下发 frame-ancestors / X-Frame-Options，只能在脚本里拒绝被嵌入，防止点击劫持
  if (window.top !== window.self) {
    root.textContent = '出于安全考虑，写作页不能在其他页面的框架里打开。';
    return;
  }
  if (!window.isSecureContext || !window.crypto || !window.crypto.subtle) {
    root.textContent = '写作页需要在 HTTPS（或本机 localhost）下打开。';
    return;
  }

  const cfg = JSON.parse(root.getAttribute('data-config'));
  const scope = `${cfg.owner}/${cfg.repo}`;
  const storage = safeStorage();
  // 待上传图片只在内存里，挂在会话外层，锁定后重新解锁还能继续发布
  const images = new Map();
  const session = { token: null, client: null, user: null };
  let idleTimer = null;
  let unmountEditor = null;
  let failures = 0;
  let lockedUntil = 0;

  const tokenUrl = (() => {
    const q = new URLSearchParams({
      name: `${cfg.repo}-writer`.slice(0, 40),
      description: `博客写作页发布文章用。Repository access 请选择 Only select repositories → ${scope}`,
      target_name: cfg.owner,
      expires_in: String(cfg.tokenDays || 30),
      contents: 'write',
    });
    return `https://github.com/settings/personal-access-tokens/new?${q}`;
  })();

  function lock(message) {
    session.token = null;
    session.client = null;
    session.user = null;
    clearTimeout(idleTimer);
    ['pointerdown', 'keydown', 'wheel', 'touchstart'].forEach((ev) => window.removeEventListener(ev, touch, true));
    if (unmountEditor) unmountEditor();
    unmountEditor = null;
    renderLock(message);
  }

  function touch() {
    clearTimeout(idleTimer);
    idleTimer = setTimeout(() => lock(`闲置超过 ${cfg.idleLockMinutes} 分钟，已自动锁定并清除内存中的令牌。草稿还在。`), cfg.idleLockMinutes * 60000);
  }

  async function startSession(token, user) {
    session.token = token;
    session.user = user;
    session.client = createClient({ token, owner: cfg.owner, repo: cfg.repo });
    failures = 0;
    ['pointerdown', 'keydown', 'wheel', 'touchstart'].forEach((ev) => window.addEventListener(ev, touch, { capture: true, passive: true }));
    touch();
    clear(root);
    unmountEditor = mountEditor(root, { cfg, session, onLock: () => lock('已锁定，内存中的令牌已清除。'), storage, images });
  }

  function shell(...children) {
    clear(root);
    const card = h('section', { class: 'w-gate', 'aria-labelledby': 'gate-title' }, h('a', { class: 'w-gate-back', href: cfg.base, text: '返回博客' }), h('h1', { id: 'gate-title', class: 'w-gate-title', text: '写作' }), children);
    root.appendChild(card);
    return card;
  }

  function errorLine() {
    return h('p', { class: 'w-error', role: 'alert', hidden: true });
  }

  function showError(el, msg) {
    el.textContent = msg;
    el.hidden = !msg;
  }

  function renderSetup(message) {
    const err = errorLine();
    const token = h('input', { id: 'tok', type: 'password', autocomplete: 'off', spellcheck: 'false', autocapitalize: 'off', placeholder: 'github_pat_…', required: true });
    const remember = h('input', { id: 'rem', type: 'checkbox' });
    const pass1 = h('input', { id: 'p1', type: 'password', autocomplete: 'new-password', minlength: '10' });
    const pass2 = h('input', { id: 'p2', type: 'password', autocomplete: 'new-password', minlength: '10' });
    const passBox = h('div', { class: 'w-pass', hidden: true }, h('label', { for: 'p1', text: '设置口令（至少 10 个字符）' }), pass1, h('label', { for: 'p2', text: '再输一次' }), pass2, h('p', { class: 'w-hint', text: '令牌会用这个口令加密后保存在本机浏览器里。口令不会上传，也无法找回。' }));
    remember.addEventListener('change', () => {
      passBox.hidden = !remember.checked;
    });
    const submit = h('button', { type: 'submit', class: 'w-btn w-btn-primary', text: '验证并开始写作' });

    const form = h(
      'form',
      { class: 'w-form', novalidate: true },
      h('ol', { class: 'w-steps' },
        h('li', null,
          h('p', null, h('a', { href: tokenUrl, target: '_blank', rel: 'noopener noreferrer', text: '在 GitHub 创建令牌' }), '（权限已预填，只有 Contents 读写）。'),
          h('p', { class: 'w-hint' }, 'Repository access 请选 Only select repositories，只勾选 ', h('code', { text: scope }), '。有效期越短越好，过期后再来创建一个。'),
        ),
        h('li', null, h('label', { for: 'tok', text: '粘贴令牌' }), token),
        h('li', null, h('label', { class: 'w-check' }, remember, '在这台设备上记住（用口令加密保存）'), passBox),
      ),
      err,
      submit,
    );

    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      const t = token.value.trim();
      const fmtErr = checkTokenFormat(t);
      if (fmtErr) return showError(err, fmtErr);
      if (remember.checked) {
        const pErr = checkPassphrase(pass1.value, pass2.value);
        if (pErr) return showError(err, pErr);
      }
      showError(err, '');
      submit.disabled = true;
      submit.textContent = '正在验证……';
      try {
        const user = await verifyToken(createClient({ token: t, owner: cfg.owner, repo: cfg.repo }), cfg);
        if (remember.checked) {
          submit.textContent = '正在加密保存……';
          const sealed = await sealToken(t, pass1.value, { scope, login: user.login });
          try {
            saveRecord(storage, sealed);
          } catch (se) {
            throw new Error('无法把令牌保存在本机（浏览器禁用了存储或空间已满）。取消勾选“记住”可以只在本次使用。');
          }
        }
        token.value = '';
        pass1.value = '';
        pass2.value = '';
        await startSession(t, user);
      } catch (ex) {
        showError(err, ex.message || String(ex));
        submit.disabled = false;
        submit.textContent = '验证并开始写作';
      }
    });

    shell(
      message ? h('p', { class: 'w-notice', role: 'status', text: message }) : null,
      h('p', { class: 'w-lede' }, '在这里写的文章会直接提交到 ', h('a', { href: `https://github.com/${scope}`, text: scope }), '，随后由 GitHub Actions 发布。发布需要一个只能访问这个仓库的 GitHub 令牌。'),
      form,
      h('details', { class: 'w-safety' },
        h('summary', { text: '令牌怎么保管' }),
        h('ul', null,
          h('li', { text: '默认只保存在当前页面的内存里，关闭或刷新页面即失效；闲置一段时间也会自动清除。' }),
          h('li', { text: '选择“记住”时，令牌用 PBKDF2（60 万次）派生的 AES-256-GCM 密钥加密后存在本机，口令不离开浏览器。' }),
          h('li', { text: '页面只允许连接 api.github.com，不加载任何第三方脚本，也不会把令牌发给本站或其他地方。' }),
          h('li', { text: '只接受细粒度令牌，并校验它属于站点作者本人。用完可以在 GitHub 设置里随时撤销。' }),
        ),
      ),
    );
    token.focus();
  }

  function renderUnlock(record, message) {
    const err = errorLine();
    const pass = h('input', { id: 'pp', type: 'password', autocomplete: 'current-password', required: true });
    const submit = h('button', { type: 'submit', class: 'w-btn w-btn-primary', text: '解锁' });
    const form = h('form', { class: 'w-form', novalidate: true }, h('label', { for: 'pp', text: '口令' }), pass, err, submit);
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      if (Date.now() < lockedUntil) {
        return showError(err, `尝试次数过多，请 ${Math.ceil((lockedUntil - Date.now()) / 1000)} 秒后再试。`);
      }
      submit.disabled = true;
      submit.textContent = '正在解密……';
      try {
        const t = await openToken(record, pass.value);
        submit.textContent = '正在验证……';
        const user = await verifyToken(createClient({ token: t, owner: cfg.owner, repo: cfg.repo }), cfg);
        pass.value = '';
        await startSession(t, user);
      } catch (ex) {
        failures++;
        // 连续失败后逐步延长等待时间，降低在本机猜口令的速度
        if (failures >= 3) lockedUntil = Date.now() + Math.min(300, 5 * 2 ** (failures - 3)) * 1000;
        const msg = ex.status === 401 ? '保存的令牌已经失效（过期或被撤销），请忘记它并创建新令牌。' : ex.message || String(ex);
        showError(err, msg);
        submit.disabled = false;
        submit.textContent = '解锁';
        pass.select();
      }
    });
    shell(
      message ? h('p', { class: 'w-notice', role: 'status', text: message }) : null,
      h('p', { class: 'w-lede' }, `这台设备上保存了 ${record.login} 的加密令牌（${fmtDateTime(record.savedAt)} 保存）。输入口令即可继续。`),
      form,
      h('div', { class: 'w-alt' },
        h('button', { type: 'button', class: 'w-btn w-btn-quiet', text: '改用新令牌', onclick: () => renderSetup() }),
        h('button', {
          type: 'button',
          class: 'w-btn w-btn-quiet w-btn-danger',
          text: '忘记这台设备上的令牌',
          onclick: () => {
            if (window.confirm('确定删除本机保存的加密令牌吗？GitHub 上的令牌本身不会被撤销，如不再使用请到 GitHub 设置中撤销。')) {
              forgetRecord(storage);
              renderSetup('已删除本机保存的令牌。');
            }
          },
        }),
      ),
    );
    pass.focus();
  }

  function renderLock(message) {
    const record = loadRecord(storage, scope);
    if (record) renderUnlock(record, message);
    else renderSetup(message);
  }

  renderLock();
}

boot();
