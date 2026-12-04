// 读取仓库的 Discussions 分类 ID，写回 site.config.mjs。只读查询，使用本机 gh CLI 的登录状态。
import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { ROOT } from '../src/lib/paths.mjs';

const configFile = path.join(ROOT, 'site.config.mjs');
const config = (await import(pathToFileURL(configFile).href)).default;
const { owner, repo } = config.github;
const want = config.giscus.category;

const query = 'query($o:String!,$r:String!){repository(owner:$o,name:$r){id hasDiscussionsEnabled discussionCategories(first:50){nodes{id name isAnswerable}}}}';
let data;
try {
  data = JSON.parse(execFileSync('gh', ['api', 'graphql', '-f', `query=${query}`, '-F', `o=${owner}`, '-F', `r=${repo}`], { encoding: 'utf8' }));
} catch (err) {
  console.error('调用 gh 失败。请先安装 GitHub CLI 并执行 gh auth login。');
  process.exit(1);
}

const r = data.data.repository;
if (!r.hasDiscussionsEnabled) {
  console.error(`仓库 ${owner}/${repo} 还没有启用 Discussions：到 Settings → General → Features 勾选 Discussions 后再运行。`);
  process.exit(1);
}
const cat = r.discussionCategories.nodes.find((c) => c.name === want);
if (!cat) {
  console.error(`找不到名为“${want}”的分类。现有分类：${r.discussionCategories.nodes.map((c) => c.name).join('、')}`);
  console.error('可以在 site.config.mjs 的 giscus.category 改成其中之一（建议用 Announcements：只有你和 giscus 能新建讨论）。');
  process.exit(1);
}

let src = readFileSync(configFile, 'utf8');
src = src.replace(/repoId: '[^']*'/, `repoId: '${r.id}'`).replace(/categoryId: '[^']*'/, `categoryId: '${cat.id}'`);
writeFileSync(configFile, src);
console.log(`已写入 site.config.mjs：repoId=${r.id} categoryId=${cat.id}（${cat.name}）`);
console.log('还需要两步：');
console.log(`1. 安装 giscus App 并只授权 ${owner}/${repo}：https://github.com/apps/giscus`);
console.log('2. 在仓库根目录放一个 giscus.json，限制只有你的站点能嵌入评论区（示例见 deploy/giscus.json）。');
