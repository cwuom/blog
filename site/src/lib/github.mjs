import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';

const API = 'https://api.github.com';

function headers(token) {
  const h = {
    Accept: 'application/vnd.github+json',
    'X-GitHub-Api-Version': '2022-11-28',
    'User-Agent': 'static-blog-builder',
  };
  if (token) h.Authorization = `Bearer ${token}`;
  return h;
}

async function readJson(file) {
  try {
    return JSON.parse(await readFile(file, 'utf8'));
  } catch {
    return null;
  }
}

/**
 * 作者资料来自 GitHub 个人主页，头像下载到本地随站点发布（国内访问 avatars.githubusercontent.com 不稳定）。
 * 网络失败时使用上一次的缓存，构建不会因此中断。
 */
export async function loadProfile({ owner, cacheDir, token, offline, log }) {
  await mkdir(cacheDir, { recursive: true });
  const profileFile = path.join(cacheDir, 'profile.json');
  const avatarFile = path.join(cacheDir, 'avatar.bin');
  let profile = await readJson(profileFile);

  if (!offline) {
    try {
      const res = await fetch(`${API}/users/${encodeURIComponent(owner)}`, { headers: headers(token), signal: AbortSignal.timeout(15000) });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const u = await res.json();
      profile = { login: u.login, name: u.name, bio: u.bio, blog: u.blog, html_url: u.html_url, avatar_url: u.avatar_url, location: u.location };
      await writeFile(profileFile, JSON.stringify(profile, null, 2));
      const img = await fetch(`${u.avatar_url}${u.avatar_url.includes('?') ? '&' : '?'}s=256`, { signal: AbortSignal.timeout(15000) });
      if (img.ok && /^image\/(png|jpeg|webp|gif)$/.test(img.headers.get('content-type') || '')) {
        const buf = Buffer.from(await img.arrayBuffer());
        await writeFile(avatarFile, buf);
        await writeFile(`${avatarFile}.type`, img.headers.get('content-type'));
      }
    } catch (err) {
      log?.(`获取 GitHub 资料失败，使用缓存：${err.message}`);
    }
  }

  profile ??= { login: owner, name: owner, bio: '', blog: '', html_url: `https://github.com/${owner}` };
  let avatar = null;
  try {
    const type = (await readFile(`${avatarFile}.type`, 'utf8')).trim();
    avatar = { data: await readFile(avatarFile), ext: { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp', 'image/gif': 'gif' }[type] || 'png', type };
  } catch {
    /* 没有头像缓存时页面使用首字母占位 */
  }
  return { profile, avatar };
}

/**
 * 每篇文章的点赞（Discussion 上的 reactions）与评论数。
 * 只在有 GITHUB_TOKEN 且已配置 giscus 分类时获取（GitHub Actions 中自动具备），失败则不显示。
 */
export async function loadDiscussionStats({ owner, repo, categoryId, token, log }) {
  if (!token || !categoryId) return new Map();
  const query = `query($owner:String!,$repo:String!,$cat:ID!,$after:String){
    repository(owner:$owner,name:$repo){
      discussions(first:100,after:$after,categoryId:$cat){
        pageInfo{hasNextPage endCursor}
        nodes{title url reactions{totalCount} comments{totalCount}}
      }
    }
  }`;
  const stats = new Map();
  let after = null;
  try {
    for (let page = 0; page < 20; page++) {
      const res = await fetch(`${API}/graphql`, {
        method: 'POST',
        headers: { ...headers(token), 'Content-Type': 'application/json' },
        body: JSON.stringify({ query, variables: { owner, repo, cat: categoryId, after } }),
        signal: AbortSignal.timeout(20000),
      });
      const json = await res.json();
      if (!res.ok || json.errors) throw new Error(json.errors?.[0]?.message || `HTTP ${res.status}`);
      const conn = json.data.repository.discussions;
      for (const n of conn.nodes) stats.set(n.title, { likes: n.reactions.totalCount, comments: n.comments.totalCount, url: n.url });
      if (!conn.pageInfo.hasNextPage) break;
      after = conn.pageInfo.endCursor;
    }
  } catch (err) {
    log?.(`获取讨论统计失败，已跳过：${err.message}`);
  }
  return stats;
}
