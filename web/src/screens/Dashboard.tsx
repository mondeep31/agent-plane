import { useEffect, useMemo, useState } from 'react';
import { ArrowUp, Check, ChevronRight, GitBranch, MoreHorizontal, Pencil, RotateCcw, Trash2 } from 'lucide-react';
import type { PermissionMode, Thread } from '@agent-plane/shared';
import { AttachButton, AttachmentChips, useAttachments } from '../attach';
import { ModelPicker } from '../models';
import { act, useStore } from '../store';
import { Button, Header, Menu, MenuItem, MODE_LABEL, ProfileTag, selectCls, StatusLabel, timeAgo, useProfile } from '../ui';
import { ContextMeter } from '../usage';
import { rpc } from '../ws';
import { sortThreads, WorkspaceForm } from './Workspaces';

export function Dashboard({ id }: { id: string }) {
  const { workspaces, threads, go } = useStore();
  const ws = workspaces.find((w) => w.id === id);
  const [showSettled, setShowSettled] = useState(false);
  const [editing, setEditing] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);

  const { active, settled } = useMemo(() => {
    const all = Object.values(threads).filter((t) => t.workspaceId === id);
    return {
      active: all.filter((t) => !t.settledAt).sort(sortThreads),
      settled: all.filter((t) => t.settledAt).sort((a, b) => b.settledAt! - a.settledAt!),
    };
  }, [threads, id]);

  if (!ws) return <div className="p-6 text-[13px] text-muted-foreground">Workspace not found.</div>;

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <Header
        title={ws.name}
        subtitle={<span className="font-mono">{ws.cwd}</span>}
        back={() => go({ name: 'home' })}
        right={
          <Menu trigger={(t) => <Button variant="ghost-muted" size="icon" aria-label="Workspace menu" onClick={t}><MoreHorizontal /></Button>}>
            {(close) => (
              <>
                <MenuItem onClick={() => { close(); setEditing(true); }}><Pencil /> Edit workspace</MenuItem>
                <MenuItem danger onClick={() => { close(); setConfirmDelete(true); }}><Trash2 /> Delete workspace</MenuItem>
              </>
            )}
          </Menu>
        }
      />
      <div className="min-h-0 flex-1 overflow-y-auto">
        <div className="gutter lane flex flex-col gap-4 py-3">
          {editing && <WorkspaceForm initial={ws} onDone={() => setEditing(false)} />}
          {confirmDelete && (
            <div className="flex flex-wrap items-center gap-2 rounded-lg border border-error/30 bg-error-surface px-3 py-2 text-[13px]">
              <span className="flex-1 text-error">Delete this workspace and all of its threads?</span>
              <Button variant="destructive" size="sm" onClick={async () => { await act(rpc('workspace.delete', { id })); go({ name: 'home' }); }}>Delete</Button>
              <Button variant="ghost-muted" size="sm" onClick={() => setConfirmDelete(false)}>Cancel</Button>
            </div>
          )}

          <Section label="Active" count={active.length}>
            {active.length === 0
              ? <div className="px-4 py-8 text-center text-[13px] text-muted-foreground">No active threads. Start one below.</div>
              : active.map((t, i) => <ThreadRow key={t.id} t={t} first={i === 0} />)}
          </Section>

          {settled.length > 0 && (
            <div className="flex flex-col gap-2">
              <button onClick={() => setShowSettled((v) => !v)} className="flex items-center gap-1 self-start text-xs text-muted-foreground hover:text-foreground">
                <ChevronRight className={`size-3.5 transition-transform ${showSettled ? 'rotate-90' : ''}`} />
                Settled <span className="tabular-nums">{settled.length}</span>
              </button>
              {showSettled && (
                <div className="overflow-hidden rounded-xl border border-border bg-card opacity-80">
                  {settled.map((t, i) => <ThreadRow key={t.id} t={t} first={i === 0} />)}
                </div>
              )}
            </div>
          )}
        </div>
      </div>
      <NewTask workspaceId={ws.id} defaultProfileId={ws.defaultProfileId} />
    </div>
  );
}

function Section({ label, count, children }: { label: string; count: number; children: React.ReactNode }) {
  return (
    <div className="flex flex-col gap-2">
      <div className="flex items-center gap-1.5 px-1 text-xs text-muted-foreground">{label} <span className="tabular-nums">{count}</span></div>
      <div className="overflow-hidden rounded-xl border border-border bg-card">{children}</div>
    </div>
  );
}

function ThreadRow({ t, first }: { t: Thread; first: boolean }) {
  const go = useStore((s) => s.go);
  const profile = useProfile(t.profileId);
  const parent = useStore((s) => (t.parentThreadId ? s.threads[t.parentThreadId] : undefined));
  const needs = t.status === 'awaiting_approval';
  return (
    <div className={`group relative flex items-stretch ${first ? '' : 'border-t border-border'} ${needs ? 'bg-warning-surface' : ''}`}>
      <button onClick={() => go({ name: 'thread', id: t.id })} className="flex min-w-0 flex-1 flex-col gap-1 px-4 py-3 text-left hover:bg-accent">
        <div className="flex min-w-0 items-center gap-2">
          <span className="min-w-0 flex-1 truncate text-[13px] font-medium">{t.title}</span>
          <span className="shrink-0 text-2xs text-muted-foreground tabular-nums">{timeAgo(t.updatedAt)}</span>
        </div>
        {t.lastLine && <div className="line-clamp-1 text-xs text-muted-foreground">{t.lastLine}</div>}
        <div className="flex min-w-0 items-center gap-3 pt-0.5">
          <StatusLabel t={t} />
          <ProfileTag profile={profile} />
          {t.usage?.max ? <ContextMeter usage={t.usage} compact /> : null}
          {parent && <span className="inline-flex min-w-0 items-center gap-1 text-2xs text-muted-foreground"><GitBranch className="size-3 shrink-0" /><span className="truncate">{parent.title}</span></span>}
        </div>
      </button>
      <div className="flex items-center pr-2">
        <Button variant="ghost-muted" size="sm" aria-label={t.settledAt ? 'Unsettle' : 'Settle'} title={t.settledAt ? 'Unsettle' : 'Settle'}
          onClick={() => act(rpc('thread.settle', { threadId: t.id, settled: !t.settledAt }))}>
          {t.settledAt ? <><RotateCcw className="!size-3.5" /><span className="hidden sm:inline">Unsettle</span></> : <><Check className="!size-3.5" /><span className="hidden sm:inline">Settle</span></>}
        </Button>
      </div>
    </div>
  );
}

function NewTask({ workspaceId, defaultProfileId }: { workspaceId: string; defaultProfileId: string | null }) {
  const { profiles, caps, go } = useStore();
  const [profileId, setProfileId] = useState(defaultProfileId ?? profiles[0]?.id ?? '');
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const profile = profiles.find((p) => p.id === profileId);
  const modes = (profile && caps[profile.provider]?.modes) || [];
  const [mode, setMode] = useState<PermissionMode | ''>('');
  const effectiveMode = mode && modes.includes(mode) ? mode : modes[0];
  const att = useAttachments();
  const [model, setModel] = useState<string | null>(null);
  const [effort, setEffort] = useState<string | null>(null);
  useEffect(() => { setModel(null); setEffort(null); }, [profileId]);
  const ready = (text.trim() || att.items.length) && !att.busy && !!profileId;

  const start = async () => {
    if (!ready) return;
    setBusy(true);
    const t = await act(rpc('thread.create', { workspaceId, profileId, text: text.trim(), attachments: att.items, permissionMode: effectiveMode, model, effort }));
    setBusy(false);
    if (t) { setText(''); att.clear(); go({ name: 'thread', id: t.id }); }
  };

  return (
    <div className="safe-bottom gutter pt-1">
      <div className="lane rounded-2xl border border-input bg-card shadow-xs/5 focus-within:border-foreground/25" onDrop={att.onDrop} onDragOver={(e) => e.preventDefault()}>
        {(att.items.length > 0 || att.busy) && <div className="px-3 pt-3"><AttachmentChips items={att.items} busy={att.busy} onRemove={att.remove} /></div>}
        <textarea id="new-task" rows={2} placeholder="Start a new task…" value={text}
          onChange={(e) => setText(e.target.value)} onPaste={att.onPaste}
          onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey && !('ontouchstart' in window)) { e.preventDefault(); start(); } }}
          className="block max-h-48 w-full resize-none bg-transparent px-3.5 pt-3 pb-1 text-[max(16px,14px)] outline-none placeholder:text-muted-foreground/70 sm:text-[14px]"
          style={{ fieldSizing: 'content' } as any} />
        <div className="flex items-center gap-1 px-2 pb-2">
          <AttachButton onFiles={att.add} />
          <select id="new-task-profile" aria-label="Profile" className={selectCls} value={profileId} onChange={(e) => setProfileId(e.target.value)}>
            {profiles.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
          </select>
          <ModelPicker profile={profile} model={model} effort={effort} onChange={(m, e) => { setModel(m); setEffort(e); }} />
          <select id="new-task-mode" aria-label="Permissions" className={selectCls} value={effectiveMode} onChange={(e) => setMode(e.target.value as PermissionMode)}>
            {modes.map((m) => <option key={m} value={m}>{MODE_LABEL[m]}</option>)}
          </select>
          <Button variant="primary" size="icon" className="ml-auto !size-8 rounded-full" aria-label="Start task" onClick={start} disabled={busy || !ready}>
            <ArrowUp />
          </Button>
        </div>
      </div>
    </div>
  );
}
