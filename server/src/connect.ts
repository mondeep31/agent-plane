// Local-only "Connect your phone" page: pairing QR code for the Cloudflare tunnel hostname,
// falling back to Tailscale (`tailscale serve`) when no tunnel is configured.
import { existsSync } from 'node:fs';
import QRCode from 'qrcode';
import { tunnelStatus } from './tunnel';

const TS_CANDIDATES = ['tailscale', '/Applications/Tailscale.app/Contents/MacOS/Tailscale', '/opt/homebrew/bin/tailscale', '/usr/local/bin/tailscale'];

function tailscaleBin(): string | null {
  for (const c of TS_CANDIDATES) {
    if (c.includes('/') ? existsSync(c) : Bun.which(c)) return c;
  }
  return null;
}

async function run(cmd: string[]): Promise<string | null> {
  try {
    const p = Bun.spawn(cmd, { stdout: 'pipe', stderr: 'ignore' });
    const t = setTimeout(() => p.kill(), 5000);
    const out = await new Response(p.stdout).text();
    clearTimeout(t);
    return (await p.exited) === 0 ? out : null;
  } catch { return null; }
}

export async function tailscaleInfo(port: number) {
  const bin = tailscaleBin();
  if (!bin) return { installed: false as const };
  const status = await run([bin, 'status', '--json']);
  if (!status) return { installed: true as const, running: false as const, bin };
  const s = JSON.parse(status);
  const dns: string | undefined = s.Self?.DNSName?.replace(/\.$/, '');
  const serve = await run([bin, 'serve', 'status', '--json']);
  let serving = false;
  if (serve) {
    try {
      const j = JSON.parse(serve);
      serving = JSON.stringify(j.Web ?? {}).includes(`127.0.0.1:${port}`) || JSON.stringify(j.Web ?? {}).includes(`localhost:${port}`);
    } catch {}
  }
  return { installed: true as const, running: s.BackendState === 'Running', bin, dns, serving };
}

/**
 * True only for requests typed on this Mac. `tailscale serve` also connects from 127.0.0.1,
 * so proxied traffic is rejected by its forwarding/identity headers and its non-local Host.
 */
export function isLocal(ip: string | undefined, req: Request) {
  const loopback = ip === '127.0.0.1' || ip === '::1' || ip === '::ffff:127.0.0.1';
  const h = req.headers;
  const proxied = h.has('x-forwarded-for') || h.has('x-forwarded-host') || h.has('forwarded') || h.has('tailscale-user-login');
  const host = (h.get('host') ?? '').replace(/:\d+$/, '');
  return loopback && !proxied && (host === '127.0.0.1' || host === 'localhost' || host === '[::1]');
}

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]!));

export async function connectPage(port: number, token: string): Promise<Response> {
  // Prefer the Cloudflare tunnel's public hostname; fall back to Tailscale.
  const tun = tunnelStatus();
  const ts = tun.configured && tun.hostname ? null : await tailscaleInfo(port);
  const base = tun.configured && tun.hostname ? `https://${tun.hostname}`
    : ts && ts.installed && ts.running && ts.dns && ts.serving ? `https://${ts.dns}` : null;
  const pairUrl = base ? `${base}/pair?t=${token}` : null;
  const qr = pairUrl ? await QRCode.toString(pairUrl, { type: 'svg', margin: 1, color: { dark: '#111315', light: '#ffffff' } }) : '';
  const bin = ts?.installed ? ts.bin : 'tailscale';
  const cmd = `${bin.includes(' ') ? `"${bin}"` : bin} serve --bg ${port}`;

  let body: string;
  if (tun.configured && tun.hostname)
    body = `<p>Scan with your phone's camera. It opens agent-plane at <code>${esc(tun.hostname)}</code> and keeps that phone signed in.${tun.running ? '' : ' <b>(Tunnel is starting…)</b>'}</p>
      <div class="qr">${qr}</div>
      <p class="muted">Or open on your phone:</p><pre>${esc(pairUrl!)}</pre>
      <p class="muted">In the Android app, paste this link on first launch. In a browser, use "Add to Home Screen".</p>`;
  else if (!ts || !ts.installed) body = `<p>Install <b>Tailscale</b> on this Mac and on your phone, and sign in to the same account on both. Then reload this page.</p>`;
  else if (!ts.running) body = `<p>Tailscale is installed but not connected. Open Tailscale and sign in, then reload this page.</p>`;
  else if (!ts.serving)
    body = `<p>Tailscale is connected as <code>${esc(ts.dns ?? '?')}</code>. Turn on private HTTPS for agent-plane by running this once in Terminal:</p>
      <pre id="cmd">${esc(cmd)}</pre><button onclick="navigator.clipboard.writeText(document.getElementById('cmd').textContent).catch(()=>{})">Copy command</button>
      <p class="muted">This makes agent-plane reachable only by devices signed in to your tailnet. Nothing is exposed to the internet. Reload after running it.</p>`;
  else
    body = `<p>Scan with your phone's camera. It opens agent-plane and keeps that phone signed in.</p>
      <div class="qr">${qr}</div>
      <p class="muted">Or open on your phone:</p><pre>${esc(pairUrl!)}</pre>
      <p class="muted">Then use "Add to Home Screen" to install it as an app.</p>`;

  const html = `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Connect your phone</title><style>
:root{--bg:#f6f7f8;--fg:#16191c;--muted:#69727c;--line:#dde1e5;--panel:#fff;color-scheme:light}
@media (prefers-color-scheme:dark){:root{--bg:#111315;--fg:#e8eaec;--muted:#8b949e;--line:#2a2f34;--panel:#181b1e;color-scheme:dark}}
body{margin:0;background:var(--bg);color:var(--fg);font:15px/1.5 -apple-system,system-ui,sans-serif;display:flex;justify-content:center;padding:32px 16px}
main{max-width:420px;width:100%}h1{font-size:20px;margin:0 0 12px}.muted{color:var(--muted);font-size:13px}
pre{background:var(--panel);border:1px solid var(--line);border-radius:8px;padding:10px;white-space:pre-wrap;word-break:break-all;font:12px ui-monospace,Menlo,monospace}
code{font-family:ui-monospace,Menlo,monospace}.qr{background:#fff;border-radius:12px;padding:12px;width:240px}.qr svg{display:block;width:100%}
button{font:inherit;padding:6px 12px;border-radius:8px;border:1px solid var(--line);background:var(--panel);color:var(--fg);cursor:pointer}
</style></head><body><main><h1>Connect your phone</h1>${body}
<p class="muted" style="margin-top:24px">Use on this Mac: <a href="/pair?t=${token}" style="color:inherit">open agent-plane here</a></p></main></body></html>`;
  return new Response(html, { headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' } });
}
