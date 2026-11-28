// Browser side of push notifications: support checks, subscribe/unsubscribe, and telling the
// server whether this device is currently looking at agent-plane (so it can skip buzzing it).
import { client, rpc } from './ws';

export type Support =
  | { ok: true }
  | { ok: false; reason: string };

const isIOS = () => /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
const isStandalone = () => window.matchMedia?.('(display-mode: standalone)').matches || (navigator as any).standalone === true;

export function support(): Support {
  if (!window.isSecureContext) return { ok: false, reason: 'Open agent-plane over HTTPS (your Tailscale address) to get notifications here.' };
  if (isIOS() && !isStandalone()) return { ok: false, reason: 'On iPhone, add agent-plane to your Home Screen first (Share → Add to Home Screen), then open it from there.' };
  if (!('serviceWorker' in navigator) || !('PushManager' in window) || !('Notification' in window)) return { ok: false, reason: 'This browser does not support push notifications.' };
  return { ok: true };
}

export function deviceLabel() {
  const ua = navigator.userAgent;
  const os = /iPhone/.test(ua) ? 'iPhone' : /iPad/.test(ua) ? 'iPad' : /Android/.test(ua) ? 'Android' : /Mac OS X/.test(ua) ? 'Mac' : /Windows/.test(ua) ? 'Windows' : /Linux/.test(ua) ? 'Linux' : 'Device';
  const browser = /Edg\//.test(ua) ? 'Edge' : /Firefox\//.test(ua) ? 'Firefox' : /Chrome\//.test(ua) ? 'Chrome' : /Safari\//.test(ua) ? 'Safari' : 'Browser';
  return `${os} · ${isStandalone() ? 'App' : browser}`;
}

async function registration() {
  const existing = await navigator.serviceWorker.getRegistration();
  return existing ?? navigator.serviceWorker.register('/sw.js');
}

function keyBytes(b64url: string) {
  const pad = '='.repeat((4 - (b64url.length % 4)) % 4);
  const raw = atob((b64url + pad).replace(/-/g, '+').replace(/_/g, '/'));
  return Uint8Array.from(raw, (c) => c.charCodeAt(0));
}

export async function currentEndpoint(): Promise<string | null> {
  if (!support().ok) return null;
  const reg = await navigator.serviceWorker.getRegistration();
  const sub = await reg?.pushManager.getSubscription();
  return sub?.endpoint ?? null;
}

export async function enable(): Promise<void> {
  const s = support();
  if (!s.ok) throw new Error(s.reason);
  const perm = await Notification.requestPermission();
  if (perm !== 'granted') throw new Error(perm === 'denied' ? 'Notifications are blocked for this site. Allow them in your browser or phone settings, then try again.' : 'Notification permission was not granted.');
  const reg = await registration();
  await navigator.serviceWorker.ready;
  const { publicKey } = await rpc('push.key', {});
  let sub = await reg.pushManager.getSubscription();
  if (!sub) sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: keyBytes(publicKey) });
  const json = sub.toJSON() as any;
  await rpc('push.subscribe', { subscription: { endpoint: json.endpoint, keys: json.keys }, label: deviceLabel() });
  await reportPresence();
}

export async function disable(): Promise<void> {
  const reg = await navigator.serviceWorker.getRegistration();
  const sub = await reg?.pushManager.getSubscription();
  if (sub) {
    await rpc('push.unsubscribe', { endpoint: sub.endpoint }).catch(() => {});
    await sub.unsubscribe().catch(() => {});
  }
  await rpc('push.presence', { endpoint: null, visible: false }).catch(() => {});
}

/** Tell the server whether this device is looking at the app right now. */
export async function reportPresence() {
  const endpoint = await currentEndpoint().catch(() => null);
  const visible = document.visibilityState === 'visible' && document.hasFocus();
  await rpc('push.presence', { endpoint, visible }).catch(() => {});
}

let wired = false;
export function wirePresence() {
  if (wired) return;
  wired = true;
  const report = () => { void reportPresence(); };
  document.addEventListener('visibilitychange', report);
  addEventListener('focus', report);
  addEventListener('blur', report);
  const prevOpen = client.onOpen;
  client.onOpen = () => { prevOpen(); report(); };
  // The service worker asks open windows to navigate when a notification is tapped.
  navigator.serviceWorker?.addEventListener('message', (e) => {
    if (e.data?.type === 'open' && typeof e.data.url === 'string') location.href = e.data.url;
  });
  report();
}
