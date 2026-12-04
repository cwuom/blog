import { toB64 } from './vault.js';
import { gitBlobSha } from './publish.js';

export const MAX_IMAGE_BYTES = 8 * 1024 * 1024;

// 只接受位图。SVG 可以内嵌脚本，同源托管后直接打开就能执行，所以不允许上传
const SIGNATURES = [
  { ext: 'png', test: (b) => b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47 },
  { ext: 'jpg', test: (b) => b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff },
  { ext: 'gif', test: (b) => b[0] === 0x47 && b[1] === 0x49 && b[2] === 0x46 && b[3] === 0x38 },
  { ext: 'webp', test: (b) => b[0] === 0x52 && b[1] === 0x49 && b[2] === 0x46 && b[3] === 0x46 && b[8] === 0x57 && b[9] === 0x45 && b[10] === 0x42 && b[11] === 0x50 },
  { ext: 'avif', test: (b) => b[4] === 0x66 && b[5] === 0x74 && b[6] === 0x79 && b[7] === 0x70 && b[8] === 0x61 && b[9] === 0x76 && b[10] === 0x69 && b[11] === 0x66 },
];

/** 按文件头判断真实类型，不信任扩展名与 MIME */
export function sniffImage(bytes) {
  const hit = SIGNATURES.find((s) => bytes.length >= 12 && s.test(bytes));
  return hit ? hit.ext : null;
}

export async function prepareImage(file, { imageDir, now = new Date() }) {
  if (file.size > MAX_IMAGE_BYTES) throw new Error(`${file.name || '图片'} 超过 8 MB，请压缩后再上传。`);
  const bytes = new Uint8Array(await file.arrayBuffer());
  const ext = sniffImage(bytes);
  if (!ext) throw new Error(`${file.name || '文件'} 不是支持的图片格式（PNG、JPEG、GIF、WebP、AVIF）。`);
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
  const hex = Array.from(digest.slice(0, 8), (x) => x.toString(16).padStart(2, '0')).join('');
  const path = `${imageDir}/${now.getFullYear()}/${hex}.${ext}`;
  const alt = (file.name || 'image').replace(/\.[^.]+$/, '').replace(/[[\]\n\r]/g, ' ').trim().slice(0, 80) || 'image';
  return { path, alt, sha: await gitBlobSha(bytes), base64: toB64(bytes), url: URL.createObjectURL(new Blob([bytes], { type: ext === 'jpg' ? 'image/jpeg' : `image/${ext}` })), size: bytes.length };
}
