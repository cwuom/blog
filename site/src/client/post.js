function initProgress(prose) {
  const bar = document.querySelector('[data-progress]');
  if (!bar) return;
  let ticking = false;
  const update = () => {
    ticking = false;
    const rect = prose.getBoundingClientRect();
    const total = rect.height - window.innerHeight * 0.6;
    const done = Math.min(1, Math.max(0, -rect.top / (total > 0 ? total : 1)));
    bar.style.transform = `scaleX(${done})`;
  };
  const onScroll = () => {
    if (!ticking) {
      ticking = true;
      window.requestAnimationFrame(update);
    }
  };
  window.addEventListener('scroll', onScroll, { passive: true });
  window.addEventListener('resize', onScroll, { passive: true });
  update();
}

function initToc(prose) {
  const box = document.querySelector('[data-toc]');
  if (!box) return;
  const wide = window.matchMedia('(min-width: 1180px)');
  const sync = () => {
    box.open = wide.matches;
  };
  sync();
  if (wide.addEventListener) wide.addEventListener('change', sync);
  else if (wide.addListener) wide.addListener(sync);

  const links = new Map();
  box.querySelectorAll('a[href^="#"]').forEach((a) => {
    links.set(decodeURIComponent(a.getAttribute('href').slice(1)), a);
    a.addEventListener('click', () => {
      if (!wide.matches) box.open = false;
    });
  });
  if (!('IntersectionObserver' in window)) return;
  const heads = Array.prototype.filter.call(prose.querySelectorAll('h2[id], h3[id]'), (h) => links.has(h.id));
  let current = null;
  const visible = new Set();
  const io = new IntersectionObserver(
    (entries) => {
      entries.forEach((e) => (e.isIntersecting ? visible.add(e.target) : visible.delete(e.target)));
      let pick = null;
      if (visible.size) {
        pick = heads.find((h) => visible.has(h));
      } else {
        // 两个标题之间的长段落：取视口上方最近的一个
        for (const h of heads) if (h.getBoundingClientRect().top < window.innerHeight * 0.3) pick = h;
      }
      if (pick && pick !== current) {
        if (current) links.get(current.id).removeAttribute('aria-current');
        links.get(pick.id).setAttribute('aria-current', 'true');
        current = pick;
      }
    },
    { rootMargin: '0px 0px -65% 0px' },
  );
  heads.forEach((h) => io.observe(h));
}

function copyText(text) {
  if (navigator.clipboard && window.isSecureContext) return navigator.clipboard.writeText(text);
  return new Promise((resolve, reject) => {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.setAttribute('readonly', '');
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.select();
    try {
      document.execCommand('copy') ? resolve() : reject(new Error('copy failed'));
    } catch (e) {
      reject(e);
    } finally {
      ta.remove();
    }
  });
}

function initCode(prose) {
  prose.querySelectorAll('figure.code').forEach((fig) => {
    const pre = fig.querySelector('pre');
    if (!pre) return;
    const bar = document.createElement('div');
    bar.className = 'code-bar';
    const lang = fig.getAttribute('data-lang');
    if (lang) {
      const span = document.createElement('span');
      span.className = 'code-lang';
      span.textContent = lang;
      bar.appendChild(span);
    }
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'code-copy';
    btn.textContent = '复制';
    btn.addEventListener('click', () => {
      copyText(pre.innerText.replace(/\n$/, ''))
        .then(() => {
          btn.textContent = '已复制';
          btn.classList.add('is-done');
        })
        .catch(() => {
          btn.textContent = '复制失败';
        })
        .then(() =>
          setTimeout(() => {
            btn.textContent = '复制';
            btn.classList.remove('is-done');
          }, 1600),
        );
    });
    bar.appendChild(btn);
    fig.insertBefore(bar, pre);
  });
}

function initZoom(prose) {
  prose.querySelectorAll('img').forEach((img) => {
    if (img.closest('a')) return;
    img.classList.add('zoomable');
    img.tabIndex = 0;
    img.setAttribute('role', 'button');
    img.setAttribute('aria-label', `${img.alt || '图片'}，点击放大`);
    const openZoom = () => {
      const layer = document.createElement('div');
      layer.className = 'zoom-layer';
      layer.setAttribute('role', 'dialog');
      layer.setAttribute('aria-modal', 'true');
      layer.setAttribute('aria-label', img.alt || '图片');
      const big = document.createElement('img');
      big.src = img.currentSrc || img.src;
      big.alt = img.alt;
      layer.appendChild(big);
      const close = () => {
        layer.remove();
        document.documentElement.classList.remove('is-locked');
        document.removeEventListener('keydown', onKey);
        img.focus();
      };
      const onKey = (e) => e.key === 'Escape' && close();
      layer.addEventListener('click', close);
      document.addEventListener('keydown', onKey);
      document.body.appendChild(layer);
      document.documentElement.classList.add('is-locked');
      layer.tabIndex = -1;
      layer.focus();
    };
    img.addEventListener('click', openZoom);
    img.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        openZoom();
      }
    });
  });
}

export function initPost() {
  const prose = document.querySelector('[data-prose]');
  if (!prose) return;
  initProgress(prose);
  initToc(prose);
  initCode(prose);
  initZoom(prose);
}
