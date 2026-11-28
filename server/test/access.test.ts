import { afterAll, describe, expect, test } from 'bun:test';
import { createSign, generateKeyPairSync } from 'node:crypto';
import { verifyAccess, viaTunnel } from '../src/access';

const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
const jwk = { ...publicKey.export({ format: 'jwk' }), kid: 'k1', alg: 'RS256', use: 'sig' };
const team = 'example.cloudflareaccess.com';
const aud = 'aud-123';
const realFetch = globalThis.fetch;
globalThis.fetch = (async (url: any) => (String(url) === `https://${team}/cdn-cgi/access/certs` ? Response.json({ keys: [jwk] }) : realFetch(url))) as any;
afterAll(() => { globalThis.fetch = realFetch; });

const enc = (o: any) => Buffer.from(JSON.stringify(o)).toString('base64url');
function jwt(payload: any, kid = 'k1') {
  const h = enc({ alg: 'RS256', kid, typ: 'JWT' });
  const p = enc(payload);
  const sig = createSign('RSA-SHA256').update(`${h}.${p}`).sign(privateKey).toString('base64url');
  return `${h}.${p}.${sig}`;
}
const now = () => Math.floor(Date.now() / 1000);
const req = (token?: string) => new Request('https://control.example.xyz/', { headers: token ? { 'cf-access-jwt-assertion': token, 'cf-ray': 'x' } : { 'cf-ray': 'x' } });

describe('cloudflare access', () => {
  const cfg = { team, aud };
  test('accepts a valid token', async () => {
    expect(await verifyAccess(req(jwt({ iss: `https://${team}`, aud: [aud], exp: now() + 300 })), cfg)).toBe(true);
  });
  test('rejects missing, expired, wrong audience, wrong issuer and tampered tokens', async () => {
    expect(await verifyAccess(req(), cfg)).toBe(false);
    expect(await verifyAccess(req(jwt({ iss: `https://${team}`, aud: [aud], exp: now() - 600 })), cfg)).toBe(false);
    expect(await verifyAccess(req(jwt({ iss: `https://${team}`, aud: ['other'], exp: now() + 300 })), cfg)).toBe(false);
    expect(await verifyAccess(req(jwt({ iss: 'https://evil.example', aud: [aud], exp: now() + 300 })), cfg)).toBe(false);
    const good = jwt({ iss: `https://${team}`, aud: [aud], exp: now() + 300 });
    const [h, , s] = good.split('.');
    expect(await verifyAccess(req(`${h}.${enc({ iss: `https://${team}`, aud: [aud], exp: now() + 99999 })}.${s}`), cfg)).toBe(false);
  });
  test('detects tunnelled requests', () => {
    expect(viaTunnel(new Request('http://127.0.0.1/', { headers: { 'cf-ray': 'abc' } }))).toBe(true);
    expect(viaTunnel(new Request('http://127.0.0.1/'))).toBe(false);
  });
});
