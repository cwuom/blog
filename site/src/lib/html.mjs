import { escapeHtml } from '../shared/markdown.js';

class Raw {
  constructor(s) {
    this.s = s;
  }
  toString() {
    return this.s;
  }
}

/** 标记为可信 HTML（已经过清洗或由模板生成），不再转义。 */
export const raw = (s) => new Raw(String(s ?? ''));

function renderValue(v) {
  if (v == null || v === false) return '';
  if (v instanceof Raw) return v.s;
  if (Array.isArray(v)) return v.map(renderValue).join('');
  return escapeHtml(String(v));
}

/** 模板标签：插值默认转义，避免在模板里漏掉 escape。 */
export function html(strings, ...values) {
  let out = strings[0];
  for (let i = 0; i < values.length; i++) out += renderValue(values[i]) + strings[i + 1];
  return new Raw(out);
}

export { escapeHtml };
