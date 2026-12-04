import { encodePath, GitHubError } from './api.js';
import { isSafeRepoPath } from '../../shared/slug.js';

export class ConflictError extends Error {
  constructor(path, expected, actual, message) {
    super(message || (expected ? `GitHub 上的 ${path} 在你打开之后被修改过。` : `仓库里已经有 ${path} 了。`));
    this.name = 'ConflictError';
    this.path = path;
    this.expected = expected;
    this.actual = actual;
  }
}

/** 写作页只能写两类文件：根目录或 posts/ 下的 .md，图片目录下的位图。其他路径（如 .github/、脚本）一律拒绝 */
export function isPublishablePath(p, imageDir = 'images') {
  if (!isSafeRepoPath(p)) return false;
  if (/\.md$/i.test(p)) return !p.includes('/') || p.startsWith('posts/');
  return p.startsWith(`${imageDir}/`) && /\.(png|jpe?g|gif|webp|avif)$/i.test(p);
}

function b64FromUtf8(str) {
  const bytes = new TextEncoder().encode(str);
  let bin = '';
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
  return btoa(bin);
}

export function utf8FromB64(b64) {
  const bin = atob(String(b64).replace(/\s+/g, ''));
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return new TextDecoder().decode(bytes);
}

/** 与 `git hash-object` 相同的 blob sha：sha1("blob <长度>\0" + 内容) */
export async function gitBlobSha(bytes) {
  const head = new TextEncoder().encode(`blob ${bytes.length}\0`);
  const all = new Uint8Array(head.length + bytes.length);
  all.set(head);
  all.set(bytes, head.length);
  const d = new Uint8Array(await crypto.subtle.digest('SHA-1', all));
  return Array.from(d, (x) => x.toString(16).padStart(2, '0')).join('');
}

/** 读取文件当前的 blob sha；不存在返回 null */
export async function blobShaAt(client, path, ref) {
  const res = await client.get(`${client.repoPath}/contents/${encodePath(path)}?ref=${encodeURIComponent(ref)}`, { allow404: true });
  if (!res.data) return null;
  if (Array.isArray(res.data) || res.data.type !== 'file') throw new ConflictError(path, 'file', 'directory');
  return res.data.sha;
}

export async function loadFile(client, path, branch) {
  const res = await client.get(`${client.repoPath}/contents/${encodePath(path)}?ref=${encodeURIComponent(branch)}`);
  const d = res.data;
  if (!d || d.type !== 'file') throw new GitHubError(404, `${path} 不是文件`);
  let content = d.content;
  if (!content && d.size > 0) {
    const blob = await client.get(`${client.repoPath}/git/blobs/${d.sha}`);
    content = blob.data.content;
  }
  return { sha: d.sha, text: utf8FromB64(content || '') };
}

/**
 * 一次性提交多个文件（文章 + 图片）：blob → tree → commit → 快进更新分支。
 * - expect 中列出的路径会先比对当前 sha（null 表示必须不存在），防止覆盖别人刚做的修改
 * - 带 sha 的文件（图片）按内容寻址：远端已有同样内容就跳过上传，内容不同则拒绝，绝不静默覆盖
 * - 更新分支时 force=false，期间若有新提交会失败而不是覆盖
 */
export async function commitFiles(client, { branch, files, message, expect = [], imageDir = 'images', onStep = () => {} }) {
  if (!files.length) throw new Error('没有需要提交的文件');
  for (const f of files) {
    if (!isPublishablePath(f.path, imageDir)) throw new Error(`不允许写入的文件路径：${f.path}`);
  }
  const refPath = `${client.repoPath}/git/ref/heads/${encodePath(branch)}`;
  onStep('读取分支');
  const ref = await client.get(refPath);
  const headSha = ref.data.object.sha;
  const head = await client.get(`${client.repoPath}/git/commits/${headSha}`);

  onStep('检查冲突');
  for (const e of expect) {
    const actual = await blobShaAt(client, e.path, headSha);
    if (actual !== e.sha) throw new ConflictError(e.path, e.sha, actual);
  }

  const upload = [];
  for (const f of files) {
    if (!f.sha) {
      upload.push(f);
      continue;
    }
    const actual = await blobShaAt(client, f.path, headSha);
    if (actual === f.sha) continue;
    if (actual) throw new ConflictError(f.path, null, actual, `仓库里已经有 ${f.path}，但内容和这张图片不同。`);
    upload.push(f);
  }

  const tree = [];
  for (let i = 0; i < upload.length; i++) {
    const f = upload[i];
    onStep(`上传文件 ${i + 1}/${upload.length}`);
    const content = f.base64 != null ? f.base64 : b64FromUtf8(f.text);
    const blob = await client.post(`${client.repoPath}/git/blobs`, { content, encoding: 'base64' });
    tree.push({ path: f.path, mode: '100644', type: 'blob', sha: blob.data.sha });
  }

  onStep('生成提交');
  const newTree = await client.post(`${client.repoPath}/git/trees`, { base_tree: head.data.tree.sha, tree });
  const commit = await client.post(`${client.repoPath}/git/commits`, { message, tree: newTree.data.sha, parents: [headSha] });

  onStep('更新分支');
  await client.patch(`${client.repoPath}/git/refs/heads/${encodePath(branch)}`, { sha: commit.data.sha, force: false });
  return { sha: commit.data.sha, url: commit.data.html_url, blobs: tree };
}
