import { useEffect, useMemo, useState } from 'react';
import { ArrowUp, Check, GitBranch, MoreHorizontal, Pencil, RotateCcw, Trash2 } from 'lucide-react';
import type { Thread } from '@agent-plane/shared';
import { AttachButton, AttachmentChips, useAttachments } from '../attach';
import { AgentPicker, modeFor, useModels, type AgentChoice } from '../models';
import { ProviderLogo } from '../logos';
import { act, useStore } from '../store';
import { Button, Header, Menu, MenuItem, StatusGlyph, Tabs, timeAgo, useProfile } from '../ui';
import { ContextMeter } from '../usage';
import { rpc } from '../ws';
import { sortThreads, WorkspaceForm } from './Workspaces';

type Filter = 'all' | 'needs' | 'running' | 'settled';

export function Dashboard({ id }: { id: string }) {
  const { workspaces, threads, go } = useStore();
  const ws = workspaces.find((w) => w.id === id);
  const [filter, setFilter] = useState<Filter>('all');
  const [editing, setEditing] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);

  const groups = useMemo(() => {
    const all = Object.values(threads).filter((t) => t.workspaceId === id);
    const open = all.filter((t) => !t.settledAt).sort(sortThreads);
    return {
      all: open,
      needs: open.filter((t) => t.status === 'awaiting_approval' || t.status === 'error'),
      running: open.filter((t) => t.status === 'running'),
      settled: all.filter((t) => t.settledAt).sort((a, b) => b.settledAt! - a.settledAt!),
    };
  }, [threads, id]);

  if (!ws) return <div className="p-6 text-[13px] text-muted-foreground">Workspace not found.</div>;
  const rows = groups[filter];
  const empty: Record<Filter, string> = {
    all: 'No open threads. Describe a task below to start one.',
    needs: 'Nothing is waiting for you.',
    running: 'No agent is working right now.',
    settled: 'Settled threads show up here.',
  };

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <Header
        title={ws.name}
        subtitle={<span className="font-mono text-faint">{ws.cwd}</span>}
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
      >
        <Tabs value={filter} onChange={setFilter} items={[
          { id: 'all', label: 'Open', count: groups.all.length },
          { id: 'needs', label: 'Needs you', count: groups.needs.length, tone: 'warning' },
          { id: 'running', label: 'Working', count: groups.running.length },
          { id: 'settled', label: 'Settled', count: groups.settled.length },
        ]} />
      </Header>
      <div className="min-h-0 flex-1 overflow-y-auto">
        <div className="gutter lane-wide flex flex-col gap-4 py-4">
          {editing && <WorkspaceForm initial={ws} onDone={() => setEditing(false)} />}
          {confirmDelete && (
            <div className="flex flex-wrap items-center gap-2 rounded-lg border border-error/30 bg-error-surface px-3 py-2 text-[13px]">
              <span className="flex-1 text-error">Delete this workspace and all of its threads?</span>
              <Button variant="destructive" size="sm" onClick={async () => { await act(rpc('workspace.delete', { id })); go({ name: 'home' }); }}>Delete</Button>
              <Button variant="ghost-muted" size="sm" onClick={() => setConfirmDelete(false)}>Cancel</Button>
            </div>
          )}

          {rows.length === 0 ? (
            <p className="py-16 text-center text-[13px] text-muted-foreground">{empty[filter]}</p>
          ) : (
            <div className="overflow-hidden rounded-xl border border-border bg-card">
              {rows.map((t, i) => <ThreadRow key={t.id} t={t} first={i === 0} />)}
            </div>
          )}
        </div>
      </div>
      <NewTask workspaceId={ws.id} defaultProfileId={ws.defaultProfileId} />
    </div>
  );
}

function ThreadRow({ t, first }: { t: Thread; first: boolean }) {
  const go = useStore((s) => s.go);
  const profile = useProfile(t.profileId);
  const parent = useStore((s) => (t.parentThreadId ? s.threads[t.parentThreadId] : undefined));
  const models = useModels(t.model ? t.profileId : undefined);
  const needs = t.status === 'awaiting_approval';
  const model = t.model ? (models.list?.find((m) => m.id === t.model)?.name ?? t.model) : null;
  const open = () => go({ name: 'thread', id: t.id });
  return (
    <div className={`group relative flex items-center gap-3 px-4 py-3 transition-colors hover:bg-accent ${first ? '' : 'border-t border-border'}`}>
      <StatusGlyph status={t.status} settled={!!t.settledAt} />
      <button onClick={open} className="flex min-w-0 flex-1 flex-col gap-0.5 text-left after:absolute after:inset-0">
        <span className={`truncate text-[13px] font-medium ${t.settledAt ? 'text-muted-foreground' : ''}`}>{t.title}</span>
        <span className="flex min-w-0 items-center gap-1.5 text-xs text-muted-foreground">
          {needs ? <span className="shrink-0 text-warning">Waiting for approval</span>
            : t.status === 'error' ? <span className="shrink-0 text-error">Failed</span>
            : null}
          {(needs || t.status === 'error') && t.lastLine && <span className="text-faint">·</span>}
          <span className="truncate">{t.lastLine}</span>
        </span>
      </button>

      {/* Meta column: who is doing it, on what, how full, when. */}
      <div className="hidden shrink-0 items-center gap-4 text-2xs text-muted-foreground sm:flex">
        {parent && <span className="inline-flex max-w-32 items-center gap-1 text-faint" title={`Branched from ${parent.title}`}><GitBranch className="size-3 shrink-0" /><span className="truncate">{parent.title}</span></span>}
        <span className="inline-flex w-36 min-w-0 items-center gap-1.5">
          {profile && <ProviderLogo provider={profile.provider} className="size-3" />}
          <span className="truncate">{model ?? profile?.name}</span>
        </span>
        <span className="w-10 text-right">{t.usage?.max ? <ContextMeter usage={t.usage} compact /> : <span className="text-faint">—</span>}</span>
      </div>
      <span className="w-8 shrink-0 text-right font-mono text-[10px] text-faint tabular-nums transition-opacity group-hover:opacity-0">{timeAgo(t.updatedAt)}</span>

      {/* Row actions sit over the time column on hover; always visible on touch. */}
      <div className="reveal absolute right-3 z-10 flex items-center gap-0.5">
        {needs && <Button variant="primary" size="sm" onClick={open}>Review</Button>}
        <Button variant="ghost-muted" size="sm" className="!size-7 !px-0 bg-popover/80" aria-label={t.settledAt ? 'Unsettle' : 'Settle'} title={t.settledAt ? 'Move back to open' : 'Settle'}
          onClick={() => act(rpc('thread.settle', { threadId: t.id, settled: !t.settledAt }))}>
          {t.settledAt ? <RotateCcw className="!size-3.5" /> : <Check className="!size-3.5" />}
        </Button>
      </div>
    </div>
  );
}

function NewTask({ workspaceId, defaultProfileId }: { workspaceId: string; defaultProfileId: string | null }) {
  const { profiles, caps, go } = useStore();
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const att = useAttachments();
  const firstId = defaultProfileId ?? profiles[0]?.id ?? '';
  const [choice, setChoice] = useState<AgentChoice>(() => ({
    profileId: firstId, model: null, effort: null, mode: modeFor(caps, profiles.find((p) => p.id === firstId)),
  }));
  // Profiles/caps arrive after first render on a cold load.
  useEffect(() => {
    if (!choice.profileId && firstId) setChoice((c) => ({ ...c, profileId: firstId, mode: modeFor(caps, profiles.find((p) => p.id === firstId)) }));
  }, [firstId]); // eslint-disable-line react-hooks/exhaustive-deps
  const ready = (text.trim() || att.items.length) && !att.busy && !!choice.profileId;

  const start = async () => {
    if (!ready) return;
    setBusy(true);
    const t = await act(rpc('thread.create', {
      workspaceId, profileId: choice.profileId, text: text.trim(), attachments: att.items,
      permissionMode: choice.mode, model: choice.model, effort: choice.effort,
    }));
    setBusy(false);
    if (t) { setText(''); att.clear(); go({ name: 'thread', id: t.id }); }
  };

  return (
    <div className="safe-bottom gutter pt-1">
      <div className="lane rounded-2xl border border-input bg-card transition-colors focus-within:border-foreground/25" onDrop={att.onDrop} onDragOver={(e) => e.preventDefault()}>
        {(att.items.length > 0 || att.busy) && <div className="px-3 pt-3"><AttachmentChips items={att.items} busy={att.busy} onRemove={att.remove} /></div>}
        <textarea id="new-task" rows={2} placeholder="Start a new task…" value={text}
          onChange={(e) => setText(e.target.value)} onPaste={att.onPaste}
          onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey && !('ontouchstart' in window)) { e.preventDefault(); start(); } }}
          className="block max-h-48 w-full resize-none bg-transparent px-3.5 pt-3 pb-1 text-[16px] outline-none placeholder:text-muted-foreground/70 sm:text-[14px]"
          style={{ fieldSizing: 'content' } as any} />
        <div className="flex items-center gap-1 px-2 pb-2">
          <AttachButton onFiles={att.add} />
          <AgentPicker value={choice} onChange={setChoice} />
          <Button variant="primary" size="icon" className="ml-auto !size-8 rounded-full" aria-label="Start task" onClick={start} disabled={busy || !ready}>
            <ArrowUp />
          </Button>
        </div>
      </div>
    </div>
  );
}
