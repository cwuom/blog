const cache = new Map();

function fmt(tz, opts) {
  const key = tz + JSON.stringify(opts);
  if (!cache.has(key)) cache.set(key, new Intl.DateTimeFormat('zh-CN', { timeZone: tz, ...opts }));
  return cache.get(key);
}

function parts(iso, tz) {
  const p = {};
  for (const { type, value } of fmt(tz, { year: 'numeric', month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(new Date(iso))) {
    p[type] = value;
  }
  return p;
}

/** 2026年12月3日 */
export const longDate = (iso, tz) => {
  const p = parts(iso, tz);
  return `${p.year}年${p.month}月${p.day}日`;
};

/** 12月3日 */
export const monthDay = (iso, tz) => {
  const p = parts(iso, tz);
  return `${p.month}月${p.day}日`;
};

export const yearOf = (iso, tz) => parts(iso, tz).year;
export const monthOf = (iso, tz) => Number(parts(iso, tz).month);

/** 2026-12-03 18:38（UTC+8），用于 title 提示 */
export const fullDateTime = (iso, tz) => {
  const p = parts(iso, tz);
  const pad = (s) => String(s).padStart(2, '0');
  const off = fmt(tz, { timeZoneName: 'shortOffset' }).formatToParts(new Date(iso)).find((x) => x.type === 'timeZoneName')?.value || tz;
  return `${p.year}-${pad(p.month)}-${pad(p.day)} ${p.hour}:${p.minute}（${off.replace('GMT', 'UTC')}）`;
};

export const sameDay = (a, b, tz) => longDate(a, tz) === longDate(b, tz);
