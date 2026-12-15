import MarkdownIt from 'markdown-it';
import footnote from 'markdown-it-footnote';
import { headingSlug } from './slug.js';

export function escapeHtml(s) {
  return String(s ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function inlineText(token) {
  if (!token) return '';
  if (!token.children) return token.content || '';
  return token.children
    .map((c) => (c.type === 'text' || c.type === 'code_inline' ? c.content : c.type === 'softbreak' || c.type === 'hardbreak' ? ' ' : ''))
    .join('')
    .trim();
}

const LANG_NAMES = {
  powershell: 'PowerShell', ps1: 'PowerShell', cmd: 'CMD', bat: 'Batch', batch: 'Batch', sh: 'Shell', bash: 'Bash', zsh: 'Zsh',
  shell: 'Shell', console: 'Console', js: 'JavaScript', javascript: 'JavaScript', ts: 'TypeScript', typescript: 'TypeScript',
  json: 'JSON', yaml: 'YAML', yml: 'YAML', kotlin: 'Kotlin', kt: 'Kotlin', java: 'Java', python: 'Python', py: 'Python',
  rust: 'Rust', go: 'Go', c: 'C', cpp: 'C++', 'c++': 'C++', csharp: 'C#', cs: 'C#', html: 'HTML', css: 'CSS', sql: 'SQL',
  diff: 'Diff', toml: 'TOML', xml: 'XML', swift: 'Swift', dart: 'Dart', md: 'Markdown', markdown: 'Markdown', ini: 'INI',
  asm: 'Assembly', nasm: 'Assembly', smali: 'Smali', lua: 'Lua', php: 'PHP', ruby: 'Ruby', rb: 'Ruby',
};

export function langLabel(lang) {
  if (!lang || lang === 'text' || lang === 'plaintext' || lang === 'txt') return '';
  return LANG_NAMES[lang] || lang.charAt(0).toUpperCase() + lang.slice(1);
}

/**
 * 创建 markdown-it 实例。构建与写作预览共用同一套规则，所见即所得。
 * - highlight(code, lang, env) 返回代码块 HTML；缺省时输出转义后的纯文本
 * - resolveUrl(url, kind, env) 改写相对链接/图片；返回 { href, external } 或 null
 */
export function createMarkdown({ highlight, resolveUrl } = {}) {
  const md = new MarkdownIt({ html: true, linkify: true, typographer: false });
  md.use(footnote);

  md.core.ruler.push('heading_ids', (state) => {
    // 预留站点自身用到的 id，避免正文标题与页面结构撞名
    const used = new Set(['main', 'comments', 'toc', 'top']);
    const tokens = state.tokens;
    for (let i = 0; i < tokens.length; i++) {
      const t = tokens[i];
      if (t.type !== 'heading_open') continue;
      const text = inlineText(tokens[i + 1]);
      const base = headingSlug(text);
      let id = base;
      for (let n = 1; used.has(id); n++) id = `${base}-${n}`;
      used.add(id);
      t.attrSet('id', id);
      t.meta = { ...(t.meta || {}), text };
    }
  });

  md.core.ruler.push('rewrite_urls', (state) => {
    for (const block of state.tokens) {
      if (block.type !== 'inline' || !block.children) continue;
      for (const t of block.children) {
        if (t.type === 'link_open') {
          const r = resolveUrl?.(t.attrGet('href') || '', 'link', state.env);
          if (r?.href != null) t.attrSet('href', r.href);
          if (r?.external) {
            t.attrSet('target', '_blank');
            t.attrSet('rel', 'noopener noreferrer');
          }
        } else if (t.type === 'image') {
          const r = resolveUrl?.(t.attrGet('src') || '', 'image', state.env);
          if (r?.href != null) t.attrSet('src', r.href);
          t.attrSet('loading', 'lazy');
          t.attrSet('decoding', 'async');
        }
      }
    }
  });

  md.renderer.rules.fence = (tokens, idx, _opts, env) => {
    const t = tokens[idx];
    const lang = (t.info || '').trim().split(/\s+/)[0].toLowerCase();
    if (highlight) return highlight(t.content, lang, env);
    const label = langLabel(lang);
    return `<figure class="code"${label ? ` data-lang="${escapeHtml(label)}"` : ''}><pre><code>${escapeHtml(t.content)}</code></pre></figure>\n`;
  };

  md.renderer.rules.table_open = () => '<div class="table-wrap"><table>\n';
  md.renderer.rules.table_close = () => '</table></div>\n';

  const defaultHeadingClose = (tokens, idx, opts, _env, self) => self.renderToken(tokens, idx, opts);
  md.renderer.rules.heading_close = (tokens, idx, opts, env, self) => {
    const open = tokens[idx - 2];
    const id = open?.attrGet('id');
    if (id && /^h[2-4]$/.test(open.tag)) {
      return `<a class="h-anchor" href="#${escapeHtml(id)}" aria-hidden="true" tabindex="-1">#</a></${open.tag}>\n`;
    }
    return defaultHeadingClose(tokens, idx, opts, env, self);
  };

  return md;
}

const DATE_LINE = /^(?:(?:发表|发布|写|更新)于\s*[:：]?\s*)?\d{4}\s*[-/.年]\s*\d{1,2}\s*[-/.月]\s*\d{1,2}\s*日?$/;
const SKIP_SUMMARY = /^[【\[(（].{0,8}[】\])）]$/;

/** 移除开头的一级标题与紧随其后的纯日期行（页面元信息里已经展示了日期）。 */
export function stripLeadingTitle(tokens) {
  let title = '';
  if (tokens[0]?.type === 'heading_open' && tokens[0].tag === 'h1') {
    title = inlineText(tokens[1]);
    tokens.splice(0, 3);
  }
  if (tokens[0]?.type === 'paragraph_open' && DATE_LINE.test(inlineText(tokens[1]))) {
    tokens.splice(0, 3);
  }
  return title;
}

/** 摘要：跳过“【导语】”一类短标签，累积段落到足够长度后截断。 */
export function extractSummary(tokens, max = 140) {
  let acc = '';
  let depthInList = 0;
  for (let i = 0; i < tokens.length; i++) {
    const t = tokens[i];
    if (t.type === 'bullet_list_open' || t.type === 'ordered_list_open') depthInList++;
    if (t.type === 'bullet_list_close' || t.type === 'ordered_list_close') depthInList--;
    if (t.type === 'heading_open' && acc) break;
    if (t.type !== 'inline' || depthInList) continue;
    if (tokens[i - 1]?.type !== 'paragraph_open') continue;
    const text = inlineText(t).replace(/\s+/g, ' ');
    if (!text || SKIP_SUMMARY.test(text) || DATE_LINE.test(text)) continue;
    // 中文句末标点后直接接续，避免出现多余空格
    acc = acc ? acc + (/[\u3000-\u303f\uff00-\uffef]$/.test(acc) ? '' : ' ') + text : text;
    if ([...acc].length >= 80) break;
  }
  const chars = [...acc];
  if (chars.length <= max) return acc;
  const cut = chars.slice(0, max).join('');
  const lastStop = Math.max(cut.lastIndexOf('。'), cut.lastIndexOf('！'), cut.lastIndexOf('？'), cut.lastIndexOf('. '));
  return lastStop > max * 0.6 ? cut.slice(0, lastStop + 1) : `${cut}…`;
}

export function extractHeadings(tokens) {
  const out = [];
  for (const t of tokens) {
    if (t.type === 'heading_open' && (t.tag === 'h2' || t.tag === 'h3')) {
      out.push({ level: Number(t.tag[1]), id: t.attrGet('id'), text: t.meta?.text || '' });
    }
  }
  return out;
}

/** 纯文本（用于搜索与字数统计），代码单独返回。 */
export function extractText(tokens) {
  const prose = [];
  const code = [];
  for (const t of tokens) {
    if (t.type === 'inline') prose.push(inlineText(t));
    else if (t.type === 'fence' || t.type === 'code_block') code.push(t.content);
  }
  return { prose: prose.join('\n'), code: code.join('\n') };
}

const CJK_RE = /[㐀-䶿一-鿿豈-﫿぀-ヿ가-힯]/g;
const WORD_RE = /[A-Za-z0-9]+(?:['’.-][A-Za-z0-9]+)*/g;

export function countWords(prose) {
  const cjk = (prose.match(CJK_RE) || []).length;
  const words = (prose.replace(CJK_RE, ' ').match(WORD_RE) || []).length;
  return { cjk, words, total: cjk + words };
}

/** 阅读时长（分钟）：中文约 400 字/分钟，英文约 220 词/分钟，代码按行粗估。 */
export function readingMinutes(prose, code = '') {
  const { cjk, words } = countWords(prose);
  const codeLines = code ? code.split('\n').filter((l) => l.trim()).length : 0;
  return Math.max(1, Math.round(cjk / 400 + words / 220 + codeLines / 40));
}
