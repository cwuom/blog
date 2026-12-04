// 构建端（Node）与写作页（浏览器）共用，保证两边生成的路径一致。

const CJK_PUNCT = /[　-〿＀-／：-＠［-｀｛-･‐-‧‰-⁞]/g;

/** 文章 URL 片段：保留中日韩文字、字母数字，其余统一成连字符，拉丁字母小写。 */
export function slugify(input) {
  return String(input ?? '')
    .normalize('NFKC')
    .toLowerCase()
    .replace(CJK_PUNCT, ' ')
    .replace(/[^\p{L}\p{N}]+/gu, '-')
    .replace(/-{2,}/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 96)
    .replace(/-+$/g, '');
}

/** 标题锚点 id，规则同 slugify，空结果时给一个占位。 */
export function headingSlug(text) {
  return slugify(text) || 'section';
}

/** 由标题生成仓库内文件名：去掉各平台都不允许的字符，保留中文标点，便于在 GitHub 上直接阅读。 */
export function titleToFilename(title) {
  const base = String(title ?? '')
    .normalize('NFC')
    .replace(/[\u0000-\u001f\u007f]/g, '')
    .replace(/[\\/:*?"<>|#%{}^~[\]`]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/^\.+/, '')
    .slice(0, 80)
    .trim();
  return base ? `${base}.md` : '';
}

/** 只允许安全的相对路径：不允许 ..、绝对路径、隐藏目录和反斜杠。 */
export function isSafeRepoPath(p) {
  if (typeof p !== 'string' || !p || p.length > 255) return false;
  if (p.startsWith('/') || p.includes('\\') || p.includes('\0')) return false;
  return p.split('/').every((seg) => seg && seg !== '.' && seg !== '..' && !seg.startsWith('.'));
}

/** 从 fromFile 所在目录指向 toPath 的相对路径（均为仓库内 POSIX 路径）。 */
export function relativeRepoPath(fromFile, toPath) {
  const fromDir = fromFile.split('/').slice(0, -1);
  const to = toPath.split('/');
  let i = 0;
  while (i < fromDir.length && i < to.length - 1 && fromDir[i] === to[i]) i++;
  return [...Array(fromDir.length - i).fill('..'), ...to.slice(i)].join('/');
}

/** 把相对链接按 md 文件所在目录解析成仓库内路径；越出仓库根目录时返回 null。 */
export function resolveRepoPath(fromFile, rel) {
  const parts = fromFile.split('/').slice(0, -1);
  for (const seg of rel.split('/')) {
    if (!seg || seg === '.') continue;
    if (seg === '..') {
      if (!parts.length) return null;
      parts.pop();
    } else parts.push(seg);
  }
  return parts.join('/');
}
