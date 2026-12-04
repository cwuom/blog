import * as esbuild from 'esbuild';
import path from 'node:path';

// 浏览器兼容目标：2021 年以来的主流桌面与移动浏览器（含微信、QQ 等内置 WebView 的常见内核）
export const BROWSER_TARGET = ['es2020', 'chrome90', 'edge90', 'firefox88', 'safari14.1', 'ios14.5'];

/** 打包站点与写作页的 JS/CSS，文件名带内容哈希，便于 GitHub Pages 缓存。 */
export async function bundleAssets({ root, outDir, base, dev }) {
  const result = await esbuild.build({
    absWorkingDir: root,
    entryPoints: {
      site: 'src/client/site.js',
      write: 'src/client/write/main.js',
      'site-style': 'src/styles/site.css',
      'write-style': 'src/styles/write.css',
    },
    outdir: path.join(outDir, 'assets'),
    publicPath: `${base}assets/`,
    entryNames: dev ? '[name]' : '[name].[hash]',
    assetNames: 'fonts/[name].[hash]',
    bundle: true,
    format: 'iife',
    minify: !dev,
    sourcemap: dev ? 'inline' : false,
    target: BROWSER_TARGET,
    loader: { '.woff2': 'file', '.woff': 'file' },
    metafile: true,
    legalComments: 'none',
    logLevel: 'warning',
    define: { 'process.env.NODE_ENV': dev ? '"development"' : '"production"' },
  });
  const out = {};
  for (const [file, meta] of Object.entries(result.metafile.outputs)) {
    if (!meta.entryPoint) continue;
    const url = `${base}assets/${path.basename(file)}`;
    const key = {
      'src/client/site.js': 'siteJs',
      'src/client/write/main.js': 'writeJs',
      'src/styles/site.css': 'siteCss',
      'src/styles/write.css': 'writeCss',
    }[meta.entryPoint];
    if (key) out[key] = url;
  }
  return out;
}
