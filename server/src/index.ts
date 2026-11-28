import { existsSync } from 'node:fs';
import { join, normalize, resolve } from 'node:path';
import type { ServerWebSocket } from 'bun';
import type { ClientMsg, ServerMsg, Settings } from '@agent-plane/shared';
import { getToken, isAuthed, pairResponse, rotateToken } from './auth';
import { connectPage, isLocal } from './connect';
import { openDb } from './db';
import { Hub } from './hub';
import { getSettings } from './settings';
import { startTunnel, stopTunnel, tunnelStatus } from './tunnel';
import { accessConfig, verifyAccess, viaTunnel } from './access';
import { checkActionToken, NotificationService, webPushSender } from './push';
import { makeHandlers, type ConnCtx } from './rpc';
import { handleUpload, MAX_UPLOAD, pruneUploads, serveUpload } from './uploads';

const PORT = Number(process.env.AGENT_PLANE_PORT ?? 4477);
const HOST = process.env.AGENT_PLANE_HOST ?? '127.0.0.1';
const WEB_DIR = resolve(process.env.AGENT_PLANE_WEB ?? join(import.meta.dir, '../../web/dist'));

const store = openDb();
if (process.argv.includes('--rotate-token')) rotateToken(store);
const token = getToken(store);
const hub = new Hub(store);

/**
 * Plan limits are per account, so they include usage from Claude Code / Codex run in a terminal
 * outside agent-plane. Refresh them in the background so the bars stay right even when you're not
 * using agent-plane.
 */
function scheduleUsageRefresh() {
  let timer: ReturnType<typeof setTimeout> | null = null;
  const tick = async () => {
    const mins = getSettings(store).usageRefreshMins;
    if (mins > 0) {
      for (const p of store.listProfiles()) {
        if (p.provider !== 'claude' && p.provider !== 'codex') continue;
        try { await hub.refreshLimits(p.id); } catch {}
      }
    }
    timer = setTimeout(tick, Math.max(1, mins || 15) * 60_000);
  };
  timer = setTimeout(tick, 5_000);
  return () => timer && clearTimeout(timer);
}
scheduleUsageRefresh();
startTunnel();
pruneUploads();
setInterval(pruneUploads, 24 * 3600 * 1000);
const notifications = new NotificationService(store, token, webPushSender(store));
hub.listeners.add(notifications);
const handlers = makeHandlers(store, hub, notifications);

type WsData = { ctx: ConnCtx };
const sockets = new Set<ServerWebSocket<WsData>>();
const send = (ws: ServerWebSocket<WsData>, m: ServerMsg) => ws.send(JSON.stringify(m));
const broadcast = (m: ServerMsg, filter?: (ws: ServerWebSocket<WsData>) => boolean) => {
  const s = JSON.stringify(m);
  for (const ws of sockets) if (!filter || filter(ws)) ws.send(s);
};
const broadcastState = () => broadcast({ push: 'state', data: { profiles: store.listProfiles(), workspaces: store.listWorkspaces() } });
const broadcastSettings = (s: Settings) => broadcast({ push: 'settings', data: s });

hub.listeners.add({
  onEvent: (e) => broadcast({ push: 'event', data: e }, (ws) => ws.data.ctx.subscriptions.has(e.threadId)),
  onThread: (t) => broadcast({ push: 'thread', data: t }),
  onThreadDeleted: (id) => broadcast({ push: 'thread_deleted', data: { id } }),
  onLimits: (profileId, usage) => broadcast({ push: 'limits', data: { profileId, usage } }),
});

function serveStatic(pathname: string): Response {
  if (!existsSync(WEB_DIR)) return new Response('Web UI not built. Run `bun run build` (or use `bun run dev`).', { status: 503 });
  const rel = normalize(pathname).replace(/^(\.\.[/\\])+/, '');
  let file = Bun.file(join(WEB_DIR, rel));
  if (rel === '/' || !existsSync(join(WEB_DIR, rel))) file = Bun.file(join(WEB_DIR, 'index.html')); // SPA fallback
  const headers: Record<string, string> = {};
  if (rel.startsWith('/assets/')) headers['cache-control'] = 'public, max-age=31536000, immutable';
  return new Response(file, { headers });
}

/** Allow / Deny tapped on a notification. Authorised by cookie or by the per-approval token. */
async function respondFromNotification(req: Request): Promise<Response> {
  let b: any;
  try { b = await req.json(); } catch { return new Response('bad request', { status: 400 }); }
  const { threadId, approvalId, decision, actionToken } = b ?? {};
  if (typeof threadId !== 'string' || typeof approvalId !== 'string' || (decision !== 'allow' && decision !== 'deny' && decision !== 'allow_session'))
    return new Response('bad request', { status: 400 });
  const ok = isAuthed(req, token) || (typeof actionToken === 'string' && checkActionToken(token, threadId, approvalId, actionToken));
  if (!ok) return new Response('unauthorized', { status: 401 });
  try {
    hub.respond(threadId, approvalId, decision);
    return Response.json({ ok: true });
  } catch (e: any) {
    return Response.json({ ok: false, error: e?.message ?? 'not pending' }, { status: 409 });
  }
}

const server = Bun.serve<WsData>({
  hostname: HOST,
  port: PORT,
  idleTimeout: 120,
  maxRequestBodySize: MAX_UPLOAD * 1.1,
  async fetch(req, srv) {
    const url = new URL(req.url);
    // Through the Cloudflare tunnel, every request must also carry a valid Access login once
    // Access is configured (defence in depth on top of the pairing token).
    if (viaTunnel(req)) {
      const cfg = accessConfig(store);
      if (cfg && !(await verifyAccess(req, cfg).catch(() => false))) return new Response('Cloudflare Access login required', { status: 403 });
    }
    if (url.pathname === '/pair') return pairResponse(url, token);
    if (url.pathname === '/healthz') return new Response('ok');
    // Static shell is public (contains no data); everything else needs auth.
    if (url.pathname === '/ws') {
      if (!isAuthed(req, token)) return new Response('unauthorized', { status: 401 });
      const ok = srv.upgrade(req, { data: { ctx: { subscriptions: new Set(), broadcastState, broadcastSettings, presence: { endpoint: null, visible: false } } } });
      return ok ? undefined : new Response('upgrade failed', { status: 400 });
    }
    if (url.pathname === '/api/me') return Response.json({ authed: isAuthed(req, token) });
    if (url.pathname === '/api/push/respond' && req.method === 'POST') return respondFromNotification(req);
    if (url.pathname === '/api/upload') {
      if (!isAuthed(req, token)) return new Response('unauthorized', { status: 401 });
      return handleUpload(req);
    }
    if (url.pathname.startsWith('/uploads/')) {
      if (!isAuthed(req, token)) return new Response('unauthorized', { status: 401 });
      return serveUpload(url.pathname);
    }
    if (url.pathname === '/connect-local') {
      // Menu-bar "Open": signs in the local webview without showing the token.
      if (!isLocal(srv.requestIP(req)?.address, req)) return new Response('forbidden', { status: 403 });
      return pairResponse(new URL(`/pair?t=${token}`, url), token);
    }
    if (url.pathname === '/connect') {
      // Shows the pairing secret, so only from the Mac itself (menu-bar app / local browser).
      if (!isLocal(srv.requestIP(req)?.address, req)) return new Response('Open this page on the Mac running agent-plane.', { status: 403 });
      return connectPage(PORT, token);
    }
    return serveStatic(url.pathname);
  },
  websocket: {
    idleTimeout: 120,
    sendPings: true,
    open(ws) { sockets.add(ws); },
    close(ws) {
      sockets.delete(ws);
      const p = ws.data.ctx.presence;
      if (p.endpoint && p.visible) notifications.setVisible(p.endpoint, false);
    },
    async message(ws, raw) {
      let msg: ClientMsg;
      try { msg = JSON.parse(String(raw)); } catch { return; }
      const h = (handlers as any)[msg.method];
      if (!h) { send(ws, { id: msg.id, error: `unknown method ${msg.method}` }); return; }
      try {
        send(ws, { id: msg.id, result: await h(msg.params ?? {}, ws.data.ctx) });
      } catch (e: any) {
        send(ws, { id: msg.id, error: e?.message ?? String(e) });
      }
    },
  },
});

console.log(`agent-plane listening on http://${server.hostname}:${server.port}`);
console.log(`Pair this browser: http://${server.hostname}:${server.port}/pair?t=${token}`);
console.log(`Connect your phone: http://${server.hostname}:${server.port}/connect`);
setTimeout(() => { const t = tunnelStatus(); if (t.configured) console.log(`Cloudflare tunnel: https://${t.hostname} (${t.running ? 'connected' : t.lastError ?? 'starting'})`); }, 8000);

const shutdown = async () => {
  stopTunnel();
  server.stop();
  process.exit(0);
};
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
