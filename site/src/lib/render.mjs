import { randomUUID } from 'node:crypto';
import sanitizeHtml from 'sanitize-html';
import { createHighlighter, bundledLanguages, bundledLanguagesAlias } from 'shiki';
import { createMarkdown, escapeHtml, langLabel } from '../shared/markdown.js';

// 原先的 vitesse 配色太淡：浅色下六成多字符对比度不足 4.5:1，读起来像没高亮。
// 换成辨识度高的 GitHub 配色；test/render.test.mjs 会按站点代码块底色校验对比度。
export const CODE_THEMES = { light: 'github-light-default', dark: 'github-dark-default' };

// GitHub 浅色主题按纯白底设计，放到 --paper-2 上注释、关键字、函数名略低于 4.5:1，换成同色相深一档
const CODE_COLOR_REPLACEMENTS = {
  'github-light-default': { '#6e7781': '#59636e', '#cf222e': '#bc1f2b', '#8250df': '#7340d0' },
};

const LANG_ALIASES = { ps: 'powershell', pwsh: 'powershell', text: null, txt: null, plaintext: null, plain: null };

function resolveLang(lang) {
  if (!lang) return null;
  if (lang in LANG_ALIASES) return LANG_ALIASES[lang];
  if (lang in bundledLanguages || lang in (bundledLanguagesAlias || {})) return lang;
  return null;
}

/** 预扫描所有文章用到的代码语言，一次性加载，避免渲染时异步。 */
export function collectLangs(sources) {
  const langs = new Set();
  const re = /^[ \t]{0,3}(?:`{3,}|~{3,})[ \t]*([\w+#.-]+)/gm;
  for (const src of sources) for (const m of src.matchAll(re)) {
    const id = resolveLang(m[1].toLowerCase());
    if (id) langs.add(id);
  }
  return [...langs];
}

const SANITIZE = {
  allowedTags: [
    'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'p', 'br', 'hr', 'blockquote', 'ul', 'ol', 'li', 'strong', 'em', 'b', 'i', 'u', 's',
    'del', 'ins', 'mark', 'small', 'sub', 'sup', 'kbd', 'abbr', 'code', 'pre', 'a', 'img', 'figure', 'figcaption',
    'table', 'thead', 'tbody', 'tfoot', 'tr', 'th', 'td', 'caption', 'colgroup', 'col', 'div', 'span', 'section',
    'details', 'summary', 'dl', 'dt', 'dd', 'picture', 'source',
  ],
  allowedAttributes: {
    '*': ['id', 'title', 'lang', 'dir'],
    a: ['href', 'name', 'target', 'rel', 'class', 'aria-hidden', 'tabindex'],
    img: ['src', 'alt', 'width', 'height', 'loading', 'decoding'],
    th: ['align', 'style', 'colspan', 'rowspan', 'scope'],
    td: ['align', 'style', 'colspan', 'rowspan'],
    ol: ['start', 'reversed', 'class'],
    li: ['value', 'class'],
    pre: ['data-hl'],
    code: ['class'],
    div: ['class'],
    section: ['class'],
    sup: ['class'],
    hr: ['class'],
    figure: ['class', 'data-lang'],
    details: ['open'],
    source: ['srcset', 'media', 'type'],
    col: ['span'],
  },
  allowedClasses: {
    a: ['footnote-backref', 'h-anchor'],
    div: ['table-wrap'],
    section: ['footnotes'],
    ol: ['footnotes-list'],
    li: ['footnote-item'],
    sup: ['footnote-ref'],
    hr: ['footnotes-sep'],
    figure: ['code'],
    code: [/^language-[\w+#-]+$/],
  },
  allowedStyles: {
    th: { 'text-align': [/^(left|right|center)$/] },
    td: { 'text-align': [/^(left|right|center)$/] },
  },
  allowedSchemes: ['http', 'https', 'mailto'],
  allowedSchemesByTag: { img: ['http', 'https'], source: ['http', 'https'] },
  allowProtocolRelative: false,
  transformTags: {
    a: (tagName, attribs) => {
      // 正文里手写的 target=_blank 也要补上 noopener，防止反向标签页劫持
      if (attribs.target === '_blank') attribs.rel = 'noopener noreferrer';
      else delete attribs.target;
      return { tagName, attribs };
    },
  },
};

export function sanitize(html) {
  return sanitizeHtml(html, SANITIZE);
}

/**
 * 构建期渲染器：markdown-it（与写作预览同一套规则）+ Shiki 高亮 + sanitize-html 白名单清洗。
 * 代码块先输出占位符，清洗后再填回高亮结果——Shiki 只输出转义过的文本与内联样式变量，可直接信任。
 */
export async function createRenderer({ langs = [], resolveUrl } = {}) {
  const highlighter = await createHighlighter({ themes: Object.values(CODE_THEMES), langs });
  const loaded = new Set(highlighter.getLoadedLanguages());

  const highlight = (code, lang, env) => {
    const id = resolveLang(lang);
    const source = code.replace(/\n$/, '');
    const inner = highlighter.codeToHtml(source, {
      lang: id && loaded.has(id) ? id : 'text',
      themes: CODE_THEMES,
      colorReplacements: CODE_COLOR_REPLACEMENTS,
      defaultColor: false,
    });
    const label = langLabel(lang);
    env.codeBlocks ??= [];
    env.codeNonce ??= randomUUID();
    const idx = env.codeBlocks.push(`<figure class="code"${label ? ` data-lang="${escapeHtml(label)}"` : ''}>${inner}</figure>`) - 1;
    return `<pre data-hl="${env.codeNonce}-${idx}"></pre>\n`;
  };

  const md = createMarkdown({ highlight, resolveUrl });

  /** tokens 由调用方 parse 并做过标题/日期行处理后传入 */
  function renderTokens(tokens, env) {
    const dirty = md.renderer.render(tokens, md.options, env);
    const clean = sanitize(dirty);
    // 占位符带每次渲染随机生成的 nonce，正文里手写的同名标签无法冒充；残留的 data-hl 一并去掉
    const nonce = env.codeNonce;
    const filled = nonce
      ? clean.replace(new RegExp(`<pre data-hl="${nonce}-(\\d+)"></pre>`, 'g'), (_, i) => env.codeBlocks[Number(i)] ?? '')
      : clean;
    return filled.replace(/<pre data-hl="[^"]*">/g, '<pre>');
  }

  return { md, renderTokens };
}
