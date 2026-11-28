import { useEffect, useState } from 'react';
import { Check, FolderOpen } from 'lucide-react';
import type { PermissionMode, Settings as SettingsT } from '@agent-plane/shared';
import { ProviderLogo } from '../logos';
import { act, useStore } from '../store';
import { Button, Header, inputCls, MODE_LABEL } from '../ui';
import { rpc } from '../ws';

const MODES: PermissionMode[] = ['supervised', 'accept_edits', 'full_access', 'read_only'];
const REFRESH = [
  { v: 0, label: 'Off' }, { v: 5, label: 'Every 5 min' }, { v: 15, label: 'Every 15 min' }, { v: 60, label: 'Every hour' },
];

/** One labelled settings row: label + help on the left, control on the right. */
function Row({ label, help, children }: { label: string; help: string; children: React.ReactNode }) {
  return (
    <div className="flex flex-col gap-3 px-4 py-4 sm:flex-row sm:items-center sm:gap-6">
      <div className="min-w-0 flex-1">
        <div className="text-[13px] font-medium">{label}</div>
        <div className="mt-0.5 text-xs leading-relaxed text-muted-foreground">{help}</div>
      </div>
      <div className="shrink-0 sm:w-72">{children}</div>
    </div>
  );
}

export function Settings() {
  const { settings, profiles, go } = useStore();
  const [dir, setDir] = useState(settings?.projectsDir ?? '');
  const [saved, setSaved] = useState<string | null>(null);
  useEffect(() => { if (settings) setDir(settings.projectsDir); }, [settings?.projectsDir]); // eslint-disable-line react-hooks/exhaustive-deps

  const save = async (patch: Partial<SettingsT>, label: string) => {
    const r = await act(rpc('settings.update', patch));
    if (r) { useStore.setState({ settings: r }); setSaved(label); setTimeout(() => setSaved((s) => (s === label ? null : s)), 1500); }
  };

  if (!settings) return <div className="shimmer p-6 text-[13px]">Loading settings…</div>;
  const dirty = dir.trim() && dir.trim() !== settings.projectsDir;
  const Saved = ({ k }: { k: string }) => (saved === k ? <span className="flex items-center gap-1 text-2xs text-success"><Check className="size-3" />Saved</span> : null);

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <Header title="Settings" back={() => go({ name: 'home' })} />
      <div className="min-h-0 flex-1 overflow-y-auto">
        <div className="gutter mx-auto flex w-full max-w-3xl flex-col gap-6 py-6">
          <section className="flex flex-col gap-2">
            <h2 className="px-1 text-xs text-faint">New threads</h2>
            <div className="divide-y divide-border overflow-hidden rounded-xl border border-border bg-card">
              <Row label="Default account" help="Which profile new threads start on. A project's own default wins when it has one.">
                <div className="flex items-center gap-2">
                  <select id="set-profile" className={inputCls} value={settings.defaultProfileId ?? ''}
                    onChange={(e) => save({ defaultProfileId: e.target.value || null }, 'profile')}>
                    <option value="">First profile</option>
                    {profiles.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
                  </select>
                  <Saved k="profile" />
                </div>
              </Row>
              <Row label="Default permissions" help="How much a new thread may do without asking. Agents that can't ask (Cursor) pick their nearest mode.">
                <div className="flex items-center gap-2">
                  <select id="set-mode" className={inputCls} value={settings.defaultMode ?? ''}
                    onChange={(e) => save({ defaultMode: (e.target.value || null) as PermissionMode | null }, 'mode')}>
                    <option value="">Agent default</option>
                    {MODES.map((m) => <option key={m} value={m}>{MODE_LABEL[m]}</option>)}
                  </select>
                  <Saved k="mode" />
                </div>
              </Row>
            </div>
          </section>

          <section className="flex flex-col gap-2">
            <h2 className="px-1 text-xs text-faint">Projects</h2>
            <div className="divide-y divide-border overflow-hidden rounded-xl border border-border bg-card">
              <Row label="New projects folder" help="Where “New project” creates folders and where clones go.">
                <form className="flex items-center gap-2" onSubmit={(e) => { e.preventDefault(); if (dirty) save({ projectsDir: dir.trim() }, 'dir'); }}>
                  <input id="set-dir" className={`${inputCls} font-mono !text-xs`} value={dir} onChange={(e) => setDir(e.target.value)} spellCheck={false} />
                  {dirty ? <Button size="sm" type="submit">Save</Button>
                    : <Button variant="ghost-muted" size="sm" type="button" className="!size-7 !px-0" aria-label="Open in Finder" title="Open in Finder"
                        onClick={() => act(rpc('fs.reveal', { path: settings.projectsDir }))}><FolderOpen className="!size-3.5" /></Button>}
                  <Saved k="dir" />
                </form>
              </Row>
            </div>
          </section>

          <section className="flex flex-col gap-2">
            <h2 className="px-1 text-xs text-faint">Usage</h2>
            <div className="divide-y divide-border overflow-hidden rounded-xl border border-border bg-card">
              <Row label="Refresh plan limits" help="Plan limits are per account, so they include sessions you run in a terminal. agent-plane re-checks them in the background.">
                <div className="flex items-center gap-2">
                  <select id="set-refresh" className={inputCls} value={settings.usageRefreshMins}
                    onChange={(e) => save({ usageRefreshMins: Number(e.target.value) }, 'refresh')}>
                    {REFRESH.map((r) => <option key={r.v} value={r.v}>{r.label}</option>)}
                  </select>
                  <Saved k="refresh" />
                </div>
              </Row>
            </div>
          </section>

          <section className="flex flex-col gap-2">
            <h2 className="px-1 text-xs text-faint">Accounts</h2>
            <button onClick={() => go({ name: 'profiles' })}
              className="flex items-center gap-3 rounded-xl border border-border bg-card px-4 py-3 text-left transition-colors hover:bg-accent">
              <span className="flex -space-x-1">{profiles.slice(0, 4).map((p) => <ProviderLogo key={p.id} provider={p.provider} className="size-4" />)}</span>
              <span className="flex-1 text-[13px]">Manage profiles, logins and API keys</span>
              <span className="text-xs text-faint">{profiles.length} connected</span>
            </button>
          </section>
        </div>
      </div>
    </div>
  );
}
