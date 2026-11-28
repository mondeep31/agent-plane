import { useMemo, useState } from 'react';
import { Check, ChevronRight, CornerLeftUp, Folder, FolderPlus, GitBranch, LayoutGrid, Plus, Search as SearchIcon, Settings2, SquareDashed, SquarePen, UserRound } from 'lucide-react';
import { SCRATCH_WORKSPACE_ID, type Thread, type Workspace } from '@agent-plane/shared';
import { act, useStore } from '../store';
import { Button, Field, Header, inputCls, Kbd, StatusGlyph, timeAgo, Page } from '../ui';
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

const DAY = 86400_000;
function dayGroup(ts: number): 'Today' | 'Yesterday' | 'This week' | 'Earlier' {
  const start = new Date(); start.setHours(0, 0, 0, 0);
  const t0 = start.getTime();
  if (ts >= t0) return 'Today';
  if (ts >= t0 - DAY) return 'Yesterday';
  if (ts >= t0 - 6 * DAY) return 'This week';
  return 'Earlier';
}

/** Desktop sidebar, after T3 Code: search, then open threads grouped by what needs you and by day. */
export function Sidebar() {
  const { workspaces, route, go } = useStore();
  const threads = useStore((s) => s.threads);
  const activeThread = route.name === 'thread' ? route.id : null;
  const wsById = useMemo(() => Object.fromEntries(workspaces.map((w) => [w.id, w])), [workspaces]);
  const { groups, settledCount } = useMemo(() => {
    const all = Object.values(threads);
    const open = all.filter((t) => !t.settledAt);
    const needs = open.filter((t) => t.status === 'awaiting_approval' || t.status === 'error').sort(sortThreads);
    const rest = open.filter((t) => !needs.includes(t)).sort((a, b) => b.updatedAt - a.updatedAt);
    const out: { label: string; tone?: 'warning'; items: Thread[] }[] = [];
    if (needs.length) out.push({ label: 'Needs you', tone: 'warning', items: needs });
    for (const t of rest) {
      const label = dayGroup(t.updatedAt);
      const g = out.find((x) => x.label === label) ?? (out.push({ label, items: [] }), out[out.length - 1]);
      g.items.push(t);
    }
    return { groups: out, settledCount: all.filter((t) => t.settledAt).length };
  }, [threads]);
  const firstWs = route.name === 'workspace' ? route.id : activeThread ? threads[activeThread]?.workspaceId : workspaces.find((w) => w.id !== SCRATCH_WORKSPACE_ID)?.id;

  return (
    <nav className="safe-top flex h-full flex-col">
      {/* Same height and type as the breadcrumb bar on the right so both top edges line up. */}
      <div className="flex h-11 shrink-0 items-center gap-2 px-3.5">
        <button onClick={() => go({ name: 'home' })} className="flex items-center gap-2 text-[13px] font-medium text-foreground">
          <img src="/icon.svg" alt="" className="size-5 rounded-[5px]" />
          agent-plane
        </button>
      </div>

      <div className="flex items-center gap-1 px-2 pb-3">
        <button onClick={() => go({ name: 'search' })} aria-label="Search"
          className={`flex h-8 min-w-0 flex-1 items-center gap-2 rounded-lg border px-2.5 text-[13px] transition-colors ${route.name === 'search' ? 'border-input bg-accent text-foreground' : 'border-border bg-muted text-muted-foreground hover:border-input hover:text-foreground'}`}>
          <SearchIcon className="size-3.5 shrink-0" />
          <span className="flex-1 text-left">Search</span>
        </button>
        <IconBtn label="Open or add a project (⌘K)" onClick={showLauncher}><FolderPlus className="size-4" /></IconBtn>
        <IconBtn label="New thread" onClick={() => go({ name: 'home' })}><SquarePen className="size-4" /></IconBtn>
      </div>

      <div className="flex-1 overflow-y-auto px-2 pb-2">
        {groups.length === 0 && (
          <div className="px-2 py-6 text-center text-xs leading-relaxed text-faint">
            No open threads.<br />
            <button onClick={() => go({ name: 'home' })} className="mt-1 text-muted-foreground hover:text-foreground">Start one</button>
          </div>
        )}
        {groups.map((g) => (
          <section key={g.label} className="pb-2">
            <h3 className={`flex items-center gap-1.5 px-2 pt-2 pb-1 text-2xs font-medium ${g.tone === 'warning' ? 'text-warning' : 'text-faint'}`}>
              {g.label}
              {g.tone === 'warning' && <span className="tabular-nums">{g.items.length}</span>}
            </h3>
            {g.items.map((t) => <SidebarThread key={t.id} t={t} ws={wsById[t.workspaceId]} active={activeThread === t.id} />)}
          </section>
        ))}
      </div>

      <div className="safe-bottom flex flex-col gap-0.5 border-t border-border px-2 pt-2">
        <SidebarLimits />
        {settledCount > 0 && (
          <button onClick={() => firstWs && go({ name: 'workspace', id: firstWs })}
            className="flex h-8 items-center justify-between rounded-md px-2 text-[13px] text-muted-foreground transition-colors hover:bg-accent hover:text-foreground">
            Settled <span className="flex items-center gap-1 text-xs text-faint tabular-nums">{settledCount}<ChevronRight className="size-3.5" /></span>
          </button>
        )}
        <div className="flex items-center gap-0.5 pb-1">
          <IconBtn label="Settings" active={route.name === 'settings'} onClick={() => go({ name: 'settings' })}><Settings2 className="size-4" /></IconBtn>
          <IconBtn label="Profiles" active={route.name === 'profiles'} onClick={() => go({ name: 'profiles' })}><UserRound className="size-4" /></IconBtn>
          <IconBtn label="Projects" active={route.name === 'workspaces'} onClick={() => go({ name: 'workspaces' })}><LayoutGrid className="size-4" /></IconBtn>
        </div>
      </div>
    </nav>
  );
}

/** One thread: title on top; project, branch marker and time underneath; agent logo or status on the right. */
function SidebarThread({ t, ws, active }: { t: Thread; ws?: Workspace; active: boolean }) {
  const go = useStore((s) => s.go);
  const provider = useStore((s) => s.profiles.find((p) => p.id === t.profileId)?.provider);
  const scratch = !ws || ws.id === SCRATCH_WORKSPACE_ID;
  const idle = t.status === 'idle';
  return (
    <div className={`group relative rounded-lg transition-colors ${active ? 'bg-accent' : 'hover:bg-accent'}`}>
      <button onClick={() => go({ name: 'thread', id: t.id })} className="flex w-full min-w-0 items-start gap-2.5 px-2 py-1.5 text-left">
        <span className="mt-[3px] flex size-3.5 shrink-0 items-center justify-center">
          {idle ? (provider ? <ProviderLogo provider={provider} className="size-3.5 opacity-70" /> : <StatusGlyph status="idle" />) : <StatusGlyph status={t.status} />}
        </span>
        <span className="flex min-w-0 flex-1 flex-col">
          <span className={`truncate text-[13px] leading-5 ${active ? 'text-foreground' : 'text-foreground/85'}`}>{t.title}</span>
          <span className="flex min-w-0 items-center gap-1.5 text-2xs leading-4 text-faint">
            {scratch ? <SquareDashed className="size-3 shrink-0" /> : <Monogram name={ws!.name} small muted />}
            <span className="truncate">{scratch ? 'No project' : ws!.name}</span>
            {t.parentThreadId && <GitBranch className="size-3 shrink-0" aria-label="Branched thread" />}
            {t.status === 'awaiting_approval' && <span className="shrink-0 text-warning">· needs approval</span>}
            {t.status === 'error' && <span className="shrink-0 text-error">· failed</span>}
            {t.status === 'running' && <span className="shrink-0 text-muted-foreground">· working</span>}
          </span>
        </span>
        <span className="mt-[2px] shrink-0 text-2xs text-faint tabular-nums transition-opacity group-hover:opacity-0">{timeAgo(t.updatedAt)}</span>
      </button>
      <div className="reveal absolute top-1 right-1 flex items-center">
        <button aria-label="Settle" title="Settle" onClick={() => act(rpc('thread.settle', { threadId: t.id, settled: true }))}
          className="flex size-6 items-center justify-center rounded-md text-muted-foreground hover:bg-background hover:text-foreground">
          <Check className="size-3.5" />
        </button>
      </div>
    </div>
  );
}

function IconBtn({ label, onClick, active, children }: { label: string; onClick: () => void; active?: boolean; children: React.ReactNode }) {
  return (
    <button type="button" aria-label={label} title={label} onClick={onClick}
      className={`flex size-8 shrink-0 items-center justify-center rounded-lg transition-colors ${active ? 'bg-accent text-foreground' : 'text-muted-foreground hover:bg-accent hover:text-foreground'}`}>
      {children}
    </button>
  );
}

/** Per-account plan usage, compact, only when something is getting close. */
function SidebarLimits() {
  const { profiles, limits, go } = useStore();
  const rows = profiles.map((p) => ({ p, w: worstWindow(limits[p.id]) })).filter((r) => r.w);
  if (!rows.length) return null;
  return (
    <button onClick={() => go({ name: 'profiles' })} className="flex w-full flex-col gap-1.5 rounded-md px-2 py-2 text-left transition-colors hover:bg-accent">
      {rows.map(({ p, w }) => {
        const pct = Math.min(100, w!.usedPercent);
        const color = pct >= 90 ? 'var(--error)' : pct >= 70 ? 'var(--warning)' : 'var(--muted-foreground)';
        return (
          <div key={p.id} className="flex items-center gap-2 text-xs text-muted-foreground" title={`${p.name}: ${w!.label} limit ${pct}% used`}>
            <ProviderLogo provider={p.provider} className="size-3.5" />
            <span className="min-w-0 flex-1 truncate">{p.name}</span>
            <span className="h-[3px] w-10 shrink-0 overflow-hidden rounded-full bg-border"><span className="block h-full rounded-full" style={{ width: `${pct}%`, background: color }} /></span>
            <span className="w-8 shrink-0 text-right text-faint tabular-nums">{pct}%</span>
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
      <Header title="Workspaces" back={() => go({ name: 'home' })} right={
        <div className="flex gap-1 md:hidden">
          <Button variant="ghost-muted" size="icon" aria-label="Search" onClick={() => go({ name: 'search' })}><SearchIcon /></Button>
          <Button variant="ghost-muted" size="icon" aria-label="Profiles" onClick={() => go({ name: 'profiles' })}><Settings2 /></Button>
        </div>
      } />
      <Page width="max-w-[46rem]">
        <div className="flex flex-col gap-6">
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
              {workspaces.filter((w) => w.id !== SCRATCH_WORKSPACE_ID).map((w, i) => {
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
      </Page>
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
