import { useState } from 'react';
import type { Workspace } from '@agent-plane/shared';
import { act, useStore } from '../store';
import { Button, Field, inputCls, TopBar } from '../ui';
import { rpc } from '../ws';

function useCounts() {
  const threads = useStore((s) => s.threads);
  const counts: Record<string, { active: number; attention: number }> = {};
  for (const t of Object.values(threads)) {
    if (t.settledAt) continue;
    const c = (counts[t.workspaceId] ??= { active: 0, attention: 0 });
    c.active++;
    if (t.status === 'awaiting_approval' || t.status === 'error') c.attention++;
  }
  return counts;
}

/** Desktop sidebar. */
export function Sidebar() {
  const { workspaces, route, go } = useStore();
  const counts = useCounts();
  const threads = useStore((s) => s.threads);
  const activeWs = route.name === 'workspace' ? route.id : route.name === 'thread' ? threads[route.id]?.workspaceId : null;
  return (
    <nav className="safe-top flex h-full flex-col">
      <button onClick={() => go({ name: 'home' })} className="flex h-12 items-center gap-2 px-4 font-semibold">
        <img src="/icon.svg" alt="" className="h-5 w-5" /> agent-plane
      </button>
      <div className="flex-1 overflow-y-auto px-2">
        <div className="px-2 pt-2 pb-1 text-[11px] font-medium tracking-wider text-muted uppercase">Workspaces</div>
        {workspaces.map((w) => (
          <button key={w.id} onClick={() => go({ name: 'workspace', id: w.id })}
            className={`flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-sm ${activeWs === w.id ? 'bg-sunken font-medium' : 'hover:bg-sunken'}`}>
            <span className="min-w-0 flex-1 truncate">{w.name}</span>
            {counts[w.id]?.attention ? <span className="rounded-full bg-warn-bg px-1.5 text-xs text-warn">{counts[w.id].attention}</span>
              : counts[w.id]?.active ? <span className="text-xs text-muted tabular-nums">{counts[w.id].active}</span> : null}
          </button>
        ))}
        <button onClick={() => go({ name: 'home' })} className="mt-1 w-full rounded-md px-2 py-1.5 text-left text-sm text-muted hover:bg-sunken">+ New workspace</button>
      </div>
      <button onClick={() => go({ name: 'profiles' })}
        className={`safe-bottom m-2 rounded-md px-2 py-1.5 text-left text-sm ${route.name === 'profiles' ? 'bg-sunken font-medium' : 'text-muted hover:bg-sunken'}`}>
        Profiles
      </button>
    </nav>
  );
}

/** Home: list of workspaces + create. */
export function Workspaces() {
  const { workspaces, profiles, go } = useStore();
  const counts = useCounts();
  const [editing, setEditing] = useState<Partial<Workspace> | null>(null);

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <TopBar title="Workspaces" right={<Button kind="ghost" onClick={() => go({ name: 'profiles' })} className="md:hidden">Profiles</Button>} />
      <div className="gutter mx-auto flex w-full max-w-2xl flex-1 flex-col gap-3 overflow-y-auto py-4">
        {profiles.length === 0 && (
          <div className="rounded-xl border border-line bg-panel p-4">
            <div className="font-medium">Connect your agents first</div>
            <p className="mt-1 text-sm text-muted">Add a profile for each account you use: Claude Code work and personal, Codex, Cursor, or any ACP agent.</p>
            <Button kind="primary" className="mt-3" onClick={() => go({ name: 'profiles' })}>Set up profiles</Button>
          </div>
        )}
        {workspaces.map((w) => (
          <button key={w.id} onClick={() => go({ name: 'workspace', id: w.id })}
            className="flex items-center gap-3 rounded-xl border border-line bg-panel p-4 text-left">
            <div className="min-w-0 flex-1">
              <div className="truncate font-medium">{w.name}</div>
              <div className="truncate font-mono text-xs text-muted">{w.cwd}</div>
            </div>
            {counts[w.id]?.attention ? <span className="rounded-full bg-warn-bg px-2 py-0.5 text-xs font-medium text-warn">{counts[w.id].attention} need you</span> : null}
            <span className="text-sm text-muted tabular-nums">{counts[w.id]?.active ?? 0} active</span>
          </button>
        ))}
        {editing ? <WorkspaceForm initial={editing} onDone={(w) => { setEditing(null); if (w) go({ name: 'workspace', id: w.id }); }} />
          : <Button onClick={() => setEditing({})} className="self-start">+ New workspace</Button>}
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
    const w = await act(rpc('workspace.upsert', { id: initial.id, name: name.trim() || cwd.split('/').pop() || 'Workspace', cwd: cwd.trim(), defaultProfileId: profileId || null }));
    if (w) onDone(w);
  };

  return (
    <div className="flex flex-col gap-3 rounded-xl border border-line bg-panel p-4">
      <Field label="Name"><input id="ws-name" className={inputCls} value={name} onChange={(e) => setName(e.target.value)} placeholder="Payments revamp" /></Field>
      <Field label="Folder on your Mac">
        <div className="flex gap-2">
          <input id="ws-cwd" className={`${inputCls} font-mono text-sm`} value={cwd} onChange={(e) => setCwd(e.target.value)} placeholder="~/codes/my-project" />
          <Button onClick={() => open(cwd || '~')}>Browse</Button>
        </div>
      </Field>
      {browse && (
        <div className="max-h-56 overflow-y-auto rounded-lg border border-line bg-sunken text-sm">
          <button className="block w-full px-3 py-1.5 text-left font-mono text-muted" onClick={() => open(browse.path + '/..')}>..</button>
          {browse.dirs.map((d) => (
            <button key={d} className="block w-full truncate px-3 py-1.5 text-left font-mono hover:bg-panel" onClick={() => open(`${browse.path}/${d}`)}>{d}/</button>
          ))}
        </div>
      )}
      <Field label="Default profile">
        <select id="ws-profile" className={inputCls} value={profileId} onChange={(e) => setProfileId(e.target.value)}>
          {profiles.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
        </select>
      </Field>
      <div className="flex gap-2">
        <Button kind="primary" onClick={save} disabled={!cwd.trim()}>{initial.id ? 'Save' : 'Create workspace'}</Button>
        <Button kind="ghost" onClick={() => onDone()}>Cancel</Button>
      </div>
    </div>
  );
}
