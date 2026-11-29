// Cloudflare Tunnel: when ~/.agent-plane/cloudflared/config.yml exists, run `cloudflared tunnel run`
// alongside the server so the public hostname (e.g. control.example.com) stays up with the app.
// The tunnel is restarted if it exits. Its hostname is read from the config's ingress rules.
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { DATA_DIR } from './db';
import { searchPath } from './providers/types';

export const TUNNEL_DIR = join(DATA_DIR, 'cloudflared');
const CONFIG = join(TUNNEL_DIR, 'config.yml');

export interface TunnelStatus { configured: boolean; running: boolean; hostname: string | null; lastError: string | null }

let proc: ReturnType<typeof Bun.spawn> | null = null;
let stopping = false;
let status: TunnelStatus = { configured: false, running: false, hostname: null, lastError: null };

function hostnameFromConfig(): string | null {
  try {
    const m = readFileSync(CONFIG, 'utf8').match(/^\s*-\s*hostname:\s*([^\s#]+)/m);
    return m?.[1] ?? null;
  } catch { return null; }
}

export function tunnelStatus(): TunnelStatus {
  return { ...status, configured: existsSync(CONFIG), hostname: hostnameFromConfig() };
}

export function startTunnel() {
  if (!existsSync(CONFIG)) return;
  const bin = Bun.which('cloudflared', { PATH: searchPath() });
  if (!bin) { status.lastError = 'cloudflared is not installed (brew install cloudflared).'; return; }
  const launch = () => {
    if (stopping) return;
    const p = Bun.spawn([bin, 'tunnel', '--config', CONFIG, '--no-autoupdate', 'run'], { stdin: 'ignore', stdout: 'ignore', stderr: 'pipe' });
    proc = p;
    status = { ...status, running: false, lastError: null };
    (async () => {
      const dec = new TextDecoder();
      let tail = '';
      for await (const chunk of p.stderr) {
        const text = dec.decode(chunk);
        tail = (tail + text).slice(-2000);
        if (/Registered tunnel connection/.test(text)) status.running = true;
        const err = text.match(/ERR (.{0,200})/);
        if (err) status.lastError = err[1].trim();
      }
      await p.exited;
      status.running = false;
      if (!stopping) setTimeout(launch, 5000);
    })();
  };
  launch();
}

export function stopTunnel() {
  stopping = true;
  proc?.kill();
}
