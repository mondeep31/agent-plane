import { homedir } from 'node:os';
import type { AgentEvent, ApprovalDecision, Attachment, ContextUsage, PermissionMode, Profile, ProfileUsage, ProviderCaps, ProviderKind } from '@agent-plane/shared';

export interface SessionCallbacks {
  emit: (e: AgentEvent) => void;
  /** Called when the provider assigns/changes its native session id (used for resume/fork). */
  setSessionId: (id: string) => void;
  /** Ask the user; resolves when they decide. Adapter supplies a stable id. */
  requestApproval: (req: { id: string; kind: string; title: string; detail: string }) => Promise<ApprovalDecision>;
  /** Context-window fill for this thread. */
  setUsage: (u: Omit<ContextUsage, 'updatedAt'>) => void;
  /** Account-wide plan limits seen on this session (applies to the whole profile). */
  setLimits: (u: Omit<ProfileUsage, 'updatedAt'>) => void;
}

export interface StartOpts {
  profile: Profile;
  cwd: string;
  mode: PermissionMode;
  /** Native session to resume. */
  resumeId?: string | null;
  /** Native fork: start from this native session (and optionally a point within it). */
  fork?: { fromSessionId: string; at?: string | null } | null;
  cb: SessionCallbacks;
}

export interface ProviderSession {
  /** Sends a user turn. Resolves once the turn has *started* (not finished). */
  send(text: string, attachments?: Attachment[]): Promise<void>;
  interrupt(): Promise<void>;
  setMode?(mode: PermissionMode): Promise<void>;
  close(): Promise<void>;
}

export interface ProviderAdapter {
  kind: ProviderKind;
  caps: ProviderCaps;
  start(opts: StartOpts): Promise<ProviderSession>;
  probe(profile: Profile): Promise<{ ok: boolean; account?: string; error?: string }>;
  /** Plan rate-limit windows for the account, if the provider exposes them. */
  limits?(profile: Profile): Promise<Omit<ProfileUsage, 'updatedAt'> | null>;
}

const IMAGE_MIME = /^image\/(png|jpe?g|gif|webp)$/;
export const isImage = (a: Attachment) => IMAGE_MIME.test(a.mime);

/** Text fallback: tell the agent where non-inlined files live so it can read them. */
export function attachmentNote(atts: Attachment[] | undefined, inlined: (a: Attachment) => boolean = () => false): string {
  const rest = (atts ?? []).filter((a) => !inlined(a));
  if (!rest.length) return '';
  return '\n\n[Attached files — read them from disk:]\n' + rest.map((a) => `- ${a.path} (${a.name}, ${a.mime || 'file'}, ${a.size} bytes)`).join('\n');
}

/**
 * Build the child env for a profile. Account-selecting vars inherited from the server's own
 * shell (CLAUDE_CONFIG_DIR, ANTHROPIC_*, CODEX_HOME, …) are stripped so one profile never leaks
 * into another; the profile then sets exactly what it needs. HOME is never overridden so macOS
 * keychain lookups keep working.
 */
export function profileEnv(profile: Profile): Record<string, string | undefined> {
  const env: Record<string, string | undefined> = {};
  for (const [k, v] of Object.entries(process.env)) {
    if (/^(CLAUDE|ANTHROPIC_|CODEX_HOME$|CURSOR_API_KEY$)/.test(k)) continue;
    env[k] = v;
  }
  for (const [k, v] of Object.entries(profile.env ?? {})) {
    if (k === 'HOME') continue; // keep macOS keychain lookups working
    env[k] = v.startsWith('~') ? homedir() + v.slice(1) : v;
  }
  return env;
}

export function truncate(s: string, n = 4000) {
  return s.length > n ? s.slice(0, n) + `\n… (${s.length - n} more chars)` : s;
}

export function asText(v: unknown): string {
  if (typeof v === 'string') return v;
  if (Array.isArray(v)) return v.map((x) => (typeof x === 'object' && x && 'text' in x ? (x as any).text : asText(x))).join('\n');
  return JSON.stringify(v, null, 2);
}
