import { useMemo, useState } from 'react';
import type { PermissionMode, Thread } from '@agent-plane/shared';
import { act, useStore } from '../store';
import { Button, inputCls, MODE_LABEL, ProfileChip, StatusPill, timeAgo, TopBar, useProfile } from '../ui';
import { rpc } from '../ws';
import { WorkspaceForm } from './Workspaces';

const ORDER = { awaiting_approval: 0, error: 1, running: 2, idle: 3 } as const;

export function Dashboard({ id }: { id: string }) {
  const { workspaces, threads, go } = useStore();
  const ws = workspaces.find((w) => w.id === id);
  const [showSettled, setShowSettled] = useState(false);
  const [editing, setEditing] = useState(false);

  const { active, settled } = useMemo(() => {
    const all = Object.values(threads).filter((t) => t.workspaceId === id);
    return {
      active: all.filter((t) => !t.settledAt).sort((a, b) => ORDER[a.status] - ORDER[b.status] || b.updatedAt - a.updatedAt),
      settled: all.filter((t) => t.settledAt).sort((a, b) => b.settledAt! - a.settledAt!),
    };
  }, [threads, id]);

  if (!ws) return <div className="p-6 text-muted">Workspace not found.</div>;

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <TopBar title={ws.name} back={() => go({ name: 'home' })}
        right={<Button kind="ghost" onClick={() => setEditing((v) => !v)}>Edit</Button>} />
      <div className="min-h-0 flex-1 overflow-y-auto">
        <div className="gutter mx-auto flex w-full max-w-3xl flex-col gap-3 py-4">
          {editing && <WorkspaceForm initial={ws} onDone={() => setEditing(false)} />}
          {editing && (
            <DeleteWorkspace id={ws.id} />
          )}
          <div className="font-mono text-xs text-muted">{ws.cwd}</div>
          {active.length === 0 && <p className="py-6 text-center text-sm text-muted">No active threads. Start one below.</p>}
          <div className="grid gap-2 sm:grid-cols-2">
            {active.map((t) => <ThreadCard key={t.id} t={t} />)}
          </div>
          {settled.length > 0 && (
            <button onClick={() => setShowSettled((v) => !v)} className="self-start pt-2 text-sm text-muted">
              {showSettled ? '▾' : '▸'} Settled ({settled.length})
            </button>
          )}
          {showSettled && <div className="grid gap-2 opacity-75 sm:grid-cols-2">{settled.map((t) => <ThreadCard key={t.id} t={t} />)}</div>}
        </div>
      </div>
      <NewThread workspaceId={ws.id} defaultProfileId={ws.defaultProfileId} />
    </div>
  );
}

function DeleteWorkspace({ id }: { id: string }) {
  const go = useStore((s) => s.go);
  const [confirm, setConfirm] = useState(false);
  return confirm ? (
    <div className="flex items-center gap-2 text-sm">
      <span className="text-danger">Delete this workspace and all its threads?</span>
      <Button kind="danger" onClick={async () => { await act(rpc('workspace.delete', { id })); go({ name: 'home' }); }}>Delete</Button>
      <Button kind="ghost" onClick={() => setConfirm(false)}>Cancel</Button>
    </div>
  ) : <Button kind="ghost" className="self-start text-danger" onClick={() => setConfirm(true)}>Delete workspace…</Button>;
}

function ThreadCard({ t }: { t: Thread }) {
  const go = useStore((s) => s.go);
  const profile = useProfile(t.profileId);
  const parent = useStore((s) => (t.parentThreadId ? s.threads[t.parentThreadId] : undefined));
  return (
    <div className={`flex flex-col gap-2 rounded-xl border bg-panel p-3 ${t.status === 'awaiting_approval' ? 'border-warn' : 'border-line'}`}>
      <button onClick={() => go({ name: 'thread', id: t.id })} className="flex min-w-0 flex-col gap-1.5 text-left">
        <div className="flex items-center gap-2">
          <StatusPill t={t} />
          <span className="ml-auto text-xs text-muted tabular-nums">{timeAgo(t.updatedAt)}</span>
        </div>
        <div className="line-clamp-2 font-medium">{t.title}</div>
        {t.lastLine && <div className="line-clamp-2 text-sm text-muted">{t.lastLine}</div>}
      </button>
      <div className="flex flex-wrap items-center gap-1.5">
        <ProfileChip profile={profile} />
        {parent && <span className="min-w-0 flex-1 truncate text-xs text-muted">⑂ {parent.title}</span>}
        <Button kind="ghost" className="ml-auto !px-2 !py-0.5 text-xs" onClick={() => act(rpc('thread.settle', { threadId: t.id, settled: !t.settledAt }))}>
          {t.settledAt ? 'Unsettle' : 'Settle'}
        </Button>
      </div>
    </div>
  );
}

function NewThread({ workspaceId, defaultProfileId }: { workspaceId: string; defaultProfileId: string | null }) {
  const { profiles, caps, go } = useStore();
  const [profileId, setProfileId] = useState(defaultProfileId ?? profiles[0]?.id ?? '');
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const profile = profiles.find((p) => p.id === profileId);
  const modes = (profile && caps[profile.provider]?.modes) || [];
  const [mode, setMode] = useState<PermissionMode | ''>('');
  const effectiveMode = mode && modes.includes(mode) ? mode : modes[0];

  const start = async () => {
    if (!text.trim() || !profileId) return;
    setBusy(true);
    const t = await act(rpc('thread.create', { workspaceId, profileId, text: text.trim(), permissionMode: effectiveMode }));
    setBusy(false);
    if (t) { setText(''); go({ name: 'thread', id: t.id }); }
  };

  return (
    <div className="safe-bottom gutter border-t border-line bg-panel pt-2">
      <div className="mx-auto flex max-w-3xl flex-col gap-2">
        <textarea id="new-thread" rows={2} className={`${inputCls} resize-none`} placeholder="Start a new task…" value={text}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => { if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) start(); }} />
        <div className="flex flex-wrap items-center gap-2">
          <select id="new-thread-profile" aria-label="Profile" className="rounded-lg border border-line bg-panel px-2 py-1.5 text-sm" value={profileId} onChange={(e) => setProfileId(e.target.value)}>
            {profiles.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
          </select>
          <select id="new-thread-mode" aria-label="Permissions" className="rounded-lg border border-line bg-panel px-2 py-1.5 text-sm" value={effectiveMode} onChange={(e) => setMode(e.target.value as PermissionMode)}>
            {modes.map((m) => <option key={m} value={m}>{MODE_LABEL[m]}</option>)}
          </select>
          <Button kind="primary" className="ml-auto" onClick={start} disabled={busy || !text.trim() || !profileId}>Start</Button>
        </div>
      </div>
    </div>
  );
}
