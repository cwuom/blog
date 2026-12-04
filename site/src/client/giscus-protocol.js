// giscus iframe 发给父页面的错误消息该怎么处理。与官方 client.js 的判断保持一致，单独成文件便于测试。

/**
 * - reload：登录凭据失效且本机存过 session，清掉后重新加载
 * - ignore：讨论尚未创建，属于正常情况，有人留言或点赞时 giscus 会自动创建
 * - fatal：配置或服务问题（未安装 giscus App、分类不存在、限流等），giscus 只会显示一行英文报错
 */
export function classifyGiscusError(message, hasStoredSession) {
  const m = String(message || '');
  if (/Bad credentials|Invalid state value|State has expired/.test(m) && hasStoredSession) return 'reload';
  if (/Discussion not found/i.test(m)) return 'ignore';
  return 'fatal';
}

/** 把 giscus 的英文报错翻成能照着做的提示；认不出的原样返回 */
export function explainGiscusError(message, repo) {
  const m = String(message || '');
  if (/not installed/i.test(m)) return `仓库 ${repo} 还没有安装 giscus App。`;
  if (/category/i.test(m)) return 'Discussions 分类不存在或已改名，需要重新运行 npm run giscus。';
  if (/rate limit/i.test(m)) return 'GitHub 接口调用次数暂时用完了，稍后再来。';
  if (/origin/i.test(m)) return '这个网址不在仓库 giscus.json 允许的 origins 里。';
  return m;
}
