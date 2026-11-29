// Cloudflare Access verification for requests that arrive through the tunnel.
// Cloudflare signs every request that passed Access with a `Cf-Access-Jwt-Assertion` JWT (RS256).
// We verify it against the team's public keys and the application's audience tag, so the public
// hostname can't be used without an Access login even if someone learns the URL.
// Settings in kv: access_team_domain (e.g. yourteam.cloudflareaccess.com), set with --access-team and --access-aud, access_aud.
import { createPublicKey, verify as cryptoVerify, type KeyObject } from 'node:crypto';
import type { Store } from './db';

let jwks: { at: number; team: string; keys: Map<string, KeyObject> } | null = null;

async function keysFor(team: string) {
  if (jwks && jwks.team === team && Date.now() - jwks.at < 60 * 60_000) return jwks.keys;
  const res = await fetch(`https://${team}/cdn-cgi/access/certs`, { signal: AbortSignal.timeout(8000) });
  if (!res.ok) throw new Error(`Could not fetch Access keys (${res.status})`);
  const body: any = await res.json();
  const keys = new Map<string, KeyObject>();
  for (const k of body.keys ?? []) if (k.kid) keys.set(k.kid, createPublicKey({ key: k, format: 'jwk' }));
  jwks = { at: Date.now(), team, keys };
  return keys;
}

const b64 = (s: string) => Buffer.from(s, 'base64url');

export function accessConfig(store: Store) {
  const team = store.getKv('access_team_domain');
  const aud = store.getKv('access_aud');
  return team && aud ? { team, aud } : null;
}

/** True when the request carries a valid Access JWT for our application. */
export async function verifyAccess(req: Request, cfg: { team: string; aud: string }): Promise<boolean> {
  const token = req.headers.get('cf-access-jwt-assertion');
  if (!token) return false;
  const [h, p, sig] = token.split('.');
  if (!h || !p || !sig) return false;
  let header: any, payload: any;
  try { header = JSON.parse(b64(h).toString()); payload = JSON.parse(b64(p).toString()); } catch { return false; }
  if (header.alg !== 'RS256') return false;
  const now = Math.floor(Date.now() / 1000);
  if (typeof payload.exp !== 'number' || payload.exp < now - 30) return false;
  if (typeof payload.nbf === 'number' && payload.nbf > now + 30) return false;
  if (payload.iss !== `https://${cfg.team}`) return false;
  const aud = Array.isArray(payload.aud) ? payload.aud : [payload.aud];
  if (!aud.includes(cfg.aud)) return false;
  let keys = await keysFor(cfg.team);
  if (!keys.has(header.kid)) { jwks = null; keys = await keysFor(cfg.team); } // keys rotate
  const key = keys.get(header.kid);
  if (!key) return false;
  return cryptoVerify('RSA-SHA256', Buffer.from(`${h}.${p}`), key, b64(sig));
}

/** Requests that came through the Cloudflare tunnel rather than straight from this Mac. */
export function viaTunnel(req: Request) {
  return req.headers.has('cf-connecting-ip') || req.headers.has('cf-ray');
}
