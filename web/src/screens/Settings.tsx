import { useEffect, useState } from 'react';
import { Check, FolderOpen } from 'lucide-react';
import type { PermissionMode, PushDevice, Settings as SettingsT } from '@agent-plane/shared';
import { currentEndpoint, disable, enable, support } from '../notifications';
import { ProviderLogo } from '../logos';
import { act, useStore } from '../store';
import { Button, Header, inputCls, MODE_LABEL, timeAgo } from '../ui';
import { rpc } from '../ws';

const MODES: PermissionMode[] = ['supervised', 'accept_edits', 'full_access', 'read_only'];
const REFRESH = [
  { v: 0, label: 'Off' }, { v: 5, label: 'Every 5 min' }, { v: 15, label: 'Every 15 min' }, { v: 60, label: 'Every hour' },
];

function Switch({ id, checked, onChange, label }: { id: string; checked: boolean; onChange: (v: boolean) => void; label: string }) {
  return (
    <button id={id} type="button" role="switch" aria-checked={checked} aria-label={label} onClick={() => onChange(!checked)}
      className={`relative inline-flex h-5 w-9 shrink-0 items-center rounded-full transition-colors ${checked ? 'bg-foreground' : 'bg-input'}`}>
      <span className={`inline-block size-4 rounded-full bg-background shadow transition-transform ${checked ? 'translate-x-[18px]' : 'translate-x-0.5'}`} />
    </button>
  );
}

const NOTIFY_KINDS: { k: keyof SettingsT['notify']; label: string; help: string }[] = [
  { k: 'approval', label: 'Needs approval', help: 'An agent is waiting on Allow or Deny. Android and desktop show the buttons in the notification.' },
  { k: 'finished', label: 'Task finished', help: 'A turn completed.' },
  { k: 'failed', label: 'Task failed', help: 'A turn stopped with an error.' },
  { k: 'limits', label: 'Plan limit near', help: 'An account crosses 90% of its 5-hour or weekly limit.' },
];

function NotificationsSection({ settings, save, Saved }: { settings: SettingsT; save: (p: Partial<SettingsT>, label: string) => Promise<void>; Saved: (p: { k: string }) => React.ReactElement | null }) {
  const sup = support();
  const [mine, setMine] = useState<string | null>(null);
  const [devices, setDevices] = useState<PushDevice[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const perm = typeof Notification !== 'undefined' ? Notification.permission : 'default';
  const refresh = async () => {
    setMine(await currentEndpoint().catch(() => null));
    setDevices(await rpc('push.list', {}).catch(() => []));
  };
  useEffect(() => { void refresh(); }, []);
  const on = !!mine && devices?.some((d) => d.endpoint === mine);

  const toggle = async () => {
    setBusy(true); setMsg(null);
    try { if (on) await disable(); else await enable(); } catch (e: any) { setMsg(e?.message ?? String(e)); }
    await refresh();
    setBusy(false);
  };
  const test = async (endpoint?: string) => {
    const r = await act(rpc('push.test', { endpoint }));
    if (r) setMsg(r.sent ? `Sent to ${r.sent} device${r.sent === 1 ? '' : 's'}.` : 'Nothing was delivered. Check the device list below.');
    await refresh();
  };

  return (
    <section className="flex flex-col gap-2">
      <h2 className="px-1 text-xs text-faint">Notifications</h2>
      <div className="divide-y divide-border overflow-hidden rounded-xl border border-border bg-card">
        <Row label="This device" help={!sup.ok ? sup.reason : perm === 'denied' ? 'Notifications are blocked for this site in your browser or phone settings.' : on ? 'This device gets notifications when it is not showing agent-plane.' : 'Get a notification here when an agent needs you.'}>
          <div className="flex flex-wrap items-center gap-2">
            <Button size="sm" variant={on ? 'outline' : 'primary'} disabled={!sup.ok || busy} onClick={toggle}>
              {busy ? 'Working…' : on ? 'Turn off' : 'Turn on notifications'}
            </Button>
            {on && <Button size="sm" variant="ghost-muted" onClick={() => test(mine!)}>Send test</Button>}
          </div>
          {msg && <div className="mt-2 text-2xs text-muted-foreground">{msg}</div>}
        </Row>
        {NOTIFY_KINDS.map(({ k, label, help }) => (
          <Row key={k} label={label} help={help}>
            <div className="flex items-center justify-end gap-2 sm:justify-start">
              <Switch id={`notify-${k}`} label={label} checked={settings.notify[k]} onChange={(v) => save({ notify: { ...settings.notify, [k]: v } }, `notify-${k}`)} />
              {k === 'finished' && settings.notify.finished && (
                <select id="notify-after" aria-label="Only when the task ran at least" className={`${inputCls} !h-7 !w-auto !text-xs`} value={settings.notifyFinishedAfterSecs}
                  onChange={(e) => save({ notifyFinishedAfterSecs: Number(e.target.value) }, 'notify-after')}>
                  {[0, 30, 60, 300].map((v) => <option key={v} value={v}>{v === 0 ? 'Always' : `If it ran ${v < 60 ? `${v}s` : `${v / 60} min`}+`}</option>)}
                </select>
              )}
              <Saved k={`notify-${k}`} />
            </div>
          </Row>
        ))}
        {devices && devices.length > 0 && (
          <div className="px-4 py-4">
            <div className="text-[13px] font-medium">Devices</div>
            <div className="mt-2 flex flex-col">
              {devices.map((d) => (
                <div key={d.endpoint} className="flex items-center gap-3 py-1.5 text-xs">
                  <span className="min-w-0 flex-1 truncate">{d.label}{d.endpoint === mine && <span className="text-faint"> · this device</span>}</span>
                  <span className={`shrink-0 text-2xs ${d.lastError ? 'text-error' : 'text-faint'}`}>{d.lastError ? d.lastError : d.lastOkAt ? `last sent ${timeAgo(d.lastOkAt)} ago` : 'nothing sent yet'}</span>
                  <Button size="sm" variant="ghost-muted" className="!h-6 !px-2" onClick={() => test(d.endpoint)}>Test</Button>
                  <Button size="sm" variant="ghost-muted" className="!h-6 !px-2 hover:!text-error" onClick={async () => { await act(rpc('push.unsubscribe', { endpoint: d.endpoint })); await refresh(); }}>Remove</Button>
                </div>
              ))}
            </div>
          </div>
        )}
      </div>
    </section>
  );
}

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

          <NotificationsSection settings={settings} save={save} Saved={Saved} />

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
