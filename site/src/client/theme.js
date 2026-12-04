import { getItem, setItem, removeItem } from './storage.js';

const ORDER = ['system', 'light', 'dark'];
const LABEL = { system: '配色：跟随系统', light: '配色：浅色', dark: '配色：深色' };
const listeners = [];

const media = window.matchMedia ? window.matchMedia('(prefers-color-scheme: dark)') : null;

export function currentPreference() {
  const t = getItem('theme');
  return t === 'light' || t === 'dark' ? t : 'system';
}

/** 实际生效的明暗，供 giscus 等外部组件同步 */
export function effectiveTheme() {
  const pref = currentPreference();
  if (pref !== 'system') return pref;
  return media && media.matches ? 'dark' : 'light';
}

export function onThemeChange(fn) {
  listeners.push(fn);
}

function apply(pref) {
  const root = document.documentElement;
  if (pref === 'system') {
    root.removeAttribute('data-theme');
    removeItem('theme');
  } else {
    root.setAttribute('data-theme', pref);
    setItem('theme', pref);
  }
  document.querySelectorAll('[data-theme-toggle]').forEach((btn) => {
    btn.setAttribute('aria-label', LABEL[pref]);
    btn.setAttribute('title', LABEL[pref]);
    btn.setAttribute('data-pref', pref);
  });
  const eff = effectiveTheme();
  listeners.forEach((fn) => fn(eff));
}

export function initTheme() {
  apply(currentPreference());
  document.querySelectorAll('[data-theme-toggle]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const next = ORDER[(ORDER.indexOf(currentPreference()) + 1) % ORDER.length];
      apply(next);
    });
  });
  if (media) {
    const onChange = () => currentPreference() === 'system' && listeners.forEach((fn) => fn(effectiveTheme()));
    if (media.addEventListener) media.addEventListener('change', onChange);
    else if (media.addListener) media.addListener(onChange);
  }
}
