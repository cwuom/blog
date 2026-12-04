import { html, raw } from '../lib/html.mjs';
import { longDate, monthDay, yearOf, fullDateTime, sameDay } from '../lib/dates.mjs';
import { layout, avatar, icons } from './layout.mjs';

const enc = (p) => p.split('/').map(encodeURIComponent).join('/');

function groupByYear(posts, tz) {
  const groups = [];
  for (const p of posts) {
    const y = yearOf(p.published, tz);
    if (!groups.length || groups.at(-1).year !== y) groups.push({ year: y, posts: [] });
    groups.at(-1).posts.push(p);
  }
  return groups;
}

/**
 * 标题若是“主标题：副标题”结构，拆开排版；冒号保留给读屏软件。
 * 冒号前只有四个字以内时多半是“深度剖析：”“笔记：”这类标签，拆开会让标签比正题还醒目，整句保留。
 */
export function titleHtml(title) {
  const i = title.indexOf('：');
  if (i < 5 || i > title.length - 3) return title;
  return html`<span class="t-main">${title.slice(0, i)}</span><span class="visually-hidden">：</span><span class="t-sub">${title.slice(i + 1)}</span>`;
}

function timeTag(site, iso, text) {
  return html`<time datetime="${iso}" title="${fullDateTime(iso, site.tz)}">${text}</time>`;
}

function statLine(post) {
  const s = post.stats;
  return html`<p class="entry-meta">
      <span>约 ${post.minutes} 分钟读完</span>
      ${s?.likes ? html`<span>${s.likes} 个赞</span>` : ''}
      ${s?.comments ? html`<span>${s.comments} 条评论</span>` : ''}
      ${post.draft ? html`<span class="badge">草稿</span>` : ''}
    </p>`;
}

function wordCount(n) {
  return n >= 10000 ? `约 ${(n / 10000).toFixed(1).replace(/\.0$/, '')} 万字` : `约 ${n.toLocaleString('zh-CN')} 字`;
}

export function homePage(site, posts) {
  const first = posts.at(-1);
  const total = posts.reduce((n, p) => n + p.words, 0);
  const body = html`<main id="main" class="home">
  <section class="hero" aria-labelledby="hero-title">
    <h1 id="hero-title" class="wordmark">${site.title}</h1>
    ${site.tagline ? html`<p class="hero-tagline">${site.tagline}</p>` : ''}
    ${first ? html`<p class="hero-facts">从 ${timeTag(site, first.published, longDate(first.published, site.tz))} 开始写，目前 ${posts.length} 篇、${wordCount(total)}。可以用 <a href="${site.base}feed.xml">RSS</a> 订阅更新。</p>` : ''}
  </section>
  <section class="index" aria-label="文章列表">
    ${groupByYear(posts, site.tz).map((g) => html`<div class="year-group">
    <h2 class="year"><span>${g.year}</span></h2>
    <ol class="entries" reversed>
      ${g.posts.map((p) => html`<li class="entry">
        <p class="entry-date">${timeTag(site, p.published, monthDay(p.published, site.tz))}</p>
        <div class="entry-body">
          <h3 class="entry-title"><a href="${p.url}">${titleHtml(p.title)}</a></h3>
          ${p.summary ? html`<p class="entry-summary">${p.summary}</p>` : ''}
          ${statLine(p)}
        </div>
      </li>`)}
    </ol>
  </div>`)}
    ${posts.length ? '' : html`<p class="empty">还没有文章。</p>
    ${site.dev ? html`<p class="dev-hint">本地预览提示：往仓库里提交一个 .md 文件，或者打开 <a href="${site.base}write/">写作页</a> 发布第一篇。</p>` : ''}`}
  </section>
</main>`;
  return layout(site, { path: '', nav: 'home', bodyClass: 'page-home' }, body);
}

function facts(site, post) {
  const updated = !sameDay(post.published, post.updated, site.tz);
  const histUrl = `${site.repoUrl}/commits/${site.branch}/${enc(post.path)}`;
  const srcUrl = `${site.repoUrl}/blob/${site.branch}/${enc(post.path)}`;
  return html`<dl class="facts">
      <div><dt>发布</dt><dd>${timeTag(site, post.published, longDate(post.published, site.tz))}</dd></div>
      ${updated ? html`<div><dt>更新</dt><dd>${timeTag(site, post.updated, longDate(post.updated, site.tz))}</dd></div>` : ''}
      <div><dt>篇幅</dt><dd>${post.words.toLocaleString('zh-CN')} 字，约 ${post.minutes} 分钟</dd></div>
      ${post.tags.length ? html`<div><dt>标签</dt><dd class="tags">${post.tags.map((t) => html`<a href="${site.base}archive/#tag-${encodeURIComponent(t)}">${t}</a>`)}</dd></div>` : ''}
      ${discussFact(post)}
      <div><dt>来源</dt><dd><a href="${srcUrl}" title="${post.path}">GitHub 上的源文件</a></dd></div>
      ${post.revisions.length ? html`<div><dt>修订</dt><dd><details class="revisions">
        <summary>${post.revisions.length} 个版本</summary>
        <ol>${post.revisions.map((r) => html`<li><a href="${site.repoUrl}/commit/${r.sha}">${timeTag(site, r.date, longDate(r.date, site.tz))}</a><span>${r.subject}</span></li>`)}</ol>
        <a class="revisions-all" href="${histUrl}">在 GitHub 查看完整历史</a>
      </details></dd></div>` : ''}
    </dl>`;
}

/** 构建时从 Discussions 取到的点赞与评论数；都为零时不占位置 */
export function discussFact(post) {
  const s = post.stats;
  if (!s || (!s.likes && !s.comments)) return '';
  const parts = [s.likes ? `${s.likes} 个赞` : '', s.comments ? `${s.comments} 条评论` : ''].filter(Boolean);
  return html`<div><dt>讨论</dt><dd><a href="#comments">${parts.join('，')}</a></dd></div>`;
}

function toc(post) {
  if (post.headings.length < 2) return '';
  return html`<nav class="toc" id="toc" aria-label="本文目录">
      <details class="toc-box" open data-toc>
        <summary>目录</summary>
        <ol>${post.headings.map((h) => html`<li class="toc-l${h.level}"><a href="#${h.id}">${h.text}</a></li>`)}</ol>
      </details>
    </nav>`;
}

function giscusBlock(site, post) {
  const g = site.giscus;
  if (!g) {
    return html`<div class="discuss-off">
      <p>评论区还没开通。</p>
      ${site.dev ? html`<p class="dev-hint">本地预览提示：开启 Discussions 并安装 giscus App 后，运行 <code>npm run giscus</code> 写入分类 ID 即可。</p>` : ''}
    </div>`;
  }
  const cfg = {
    repo: `${site.owner}/${site.repo}`,
    repoId: g.repoId,
    category: g.category,
    categoryId: g.categoryId,
    term: post.slug,
    lang: g.lang,
    reactionsEnabled: g.reactionsEnabled ? '1' : '0',
    inputPosition: g.inputPosition,
    themes: site.giscusThemes,
    discussions: `${site.repoUrl}/discussions`,
    dev: Boolean(site.dev),
  };
  return html`<div class="giscus-slot" data-giscus="${JSON.stringify(cfg)}">
      <p class="giscus-placeholder">评论加载中……</p>
      <noscript><p>评论区需要启用 JavaScript。也可以直接到 <a href="${site.repoUrl}/discussions">GitHub Discussions</a> 参与讨论。</p></noscript>
    </div>`;
}

export function postPage(site, post, { newer, older }) {
  const body = html`<div class="progress" aria-hidden="true"><span data-progress></span></div>
<main id="main" class="post-main">
  <article class="post${post.headings.length >= 2 ? ' has-toc' : ''}">
    <header class="post-head">
      ${post.draft ? html`<p class="badge">草稿：仅本地预览可见</p>` : ''}
      <h1 class="post-title">${titleHtml(post.title)}</h1>
    </header>
    <aside class="post-aside" aria-label="文章信息">${facts(site, post)}</aside>
    ${toc(post)}
    <div class="prose" data-prose>
${raw(post.html)}
    </div>
  </article>

  <div class="post-after">
  <nav class="pager" aria-label="相邻文章">
    ${newer ? html`<a class="pager-link pager-newer" href="${newer.url}"><span class="pager-label">较新的一篇</span><span class="pager-title">${newer.title}</span></a>` : html`<span></span>`}
    ${older ? html`<a class="pager-link pager-older" href="${older.url}"><span class="pager-label">较早的一篇</span><span class="pager-title">${older.title}</span></a>` : ''}
  </nav>

  <section class="discuss" id="comments" aria-labelledby="discuss-title">
    <h2 id="discuss-title" class="discuss-title">留言</h2>
    <p class="discuss-note">登录 GitHub 就能点赞和留言。想修改或删除自己的留言，可以到 <a href="${site.repoUrl}/discussions">GitHub Discussions</a> 里操作。</p>
    ${giscusBlock(site, post)}
  </section>
  </div>
</main>`;
  return layout(
    site,
    {
      path: `posts/${enc(post.slug)}/`,
      title: post.title,
      description: post.summary,
      article: post,
      bodyClass: 'page-post',
    },
    body,
  );
}

export function archivePage(site, posts) {
  const tags = new Map();
  for (const p of posts) for (const t of p.tags) tags.set(t, [...(tags.get(t) || []), p]);
  const body = html`<main id="main" class="archive">
  <header class="page-head">
    <h1 class="page-title">归档</h1>
    <p class="page-lede">全部 ${posts.length} 篇文章，按发布时间从新到旧排列。</p>
  </header>
  ${groupByYear(posts, site.tz).map((g) => html`<section class="archive-year" aria-labelledby="y-${g.year}">
    <h2 class="year" id="y-${g.year}"><span>${g.year}</span><small>${g.posts.length} 篇</small></h2>
    <ol class="archive-list">
      ${g.posts.map((p) => html`<li>
        <span class="archive-date">${timeTag(site, p.published, monthDay(p.published, site.tz))}</span>
        <a href="${p.url}">${p.title}</a>
        <span class="archive-len">${p.minutes} 分钟</span>
      </li>`)}
    </ol>
  </section>`)}
  ${tags.size ? html`<section class="archive-tags" aria-labelledby="tags-title">
    <h2 class="year" id="tags-title"><span>标签</span></h2>
    ${[...tags].sort((a, b) => b[1].length - a[1].length).map(([t, list]) => html`<div class="tag-group" id="tag-${t}">
      <h3>${t}<small>${list.length}</small></h3>
      <ul>${list.map((p) => html`<li><a href="${p.url}">${p.title}</a></li>`)}</ul>
    </div>`)}
  </section>` : ''}
</main>`;
  return layout(site, { path: 'archive/', title: '归档', nav: 'archive', bodyClass: 'page-archive' }, body);
}

export function aboutPage(site) {
  const p = site.profile;
  const blog = p.blog && /^https?:\/\//.test(p.blog) ? p.blog : p.blog ? `https://${p.blog}` : '';
  const body = html`<main id="main" class="about">
  <header class="about-head">
    ${avatar(site, 112, 'about-avatar')}
    <div>
      <h1 class="page-title">${p.name || p.login}</h1>
      ${p.bio ? html`<p class="about-bio">${p.bio}</p>` : ''}
      <p class="about-links">
        <a href="${p.html_url}">${icons.github}<span>@${p.login}</span></a>
        ${blog ? html`<a href="${blog}">${blog.replace(/^https?:\/\//, '').replace(/\/$/, '')}</a>` : ''}
      </p>
    </div>
  </header>
  ${site.epigraph.length ? html`<blockquote class="about-epigraph">
    ${site.epigraph.map((line) => html`<p>${line}</p>`)}
  </blockquote>` : ''}
  ${site.readmeHtml ? html`<section class="prose about-readme">${raw(site.readmeHtml)}</section>` : ''}
  <section class="prose about-site" aria-labelledby="how-title">
    <h2 id="how-title">订阅与留言</h2>
    <p>新文章可以通过 <a href="${site.base}feed.xml">RSS</a> 订阅。</p>
    <p>每篇文章末尾都能点赞和留言，用 GitHub 账号登录即可。留言会公开显示在 <a href="${site.repoUrl}/discussions">GitHub Discussions</a> 上，想修改或删除也是去那里。</p>
    <p>文章发布后可能还会修订，侧栏里标着更新时间和每一次改动。发现写错的地方，欢迎留言指出。</p>
  </section>
</main>`;
  return layout(site, { path: 'about/', title: '关于', nav: 'about', bodyClass: 'page-about' }, body);
}

export function notFoundPage(site) {
  const body = html`<main id="main" class="notfound">
  <h1 class="page-title">这一页不存在</h1>
  <p class="page-lede">链接可能写错了，或者文章已经改名。可以回到 <a href="${site.base}">文章列表</a>，或者按 <kbd>/</kbd> 搜索。</p>
</main>`;
  return layout(site, { path: '404.html', title: '页面不存在', noindex: true, bodyClass: 'page-404' }, body);
}

export function writePage(site) {
  const body = html`<div id="writer" class="writer" data-config="${JSON.stringify(site.writerConfig)}">
  <noscript><p class="writer-noscript">写作页需要启用 JavaScript。</p></noscript>
</div>`;
  return layout(site, { path: 'write/', title: '写作', writer: true, noindex: true, bodyClass: 'page-write' }, body);
}
