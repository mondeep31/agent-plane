import { Database } from 'bun:sqlite';
import { mkdirSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { SCRATCH_WORKSPACE_ID } from '@agent-plane/shared';
import type { AgentEvent, ContextUsage, Profile, ProfileUsage, PushDevice, PushSubscriptionJSON, SearchHit, StoredEvent, Thread, Workspace } from '@agent-plane/shared';

export const DATA_DIR = process.env.AGENT_PLANE_HOME ?? join(homedir(), '.agent-plane');

const SCHEMA = `
CREATE TABLE IF NOT EXISTS kv (k TEXT PRIMARY KEY, v TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS profiles (
  id TEXT PRIMARY KEY, name TEXT NOT NULL, provider TEXT NOT NULL,
  env_json TEXT NOT NULL DEFAULT '{}', command TEXT, color TEXT NOT NULL DEFAULT '#888');
CREATE TABLE IF NOT EXISTS workspaces (
  id TEXT PRIMARY KEY, name TEXT NOT NULL, cwd TEXT NOT NULL,
  default_profile_id TEXT, created_at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS threads (
  id TEXT PRIMARY KEY, workspace_id TEXT NOT NULL, profile_id TEXT NOT NULL,
  title TEXT NOT NULL, provider_session_id TEXT, parent_thread_id TEXT, fork_point_seq INTEGER,
  status TEXT NOT NULL DEFAULT 'idle', settled_at INTEGER, permission_mode TEXT NOT NULL,
  last_line TEXT NOT NULL DEFAULT '', created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS events (
  seq INTEGER PRIMARY KEY AUTOINCREMENT, thread_id TEXT NOT NULL,
  ts INTEGER NOT NULL, payload_json TEXT NOT NULL);
CREATE INDEX IF NOT EXISTS events_thread ON events(thread_id, seq);
CREATE TABLE IF NOT EXISTS push_subscriptions (
  endpoint TEXT PRIMARY KEY, p256dh TEXT NOT NULL, auth TEXT NOT NULL, label TEXT NOT NULL DEFAULT '',
  created_at INTEGER NOT NULL, last_ok_at INTEGER, last_error TEXT);
`;

export function openDb(path = join(DATA_DIR, 'agent-plane.sqlite')) {
  if (path !== ':memory:') mkdirSync(DATA_DIR, { recursive: true });
  const db = new Database(path, { create: true });
  db.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON;');
  db.exec(SCHEMA);
  migrate(db);
  const store = new Store(db);
  store.ensureScratch(path === ':memory:' ? join('/tmp', 'agent-plane-scratch') : join(DATA_DIR, 'scratch'));
  return store;
}

/** Additive migrations for databases created by earlier versions. */
function migrate(db: Database) {
  const cols = new Set((db.query('PRAGMA table_info(threads)').all() as any[]).map((c) => c.name));
  if (!cols.has('usage_json')) db.exec('ALTER TABLE threads ADD COLUMN usage_json TEXT');
  if (!cols.has('model')) db.exec('ALTER TABLE threads ADD COLUMN model TEXT');
  if (!cols.has('effort')) db.exec('ALTER TABLE threads ADD COLUMN effort TEXT');
  // Branches used to get a "⑂" suffix in the title; the branch link is shown separately now.
  db.exec("UPDATE threads SET title = rtrim(replace(title, ' ⑂', '')) WHERE title LIKE '%⑂'");
}

const id = () => crypto.randomUUID();

const rowToProfile = (r: any): Profile => ({
  id: r.id, name: r.name, provider: r.provider, env: JSON.parse(r.env_json), command: r.command, color: r.color,
});
const rowToWorkspace = (r: any): Workspace => ({
  id: r.id, name: r.name, cwd: r.cwd, defaultProfileId: r.default_profile_id, createdAt: r.created_at,
});
const rowToThread = (r: any): Thread => ({
  id: r.id, workspaceId: r.workspace_id, profileId: r.profile_id, title: r.title,
  providerSessionId: r.provider_session_id, parentThreadId: r.parent_thread_id, forkPointSeq: r.fork_point_seq,
  status: r.status, settledAt: r.settled_at, permissionMode: r.permission_mode, lastLine: r.last_line,
  usage: r.usage_json ? JSON.parse(r.usage_json) : null,
  model: r.model ?? null,
  effort: r.effort ?? null,
  createdAt: r.created_at, updatedAt: r.updated_at,
});

export class Store {
  constructor(readonly db: Database) {}

  // kv
  getKv(k: string): string | null {
    return (this.db.query('SELECT v FROM kv WHERE k = ?').get(k) as any)?.v ?? null;
  }
  setKv(k: string, v: string) {
    this.db.query('INSERT INTO kv (k, v) VALUES (?, ?) ON CONFLICT(k) DO UPDATE SET v = excluded.v').run(k, v);
  }

  // profiles
  listProfiles(): Profile[] {
    return this.db.query('SELECT * FROM profiles ORDER BY rowid').all().map(rowToProfile);
  }
  getProfile(pid: string): Profile | null {
    const r = this.db.query('SELECT * FROM profiles WHERE id = ?').get(pid);
    return r ? rowToProfile(r) : null;
  }
  upsertProfile(p: Omit<Profile, 'id'> & { id?: string }): Profile {
    const full: Profile = { ...p, id: p.id ?? id() };
    this.db.query(`INSERT INTO profiles (id, name, provider, env_json, command, color) VALUES (?, ?, ?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET name=excluded.name, provider=excluded.provider, env_json=excluded.env_json,
      command=excluded.command, color=excluded.color`)
      .run(full.id, full.name, full.provider, JSON.stringify(full.env ?? {}), full.command ?? null, full.color);
    return full;
  }
  deleteProfile(pid: string) {
    const used = this.db.query('SELECT 1 FROM threads WHERE profile_id = ? LIMIT 1').get(pid);
    if (used) throw new Error('Profile is used by threads; delete those first');
    this.db.query('DELETE FROM profiles WHERE id = ?').run(pid);
  }

  /** "No project" threads run in a scratch folder inside the data dir. */
  ensureScratch(dir: string) {
    mkdirSync(dir, { recursive: true });
    this.db.query(`INSERT INTO workspaces (id, name, cwd, default_profile_id, created_at) VALUES (?, 'No project', ?, NULL, 0)
      ON CONFLICT(id) DO UPDATE SET cwd = excluded.cwd`).run(SCRATCH_WORKSPACE_ID, dir);
  }

  // workspaces
  listWorkspaces(): Workspace[] {
    return this.db.query('SELECT * FROM workspaces ORDER BY created_at').all().map(rowToWorkspace);
  }
  getWorkspace(wid: string): Workspace | null {
    const r = this.db.query('SELECT * FROM workspaces WHERE id = ?').get(wid);
    return r ? rowToWorkspace(r) : null;
  }
  upsertWorkspace(w: Omit<Workspace, 'id' | 'createdAt'> & { id?: string }): Workspace {
    const existing = w.id ? this.getWorkspace(w.id) : null;
    const full: Workspace = { ...w, id: w.id ?? id(), createdAt: existing?.createdAt ?? Date.now() };
    this.db.query(`INSERT INTO workspaces (id, name, cwd, default_profile_id, created_at) VALUES (?, ?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET name=excluded.name, cwd=excluded.cwd, default_profile_id=excluded.default_profile_id`)
      .run(full.id, full.name, full.cwd, full.defaultProfileId ?? null, full.createdAt);
    return full;
  }
  deleteWorkspace(wid: string) {
    if (wid === SCRATCH_WORKSPACE_ID) throw new Error('The No project space cannot be deleted.');
    this.db.transaction(() => {
      this.db.query('DELETE FROM events WHERE thread_id IN (SELECT id FROM threads WHERE workspace_id = ?)').run(wid);
      this.db.query('DELETE FROM threads WHERE workspace_id = ?').run(wid);
      this.db.query('DELETE FROM workspaces WHERE id = ?').run(wid);
    })();
  }

  // threads
  listThreads(): Thread[] {
    return this.db.query('SELECT * FROM threads ORDER BY updated_at DESC').all().map(rowToThread);
  }
  getThread(tid: string): Thread | null {
    const r = this.db.query('SELECT * FROM threads WHERE id = ?').get(tid);
    return r ? rowToThread(r) : null;
  }
  insertThread(t: Omit<Thread, 'id' | 'createdAt' | 'updatedAt' | 'lastLine' | 'status' | 'settledAt' | 'usage' | 'model' | 'effort'> & { model?: string | null; effort?: string | null }): Thread {
    const now = Date.now();
    const full: Thread = { model: null, effort: null, ...t, id: id(), createdAt: now, updatedAt: now, lastLine: '', status: 'idle', settledAt: null, usage: null };
    this.db.query(`INSERT INTO threads (id, workspace_id, profile_id, title, provider_session_id, parent_thread_id,
      fork_point_seq, status, settled_at, permission_mode, model, effort, last_line, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, 'idle', NULL, ?, ?, ?, '', ?, ?)`)
      .run(full.id, full.workspaceId, full.profileId, full.title, full.providerSessionId, full.parentThreadId,
        full.forkPointSeq, full.permissionMode, full.model, full.effort, now, now);
    return full;
  }
  updateThread(tid: string, patch: Partial<Pick<Thread, 'title' | 'providerSessionId' | 'status' | 'settledAt' | 'permissionMode' | 'lastLine' | 'model' | 'effort' | 'profileId'>>): Thread {
    const cols: Record<string, string> = {
      title: 'title', providerSessionId: 'provider_session_id', status: 'status', settledAt: 'settled_at',
      permissionMode: 'permission_mode', lastLine: 'last_line', model: 'model', effort: 'effort', profileId: 'profile_id',
    };
    const sets: string[] = [];
    const vals: any[] = [];
    for (const [k, v] of Object.entries(patch)) {
      sets.push(`${cols[k]} = ?`);
      vals.push(v ?? null);
    }
    sets.push('updated_at = ?');
    vals.push(Date.now(), tid);
    this.db.query(`UPDATE threads SET ${sets.join(', ')} WHERE id = ?`).run(...vals);
    return this.getThread(tid)!;
  }
  /** Usage updates don't bump updated_at, so they don't reorder the thread list. */
  setThreadUsage(tid: string, usage: ContextUsage): Thread | null {
    this.db.query('UPDATE threads SET usage_json = ? WHERE id = ?').run(JSON.stringify(usage), tid);
    return this.getThread(tid);
  }

  // per-profile plan limits (latest snapshot)
  getLimits(): Record<string, ProfileUsage> {
    const out: Record<string, ProfileUsage> = {};
    for (const r of this.db.query("SELECT k, v FROM kv WHERE k LIKE 'limits:%'").all() as any[]) out[r.k.slice(7)] = JSON.parse(r.v);
    return out;
  }
  setLimits(profileId: string, u: ProfileUsage) {
    this.setKv(`limits:${profileId}`, JSON.stringify(u));
  }

  /** Case-insensitive search over thread titles, messages and tool activity (commands, output, diffs). */
  search(query: string, workspaceId?: string, limit = 50): SearchHit[] {
    const q = query.trim();
    if (!q) return [];
    // Events are stored as JSON, where quotes, backslashes and newlines are escaped; match that form.
    const asJson = JSON.stringify(q).slice(1, -1);
    const like = `%${asJson.replace(/[%_\\]/g, (c) => '\\' + c)}%`;
    const titleLike = `%${q.replace(/[%_\\]/g, (c) => '\\' + c)}%`;
    const ws = workspaceId ? 'AND t.workspace_id = ?' : '';
    const args = workspaceId ? [like, workspaceId] : [like];
    const lower = q.toLowerCase();
    const hits: SearchHit[] = [];
    const titleArgs = workspaceId ? [titleLike, workspaceId] : [titleLike];
    for (const r of this.db.query(`SELECT t.id FROM threads t WHERE t.title LIKE ? ESCAPE '\\' ${ws} ORDER BY t.updated_at DESC LIMIT ${limit}`).all(...titleArgs) as any[])
      hits.push({ threadId: r.id, seq: null, snippet: '', kind: 'title' });
    const seen = new Set(hits.map((h) => h.threadId));
    const rows = this.db.query(`SELECT e.thread_id, e.seq, e.payload_json FROM events e JOIN threads t ON t.id = e.thread_id
      WHERE e.payload_json LIKE ? ESCAPE '\\' ${ws}
      AND json_extract(e.payload_json, '$.type') IN ('user', 'text', 'tool_call', 'tool_result')
      ORDER BY e.seq DESC LIMIT ${limit * 8}`).all(...args) as any[];
    // Prefer a message match over a tool match for the same thread.
    const best = new Map<string, SearchHit>();
    for (const r of rows) {
      if (seen.has(r.thread_id)) continue;
      const e = JSON.parse(r.payload_json);
      const fields: string[] = e.type === 'tool_call' ? [e.input ?? '', e.diff ?? '', e.name ?? ''] : e.type === 'tool_result' ? [e.output ?? ''] : [e.text ?? ''];
      const text = fields.find((f) => f.toLowerCase().includes(lower));
      if (!text) continue; // matched JSON syntax, not the content
      const kind: SearchHit['kind'] = e.type === 'user' || e.type === 'text' ? 'message' : 'tool';
      const prev = best.get(r.thread_id);
      if (prev && (prev.kind === 'message' || kind === 'tool')) continue;
      const i = text.toLowerCase().indexOf(lower);
      const start = Math.max(0, i - 50);
      const prefix = e.type === 'tool_call' ? `${e.name}: ` : e.type === 'tool_result' ? 'output: ' : '';
      best.set(r.thread_id, { threadId: r.thread_id, seq: r.seq, kind, snippet: prefix + (start ? '…' : '') + text.slice(start, i + q.length + 80).replace(/\s+/g, ' ') });
    }
    for (const h of best.values()) { if (hits.length >= limit) break; hits.push(h); }
    return hits;
  }

  // push subscriptions
  addPushSub(sub: PushSubscriptionJSON, label: string) {
    this.db.query(`INSERT INTO push_subscriptions (endpoint, p256dh, auth, label, created_at) VALUES (?, ?, ?, ?, ?)
      ON CONFLICT(endpoint) DO UPDATE SET p256dh=excluded.p256dh, auth=excluded.auth, label=excluded.label, last_error=NULL`)
      .run(sub.endpoint, sub.keys.p256dh, sub.keys.auth, label.slice(0, 80), Date.now());
  }
  removePushSub(endpoint: string) { this.db.query('DELETE FROM push_subscriptions WHERE endpoint = ?').run(endpoint); }
  listPushSubs(): (PushDevice & { keys: { p256dh: string; auth: string } })[] {
    return (this.db.query('SELECT * FROM push_subscriptions ORDER BY created_at').all() as any[]).map((r) => ({
      endpoint: r.endpoint, label: r.label, createdAt: r.created_at, lastOkAt: r.last_ok_at, lastError: r.last_error,
      keys: { p256dh: r.p256dh, auth: r.auth },
    }));
  }
  markPushResult(endpoint: string, error: string | null) {
    if (error) this.db.query('UPDATE push_subscriptions SET last_error = ? WHERE endpoint = ?').run(error.slice(0, 300), endpoint);
    else this.db.query('UPDATE push_subscriptions SET last_ok_at = ?, last_error = NULL WHERE endpoint = ?').run(Date.now(), endpoint);
  }

  deleteThread(tid: string) {
    this.db.transaction(() => {
      this.db.query('DELETE FROM events WHERE thread_id = ?').run(tid);
      this.db.query('DELETE FROM threads WHERE id = ?').run(tid);
    })();
  }

  // events
  appendEvent(threadId: string, event: AgentEvent): StoredEvent {
    const ts = Date.now();
    const r = this.db.query('INSERT INTO events (thread_id, ts, payload_json) VALUES (?, ?, ?) RETURNING seq')
      .get(threadId, ts, JSON.stringify(event)) as { seq: number };
    return { seq: r.seq, threadId, ts, event };
  }
  eventsAfter(threadId: string, afterSeq: number, upToSeq = Number.MAX_SAFE_INTEGER): StoredEvent[] {
    return this.db.query('SELECT * FROM events WHERE thread_id = ? AND seq > ? AND seq <= ? ORDER BY seq')
      .all(threadId, afterSeq, upToSeq)
      .map((r: any) => ({ seq: r.seq, threadId: r.thread_id, ts: r.ts, event: JSON.parse(r.payload_json) }));
  }
  copyEvents(fromThread: string, toThread: string, upToSeq: number) {
    this.db.query(`INSERT INTO events (thread_id, ts, payload_json)
      SELECT ?, ts, payload_json FROM events WHERE thread_id = ? AND seq <= ? ORDER BY seq`)
      .run(toThread, fromThread, upToSeq);
  }
}
