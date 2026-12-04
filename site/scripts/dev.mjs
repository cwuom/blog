import { execFile } from 'node:child_process';
import { watch } from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { contentDir, DIST, ROOT, syncContent } from '../src/lib/paths.mjs';
import { isLocalHost, serveStatic } from '../src/lib/static-server.mjs';

const HOST = '127.0.0.1';
const PORT = Number(process.env.PORT || 4321);
const ORIGIN = `http://${HOST}:${PORT}`;
const offline = process.argv.includes('--offline');
const log = (msg) => console.log(`[dev] ${msg}`);

let dir = offline ? await contentDir() : await syncContent({ log }).catch((err) => {
  log(`同步失败，使用本地已有内容：${err.message}`);
  return contentDir();
});

const clients = new Set();
let building = null;
let pending = false;

// 每次构建都在子进程里跑，模板与库代码的修改无需重启即可生效
function runBuild(offlineBuild) {
  return new Promise((resolve) => {
    const args = [path.join(ROOT, 'scripts/build.mjs'), '--dev', '--no-sync'];
    if (offlineBuild) args.push('--offline');
    execFile(
      process.execPath,
      args,
      { cwd: ROOT, env: { ...process.env, SITE_URL: ORIGIN, BASE_PATH: '/', CONTENT_DIR: dir }, timeout: 120_000 },
      (err, stdout, stderr) => {
        if (stdout) process.stdout.write(stdout);
        if (stderr) process.stderr.write(stderr);
        resolve(!err);
      },
    );
  });
}

async function rebuild(reason) {
  if (building) {
    pending = true;
    return building;
  }
  building = runBuild(true).then((ok) => {
    if (ok) for (const res of clients) res.write(`event: reload\ndata: ${JSON.stringify(reason)}\n\n`);
  });
  await building;
  building = null;
  if (pending) {
    pending = false;
    await rebuild('queued');
  }
}

// 首次构建联网取一次 GitHub 资料，之后的增量构建都用缓存
await runBuild(offline);

const RELOAD_JS = "(function(){if(!window.EventSource)return;var es=new EventSource('/__dev/events');es.addEventListener('reload',function(){location.reload()});})();";

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, ORIGIN);
  const noStore = { 'Cache-Control': 'no-store' };
  if (!isLocalHost(req.headers.host, PORT)) {
    res.writeHead(421, { 'Content-Type': 'text/plain; charset=utf-8', ...noStore });
    return res.end('Misdirected Request');
  }

  if (url.pathname === '/__dev/reload.js') {
    res.writeHead(200, { 'Content-Type': 'text/javascript; charset=utf-8', ...noStore });
    return res.end(RELOAD_JS);
  }
  if (url.pathname === '/__dev/events') {
    res.writeHead(200, { 'Content-Type': 'text/event-stream', Connection: 'keep-alive', ...noStore });
    res.write(': connected\n\n');
    clients.add(res);
    req.on('close', () => clients.delete(res));
    return;
  }
  if (url.pathname === '/__dev/sync') {
    // 只接受本页面发起的 POST，防止其他网站借浏览器触发本地命令
    const origin = req.headers.origin;
    if (req.method !== 'POST' || (origin !== ORIGIN && origin !== `http://localhost:${PORT}`)) {
      res.writeHead(403, noStore);
      return res.end();
    }
    try {
      if (!process.env.CONTENT_DIR) dir = await syncContent({ log });
      await rebuild('sync');
      res.writeHead(200, { 'Content-Type': 'application/json', ...noStore });
      return res.end('{"ok":true}');
    } catch (err) {
      res.writeHead(500, { 'Content-Type': 'application/json', ...noStore });
      return res.end(JSON.stringify({ ok: false, error: err.message }));
    }
  }
  if (building) await building;
  return serveStatic(req, res, { root: DIST, base: '/', headers: noStore });
});

server.listen(PORT, HOST, () => log(`本地预览：${ORIGIN}/`));

let timer = null;
const schedule = (reason) => {
  clearTimeout(timer);
  timer = setTimeout(() => rebuild(reason), 120);
};
const ignore = (f) => !f || f.includes('.git') || f.startsWith('dist') || f.includes('node_modules');
watch(path.join(ROOT, 'src'), { recursive: true }, (_e, f) => !ignore(f) && schedule(`src/${f}`));
watch(path.join(ROOT, 'site.config.mjs'), () => schedule('site.config.mjs'));
watch(dir, { recursive: true }, (_e, f) => !ignore(f) && schedule(`content/${f}`));

for (const sig of ['SIGINT', 'SIGTERM']) {
  process.on(sig, () => {
    for (const res of clients) res.end();
    server.close(() => process.exit(0));
  });
}
