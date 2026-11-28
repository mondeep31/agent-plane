import { useMemo, useState } from 'react';
import { ChevronRight, Folder, FolderOpen, Plus, Search as SearchIcon, Settings2, CornerLeftUp } from 'lucide-react';
import type { Thread, Workspace } from '@agent-plane/shared';
import { act, useStore } from '../store';
import { Button, Field, Header, inputCls, StatusDot, timeAgo } from '../ui';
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
      <div className="flex h-13 items-center gap-2 px-3">
        <button onClick={() => go({ name: 'home' })} className="flex items-center gap-2 text-[13px] font-semibold tracking-tight">
          <img src="/icon.svg" alt="" className="size-5 rounded-[5px]" /> agent-plane
        </button>
      </div>
      <div className="px-2">
        <button onClick={() => go({ name: 'search' })}
          className={`flex h-8 w-full items-center gap-2 rounded-md border border-border px-2 text-[13px] ${route.name === 'search' ? 'bg-accent text-foreground' : 'text-muted-foreground hover:bg-accent hover:text-foreground'}`}>
          <SearchIcon className="size-3.5" /> Search
        </button>
      </div>
      <div className="flex items-center justify-between px-3 pt-3 pb-1">
        <span className="text-2xs font-medium text-muted-foreground">Workspaces</span>
        <Button variant="ghost-muted" size="sm" className="!size-6 !px-0" aria-label="New workspace" onClick={() => go({ name: 'home' })}><Plus className="!size-3.5" /></Button>
      </div>
      <div className="flex-1 overflow-y-auto px-2 pb-2">
        {workspaces.length === 0 && <div className="px-2 py-1 text-xs text-muted-foreground">No workspaces yet</div>}
        {workspaces.map((w) => {
          const list = byWs[w.id] ?? [];
          const open = !collapsed[w.id];
          return (
            <div key={w.id} className="flex flex-col">
              <div className={`group flex h-8 items-center gap-1 rounded-md pr-1 text-[13px] ${activeWs === w.id && !activeThread ? 'bg-accent' : 'hover:bg-accent'}`}>
                <button aria-label={open ? 'Collapse' : 'Expand'} onClick={() => setCollapsed((c) => ({ ...c, [w.id]: open }))} className="flex h-full items-center pl-1.5 text-muted-foreground">
                  <ChevronRight className={`size-3.5 transition-transform ${open ? 'rotate-90' : ''}`} />
                </button>
                <button onClick={() => go({ name: 'workspace', id: w.id })} className="flex min-w-0 flex-1 items-center gap-1.5 text-left">
                  {open ? <FolderOpen className="size-4 shrink-0 text-muted-foreground" /> : <Folder className="size-4 shrink-0 text-muted-foreground" />}
                  <span className="truncate font-medium">{w.name}</span>
                </button>
                {list.some((t) => t.status === 'awaiting_approval') && <span className="size-1.5 rounded-full bg-warning" />}
              </div>
              {open && list.map((t) => (
                <button key={t.id} onClick={() => go({ name: 'thread', id: t.id })}
                  className={`flex h-7 min-w-0 items-center gap-2 rounded-md pr-2 pl-7 text-left text-[13px] ${activeThread === t.id ? 'bg-accent text-foreground' : 'text-muted-foreground hover:bg-accent hover:text-foreground'}`}>
                  <StatusDot status={t.status} />
                  <span className="min-w-0 flex-1 truncate">{t.title}</span>
                  <span className="shrink-0 text-2xs tabular-nums opacity-70">{timeAgo(t.updatedAt)}</span>
                </button>
              ))}
            </div>
          );
        })}
      </div>
      <div className="safe-bottom border-t border-border p-2">
        <SidebarLimits />
        <button onClick={() => go({ name: 'profiles' })}
          className={`flex h-8 w-full items-center gap-2 rounded-md px-2 text-[13px] ${route.name === 'profiles' ? 'bg-accent' : 'text-muted-foreground hover:bg-accent hover:text-foreground'}`}>
          <Settings2 className="size-4" /> Profiles
        </button>
      </div>
    </nav>
  );
}

/** Compact per-profile plan usage above the Profiles link. */
function SidebarLimits() {
  const { profiles, limits, go } = useStore();
  const rows = profiles.map((p) => ({ p, w: worstWindow(limits[p.id]) })).filter((r) => r.w);
  if (!rows.length) return null;
  return (
    <button onClick={() => go({ name: 'profiles' })} className="mb-1 flex w-full flex-col gap-1.5 rounded-md px-2 py-1.5 text-left hover:bg-accent">
      {rows.map(({ p, w }) => {
        const pct = Math.min(100, w!.usedPercent);
        const color = pct >= 90 ? 'var(--error)' : pct >= 70 ? 'var(--warning)' : 'var(--muted-foreground)';
        return (
          <div key={p.id} className="flex items-center gap-2 text-2xs text-muted-foreground" title={`${p.name}: ${w!.label} ${pct}% used`}>
            <span className="size-1.5 shrink-0 rounded-full" style={{ background: p.color }} />
            <span className="min-w-0 flex-1 truncate">{p.name}</span>
            <span className="h-1 w-10 shrink-0 overflow-hidden rounded-full bg-border"><span className="block h-full" style={{ width: `${pct}%`, background: color }} /></span>
            <span className="w-8 shrink-0 text-right tabular-nums">{pct}%</span>
          </div>
        );
      })}
    </button>
  );
}

/** Home: workspace list (the phone's entry point) + create. */
export function Home() {
  const { workspaces, profiles, go } = useStore();
  const byWs = useActiveByWorkspace();
  const [creating, setCreating] = useState(false);

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <Header title="Workspaces" right={
        <div className="flex gap-1 md:hidden">
          <Button variant="ghost-muted" size="icon" aria-label="Search" onClick={() => go({ name: 'search' })}><SearchIcon /></Button>
          <Button variant="ghost-muted" size="icon" aria-label="Profiles" onClick={() => go({ name: 'profiles' })}><Settings2 /></Button>
        </div>
      } />
      <div className="min-h-0 flex-1 overflow-y-auto">
        <div className="gutter lane flex flex-col gap-4 py-4">
          {profiles.length === 0 && (
            <div className="rounded-xl border border-border bg-card p-4">
              <div className="text-[13px] font-medium">Connect your agents</div>
              <p className="mt-1 text-[13px] leading-relaxed text-muted-foreground">Add a profile for each account you use: Claude Code work and personal, Codex, Cursor, or any ACP agent.</p>
              <Button variant="primary" className="mt-3" onClick={() => go({ name: 'profiles' })}>Set up profiles</Button>
            </div>
          )}
          {workspaces.length > 0 && (
            <div className="overflow-hidden rounded-xl border border-border bg-card">
              {workspaces.map((w, i) => {
                const list = byWs[w.id] ?? [];
                const waiting = list.filter((t) => t.status === 'awaiting_approval').length;
                const running = list.filter((t) => t.status === 'running').length;
                return (
                  <button key={w.id} onClick={() => go({ name: 'workspace', id: w.id })}
                    className={`flex w-full items-center gap-3 px-4 py-3 text-left hover:bg-accent ${i ? 'border-t border-border' : ''}`}>
                    <Folder className="size-4 shrink-0 text-muted-foreground" />
                    <div className="min-w-0 flex-1">
                      <div className="truncate text-[13px] font-medium">{w.name}</div>
                      <div className="truncate font-mono text-2xs text-muted-foreground">{w.cwd}</div>
                    </div>
                    <div className="flex shrink-0 items-center gap-3 text-2xs text-muted-foreground tabular-nums">
                      {waiting > 0 && <span className="inline-flex items-center gap-1 text-warning"><span className="size-1.5 rounded-full bg-warning" />{waiting}</span>}
                      {running > 0 && <span className="inline-flex items-center gap-1 text-foreground"><span className="pulse-dot size-1.5 rounded-full bg-foreground" />{running}</span>}
                      <span>{list.length} active</span>
                    </div>
                    <ChevronRight className="size-4 shrink-0 text-muted-foreground" />
                  </button>
                );
              })}
            </div>
          )}
          {creating
            ? <WorkspaceForm initial={{}} onDone={(w) => { setCreating(false); if (w) go({ name: 'workspace', id: w.id }); }} />
            : <Button className="self-start" onClick={() => setCreating(true)}><Plus /> New workspace</Button>}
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
