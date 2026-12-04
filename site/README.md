# INTENTION 博客站点

把 GitHub 仓库 [cwuom/blog](https://github.com/cwuom/blog) 里的 Markdown 构建成静态站点，部署到 GitHub Pages。

- **内容**：仓库根目录（以及 `posts/` 下）的每个 `.md` 文件就是一篇文章。
- **日期**：发布时间取文件第一次提交的时间，更新时间取最近一次提交；文章侧栏列出完整修订历史。
- **作者信息**：名字、头像、简介取自 GitHub 个人资料，头像在构建时下载随站点发布。
- **点赞与评论**：GitHub Discussions + giscus，需要登录 GitHub。
- **在线写作**：`/write/` 页面，用只对本仓库有写权限的细粒度令牌直接提交到 GitHub。

## 本地预览

需要 Node.js 20 及以上和 git。

```bash
npm install
npm run dev
```

打开 <http://127.0.0.1:4321/>。`dev` 会先从 GitHub 拉取最新文章到 `.content/blog`（只读镜像），修改 `src/`、`site.config.mjs` 或镜像里的文件会自动重建并刷新浏览器。离线时用 `node scripts/dev.mjs --offline`。

其他命令：

| 命令 | 作用 |
|---|---|
| `npm run build` | 拉取最新内容并生成生产版本到 `dist/` |
| `npm run sync` | 只更新内容镜像 |
| `npm test` | 单元测试与构建集成测试 |
| `npm run giscus` | 读取 Discussions 分类 ID 写入配置（需要 `gh` 已登录） |

## 写文章

两种方式，结果一样：

1. 直接在 GitHub 上新建或编辑 `.md` 文件（和现在一样）。
2. 打开站点的 `/write/`（页脚的“写作”）。第一次使用时按页面提示创建细粒度令牌：
   - Repository access 选 **Only select repositories → cwuom/blog**
   - 权限只需要 **Contents: Read and write**（链接已预填）
   - 有效期建议 30 天以内

写作页支持新建和编辑文章、粘贴或拖入图片（存到 `images/年份/`）、本机自动保存草稿、发布前冲突检查。发布后 GitHub Actions 会自动构建，页面会提示何时上线。

文章开头可以写可选的 frontmatter：

```yaml
---
slug: my-post        # 自定义网址，默认由文件名生成
tags: [AI, 工程]
summary: 一句话摘要   # 默认取正文开头
date: 2026-01-01     # 覆盖发布时间（默认取第一次提交）
draft: true          # 不在站点上显示
---
```

改文件名会改变文章网址，也会和原来的评论断开关联；需要改名时用 `slug` 保留旧网址。

## 部署到 GitHub Pages

站点代码在 `cwuom/blog` 仓库的 `site/` 目录，文章在仓库根目录。向 `main` 推送任何改动（包括在写作页发布文章）都会触发 `.github/workflows/pages.yml`：安装依赖、跑测试、构建并发布到 GitHub Pages。另外每 6 小时自动重建一次，刷新点赞与评论数。

相关设置：

- 仓库 Settings → Pages → Source 为 **GitHub Actions**。
- 评论区用 Discussions 的 Announcements 分类，并已安装 [giscus App](https://github.com/apps/giscus)（只授权本仓库）。分类改名后运行 `npm run giscus` 重新写入 ID。
- 仓库根目录的 `giscus.json` 限制只有本站和本地预览能嵌入评论区。
- 站点网址由工作流从 Pages 设置读取（`site.config.mjs` 里的 `url` / `basePath` 只在本地构建时使用），绑定或更换自定义域名后不用改代码，只需把新域名加进 `giscus.json` 的 `origins`。

## 安全设计

- **写作令牌**：只接受 `github_pat_` 细粒度令牌，并校验属于站点作者本人；默认只在内存中，闲置 30 分钟自动清除。选择“记住”时用口令经 PBKDF2-SHA256（60 万次）派生 AES-256-GCM 密钥加密后存本机，连续输错口令会逐步延迟。
- **写作页隔离**：独立的 CSP（`default-src 'none'`，网络只允许 `api.github.com`，禁止表单提交和被嵌入），不加载任何第三方脚本；请求不带 Cookie 和 Referer；页面拒绝在 iframe 中运行以防点击劫持。
- **提交安全**：Git Data API 一次提交全部文件，分支只做快进更新（`force: false`）；编辑时比对文件的 blob sha，远端被改过就停止，不会覆盖；文件路径限制在根目录、`posts/` 与图片目录，不能写入 `.github/` 等位置。
- **内容清洗**：构建期 `sanitize-html` 白名单清洗正文，写作预览用 DOMPurify；frontmatter 用安全的 YAML 解析器（不支持执行代码）。上传图片按文件头识别格式，拒绝 SVG。
- **公开页面**：CSP 只允许本站脚本（主题初始化脚本用哈希放行）与 giscus 的 iframe；giscus 由自写的加载器挂载，页面上不执行第三方脚本。
- **同源提醒**：`cwuom.github.io` 下的所有项目站点共享同一个源（localStorage 互通）。绑定独立的自定义域名能把写作页与其他项目隔离开，推荐这样做。

## 目录

```
site.config.mjs        站点配置
scripts/               dev / build / sync / giscus 命令
src/lib/               构建：读取内容、git 日期、渲染、清洗、打包、订阅
src/shared/            构建与写作页共用：Markdown 规则、slug、frontmatter
src/templates/         页面模板
src/client/            浏览器脚本；write/ 为写作页
src/styles/            样式；giscus-*.css 为评论区主题
test/                  node:test 测试
```

## 字体与许可

标题使用得意黑 Smiley Sans，正文拉丁字母与代码使用 IBM Plex Sans / Plex Mono，均为 SIL Open Font License 1.1，随站点自托管。giscus 主题基于 GitHub Primer 配色（MIT）。
