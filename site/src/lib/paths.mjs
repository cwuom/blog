import { existsSync } from 'node:fs';
import { mkdir } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { git } from './git.mjs';

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
export const DIST = path.join(ROOT, 'dist');

/**
 * 内容目录：默认是从 GitHub 克隆到 .content/<repo> 的只读镜像；
 * 部署到博客仓库本身时用 CONTENT_DIR 指向仓库根目录。
 */
export async function contentDir() {
  if (process.env.CONTENT_DIR) return path.resolve(ROOT, process.env.CONTENT_DIR);
  const { github } = (await import(pathToFileURL(path.join(ROOT, 'site.config.mjs')).href)).default;
  return path.join(ROOT, '.content', github.repo);
}

/** 克隆或快进更新内容镜像。只用 --ff-only，镜像里有本地改动时直接报错而不是覆盖。 */
export async function syncContent({ log = console.log } = {}) {
  const dir = await contentDir();
  if (process.env.CONTENT_DIR) {
    log(`使用 CONTENT_DIR=${dir}，跳过同步`);
    return dir;
  }
  const { github } = (await import(pathToFileURL(path.join(ROOT, 'site.config.mjs')).href)).default;
  const remote = `https://github.com/${github.owner}/${github.repo}.git`;
  if (existsSync(path.join(dir, '.git'))) {
    await git(dir, ['fetch', '--quiet', 'origin', github.branch]);
    await git(dir, ['checkout', '--quiet', github.branch]);
    await git(dir, ['merge', '--ff-only', '--quiet', `origin/${github.branch}`]);
    log(`已更新内容：${github.owner}/${github.repo}@${github.branch}`);
  } else {
    await mkdir(path.dirname(dir), { recursive: true });
    await git(path.dirname(dir), ['clone', '--quiet', '--branch', github.branch, remote, path.basename(dir)]);
    log(`已克隆内容：${remote}`);
  }
  return dir;
}
