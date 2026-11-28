// Search project files on disk with ripgrep (respects .gitignore), falling back to git grep.
import { existsSync } from 'node:fs';
import { relative } from 'node:path';
import type { FileHit, Workspace } from '@agent-plane/shared';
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

/** File names containing the query. */
async function nameHits(ws: Workspace, q: string): Promise<FileHit[]> {
  const bin = rg();
  const { out } = bin ? await run([bin, '--files', '--hidden', '-g', '!.git'], ws.cwd) : await run(['git', 'ls-files'], ws.cwd);
  const lower = q.toLowerCase();
  return out.split('\n').filter((f) => f && f.toLowerCase().includes(lower)).slice(0, 10)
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
