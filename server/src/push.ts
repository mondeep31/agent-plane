// Web Push notifications: approvals, finished/failed turns and plan limits, sent to every subscribed
// device that isn't currently looking at agent-plane.
import { createHmac, timingSafeEqual } from 'node:crypto';
import webpush from 'web-push';
import type { AgentEvent, ProfileUsage, StoredEvent, Thread } from '@agent-plane/shared';
import type { Store } from './db';
import type { HubListener } from './hub';
import { getSettings } from './settings';

export interface PushPayload {
  title: string;
  body: string;
  tag: string;
  renotify?: boolean;
  url: string;
  actions?: { action: string; title: string }[];
  data?: Record<string, unknown>;
}

type Sub = { endpoint: string; keys: { p256dh: string; auth: string } };
/** Pluggable transport so tests don't hit real push services. Resolves to an HTTP status. */
export type Sender = (sub: Sub, payload: string) => Promise<number>;

/** VAPID keys live in kv; created on first use. The contact is a placeholder, never personal data. */
export function vapidKeys(store: Store) {
  let pub = store.getKv('vapid_public');
  let priv = store.getKv('vapid_private');
  if (!pub || !priv) {
    const k = webpush.generateVAPIDKeys();
    pub = k.publicKey; priv = k.privateKey;
    store.setKv('vapid_public', pub);
    store.setKv('vapid_private', priv);
  }
  return { publicKey: pub, privateKey: priv };
}

export function webPushSender(store: Store): Sender {
  const { publicKey, privateKey } = vapidKeys(store);
  webpush.setVapidDetails('mailto:agent-plane@localhost', publicKey, privateKey);
  return async (sub, payload) => {
    try {
      const r = await webpush.sendNotification(sub, payload, { TTL: 60 * 60, urgency: 'high' });
      return r.statusCode;
    } catch (e: any) {
      if (typeof e?.statusCode === 'number') return e.statusCode;
      throw e;
    }
  };
}

/** Token that lets the service worker answer exactly one approval without a cookie. */
export function actionToken(secret: string, threadId: string, approvalId: string) {
  return createHmac('sha256', secret).update(`${threadId}:${approvalId}`).digest('base64url');
}
export function checkActionToken(secret: string, threadId: string, approvalId: string, token: string) {
  const want = Buffer.from(actionToken(secret, threadId, approvalId));
  const got = Buffer.from(String(token));
  return want.length === got.length && timingSafeEqual(want, got);
}

function resetsIn(ts: number | null) {
  if (!ts) return '';
  const m = Math.max(0, Math.round((ts - Date.now()) / 60000));
  if (m < 60) return ` · resets in ${m}m`;
  const h = Math.floor(m / 60);
  return h < 48 ? ` · resets in ${h}h ${m % 60}m` : ` · resets in ${Math.round(h / 24)}d`;
}

const clip = (s: string, n: number) => (s.length > n ? s.slice(0, n - 1) + '…' : s);

export class NotificationService implements HubListener {
  /** endpoint → number of connections reporting it visible */
  private visible = new Map<string, number>();
  private turnStart = new Map<string, number>();
  private lastError = new Map<string, string>();

  constructor(private store: Store, private secret: string, private sender: Sender) {}

  // ---- presence ----
  setVisible(endpoint: string, visible: boolean) {
    const n = (this.visible.get(endpoint) ?? 0) + (visible ? 1 : -1);
    if (n > 0) this.visible.set(endpoint, n); else this.visible.delete(endpoint);
  }

  // ---- delivery ----
  async deliver(p: PushPayload, opts: { endpoint?: string; skipVisible?: boolean } = {}) {
    const payload = JSON.stringify(p);
    let sent = 0, failed = 0;
    const subs = this.store.listPushSubs().filter((s) => !opts.endpoint || s.endpoint === opts.endpoint);
    await Promise.all(subs.map(async (s) => {
      if ((opts.skipVisible ?? true) && this.visible.has(s.endpoint)) return;
      try {
        const status = await this.sender({ endpoint: s.endpoint, keys: s.keys }, payload);
        if (status === 404 || status === 410) { this.store.removePushSub(s.endpoint); failed++; return; }
        if (status >= 400) { this.store.markPushResult(s.endpoint, `HTTP ${status}`); failed++; return; }
        this.store.markPushResult(s.endpoint, null);
        sent++;
      } catch (e: any) {
        this.store.markPushResult(s.endpoint, e?.message ?? String(e));
        failed++;
      }
    }));
    return { sent, failed };
  }

  private context(threadId: string) {
    const t = this.store.getThread(threadId);
    if (!t) return null;
    const ws = this.store.getWorkspace(t.workspaceId);
    const profile = this.store.getProfile(t.profileId);
    return { t, where: ws?.name ?? '', who: profile?.name ?? 'Agent' };
  }

  // ---- HubListener ----
  onEvent({ threadId, event: e }: StoredEvent) {
    const prefs = getSettings(this.store);
    if (e.type === 'turn_start') { this.turnStart.set(threadId, Date.now()); this.lastError.delete(threadId); return; }
    if (e.type === 'error') { this.lastError.set(threadId, e.message); return; }
    if (e.type === 'approval_request') {
      if (!prefs.notify.approval) return;
      const c = this.context(threadId);
      if (!c) return;
      void this.deliver({
        title: `${c.who} needs approval`,
        body: clip(`${e.title}${c.where ? ` · ${c.where}` : ''}`, 180),
        tag: `thread:${threadId}`,
        renotify: true,
        url: `/#thread/${threadId}`,
        actions: [{ action: 'allow', title: 'Allow once' }, { action: 'deny', title: 'Deny' }],
        data: { threadId, approvalId: e.id, actionToken: actionToken(this.secret, threadId, e.id) },
      });
      return;
    }
    if (e.type === 'turn_end') this.onTurnEnd(threadId, e, prefs);
  }

  private onTurnEnd(threadId: string, e: Extract<AgentEvent, { type: 'turn_end' }>, prefs: ReturnType<typeof getSettings>) {
    const started = this.turnStart.get(threadId);
    this.turnStart.delete(threadId);
    const err = this.lastError.get(threadId);
    this.lastError.delete(threadId);
    if (e.reason === 'interrupted') return; // user pressed Stop, or a restart
    const c = this.context(threadId);
    if (!c) return;
    const failed = !!err || e.reason === 'error' || e.reason === 'failed';
    if (failed) {
      if (!prefs.notify.failed) return;
      void this.deliver({ title: `Failed: ${clip(c.t.title, 60)}`, body: clip(err ?? 'The agent stopped with an error.', 180), tag: `thread:${threadId}`, renotify: true, url: `/#thread/${threadId}` });
      return;
    }
    if (!prefs.notify.finished) return;
    if (started == null || Date.now() - started < prefs.notifyFinishedAfterSecs * 1000) return;
    void this.deliver({
      title: `Finished: ${clip(c.t.title, 60)}`,
      body: clip(`${c.who}${c.where ? ` · ${c.where}` : ''}${c.t.lastLine ? ` — ${c.t.lastLine.replace(/\s+/g, ' ')}` : ''}`, 180),
      tag: `thread:${threadId}`,
      url: `/#thread/${threadId}`,
    });
  }

  onThread(_t: Thread) {}
  onThreadDeleted(_id: string) {}

  onLimits(profileId: string, usage: ProfileUsage) {
    if (!getSettings(this.store).notify.limits) return;
    const profile = this.store.getProfile(profileId);
    for (const w of usage.windows) {
      if (w.usedPercent < 90) continue;
      // Once per window period: the reset time identifies the period.
      const key = `notified_limit:${profileId}:${w.label}`;
      const stamp = String(w.resetsAt ?? 'none');
      if (this.store.getKv(key) === stamp) continue;
      this.store.setKv(key, stamp);
      void this.deliver({
        title: `${profile?.name ?? 'Account'} is near its limit`,
        body: `${w.label} limit ${Math.round(w.usedPercent)}% used${resetsIn(w.resetsAt)}`,
        tag: `limit:${profileId}:${w.label}`,
        url: '/#profiles',
      });
    }
  }
}
