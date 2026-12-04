const base = document.documentElement.getAttribute('data-base') || '/';
const isMac = /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent);

let indexPromise = null;
let overlay = null;
let input = null;
let list = null;
let status = null;
let lastFocus = null;
let active = -1;
let results = [];

function loadIndex() {
  if (!indexPromise) {
    indexPromise = fetch(`${base}search.json`, { credentials: 'same-origin' })
      .then((r) => {
        if (!r.ok) throw new Error(String(r.status));
        return r.json();
      })
      .then((docs) =>
        docs.map((d) => ({
          ...d,
          lt: d.t.toLowerCase(),
          lh: (d.h || '').toLowerCase(),
          ls: (d.s || '').toLowerCase(),
          lx: (d.x || '').toLowerCase(),
        })),
      )
      .catch((err) => {
        indexPromise = null;
        throw err;
      });
  }
  return indexPromise;
}

function count(hay, needle) {
  let n = 0;
  let i = hay.indexOf(needle);
  while (i !== -1 && n < 20) {
    n++;
    i = hay.indexOf(needle, i + needle.length);
  }
  return n;
}

export function search(docs, query) {
  const terms = query.toLowerCase().split(/\s+/).filter(Boolean);
  if (!terms.length) return [];
  const out = [];
  for (const d of docs) {
    let score = 0;
    let ok = true;
    for (const t of terms) {
      const s = count(d.lt, t) * 12 + count(d.lh, t) * 5 + count(d.ls, t) * 3 + count(d.lx, t);
      if (!s) {
        ok = false;
        break;
      }
      score += s;
    }
    if (ok) out.push({ doc: d, score });
  }
  return out.sort((a, b) => b.score - a.score).slice(0, 20);
}

function escapeRe(s) {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/** 用 DOM API 拼出带高亮的片段，不经 innerHTML，索引内容不会被当成 HTML 执行 */
function highlighted(text, terms) {
  const frag = document.createDocumentFragment();
  if (!terms.length) {
    frag.appendChild(document.createTextNode(text));
    return frag;
  }
  const re = new RegExp(`(${terms.map(escapeRe).join('|')})`, 'gi');
  text.split(re).forEach((part, i) => {
    if (!part) return;
    if (i % 2) {
      const m = document.createElement('mark');
      m.textContent = part;
      frag.appendChild(m);
    } else frag.appendChild(document.createTextNode(part));
  });
  return frag;
}

function snippet(doc, terms) {
  const src = doc.x || doc.s || '';
  const lower = doc.lx || doc.ls || '';
  let pos = -1;
  for (const t of terms) {
    pos = lower.indexOf(t);
    if (pos !== -1) break;
  }
  if (pos === -1) return doc.s || src.slice(0, 90);
  const start = Math.max(0, pos - 36);
  return (start ? '…' : '') + src.slice(start, pos + 64) + (pos + 64 < src.length ? '…' : '');
}

function setActive(i) {
  const items = list.querySelectorAll('[role="option"]');
  if (!items.length) return;
  active = (i + items.length) % items.length;
  items.forEach((el, idx) => el.setAttribute('aria-selected', String(idx === active)));
  input.setAttribute('aria-activedescendant', items[active].id);
  items[active].scrollIntoView({ block: 'nearest' });
}

async function run() {
  const q = input.value.trim();
  list.textContent = '';
  active = -1;
  input.removeAttribute('aria-activedescendant');
  if (!q) {
    status.textContent = '输入关键词，搜索标题、正文和代码。';
    return;
  }
  let docs;
  try {
    docs = await loadIndex();
  } catch (e) {
    status.textContent = '搜索索引加载失败，请检查网络后重试。';
    return;
  }
  if (q !== input.value.trim()) return;
  const terms = q.toLowerCase().split(/\s+/).filter(Boolean);
  results = search(docs, q);
  status.textContent = results.length ? `找到 ${results.length} 篇` : `没有包含“${q}”的文章。`;
  results.forEach((r, i) => {
    const li = document.createElement('li');
    li.id = `search-opt-${i}`;
    li.setAttribute('role', 'option');
    li.setAttribute('aria-selected', 'false');
    const a = document.createElement('a');
    a.href = r.doc.u;
    a.tabIndex = -1;
    const t = document.createElement('span');
    t.className = 'search-title';
    t.appendChild(highlighted(r.doc.t, terms));
    const s = document.createElement('span');
    s.className = 'search-snippet';
    s.appendChild(highlighted(snippet(r.doc, terms), terms));
    a.appendChild(t);
    a.appendChild(s);
    li.appendChild(a);
    li.addEventListener('mousemove', () => active !== i && setActive(i));
    list.appendChild(li);
  });
  if (results.length) setActive(0);
}

function build() {
  overlay = document.createElement('div');
  overlay.className = 'search-overlay';
  overlay.hidden = true;
  overlay.innerHTML = `<div class="search-panel" role="dialog" aria-modal="true" aria-label="搜索文章">
    <div class="search-field">
      <svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true"><circle cx="10.5" cy="10.5" r="6.5" fill="none" stroke="currentColor" stroke-width="1.8"/><path d="m15.5 15.5 5 5" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg>
      <input type="search" role="combobox" aria-expanded="true" aria-controls="search-list" aria-autocomplete="list" placeholder="搜索标题、正文或命令" autocomplete="off" spellcheck="false" enterkeyhint="go">
      <button type="button" class="search-close">关闭</button>
    </div>
    <p class="search-status" aria-live="polite"></p>
    <ul class="search-list" id="search-list" role="listbox" aria-label="搜索结果"></ul>
  </div>`;
  document.body.appendChild(overlay);
  input = overlay.querySelector('input');
  list = overlay.querySelector('.search-list');
  status = overlay.querySelector('.search-status');

  let t = null;
  input.addEventListener('input', () => {
    clearTimeout(t);
    t = setTimeout(run, 80);
  });
  input.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setActive(active + 1);
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setActive(active - 1);
    } else if (e.key === 'Enter') {
      const a = list.querySelectorAll('[role="option"] a')[active];
      if (a) {
        e.preventDefault();
        window.location.href = a.href;
      }
    }
  });
  overlay.querySelector('.search-close').addEventListener('click', close);
  overlay.addEventListener('mousedown', (e) => {
    if (e.target === overlay) close();
  });
  overlay.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      e.preventDefault();
      close();
    } else if (e.key === 'Tab') {
      // 焦点留在对话框内：输入框与关闭按钮之间循环
      const focusables = [input, overlay.querySelector('.search-close')];
      const i = focusables.indexOf(document.activeElement);
      e.preventDefault();
      focusables[(i + (e.shiftKey ? -1 : 1) + focusables.length) % focusables.length].focus();
    }
  });
}

function open() {
  if (!overlay) build();
  if (!overlay.hidden) return;
  lastFocus = document.activeElement;
  overlay.hidden = false;
  document.documentElement.classList.add('is-locked');
  input.focus();
  input.select();
  run();
  loadIndex().catch(() => {});
}

function close() {
  if (!overlay || overlay.hidden) return;
  overlay.hidden = true;
  document.documentElement.classList.remove('is-locked');
  if (lastFocus && lastFocus.focus) lastFocus.focus();
}

export function initSearch() {
  document.querySelectorAll('[data-kbd]').forEach((k) => {
    k.textContent = isMac ? '⌘K' : 'Ctrl K';
  });
  document.querySelectorAll('[data-search-open]').forEach((b) => {
    b.setAttribute('aria-label', `搜索（${isMac ? '⌘K' : 'Ctrl+K'}）`);
    b.addEventListener('click', open);
  });
  document.addEventListener('keydown', (e) => {
    const tag = (e.target && e.target.tagName) || '';
    const typing = /INPUT|TEXTAREA|SELECT/.test(tag) || (e.target && e.target.isContentEditable);
    if ((e.key === 'k' || e.key === 'K') && (e.metaKey || e.ctrlKey)) {
      e.preventDefault();
      open();
    } else if (e.key === '/' && !typing && !e.metaKey && !e.ctrlKey && !e.altKey) {
      e.preventDefault();
      open();
    }
  });
}
