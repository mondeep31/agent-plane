// Thread manager: owns live provider sessions, persists every event, fans out to subscribers.
import type { AgentEvent, ApprovalDecision, Attachment, ComposerCommands, ModelOption, PermissionMode, ProfileUsage, ProviderKind, StoredEvent, Thread } from '@agent-plane/shared';
import type { Store } from './db';
import { acpAdapter } from './providers/acp';
import { claudeAdapter } from './providers/claude';
import { codexAdapter } from './providers/codex';
import { cursorAdapter } from './providers/cursor';
import { buildHandoff } from './providers/handoff';
import { NO_COMMANDS, type ProviderAdapter, type ProviderSession } from './providers/types';

export const adapters: Record<ProviderKind, ProviderAdapter> = {
  claude: claudeAdapter,
  codex: codexAdapter,
  cursor: cursorAdapter,
  acp: acpAdapter,
};

type Live = {
  session: ProviderSession;
  approvals: Map<string, (d: ApprovalDecision) => void>;
};

export interface HubListener {
  onEvent(e: StoredEvent): void;
  onThread(t: Thread): void;
  onThreadDeleted(id: string): void;
  onLimits?(profileId: string, usage: ProfileUsage): void;
}

export class Hub {
  private live = new Map<string, Live>();
  private starting = new Map<string, Promise<Live>>();
  /** Message to prepend to the first turn (portable handoff). */
  private pendingPrefix = new Map<string, StoredEvent[]>();
  listeners = new Set<HubListener>();

  constructor(private store: Store, private adaptersMap = adapters) {
    // Anything "running" at boot was interrupted by a restart.
    // Their pending approvals died with the old process, so close them out in the log.
    for (const t of store.listThreads()) {
      if (t.status !== 'running' && t.status !== 'awaiting_approval') continue;
      const open = new Set<string>();
      for (const { event: e } of store.eventsAfter(t.id, 0)) {
        if (e.type === 'approval_request') open.add(e.id);
        if (e.type === 'approval_resolved') open.delete(e.id);
      }
      for (const id of open) store.appendEvent(t.id, { type: 'approval_resolved', id, decision: 'deny' });
      store.appendEvent(t.id, { type: 'info', message: 'agent-plane restarted while this turn was running. Send a message to continue.' });
      store.appendEvent(t.id, { type: 'turn_end', reason: 'interrupted' });
      store.updateThread(t.id, { status: 'idle' });
    }
  }

  caps() {
    return Object.fromEntries(Object.entries(this.adaptersMap).map(([k, a]) => [k, a.caps])) as any;
  }

  // ---- events ----
  private emit(threadId: string, event: AgentEvent) {
    const stored = this.store.appendEvent(threadId, event);
    for (const l of this.listeners) l.onEvent(stored);
    const patch: Parameters<Store['updateThread']>[1] = {};
    if (event.type === 'turn_start') patch.status = 'running';
    if (event.type === 'turn_end') {
      const t = this.store.getThread(threadId);
      patch.status = t?.status === 'error' ? 'error' : 'idle';
    }
    if (event.type === 'error') patch.status = 'error';
    if (event.type === 'approval_request') patch.status = 'awaiting_approval';
    if (event.type === 'approval_resolved') patch.status = 'running';
    if (event.type === 'text') patch.lastLine = event.text.slice(-200);
    if (event.type === 'user') patch.lastLine = `› ${(event.text || event.attachments?.map((a) => a.name).join(', ') || '').slice(0, 200)}`;
    if (Object.keys(patch).length) this.pushThread(this.store.updateThread(threadId, patch));
  }

  private pushThread(t: Thread) {
    for (const l of this.listeners) l.onThread(t);
  }

  // ---- sessions ----
  private async ensureLive(threadId: string, fork?: { fromSessionId: string; at?: string | null } | null): Promise<Live> {
    const existing = this.live.get(threadId);
    if (existing) return existing;
    const inflight = this.starting.get(threadId);
    if (inflight) return inflight;
    const p = (async () => {
      const t = this.store.getThread(threadId);
      if (!t) throw new Error('thread not found');
      const profile = this.store.getProfile(t.profileId);
      if (!profile) throw new Error('profile not found');
      const ws = this.store.getWorkspace(t.workspaceId);
      if (!ws) throw new Error('workspace not found');
      const adapter = this.adaptersMap[profile.provider];
      const approvals = new Map<string, (d: ApprovalDecision) => void>();
      const session = await adapter.start({
        profile, cwd: ws.cwd, mode: t.permissionMode, model: t.model, effort: t.effort, resumeId: fork ? null : t.providerSessionId, fork,
        cb: {
          emit: (e) => this.emit(threadId, e),
          setSessionId: (sid) => {
            const cur = this.store.getThread(threadId);
            if (cur && cur.providerSessionId !== sid) this.pushThread(this.store.updateThread(threadId, { providerSessionId: sid }));
          },
          requestApproval: (req) => new Promise<ApprovalDecision>((resolve) => {
            approvals.set(req.id, resolve);
            this.emit(threadId, { type: 'approval_request', ...req });
          }),
          setUsage: (u) => {
            const t2 = this.store.setThreadUsage(threadId, { ...u, updatedAt: Date.now() });
            if (t2) this.pushThread(t2);
          },
          setLimits: (u) => this.recordLimits(profile.id, u),
          setCommands: (c) => { this.sessionCommands.set(threadId, c); },
        },
      });
      const live = { session, approvals };
      this.live.set(threadId, live);
      return live;
    })();
    this.starting.set(threadId, p);
    try { return await p; } finally { this.starting.delete(threadId); }
  }

  recordLimits(profileId: string, u: Omit<ProfileUsage, 'updatedAt'>) {
    const prev = this.store.getLimits()[profileId];
    // Live events carry only the window that changed; merge by label over the last snapshot.
    const byLabel = new Map((prev?.windows ?? []).map((w) => [w.label, w]));
    for (const w of u.windows) byLabel.set(w.label, w);
    const usage: ProfileUsage = { plan: u.plan ?? prev?.plan ?? null, windows: [...byLabel.values()], updatedAt: Date.now() };
    this.store.setLimits(profileId, usage);
    for (const l of this.listeners) l.onLimits?.(profileId, usage);
    return usage;
  }

  /** Ask the provider for a fresh plan-limit snapshot (Claude: usage API, Codex: rateLimits/read). */
  async refreshLimits(profileId: string): Promise<ProfileUsage | null> {
    const profile = this.store.getProfile(profileId);
    if (!profile) throw new Error('profile not found');
    const fresh = await this.adaptersMap[profile.provider].limits?.(profile);
    if (!fresh) return this.store.getLimits()[profileId] ?? null;
    // A full read replaces the snapshot rather than merging.
    const usage: ProfileUsage = { ...fresh, updatedAt: Date.now() };
    this.store.setLimits(profileId, usage);
    for (const l of this.listeners) l.onLimits?.(profileId, usage);
    return usage;
  }

  async closeSession(threadId: string) {
    const l = this.live.get(threadId);
    if (!l) return;
    this.live.delete(threadId);
    this.sessionCommands.delete(threadId);
    for (const r of l.approvals.values()) r('deny');
    await l.session.close().catch(() => {});
  }

  // ---- commands ----
  async create(workspaceId: string, profileId: string, text: string, mode?: PermissionMode, attachments?: Attachment[], model: string | null = null, effort: string | null = null): Promise<Thread> {
    const profile = this.store.getProfile(profileId);
    if (!profile) throw new Error('profile not found');
    const caps = this.adaptersMap[profile.provider].caps;
    const permissionMode = mode && caps.modes.includes(mode) ? mode : caps.modes[0];
    const t = this.store.insertThread({
      workspaceId, profileId, title: titleFrom(text || attachments?.[0]?.name || ''), providerSessionId: null, parentThreadId: null, forkPointSeq: null, permissionMode, model, effort,
    });
    this.pushThread(t);
    this.send(t.id, text, attachments).catch(() => {});
    return t;
  }

  async send(threadId: string, text: string, attachments?: Attachment[]) {
    const t = this.store.getThread(threadId);
    if (!t) throw new Error('thread not found');
    if (t.settledAt) this.pushThread(this.store.updateThread(threadId, { settledAt: null }));
    if (t.status === 'error') this.store.updateThread(threadId, { status: 'idle' });
    this.emit(threadId, attachments?.length ? { type: 'user', text, attachments } : { type: 'user', text });
    try {
      const live = await this.ensureLive(threadId);
      const prefix = this.pendingPrefix.get(threadId);
      this.pendingPrefix.delete(threadId);
      await live.session.send(prefix ? buildHandoff(prefix, text) : text, attachments);
    } catch (e: any) {
      this.emit(threadId, { type: 'error', message: e?.message ?? String(e) });
      this.emit(threadId, { type: 'turn_end', reason: 'error' });
      await this.closeSession(threadId);
    }
  }

  async interrupt(threadId: string) {
    const l = this.live.get(threadId);
    if (!l) return;
    for (const [id, r] of l.approvals) { r('deny'); this.emit(threadId, { type: 'approval_resolved', id, decision: 'deny' }); }
    l.approvals.clear();
    await l.session.interrupt();
  }

  respond(threadId: string, approvalId: string, decision: ApprovalDecision) {
    const l = this.live.get(threadId);
    const r = l?.approvals.get(approvalId);
    if (!r) throw new Error('approval is no longer pending');
    l!.approvals.delete(approvalId);
    this.emit(threadId, { type: 'approval_resolved', id: approvalId, decision });
    r(decision);
  }

  private modelCache = new Map<string, { at: number; list: ModelOption[] }>();

  /** Models for a profile, cached for 10 minutes (listing spawns the agent). */
  async models(profileId: string, refresh = false): Promise<ModelOption[]> {
    const profile = this.store.getProfile(profileId);
    if (!profile) throw new Error('profile not found');
    const hit = this.modelCache.get(profileId);
    if (hit && !refresh && Date.now() - hit.at < 10 * 60_000) return hit.list;
    const list = (await this.adaptersMap[profile.provider].models?.(profile)) ?? [];
    this.modelCache.set(profileId, { at: Date.now(), list });
    return list;
  }

  private commandCache = new Map<string, { at: number; value: Promise<ComposerCommands> }>();
  /** Lists a live session pushed itself (ACP agents only announce commands this way). */
  private sessionCommands = new Map<string, ComposerCommands>();

  /**
   * Skills and slash commands for the composer. A live session's own list wins; otherwise ask the
   * agent for the workspace folder, cached for 10 minutes per profile and folder.
   */
  async commands(profileId: string, cwd: string | null, threadId?: string, refresh = false): Promise<ComposerCommands> {
    const profile = this.store.getProfile(profileId);
    if (!profile) throw new Error('profile not found');
    const pushed = threadId ? this.sessionCommands.get(threadId) : undefined;
    if (pushed && !refresh) return pushed;
    const adapter = this.adaptersMap[profile.provider];
    if (!adapter.commands) return NO_COMMANDS();
    const key = `${profileId}\0${cwd ?? ''}`;
    const hit = this.commandCache.get(key);
    if (hit && !refresh && Date.now() - hit.at < 10 * 60_000) return hit.value;
    const value = adapter.commands(profile, cwd ?? process.cwd());
    this.commandCache.set(key, { at: Date.now(), value });
    value.catch(() => this.commandCache.delete(key));
    return value;
  }

  /** Switch model/effort for a thread. A live session switches in place; otherwise it applies when the session starts. */
  async setModel(threadId: string, model: string | null, effort: string | null) {
    const t = this.store.getThread(threadId);
    if (!t) throw new Error('thread not found');
    if (t.model === model && t.effort === effort) return;
    this.pushThread(this.store.updateThread(threadId, { model, effort }));
    const live = this.live.get(threadId);
    if (live) {
      if (live.session.setModel) await live.session.setModel(model, effort);
      else await this.closeSession(threadId); // restart with the new model on the next message
    }
    const name = model ? (this.modelCache.get(t.profileId)?.list.find((m) => m.id === model)?.name ?? model) : 'default model';
    const label = [name, effort].filter(Boolean).join(' · ');
    this.emit(threadId, { type: 'info', message: `Switched to ${label}` });
  }

  /**
   * Move a thread to another account or provider in place. The old session ends; the next message
   * starts a fresh session there, primed with the conversation so far (structured handoff).
   */
  async switchProfile(threadId: string, profileId: string, model: string | null, effort: string | null, mode?: PermissionMode) {
    const t = this.store.getThread(threadId);
    if (!t) throw new Error('thread not found');
    if (t.status === 'running' || t.status === 'awaiting_approval') throw new Error('Wait for the agent to finish, then switch.');
    const profile = this.store.getProfile(profileId);
    if (!profile) throw new Error('profile not found');
    if (profileId === t.profileId) return this.setModel(threadId, model, effort);
    await this.closeSession(threadId);
    const caps = this.adaptersMap[profile.provider].caps;
    const permissionMode = mode && caps.modes.includes(mode) ? mode : caps.modes.includes(t.permissionMode) ? t.permissionMode : caps.modes[0];
    this.pushThread(this.store.updateThread(threadId, { profileId, providerSessionId: null, model, effort, permissionMode, status: 'idle' }));
    const history = this.store.eventsAfter(threadId, 0);
    if (history.length) this.pendingPrefix.set(threadId, history);
    const name = model ? (this.modelCache.get(profileId)?.list.find((m) => m.id === model)?.name ?? model) : null;
    this.emit(threadId, { type: 'info', message: `Switched to ${[profile.name, name].filter(Boolean).join(' · ')}. The conversation so far goes with your next message.` });
  }

  async setMode(threadId: string, mode: PermissionMode) {
    const t = this.store.getThread(threadId);
    if (!t) throw new Error('thread not found');
    const profile = this.store.getProfile(t.profileId)!;
    if (!this.adaptersMap[profile.provider].caps.modes.includes(mode)) throw new Error(`${profile.provider} does not support ${mode}`);
    this.pushThread(this.store.updateThread(threadId, { permissionMode: mode }));
    await this.live.get(threadId)?.session.setMode?.(mode);
  }

  settle(threadId: string, settled: boolean) {
    this.pushThread(this.store.updateThread(threadId, { settledAt: settled ? Date.now() : null }));
    if (settled) {
      const t = this.store.getThread(threadId);
      if (t?.status === 'idle' || t?.status === 'error') void this.closeSession(threadId);
    }
  }

  /**
   * Branch a thread at `atSeq`. Copies the timeline up to that point. Uses the provider's native fork
   * when same profile + supported + we have an anchor; otherwise primes the new session with a transcript.
   */
  async fork(threadId: string, atSeq: number, profileId?: string): Promise<Thread> {
    const src = this.store.getThread(threadId);
    if (!src) throw new Error('thread not found');
    const targetProfile = this.store.getProfile(profileId ?? src.profileId);
    if (!targetProfile) throw new Error('profile not found');
    const history = this.store.eventsAfter(threadId, 0, atSeq);
    // Native anchor = ref of last completed turn at/before atSeq.
    const anchor = [...history].reverse().find((e) => e.event.type === 'turn_end' && (e.event as any).ref);
    const adapter = this.adaptersMap[targetProfile.provider];
    const native = adapter.caps.fork === 'native' && targetProfile.id === src.profileId && !!src.providerSessionId && !!anchor;

    const t = this.store.insertThread({
      workspaceId: src.workspaceId, profileId: targetProfile.id, title: src.title.replace(/\s*⑂+$/, ''), providerSessionId: null,
      parentThreadId: src.id, forkPointSeq: atSeq,
      permissionMode: adapter.caps.modes.includes(src.permissionMode) ? src.permissionMode : adapter.caps.modes[0],
      // Same account keeps the model; another account starts on its own default.
      ...(targetProfile.id === src.profileId ? { model: src.model, effort: src.effort } : {}),
    });
    this.store.copyEvents(src.id, t.id, anchor && native ? anchor.seq : atSeq);
    this.emit(t.id, { type: 'info', message: native ? `Branched from "${src.title}" (native fork)` : `Branched from "${src.title}" (transcript handoff)` });
    this.pushThread(this.store.updateThread(t.id, { status: 'idle' }));

    if (native) {
      try {
        await this.ensureLive(t.id, { fromSessionId: src.providerSessionId!, at: (anchor!.event as any).ref });
      } catch (e: any) {
        this.emit(t.id, { type: 'info', message: `Native fork failed (${e.message}); falling back to transcript handoff.` });
        this.pendingPrefix.set(t.id, history);
      }
    } else {
      this.pendingPrefix.set(t.id, history);
    }
    return this.store.getThread(t.id)!;
  }

  async remove(threadId: string) {
    await this.closeSession(threadId);
    this.store.deleteThread(threadId);
    for (const l of this.listeners) l.onThreadDeleted(threadId);
  }
}

function titleFrom(text: string) {
  const line = text.trim().split('\n')[0];
  return line.length > 60 ? line.slice(0, 57) + '…' : line || 'New thread';
}
