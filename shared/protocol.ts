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

/** Built-in workspace for threads that aren't tied to a project ("No project"). */
export const SCRATCH_WORKSPACE_ID = 'scratch';

export interface Workspace {
  id: string;
  name: string;
  cwd: string;
  defaultProfileId: string | null;
  createdAt: number;
}

/** Context-window fill for a thread, from the provider's own token accounting. */
export interface ContextUsage {
  used: number; // tokens currently in context
  max: number | null; // model context window
  costUsd?: number | null; // cumulative estimated session cost (Claude only)
  model?: string | null;
  updatedAt: number;
}

/** One plan rate-limit window (e.g. Claude 5-hour, Codex primary). */
export interface LimitWindow {
  label: string; // "5-hour", "Weekly", …
  usedPercent: number; // 0–100
  resetsAt: number | null; // ms epoch
}

export interface ProfileUsage {
  plan?: string | null;
  windows: LimitWindow[];
  updatedAt: number;
}

export interface Attachment {
  id: string;
  name: string;
  mime: string;
  size: number;
  path: string; // absolute path on the Mac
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
  /** null = the agent's default model. */
  model: string | null;
  /** null = the model's default effort. */
  effort: string | null;
  lastLine: string;
  usage: ContextUsage | null;
  createdAt: number;
  updatedAt: number;
}

// Normalized timeline events, persisted in `events`.
export type AgentEvent =
  | { type: 'user'; text: string; attachments?: Attachment[] }
  | { type: 'text_delta'; id: string; text: string }
  | { type: 'text'; id: string; text: string } // final assistant message (replaces deltas with same id)
  | { type: 'reasoning'; id: string; text: string }
  | { type: 'tool_call'; id: string; name: string; input: string; diff?: string } // diff: unified diff for file edits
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

/** A model an agent account can run, as reported by the agent itself. */
export interface ModelOption {
  id: string; // value passed back to the agent
  name: string; // display name
  description?: string;
  efforts: string[]; // supported effort levels, low → high; empty = no effort control
  defaultEffort?: string | null;
  contextWindow?: number | null;
  isDefault?: boolean;
}

/** A row in the composer's @ / $ / / menus. */
export interface ComposerItem {
  kind: 'file' | 'skill' | 'command';
  name: string;
  description?: string;
  argumentHint?: string;
  /** Text that replaces the typed token, e.g. "@src/app.ts ", "/compact ", "$frontend-skill ". */
  insert: string;
}

/** Skills and slash commands an agent offers in a workspace. */
export interface ComposerCommands {
  commands: ComposerItem[];
  skills: ComposerItem[];
  /** Which character the agent uses to call a skill. */
  skillPrefix: '/' | '$';
  /** False when the agent has no commands or skills agent-plane can run (shows a note instead). */
  supported: boolean;
  note?: string;
}

export interface ActivityBucket { sessions: number; tokens: number; costUsd: number }
/** Sessions and tokens on this account over a window, split by where they ran. */
export interface ProfileActivity {
  profileId: string;
  windowHours: number;
  terminal: ActivityBucket;
  agentPlane: ActivityBucket;
  lastTerminalAt: number | null;
  updatedAt: number;
}

export interface NotifyPrefs { approval: boolean; finished: boolean; failed: boolean; limits: boolean }

export interface Settings {
  projectsDir: string;
  defaultProfileId: string | null;
  defaultMode: PermissionMode | null;
  /** How often to refresh plan limits in the background, in minutes (0 = off). */
  usageRefreshMins: number;
  notify: NotifyPrefs;
  /** Only notify "finished" for turns at least this long. */
  notifyFinishedAfterSecs: number;
}

export interface PushSubscriptionJSON { endpoint: string; keys: { p256dh: string; auth: string } }
export interface PushDevice { endpoint: string; label: string; createdAt: number; lastOkAt: number | null; lastError: string | null }

export interface ProviderCaps {
  fork: 'native' | 'handoff';
  modes: PermissionMode[];
  note?: string;
}

// ---------- RPC ----------
export interface RpcMethods {
  'state.get': { params: {}; result: { profiles: Profile[]; workspaces: Workspace[]; threads: Thread[]; caps: Record<ProviderKind, ProviderCaps>; limits: Record<string, ProfileUsage>; settings: Settings } };
  'profile.upsert': { params: Omit<Profile, 'id'> & { id?: string }; result: Profile };
  'profile.delete': { params: { id: string }; result: {} };
  'profile.probe': { params: { id: string }; result: { ok: boolean; account?: string; error?: string } };
  'profile.detect': { params: {}; result: Omit<Profile, 'id'>[] };
  'workspace.upsert': { params: Omit<Workspace, 'id' | 'createdAt'> & { id?: string }; result: Workspace };
  'workspace.delete': { params: { id: string }; result: {} };
  'thread.create': { params: { workspaceId: string; profileId: string; text: string; attachments?: Attachment[]; permissionMode?: PermissionMode; model?: string | null; effort?: string | null }; result: Thread };
  'thread.send': { params: { threadId: string; text: string; attachments?: Attachment[] }; result: {} };
  'thread.interrupt': { params: { threadId: string }; result: {} };
  'thread.respond': { params: { threadId: string; approvalId: string; decision: ApprovalDecision }; result: {} };
  'thread.switchProfile': { params: { threadId: string; profileId: string; model: string | null; effort: string | null; mode?: PermissionMode }; result: {} };
  'thread.fork': { params: { threadId: string; atSeq: number; profileId?: string }; result: Thread };
  'thread.settle': { params: { threadId: string; settled: boolean }; result: {} };
  'thread.rename': { params: { threadId: string; title: string }; result: {} };
  'thread.setMode': { params: { threadId: string; mode: PermissionMode }; result: {} };
  'thread.setModel': { params: { threadId: string; model: string | null; effort: string | null }; result: {} };
  'profile.models': { params: { id: string; refresh?: boolean }; result: ModelOption[] };
  'thread.delete': { params: { threadId: string }; result: {} };
  'thread.subscribe': { params: { threadId: string; afterSeq: number }; result: { events: StoredEvent[] } };
  'thread.unsubscribe': { params: { threadId: string }; result: {} };
  'fs.list': { params: { path: string }; result: { path: string; dirs: string[] } };
  /** Create a project folder (git init) or clone a repo, then add it as a workspace. */
  'workspace.createFrom': {
    params: { source: 'new' | 'git' | 'github'; name?: string; url?: string; repo?: string; parent?: string; githubPrivate?: boolean; defaultProfileId?: string | null };
    result: Workspace;
  };
  'fs.home': { params: {}; result: { home: string; projectsDir: string; githubLogin: string | null } };
  'fs.reveal': { params: { path: string }; result: {} };
  'settings.setProjectsDir': { params: { path: string }; result: { projectsDir: string } };
  'settings.get': { params: {}; result: Settings };
  'profile.activity': { params: { id: string; windowHours?: number }; result: ProfileActivity | null };
  'push.key': { params: {}; result: { publicKey: string } };
  'push.subscribe': { params: { subscription: PushSubscriptionJSON; label: string }; result: {} };
  'push.unsubscribe': { params: { endpoint: string }; result: {} };
  'push.list': { params: {}; result: PushDevice[] };
  'push.test': { params: { endpoint?: string }; result: { sent: number; failed: number } };
  'push.presence': { params: { endpoint: string | null; visible: boolean }; result: {} };
  'settings.update': { params: Partial<Settings>; result: Settings };
  'profile.limits': { params: { id: string }; result: ProfileUsage | null };
  'search': { params: { query: string; workspaceId?: string }; result: SearchHit[] };
  'search.files': { params: { query: string; workspaceId?: string }; result: FileHit[] };
  /** Fuzzy file paths in a workspace for the composer's @ menu. */
  'composer.files': { params: { workspaceId: string; query: string }; result: ComposerItem[] };
  /** Skills and slash commands for the composer's $ and / menus. */
  'composer.commands': { params: { profileId: string; workspaceId?: string; threadId?: string; refresh?: boolean }; result: ComposerCommands };
}
export interface SearchHit {
  threadId: string;
  seq: number | null; // null = title match
  snippet: string;
  /** Where the match is: thread title, a message, or tool activity (commands, output, diffs). */
  kind?: 'title' | 'message' | 'tool';
}

/** A match in a project's files on disk. */
export interface FileHit {
  workspaceId: string;
  path: string; // relative to the workspace folder
  line: number | null; // null = file name match
  snippet: string;
}

export type Method = keyof RpcMethods;

export type ClientMsg = { id: number; method: Method; params: any };
export type ServerMsg =
  | { id: number; result?: any; error?: string }
  | { push: 'event'; data: StoredEvent }
  | { push: 'thread'; data: Thread }
  | { push: 'thread_deleted'; data: { id: string } }
  | { push: 'state'; data: { profiles: Profile[]; workspaces: Workspace[] } }
  | { push: 'limits'; data: { profileId: string; usage: ProfileUsage } }
  | { push: 'settings'; data: Settings };
