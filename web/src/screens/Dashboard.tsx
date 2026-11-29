import { useEffect, useMemo, useState } from 'react';
import { Check, ChevronRight, MoreHorizontal, Pencil, RotateCcw, Trash2 } from 'lucide-react';
import type { Thread } from '@agent-plane/shared';
import { useAttachments } from '../attach';
import { Composer } from '../composer';
import { Monogram } from '../launcher';
import { modeFor, type AgentChoice } from '../models';
import { ProviderLogo } from '../logos';
import { act, useStore } from '../store';
import { Button, Menu, MenuItem, StatusGlyph, timeAgo, TopBar, useProfile } from '../ui';
import { rpc } from '../ws';
import { sortThreads, WorkspaceForm } from './Workspaces';


export function Dashboard({ id }: { id: string }) {
  const { workspaces, threads, profiles, caps, go } = useStore();
  const ws = workspaces.find((w) => w.id === id);
  const [editing, setEditing] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [showSettled, setShowSettled] = useState(false);

  // Composer state lives here so the hero and the docked layout share it.
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const att = useAttachments();
  const settings = useStore((s) => s.settings);
  const firstId = ws?.defaultProfileId ?? settings?.defaultProfileId ?? profiles[0]?.id ?? '';
  const [choice, setChoice] = useState<AgentChoice>(() => ({ profileId: firstId, model: null, effort: null, mode: modeFor(caps, profiles.find((p) => p.id === firstId), settings?.defaultMode ?? undefined) }));
  useEffect(() => {
    setChoice({ profileId: firstId, model: null, effort: null, mode: modeFor(caps, profiles.find((p) => p.id === firstId), settings?.defaultMode ?? undefined) });
  }, [id, firstId]); // eslint-disable-line react-hooks/exhaustive-deps
  const ready = !!(text.trim() || att.items.length) && !att.busy && !!choice.profileId;
  const start = async () => {
    if (!ready || busy) return;
    setBusy(true);
    const t = await act(rpc('thread.create', {
      workspaceId: id, profileId: choice.profileId, text: text.trim(), attachments: att.items,
      permissionMode: choice.mode, model: choice.model, effort: choice.effort,
    }));
    setBusy(false);
    if (t) { setText(''); att.clear(); go({ name: 'thread', id: t.id }); }
  };

  const { open, settled } = useMemo(() => {
    const all = Object.values(threads).filter((t) => t.workspaceId === id);
    return {
      open: all.filter((t) => !t.settledAt).sort(sortThreads),
      settled: all.filter((t) => t.settledAt).sort((a, b) => b.settledAt! - a.settledAt!),
    };
  }, [threads, id]);

  if (!ws) return <div className="p-6 text-[13px] text-muted-foreground">Workspace not found.</div>;

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <TopBar
        back={() => go({ name: 'home' })}
        crumbs={[{ icon: <Monogram name={ws.name} />, label: ws.name }, { label: 'New thread' }]}
        right={
          <Menu trigger={(t) => <Button variant="ghost-muted" size="icon" className="!size-7" aria-label="Workspace menu" onClick={t}><MoreHorizontal className="!size-4" /></Button>}>
            {(close) => (
              <>
                <div className="truncate px-2 pt-1.5 pb-1 font-mono text-2xs text-faint">{ws.cwd}</div>
                <MenuItem onClick={() => { close(); setEditing(true); }}><Pencil /> Edit workspace</MenuItem>
                <MenuItem danger onClick={() => { close(); setConfirmDelete(true); }}><Trash2 /> Delete workspace</MenuItem>
              </>
            )}
          </Menu>
        }
      />
      <div className="min-h-0 flex-1 overflow-y-auto">
        <div className="gutter mx-auto flex w-full max-w-[44rem] flex-col">
          <div className={`flex flex-col justify-center ${open.length ? 'min-h-[calc(72dvh-44px)] pt-8' : 'min-h-[calc(100dvh-44px-env(safe-area-inset-top,0px))] pb-[8vh]'}`}>
          {editing && <div className="mb-6"><WorkspaceForm initial={ws} onDone={() => setEditing(false)} /></div>}
          {confirmDelete && (
            <div className="mb-6 flex flex-wrap items-center gap-2 rounded-lg border border-error/30 bg-error-surface px-3 py-2 text-[13px]">
              <span className="flex-1 text-error">Delete this workspace and all of its threads?</span>
              <Button variant="destructive" size="sm" onClick={async () => { await act(rpc('workspace.delete', { id })); go({ name: 'home' }); }}>Delete</Button>
              <Button variant="ghost-muted" size="sm" onClick={() => setConfirmDelete(false)}>Cancel</Button>
            </div>
          )}

          <div className="mb-6 flex flex-col items-center gap-2 text-center">
            <h1 className="text-[28px] leading-9 font-normal tracking-[-0.03em] text-balance sm:text-[34px] sm:leading-[42px]">
              What should we build in <span className="text-foreground">{ws.name}</span>?
            </h1>
            <p className="font-mono text-xs text-faint">{ws.cwd.replace(/^\/Users\/[^/]+/, '~')}</p>
          </div>

          <Composer id="new-task" value={text} onText={setText} placeholder="Ask anything. @ files, $ skills, / commands" workspaceId={id}
            onSubmit={start} canSubmit={ready && !busy} att={att} choice={choice} onChoice={setChoice} autoFocus rows={2} />
          </div>

          {open.length > 0 && (
            <section className="flex flex-col">
              <h2 className="px-2 pb-1 text-xs text-faint">Open threads</h2>
              {open.map((t) => <ThreadRow key={t.id} t={t} />)}
            </section>
          )}
          {settled.length > 0 && (
            <section className={`${open.length ? 'mt-6' : ''} flex flex-col pb-12`}>
              <button onClick={() => setShowSettled((v) => !v)} className="flex items-center gap-1 self-start px-2 pb-1 text-xs text-faint hover:text-muted-foreground">
                Settled <span className="tabular-nums">{settled.length}</span>
                <ChevronRight className={`size-3 transition-transform ${showSettled ? 'rotate-90' : ''}`} />
              </button>
              {showSettled && settled.map((t) => <ThreadRow key={t.id} t={t} />)}
            </section>
          )}
        </div>
      </div>
    </div>
  );
}

/** Quiet row like T3's sidebar items: title, then a meta line; actions on hover. */
function ThreadRow({ t }: { t: Thread }) {
  const go = useStore((s) => s.go);
  const profile = useProfile(t.profileId);
  const needs = t.status === 'awaiting_approval';
  const failed = t.status === 'error';
  return (
    <div className="group relative flex items-center gap-3 rounded-lg px-2 py-2 transition-colors hover:bg-accent">
      <StatusGlyph status={t.status} settled={!!t.settledAt} />
      <button onClick={() => go({ name: 'thread', id: t.id })} className="min-w-0 flex-1 text-left after:absolute after:inset-0">
        <span className={`block truncate text-[14px] ${t.settledAt ? 'text-muted-foreground' : ''}`}>{t.title}</span>
        <span className="block truncate text-xs text-muted-foreground">
          {needs ? <span className="text-warning">Waiting for approval</span> : failed ? <span className="text-error">Failed</span> : t.lastLine}
        </span>
      </button>
      <span className="flex shrink-0 items-center gap-2 transition-opacity group-hover:opacity-0">
        {profile && <ProviderLogo provider={profile.provider} className="size-3.5" />}
        <span className="w-7 text-right text-xs text-faint tabular-nums">{timeAgo(t.updatedAt)}</span>
      </span>
      <div className="reveal row-actions absolute right-2 z-10 flex items-center">
        <Button variant="ghost-muted" size="sm" className="!size-7 !px-0" aria-label={t.settledAt ? 'Move back to open' : 'Settle'} title={t.settledAt ? 'Move back to open' : 'Settle'}
          onClick={() => act(rpc('thread.settle', { threadId: t.id, settled: !t.settledAt }))}>
          {t.settledAt ? <RotateCcw className="!size-3.5" /> : <Check className="!size-3.5" />}
        </Button>
      </div>
    </div>
  );
}
