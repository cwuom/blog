import { createHash } from 'node:crypto';
import { copyFile, lstat, mkdir, readFile, realpath, rename, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { isSafeRepoPath } from '../shared/slug.js';
import { bundleAssets } from './assets.mjs';
import { loadContent } from './content.mjs';
import { atomFeed, robots, sitemap } from './feeds.mjs';
import { headInfo, isGitRepo } from './git.mjs';
import { loadDiscussionStats, loadProfile } from './github.mjs';
import { aboutPage, archivePage, homePage, notFoundPage, postPage, writePage } from '../templates/pages.mjs';

// 主题初始化脚本内联在 <head>，避免深色模式闪白；CSP 用它的哈希放行，而不是开 'unsafe-inline'
export const THEME_INIT = "(function(d){try{var t=localStorage.getItem('theme');if(t==='light'||t==='dark')d.setAttribute('data-theme',t)}catch(e){}d.className+=' js'})(document.documentElement)";

// 仓库里允许随站点发布的附件类型。HTML/SVG/JS 等可执行内容一律不复制，避免同源脚本
const ASSET_EXT = /\.(png|jpe?g|gif|webp|avif|ico|bmp|pdf|mp4|webm|mp3|ogg|m4a|wav)$/i;
const RESERVED_TOP = new Set(['assets', 'posts', 'archive', 'about', 'write', 'index.html', '404.html', 'feed.xml', 'sitemap.xml', 'robots.txt', 'search.json', 'posts.json', 'build.json']);

function sha256b64(s) {
  return createHash('sha256').update(s, 'utf8').digest('base64');
}

export function buildCsp() {
  const themeHash = `'sha256-${sha256b64(THEME_INIT)}'`;
  const common = ["object-src 'none'", "font-src 'self'", "style-src 'self' 'unsafe-inline'"];
  const pub = [
    "default-src 'self'",
    `script-src 'self' ${themeHash}`,
    "img-src 'self' https: data:",
    "media-src 'self' https:",
    "connect-src 'self'",
    'frame-src https://giscus.app',
    "base-uri 'self'",
    "form-action 'self'",
    ...common,
  ];
  // 写作页持有令牌：只允许本站脚本，网络只能连 api.github.com，不允许被表单/iframe 带走
  const writer = [
    "default-src 'none'",
    `script-src 'self' ${themeHash}`,
    "img-src 'self' https: data: blob:",
    "connect-src 'self' https://api.github.com",
    "base-uri 'none'",
    "form-action 'none'",
    "frame-src 'none'",
    "manifest-src 'self'",
    ...common,
  ];
  return { public: pub.join('; '), writer: writer.join('; ') };
}

function normalizeBase(b) {
  let s = String(b || '/').trim();
  if (!s.startsWith('/')) s = `/${s}`;
  if (!s.endsWith('/')) s += '/';
  return s;
}

async function writeOut(outDir, rel, content) {
  const file = path.join(outDir, rel);
  await mkdir(path.dirname(file), { recursive: true });
  await writeFile(file, content);
}

export async function build({ root, contentDir, outDir, mode = 'production', siteUrl, basePath, offline = false, log = console.log }) {
  const started = Date.now();
  const dev = mode === 'development';
  const config = (await import(`${pathToFileURL(path.join(root, 'site.config.mjs')).href}?v=${started}`)).default;

  // 构建会整体替换输出目录，限定目录名为 dist，避免配置错误时误删其他目录
  const resolvedOut = path.resolve(outDir);
  if (path.basename(resolvedOut) !== 'dist' || resolvedOut === path.resolve(root) || resolvedOut === path.resolve(contentDir)) {
    throw new Error(`输出目录必须是名为 dist 的独立目录：${resolvedOut}`);
  }
  if (!(await isGitRepo(contentDir))) {
    throw new Error(`内容目录 ${contentDir} 不是 git 仓库。先运行 npm run sync 从 GitHub 拉取。`);
  }

  const base = normalizeBase(basePath ?? process.env.BASE_PATH ?? config.basePath);
  const url = String(siteUrl ?? process.env.SITE_URL ?? config.url).replace(/\/+$/, '');
  const { owner, repo, branch } = config.github;
  const token = process.env.GITHUB_TOKEN || '';

  const [head, { profile, avatar }] = await Promise.all([
    headInfo(contentDir),
    loadProfile({ owner, cacheDir: path.join(root, '.cache', 'github'), token, offline, log }),
  ]);

  const title = config.title || profile.name || profile.login || owner;
  const description = config.tagline || `${title} 的博客`;

  const giscusReady = Boolean(config.giscus?.repoId && config.giscus?.categoryId);
  const origin = new URL(url).origin;

  const site = {
    dev,
    title,
    tagline: config.tagline || '',
    description,
    epigraph: [].concat(config.epigraph || []).map(String).filter((s) => s.trim()),
    lang: config.lang,
    tz: config.timezone,
    url,
    base,
    owner,
    repo,
    branch,
    repoUrl: `https://github.com/${owner}/${repo}`,
    profile,
    avatarUrl: avatar ? `${base}assets/avatar.${avatar.ext}` : null,
    avatarAbsUrl: avatar ? `${origin}${base}assets/avatar.${avatar.ext}` : null,
    build: { sha: head.sha, short: head.sha.slice(0, 7), date: head.date },
    giscus: giscusReady ? config.giscus : null,
    // 本地预览时 giscus 的 iframe 无法读取 localhost 上的主题文件，先用内置主题
    giscusThemes: dev
      ? { light: 'light', dark: 'dark_dimmed' }
      : { light: `${origin}${base}assets/giscus/light.css`, dark: `${origin}${base}assets/giscus/dark.css` },
    themeInit: THEME_INIT,
    csp: buildCsp(),
    writerConfig: {
      owner,
      repo,
      branch,
      base,
      imageDir: config.content.imageDir,
      idleLockMinutes: config.writer.idleLockMinutes,
      tokenDays: config.writer.tokenDays,
      dev,
    },
  };

  const { posts, readme, assets: contentAssets } = await loadContent({ contentDir, config, site, includeDrafts: dev, log });
  site.readmeHtml = readme?.html || '';

  const stats = await loadDiscussionStats({ owner, repo, categoryId: site.giscus?.categoryId, token, log });
  for (const p of posts) p.stats = stats.get(p.slug) || null;

  // 先构建到暂存目录，成功后再替换 dist；构建失败时线上/预览中的旧版本不受影响
  const finalOut = resolvedOut;
  const stagingOut = path.join(path.dirname(finalOut), '.dist-staging');
  await rm(stagingOut, { recursive: true, force: true });
  await mkdir(stagingOut, { recursive: true });
  site.assets = await bundleAssets({ root, outDir: stagingOut, base, dev });

  if (avatar) await writeOut(stagingOut, `assets/avatar.${avatar.ext}`, avatar.data);
  for (const name of ['light', 'dark']) {
    await writeOut(stagingOut, `assets/giscus/${name}.css`, await readFile(path.join(root, 'src/styles', `giscus-${name}.css`)));
  }

  await writeOut(stagingOut, 'index.html', homePage(site, posts));
  for (let i = 0; i < posts.length; i++) {
    const p = posts[i];
    await writeOut(stagingOut, `posts/${p.slug}/index.html`, postPage(site, p, { newer: posts[i - 1], older: posts[i + 1] }));
  }
  await writeOut(stagingOut, 'archive/index.html', archivePage(site, posts));
  await writeOut(stagingOut, 'about/index.html', aboutPage(site));
  await writeOut(stagingOut, 'write/index.html', writePage(site));
  await writeOut(stagingOut, '404.html', notFoundPage(site));

  const published = posts.filter((p) => !p.draft);
  await writeOut(stagingOut, 'feed.xml', atomFeed(site, published));
  await writeOut(stagingOut, 'sitemap.xml', sitemap(site, published));
  await writeOut(stagingOut, 'robots.txt', robots(site));
  await writeOut(stagingOut, '.nojekyll', '');
  await writeOut(
    stagingOut,
    'search.json',
    JSON.stringify(posts.map((p) => ({ t: p.title, u: p.url, d: p.published, s: p.summary, h: p.headings.map((h) => h.text).join(' '), x: p.searchText.slice(0, 30000) }))),
  );
  await writeOut(
    stagingOut,
    'posts.json',
    JSON.stringify(posts.map((p) => ({ path: p.path, title: p.title, slug: p.slug, url: p.url, published: p.published, updated: p.updated, draft: p.draft }))),
  );
  await writeOut(stagingOut, 'build.json', JSON.stringify({ sha: head.sha, date: head.date, builtAt: new Date().toISOString() }));

  let copied = 0;
  for (const rel of contentAssets) {
    const top = rel.split('/')[0];
    if (!isSafeRepoPath(rel) || RESERVED_TOP.has(top) || !ASSET_EXT.test(rel)) {
      log(`跳过附件 ${rel}：路径与站点保留目录冲突或类型不允许`);
      continue;
    }
    const src = path.join(contentDir, rel);
    try {
      // 不跟随符号链接，防止仓库里的链接把构建机上的其他文件带进站点
      const st = await lstat(src);
      if (!st.isFile()) {
        log(`跳过附件 ${rel}：不是普通文件`);
        continue;
      }
      const real = await realpath(src);
      if (!real.startsWith((await realpath(contentDir)) + path.sep)) continue;
    } catch {
      log(`附件不存在：${rel}`);
      continue;
    }
    await mkdir(path.dirname(path.join(stagingOut, rel)), { recursive: true });
    await copyFile(src, path.join(stagingOut, rel));
    copied++;
  }

  await rm(finalOut, { recursive: true, force: true });
  await rename(stagingOut, finalOut);
  log(`构建完成：${posts.length} 篇文章，${copied} 个附件，用时 ${Date.now() - started} ms`);
  return { site, posts };
}
