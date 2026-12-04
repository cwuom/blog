import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

/** 建一个临时 git 仓库，按给定时间逐个提交，用来验证“日期取自提交记录” */
export function makeRepo(commits) {
  const dir = mkdtempSync(path.join(tmpdir(), 'blog-test-'));
  const run = (args, env = {}) =>
    execFileSync('git', args, {
      cwd: dir,
      env: { ...process.env, GIT_CONFIG_NOSYSTEM: '1', HOME: dir, ...env },
      stdio: ['ignore', 'pipe', 'pipe'],
    }).toString();
  run(['init', '-q', '-b', 'main']);
  run(['config', 'user.name', 'Test']);
  run(['config', 'user.email', 'test@example.invalid']);
  run(['config', 'commit.gpgsign', 'false']);
  for (const c of commits) {
    for (const [file, content] of Object.entries(c.files || {})) {
      mkdirSync(path.dirname(path.join(dir, file)), { recursive: true });
      writeFileSync(path.join(dir, file), content);
    }
    for (const [from, to] of c.renames || []) run(['mv', from, to]);
    run(['add', '-A']);
    run(['commit', '-q', '-m', c.message || 'commit'], { GIT_AUTHOR_DATE: c.date, GIT_COMMITTER_DATE: c.date });
  }
  return dir;
}
