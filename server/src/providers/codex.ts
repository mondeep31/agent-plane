// Codex via `codex app-server` (JSON-RPC over stdio). One app-server per profile (CODEX_HOME),
// shared by all threads of that profile; notifications are routed by threadId.
import type { ApprovalDecision, ComposerCommands, ComposerItem, LimitWindow, ModelOption, PermissionMode, Profile } from '@agent-plane/shared';
import { codexChangesDiff } from './diff';
import { JsonRpcPeer } from './jsonrpc';
import { attachmentNote, isImage, profileEnv, resolveBin, truncate, type ProviderAdapter, type ProviderSession, type StartOpts } from './types';

const MODES: Record<PermissionMode, { approvalPolicy: string; sandbox: string }> = {
  supervised: { approvalPolicy: 'untrusted', sandbox: 'workspace-write' },
  accept_edits: { approvalPolicy: 'on-request', sandbox: 'workspace-write' },
  full_access: { approvalPolicy: 'never', sandbox: 'danger-full-access' },
  read_only: { approvalPolicy: 'on-request', sandbox: 'read-only' },
};

function windowLabel(mins: number | null | undefined, fallback: string) {
  if (!mins) return fallback;
  if (mins % 10080 === 0) return mins === 10080 ? 'Weekly' : `${mins / 10080}-week`;
  if (mins % 1440 === 0) return `${mins / 1440}-day`;
  if (mins % 60 === 0) return `${mins / 60}-hour`;
  return `${mins}-min`;
}

/** RateLimitSnapshot → windows. Codex sends usedPercent 0–100 and resetsAt in epoch seconds. */
export function codexWindows(snap: any): LimitWindow[] {
  const out: LimitWindow[] = [];
  for (const [key, fallback] of [['primary', 'Primary'], ['secondary', 'Secondary']] as const) {
    const w = snap?.[key];
    if (w && typeof w.usedPercent === 'number')
      out.push({ label: windowLabel(w.windowDurationMins, fallback), usedPercent: Math.round(w.usedPercent), resetsAt: w.resetsAt ? w.resetsAt * 1000 : null });
  }
  return out;
}

type ThreadRoute = {
  onNotify: (method: string, params: any) => void;
  onRequest: (method: string, params: any) => Promise<any>;
};

class CodexServer {
  peer: JsonRpcPeer;
  ready: Promise<void>;
  routes = new Map<string, ThreadRoute>();

  constructor(profile: Profile) {
    this.peer = JsonRpcPeer.spawn([resolveBin('codex', profile.command), 'app-server'], { env: profileEnv(profile) });
    this.peer.onNotify = (method, params) => {
      if (method === 'account/rateLimits/updated') {
        const windows = codexWindows(params?.rateLimits);
        if (windows.length) for (const r of this.routes.values()) r.onNotify(method, { windows, plan: params?.rateLimits?.planType ?? null });
        return;
      }
      const tid = params?.threadId ?? params?.thread?.id;
      if (tid) this.routes.get(tid)?.onNotify(method, params);
    };
    this.peer.onRequest = async (method, params) => {
      const route = params?.threadId ? this.routes.get(params.threadId) : undefined;
      if (!route) throw new Error(`no route for ${method}`);
      return route.onRequest(method, params);
    };
    const peer = this.peer;
    this.ready = (async () => {
      await peer.request('initialize', {
        clientInfo: { name: 'agent-plane', title: 'agent-plane', version: '0.1.0' },
        capabilities: null,
      });
      peer.notify('initialized');
    })();
  }
}

const servers = new Map<string, CodexServer>();
async function serverFor(profile: Profile): Promise<CodexServer> {
  let s = servers.get(profile.id);
  if (!s || !s.peer.alive) {
    s = new CodexServer(profile);
    servers.set(profile.id, s);
    s.peer.onExit = () => servers.delete(profile.id);
  }
  await s.ready;
  return s;
}

function decisionToCodex(d: ApprovalDecision) {
  return d === 'allow' ? 'accept' : d === 'allow_session' ? 'acceptForSession' : 'decline';
}

type CodexSkill = { name: string; description?: string; shortDescription?: string | null; path: string; enabled?: boolean; interface?: { shortDescription?: string | null } | null };

/** Codex skills from `skills/list`, for the composer's $ menu. */
export function codexSkillItems(entries: { skills?: CodexSkill[] }[]): ComposerItem[] {
  const seen = new Set<string>();
  const out: ComposerItem[] = [];
  for (const e of entries) for (const sk of e.skills ?? []) {
    if (sk.enabled === false || seen.has(sk.name)) continue;
    seen.add(sk.name);
    const description = sk.interface?.shortDescription || sk.shortDescription || sk.description;
    out.push({ kind: 'skill', name: sk.name, insert: `$${sk.name} `, ...(description ? { description } : {}) });
  }
  return out.sort((a, b) => a.name.localeCompare(b.name));
}

/** `$name` tokens in a message that match a known skill, sent to Codex as structured skill inputs. */
export function skillInputs(text: string, known: Map<string, string>): { type: 'skill'; name: string; path: string }[] {
  const out: { type: 'skill'; name: string; path: string }[] = [];
  for (const m of text.matchAll(/(?:^|\s)\$([A-Za-z0-9][\w.:-]*)/g)) {
    const path = known.get(m[1]);
    if (path && !out.some((x) => x.name === m[1])) out.push({ type: 'skill', name: m[1], path });
  }
  return out;
}

async function listSkills(srv: CodexServer, cwd: string): Promise<CodexSkill[]> {
  const r: any = await srv.peer.request('skills/list', { cwds: [cwd] });
  return (r?.data ?? []).flatMap((e: any) => e.skills ?? []);
}

export const codexAdapter: ProviderAdapter = {
  kind: 'codex',
  caps: { fork: 'native', modes: ['supervised', 'accept_edits', 'full_access', 'read_only'] },

  async start(o: StartOpts): Promise<ProviderSession> {
    const srv = await serverFor(o.profile);
    let mode = o.mode;
    let model = o.model;
    let effort = o.effort;
    const base = { cwd: o.cwd, ...MODES[mode], ...(model ? { model } : {}) };

    let res: any;
    if (o.fork) res = await srv.peer.request('thread/fork', { threadId: o.fork.fromSessionId, lastTurnId: o.fork.at ?? null, ...base, excludeTurns: true });
    else if (o.resumeId) res = await srv.peer.request('thread/resume', { threadId: o.resumeId, ...base, excludeTurns: true });
    else res = await srv.peer.request('thread/start', base);
    const threadId: string = res.thread.id;
    o.cb.setSessionId(threadId);

    let currentTurn: string | null = null;
    let lastCompletedTurn: string | null = null;
    // Skill name → SKILL.md path, so `$skill` in a message becomes a real skill input.
    let skills: Map<string, string> | null = null;
    const knownSkills = async () => {
      if (!skills) skills = new Map((await listSkills(srv, o.cwd).catch(() => [])).filter((s) => s.enabled !== false).map((s) => [s.name, s.path]));
      return skills;
    };

    srv.routes.set(threadId, {
      onNotify(method, p) {
        switch (method) {
          case 'turn/started': currentTurn = p.turn.id; return;
          case 'turn/completed':
            lastCompletedTurn = p.turn.id;
            currentTurn = null;
            if (p.turn.error) o.cb.emit({ type: 'error', message: p.turn.error.message });
            o.cb.emit({ type: 'turn_end', reason: p.turn.status, ref: p.turn.id });
            return;
          case 'item/agentMessage/delta': o.cb.emit({ type: 'text_delta', id: p.itemId, text: p.delta }); return;
          case 'thread/tokenUsage/updated': {
            const u = p.tokenUsage;
            // `last` is the most recent request: its input is what currently sits in the context window.
            if (u) o.cb.setUsage({ used: (u.last?.inputTokens ?? 0) + (u.last?.outputTokens ?? 0), max: u.modelContextWindow ?? null, model: model ?? null });
            return;
          }
          case 'account/rateLimits/updated': o.cb.setLimits({ windows: p.windows, plan: p.plan }); return;
          case 'item/started': {
            const it = p.item;
            if (it.type === 'commandExecution') o.cb.emit({ type: 'tool_call', id: it.id, name: 'shell', input: it.command });
            else if (it.type === 'fileChange')
              o.cb.emit({ type: 'tool_call', id: it.id, name: 'edit', input: it.changes.map((c: any) => c.path).join(', '), diff: codexChangesDiff(it.changes) });
            else if (it.type === 'mcpToolCall') o.cb.emit({ type: 'tool_call', id: it.id, name: `${it.server}.${it.tool}`, input: truncate(JSON.stringify(it.arguments, null, 2)) });
            else if (it.type === 'webSearch') o.cb.emit({ type: 'tool_call', id: it.id, name: 'web_search', input: it.query ?? '' });
            return;
          }
          case 'item/completed': {
            const it = p.item;
            if (it.type === 'agentMessage') o.cb.emit({ type: 'text', id: it.id, text: it.text });
            else if (it.type === 'reasoning' && it.summary?.length) o.cb.emit({ type: 'reasoning', id: it.id, text: it.summary.join('\n') });
            else if (it.type === 'commandExecution')
              o.cb.emit({ type: 'tool_result', id: it.id, output: truncate(it.aggregatedOutput || (it.exitCode == null ? String(it.status) : `exit ${it.exitCode}`)), isError: it.status === 'declined' || it.status === 'failed' || (it.exitCode ?? 0) !== 0 });
            else if (it.type === 'fileChange') o.cb.emit({ type: 'tool_result', id: it.id, output: String(it.status), isError: it.status === 'failed' });
            else if (it.type === 'mcpToolCall') o.cb.emit({ type: 'tool_result', id: it.id, output: truncate(JSON.stringify(it.result ?? it.error ?? it.status)), isError: !!it.error });
            else if (it.type === 'webSearch') o.cb.emit({ type: 'tool_result', id: it.id, output: 'done' });
            return;
          }
          case 'error': if (!p.willRetry) o.cb.emit({ type: 'error', message: p.error?.message ?? 'error' }); return;
        }
      },
      async onRequest(method, p) {
        const id = p.approvalId ?? p.itemId;
        switch (method) {
          case 'item/commandExecution/requestApproval': {
            const d = await o.cb.requestApproval({ id, kind: 'command', title: `Run: ${(p.command ?? '').slice(0, 120)}`, detail: [p.command, p.cwd && `cwd: ${p.cwd}`, p.reason].filter(Boolean).join('\n') });
            return { decision: decisionToCodex(d) };
          }
          case 'item/fileChange/requestApproval': {
            const d = await o.cb.requestApproval({ id, kind: 'file_change', title: 'Apply file changes', detail: p.reason ?? (p.grantRoot ? `Write access under ${p.grantRoot}` : '') });
            return { decision: decisionToCodex(d) };
          }
          case 'item/permissions/requestApproval': {
            const d = await o.cb.requestApproval({ id, kind: 'permissions', title: 'Grant extra permissions', detail: [p.reason, JSON.stringify(p.permissions, null, 2)].filter(Boolean).join('\n') });
            if (d === 'deny') return { permissions: {}, scope: 'turn' };
            return { permissions: p.permissions, scope: d === 'allow_session' ? 'session' : 'turn' };
          }
          case 'mcpServer/elicitation/request':
            return { action: 'decline', content: null, _meta: null };
          default:
            throw new Error(`agent-plane does not support ${method}`);
        }
      },
    });

    return {
      async send(text, atts) {
        o.cb.emit({ type: 'turn_start' });
        const input: any[] = [{ type: 'text', text: text + attachmentNote(atts, isImage), text_elements: [] }];
        for (const a of atts ?? []) if (isImage(a)) input.push({ type: 'localImage', path: a.path });
        if (text.includes('$')) input.push(...skillInputs(text, await knownSkills()));
        // model/effort ride on every turn, so a switch applies to the next message in the same thread.
        await srv.peer.request('turn/start', {
          threadId, input, approvalPolicy: MODES[mode].approvalPolicy,
          ...(model ? { model } : {}), ...(effort ? { effort } : {}),
        });
      },
      async interrupt() {
        if (currentTurn) await srv.peer.request('turn/interrupt', { threadId, turnId: currentTurn });
      },
      async setMode(m) { mode = m; },
      async setModel(m, e) { model = m; effort = e; },
      async close() {
        srv.routes.delete(threadId);
        await srv.peer.request('thread/unsubscribe', { threadId }).catch(() => {});
        void lastCompletedTurn;
      },
    };
  },

  async commands(profile, cwd): Promise<ComposerCommands> {
    const srv = await serverFor(profile);
    const skills = codexSkillItems([{ skills: await listSkills(srv, cwd) }]);
    return {
      commands: [], skills, skillPrefix: '$', supported: true,
      ...(skills.length ? {} : { note: 'No Codex skills found. Add them under ~/.codex/skills or .agents/skills in the project.' }),
    };
  },

  async models(profile): Promise<ModelOption[]> {
    const srv = await serverFor(profile);
    const out: ModelOption[] = [];
    let cursor: string | null = null;
    do {
      const r: any = await srv.peer.request('model/list', cursor ? { cursor } : {});
      for (const m of r.data ?? []) {
        if (m.hidden) continue;
        out.push({
          id: m.model ?? m.id,
          name: m.displayName ?? m.model,
          description: m.description,
          efforts: (m.supportedReasoningEfforts ?? []).map((e: any) => e.reasoningEffort),
          defaultEffort: m.defaultReasoningEffort ?? null,
          isDefault: !!m.isDefault,
        });
      }
      cursor = r.nextCursor ?? null;
    } while (cursor);
    return out;
  },

  async limits(profile) {
    try {
      const srv = await serverFor(profile);
      const r: any = await srv.peer.request('account/rateLimits/read', { excludeResetCreditDetails: true });
      return { plan: r?.rateLimits?.planType ?? null, windows: codexWindows(r?.rateLimits) };
    } catch {
      return null;
    }
  },

  async probe(profile) {
    try {
      const srv = await serverFor(profile);
      const r: any = await srv.peer.request('account/read', {});
      const a = r.account;
      if (!a) return { ok: false, error: r.requiresOpenaiAuth ? 'Not logged in (run `codex login` with this CODEX_HOME)' : 'No account' };
      return { ok: true, account: a.type === 'chatgpt' ? [a.email, a.planType, a.workspaceName].filter(Boolean).join(' · ') : a.type };
    } catch (e: any) {
      return { ok: false, error: e?.message ?? String(e) };
    }
  },
};
