import assert from 'node:assert/strict';
import { readFileSync, readdirSync, existsSync } from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { composeMarkdown, splitFrontmatter, splitTitle } from '../src/shared/frontmatter.js';
import { countWords, createMarkdown, extractSummary, readingMinutes, stripLeadingTitle } from '../src/shared/markdown.js';
import { isSafeRepoPath, relativeRepoPath, resolveRepoPath, slugify, titleToFilename } from '../src/shared/slug.js';

test('slugify 保留中文、小写拉丁字母并去掉标点', () => {
  assert.equal(slugify('当 AI 越来越像许愿机器'), '当-ai-越来越像许愿机器');
  assert.equal(slugify('修复 COD Secure Attestation 验证失败：Intel PTT 证书链错配的排查与修复'), '修复-cod-secure-attestation-验证失败-intel-ptt-证书链错配的排查与修复');
  assert.equal(slugify('  --Hello,  World!--  '), 'hello-world');
  assert.equal(slugify('「引号」与《书名号》'), '引号-与-书名号');
  assert.equal(slugify('../../etc/passwd'), 'etc-passwd');
});

test('titleToFilename 去掉各平台不允许的字符，保留中文标点', () => {
  assert.equal(titleToFilename('修复 COD：排查/记录?'), '修复 COD：排查 记录.md');
  assert.equal(titleToFilename('...隐藏'), '隐藏.md');
  assert.equal(titleToFilename('   '), '');
});

test('isSafeRepoPath 拒绝越界与隐藏路径', () => {
  for (const bad of ['../a.md', '/a.md', 'a/../b.md', '.github/workflows/x.yml', 'a\\b.md', '', 'a//b.md', 'posts/.hidden.md']) {
    assert.equal(isSafeRepoPath(bad), false, bad);
  }
  for (const ok of ['a.md', 'posts/2026/a.md', 'images/2026/abc.png', '中文 文件名：测试.md']) assert.equal(isSafeRepoPath(ok), true, ok);
});

test('相对路径解析与生成互为逆运算', () => {
  assert.equal(resolveRepoPath('posts/a.md', '../images/x.png'), 'images/x.png');
  assert.equal(resolveRepoPath('a.md', '../x.png'), null);
  assert.equal(relativeRepoPath('posts/a.md', 'images/2026/x.png'), '../images/2026/x.png');
  assert.equal(relativeRepoPath('a.md', 'images/2026/x.png'), 'images/2026/x.png');
  assert.equal(resolveRepoPath('posts/a.md', relativeRepoPath('posts/a.md', 'images/x.png')), 'images/x.png');
});

test('frontmatter 用安全的 YAML 解析，不执行 JS 引擎', () => {
  const { data, body } = splitFrontmatter('---js\nmodule.exports = { pwned: process.exit(1) }\n---\n正文');
  assert.deepEqual(data, {});
  assert.match(body, /^---js/);
  const r = splitFrontmatter('---\ntitle: 标题\ntags: [a, b]\n---\n\n# H1\n正文');
  assert.deepEqual(r.data, { title: '标题', tags: ['a', 'b'] });
  assert.throws(() => splitFrontmatter('---\n: : bad: [\n---\nx'), /YAML/);
});

test('现有文章拆出标题后重新组装，内容逐字不变', () => {
  const dir = path.resolve('.content/blog');
  if (!existsSync(dir)) return;
  for (const f of readdirSync(dir).filter((x) => x.endsWith('.md') && x !== 'README.md')) {
    const src = readFileSync(path.join(dir, f), 'utf8');
    const { data, body } = splitFrontmatter(src);
    const { title, rest } = splitTitle(body);
    assert.ok(title, `${f} 应有一级标题`);
    const again = composeMarkdown(data, `# ${title}\n\n${rest}`);
    assert.equal(again.trimEnd(), src.trimEnd(), f);
  }
});

test('去掉开头的一级标题与日期行，摘要跳过“【导语】”', () => {
  const md = createMarkdown();
  const tokens = md.parse('# 标题\n\n发表于 2026-09-27\n\n【导语】\n\n第一段内容比较短。\n\n第二段继续补充，让摘要足够长，超过八十个字符之后就应该停止累积，不再继续往后读取更多的段落内容了。这里再多写一些文字，确保两段加起来一定超过八十个字符的阈值。\n\n第三段不应出现。', {});
  assert.equal(stripLeadingTitle(tokens), '标题');
  const s = extractSummary(tokens);
  assert.ok(s.startsWith('第一段内容比较短。第二段'), s);
  assert.ok(!s.includes('第三段'));
  assert.ok(!s.includes('导语'));
});

test('字数与阅读时长', () => {
  assert.deepEqual(countWords('你好世界 hello world'), { cjk: 4, words: 2, total: 6 });
  assert.equal(readingMinutes('字'.repeat(4000)), 10);
  assert.equal(readingMinutes(''), 1);
});

test('标题锚点去重，且避开页面保留 id', () => {
  const md = createMarkdown();
  const html = md.render('## 总结\n\n## 总结\n\n## comments');
  assert.match(html, /id="总结"/);
  assert.match(html, /id="总结-1"/);
  assert.match(html, /id="comments-1"/);
});

test('一级标题里的 # 不被当成闭合符截掉', () => {
  assert.equal(splitTitle('# C# 入门\n\n正文').title, 'C# 入门');
  assert.equal(splitTitle('# 学 C#\n').title, '学 C#');
  assert.equal(splitTitle('# Title ##\n正文').title, 'Title');
  assert.equal(splitTitle('# A # B\n').title, 'A # B');
  assert.equal(splitTitle('#没有空格').title, '');
});
