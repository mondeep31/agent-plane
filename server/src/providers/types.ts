import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { homedir, userInfo } from 'node:os';
import type { AgentEvent, ApprovalDecision, Attachment, ComposerCommands, ContextUsage, ModelOption, PermissionMode, Profile, ProfileUsage, ProviderCaps, ProviderKind } from '@agent-plane/shared';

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
  /** The agent pushed a new command/skill list for this session (ACP, Claude). */
  setCommands?: (c: ComposerCommands) => void;
}

export interface StartOpts {
  profile: Profile;
  cwd: string;
  mode: PermissionMode;
  /** null = agent default. */
  model: string | null;
  effort: string | null;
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
  /** Switch model/effort; applies from the next turn. */
  setModel?(model: string | null, effort: string | null): Promise<void>;
  close(): Promise<void>;
}

export interface ProviderAdapter {
  kind: ProviderKind;
  caps: ProviderCaps;
  start(opts: StartOpts): Promise<ProviderSession>;
  probe(profile: Profile): Promise<{ ok: boolean; account?: string; error?: string }>;
  /** Plan rate-limit windows for the account, if the provider exposes them. */
  limits?(profile: Profile): Promise<Omit<ProfileUsage, 'updatedAt'> | null>;
  /** Models this account can use, as reported by the agent. */
  models?(profile: Profile): Promise<ModelOption[]>;
  /** Skills and slash commands available in a folder, for the composer's $ and / menus. */
  commands?(profile: Profile, cwd: string): Promise<ComposerCommands>;
}

export const NO_COMMANDS = (note?: string): ComposerCommands => ({ commands: [], skills: [], skillPrefix: '/', supported: false, note });

const IMAGE_MIME = /^image\/(png|jpe?g|gif|webp)$/;
export const isImage = (a: Attachment) => IMAGE_MIME.test(a.mime);

/** Text fallback: tell the agent where non-inlined files live so it can read them. */
export function attachmentNote(atts: Attachment[] | undefined, inlined: (a: Attachment) => boolean = () => false): string {
  const rest = (atts ?? []).filter((a) => !inlined(a));
  if (!rest.length) return '';
  return '\n\n[Attached files — read them from disk:]\n' + rest.map((a) => `- ${a.path} (${a.name}, ${a.mime || 'file'}, ${a.size} bytes)`).join('\n');
}

/**
 * Apps launched from Finder get PATH=/usr/bin:/bin:/usr/sbin:/sbin. Agent CLIs live elsewhere
 * (~/.local/bin, Homebrew, bun, cargo, nvm…), and so do the tools agents run (git, node, bun).
 */
export function searchPath(): string {
  const h = homedir();
  const extra = [
    `${h}/.local/bin`, `${h}/.bun/bin`, `${h}/.cargo/bin`, `${h}/.claude/local`, `${h}/bin`,
    '/opt/homebrew/bin', '/opt/homebrew/sbin', '/usr/local/bin',
  ];
  try {
    const nvm = `${h}/.nvm/versions/node`;
    for (const v of readdirSync(nvm).sort().reverse()) extra.push(`${nvm}/${v}/bin`);
  } catch {}
  const seen = new Set<string>();
  return [...(process.env.PATH ?? '').split(':'), ...extra, '/usr/bin', '/bin', '/usr/sbin', '/sbin']
    .filter((d) => d && !seen.has(d) && seen.add(d)).join(':');
}

/** Resolve an agent binary: explicit override (path or name) first, then the default name, on the extended PATH. */
export function resolveBin(defaultName: string, override?: string | null): string {
  const want = (override?.trim() || defaultName).replace(/^~(?=\/)/, homedir());
  const found = want.includes('/') ? (existsSync(want) ? want : null) : Bun.which(want, { PATH: searchPath() });
  if (!found) throw new Error(`${want} was not found on this Mac. Install it, or set its full path in the profile.`);
  return found;
}

/**
 * Build the child env for a profile. Account-selecting vars inherited from the server's own
 * shell (CLAUDE_CONFIG_DIR, ANTHROPIC_*, CODEX_HOME, …) are stripped so one profile never leaks
 * into another; the profile then sets exactly what it needs. HOME is never overridden so macOS
 * keychain lookups keep working.
 */
const expandHome = (v: string) => (v.startsWith('~') ? homedir() + v.slice(1) : v);

/**
 * Parse a shell-style env file (`KEY=value`, `export KEY='value'`, comments) without executing it.
 * Lets a profile reuse an existing file such as ~/.claude-third/env so secrets stay in one place.
 */
export function parseEnvFile(text: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const raw of text.split('\n')) {
    const line = raw.trim();
    if (!line || line.startsWith('#')) continue;
    const m = line.match(/^(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)=(.*)$/);
    if (!m) continue;
    let v = m[2].trim();
    if ((v.startsWith("'") && v.endsWith("'")) || (v.startsWith('"') && v.endsWith('"'))) v = v.slice(1, -1);
    else v = v.replace(/\s+#.*$/, '');
    out[m[1]] = v;
  }
  return out;
}

export function profileEnv(profile: Profile): Record<string, string | undefined> {
  const env: Record<string, string | undefined> = {};
  for (const [k, v] of Object.entries(process.env)) {
    if (/^(CLAUDE|ANTHROPIC_|CODEX_HOME$|CURSOR_API_KEY$)/.test(k)) continue;
    env[k] = v;
  }
  env.PATH = searchPath();
  // Keychain-backed logins (Claude, Cursor) look up the account by user name.
  if (!env.USER || !env.LOGNAME) {
    try { const u = userInfo().username; env.USER ??= u; env.LOGNAME ??= u; } catch {}
  }
  let own: Record<string, string> = { ...(profile.env ?? {}) };
  if (own.ENV_FILE) {
    const file = expandHome(own.ENV_FILE);
    let text: string;
    try { text = readFileSync(file, 'utf8'); } catch { throw new Error(`Can't read ENV_FILE ${own.ENV_FILE}. Check the path in this profile.`); }
    const fromFile = parseEnvFile(text);
    if (Object.values(fromFile).some((v) => v.includes('PASTE_'))) throw new Error(`${own.ENV_FILE} still has placeholder values. Fill it in first.`);
    const { ENV_FILE: _, ...direct } = own;
    own = { ...fromFile, ...direct }; // values set directly on the profile win
  }
  for (const [k, v] of Object.entries(own)) {
    if (k === 'HOME') continue; // keep macOS keychain lookups working
    env[k] = expandHome(v);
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
