import { createReadStream } from 'node:fs';
import { stat } from 'node:fs/promises';
import path from 'node:path';

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.xml': 'application/xml; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.avif': 'image/avif',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
  '.woff': 'font/woff',
  '.pdf': 'application/pdf',
  '.mp4': 'video/mp4',
  '.webm': 'video/webm',
  '.mp3': 'audio/mpeg',
};

/**
 * 把请求路径映射到 root 内的文件；任何试图跳出 root 的路径返回 null。
 * 行为尽量贴近 GitHub Pages：目录取 index.html，缺少结尾斜杠的目录做 301。
 */
/**
 * 本地预览只认自己的主机名。DNS 重绑定攻击会让恶意域名解析到 127.0.0.1，
 * 浏览器把它当同源，Host 头却仍是攻击者的域名，借此可以读到未发布的草稿。
 */
export function isLocalHost(host, port) {
  return host === `127.0.0.1:${port}` || host === `localhost:${port}`;
}

export async function resolveStatic(root, urlPath, base = '/') {
  let pathname;
  try {
    pathname = decodeURIComponent(urlPath);
  } catch {
    return { status: 400 };
  }
  if (pathname.includes('\0') || pathname.includes('\\')) return { status: 400 };
  if (!pathname.startsWith(base)) return { status: 404 };
  const rel = pathname.slice(base.length);
  const abs = path.resolve(root, `.${path.posix.sep}${rel}`);
  if (abs !== root && !abs.startsWith(root + path.sep)) return { status: 403 };
  try {
    const s = await stat(abs);
    if (s.isDirectory()) {
      if (!pathname.endsWith('/')) return { status: 301, location: `${urlPath}/` };
      const index = path.join(abs, 'index.html');
      const si = await stat(index);
      return { status: 200, file: index, size: si.size };
    }
    return { status: 200, file: abs, size: s.size };
  } catch {
    return { status: 404 };
  }
}

export async function serveStatic(req, res, { root, base = '/', headers = {} }) {
  const url = new URL(req.url, 'http://localhost');
  const r = await resolveStatic(root, url.pathname, base);
  if (r.status === 301) {
    res.writeHead(301, { Location: r.location + url.search, ...headers });
    return res.end();
  }
  if (r.status !== 200) {
    const notFound = path.join(root, '404.html');
    try {
      await stat(notFound);
      res.writeHead(r.status === 404 ? 404 : r.status, { 'Content-Type': MIME['.html'], ...headers });
      return createReadStream(notFound).pipe(res);
    } catch {
      res.writeHead(r.status, { 'Content-Type': 'text/plain; charset=utf-8', ...headers });
      return res.end(String(r.status));
    }
  }
  res.writeHead(200, {
    'Content-Type': MIME[path.extname(r.file).toLowerCase()] || 'application/octet-stream',
    'Content-Length': r.size,
    'X-Content-Type-Options': 'nosniff',
    ...headers,
  });
  if (req.method === 'HEAD') return res.end();
  createReadStream(r.file).pipe(res);
}
