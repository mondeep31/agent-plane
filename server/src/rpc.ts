import { existsSync, readdirSync } from 'node:fs';
import { homedir } from 'node:os';
import { resolve, sep } from 'node:path';
import type { Attachment, Method, RpcMethods } from '@agent-plane/shared';
import { UPLOAD_DIR } from './uploads';
import type { Store } from './db';
import { detectProfiles } from './detect';
import { createProject, githubLogin, projectsDir, revealInFinder } from './projects';
import { getSettings, updateSettings } from './settings';
import { profileActivity } from './activity';
import { composerFiles, searchFiles } from './filesearch';
import { vapidKeys, type NotificationService } from './push';
import { SCRATCH_WORKSPACE_ID } from '@agent-plane/shared';
import { adapters, type Hub } from './hub';

/** Attachments must point at files this server wrote; clients can't name arbitrary paths. */
function checkAttachments(atts?: Attachment[]): Attachment[] | undefined {
  if (!atts?.length) return undefined;
  for (const a of atts) {
    const p = resolve(a.path);
    if (!p.startsWith(UPLOAD_DIR + sep) || !existsSync(p)) throw new Error(`Attachment ${a.name} is no longer available. Attach it again.`);
  }
  return atts;
}

export interface ConnCtx {
  subscriptions: Set<string>;
  broadcastState(): void;
  broadcastSettings(s: import('@agent-plane/shared').Settings): void;
  /** This connection's push endpoint and whether its page is visible (for skip-if-visible). */
  presence: { endpoint: string | null; visible: boolean };
}

type Handlers = { [M in Method]: (p: RpcMethods[M]['params'], ctx: ConnCtx) => Promise<RpcMethods[M]['result']> | RpcMethods[M]['result'] };

export function makeHandlers(store: Store, hub: Hub, notify: NotificationService): Handlers {
  return {
    'state.get': () => ({ profiles: store.listProfiles(), workspaces: store.listWorkspaces(), threads: store.listThreads(), caps: hub.caps(), limits: store.getLimits(), settings: getSettings(store) }),
    'settings.get': () => getSettings(store),
    'push.key': () => ({ publicKey: vapidKeys(store).publicKey }),
    'push.subscribe': ({ subscription, label }) => {
      if (!/^https:\/\//.test(subscription?.endpoint ?? '') || !subscription.keys?.p256dh || !subscription.keys?.auth) throw new Error('That is not a valid push subscription.');
      store.addPushSub(subscription, label || 'Device');
      return {};
    },
    'push.unsubscribe': ({ endpoint }) => { store.removePushSub(endpoint); return {}; },
    'push.list': () => store.listPushSubs().map(({ keys: _k, ...d }) => d),
    'push.test': ({ endpoint }) => notify.deliver(
      { title: 'agent-plane', body: 'Notifications are working on this device.', tag: 'test', url: '/#settings' },
      { endpoint, skipVisible: false },
    ),
    'push.presence': ({ endpoint, visible }, ctx) => {
      const prev = ctx.presence;
      if (prev.endpoint && prev.visible) notify.setVisible(prev.endpoint, false);
      ctx.presence = { endpoint: endpoint ?? null, visible: !!visible };
      if (endpoint && visible) notify.setVisible(endpoint, true);
      return {};
    },
    'profile.activity': async ({ id, windowHours }) => {
      const p = store.getProfile(id);
      if (!p) throw new Error('profile not found');
      const ours = new Set(store.listThreads().filter((t) => t.profileId === id && t.providerSessionId).map((t) => t.providerSessionId!));
      return profileActivity(p, { windowHours, agentPlaneSessionIds: ours });
    },
    'settings.update': (p, ctx) => { const r = updateSettings(store, p); ctx.broadcastSettings(r); return r; },
    'profile.limits': ({ id }) => hub.refreshLimits(id),
    'search': ({ query, workspaceId }) => store.search(query, workspaceId),
    'search.files': ({ query, workspaceId }) =>
      searchFiles(store.listWorkspaces().filter((w) => w.id !== SCRATCH_WORKSPACE_ID && (!workspaceId || w.id === workspaceId)), query),
    'composer.files': async ({ workspaceId, query }) => {
      const ws = store.getWorkspace(workspaceId);
      return ws && ws.id !== SCRATCH_WORKSPACE_ID ? composerFiles(ws, query) : [];
    },
    'composer.commands': ({ profileId, workspaceId, threadId, refresh }) => {
      const wsId = workspaceId ?? (threadId ? store.getThread(threadId)?.workspaceId : undefined);
      return hub.commands(profileId, wsId ? store.getWorkspace(wsId)?.cwd ?? null : null, threadId, refresh);
    },

    'profile.upsert': (p, ctx) => { const r = store.upsertProfile(p); ctx.broadcastState(); return r; },
    'profile.delete': (p, ctx) => { store.deleteProfile(p.id); ctx.broadcastState(); return {}; },
    'profile.probe': async ({ id }) => {
      const p = store.getProfile(id);
      if (!p) throw new Error('profile not found');
      return adapters[p.provider].probe(p);
    },
    'profile.detect': () => detectProfiles(store.listProfiles()),

    'workspace.upsert': (p, ctx) => { const r = store.upsertWorkspace(p); ctx.broadcastState(); return r; },
    'workspace.delete': async ({ id }, ctx) => {
      for (const t of store.listThreads()) if (t.workspaceId === id) await hub.remove(t.id);
      store.deleteWorkspace(id);
      ctx.broadcastState();
      return {};
    },

    'thread.create': (p) => hub.create(p.workspaceId, p.profileId, p.text, p.permissionMode ?? getSettings(store).defaultMode ?? undefined, checkAttachments(p.attachments), p.model ?? null, p.effort ?? null),
    'thread.setModel': async (p) => { await hub.setModel(p.threadId, p.model, p.effort); return {}; },
    'profile.models': ({ id, refresh }) => hub.models(id, refresh),
    'thread.send': async (p) => { await hub.send(p.threadId, p.text, checkAttachments(p.attachments)); return {}; },
    'thread.interrupt': async (p) => { await hub.interrupt(p.threadId); return {}; },
    'thread.respond': (p) => { hub.respond(p.threadId, p.approvalId, p.decision); return {}; },
    'thread.switchProfile': async (p) => { await hub.switchProfile(p.threadId, p.profileId, p.model, p.effort, p.mode); return {}; },
    'thread.fork': (p) => hub.fork(p.threadId, p.atSeq, p.profileId),
    'thread.settle': (p) => { hub.settle(p.threadId, p.settled); return {}; },
    'thread.rename': (p) => { store.updateThread(p.threadId, { title: p.title }); return {}; },
    'thread.setMode': async (p) => { await hub.setMode(p.threadId, p.mode); return {}; },
    'thread.delete': async (p) => { await hub.remove(p.threadId); return {}; },
    'thread.subscribe': ({ threadId, afterSeq }, ctx) => {
      ctx.subscriptions.add(threadId);
      return { events: store.eventsAfter(threadId, afterSeq) };
    },
    'thread.unsubscribe': ({ threadId }, ctx) => { ctx.subscriptions.delete(threadId); return {}; },

    'fs.home': async () => ({ home: homedir(), projectsDir: projectsDir(store.getKv('projects_dir')), githubLogin: await githubLogin() }),
    'fs.reveal': async ({ path }) => { await revealInFinder(path); return {}; },
    'settings.setProjectsDir': ({ path }) => {
      const abs = resolve(path.replace(/^~(?=$|\/)/, homedir()));
      if (!existsSync(abs)) throw new Error(`${path} does not exist.`);
      store.setKv('projects_dir', abs);
      return { projectsDir: abs };
    },
    'workspace.createFrom': async (p, ctx) => {
      const parent = p.parent || projectsDir(store.getKv('projects_dir'));
      const { name, dir } = await createProject(p.source, { name: p.name, url: p.url, repo: p.repo, parent, githubPrivate: p.githubPrivate });
      const w = store.upsertWorkspace({ name, cwd: dir, defaultProfileId: p.defaultProfileId ?? store.listProfiles()[0]?.id ?? null });
      ctx.broadcastState();
      return w;
    },
    'fs.list': ({ path }) => {
      const raw = (path ?? '').trim();
      const abs = resolve(raw ? raw.replace(/^~(?=$|\/)/, homedir()) : homedir());
      let dirs: string[];
      try {
        dirs = readdirSync(abs, { withFileTypes: true })
          .filter((d) => (d.isDirectory() || d.isSymbolicLink()) && !d.name.startsWith('.'))
          .map((d) => d.name)
          .sort((a, b) => a.localeCompare(b, undefined, { sensitivity: 'base', numeric: true }));
      } catch {
        throw new Error(`${raw || '~'} is not a folder you can open.`);
      }
      return { path: abs, dirs };
    },
  };
}
