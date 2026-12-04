// 站点配置。内容、作者信息、日期都来自 GitHub 仓库，这里只放“怎么取”和“发布到哪”。
// 生产环境的 url / basePath 可用环境变量 SITE_URL / BASE_PATH 覆盖（GitHub Actions 里会用到）。
export default {
  lang: 'zh-CN',
  timezone: 'Asia/Shanghai',

  // 留空则使用 GitHub 个人资料里的 name（目前是 INTENTION）
  title: '',
  // 首页大标题下的一句话，也用作站点简介（meta description / RSS）。
  // 留空则首页不显示，站点简介改用“站名 的博客”
  tagline: '',
  // 关于页的题记，一项一行；不需要就留空数组
  epigraph: [
    '物各有性，水至淡，盐得味。',
    '水加水还是水，盐加盐还是盐。',
    '酸甜苦辣咸，五味调和，共存相生，百味纷呈。',
    '物如此，事犹是，人亦然。',
  ],

  // 生产环境地址。绑定自定义域名后改成 https://你的域名 并把 basePath 设为 '/'
  url: 'https://cwuom.github.io/blog',
  basePath: '/blog/',

  github: {
    owner: 'cwuom',
    repo: 'blog',
    branch: 'main',
  },

  content: {
    // 仓库根目录与 posts/ 下的 .md 都视为文章，以下文件除外
    exclude: ['README.md', 'LICENSE.md', 'CHANGELOG.md'],
    // 在线写作上传图片时存放的目录（相对仓库根目录）
    imageDir: 'images',
  },

  // 评论与点赞：GitHub Discussions + giscus。
  // repoId / categoryId 可运行 `npm run giscus` 自动获取（需先开启 Discussions 并安装 giscus App）。
  giscus: {
    repoId: 'R_kgDOUuhARQ',
    category: 'Announcements',
    categoryId: 'DIC_kwDOUuhARc4DMknJ',
    lang: 'zh-CN',
    reactionsEnabled: true,
    inputPosition: 'top',
  },

  writer: {
    // 写作页闲置多少分钟后自动锁定并清除内存中的令牌
    idleLockMinutes: 30,
    // 生成令牌链接默认的有效期（天）
    tokenDays: 30,
  },
};
