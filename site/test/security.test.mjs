import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { checkPassphrase, checkTokenFormat, openToken, safeStorage, sealToken } from '../src/client/write/vault.js';
import { createClient, parseExpiration, verifyToken } from '../src/client/write/api.js';
import { commitFiles, ConflictError, gitBlobSha, isPublishablePath } from '../src/client/write/publish.js';
import { sniffImage } from '../src/client/write/images.js';
import { isLocalHost, resolveStatic } from '../src/lib/static-server.mjs';

const ITER = 100000; // 测试里用最低允许值，节省时间

test('令牌加密后可用正确口令解开，错误口令与换仓库都会失败', async () => {
  const token = 'github_pat_' + 'A'.repeat(82);
  const rec = await sealToken(token, 'correct horse battery', { scope: 'cwuom/blog', login: 'cwuom', iterations: ITER });
  assert.ok(!JSON.stringify(rec).includes(token));
  assert.equal(await openToken(rec, 'correct horse battery'), token);
  await assert.rejects(openToken(rec, 'wrong passphrase'), /口令不正确/);
  await assert.rejects(openToken({ ...rec, scope: 'someone/else' }, 'correct horse battery'), /口令不正确/);
  await assert.rejects(openToken({ ...rec, iter: 10 }, 'correct horse battery'), /不合法/);
});

test('令牌过期时间解析不认识的格式时不抛错', () => {
  assert.equal(parseExpiration('2026-12-31 08:00:00 UTC'), '2026-12-31T08:00:00.000Z');
  assert.equal(parseExpiration('2026-12-31 08:00:00 +0800'), '2026-12-31T00:00:00.000Z');
  assert.equal(parseExpiration('next tuesday'), null);
  assert.equal(parseExpiration(null), null);
});

test('只接受细粒度令牌', () => {
  assert.equal(checkTokenFormat('github_pat_' + 'a1_'.repeat(20)), '');
  assert.match(checkTokenFormat('ghp_' + 'a'.repeat(36)), /经典令牌/);
  assert.match(checkTokenFormat('gho_' + 'a'.repeat(36)), /经典令牌/);
  assert.match(checkTokenFormat('github_pat_<script>'), /格式不对/);
  assert.match(checkTokenFormat(''), /粘贴/);
  assert.match(checkPassphrase('short'), /至少/);
  assert.match(checkPassphrase('aaaaaaaaaaaa'), /简单/);
  assert.match(checkPassphrase('long enough 123', 'different'), /不一致/);
  assert.equal(checkPassphrase('long enough 123', 'long enough 123'), '');
});

test('图片按文件头识别，SVG 与伪装的文件被拒绝', () => {
  const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]);
  assert.equal(sniffImage(png), 'png');
  assert.equal(sniffImage(new TextEncoder().encode('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>')), null);
  assert.equal(sniffImage(new TextEncoder().encode('<html><body>hi</body></html>')), null);
});

/** 内存里的 GitHub：记录请求，支持冲突与非快进场景 */
function fakeGitHub({ login = 'cwuom', files = {}, raceOnPatch = false } = {}) {
  let head = 'c0';
  let seq = 0;
  const calls = [];
  const state = { files: { ...files }, head: () => head };
  const json = (status, body, headers = {}) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', ...headers } });
  const fetchImpl = async (url, opts) => {
    const u = new URL(url);
    const p = decodeURIComponent(u.pathname);
    const method = opts.method;
    calls.push({ method, p, auth: opts.headers.Authorization, credentials: opts.credentials, referrerPolicy: opts.referrerPolicy });
    const body = opts.body ? JSON.parse(opts.body) : null;
    if (p === '/user') return json(200, { login }, { 'github-authentication-token-expiration': '2026-12-31 08:00:00 UTC' });
    if (p === '/repos/cwuom/blog') return json(200, { permissions: { push: true } });
    if (p === '/repos/cwuom/blog/git/ref/heads/main') return json(200, { object: { sha: head } });
    if (p.startsWith('/repos/cwuom/blog/git/commits/') && method === 'GET') return json(200, { tree: { sha: 't0' } });
    if (p.startsWith('/repos/cwuom/blog/contents/')) {
      const f = state.files[p.slice('/repos/cwuom/blog/contents/'.length)];
      return f ? json(200, { type: 'file', sha: f }) : json(404, { message: 'Not Found' });
    }
    if (p.endsWith('/git/blobs')) return json(201, { sha: `b${++seq}` });
    if (p.endsWith('/git/trees')) return json(201, { sha: `t${++seq}` });
    if (p.endsWith('/git/commits')) return json(201, { sha: `c${++seq}`, html_url: 'https://github.com/x' });
    if (p.endsWith('/git/refs/heads/main') && method === 'PATCH') {
      if (body.force !== false) return json(400, { message: 'force not allowed in test' });
      if (raceOnPatch) return json(422, { message: 'Update is not a fast forward' });
      head = body.sha;
      return json(200, {});
    }
    return json(404, { message: 'unexpected ' + p });
  };
  return { fetchImpl, calls, state };
}

test('令牌必须属于站点作者本人', async () => {
  const gh = fakeGitHub({ login: 'someone-else' });
  const client = createClient({ token: 'github_pat_x', owner: 'cwuom', repo: 'blog', fetchImpl: gh.fetchImpl });
  await assert.rejects(verifyToken(client, { owner: 'cwuom', branch: 'main' }), /只有 cwuom 本人/);
  const ok = fakeGitHub();
  const info = await verifyToken(createClient({ token: 'github_pat_x', owner: 'cwuom', repo: 'blog', fetchImpl: ok.fetchImpl }), { owner: 'cwuom', branch: 'main' });
  assert.equal(info.login, 'cwuom');
  assert.equal(info.expiresAt, '2026-12-31T08:00:00.000Z');
  // 请求不带 Cookie、不带 Referer，令牌只出现在 Authorization 头
  for (const c of ok.calls) {
    assert.equal(c.credentials, 'omit');
    assert.equal(c.referrerPolicy, 'no-referrer');
    assert.equal(c.auth, 'Bearer github_pat_x');
  }
});

test('发布：新文章若已存在同名文件则拒绝，编辑时远端被改过也拒绝', async () => {
  const gh = fakeGitHub({ files: { 'a.md': 'sha-a' } });
  const client = createClient({ token: 't', owner: 'cwuom', repo: 'blog', fetchImpl: gh.fetchImpl });
  await assert.rejects(commitFiles(client, { branch: 'main', message: 'm', files: [{ path: 'a.md', text: 'x' }], expect: [{ path: 'a.md', sha: null }] }), ConflictError);
  await assert.rejects(commitFiles(client, { branch: 'main', message: 'm', files: [{ path: 'a.md', text: 'x' }], expect: [{ path: 'a.md', sha: 'old-sha' }] }), ConflictError);
  assert.ok(!gh.calls.some((c) => c.method === 'POST'), '冲突时不应创建任何对象');
  const res = await commitFiles(client, { branch: 'main', message: 'm', files: [{ path: 'a.md', text: '新内容' }], expect: [{ path: 'a.md', sha: 'sha-a' }] });
  assert.equal(gh.state.head(), res.sha);
});

test('发布：分支期间被推进时不强推，路径不安全时拒绝', async () => {
  const gh = fakeGitHub({ raceOnPatch: true });
  const client = createClient({ token: 't', owner: 'cwuom', repo: 'blog', fetchImpl: gh.fetchImpl });
  await assert.rejects(commitFiles(client, { branch: 'main', message: 'm', files: [{ path: 'b.md', text: 'x' }] }), /新的提交/);
  for (const bad of ['../x.md', '.github/workflows/pwn.yml', '/abs.md', 'images/x.svg', 'images/x.html', 'src/a.js', 'other/a.md', 'site/package.json']) {
    await assert.rejects(commitFiles(client, { branch: 'main', message: 'm', files: [{ path: bad, text: 'x' }] }), /不允许写入/, bad);
  }
});

test('图片按内容寻址：远端已有相同内容跳过上传，内容不同拒绝覆盖', async () => {
  // 与 `printf hello | git hash-object --stdin` 一致
  assert.equal(await gitBlobSha(new TextEncoder().encode('hello')), 'b6fc4c620b67d95f953a5c1c1230aaab5db5a1b0');
  const img = { path: 'images/2026/aa.png', base64: 'AA==', sha: 'same-sha' };

  const same = fakeGitHub({ files: { 'images/2026/aa.png': 'same-sha' } });
  const c1 = createClient({ token: 't', owner: 'cwuom', repo: 'blog', fetchImpl: same.fetchImpl });
  await commitFiles(c1, { branch: 'main', message: 'm', files: [{ path: 'a.md', text: 'x' }, img] });
  assert.equal(same.calls.filter((c) => c.p.endsWith('/git/blobs')).length, 1, '相同内容的图片不重复上传');

  const diff = fakeGitHub({ files: { 'images/2026/aa.png': 'other-sha' } });
  const c2 = createClient({ token: 't', owner: 'cwuom', repo: 'blog', fetchImpl: diff.fetchImpl });
  await assert.rejects(commitFiles(c2, { branch: 'main', message: 'm', files: [{ path: 'a.md', text: 'x' }, img] }), (e) => e instanceof ConflictError && e.path === img.path);
  assert.ok(!diff.calls.some((c) => c.method === 'POST'), '冲突时不应创建任何对象');

  const fresh = fakeGitHub();
  const c3 = createClient({ token: 't', owner: 'cwuom', repo: 'blog', fetchImpl: fresh.fetchImpl });
  await commitFiles(c3, { branch: 'main', message: 'm', files: [{ path: 'a.md', text: 'x' }, img] });
  assert.equal(fresh.calls.filter((c) => c.p.endsWith('/git/blobs')).length, 2);
});

test('浏览器禁用存储时，写入如实失败而不是假装成功', () => {
  const s = safeStorage(() => {
    throw new Error('SecurityError');
  });
  assert.equal(s.getItem('k'), null);
  assert.equal(s.length, 0);
  assert.throws(() => s.setItem('k', 'v'), /禁用/);
});

test('可写路径白名单', () => {
  assert.equal(isPublishablePath('文章.md'), true);
  assert.equal(isPublishablePath('posts/2026/a.md'), true);
  assert.equal(isPublishablePath('images/2026/abc.png'), true);
  assert.equal(isPublishablePath('images/2026/abc.svg'), false);
  assert.equal(isPublishablePath('README.md/../x.md'), false);
});

test('本地预览服务器只接受本机主机名（防 DNS 重绑定）', () => {
  assert.equal(isLocalHost('127.0.0.1:4321', 4321), true);
  assert.equal(isLocalHost('localhost:4321', 4321), true);
  for (const h of ['evil.example:4321', '127.0.0.1:80', 'localhost', '127.0.0.1.nip.io:4321', undefined, '']) assert.equal(isLocalHost(h, 4321), false, String(h));
});

test('本地预览服务器不允许路径穿越', async () => {
  const root = mkdtempSync(path.join(tmpdir(), 'blog-static-'));
  mkdirSync(path.join(root, 'posts', '中文'), { recursive: true });
  writeFileSync(path.join(root, 'posts', '中文', 'index.html'), 'ok');
  writeFileSync(path.join(root, 'index.html'), 'home');
  assert.equal((await resolveStatic(root, '/')).status, 200);
  assert.equal((await resolveStatic(root, '/posts/%E4%B8%AD%E6%96%87/')).status, 200);
  assert.equal((await resolveStatic(root, '/posts/%E4%B8%AD%E6%96%87')).status, 301);
  for (const evil of ['/../package.json', '/%2e%2e/%2e%2e/etc/passwd', '/posts/..%2f..%2f..%2fetc/passwd', '/%00', '/..\\..\\x', '/%E0%A4%A']) {
    const r = await resolveStatic(root, evil);
    assert.notEqual(r.status, 200, evil);
    if (r.file) assert.ok(r.file.startsWith(root), evil);
  }
});
