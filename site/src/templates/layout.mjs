import { html, raw } from '../lib/html.mjs';
import { fullDateTime, longDate } from '../lib/dates.mjs';

export const icons = {
  search: raw('<svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true" focusable="false"><circle cx="10.5" cy="10.5" r="6.5" fill="none" stroke="currentColor" stroke-width="1.8"/><path d="m15.5 15.5 5 5" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg>'),
  theme: raw('<svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true" focusable="false"><circle cx="12" cy="12" r="8" fill="none" stroke="currentColor" stroke-width="1.8"/><path d="M12 4a8 8 0 0 1 0 16Z" fill="currentColor"/></svg>'),
  github: raw('<svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true" focusable="false"><path fill="currentColor" d="M8 0C3.58 0 0 3.58 0 8c0 3.54 2.29 6.53 5.47 7.59.4.07.55-.17.55-.38 0-.19-.01-.82-.01-1.49-2.01.37-2.53-.49-2.69-.94-.09-.23-.48-.94-.82-1.13-.28-.15-.68-.52-.01-.53.63-.01 1.08.58 1.23.82.72 1.21 1.87.87 2.33.66.07-.52.28-.87.51-1.07-1.78-.2-3.64-.89-3.64-3.95 0-.87.31-1.59.82-2.15-.08-.2-.36-1.02.08-2.12 0 0 .67-.21 2.2.82.64-.18 1.32-.27 2-.27.68 0 1.36.09 2 .27 1.53-1.04 2.2-.82 2.2-.82.44 1.1.16 1.92.08 2.12.51.56.82 1.27.82 2.15 0 3.07-1.87 3.75-3.65 3.95.29.25.54.73.54 1.48 0 1.07-.01 1.93-.01 2.2 0 .21.15.46.55.38A8.013 8.013 0 0 0 16 8c0-4.42-3.58-8-8-8Z"/></svg>'),
  feed: raw('<svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true" focusable="false"><path d="M5 5a14 14 0 0 1 14 14M5 11a8 8 0 0 1 8 8" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/><circle cx="6" cy="18" r="1.6" fill="currentColor"/></svg>'),
  pen: raw('<svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true" focusable="false"><path d="M4 20h4L19 9l-4-4L4 16v4Z" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"/><path d="m13.5 6.5 4 4" stroke="currentColor" stroke-width="1.8"/></svg>'),
};

export function avatar(site, size, cls = '') {
  if (site.avatarUrl) {
    return html`<img class="${cls}" src="${site.avatarUrl}" width="${size}" height="${size}" alt="" decoding="async">`;
  }
  return html`<span class="${cls} avatar-fallback" aria-hidden="true">${(site.title || '?').slice(0, 1)}</span>`;
}

function head(site, page) {
  const canonical = `${site.url}/${page.path}`;
  const desc = page.description || site.description;
  const title = page.title ? `${page.title} | ${site.title}` : site.title;
  const csp = page.writer ? site.csp.writer : site.csp.public;
  return html`<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<meta http-equiv="Content-Security-Policy" content="${csp}">
<meta name="referrer" content="${page.writer ? 'no-referrer' : 'strict-origin-when-cross-origin'}">
<title>${title}</title>
<meta name="description" content="${desc}">
${page.noindex ? html`<meta name="robots" content="noindex, nofollow">` : html`<link rel="canonical" href="${canonical}">`}
<meta name="color-scheme" content="light dark">
<meta name="theme-color" media="(prefers-color-scheme: light)" content="#f2f3ef">
<meta name="theme-color" media="(prefers-color-scheme: dark)" content="#16181d">
${site.avatarUrl ? html`<link rel="icon" href="${site.avatarUrl}"><link rel="apple-touch-icon" href="${site.avatarUrl}">` : ''}
<link rel="alternate" type="application/atom+xml" title="${site.title}" href="${site.base}feed.xml">
<meta property="og:site_name" content="${site.title}">
<meta property="og:title" content="${page.title || site.title}">
<meta property="og:description" content="${desc}">
<meta property="og:type" content="${page.article ? 'article' : 'website'}">
<meta property="og:url" content="${canonical}">
<meta property="og:locale" content="zh_CN">
${site.avatarAbsUrl ? html`<meta property="og:image" content="${site.avatarAbsUrl}">` : ''}
${page.article ? html`<meta property="article:published_time" content="${page.article.published}"><meta property="article:modified_time" content="${page.article.updated}">${page.article.tags.map((t) => html`<meta property="article:tag" content="${t}">`)}` : ''}
<meta name="twitter:card" content="summary">
<script>${raw(site.themeInit)}</script>
<link rel="stylesheet" href="${page.writer ? site.assets.writeCss : site.assets.siteCss}">
<script src="${page.writer ? site.assets.writeJs : site.assets.siteJs}" defer></script>
${site.dev ? html`<script src="/__dev/reload.js" defer></script>` : ''}
</head>`;
}

function header(site, page) {
  const nav = [
    ['', '文章', 'home'],
    ['archive/', '归档', 'archive'],
    ['about/', '关于', 'about'],
  ];
  return html`<header class="site-header">
  <a class="brand" href="${site.base}">${avatar(site, 30, 'brand-avatar')}<span class="brand-name">${site.title}</span></a>
  <nav class="site-nav" aria-label="主导航">
    ${nav.map(([href, label, key]) => html`<a href="${site.base}${href}"${page.nav === key ? raw(' aria-current="page"') : ''}>${label}</a>`)}
  </nav>
  <div class="site-tools">
    <button class="tool" type="button" data-search-open aria-keyshortcuts="Control+K Meta+K /">${icons.search}<span class="tool-label">搜索</span><kbd class="tool-kbd" data-kbd>⌘K</kbd></button>
    <button class="tool" type="button" data-theme-toggle aria-label="配色：跟随系统" title="配色：跟随系统">${icons.theme}</button>
  </div>
</header>`;
}

function footer(site) {
  const year = new Date(site.build.date).getUTCFullYear();
  return html`<footer class="site-footer">
  <div class="footer-inner">
    <p class="footer-line">
      <span>© ${year} ${site.title}</span>
      <a href="${site.repoUrl}">${icons.github}<span>${site.owner}/${site.repo}</span></a>
      <a href="${site.base}feed.xml">${icons.feed}<span>RSS</span></a>
      <a href="${site.base}write/" rel="nofollow">${icons.pen}<span>写作</span></a>
    </p>
    <p class="footer-build">最后更新于 <a href="${site.repoUrl}/commit/${site.build.sha}"><time datetime="${site.build.date}" title="${fullDateTime(site.build.date, site.tz)}">${longDate(site.build.date, site.tz)}</time></a></p>
  </div>
</footer>`;
}

export function layout(site, page, body) {
  return `<!doctype html>
${html`<html lang="${site.lang}" data-base="${site.base}">
${head(site, page)}
<body class="${page.bodyClass || ''}">
<a class="skip-link" href="#main">跳到正文</a>
${page.writer ? '' : header(site, page)}
${body}
${page.writer ? '' : footer(site)}
</body>
</html>`}
`;
}
