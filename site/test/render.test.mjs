import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createRenderer, sanitize } from '../src/lib/render.mjs';
import { classifyGiscusError, explainGiscusError } from '../src/client/giscus-protocol.js';
import { discussFact, titleHtml } from '../src/templates/pages.mjs';

test('标题按“主标题：副标题”拆开排版，冒号前是短标签时不拆', () => {
  assert.match(String(titleHtml('当 AI 越来越像许愿机器：一个开发者的自处笔记')), /<span class="t-main">当 AI 越来越像许愿机器<\/span>/);
  assert.equal(String(titleHtml('深度剖析：某国民级 IM 全新 NT 架构全动态登录协议逆向实践')), '深度剖析：某国民级 IM 全新 NT 架构全动态登录协议逆向实践');
  assert.equal(String(titleHtml('没有冒号的标题')), '没有冒号的标题');
});

const renderer = await createRenderer({ langs: ['powershell'] });
const render = (src) => renderer.renderTokens(renderer.md.parse(src, {}), { codeBlocks: [] });

test('正文中的脚本、事件属性与危险链接被清除', () => {
  const html = render(
    [
      '<script>alert(1)</script>',
      '<img src=x onerror=alert(2)>',
      '<a href="javascript:alert(3)">x</a>',
      '[y](javascript:alert(4))',
      '<iframe src="https://evil.example"></iframe>',
      '<div style="position:fixed">z</div>',
      '<svg><script>alert(5)</script></svg>',
      '<a href="https://example.com" target="_blank">ok</a>',
      '<details><summary>展开</summary>内容</details>',
    ].join('\n\n'),
  );
  assert.doesNotMatch(html, /<script|onerror|href="javascript:|<iframe|position:fixed|<svg/i);
  assert.match(html, /<a href="https:\/\/example.com" target="_blank" rel="noopener noreferrer">ok<\/a>/);
  assert.match(html, /<details><summary>展开<\/summary>/);
});

test('代码块经 Shiki 高亮后原样保留，代码中的 HTML 被转义', () => {
  const html = render('```powershell\nGet-Item "<script>alert(1)</script>"\n```');
  assert.match(html, /<figure class="code" data-lang="PowerShell"><pre class="shiki/);
  assert.doesNotMatch(html, /<script>/);
  assert.match(html, /&#x3C;script>|&lt;script&gt;/);
  assert.doesNotMatch(html, /data-hl=/);
});

test('正文手写的代码块占位符不会被替换', () => {
  const html = render('<pre data-hl="0"></pre>\n\n```text\nreal\n```');
  assert.equal((html.match(/<figure class="code"/g) || []).length, 1);
  assert.doesNotMatch(html, /data-hl/);
});

test('表格对齐只允许 text-align', () => {
  assert.equal(sanitize('<td style="text-align:right;color:red">1</td>').includes('color'), false);
  const html = render('| a | b |\n|--:|:-:|\n| 1 | 2 |');
  assert.match(html, /<div class="table-wrap"><table>/);
  assert.match(html, /text-align:right/);
});

test('giscus 报错分类：讨论未创建是正常情况，凭据失效才重载，其余显示说明', () => {
  assert.equal(classifyGiscusError('Discussion not found', false), 'ignore');
  assert.equal(classifyGiscusError('Bad credentials', true), 'reload');
  assert.equal(classifyGiscusError('Bad credentials', false), 'fatal');
  assert.equal(classifyGiscusError('giscus is not installed on this repository', false), 'fatal');
  assert.match(explainGiscusError('giscus is not installed on this repository', 'cwuom/blog'), /cwuom\/blog 还没有安装 giscus App/);
  assert.equal(explainGiscusError('something odd', 'x/y'), 'something odd');
});

test('文章侧栏的讨论统计：有数才显示，链接到评论区', () => {
  assert.equal(String(discussFact({ stats: null })), '');
  assert.equal(String(discussFact({ stats: { likes: 0, comments: 0 } })), '');
  const out = String(discussFact({ stats: { likes: 3, comments: 0 } }));
  assert.match(out, /<a href="#comments">3 个赞<\/a>/);
  assert.match(String(discussFact({ stats: { likes: 2, comments: 5 } })), /2 个赞，5 条评论/);
});
