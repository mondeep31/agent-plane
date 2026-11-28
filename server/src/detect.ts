// Auto-detect local agent installs/config dirs and propose profiles.
import { existsSync, readdirSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import type { Profile } from '@agent-plane/shared';
import { searchPath } from './providers/types';

const COLORS = ['#d97757', '#6a9bcc', '#788c5d', '#c46686', '#b8a14a', '#8a6fc4', '#4aa3a3'];

function which(bin: string): string | null {
  return Bun.which(bin, { PATH: searchPath() });
}

export function detectProfiles(existing: Profile[]): Omit<Profile, 'id'>[] {
  const home = homedir();
  const out: Omit<Profile, 'id'>[] = [];
  const taken = new Set(existing.map((p) => `${p.provider}:${JSON.stringify(p.env)}:${p.command ?? ''}`));
  let c = existing.length;
  const add = (p: Omit<Profile, 'id' | 'color'>) => {
    if (taken.has(`${p.provider}:${JSON.stringify(p.env)}:${p.command ?? ''}`)) return;
    out.push({ ...p, color: COLORS[c++ % COLORS.length] });
  };

  if (which('claude')) {
    for (const name of readdirSync(home).sort()) {
      if (!/^\.claude(-[\w-]+)?$/.test(name)) continue;
      const dir = join(home, name);
      if (!statSync(dir).isDirectory()) continue;
      // Default dir: leave CLAUDE_CONFIG_DIR unset so the CLI uses its normal keychain entry.
      const env: Record<string, string> = name === '.claude' ? {} : { CLAUDE_CONFIG_DIR: `~/${name}` };
      // An API-key/endpoint setup kept beside the config (like a `claude3` shell helper) is used as-is.
      if (existsSync(join(dir, 'env'))) env.ENV_FILE = `~/${name}/env`;
      add({ name: name === '.claude' ? 'Claude' : `Claude ${name.replace('.claude-', '')}`, provider: 'claude', env, command: null });
    }
  }
  if (which('codex')) {
    for (const name of readdirSync(home).sort()) {
      if (!/^\.codex(-[\w-]+)?$/.test(name)) continue;
      if (!existsSync(join(home, name, 'auth.json'))) continue;
      add({ name: name === '.codex' ? 'Codex' : `Codex ${name.replace('.codex-', '')}`, provider: 'codex', env: name === '.codex' ? {} : { CODEX_HOME: `~/${name}` }, command: null });
    }
  }
  if (which('cursor-agent')) add({ name: 'Cursor', provider: 'cursor', env: {}, command: null });
  if (which('gemini')) add({ name: 'Gemini (ACP)', provider: 'acp', env: {}, command: 'gemini --experimental-acp' });
  return out;
}
