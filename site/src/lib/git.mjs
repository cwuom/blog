import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

const execFileP = promisify(execFile);
const SEP = '\x1f';

// 统一用 execFile 传参，不经过 shell，文件名里有空格、中文或特殊字符也不会被解释
export async function git(repoDir, args, opts = {}) {
  const { stdout } = await execFileP('git', ['-C', repoDir, '-c', 'core.quotepath=false', ...args], {
    maxBuffer: 32 * 1024 * 1024,
    env: { ...process.env, GIT_TERMINAL_PROMPT: '0', GIT_PAGER: 'cat' },
    timeout: opts.timeout ?? 120_000,
  });
  return stdout;
}

export async function isGitRepo(dir) {
  try {
    return (await git(dir, ['rev-parse', '--is-inside-work-tree'])).trim() === 'true';
  } catch {
    return false;
  }
}

/**
 * 文件的提交历史（新到旧），--follow 跟踪重命名。
 * 发布时间取最早一次提交的 author date，即“上传时间”；更新时间取最近一次。
 */
export async function fileHistory(repoDir, relPath) {
  const out = await git(repoDir, ['log', '--follow', `--format=%H${SEP}%aI${SEP}%an${SEP}%s`, '--', relPath]);
  return out
    .split('\n')
    .filter(Boolean)
    .map((line) => {
      const [sha, date, author, subject] = line.split(SEP);
      return { sha, date, author, subject };
    });
}

export async function headInfo(repoDir) {
  const out = await git(repoDir, ['log', '-1', `--format=%H${SEP}%cI${SEP}%s`]);
  const [sha, date, subject] = out.trim().split(SEP);
  return { sha, date, subject };
}
