// Usage from every session on this Mac, including ones run in a terminal outside agent-plane.
// Reads the agents' own local session logs (no network):
//   Claude Code: <CLAUDE_CONFIG_DIR>/projects/**/*.jsonl  (assistant entries carry token usage and an
//                entrypoint: "cli" for the terminal, "sdk-ts" for agent-plane)
//   Codex:       <CODEX_HOME>/sessions/YYYY/MM/DD/*.jsonl (token_count events carry totals)
import { existsSync, readdirSync, statSync } from 'node:fs';
import { open } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join } from 'node:path';
import type { ActivityBucket, Profile, ProfileActivity } from '@agent-plane/shared';
import { profileEnv } from './providers/types';


const empty = (): ActivityBucket => ({ sessions: 0, tokens: 0, costUsd: 0 });
const MAX_FILES = 400;
const MAX_BYTES = 8 * 1024 * 1024;

function recentFiles(root: string, since: number, depth = 4): string[] {
  const out: { p: string; m: number }[] = [];
  const walk = (dir: string, d: number) => {
    let entries: import('node:fs').Dirent[];
    try { entries = readdirSync(dir, { withFileTypes: true }); } catch { return; }
    for (const e of entries) {
      const p = join(dir, e.name);
      if (e.isDirectory() && d > 0) walk(p, d - 1);
      else if (e.isFile() && e.name.endsWith('.jsonl')) {
        try { const m = statSync(p).mtimeMs; if (m >= since) out.push({ p, m }); } catch {}
      }
    }
  };
  if (existsSync(root)) walk(root, depth);
  return out.sort((a, b) => b.m - a.m).slice(0, MAX_FILES).map((x) => x.p);
}

async function readLines(path: string): Promise<string[]> {
  const fh = await open(path, 'r');
  try {
    const { size } = await fh.stat();
    const start = Math.max(0, size - MAX_BYTES);
    const buf = Buffer.alloc(size - start);
    await fh.read(buf, 0, buf.length, start);
    const lines = buf.toString('utf8').split('\n');
    if (start > 0) lines.shift(); // partial first line
    return lines;
  } finally {
    await fh.close();
  }
}

const expand = (p: string) => (p.startsWith('~') ? homedir() + p.slice(1) : p);

async function claudeActivity(profile: Profile, since: number) {
  const env = profileEnv(profile);
  const root = join(expand(env.CLAUDE_CONFIG_DIR || join(homedir(), '.claude')), 'projects');
  const terminal = empty(), agentPlane = empty();
  let lastTerminalAt: number | null = null;
  for (const file of recentFiles(root, since, 2)) {
    let bucket: ActivityBucket | null = null;
    let tokens = 0;
    let cost = 0;
    let lastTs = 0;
    for (const line of await readLines(file)) {
      if (!line.includes('"assistant"') && !line.includes('"cost-state"')) continue;
      let o: any;
      try { o = JSON.parse(line); } catch { continue; }
      if (o.type === 'assistant') {
        const ts = Date.parse(o.timestamp ?? '');
        if (!(ts >= since)) continue;
        bucket ??= o.entrypoint === 'cli' ? terminal : agentPlane;
        // Fresh tokens only: prompt-cache reads are re-sent context and would dwarf real work.
        const u = o.message?.usage ?? {};
        tokens += (u.input_tokens ?? 0) + (u.output_tokens ?? 0) + (u.cache_creation_input_tokens ?? 0);
        lastTs = Math.max(lastTs, ts);
      } else if (o.type === 'cost-state' && typeof o.totalCostUSD === 'number') {
        cost = o.totalCostUSD; // running session total; the last one wins
      }
    }
    if (!bucket) continue;
    bucket.sessions++;
    bucket.tokens += tokens;
    bucket.costUsd += cost;
    if (bucket === terminal) lastTerminalAt = Math.max(lastTerminalAt ?? 0, lastTs);
  }
  return { terminal, agentPlane, lastTerminalAt };
}

async function codexActivity(profile: Profile, since: number, agentPlaneSessionIds: Set<string>) {
  const env = profileEnv(profile);
  const root = join(expand(env.CODEX_HOME || join(homedir(), '.codex')), 'sessions');
  const terminal = empty(), agentPlane = empty();
  let lastTerminalAt: number | null = null;
  for (const file of recentFiles(root, since, 4)) {
    let sessionId = '';
    let originator = '';
    let total = 0;
    let lastTs = 0;
    for (const line of await readLines(file)) {
      if (!line.includes('session_meta') && !line.includes('token_count')) continue;
      let o: any;
      try { o = JSON.parse(line); } catch { continue; }
      if (o.type === 'session_meta') { sessionId = o.payload?.id ?? ''; originator = o.payload?.originator ?? ''; }
      else if (o.payload?.type === 'token_count') {
        const ts = Date.parse(o.timestamp ?? '');
        if (!(ts >= since)) continue;
        total = o.payload?.info?.total_token_usage?.total_tokens ?? total;
        lastTs = Math.max(lastTs, ts);
      }
    }
    if (!total) continue;
    // Codex records who started the session; agent-plane identifies itself as "agent-plane".
    const ours = agentPlaneSessionIds.has(sessionId) || originator === 'agent-plane';
    const bucket = ours ? agentPlane : terminal;
    bucket.sessions++;
    bucket.tokens += total;
    if (!ours) lastTerminalAt = Math.max(lastTerminalAt ?? 0, lastTs);
  }
  return { terminal, agentPlane, lastTerminalAt };
}

const cache = new Map<string, { at: number; value: ProfileActivity }>();

/** Activity for a profile over the last `windowHours`, cached for a minute. */
export async function profileActivity(profile: Profile, opts: { windowHours?: number; agentPlaneSessionIds?: Set<string> } = {}): Promise<ProfileActivity | null> {
  const windowHours = opts.windowHours ?? 24;
  const key = `${profile.id}:${windowHours}`;
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < 60_000) return hit.value;
  const since = Date.now() - windowHours * 3600_000;
  let r: { terminal: ActivityBucket; agentPlane: ActivityBucket; lastTerminalAt: number | null };
  if (profile.provider === 'claude') r = await claudeActivity(profile, since);
  else if (profile.provider === 'codex') r = await codexActivity(profile, since, opts.agentPlaneSessionIds ?? new Set());
  else return null;
  const value: ProfileActivity = { profileId: profile.id, windowHours, ...r, updatedAt: Date.now() };
  cache.set(key, { at: Date.now(), value });
  return value;
}
