// Wire protocol shared by server and web.

export type ProviderKind = 'claude' | 'codex' | 'cursor' | 'acp';
export type PermissionMode = 'supervised' | 'accept_edits' | 'full_access' | 'read_only';
export type ThreadStatus = 'idle' | 'running' | 'awaiting_approval' | 'error';
export type ApprovalDecision = 'allow' | 'allow_session' | 'deny';

export interface Profile {
  id: string;
  name: string;
  provider: ProviderKind;
  env: Record<string, string>; // e.g. { CLAUDE_CONFIG_DIR: "~/.claude-second" }
  command: string | null; // ACP: full command line; others: optional binary override
  color: string;
}

export interface Workspace {
  id: string;
  name: string;
  cwd: string;
  defaultProfileId: string | null;
  createdAt: number;
}

export interface Thread {
  id: string;
  workspaceId: string;
  profileId: string;
  title: string;
  providerSessionId: string | null;
  parentThreadId: string | null;
  forkPointSeq: number | null;
  status: ThreadStatus;
  settledAt: number | null;
  permissionMode: PermissionMode;
  lastLine: string;
  createdAt: number;
  updatedAt: number;
}

// Normalized timeline events, persisted in `events`.
export type AgentEvent =
  | { type: 'user'; text: string }
  | { type: 'text_delta'; id: string; text: string }
  | { type: 'text'; id: string; text: string } // final assistant message (replaces deltas with same id)
  | { type: 'reasoning'; id: string; text: string }
  | { type: 'tool_call'; id: string; name: string; input: string }
  | { type: 'tool_result'; id: string; output: string; isError?: boolean }
  | { type: 'approval_request'; id: string; kind: string; title: string; detail: string }
  | { type: 'approval_resolved'; id: string; decision: ApprovalDecision }
  | { type: 'turn_start' }
  | { type: 'turn_end'; reason?: string; ref?: string } // ref = native fork anchor (Claude msg uuid / Codex turn id)
  | { type: 'error'; message: string }
  | { type: 'info'; message: string };

export interface StoredEvent {
  seq: number;
  threadId: string;
  ts: number;
  event: AgentEvent;
}

export interface ProviderCaps {
  fork: 'native' | 'handoff';
  modes: PermissionMode[];
  note?: string;
}

// ---------- RPC ----------
export interface RpcMethods {
  'state.get': { params: {}; result: { profiles: Profile[]; workspaces: Workspace[]; threads: Thread[]; caps: Record<ProviderKind, ProviderCaps> } };
  'profile.upsert': { params: Omit<Profile, 'id'> & { id?: string }; result: Profile };
  'profile.delete': { params: { id: string }; result: {} };
  'profile.probe': { params: { id: string }; result: { ok: boolean; account?: string; error?: string } };
  'profile.detect': { params: {}; result: Omit<Profile, 'id'>[] };
  'workspace.upsert': { params: Omit<Workspace, 'id' | 'createdAt'> & { id?: string }; result: Workspace };
  'workspace.delete': { params: { id: string }; result: {} };
  'thread.create': { params: { workspaceId: string; profileId: string; text: string; permissionMode?: PermissionMode }; result: Thread };
  'thread.send': { params: { threadId: string; text: string }; result: {} };
  'thread.interrupt': { params: { threadId: string }; result: {} };
  'thread.respond': { params: { threadId: string; approvalId: string; decision: ApprovalDecision }; result: {} };
  'thread.fork': { params: { threadId: string; atSeq: number; profileId?: string }; result: Thread };
  'thread.settle': { params: { threadId: string; settled: boolean }; result: {} };
  'thread.rename': { params: { threadId: string; title: string }; result: {} };
  'thread.setMode': { params: { threadId: string; mode: PermissionMode }; result: {} };
  'thread.delete': { params: { threadId: string }; result: {} };
  'thread.subscribe': { params: { threadId: string; afterSeq: number }; result: { events: StoredEvent[] } };
  'thread.unsubscribe': { params: { threadId: string }; result: {} };
  'fs.list': { params: { path: string }; result: { path: string; dirs: string[] } };
}
export type Method = keyof RpcMethods;

export type ClientMsg = { id: number; method: Method; params: any };
export type ServerMsg =
  | { id: number; result?: any; error?: string }
  | { push: 'event'; data: StoredEvent }
  | { push: 'thread'; data: Thread }
  | { push: 'thread_deleted'; data: { id: string } }
  | { push: 'state'; data: { profiles: Profile[]; workspaces: Workspace[] } };
