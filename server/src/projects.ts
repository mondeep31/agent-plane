// Create or clone projects for the "New workspace" launcher.
import { existsSync, mkdirSync, readdirSync, statSync } from 'node:fs';
import { DATA_DIR } from './db';
import { homedir } from 'node:os';
import { basename, join, resolve } from 'node:path';
import { searchPath } from './providers/types';

const expand = (p: string) => resolve(p.replace(/^~(?=$|\/)/, homedir()));

/** Where new projects go: the saved setting, else ~/.agent-plane/projects (like T3's ~/.t3/projects). */
export function projectsDir(saved: string | null): string {
  const dir = saved ? expand(saved) : join(DATA_DIR, 'projects');
  mkdirSync(dir, { recursive: true });
  return dir;
}

/** The signed-in GitHub user, via the gh CLI (null when gh is missing or logged out). */
let ghCache: { at: number; login: string | null } | null = null;
export async function githubLogin(): Promise<string | null> {
  if (ghCache && Date.now() - ghCache.at < 5 * 60_000) return ghCache.login;
  let login: string | null = null;
  try {
    const p = Bun.spawn(['gh', 'api', 'user', '-q', '.login'], { env: { ...process.env, PATH: searchPath() }, stdout: 'pipe', stderr: 'ignore' });
    const out = (await new Response(p.stdout).text()).trim();
    if ((await p.exited) === 0 && /^[\w-]+$/.test(out)) login = out;
  } catch {}
  ghCache = { at: Date.now(), login };
  return login;
}

/** Show a folder in Finder on the Mac. */
export async function revealInFinder(path: string) {
  const dir = expand(path);
  if (!existsSync(dir) || !statSync(dir).isDirectory()) throw new Error('That folder does not exist.');
  await run(['open', dir], dir, 10_000);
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

export async function createProject(source: 'new' | 'git' | 'github', opts: { name?: string; url?: string; repo?: string; parent: string; githubPrivate?: boolean }) {
  mkdirSync(expand(opts.parent), { recursive: true });
  if (source === 'new') {
    const name = safeName(opts.name ?? '');
    const dir = freshDir(opts.parent, name);
    mkdirSync(dir, { recursive: true });
    await run(['git', 'init', '-q'], dir);
    if (opts.githubPrivate) {
      // gh needs a repo name without spaces; the folder keeps the name as typed.
      const repoName = name.replace(/\s+/g, '-');
      await run(['gh', 'repo', 'create', repoName, '--private', '--source', dir, '--remote', 'origin'], dir, 60_000);
    }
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
