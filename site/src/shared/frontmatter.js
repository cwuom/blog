import { parse as parseYaml, stringify as stringifyYaml } from 'yaml';

const FM_RE = /^﻿?---[ \t]*\r?\n([\s\S]*?)\r?\n---[ \t]*(?:\r?\n|$)/;

/**
 * 拆出 YAML frontmatter。用 yaml 库的默认 core schema 解析，不会执行任何代码
 * （gray-matter 的 ---js 引擎会 eval，这里刻意不用）。
 */
export function splitFrontmatter(source) {
  const text = String(source ?? '');
  const m = FM_RE.exec(text);
  if (!m) return { data: {}, body: text.replace(/^﻿/, ''), hasFrontmatter: false };
  let data;
  try {
    data = parseYaml(m[1], { schema: 'core', maxAliasCount: 50 }) ?? {};
  } catch (err) {
    throw new Error(`frontmatter 不是合法的 YAML：${err.message}`);
  }
  if (typeof data !== 'object' || Array.isArray(data)) data = {};
  return { data, body: text.slice(m[0].length), hasFrontmatter: true };
}

/** 组装 frontmatter + 正文；没有字段时不写 frontmatter，保持与现有文章风格一致。 */
export function composeMarkdown(data, body) {
  const clean = {};
  for (const [k, v] of Object.entries(data ?? {})) {
    if (v === undefined || v === null || v === '') continue;
    if (Array.isArray(v) && !v.length) continue;
    clean[k] = v;
  }
  const content = String(body ?? '').replace(/^\s*\n/, '');
  if (!Object.keys(clean).length) return content.endsWith('\n') ? content : `${content}\n`;
  const yaml = stringifyYaml(clean, { lineWidth: 0 }).trimEnd();
  const tail = content.endsWith('\n') ? content : `${content}\n`;
  return `---\n${yaml}\n---\n\n${tail}`;
}

/** 正文首行若是一级标题，拆出来作为标题。 */
export function splitTitle(body) {
  // 结尾的 # 只有和标题之间隔着空格才算闭合符（CommonMark），否则 “C#” 会被截成 “C”
  const m = /^\s*#[ \t]+(.+?)(?:[ \t]+#+)?[ \t]*(?:\r?\n|$)/.exec(body);
  if (!m) return { title: '', rest: body };
  return { title: m[1].trim(), rest: body.slice(m[0].length).replace(/^\s*\n/, '') };
}
