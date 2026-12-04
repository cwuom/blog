// GitHub REST 客户端。令牌只经由闭包传入，不挂在 window 上，也不写进任何 URL。
const API = 'https://api.github.com';

export class GitHubError extends Error {
  constructor(status, message, detail = {}) {
    super(message);
    this.name = 'GitHubError';
    this.status = status;
    this.detail = detail;
  }
}

export function encodePath(p) {
  return String(p)
    .split('/')
    .map((s) => encodeURIComponent(s))
    .join('/');
}

function explain(status, body, headers, owner, repo) {
  const msg = (body && body.message) || '';
  if (status === 401) return '令牌无效、已过期或被撤销。请重新创建令牌。';
  if (status === 403 && headers.get('x-ratelimit-remaining') === '0') {
    const reset = Number(headers.get('x-ratelimit-reset')) * 1000;
    const mins = reset ? Math.max(1, Math.ceil((reset - Date.now()) / 60000)) : '若干';
    return `GitHub API 调用次数已用完，约 ${mins} 分钟后恢复。`;
  }
  if (status === 403 && /not accessible by personal access token/i.test(msg)) {
    return `令牌缺少权限：需要对 ${owner}/${repo} 授予 Contents 的 Read and write。`;
  }
  if (status === 403) return `GitHub 拒绝了请求：${msg || '没有权限'}`;
  if (status === 404) return `找不到资源。确认令牌的 Repository access 包含 ${owner}/${repo}。`;
  if (status === 409 || (status === 422 && /fast forward|reference/i.test(msg))) return '分支在你发布期间有了新的提交，请重试。';
  if (status === 422) return `GitHub 无法处理请求：${msg}`;
  if (status >= 500) return 'GitHub 暂时不可用，请稍后重试。';
  return msg || `请求失败（HTTP ${status}）`;
}

export function createClient({ token, owner, repo, fetchImpl }) {
  const doFetch = fetchImpl || ((...a) => window.fetch(...a));
  async function request(method, path, body, { allow404 = false } = {}) {
    let res;
    try {
      res = await doFetch(`${API}${path}`, {
        method,
        headers: {
          Accept: 'application/vnd.github+json',
          Authorization: `Bearer ${token}`,
          'X-GitHub-Api-Version': '2022-11-28',
          ...(body ? { 'Content-Type': 'application/json' } : {}),
        },
        body: body ? JSON.stringify(body) : undefined,
        cache: 'no-store',
        credentials: 'omit',
        referrerPolicy: 'no-referrer',
      });
    } catch (e) {
      throw new GitHubError(0, '无法连接 api.github.com，请检查网络。');
    }
    if (allow404 && res.status === 404) return { data: null, headers: res.headers, status: 404 };
    let data = null;
    const text = await res.text();
    if (text) {
      try {
        data = JSON.parse(text);
      } catch (e) {
        data = null;
      }
    }
    if (!res.ok) throw new GitHubError(res.status, explain(res.status, data, res.headers, owner, repo), { body: data });
    return { data, headers: res.headers, status: res.status };
  }
  const r = `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}`;
  return {
    owner,
    repo,
    request,
    get: (p, o) => request('GET', p, null, o),
    post: (p, b) => request('POST', p, b),
    patch: (p, b) => request('PATCH', p, b),
    repoPath: r,
  };
}

/**
 * 验证令牌：必须属于站点作者本人，且能读到目标仓库。
 * 写权限无法提前查询，发布时若缺少会得到明确的错误提示。
 */
export async function verifyToken(client, { owner, branch }) {
  const user = await client.get('/user');
  const login = user.data && user.data.login;
  if (!login || login.toLowerCase() !== owner.toLowerCase()) {
    throw new GitHubError(403, `这个令牌属于 ${login || '未知账号'}，只有 ${owner} 本人可以在这里发布。`);
  }
  const repo = await client.get(client.repoPath);
  if (repo.data && repo.data.permissions && repo.data.permissions.push === false) {
    throw new GitHubError(403, `账号 ${login} 对 ${owner}/${client.repo} 没有写权限。`);
  }
  await client.get(`${client.repoPath}/git/ref/heads/${encodePath(branch)}`);
  return { login, name: user.data.name || login, avatar: user.data.avatar_url, expiresAt: parseExpiration(user.headers.get('github-authentication-token-expiration')) };
}

/** 解析 GitHub 返回的令牌过期时间（形如 2026-12-31 08:00:00 UTC），格式不认识时返回 null 而不是抛错 */
export function parseExpiration(v) {
  if (!v) return null;
  const m = /^(\d{4}-\d{2}-\d{2})[ T](\d{2}:\d{2}:\d{2})\s*(UTC|Z|[+-]\d{2}:?\d{2})?$/.exec(v.trim());
  if (!m) return null;
  const tz = !m[3] || m[3] === 'UTC' || m[3] === 'Z' ? 'Z' : m[3].replace(/^([+-]\d{2})(\d{2})$/, '$1:$2');
  const d = new Date(`${m[1]}T${m[2]}${tz}`);
  return Number.isNaN(d.getTime()) ? null : d.toISOString();
}
