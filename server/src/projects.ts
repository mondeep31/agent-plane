// Create or clone projects for the "New workspace" launcher.
import { existsSync, mkdirSync, readdirSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, join, resolve } from 'node:path';
import { searchPath } from './providers/types';

const expand = (p: string) => resolve(p.replace(/^~(?=$|\/)/, homedir()));

/** Where new projects go: the parent of existing workspaces if they share one, else ~/codes or ~. */
export function defaultProjectsDir(workspaceDirs: string[]): string {
  const parents = workspaceDirs.map((d) => resolve(expand(d), '..'));
  const counts = new Map<string, number>();
  for (const p of parents) counts.set(p, (counts.get(p) ?? 0) + 1);
  const top = [...counts.entries()].sort((a, b) => b[1] - a[1])[0]?.[0];
  if (top && existsSync(top)) return top;
  for (const c of ['codes', 'code', 'Code', 'projects', 'Projects', 'src', 'dev']) {
    const p = join(homedir(), c);
    if (existsSync(p) && statSync(p).isDirectory()) return p;
  }
  return homedir();
}

function safeName(name: string) {
  const n = name.trim().replace(/[^\w.\- ]+/g, '-').replace(/^[.\-]+/, '').slice(0, 100);
  if (!n) throw new Error('Give the project a name.');
  return n;
}

async function run(cmd: string[], cwd: string, timeoutMs = 10 * 60_000) {
  const env = { ...process.env, PATH: searchPath(), GIT_TERMINAL_PROMPT: '0' };
  const p = Bun.spawn(cmd, { cwd, env, stdin: 'ignore', stdout: 'pipe', stderr: 'pipe' });
  const t = setTimeout(() => p.kill(), timeoutMs);
  const [code, err] = await Promise.all([p.exited, new Response(p.stderr).text()]);
  clearTimeout(t);
  if (code !== 0) throw new Error(err.trim().split('\n').slice(-3).join(' ') || `${cmd[0]} failed (${code})`);
}

function freshDir(parent: string, name: string) {
  const dir = join(expand(parent), name);
  if (existsSync(dir) && readdirSync(dir).length) throw new Error(`${dir} already exists. Pick another name or add it as a local folder.`);
  return dir;
}

/** Repo name from a git URL: https://x/y/repo.git, git@x:y/repo.git → repo */
export function repoNameFromUrl(url: string) {
  const m = url.trim().replace(/\/+$/, '').match(/([^/:]+?)(?:\.git)?$/);
  if (!m) throw new Error('That does not look like a git URL.');
  return safeName(m[1]);
}

export async function createProject(source: 'new' | 'git' | 'github', opts: { name?: string; url?: string; repo?: string; parent: string }) {
  mkdirSync(expand(opts.parent), { recursive: true });
  if (source === 'new') {
    const name = safeName(opts.name ?? '');
    const dir = freshDir(opts.parent, name);
    mkdirSync(dir, { recursive: true });
    await run(['git', 'init', '-q'], dir);
    return { name, dir };
  }
  if (source === 'git') {
    const url = (opts.url ?? '').trim();
    if (!/^(https?:\/\/|git@|ssh:\/\/)/.test(url)) throw new Error('Paste an https:// or git@ URL.');
    const name = opts.name ? safeName(opts.name) : repoNameFromUrl(url);
    const dir = freshDir(opts.parent, name);
    await run(['git', 'clone', '--', url, dir], expand(opts.parent));
    return { name, dir };
  }
  const repo = (opts.repo ?? '').trim().replace(/^https:\/\/github\.com\//, '').replace(/\.git$/, '');
  if (!/^[\w.-]+\/[\w.-]+$/.test(repo)) throw new Error('Use the owner/repo form, for example vercel/next.js.');
  const name = opts.name ? safeName(opts.name) : basename(repo);
  const dir = freshDir(opts.parent, name);
  // gh uses the user's GitHub login, so private repos work too.
  await run(['gh', 'repo', 'clone', repo, dir], expand(opts.parent)).catch(async (e) => {
    if (!/not found|command not found|ENOENT/i.test(String(e))) throw e;
    await run(['git', 'clone', '--', `https://github.com/${repo}.git`, dir], expand(opts.parent));
  });
  return { name, dir };
}
