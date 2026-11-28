import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowUp, Check, ChevronRight, CircleAlert, FilePen, GitBranch, Globe, Loader2, MoreHorizontal,
  Pencil, RotateCcw, ShieldAlert, Square, SquareTerminal, Trash2, Wrench, X,
} from 'lucide-react';
import type { Attachment, StoredEvent, Thread } from '@agent-plane/shared';
import { AttachButton, AttachmentChips, SentAttachments, useAttachments } from '../attach';
import { DiffStat, DiffView } from '../diff';
import { ProviderLogo } from '../logos';
import { Markdown } from '../markdown';
import { AgentPicker, type AgentChoice } from '../models';
import { act, subscribe, unsubscribe, useStore } from '../store';
import { Button, Header, Menu, MenuItem, MenuLabel, StatusGlyph, StatusLabel, useProfile } from '../ui';
import { ContextMeter } from '../usage';
import { rpc } from '../ws';

type Item =
  | { kind: 'user'; seq: number; text: string; attachments?: Attachment[] }
  | { kind: 'assistant'; seq: number; id: string; text: string }
  | { kind: 'reasoning'; seq: number; text: string }
  | { kind: 'tool'; seq: number; id: string; name: string; input: string; diff?: string; output?: string; isError?: boolean }
  | { kind: 'approval'; seq: number; id: string; tool: string; title: string; detail: string; decision?: string }
  | { kind: 'note'; seq: number; text: string; tone: 'info' | 'error' }
  | { kind: 'turn_end'; seq: number };

/** Fold the raw event log into display items. */
function fold(events: StoredEvent[]): Item[] {
  const items: Item[] = [];
  const byText = new Map<string, Extract<Item, { kind: 'assistant' }>>();
  const byTool = new Map<string, Extract<Item, { kind: 'tool' }>>();
  const byApproval = new Map<string, Extract<Item, { kind: 'approval' }>>();
  for (const { seq, event: e } of events) {
    switch (e.type) {
      case 'user': items.push({ kind: 'user', seq, text: e.text, attachments: e.attachments }); break;
      case 'text_delta':
      case 'text': {
        const cur = byText.get(e.id);
        if (cur) { cur.text = e.type === 'text' ? e.text : cur.text + e.text; cur.seq = seq; }
        else { const it = { kind: 'assistant' as const, seq, id: e.id, text: e.text }; byText.set(e.id, it); items.push(it); }
        break;
      }
      case 'reasoning': items.push({ kind: 'reasoning', seq, text: e.text }); break;
      case 'tool_call': { const it = { kind: 'tool' as const, seq, id: e.id, name: e.name, input: e.input, diff: e.diff }; byTool.set(e.id, it); items.push(it); break; }
      case 'tool_result': { const it = byTool.get(e.id); if (it) { it.output = e.output; it.isError = e.isError; it.seq = seq; } break; }
      case 'approval_request': { const it = { kind: 'approval' as const, seq, id: e.id, tool: e.kind, title: e.title, detail: e.detail }; byApproval.set(e.id, it); items.push(it); break; }
      case 'approval_resolved': { const it = byApproval.get(e.id); if (it) it.decision = e.decision; break; }
      case 'error': items.push({ kind: 'note', seq, text: e.message, tone: 'error' }); break;
      case 'info': items.push({ kind: 'note', seq, text: e.message, tone: 'info' }); break;
      case 'turn_end': items.push({ kind: 'turn_end', seq }); break;
    }
  }
  return items;
}

/** Group consecutive tool calls into one collapsible "work" block, like T3's work log. */
type Block = { kind: 'item'; item: Item } | { kind: 'work'; tools: Extract<Item, { kind: 'tool' }>[] };
function blocks(items: Item[]): Block[] {
  const out: Block[] = [];
  for (const it of items) {
    if (it.kind === 'tool') {
      const last = out[out.length - 1];
      if (last?.kind === 'work') last.tools.push(it);
      else out.push({ kind: 'work', tools: [it] });
    } else out.push({ kind: 'item', item: it });
  }
  return out;
}

export function ThreadView({ id }: { id: string }) {
  const { go, caps } = useStore();
  const t = useStore((s) => s.threads[id]);
  const ws = useStore((s) => (t ? s.workspaces.find((w) => w.id === t.workspaceId) : undefined));
  const events = useStore((s) => s.events[id]) ?? EMPTY;
  const profile = useProfile(t?.profileId);
  const parent = useStore((s) => (t?.parentThreadId ? s.threads[t.parentThreadId] : undefined));
  const list = useMemo(() => blocks(fold(events)), [events]);
  const scroller = useRef<HTMLDivElement>(null);
  const stick = useRef(true);
  const [renaming, setRenaming] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);

  const focusSeq = useStore((s) => s.focusSeq);
  useEffect(() => { subscribe(id).catch(() => {}); return () => unsubscribe(id); }, [id]);
  useLayoutEffect(() => {
    const el = scroller.current;
    if (!el) return;
    if (focusSeq != null) {
      const target = el.querySelector<HTMLElement>(`[data-seq="${focusSeq}"]`);
      if (target) {
        stick.current = false;
        target.scrollIntoView({ block: 'center' });
        target.classList.add('ring-2', 'ring-warning/50', 'rounded-lg');
        setTimeout(() => target.classList.remove('ring-2', 'ring-warning/50'), 2000);
        useStore.setState({ focusSeq: null });
        return;
      }
    }
    if (stick.current) el.scrollTop = el.scrollHeight;
  }, [list, focusSeq]);

  if (!t) return <div className="p-6 text-[13px] text-muted-foreground">Thread not found.</div>;
  const note = profile && caps[profile.provider]?.note;

  const changeAgent = async (v: AgentChoice) => {
    if (v.profileId === t.profileId) {
      if (v.model !== t.model || v.effort !== t.effort) await act(rpc('thread.setModel', { threadId: id, model: v.model, effort: v.effort }));
      if (v.mode !== t.permissionMode) await act(rpc('thread.setMode', { threadId: id, mode: v.mode }));
      return;
    }
    // Another account can't continue this session, so carry the conversation into a branch there.
    if (busy) { useStore.getState().notify('Wait for the agent to finish, then switch accounts.'); return; }
    const last = events[events.length - 1]?.seq;
    if (!last) return;
    const f = await act(rpc('thread.fork', { threadId: id, atSeq: last, profileId: v.profileId }));
    if (!f) return;
    if (v.model || v.effort) await act(rpc('thread.setModel', { threadId: f.id, model: v.model, effort: v.effort }));
    if (v.mode !== f.permissionMode) await act(rpc('thread.setMode', { threadId: f.id, mode: v.mode }));
    go({ name: 'thread', id: f.id });
  };
  const busy = t.status === 'running' || t.status === 'awaiting_approval';

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <Header
        back={() => go({ name: 'workspace', id: t.workspaceId })}
        title={renaming ? (
          <form onSubmit={(e) => { e.preventDefault(); const v = new FormData(e.currentTarget).get('title') as string; if (v?.trim()) act(rpc('thread.rename', { threadId: id, title: v.trim() })); setRenaming(false); }}>
            <input id="thread-title" name="title" autoFocus defaultValue={t.title} onBlur={() => setRenaming(false)}
              className="h-7 w-full rounded-md border border-input bg-popover px-2 text-[13px] outline-none" />
          </form>
        ) : t.title}
        subtitle={<span className="inline-flex min-w-0 items-center gap-1.5">
          <button className="hover:text-foreground" onClick={() => go({ name: 'workspace', id: t.workspaceId })}>{ws?.name}</button>
          {profile && <><span className="text-faint">·</span><ProviderLogo provider={profile.provider} className="size-3" /><span className="truncate">{profile.name}</span></>}
          {parent && <><span className="text-faint">·</span><button className="inline-flex min-w-0 items-center gap-1 hover:text-foreground" onClick={() => go({ name: 'thread', id: parent.id })}><GitBranch className="size-3 shrink-0" /><span className="truncate">{parent.title}</span></button></>}
        </span>}
        right={
          <div className="flex items-center gap-1">
            <span className="hidden sm:inline-flex"><StatusLabel t={t} /></span>
            <Button variant="ghost" size="sm" className="hidden sm:inline-flex" onClick={() => act(rpc('thread.settle', { threadId: id, settled: !t.settledAt }))}>
              {t.settledAt ? <><RotateCcw className="!size-3.5" />Unsettle</> : <><Check className="!size-3.5" />Settle</>}
            </Button>
            <Menu trigger={(tg) => <Button variant="ghost-muted" size="icon" aria-label="Thread menu" onClick={tg}><MoreHorizontal /></Button>}>
              {(close) => (
                <>
                  <MenuItem onClick={() => { close(); act(rpc('thread.settle', { threadId: id, settled: !t.settledAt })); }}>
                    {t.settledAt ? <><RotateCcw />Unsettle</> : <><Check />Mark settled</>}
                  </MenuItem>
                  <MenuItem onClick={() => { close(); setRenaming(true); }}><Pencil />Rename</MenuItem>
                  <MenuItem danger onClick={() => { close(); setConfirmDelete(true); }}><Trash2 />Delete thread</MenuItem>
                </>
              )}
            </Menu>
          </div>
        }
      />
      {confirmDelete && (
        <div className="gutter border-b border-border bg-error-surface py-2">
          <div className="lane flex flex-wrap items-center gap-2 text-[13px]">
            <span className="flex-1 text-error">Delete this thread and its history?</span>
            <Button variant="destructive" size="sm" onClick={async () => { await act(rpc('thread.delete', { threadId: id })); go({ name: 'workspace', id: t.workspaceId }); }}>Delete</Button>
            <Button variant="ghost-muted" size="sm" onClick={() => setConfirmDelete(false)}>Cancel</Button>
          </div>
        </div>
      )}

      <div ref={scroller} className="min-h-0 flex-1 overflow-y-auto"
        onScroll={(e) => { const el = e.currentTarget; stick.current = el.scrollHeight - el.scrollTop - el.clientHeight < 80; }}>
        <div className="gutter lane flex flex-col gap-5 py-6">
          {list.map((b, i) => b.kind === 'work'
            ? <WorkGroup key={`w${b.tools[0].seq}`} tools={b.tools} />
            : <div key={`${b.item.kind}${b.item.seq}-${i}`} data-seq={b.item.seq} className="flex flex-col"><ItemView it={b.item} threadId={id} /></div>)}
        </div>
      </div>

      <Composer threadId={id} busy={busy} thread={t} note={note}
        footer={<AgentPicker value={{ profileId: t.profileId, model: t.model, effort: t.effort, mode: t.permissionMode }}
          onChange={(v) => changeAgent(v)} crossProfileNote="Picking a model here continues this chat as a branch on {name}." />}
      />
    </div>
  );
}
const EMPTY: StoredEvent[] = [];

function toolIcon(name: string) {
  const n = name.toLowerCase();
  if (n === 'bash' || n === 'shell' || n.includes('terminal') || n.includes('command')) return SquareTerminal;
  if (n.includes('edit') || n.includes('write') || n.includes('patch')) return FilePen;
  if (n.includes('web') || n.includes('fetch') || n.includes('search')) return Globe;
  return Wrench;
}

function WorkGroup({ tools }: { tools: Extract<Item, { kind: 'tool' }>[] }) {
  const running = tools.some((t) => t.output === undefined);
  const failed = tools.filter((t) => t.isError).length;
  const edits = tools.filter((t) => t.diff).length;
  const [open, setOpen] = useState(false);
  return (
    <div className="flex flex-col">
      <button onClick={() => setOpen((v) => !v)} className="flex items-center gap-1.5 self-start rounded-md py-0.5 text-xs text-muted-foreground hover:text-foreground">
        <ChevronRight className={`size-3.5 transition-transform ${open ? 'rotate-90' : ''}`} />
        {running ? <span className="shimmer">Working</span> : <span>{tools.length} tool {tools.length === 1 ? 'call' : 'calls'}</span>}
        {edits > 0 && <span>· {edits} {edits === 1 ? 'edit' : 'edits'}</span>}
        {failed > 0 && <span className="text-error">· {failed} failed</span>}
        {edits > 0 && <DiffStat diff={tools.filter((t) => t.diff).map((t) => t.diff).join('\n')} />}
      </button>
      {open && (
        <div className="mt-1.5 ml-1.5 flex flex-col border-l border-border pl-3">
          {tools.map((t) => <ToolRow key={t.id} t={t} />)}
        </div>
      )}
      {!open && running && <ToolRow t={tools[tools.length - 1]} compact />}
    </div>
  );
}

function ToolRow({ t, compact }: { t: Extract<Item, { kind: 'tool' }>; compact?: boolean }) {
  const [open, setOpen] = useState(false);
  const Icon = toolIcon(t.name);
  return (
    <div className={compact ? 'mt-1 ml-5' : ''}>
      <button onClick={() => setOpen((v) => !v)} className="flex w-full min-w-0 items-center gap-2 py-1 text-left text-xs text-muted-foreground hover:text-foreground">
        <Icon className="size-3.5 shrink-0" />
        <span className="shrink-0 font-medium text-foreground/80">{t.name}</span>
        <span className="min-w-0 flex-1 truncate font-mono text-2xs">{t.input.split('\n')[0]}</span>
        {t.diff && <DiffStat diff={t.diff} />}
        {t.output === undefined ? <Loader2 className="size-3.5 shrink-0 animate-spin" />
          : t.isError ? <X className="size-3.5 shrink-0 text-error" /> : <Check className="size-3.5 shrink-0 text-success" />}
      </button>
      {open && (
        <div className="my-1 overflow-hidden rounded-lg border border-border bg-card">
          {t.diff ? <DiffView diff={t.diff} /> : <pre className="max-h-64 overflow-auto px-3 py-2 font-mono text-2xs whitespace-pre-wrap">{t.input}</pre>}
          {t.output !== undefined && !(t.diff && !t.isError) && <pre className={`max-h-64 overflow-auto border-t border-border px-3 py-2 font-mono text-2xs whitespace-pre-wrap ${t.isError ? 'text-error' : 'text-muted-foreground'}`}>{t.output}</pre>}
        </div>
      )}
    </div>
  );
}

function BranchMenu({ threadId, seq }: { threadId: string; seq: number }) {
  const { profiles, go } = useStore();
  const fork = async (profileId?: string) => {
    const f = await act(rpc('thread.fork', { threadId, atSeq: seq, profileId }));
    if (f) go({ name: 'thread', id: f.id });
  };
  return (
    <Menu align="start" side="top" trigger={(t) => (
      <button onClick={t} className="flex h-6 items-center gap-1 rounded-md px-1.5 text-2xs text-faint transition-colors hover:bg-accent hover:text-foreground">
        <GitBranch className="size-3" /> Branch
      </button>
    )}>
      {(close) => (
        <>
          <MenuItem onClick={() => { close(); fork(); }}><GitBranch />Same profile</MenuItem>
          <div className="my-1 border-t border-border" />
          <MenuLabel>Continue with</MenuLabel>
          {profiles.map((p) => (
            <MenuItem key={p.id} onClick={() => { close(); fork(p.id); }}>
              <ProviderLogo provider={p.provider} className="mx-0.5 size-3.5" />{p.name}
            </MenuItem>
          ))}
        </>
      )}
    </Menu>
  );
}

function ItemView({ it, threadId }: { it: Item; threadId: string }) {
  const [open, setOpen] = useState(false);
  switch (it.kind) {
    case 'user':
      return (
        <div className="flex max-w-[85%] flex-col items-end gap-1.5 self-end">
          {it.attachments?.length ? <SentAttachments items={it.attachments} /> : null}
          {it.text && <div className="prose-msg rounded-2xl rounded-br-md bg-message px-3.5 py-2 text-[14px]">{it.text}</div>}
        </div>
      );
    case 'assistant':
      return <div className="text-[14px]"><Markdown text={it.text} /></div>;
    case 'reasoning':
      return (
        <button onClick={() => setOpen((v) => !v)} className="flex flex-col items-start gap-1 text-left text-xs text-muted-foreground hover:text-foreground">
          <span className="flex items-center gap-1.5"><ChevronRight className={`size-3.5 transition-transform ${open ? 'rotate-90' : ''}`} />Thought</span>
          {open && <div className="prose-msg ml-5 border-l border-border pl-3 text-muted-foreground">{it.text}</div>}
        </button>
      );
    case 'approval':
      return <ApprovalCard it={it} threadId={threadId} />;
    case 'note':
      // Errors are content the user must read; info notes (model switch, restart) are quiet dividers.
      if (it.tone === 'error')
        return (
          <div className="flex items-start gap-2 rounded-lg border border-error/25 bg-error-surface px-3 py-2 text-xs text-error">
            <CircleAlert className="mt-px size-3.5 shrink-0" />
            <span className="min-w-0 break-words">{it.text}</span>
          </div>
        );
      return (
        <div className="flex items-center gap-3 py-1 text-2xs text-faint" role="note">
          <span className="h-px flex-1 bg-border" />
          <span className="max-w-[80%] text-center">{it.text}</span>
          <span className="h-px flex-1 bg-border" />
        </div>
      );
    case 'turn_end':
      return (
        <div className="group -mt-4 -mb-1 flex h-5 items-center">
          <span className="reveal"><BranchMenu threadId={threadId} seq={it.seq} /></span>
        </div>
      );
    default:
      return null;
  }
}

function ApprovalCard({ it, threadId }: { it: Extract<Item, { kind: 'approval' }>; threadId: string }) {
  const respond = (decision: 'allow' | 'allow_session' | 'deny') => act(rpc('thread.respond', { threadId, approvalId: it.id, decision }));
  const label: Record<string, string> = { allow: 'Allowed once', allow_session: 'Allowed for session', deny: 'Denied' };
  const [open, setOpen] = useState(false);
  if (it.decision) {
    // Resolved: one quiet line, expandable.
    const denied = it.decision === 'deny';
    return (
      <div className="flex flex-col">
        <button onClick={() => setOpen((v) => !v)} className="flex min-w-0 items-center gap-2 self-start py-0.5 text-xs text-muted-foreground hover:text-foreground">
          {denied ? <X className="size-3.5 shrink-0 text-error" /> : <Check className="size-3.5 shrink-0 text-success" />}
          <span className="shrink-0">{label[it.decision]}</span>
          <span className="min-w-0 truncate font-mono text-2xs text-faint">{it.title.replace(/^Run:\s*/, '')}</span>
        </button>
        {open && it.detail && <pre className="mt-1 ml-5 max-h-48 overflow-auto rounded-lg border border-border bg-card px-3 py-2 font-mono text-2xs whitespace-pre-wrap text-muted-foreground">{it.detail}</pre>}
      </div>
    );
  }
  return (
    <div className="overflow-hidden rounded-xl border border-warning/35 bg-card">
      <div className="flex items-center gap-2 px-4 pt-3 text-[13px]">
        <ShieldAlert className="size-4 shrink-0 text-warning" />
        <span className="font-medium">Approval needed</span>
        <span className="font-mono text-2xs text-muted-foreground">{it.tool}</span>
      </div>
      <pre className="mx-4 mt-2 max-h-48 overflow-auto rounded-lg bg-muted px-3 py-2 font-mono text-xs whitespace-pre-wrap">{it.detail || it.title}</pre>
      <div className="flex flex-wrap items-center gap-2 px-4 py-3">
        <Button variant="primary" size="sm" onClick={() => respond('allow')}>Allow once</Button>
        <Button size="sm" onClick={() => respond('allow_session')}>Allow for session</Button>
        <Button variant="ghost-muted" size="sm" className="ml-auto hover:!text-error" onClick={() => respond('deny')}>Deny</Button>
      </div>
    </div>
  );
}

function WorkingPill({ thread }: { thread: Thread }) {
  const [now, setNow] = useState(Date.now());
  useEffect(() => { const t = setInterval(() => setNow(Date.now()), 1000); return () => clearInterval(t); }, []);
  const secs = Math.max(0, Math.round((now - thread.updatedAt) / 1000));
  const waiting = thread.status === 'awaiting_approval';
  return (
    <div className="mb-2 flex justify-center">
      <div className="pop-in flex h-7 items-center gap-2 rounded-full border border-border bg-popover px-3 text-2xs shadow-float">
        <StatusGlyph status={thread.status} />
        <span className={waiting ? 'text-warning' : 'text-foreground'}>{waiting ? 'Waiting for your approval' : 'Working'}</span>
        {!waiting && <span className="font-mono text-faint tabular-nums">{Math.floor(secs / 60)}:{String(secs % 60).padStart(2, '0')}</span>}
      </div>
    </div>
  );
}

function Composer({ threadId, busy, footer, note, thread }: { threadId: string; busy: boolean; footer: React.ReactNode; note?: string; thread: Thread }) {
  const key = `draft:${threadId}`;
  const [text, setText] = useState(() => { try { return localStorage.getItem(key) ?? ''; } catch { return ''; } });
  const att = useAttachments();
  useEffect(() => { try { text ? localStorage.setItem(key, text) : localStorage.removeItem(key); } catch {} }, [key, text]);
  const canSend = (text.trim() || att.items.length) && !att.busy;
  const send = async () => {
    if (!canSend) return;
    const v = text.trim();
    const attachments = att.items;
    setText('');
    att.clear();
    await act(rpc('thread.send', { threadId, text: v, attachments }));
  };
  return (
    <div className="safe-bottom gutter pt-1">
      <div className="lane">
        {busy && <WorkingPill thread={thread} />}
        {note && <div className="px-2 pb-1.5 text-2xs text-muted-foreground">{note}</div>}
        <div className="rounded-2xl border border-input bg-card transition-colors focus-within:border-foreground/25" onDrop={att.onDrop} onDragOver={(e) => e.preventDefault()}>
          {(att.items.length > 0 || att.busy) && <div className="px-3 pt-3"><AttachmentChips items={att.items} busy={att.busy} onRemove={att.remove} /></div>}
          <textarea id="composer" rows={1} placeholder={busy ? 'Send a follow-up…' : 'Reply…'} value={text}
            onChange={(e) => setText(e.target.value)} onPaste={att.onPaste}
            onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey && !('ontouchstart' in window)) { e.preventDefault(); send(); } }}
            className="block max-h-48 min-h-[44px] w-full resize-none bg-transparent px-3.5 pt-3 pb-1 text-[16px] outline-none placeholder:text-muted-foreground/70 sm:text-[14px]"
            style={{ fieldSizing: 'content' } as any} />
          <div className="flex items-center gap-1 px-2 pb-2">
            <AttachButton onFiles={att.add} />
            {footer}
            <span className="ml-auto" />
            <ContextMeter usage={thread.usage} />
            {busy && !canSend ? (
              <Button variant="outline" size="icon" className="!size-8 rounded-full" aria-label="Stop" onClick={() => act(rpc('thread.interrupt', { threadId }))}>
                <Square className="!size-3 fill-current" />
              </Button>
            ) : (
              <Button variant="primary" size="icon" className="!size-8 rounded-full" aria-label="Send" onClick={send} disabled={!canSend}>
                <ArrowUp />
              </Button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
