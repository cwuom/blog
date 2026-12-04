import { initTheme } from './theme.js';
import { initSearch } from './search.js';
import { initPost } from './post.js';
import { initGiscus } from './giscus.js';
import { initWordmark } from './wordmark.js';

function ready(fn) {
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', fn);
  else fn();
}

ready(() => {
  // giscus 登录回跳会在 URL 上带 session，最先处理并从地址栏清掉
  initGiscus();
  initTheme();
  initSearch();
  initPost();
  initWordmark();
});
