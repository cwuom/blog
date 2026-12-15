import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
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

/** WCAG 相对亮度对比度；带透明度的颜色先按底色混合 */
function contrast(hex, bg) {
  const rgb = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
  const alpha = hex.length > 7 ? parseInt(hex.slice(7, 9), 16) / 255 : 1;
  const fg = rgb(hex).map((c, i) => c * alpha + rgb(bg)[i] * (1 - alpha));
  const lum = (v) => {
    const [r, g, b] = v.map((c) => c / 255).map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  };
  const [hi, lo] = [lum(fg), lum(rgb(bg))].sort((a, b) => b - a);
  return (hi + 0.05) / (lo + 0.05);
}

test('代码高亮在站点代码块底色上可读：浅色与深色主题每种颜色对比度都不低于 4.5:1', async () => {
  const tokens = readFileSync(new URL('../src/styles/tokens.css', import.meta.url), 'utf8');
  const bg = {
    light: tokens.match(/^:root\s*\{[^}]*?--paper-2:\s*(#[0-9a-f]{6})/im)[1],
    dark: tokens.match(/:root\[data-theme="dark"\]\s*\{[^}]*?--paper-2:\s*(#[0-9a-f]{6})/i)[1],
  };
  const samples = {
    python: '# 注释\n@dataclass\nclass Target:\n    """doc"""\n    def run(self, addr=0xC6060, name="x", ok=True):\n        return f"{name}:{addr:#x}" if ok else None',
    javascript: '// 注释\nimport { a } from "./a.js";\nexport async function f(x = 1) {\n  const re = /^\\d+$/g;\n  return `${x}` + await a?.b(null, true);\n}',
    cpp: '#include <cstdint>\n// 注释\ntemplate <typename T>\nstatic inline uint32_t rotl(T v, int n) { return (v << n) | (v >> (32 - n)); }',
    bash: '# 注释\nexport PATH="$HOME/bin:$PATH"\nfor f in *.md; do echo "${f%.md}" | grep -q x && exit 1; done',
    powershell: '# 注释\n$cert = Get-ChildItem -Path Cert:\\LocalMachine\\My | Where-Object { $_.Thumbprint -eq "AB" }\nif ($null -ne $cert) { Write-Host $cert.Subject -ForegroundColor Green }',
    asm: '; 注释\nsub_53907C:\n    LDR  X8, [X0, #0x28]\n    MOV  W9, #0x1F\n    BL   sub_53D8D0\n    RET',
    json: '{ "key": "C6060", "size": 46488, "ok": true, "next": null }',
    diff: '@@ -1,2 +1,2 @@\n-old line\n+new line\n context',
  };
  const r = await createRenderer({ langs: Object.keys(samples) });
  const src = Object.entries(samples).map(([lang, code]) => `\`\`\`${lang}\n${code}\n\`\`\``).join('\n\n');
  const env = {};
  const html = r.renderTokens(r.md.parse(src, env), env);
  const low = [];
  for (const mode of ['light', 'dark']) {
    const colors = new Set([...html.matchAll(new RegExp(`--shiki-${mode}:(#[0-9a-f]{6,8})`, 'gi'))].map((m) => m[1].toLowerCase()));
    assert.ok(colors.size >= 6, `${mode} 主题只用了 ${colors.size} 种颜色，高亮几乎看不出来`);
    for (const c of colors) {
      const ratio = contrast(c, bg[mode]);
      if (ratio < 4.5) low.push(`${mode} ${c} 在 ${bg[mode]} 上只有 ${ratio.toFixed(2)}:1`);
    }
  }
  assert.deepEqual(low, []);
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
