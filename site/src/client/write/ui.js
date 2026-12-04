// 只用 DOM API 构建界面，动态文本一律走 textContent，避免拼接 HTML 带来的注入风险
export function h(tag, attrs, ...children) {
  const el = document.createElement(tag);
  if (attrs) {
    for (const k of Object.keys(attrs)) {
      const v = attrs[k];
      if (v == null || v === false) continue;
      if (k === 'class') el.className = v;
      else if (k === 'text') el.textContent = v;
      else if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2).toLowerCase(), v);
      else if (k in el && typeof v !== 'string') el[k] = v;
      else el.setAttribute(k, v === true ? '' : String(v));
    }
  }
  append(el, children);
  return el;
}

function append(el, children) {
  for (const c of children) {
    if (c == null || c === false) continue;
    if (Array.isArray(c)) append(el, c);
    else el.appendChild(c instanceof Node ? c : document.createTextNode(String(c)));
  }
}

export function clear(el) {
  while (el.firstChild) el.removeChild(el.firstChild);
}

export function fmtDateTime(iso) {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const pad = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

export function fmtTime(d = new Date()) {
  const pad = (n) => String(n).padStart(2, '0');
  return `${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

/** 简单的模态对话框：焦点进入、Esc 关闭、关闭后焦点回到触发处 */
export function openDialog({ title, body, actions, onClose }) {
  const last = document.activeElement;
  const titleId = `dlg-${Math.random().toString(36).slice(2)}`;
  const panel = h('div', { class: 'w-dialog', role: 'dialog', 'aria-modal': 'true', 'aria-labelledby': titleId }, h('h2', { id: titleId, class: 'w-dialog-title', text: title }), h('div', { class: 'w-dialog-body' }, body), h('div', { class: 'w-dialog-actions' }, actions || []));
  const layer = h('div', { class: 'w-layer' }, panel);
  const close = () => {
    layer.remove();
    document.removeEventListener('keydown', onKey, true);
    if (last && last.focus) last.focus();
    if (onClose) onClose();
  };
  const onKey = (e) => {
    if (e.key === 'Escape' && !layer.hasAttribute('data-busy')) {
      e.stopPropagation();
      close();
    } else if (e.key === 'Tab') {
      const f = panel.querySelectorAll('button:not([disabled]), a[href], input:not([disabled]), textarea:not([disabled])');
      if (!f.length) return;
      const first = f[0];
      const lastEl = f[f.length - 1];
      if (e.shiftKey && document.activeElement === first) {
        e.preventDefault();
        lastEl.focus();
      } else if (!e.shiftKey && document.activeElement === lastEl) {
        e.preventDefault();
        first.focus();
      }
    }
  };
  document.addEventListener('keydown', onKey, true);
  document.body.appendChild(layer);
  const focusable = panel.querySelector('[data-autofocus]') || panel.querySelector('button, a[href], input, textarea');
  if (focusable) focusable.focus();
  return { close, layer, panel, setBusy: (b) => (b ? layer.setAttribute('data-busy', '') : layer.removeAttribute('data-busy')) };
}
