// Search project files on disk with ripgrep (respects .gitignore), falling back to git grep.
import { existsSync } from 'node:fs';
import { relative } from 'node:path';
import type { ComposerItem, FileHit, Workspace } from '@agent-plane/shared';
import { searchPath } from './providers/types';

const PER_WS = 40;
const TIMEOUT = 6000;

async function run(cmd: string[], cwd: string): Promise<{ code: number; out: string }> {
  const p = Bun.spawn(cmd, { cwd, env: { ...process.env, PATH: searchPath() }, stdin: 'ignore', stdout: 'pipe', stderr: 'ignore' });
  const t = setTimeout(() => p.kill(), TIMEOUT);
  const out = await new Response(p.stdout).text();
  clearTimeout(t);
  return { code: await p.exited, out };
}

const rg = () => Bun.which('rg', { PATH: searchPath() });

async function listPaths(cwd: string): Promise<string[]> {
  const bin = rg();
  const { out } = bin ? await run([bin, '--files', '--hidden', '-g', '!.git'], cwd) : await run(['git', 'ls-files'], cwd);
  return out.split('\n').filter(Boolean);
}

/** File names containing the query. */
async function nameHits(ws: Workspace, q: string): Promise<FileHit[]> {
  const lower = q.toLowerCase();
  return (await listPaths(ws.cwd)).filter((f) => f.toLowerCase().includes(lower)).slice(0, 10)
    .map((path) => ({ workspaceId: ws.id, path, line: null, snippet: '' }));
}

/** Lines containing the query (fixed string, smart case). */
async function contentHits(ws: Workspace, q: string): Promise<FileHit[]> {
  const bin = rg();
  const cmd = bin
    ? [bin, '--json', '--fixed-strings', '--smart-case', '--max-count', '3', '--max-filesize', '1M', '--hidden', '-g', '!.git', '--', q, '.']
    : ['git', 'grep', '-n', '-I', '-F', '-i', '-m', '3', '--', q];
  const { out } = await run(cmd, ws.cwd);
  const hits: FileHit[] = [];
  for (const line of out.split('\n')) {
    if (!line || hits.length >= PER_WS) continue;
    if (bin) {
      let o: any;
      try { o = JSON.parse(line); } catch { continue; }
      if (o.type !== 'match') continue;
      const path = relative(ws.cwd, o.data.path.text.replace(/^\.\//, `${ws.cwd}/`));
      hits.push({ workspaceId: ws.id, path, line: o.data.line_number, snippet: String(o.data.lines.text ?? '').trim().slice(0, 200) });
    } else {
      const m = line.match(/^([^:]+):(\d+):(.*)$/);
      if (m) hits.push({ workspaceId: ws.id, path: m[1], line: +m[2], snippet: m[3].trim().slice(0, 200) });
    }
  }
  return hits;
}

export async function searchFiles(workspaces: Workspace[], query: string): Promise<FileHit[]> {
  const q = query.trim();
  if (q.length < 2) return [];
  const results = await Promise.all(workspaces.filter((w) => existsSync(w.cwd)).map(async (w) => {
    const [names, contents] = await Promise.all([nameHits(w, q).catch(() => []), contentHits(w, q).catch(() => [])]);
    return [...names, ...contents];
  }));
  return results.flat().slice(0, 120);
}

// ---- composer @ menu ----

const pathCache = new Map<string, { at: number; paths: Promise<string[]> }>();
const PATH_TTL = 30_000;

/** The workspace's file list, cached briefly so each keystroke doesn't re-walk the tree. */
function cachedPaths(cwd: string): Promise<string[]> {
  const hit = pathCache.get(cwd);
  if (hit && Date.now() - hit.at < PATH_TTL) return hit.paths;
  const paths = listPaths(cwd).catch(() => [] as string[]);
  pathCache.set(cwd, { at: Date.now(), paths });
  return paths;
}

/**
 * Score a path against a query: characters must appear in order. Matches in the file name beat
 * matches in folders, consecutive and word-start matches score higher, and shorter paths win ties.
 * Returns null when the path doesn't match.
 */
export function fuzzyScore(path: string, query: string): number | null {
  const q = query.toLowerCase().replace(/^@/, '');
  if (!q) return -path.split('/').length * 10 - path.length / 100;
  const p = path.toLowerCase();
  const base = p.lastIndexOf('/') + 1;
  if (p.slice(base).startsWith(q)) return 1000 - p.length;
  if (p.slice(base).includes(q)) return 800 - p.length;
  if (p.includes(q)) return 600 - p.length;
  let score = 0, i = 0, prev = -2;
  for (const ch of q) {
    const at = p.indexOf(ch, i);
    if (at < 0) return null;
    if (at === prev + 1) score += 5;
    if (at === 0 || '/_-. '.includes(p[at - 1])) score += 8;
    if (at >= base) score += 3;
    prev = at;
    i = at + 1;
  }
  return score - p.length / 10;
}

export function rankPaths(paths: string[], query: string, limit = 20): string[] {
  const scored: { path: string; s: number }[] = [];
  for (const path of paths) {
    const s = fuzzyScore(path, query);
    if (s !== null) scored.push({ path, s });
  }
  return scored.sort((a, b) => b.s - a.s).slice(0, limit).map((x) => x.path);
}

/** Files for the composer's @ menu. An empty query lists the shallowest files. */
export async function composerFiles(ws: Workspace, query: string): Promise<ComposerItem[]> {
  if (!existsSync(ws.cwd)) return [];
  const paths = await cachedPaths(ws.cwd);
  return rankPaths(paths, query.trim()).map((path) => {
    const slash = path.lastIndexOf('/');
    return {
      kind: 'file' as const,
      name: path.slice(slash + 1),
      description: slash > 0 ? path.slice(0, slash) : undefined,
      insert: `@${/\s/.test(path) ? `"${path}"` : path} `,
    };
  });
}
