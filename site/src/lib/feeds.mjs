import { escapeHtml } from '../shared/markdown.js';

const x = escapeHtml;

/** Atom 订阅，带全文。文章里的站内相对链接改成绝对地址，阅读器里才能打开。 */
export function atomFeed(site, posts) {
  const origin = new URL(site.url).origin;
  const absolutize = (h) => h.replace(/(href|src)="(\/[^"]*)"/g, (_, a, p) => `${a}="${origin}${p}"`);
  const updated = posts.reduce((m, p) => (p.updated > m ? p.updated : m), posts[0]?.updated || site.build.date);
  return `<?xml version="1.0" encoding="utf-8"?>
<feed xmlns="http://www.w3.org/2005/Atom" xml:lang="${x(site.lang)}">
  <title>${x(site.title)}</title>
  <subtitle>${x(site.description)}</subtitle>
  <link href="${x(site.url)}/" rel="alternate" type="text/html"/>
  <link href="${x(site.url)}/feed.xml" rel="self" type="application/atom+xml"/>
  <id>${x(site.url)}/</id>
  <updated>${updated}</updated>
  <author><name>${x(site.title)}</name><uri>${x(site.profile.html_url)}</uri></author>
${posts
  .slice(0, 30)
  .map(
    (p) => `  <entry>
    <title>${x(p.title)}</title>
    <link href="${x(origin + p.url)}" rel="alternate" type="text/html"/>
    <id>${x(origin + p.url)}</id>
    <published>${p.published}</published>
    <updated>${p.updated}</updated>
    <summary>${x(p.summary)}</summary>
${p.tags.map((t) => `    <category term="${x(t)}"/>`).join('\n')}
    <content type="html">${x(absolutize(p.html))}</content>
  </entry>`,
  )
  .join('\n')}
</feed>
`;
}

export function sitemap(site, posts) {
  const origin = new URL(site.url).origin;
  const urls = [
    { loc: `${site.url}/`, lastmod: posts[0]?.updated },
    { loc: `${site.url}/archive/` },
    { loc: `${site.url}/about/` },
    ...posts.map((p) => ({ loc: origin + p.url, lastmod: p.updated })),
  ];
  return `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${urls.map((u) => `  <url><loc>${x(u.loc)}</loc>${u.lastmod ? `<lastmod>${u.lastmod}</lastmod>` : ''}</url>`).join('\n')}
</urlset>
`;
}

export function robots(site) {
  return `User-agent: *
Disallow: ${site.base}write/
Sitemap: ${site.url}/sitemap.xml
`;
}
