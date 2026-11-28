import { Database } from 'bun:sqlite';
import { mkdirSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import type { AgentEvent, Profile, StoredEvent, Thread, Workspace } from '@agent-plane/shared';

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
`;

export function openDb(path = join(DATA_DIR, 'agent-plane.sqlite')) {
  if (path !== ':memory:') mkdirSync(DATA_DIR, { recursive: true });
  const db = new Database(path, { create: true });
  db.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON;');
  db.exec(SCHEMA);
  return new Store(db);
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
  insertThread(t: Omit<Thread, 'id' | 'createdAt' | 'updatedAt' | 'lastLine' | 'status' | 'settledAt'>): Thread {
    const now = Date.now();
    const full: Thread = { ...t, id: id(), createdAt: now, updatedAt: now, lastLine: '', status: 'idle', settledAt: null };
    this.db.query(`INSERT INTO threads (id, workspace_id, profile_id, title, provider_session_id, parent_thread_id,
      fork_point_seq, status, settled_at, permission_mode, last_line, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, 'idle', NULL, ?, '', ?, ?)`)
      .run(full.id, full.workspaceId, full.profileId, full.title, full.providerSessionId, full.parentThreadId,
        full.forkPointSeq, full.permissionMode, now, now);
    return full;
  }
  updateThread(tid: string, patch: Partial<Pick<Thread, 'title' | 'providerSessionId' | 'status' | 'settledAt' | 'permissionMode' | 'lastLine'>>): Thread {
    const cols: Record<string, string> = {
      title: 'title', providerSessionId: 'provider_session_id', status: 'status', settledAt: 'settled_at',
      permissionMode: 'permission_mode', lastLine: 'last_line',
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
