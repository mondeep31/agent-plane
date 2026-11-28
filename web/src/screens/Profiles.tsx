import { Fragment, useEffect, useState } from 'react';
import { Check, Gauge, MoreHorizontal, Pencil, Plus, ScanSearch, UserCheck, X } from 'lucide-react';
import type { Profile, ProfileActivity, ProviderKind } from '@agent-plane/shared';
import { act, useStore } from '../store';
import { Button, Field, Header, inputCls, Menu, MenuItem, PROVIDER_LABEL, timeAgo } from '../ui';
import { LimitBars, worstWindow } from '../usage';
import { ProviderLogo } from '../logos';
import { rpc } from '../ws';

const ENV_HINT: Record<ProviderKind, string> = {
  claude: 'CLAUDE_CONFIG_DIR=~/.claude-work for a separate login. For an API key or custom endpoint, add ENV_FILE=~/.claude-work/env (a file with ANTHROPIC_API_KEY / ANTHROPIC_BASE_URL) so the key stays out of agent-plane.',
  codex: 'CODEX_HOME=~/.codex-work  (leave empty for ~/.codex)',
  cursor: 'CURSOR_API_KEY=… lists every model on your Cursor plan (create one at cursor.com/dashboard → Integrations). Without it, agent-plane shows a short default list and uses your `cursor-agent login`.',
  acp: 'Any env vars the agent needs, one per line',
};

const COLORS = ['#a1a1aa', '#f97316', '#3b82f6', '#22c55e', '#eab308', '#a855f7', '#ec4899', '#14b8a6'];

type Draft = Omit<Profile, 'id'> & { id?: string };
type Probe = { ok: boolean; account?: string; error?: string } | 'loading';

export function Profiles() {
  const { profiles, limits, go } = useStore();
  const [limitsLoading, setLimitsLoading] = useState<Record<string, boolean>>({});
  const refreshLimits = async (id: string) => {
    setLimitsLoading((m) => ({ ...m, [id]: true }));
    const r = await act(rpc('profile.limits', { id }));
    setLimitsLoading((m) => ({ ...m, [id]: false }));
    if (r === null) useStore.getState().notify('This agent does not report plan limits.');
    else if (r && !r.windows.length) useStore.getState().notify('No plan limits for this account (API key or unlimited plan).');
  };
  const [editing, setEditing] = useState<Draft | null>(null);
  const [suggested, setSuggested] = useState<Omit<Profile, 'id'>[] | null>(null);
  const [probes, setProbes] = useState<Record<string, Probe>>({});
  const [open, setOpen] = useState<Record<string, boolean>>({});

  const probe = async (id: string) => {
    setProbes((p) => ({ ...p, [id]: 'loading' }));
    const r = await act(rpc('profile.probe', { id }));
    setProbes((p) => ({ ...p, [id]: r ?? { ok: false, error: 'Check failed' } }));
  };

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <Header title="Profiles" subtitle="Each account runs with its own config folder, so work and personal never mix" back={() => go({ name: 'home' })}
        right={!editing && (
          <div className="flex gap-1">
            <Button variant="ghost-muted" size="sm" onClick={async () => setSuggested((await act(rpc('profile.detect', {}))) ?? [])}><ScanSearch className="!size-3.5" />Detect</Button>
            <Button size="sm" onClick={() => setEditing({ name: '', provider: 'claude', env: {}, command: null, color: COLORS[profiles.length % COLORS.length] })}><Plus className="!size-3.5" />Add</Button>
          </div>
        )} />
      <div className="min-h-0 flex-1 overflow-y-auto">
        <div className="gutter lane flex flex-col gap-4 py-3">

          {suggested && (
            <div className="overflow-hidden rounded-xl border border-dashed border-input">
              <div className="flex items-center px-4 py-2 text-xs text-muted-foreground">
                <span className="flex-1">{suggested.length ? 'Found on this Mac' : 'Nothing new found on this Mac'}</span>
                <Button variant="ghost-muted" size="sm" className="!size-6 !px-0" aria-label="Dismiss" onClick={() => setSuggested(null)}><X className="!size-3.5" /></Button>
              </div>
              {suggested.map((s, i) => (
                <div key={i} className="flex items-center gap-3 border-t border-border px-4 py-2.5">
                  <ProviderLogo provider={s.provider} className="size-4" />
                  <div className="min-w-0 flex-1">
                    <div className="text-[13px] font-medium">{s.name}</div>
                    <div className="truncate font-mono text-2xs text-muted-foreground">{Object.entries(s.env).map(([k, v]) => `${k}=${v}`).join(' ') || s.command || 'default login'}</div>
                  </div>
                  <Button size="sm" onClick={async () => { await act(rpc('profile.upsert', s)); setSuggested((l) => l!.filter((x) => x !== s)); }}>Add</Button>
                </div>
              ))}
            </div>
          )}

          {editing && <ProfileForm initial={editing} onDone={() => setEditing(null)} />}

          {profiles.length > 0 && (
            <div className="overflow-hidden rounded-xl border border-border bg-card">
              {profiles.map((p, i) => {
                const pr = probes[p.id];
                const env = Object.entries(p.env).map(([k, v]) => `${k}=${v}`).join('  ');
                const lim = limits[p.id];
                const worst = worstWindow(lim);
                const expanded = !!open[p.id];
                return (
                  <div key={p.id} className={`group ${i ? 'border-t border-border' : ''}`}>
                    <div className="flex items-center gap-3 px-4 py-3">
                      <span className="relative shrink-0">
                        <ProviderLogo provider={p.provider} className="size-5" />
                        <span className="absolute -right-0.5 -bottom-0.5 size-2 rounded-full ring-2 ring-card" style={{ background: p.color }} />
                      </span>
                      <button onClick={() => setOpen((m) => ({ ...m, [p.id]: !expanded }))} className="flex min-w-0 flex-1 flex-col gap-0.5 text-left">
                        <span className="flex min-w-0 items-center gap-2">
                          <span className="truncate text-[13px] font-medium">{p.name}</span>
                          <span className="shrink-0 text-2xs text-faint">{PROVIDER_LABEL[p.provider]}</span>
                        </span>
                        <span className={`flex min-w-0 items-center gap-1 text-xs ${pr === 'loading' ? 'shimmer' : pr && pr.ok ? 'text-muted-foreground' : pr ? 'text-error' : 'text-faint'}`}>
                          {pr === 'loading' ? 'Checking login…'
                            : pr?.ok ? <><Check className="size-3 shrink-0 text-success" /><span className="truncate">{pr.account ?? 'Signed in'}</span></>
                            : pr ? <><X className="size-3 shrink-0" /><span className="truncate">{pr.error}</span></>
                            : <span className="truncate font-mono text-2xs">{env || p.command || 'Default login'}</span>}
                        </span>
                      </button>

                      {worst ? (
                        <span className="hidden w-40 shrink-0 items-center gap-2 text-2xs text-muted-foreground sm:flex" title={`${worst.label} limit`}>
                          <span className="w-12 shrink-0 truncate text-faint">{worst.label}</span>
                          <span className="h-[3px] flex-1 overflow-hidden rounded-full bg-border">
                            <span className="block h-full rounded-full" style={{ width: `${Math.min(100, worst.usedPercent)}%`, background: worst.usedPercent >= 90 ? 'var(--error)' : worst.usedPercent >= 70 ? 'var(--warning)' : 'var(--muted-foreground)' }} />
                          </span>
                          <span className="w-8 text-right font-mono text-[10px] tabular-nums">{worst.usedPercent}%</span>
                        </span>
                      ) : <span className="hidden w-40 shrink-0 text-right text-2xs text-faint sm:block">{p.provider === 'claude' || p.provider === 'codex' ? 'Usage not checked' : 'No plan limits'}</span>}

                      <Menu trigger={(t) => <Button variant="ghost-muted" size="icon" className="!size-7" aria-label={`${p.name} actions`} onClick={t}><MoreHorizontal className="!size-4" /></Button>}>
                        {(close) => (
                          <>
                            <MenuItem onClick={() => { close(); probe(p.id); }}><UserCheck />Check login</MenuItem>
                            {(p.provider === 'claude' || p.provider === 'codex') && (
                              <MenuItem onClick={() => { close(); refreshLimits(p.id); }}><Gauge />{limitsLoading[p.id] ? 'Checking usage…' : 'Refresh usage'}</MenuItem>
                            )}
                            <MenuItem onClick={() => { close(); setEditing(p); }}><Pencil />Edit</MenuItem>
                          </>
                        )}
                      </Menu>
                    </div>
                    {expanded && (
                      <div className="flex flex-col gap-3 border-t border-border bg-muted px-4 py-3 pl-12">
                        {lim?.windows.length ? <div className="max-w-sm"><LimitBars usage={lim} /></div> : null}
                        {(p.provider === 'claude' || p.provider === 'codex') && <ActivityPanel profileId={p.id} />}
                        <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-2xs">
                          {Object.entries(p.env).map(([k, v]) => (<Fragment key={k}><dt className="font-mono text-faint">{k}</dt><dd className="min-w-0 truncate font-mono text-muted-foreground">{v}</dd></Fragment>))}
                          {p.command && <><dt className="font-mono text-faint">command</dt><dd className="min-w-0 truncate font-mono text-muted-foreground">{p.command}</dd></>}
                          {!Object.keys(p.env).length && !p.command && <><dt className="text-faint">Login</dt><dd className="text-muted-foreground">Default for {PROVIDER_LABEL[p.provider]}</dd></>}
                        </dl>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

function fmt(n: number) {
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`;
  if (n >= 1000) return `${Math.round(n / 1000)}k`;
  return String(n);
}

/** Last-24h sessions on this account, split into terminal vs agent-plane, read from the agent's local logs. */
function ActivityPanel({ profileId }: { profileId: string }) {
  const [a, setA] = useState<ProfileActivity | null | 'loading'>('loading');
  useEffect(() => {
    let live = true;
    rpc('profile.activity', { id: profileId, windowHours: 24 }).then((r) => live && setA(r), () => live && setA(null));
    return () => { live = false; };
  }, [profileId]);
  if (a === 'loading') return <div className="shimmer text-2xs">Reading session logs…</div>;
  if (!a) return null;
  const Col = ({ label, b }: { label: string; b: ProfileActivity['terminal'] }) => (
    <div className="flex flex-col gap-0.5">
      <span className="text-2xs text-faint">{label}</span>
      <span className="text-[13px] tabular-nums">{b.sessions} session{b.sessions === 1 ? '' : 's'}</span>
      <span className="text-2xs text-muted-foreground tabular-nums">{fmt(b.tokens)} tokens{b.costUsd ? ` · ≈ $${b.costUsd.toFixed(2)}` : ''}</span>
    </div>
  );
  return (
    <div className="flex max-w-sm flex-col gap-2">
      <div className="text-2xs text-muted-foreground">Last 24 hours on this account</div>
      <div className="grid grid-cols-2 gap-4">
        <Col label="In a terminal" b={a.terminal} />
        <Col label="In agent-plane" b={a.agentPlane} />
      </div>
      {a.lastTerminalAt && <div className="text-2xs text-faint">Last terminal session {timeAgo(a.lastTerminalAt)} ago</div>}
    </div>
  );
}

function ProfileForm({ initial, onDone }: { initial: Draft; onDone: () => void }) {
  const [d, setD] = useState<Draft>(initial);
  const [envText, setEnvText] = useState(Object.entries(initial.env).map(([k, v]) => `${k}=${v}`).join('\n'));
  const [confirmDelete, setConfirmDelete] = useState(false);

  const save = async () => {
    const env: Record<string, string> = {};
    for (const line of envText.split('\n')) {
      const m = line.trim().match(/^([A-Za-z_][A-Za-z0-9_]*)=(.*)$/);
      if (m) env[m[1]] = m[2];
    }
    const r = await act(rpc('profile.upsert', { ...d, env, name: d.name.trim() || PROVIDER_LABEL[d.provider], command: d.command?.trim() || null }));
    if (r) onDone();
  };

  return (
    <div className="flex flex-col gap-4 rounded-xl border border-border bg-card p-4">
      <div className="text-[13px] font-medium">{d.id ? 'Edit profile' : 'New profile'}</div>
      <Field label="Name"><input id="pf-name" className={inputCls} value={d.name} onChange={(e) => setD({ ...d, name: e.target.value })} placeholder="Claude · Work" /></Field>
      <Field label="Agent">
        <select id="pf-provider" className={inputCls} value={d.provider} onChange={(e) => setD({ ...d, provider: e.target.value as ProviderKind })}>
          {Object.entries(PROVIDER_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
        </select>
      </Field>
      <Field label="Color">
        <div className="flex gap-2">
          {COLORS.map((c) => (
            <button key={c} type="button" aria-label={`Color ${c}`} onClick={() => setD({ ...d, color: c })}
              className={`size-6 rounded-full border-2 ${d.color === c ? 'border-foreground' : 'border-transparent'}`} style={{ background: c }} />
          ))}
        </div>
      </Field>
      <Field label="Environment" hint={ENV_HINT[d.provider]}>
        <textarea id="pf-env" rows={2} className={`${inputCls} !h-auto py-2 font-mono !text-xs`} value={envText} onChange={(e) => setEnvText(e.target.value)} />
      </Field>
      <Field label={d.provider === 'acp' ? 'Command' : 'Binary path (optional)'}
        hint={d.provider === 'acp' ? 'For example: gemini --experimental-acp' : 'Leave empty to use the one on your PATH'}>
        <input id="pf-command" className={`${inputCls} font-mono !text-xs`} value={d.command ?? ''} onChange={(e) => setD({ ...d, command: e.target.value })} />
      </Field>
      <div className="flex flex-wrap gap-2">
        <Button variant="primary" onClick={save} disabled={d.provider === 'acp' && !d.command?.trim()}>Save</Button>
        <Button variant="ghost-muted" onClick={onDone}>Cancel</Button>
        {d.id && (confirmDelete
          ? <Button variant="destructive" className="ml-auto" onClick={async () => { await act(rpc('profile.delete', { id: d.id! })); onDone(); }}>Confirm delete</Button>
          : <Button variant="ghost-muted" className="ml-auto hover:!text-error" onClick={() => setConfirmDelete(true)}>Delete</Button>)}
      </div>
    </div>
  );
}
