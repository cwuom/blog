import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { fileHistory } from '../src/lib/git.mjs';
import { build } from '../src/lib/build.mjs';
import { ROOT } from '../src/lib/paths.mjs';
import { makeRepo } from './helpers.mjs';
import config from '../site.config.mjs';

const PNG = Buffer.from('89504e470d0a1a0a0000000d4948445200000001000000010806000000', 'hex');

const repo = makeRepo([
  {
    date: '2026-09-27T22:30:12+08:00',
    message: 'add first',
    files: {
      'README.md': '随便写写\n',
      '第一篇：开始.md': '# 第一篇：开始\n\n发表于 2026-09-27\n\n这是第一篇文章的开头，内容要足够长才能作为摘要使用，所以多写几个字凑一凑长度。\n\n![图](images/2026/a.png)\n\n![矢量](evil.svg)\n\n[下一篇](posts/second.md)\n\n<script>alert(1)</script>\n\n```js\nconst a = "<b>";\n```\n',
      'images/2026/a.png': PNG,
      'evil.svg': '<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>',
    },
  },
  {
    date: '2026-10-01T09:00:00+08:00',
    message: 'add second',
    files: { 'posts/second.md': '---\nslug: Second Post\ntags: [AI, 工程]\n---\n\n# 第二篇\n\n正文。\n' },
  },
  { date: '2026-11-11T11:11:11+08:00', message: 'edit first', files: { '第一篇：开始.md': '# 第一篇：开始\n\n这是第一篇文章的开头，内容要足够长才能作为摘要使用，所以多写几个字凑一凑长度。\n\n![图](images/2026/a.png)\n\n![矢量](evil.svg)\n\n[下一篇](posts/second.md)\n\n<script>alert(1)</script>\n\n```js\nconst a = "<b>";\n```\n\n补充。\n' } },
  { date: '2026-11-12T08:00:00+08:00', message: 'draft', files: { '草稿.md': '---\ndraft: true\n---\n# 草稿\n\n不应出现在生产环境。\n' } },
  { date: '2026-11-20T08:00:00+08:00', message: 'rename', renames: [['posts/second.md', 'posts/second-renamed.md']] },
]);

test('git 历史：发布时间取首次提交，跟踪重命名', async () => {
  const h = await fileHistory(repo, 'posts/second-renamed.md');
  assert.equal(h.length, 2);
  assert.equal(new Date(h.at(-1).date).toISOString(), '2026-10-01T01:00:00.000Z');
});

test('完整构建：日期、链接改写、附件白名单、草稿过滤与 CSP', async () => {
  const out = path.join(mkdtempSync(path.join(tmpdir(), 'blog-out-')), 'dist');
  const logs = [];
  const { posts } = await build({ root: ROOT, contentDir: repo, outDir: out, mode: 'production', siteUrl: 'https://example.test/blog', basePath: '/blog/', offline: true, log: (m) => logs.push(m) });

  assert.deepEqual(posts.map((p) => p.title), ['第二篇', '第一篇：开始']);
  const first = posts.find((p) => p.title === '第一篇：开始');
  assert.equal(first.published, '2026-09-27T22:30:12+08:00');
  assert.equal(first.updated, '2026-11-11T11:11:11+08:00');
  assert.equal(first.revisions.length, 2);
  const second = posts.find((p) => p.title === '第二篇');
  assert.equal(second.slug, 'second-post');
  assert.deepEqual(second.tags, ['AI', '工程']);
  assert.ok(!posts.some((p) => p.title === '草稿'), '生产构建不包含草稿');

  const page = readFileSync(path.join(out, 'posts', first.slug, 'index.html'), 'utf8').replace(/&#39;/g, "'");
  assert.match(page, /<meta http-equiv="Content-Security-Policy" content="default-src 'self'; script-src 'self' 'sha256-/);
  assert.doesNotMatch(page.split('<div class="prose" data-prose>')[1], /<script/);
  assert.match(page, /src="\/blog\/images\/2026\/a\.png"/);
  assert.match(page, /href="\/blog\/posts\/second-post\/"/);
  assert.doesNotMatch(page, /发表于 2026-09-27/);
  assert.match(page, /<summary>2 个版本<\/summary>/);

  // 首页和页脚是写给读者的，不解释仓库、提交、构建这些实现细节
  const home = readFileSync(path.join(out, 'index.html'), 'utf8');
  assert.match(home, /从 <time datetime="2026-09-27T22:30:12\+08:00"[^>]*>2026年9月27日<\/time> 开始写，目前 2 篇/);
  assert.match(home, /最后更新于 <a href="[^"]+\/commit\/[0-9a-f]{40}"><time datetime="[^"]+"[^>]*>2026年11月20日<\/time><\/a>/);
  for (const doc of [home, page]) assert.doesNotMatch(doc, /第一次提交|Markdown 文件|GitHub Actions|构建/);
  // 标语留空时首页不放空段落，站点简介退回“站名 的博客”
  if (config.tagline) assert.match(home, /class="hero-tagline"/);
  else {
    assert.doesNotMatch(home, /class="hero-tagline"/);
    assert.match(home, /<meta name="description" content="[^"]+ 的博客">/);
  }

  const about = readFileSync(path.join(out, 'about/index.html'), 'utf8');
  if (config.epigraph.length) {
    const quote = about.match(/<blockquote class="about-epigraph">([\s\S]*?)<\/blockquote>/)?.[1] || '';
    assert.deepEqual([...quote.matchAll(/<p>(.*?)<\/p>/g)].map((m) => m[1]), config.epigraph);
  } else assert.doesNotMatch(about, /about-epigraph/);
  assert.ok(existsSync(path.join(out, 'images/2026/a.png')));
  assert.ok(!existsSync(path.join(out, 'evil.svg')), 'SVG 附件不应被发布');
  assert.ok(logs.some((l) => l.includes('evil.svg')));

  const write = readFileSync(path.join(out, 'write/index.html'), 'utf8').replace(/&#39;/g, "'");
  assert.match(write, /default-src 'none'/);
  assert.match(write, /connect-src 'self' https:\/\/api.github.com/);
  assert.match(write, /form-action 'none'/);
  assert.match(write, /<meta name="robots" content="noindex, nofollow">/);
  assert.doesNotMatch(write, /giscus/);

  const feed = readFileSync(path.join(out, 'feed.xml'), 'utf8');
  assert.match(feed, /<link href="https:\/\/example.test\/blog\/posts\//);
  assert.doesNotMatch(feed, /草稿/);
  assert.match(readFileSync(path.join(out, 'robots.txt'), 'utf8'), /Disallow: \/blog\/write\//);
  const buildInfo = JSON.parse(readFileSync(path.join(out, 'build.json'), 'utf8'));
  assert.match(buildInfo.sha, /^[0-9a-f]{40}$/);
});

test('输出目录必须叫 dist，防止误删其他目录', async () => {
  await assert.rejects(build({ root: ROOT, contentDir: repo, outDir: path.join(tmpdir(), 'not-dist'), offline: true, log: () => {} }), /dist/);
  await assert.rejects(build({ root: ROOT, contentDir: repo, outDir: ROOT, offline: true, log: () => {} }), /dist/);
});

test('草稿与新文章不会抢走已有文章的网址，草稿引用的图片和越界链接不会被发布', async () => {
  const r = makeRepo([
    { date: '2026-01-01T08:00:00+08:00', files: { 'posts/hello.md': '# 老文章\n\n![链接](../images/link.png)\n' } },
    { date: '2026-02-01T08:00:00+08:00', files: { '草稿.md': '---\nslug: hello\ndraft: true\n---\n# 草稿\n\n![](images/secret.png)\n', 'images/secret.png': PNG } },
    { date: '2026-03-01T08:00:00+08:00', files: { 'hello.md': '# 新文章\n\n正文。\n' } },
  ]);
  // 仓库里的符号链接指向仓库外的文件：构建时不能跟着它把外部文件复制进站点
  const outside = path.join(mkdtempSync(path.join(tmpdir(), 'blog-outside-')), 'secret.png');
  writeFileSync(outside, PNG);
  symlinkSync(outside, path.join(r, 'images', 'link.png'));

  const out = path.join(mkdtempSync(path.join(tmpdir(), 'blog-out-')), 'dist');
  const logs = [];
  const { posts } = await build({ root: ROOT, contentDir: r, outDir: out, mode: 'production', siteUrl: 'https://example.test', basePath: '/', offline: true, log: (m) => logs.push(m) });
  const bySlug = Object.fromEntries(posts.map((p) => [p.slug, p.title]));
  assert.deepEqual(bySlug, { hello: '老文章', 'hello-2': '新文章' });
  assert.ok(logs.some((l) => l.includes('网址重复')));
  assert.ok(!existsSync(path.join(out, 'images/secret.png')), '草稿引用的图片不应进入生产构建');
  assert.ok(!existsSync(path.join(out, 'images/link.png')), '符号链接不应被复制');
  assert.ok(logs.some((l) => l.includes('images/link.png') && l.includes('不是普通文件')), '应当是被符号链接检查拦下');
});
