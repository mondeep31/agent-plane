// Single-owner auth: one random token. Paired once via /pair?t=<token> (QR), then an httpOnly cookie.
import { timingSafeEqual } from 'node:crypto';
import type { Store } from './db';

const COOKIE = 'ap_session';

export function getToken(store: Store): string {
  let t = store.getKv('auth_token');
  if (!t) {
    t = Buffer.from(crypto.getRandomValues(new Uint8Array(32))).toString('base64url');
    store.setKv('auth_token', t);
  }
  return t;
}

export function rotateToken(store: Store): string {
  store.setKv('auth_token', '');
  store.db.query("DELETE FROM kv WHERE k = 'auth_token'").run();
  return getToken(store);
}

function safeEq(a: string, b: string) {
  const ab = Buffer.from(a), bb = Buffer.from(b);
  return ab.length === bb.length && timingSafeEqual(ab, bb);
}

function cookieValue(req: Request): string | null {
  const c = req.headers.get('cookie');
  if (!c) return null;
  for (const part of c.split(';')) {
    const [k, ...v] = part.trim().split('=');
    if (k === COOKIE) return decodeURIComponent(v.join('='));
  }
  return null;
}

export function isAuthed(req: Request, token: string): boolean {
  const bearer = req.headers.get('authorization')?.replace(/^Bearer\s+/i, '');
  const c = cookieValue(req);
  return (!!c && safeEq(c, token)) || (!!bearer && safeEq(bearer, token));
}

export function pairResponse(url: URL, token: string): Response {
  const t = url.searchParams.get('t') ?? '';
  if (!safeEq(t, token)) return new Response('Invalid or expired pairing link', { status: 403 });
  const secure = url.protocol === 'https:' ? '; Secure' : '';
  return new Response(null, {
    status: 302,
    headers: {
      location: '/',
      'set-cookie': `${COOKIE}=${encodeURIComponent(token)}; HttpOnly; SameSite=Strict; Path=/; Max-Age=31536000${secure}`,
    },
  });
}
