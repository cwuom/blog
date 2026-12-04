import { build } from '../src/lib/build.mjs';
import { contentDir, DIST, ROOT, syncContent } from '../src/lib/paths.mjs';

const args = new Set(process.argv.slice(2));
const dev = args.has('--dev');

try {
  // CI 中内容已由 actions/checkout 准备好；本地默认先从 GitHub 拉取最新内容
  const dir = args.has('--no-sync') || process.env.CONTENT_DIR ? await contentDir() : await syncContent();
  await build({
    root: ROOT,
    contentDir: dir,
    outDir: DIST,
    mode: dev ? 'development' : 'production',
    offline: args.has('--offline'),
    log: (m) => console.log(dev ? `[dev] ${m}` : m),
  });
} catch (err) {
  console.error(err);
  process.exitCode = 1;
}
