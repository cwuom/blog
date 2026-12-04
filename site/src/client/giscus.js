import { effectiveTheme, onThemeChange } from './theme.js';
import { getItem, setItem, removeItem } from './storage.js';
import { classifyGiscusError, explainGiscusError } from './giscus-protocol.js';

// 按 giscus 官方 client.js 的协议自己挂载 iframe，这样页面上不需要执行第三方脚本，CSP 只放行 frame-src
const GISCUS_ORIGIN = 'https://giscus.app';
const SESSION_KEY = 'giscus-session';

let frame = null;
let host = null;
let cfg = null;
let params = null;
let slowTimer = null;
let slowNote = null;
// 超过这个时间 iframe 还没发来任何消息，多半是 giscus.app 在当前网络下打不开
const SLOW_MS = 15000;

function readSessionFromUrl(persist) {
  const url = new URL(window.location.href);
  const fromUrl = url.searchParams.get('giscus');
  url.searchParams.delete('giscus');
  const hash = url.hash;
  url.hash = '';
  const cleaned = url.toString();
  if (fromUrl) {
    // 立刻把 session 从地址栏移除，避免被复制分享或出现在 Referer 里
    window.history.replaceState(window.history.state, document.title, cleaned + hash);
    // 只有带评论区的页面才是 giscus 登录回跳的目标；别处带着这个参数多半是被人构造的链接，不保存
    if (!persist) return { session: '', cleaned, justSignedIn: false };
    setItem(SESSION_KEY, JSON.stringify(fromUrl));
    return { session: fromUrl, cleaned, justSignedIn: true };
  }
  let session = '';
  const saved = getItem(SESSION_KEY);
  if (saved) {
    try {
      session = JSON.parse(saved);
    } catch (e) {
      removeItem(SESSION_KEY);
    }
  }
  return { session, cleaned, justSignedIn: false };
}

function metaDescription() {
  const m = document.querySelector('meta[property="og:description"]') || document.querySelector('meta[name="description"]');
  return m ? m.content : '';
}

function themeUrl(theme) {
  return theme === 'dark' ? cfg.themes.dark : cfg.themes.light;
}

function src() {
  return `${GISCUS_ORIGIN}/${encodeURIComponent(cfg.lang)}/widget?${new URLSearchParams(params)}`;
}

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text) node.textContent = text;
  return node;
}

function discussionsLink() {
  const a = el('a', '', 'GitHub Discussions');
  a.href = cfg.discussions;
  return a;
}

function showSlow() {
  if (slowNote || !host) return;
  slowNote = el('p', 'giscus-slow');
  slowNote.setAttribute('role', 'status');
  slowNote.append('评论区由 giscus.app 提供，在当前网络下加载得比较慢。也可以直接去 ', discussionsLink(), ' 留言。');
  host.insertBefore(slowNote, frame);
}

function heard() {
  clearTimeout(slowTimer);
  if (slowNote) slowNote.remove();
  slowNote = null;
}

/** giscus 只会在 iframe 里显示一行英文报错，换成说明和去处 */
function showFailure(message) {
  window.removeEventListener('message', onMessage);
  if (frame) frame.remove();
  frame = null;
  const box = el('div', 'discuss-off');
  const p = el('p');
  p.append('评论区暂时无法加载。可以直接去 ', discussionsLink(), ' 留言或点赞。');
  box.appendChild(p);
  if (cfg.dev) {
    const hint = el('p', 'dev-hint', `本地预览提示：${explainGiscusError(message, cfg.repo)}`);
    if (/not installed/i.test(message)) {
      const a = el('a', '', '安装 giscus App');
      a.href = 'https://github.com/apps/giscus';
      hint.append(a, `，Repository access 只选 ${cfg.repo}。`);
    }
    box.appendChild(hint);
  }
  host.replaceChildren(box);
  host.classList.add('is-loaded');
}

function onMessage(event) {
  if (event.origin !== GISCUS_ORIGIN || !frame || event.source !== frame.contentWindow) return;
  const data = event.data;
  if (!data || typeof data !== 'object' || !data.giscus) return;
  heard();
  const g = data.giscus;
  if (typeof g.resizeHeight === 'number') frame.style.height = `${Math.max(150, Math.min(g.resizeHeight, 200000))}px`;
  if (g.signOut) {
    removeItem(SESSION_KEY);
    delete params.session;
    frame.src = src();
    return;
  }
  if (typeof g.error !== 'string') return;
  const action = classifyGiscusError(g.error, getItem(SESSION_KEY) !== null);
  if (action === 'reload') {
    removeItem(SESSION_KEY);
    delete params.session;
    frame.src = src();
  } else if (action === 'fatal') {
    showFailure(g.error);
  }
}

function mount(slot, session, cleaned) {
  host = slot;
  params = {
    origin: `${cleaned}#comments`,
    session,
    theme: themeUrl(effectiveTheme()),
    reactionsEnabled: cfg.reactionsEnabled,
    emitMetadata: '0',
    inputPosition: cfg.inputPosition,
    repo: cfg.repo,
    repoId: cfg.repoId,
    category: cfg.category,
    categoryId: cfg.categoryId,
    strict: '1',
    description: metaDescription(),
    backLink: cleaned,
    term: cfg.term,
  };
  if (!session) delete params.session;

  frame = document.createElement('iframe');
  frame.className = 'giscus-frame';
  frame.title = '评论与点赞';
  frame.setAttribute('scrolling', 'no');
  frame.setAttribute('allow', 'clipboard-write');
  frame.setAttribute('loading', 'lazy');
  frame.src = src();
  frame.addEventListener('load', () => slot.classList.add('is-loaded'));
  window.addEventListener('message', onMessage);
  slot.appendChild(frame);
  slowTimer = setTimeout(showSlow, SLOW_MS);

  onThemeChange((theme) => {
    if (!frame || !frame.contentWindow) return;
    frame.contentWindow.postMessage({ giscus: { setConfig: { theme: themeUrl(theme) } } }, GISCUS_ORIGIN);
  });
}

export function initGiscus() {
  const slot = document.querySelector('[data-giscus]');
  const state = readSessionFromUrl(Boolean(slot));
  if (!slot) return;
  try {
    cfg = JSON.parse(slot.getAttribute('data-giscus'));
  } catch (e) {
    return;
  }
  const go = () => mount(slot, state.session, state.cleaned);
  if (state.justSignedIn || window.location.hash === '#comments' || !('IntersectionObserver' in window)) {
    go();
    return;
  }
  // 滚动接近评论区时再加载，减少首屏请求，也避免没读到这里就连上第三方
  const io = new IntersectionObserver(
    (entries) => {
      if (entries.some((e) => e.isIntersecting)) {
        io.disconnect();
        go();
      }
    },
    { rootMargin: '600px 0px' },
  );
  io.observe(slot);
}
