// User settings, stored in the kv table.
import { existsSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { resolve } from 'node:path';
import type { PermissionMode, Settings } from '@agent-plane/shared';
import type { Store } from './db';
import { projectsDir } from './projects';

const MODES: PermissionMode[] = ['supervised', 'accept_edits', 'full_access', 'read_only'];

export function getSettings(store: Store): Settings {
  const mode = store.getKv('default_mode') as PermissionMode | null;
  const mins = Number(store.getKv('usage_refresh_mins') ?? 15);
  return {
    projectsDir: projectsDir(store.getKv('projects_dir')),
    defaultProfileId: store.getKv('default_profile') || null,
    defaultMode: mode && MODES.includes(mode) ? mode : null,
    usageRefreshMins: Number.isFinite(mins) && mins >= 0 ? mins : 15,
  };
}

export function updateSettings(store: Store, patch: Partial<Settings>): Settings {
  if (patch.projectsDir !== undefined) {
    const abs = resolve(patch.projectsDir.trim().replace(/^~(?=$|\/)/, homedir()));
    if (!existsSync(abs) || !statSync(abs).isDirectory()) throw new Error(`${patch.projectsDir} is not a folder on this Mac.`);
    store.setKv('projects_dir', abs);
  }
  if (patch.defaultProfileId !== undefined) {
    if (patch.defaultProfileId && !store.getProfile(patch.defaultProfileId)) throw new Error('That profile no longer exists.');
    store.setKv('default_profile', patch.defaultProfileId ?? '');
  }
  if (patch.defaultMode !== undefined) {
    if (patch.defaultMode && !MODES.includes(patch.defaultMode)) throw new Error('Unknown permission mode.');
    store.setKv('default_mode', patch.defaultMode ?? '');
  }
  if (patch.usageRefreshMins !== undefined) {
    const n = Math.round(patch.usageRefreshMins);
    if (!(n >= 0 && n <= 24 * 60)) throw new Error('Refresh interval must be between 0 and 1440 minutes.');
    store.setKv('usage_refresh_mins', String(n));
  }
  return getSettings(store);
}
