import { readdir, readFile, stat } from 'node:fs/promises';
import path from 'node:path';
import { splitFrontmatter } from '../shared/frontmatter.js';
import { extractHeadings, extractSummary, extractText, countWords, readingMinutes, stripLeadingTitle } from '../shared/markdown.js';
import { slugify, resolveRepoPath, isSafeRepoPath } from '../shared/slug.js';
import { fileHistory } from './git.mjs';
import { collectLangs, createRenderer } from './render.mjs';

const POSTS_DIR = 'posts';

/** 仓库根目录的 .md 与 posts/ 下（递归）的 .md 都是文章。 */
export async function listPostFiles(contentDir, exclude = []) {
  const skip = new Set(exclude.map((s) => s.toLowerCase()));
  const files = [];
  for (const ent of await readdir(contentDir, { withFileTypes: true })) {
    if (ent.isFile() && ent.name.endsWith('.md') && !ent.name.startsWith('.') && !skip.has(ent.name.toLowerCase())) {
      files.push(ent.name);
    }
  }
  async function walk(rel) {
    let ents;
    try {
      ents = await readdir(path.join(contentDir, rel), { withFileTypes: true });
    } catch {
      return;
    }
    for (const ent of ents) {
      if (ent.name.startsWith('.')) continue;
      const p = `${rel}/${ent.name}`;
      if (ent.isDirectory()) await walk(p);
      else if (ent.isFile() && ent.name.endsWith('.md')) files.push(p);
    }
  }
  await walk(POSTS_DIR);
  return files.sort();
}

function toIso(v) {
  if (!v) return null;
  const d = v instanceof Date ? v : new Date(String(v));
  return Number.isNaN(d.getTime()) ? null : d.toISOString();
}

function normalizeTags(v) {
  if (!v) return [];
  const list = Array.isArray(v) ? v : String(v).split(/[,，]/);
  return [...new Set(list.map((t) => String(t).trim()).filter(Boolean))];
}

function isExternal(url, siteUrl) {
  if (!/^https?:\/\//i.test(url)) return false;
  try {
    return new URL(url).origin !== new URL(siteUrl).origin;
  } catch {
    return true;
  }
}

function encodePath(p) {
  return p.split('/').map(encodeURIComponent).join('/');
}

/**
 * 读取全部文章。日期以 git 历史为准：首次提交 = 发布时间，最近一次提交 = 更新时间；
 * frontmatter 中的 date / updated 可以覆盖。没有提交记录的本地新文件退回到文件修改时间。
 */
export async function loadContent({ contentDir, config, site, includeDrafts, log }) {
  const files = await listPostFiles(contentDir, config.content.exclude);
  const raws = await Promise.all(files.map((f) => readFile(path.join(contentDir, f), 'utf8')));
  const readmeRaw = await readFile(path.join(contentDir, 'README.md'), 'utf8').catch(() => '');

  // 第一遍：读取提交历史与元信息，先排除不该发布的草稿
  const all = [];
  for (let i = 0; i < files.length; i++) {
    const file = files[i];
    const { data, body } = splitFrontmatter(raws[i]);
    const history = await fileHistory(contentDir, file).catch(() => []);
    const fsTime = history.length ? null : (await stat(path.join(contentDir, file))).mtime.toISOString();
    const published = toIso(data.date) || history.at(-1)?.date || fsTime;
    const updated = toIso(data.updated) || history[0]?.date || published;
    const draft = data.draft === true || !history.length;
    // 生产构建里草稿不参与渲染，也就不会收集它引用的附件、不会占用别人的网址
    if (draft && !includeDrafts) continue;
    all.push({ file, data, body, history, published, updated, draft });
  }

  // 第二遍：分配网址。按发布时间从早到晚分配，重名时后来者加后缀，已有文章的网址不会因为新文章而改变
  const slugs = new Set();
  const entries = [...all]
    .sort((a, b) => (a.draft !== b.draft ? (a.draft ? 1 : -1) : a.published < b.published ? -1 : a.published > b.published ? 1 : a.file.localeCompare(b.file)))
    .map((e) => {
      const base = slugify(e.data.slug || e.file.split('/').pop().replace(/\.md$/i, '')) || 'post';
      let slug = base;
      for (let n = 2; slugs.has(slug); n++) slug = `${base}-${n}`;
      if (slug !== base) log?.(`网址重复：${e.file} 使用 ${slug}（可在 frontmatter 里写 slug 指定）`);
      slugs.add(slug);
      return { ...e, slug, url: `${site.base}posts/${encodePath(slug)}/` };
    });
  const byPath = new Map(entries.map((e) => [e.file, e]));

  const resolveUrl = (url, kind, env) => {
    if (!url || url.startsWith('#')) return null;
    if (/^mailto:/i.test(url)) return null;
    if (/^\/\//.test(url)) return { href: `https:${url}`, external: true };
    if (/^[a-z][a-z0-9+.-]*:/i.test(url)) return { href: url, external: kind === 'link' && isExternal(url, site.url) };
    const [, pathPart, suffix = ''] = /^([^?#]*)(.*)$/.exec(url);
    let decoded;
    try {
      decoded = decodeURIComponent(pathPart);
    } catch {
      return null;
    }
    const repoPath = decoded.startsWith('/') ? decoded.slice(1) : resolveRepoPath(env.filePath, decoded);
    if (!repoPath || !isSafeRepoPath(repoPath)) return null;
    if (/\.md$/i.test(repoPath)) {
      const target = byPath.get(repoPath);
      if (target) return { href: target.url + suffix };
      return { href: `${site.repoUrl}/blob/${site.branch}/${encodePath(repoPath)}${suffix}`, external: true };
    }
    env.assets?.add(repoPath);
    return { href: site.base + encodePath(repoPath) + suffix };
  };

  const renderer = await createRenderer({ langs: collectLangs([...raws, readmeRaw]), resolveUrl });
  const assets = new Set();

  const posts = [];
  for (const e of entries) {
    const env = { filePath: e.file, assets, codeBlocks: [] };
    const tokens = renderer.md.parse(e.body, env);
    const h1 = stripLeadingTitle(tokens);
    const { prose, code } = extractText(tokens);
    const html = renderer.renderTokens(tokens, env);
    const { history, published, updated, draft } = e;

    posts.push({
      path: e.file,
      slug: e.slug,
      url: e.url,
      title: String(e.data.title || h1 || e.file.replace(/\.md$/i, '')).trim(),
      summary: String(e.data.summary || e.data.description || extractSummary(tokens)).trim(),
      tags: normalizeTags(e.data.tags),
      draft,
      published,
      updated,
      revisions: history.map((h) => ({ sha: h.sha, date: h.date, subject: h.subject })),
      headings: extractHeadings(tokens),
      words: countWords(prose).total,
      minutes: readingMinutes(prose, code),
      html,
      searchText: `${prose}\n${code}`.replace(/\s+/g, ' ').trim(),
    });
  }

  posts.sort((a, b) => (a.published < b.published ? 1 : a.published > b.published ? -1 : a.title.localeCompare(b.title)));

  let readme = null;
  if (readmeRaw.trim()) {
    const env = { filePath: 'README.md', assets, codeBlocks: [] };
    const { body } = splitFrontmatter(readmeRaw);
    const tokens = renderer.md.parse(body, env);
    stripLeadingTitle(tokens);
    readme = { raw: body, html: renderer.renderTokens(tokens, env) };
  }

  return { posts, readme, assets: [...assets] };
}
