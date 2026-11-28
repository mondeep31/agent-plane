// Codex via `codex app-server` (JSON-RPC over stdio). One app-server per profile (CODEX_HOME),
// shared by all threads of that profile; notifications are routed by threadId.
import type { ApprovalDecision, PermissionMode, Profile } from '@agent-plane/shared';
import { JsonRpcPeer } from './jsonrpc';
import { profileEnv, truncate, type ProviderAdapter, type ProviderSession, type StartOpts } from './types';

const MODES: Record<PermissionMode, { approvalPolicy: string; sandbox: string }> = {
  supervised: { approvalPolicy: 'untrusted', sandbox: 'workspace-write' },
  accept_edits: { approvalPolicy: 'on-request', sandbox: 'workspace-write' },
  full_access: { approvalPolicy: 'never', sandbox: 'danger-full-access' },
  read_only: { approvalPolicy: 'on-request', sandbox: 'read-only' },
};

type ThreadRoute = {
  onNotify: (method: string, params: any) => void;
  onRequest: (method: string, params: any) => Promise<any>;
};

class CodexServer {
  peer: JsonRpcPeer;
  ready: Promise<void>;
  routes = new Map<string, ThreadRoute>();

  constructor(profile: Profile) {
    const bin = profile.command || 'codex';
    this.peer = JsonRpcPeer.spawn([bin, 'app-server'], { env: profileEnv(profile) });
    this.peer.onNotify = (method, params) => {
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

export const codexAdapter: ProviderAdapter = {
  kind: 'codex',
  caps: { fork: 'native', modes: ['supervised', 'accept_edits', 'full_access', 'read_only'] },

  async start(o: StartOpts): Promise<ProviderSession> {
    const srv = await serverFor(o.profile);
    let mode = o.mode;
    const base = { cwd: o.cwd, ...MODES[mode] };

    let res: any;
    if (o.fork) res = await srv.peer.request('thread/fork', { threadId: o.fork.fromSessionId, lastTurnId: o.fork.at ?? null, ...base, excludeTurns: true });
    else if (o.resumeId) res = await srv.peer.request('thread/resume', { threadId: o.resumeId, ...base, excludeTurns: true });
    else res = await srv.peer.request('thread/start', base);
    const threadId: string = res.thread.id;
    o.cb.setSessionId(threadId);

    let currentTurn: string | null = null;
    let lastCompletedTurn: string | null = null;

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
          case 'item/started': {
            const it = p.item;
            if (it.type === 'commandExecution') o.cb.emit({ type: 'tool_call', id: it.id, name: 'shell', input: it.command });
            else if (it.type === 'fileChange')
              o.cb.emit({ type: 'tool_call', id: it.id, name: 'edit', input: truncate(it.changes.map((c: any) => `${c.path}\n${c.diff}`).join('\n')) });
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
      async send(text) {
        o.cb.emit({ type: 'turn_start' });
        await srv.peer.request('turn/start', { threadId, input: [{ type: 'text', text, text_elements: [] }], approvalPolicy: MODES[mode].approvalPolicy });
      },
      async interrupt() {
        if (currentTurn) await srv.peer.request('turn/interrupt', { threadId, turnId: currentTurn });
      },
      async setMode(m) { mode = m; },
      async close() {
        srv.routes.delete(threadId);
        await srv.peer.request('thread/unsubscribe', { threadId }).catch(() => {});
        void lastCompletedTurn;
      },
    };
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
