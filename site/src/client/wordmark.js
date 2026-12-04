// 站名铺满版心：CSS 按默认站名估算字号，这里按实际渲染宽度修正（换了站名或字体回退时也成立）
export function initWordmark() {
  const el = document.querySelector('.wordmark');
  if (!el) return;
  const fit = () => {
    el.style.fontSize = '';
    const avail = el.parentElement.clientWidth;
    const natural = el.getBoundingClientRect().width;
    if (!avail || !natural) return;
    const size = parseFloat(window.getComputedStyle(el).fontSize);
    el.style.fontSize = `${Math.floor(size * (avail / natural) * 0.995 * 100) / 100}px`;
  };
  fit();
  if (document.fonts && document.fonts.ready) document.fonts.ready.then(fit);
  let t = null;
  window.addEventListener('resize', () => {
    clearTimeout(t);
    t = setTimeout(fit, 100);
  });
}
