import { useMemo, useState } from 'react';
import { ChevronRight, Folder, Plus, Search as SearchIcon, Settings2, CornerLeftUp } from 'lucide-react';
import type { Thread, Workspace } from '@agent-plane/shared';
import { act, useStore } from '../store';
import { Button, Field, Header, inputCls, Kbd, StatusGlyph, timeAgo } from '../ui';
import { Monogram, showLauncher } from '../launcher';
import { ProviderLogo } from '../logos';
import { worstWindow } from '../usage';
import { rpc } from '../ws';

const ORDER = { awaiting_approval: 0, error: 1, running: 2, idle: 3 } as const;
export const sortThreads = (a: Thread, b: Thread) => ORDER[a.status] - ORDER[b.status] || b.updatedAt - a.updatedAt;

function useActiveByWorkspace() {
  const threads = useStore((s) => s.threads);
  return useMemo(() => {
    const m: Record<string, Thread[]> = {};
    for (const t of Object.values(threads)) if (!t.settledAt) (m[t.workspaceId] ??= []).push(t);
    for (const k in m) m[k].sort(sortThreads);
    return m;
  }, [threads]);
}

/** Desktop sidebar: workspaces with their active threads nested, T3-style. */
export function Sidebar() {
  const { workspaces, route, go } = useStore();
  const threads = useStore((s) => s.threads);
  const byWs = useActiveByWorkspace();
  const activeThread = route.name === 'thread' ? route.id : null;
  const activeWs = route.name === 'workspace' ? route.id : activeThread ? threads[activeThread]?.workspaceId : null;
  const [collapsed, setCollapsed] = useState<Record<string, boolean>>({});

  return (
    <nav className="safe-top flex h-full flex-col">
      <div className="flex h-14 items-center px-3">
        <button onClick={() => go({ name: 'home' })} className="flex items-center gap-2 text-[13px] font-semibold tracking-[-0.01em]">
          <img src="/icon.svg" alt="" className="size-5 rounded-[5px]" /> agent-plane
        </button>
      </div>
      <div className="px-2 pb-2">
        <button onClick={() => go({ name: 'search' })}
          className={`flex h-8 w-full items-center gap-2 rounded-lg border border-border px-2.5 text-[13px] transition-colors ${route.name === 'search' ? 'bg-accent text-foreground' : 'text-muted-foreground hover:border-input hover:text-foreground'}`}>
          <SearchIcon className="size-3.5" />
          <span className="flex-1 text-left">Search</span>
        </button>
      </div>
      <div className="group flex h-7 items-center justify-between px-3 pt-2">
        <span className="text-2xs font-medium text-faint">Workspaces</span>
        <button aria-label="New workspace" title="Open or add a workspace" onClick={showLauncher}
          className="reveal flex items-center gap-1 rounded px-1 text-faint hover:text-foreground">
          <Kbd>⌘K</Kbd><Plus className="size-3.5" />
        </button>
      </div>
      <div className="flex-1 overflow-y-auto px-2 pb-2">
        {workspaces.length === 0 && (
          <button onClick={showLauncher} className="w-full rounded-md px-2 py-1.5 text-left text-xs text-muted-foreground hover:bg-accent">Add your first workspace</button>
        )}
        {workspaces.map((w) => {
          const list = byWs[w.id] ?? [];
          const open = !collapsed[w.id];
          const waiting = list.filter((t) => t.status === 'awaiting_approval').length;
          const selected = activeWs === w.id && !activeThread;
          return (
            <div key={w.id} className="flex flex-col">
              <div className={`group flex h-8 items-center gap-2 rounded-md pr-2 pl-1 text-[13px] transition-colors ${selected ? 'bg-accent' : 'hover:bg-accent'}`}>
                <button aria-label={open ? `Collapse ${w.name}` : `Expand ${w.name}`} onClick={() => setCollapsed((c) => ({ ...c, [w.id]: open }))}
                  className="relative flex size-5 shrink-0 items-center justify-center">
                  <span className={list.length ? 'transition-opacity group-hover:opacity-0' : ''}><Monogram name={w.name} /></span>
                  {list.length > 0 && <ChevronRight className={`absolute size-3.5 text-muted-foreground opacity-0 transition group-hover:opacity-100 ${open ? 'rotate-90' : ''}`} />}
                </button>
                <button onClick={() => go({ name: 'workspace', id: w.id })} className="min-w-0 flex-1 truncate text-left font-medium">{w.name}</button>
                {waiting > 0 && <span className="font-mono text-2xs text-warning tabular-nums" title={`${waiting} waiting for you`}>{waiting}</span>}
              </div>
              {open && list.map((t) => (
                <button key={t.id} onClick={() => go({ name: 'thread', id: t.id })}
                  className={`flex h-7 min-w-0 items-center gap-2 rounded-md pr-2 pl-[30px] text-left text-[13px] transition-colors ${activeThread === t.id ? 'bg-accent text-foreground' : 'text-muted-foreground hover:bg-accent hover:text-foreground'}`}>
                  <StatusGlyph status={t.status} />
                  <span className="min-w-0 flex-1 truncate">{t.title}</span>
                  <span className="shrink-0 font-mono text-[10px] text-faint tabular-nums">{timeAgo(t.updatedAt)}</span>
                </button>
              ))}
            </div>
          );
        })}
      </div>
      <div className="safe-bottom border-t border-border p-2">
        <SidebarLimits />
        <button onClick={() => go({ name: 'profiles' })}
          className={`flex h-8 w-full items-center gap-2 rounded-md px-2 text-[13px] transition-colors ${route.name === 'profiles' ? 'bg-accent text-foreground' : 'text-muted-foreground hover:bg-accent hover:text-foreground'}`}>
          <Settings2 className="size-4" /> Profiles
        </button>
      </div>
    </nav>
  );
}

/** Per-account plan usage, labelled, above the Profiles link. */
function SidebarLimits() {
  const { profiles, limits, go } = useStore();
  const rows = profiles.map((p) => ({ p, w: worstWindow(limits[p.id]) })).filter((r) => r.w);
  if (!rows.length) return null;
  return (
    <button onClick={() => go({ name: 'profiles' })} className="mb-1 flex w-full flex-col gap-1.5 rounded-md px-2 pt-1 pb-2 text-left transition-colors hover:bg-accent">
      <span className="text-2xs font-medium text-faint">Plan usage</span>
      {rows.map(({ p, w }) => {
        const pct = Math.min(100, w!.usedPercent);
        const color = pct >= 90 ? 'var(--error)' : pct >= 70 ? 'var(--warning)' : 'var(--muted-foreground)';
        return (
          <div key={p.id} className="flex items-center gap-2 text-2xs text-muted-foreground" title={`${p.name}: ${w!.label} limit ${pct}% used`}>
            <ProviderLogo provider={p.provider} className="size-3" />
            <span className="min-w-0 flex-1 truncate">{p.name}</span>
            <span className="h-[3px] w-10 shrink-0 overflow-hidden rounded-full bg-border"><span className="block h-full rounded-full" style={{ width: `${pct}%`, background: color }} /></span>
            <span className="w-7 shrink-0 text-right font-mono text-[10px] tabular-nums">{pct}%</span>
          </div>
        );
      })}
    </button>
  );
}

/** Home: what needs you across every workspace, then the workspace list. */
export function Home() {
  const { workspaces, profiles, go } = useStore();
  const threads = useStore((s) => s.threads);
  const byWs = useActiveByWorkspace();
  const wsName = useMemo(() => Object.fromEntries(workspaces.map((w) => [w.id, w.name])), [workspaces]);
  const attention = useMemo(
    () => Object.values(threads).filter((t) => !t.settledAt && (t.status === 'awaiting_approval' || t.status === 'error')).sort(sortThreads),
    [threads],
  );

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <Header title="Workspaces" right={
        <div className="flex gap-1 md:hidden">
          <Button variant="ghost-muted" size="icon" aria-label="Search" onClick={() => go({ name: 'search' })}><SearchIcon /></Button>
          <Button variant="ghost-muted" size="icon" aria-label="Profiles" onClick={() => go({ name: 'profiles' })}><Settings2 /></Button>
        </div>
      } />
      <div className="min-h-0 flex-1 overflow-y-auto">
        <div className="gutter lane flex flex-col gap-6 py-5">
          {profiles.length === 0 && (
            <section className="flex flex-col gap-3 rounded-xl border border-border bg-card p-4">
              <div>
                <h2 className="text-[13px] font-medium">Connect your agents</h2>
                <p className="mt-1 text-[13px] leading-relaxed text-muted-foreground">Add a profile for each account you use: Claude Code work and personal, Codex, Cursor, or any ACP agent.</p>
              </div>
              <Button variant="primary" className="self-start" onClick={() => go({ name: 'profiles' })}>Set up profiles</Button>
            </section>
          )}

          {attention.length > 0 && (
            <section className="flex flex-col gap-2">
              <h2 className="px-1 text-2xs font-medium text-warning">Needs you</h2>
              <div className="overflow-hidden rounded-xl border border-border bg-card">
                {attention.map((t, i) => (
                  <button key={t.id} onClick={() => go({ name: 'thread', id: t.id })}
                    className={`flex w-full items-center gap-3 px-4 py-2.5 text-left transition-colors hover:bg-accent ${i ? 'border-t border-border' : ''}`}>
                    <StatusGlyph status={t.status} />
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-[13px] font-medium">{t.title}</span>
                      <span className="block truncate text-xs text-muted-foreground">{wsName[t.workspaceId]} · {t.status === 'error' ? 'Failed' : 'Waiting for approval'}</span>
                    </span>
                    <span className="shrink-0 text-xs font-medium text-foreground">Review</span>
                    <ChevronRight className="size-4 shrink-0 text-faint" />
                  </button>
                ))}
              </div>
            </section>
          )}

          <section className="flex flex-col gap-2">
            {attention.length > 0 && <h2 className="px-1 text-2xs font-medium text-faint">All workspaces</h2>}
            <div className="overflow-hidden rounded-xl border border-border bg-card">
              {workspaces.map((w, i) => {
                const list = byWs[w.id] ?? [];
                const waiting = list.filter((t) => t.status === 'awaiting_approval').length;
                const running = list.filter((t) => t.status === 'running').length;
                const last = list.reduce((m, t) => Math.max(m, t.updatedAt), 0);
                return (
                  <button key={w.id} onClick={() => go({ name: 'workspace', id: w.id })}
                    className={`group flex w-full items-center gap-3 px-4 py-3 text-left transition-colors hover:bg-accent ${i ? 'border-t border-border' : ''}`}>
                    <Monogram name={w.name} />
                    <div className="min-w-0 flex-1">
                      <div className="truncate text-[13px] font-medium">{w.name}</div>
                      <div className="truncate font-mono text-2xs text-faint">{w.cwd}</div>
                    </div>
                    <div className="flex shrink-0 items-center gap-3 text-2xs text-muted-foreground tabular-nums">
                      {waiting > 0 && <span className="inline-flex items-center gap-1.5 text-warning"><StatusGlyph status="awaiting_approval" />{waiting}</span>}
                      {running > 0 && <span className="inline-flex items-center gap-1.5 text-foreground"><StatusGlyph status="running" />{running}</span>}
                      {!waiting && !running && <span className="text-faint">{list.length ? `${list.length} open` : 'No open threads'}</span>}
                      {last > 0 && <span className="hidden w-8 text-right font-mono text-[10px] text-faint sm:inline">{timeAgo(last)}</span>}
                    </div>
                    <ChevronRight className="size-4 shrink-0 text-faint transition-transform group-hover:translate-x-0.5" />
                  </button>
                );
              })}
              <button onClick={showLauncher}
                className={`flex w-full items-center gap-3 px-4 py-3 text-left text-[13px] text-muted-foreground transition-colors hover:bg-accent hover:text-foreground ${workspaces.length ? 'border-t border-border' : ''}`}>
                <span className="flex size-5 items-center justify-center rounded-[5px] border border-dashed border-input"><Plus className="size-3" /></span>
                <span className="flex-1">New workspace</span>
                <Kbd>⌘K</Kbd>
              </button>
            </div>
          </section>
        </div>
      </div>
    </div>
  );
}

export function WorkspaceForm({ initial, onDone }: { initial: Partial<Workspace>; onDone: (w?: Workspace) => void }) {
  const profiles = useStore((s) => s.profiles);
  const [name, setName] = useState(initial.name ?? '');
  const [cwd, setCwd] = useState(initial.cwd ?? '');
  const [profileId, setProfileId] = useState(initial.defaultProfileId ?? profiles[0]?.id ?? '');
  const [browse, setBrowse] = useState<{ path: string; dirs: string[] } | null>(null);

  const open = async (path: string) => { const r = await act(rpc('fs.list', { path })); if (r) { setBrowse(r); setCwd(r.path); } };
  const save = async () => {
    const w = await act(rpc('workspace.upsert', { id: initial.id, name: name.trim() || cwd.split('/').filter(Boolean).pop() || 'Workspace', cwd: cwd.trim(), defaultProfileId: profileId || null }));
    if (w) onDone(w);
  };

  return (
    <div className="flex flex-col gap-4 rounded-xl border border-border bg-card p-4">
      <div className="text-[13px] font-medium">{initial.id ? 'Edit workspace' : 'New workspace'}</div>
      <Field label="Name"><input id="ws-name" className={inputCls} value={name} onChange={(e) => setName(e.target.value)} placeholder="Payments revamp" /></Field>
      <Field label="Folder on your Mac">
        <div className="flex gap-2">
          <input id="ws-cwd" className={`${inputCls} font-mono !text-xs`} value={cwd} onChange={(e) => setCwd(e.target.value)} placeholder="~/codes/my-project" />
          <Button onClick={() => open(cwd || '~')}>Browse</Button>
        </div>
      </Field>
      {browse && (
        <div className="max-h-56 overflow-y-auto rounded-lg border border-border bg-background p-1 text-xs">
          <button className="flex h-7 w-full items-center gap-2 rounded px-2 text-left font-mono text-muted-foreground hover:bg-accent" onClick={() => open(browse.path + '/..')}><CornerLeftUp className="size-3.5" /> ..</button>
          {browse.dirs.map((d) => (
            <button key={d} className="flex h-7 w-full items-center gap-2 truncate rounded px-2 text-left font-mono hover:bg-accent" onClick={() => open(`${browse.path}/${d}`)}>
              <Folder className="size-3.5 shrink-0 text-muted-foreground" />{d}
            </button>
          ))}
          {browse.dirs.length === 0 && <div className="px-2 py-1 text-muted-foreground">No subfolders</div>}
        </div>
      )}
      <Field label="Default profile">
        <select id="ws-profile" className={inputCls} value={profileId} onChange={(e) => setProfileId(e.target.value)}>
          {profiles.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
        </select>
      </Field>
      <div className="flex gap-2">
        <Button variant="primary" onClick={save} disabled={!cwd.trim()}>{initial.id ? 'Save' : 'Create workspace'}</Button>
        <Button variant="ghost-muted" onClick={() => onDone()}>Cancel</Button>
      </div>
    </div>
  );
}
