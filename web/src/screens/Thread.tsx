import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { AgentEvent, PermissionMode, StoredEvent } from '@agent-plane/shared';
import { act, subscribe, unsubscribe, useStore } from '../store';
import { Button, MODE_LABEL, ProfileChip, StatusPill, TopBar, useProfile } from '../ui';
import { rpc } from '../ws';

type Item =
  | { kind: 'user'; seq: number; text: string }
  | { kind: 'assistant'; seq: number; id: string; text: string; final: boolean }
  | { kind: 'reasoning'; seq: number; text: string }
  | { kind: 'tool'; seq: number; id: string; name: string; input: string; output?: string; isError?: boolean }
  | { kind: 'approval'; seq: number; id: string; title: string; detail: string; decision?: string }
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
      case 'user': items.push({ kind: 'user', seq, text: e.text }); break;
      case 'text_delta': {
        const cur = byText.get(e.id);
        if (cur) { cur.text += e.text; cur.seq = seq; }
        else { const it = { kind: 'assistant' as const, seq, id: e.id, text: e.text, final: false }; byText.set(e.id, it); items.push(it); }
        break;
      }
      case 'text': {
        const cur = byText.get(e.id);
        if (cur) { cur.text = e.text; cur.final = true; cur.seq = seq; }
        else { const it = { kind: 'assistant' as const, seq, id: e.id, text: e.text, final: true }; byText.set(e.id, it); items.push(it); }
        break;
      }
      case 'reasoning': items.push({ kind: 'reasoning', seq, text: e.text }); break;
      case 'tool_call': { const it = { kind: 'tool' as const, seq, id: e.id, name: e.name, input: e.input }; byTool.set(e.id, it); items.push(it); break; }
      case 'tool_result': { const it = byTool.get(e.id); if (it) { it.output = e.output; it.isError = e.isError; it.seq = seq; } break; }
      case 'approval_request': { const it = { kind: 'approval' as const, seq, id: e.id, title: e.title, detail: e.detail }; byApproval.set(e.id, it); items.push(it); break; }
      case 'approval_resolved': { const it = byApproval.get(e.id); if (it) it.decision = e.decision; break; }
      case 'error': items.push({ kind: 'note', seq, text: e.message, tone: 'error' }); break;
      case 'info': items.push({ kind: 'note', seq, text: e.message, tone: 'info' }); break;
      case 'turn_end': items.push({ kind: 'turn_end', seq }); break;
    }
  }
  return items;
}

export function ThreadView({ id }: { id: string }) {
  const { go, caps } = useStore();
  const t = useStore((s) => s.threads[id]);
  const events = useStore((s) => s.events[id]) ?? EMPTY;
  const profile = useProfile(t?.profileId);
  const parent = useStore((s) => (t?.parentThreadId ? s.threads[t.parentThreadId] : undefined));
  const items = useMemo(() => fold(events), [events]);
  const scroller = useRef<HTMLDivElement>(null);
  const stick = useRef(true);
  const [menu, setMenu] = useState(false);

  useEffect(() => { subscribe(id).catch(() => {}); return () => unsubscribe(id); }, [id]);
  useLayoutEffect(() => {
    const el = scroller.current;
    if (el && stick.current) el.scrollTop = el.scrollHeight;
  }, [items]);

  if (!t) return <div className="p-6 text-muted">Thread not found.</div>;
  const modes = (profile && caps[profile.provider]?.modes) || [];
  const note = profile && caps[profile.provider]?.note;
  const busy = t.status === 'running' || t.status === 'awaiting_approval';

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <TopBar
        back={() => go({ name: 'workspace', id: t.workspaceId })}
        title={<span className="flex items-center gap-2"><span className="truncate">{t.title}</span></span>}
        right={
          <div className="relative flex items-center gap-1">
            <StatusPill t={t} />
            <Button kind="ghost" aria-label="Thread menu" onClick={() => setMenu((v) => !v)}>•••</Button>
            {menu && (
              <div className="absolute top-10 right-0 z-20 flex w-48 flex-col rounded-lg border border-line bg-panel p-1 text-sm shadow-lg" onClick={() => setMenu(false)}>
                <button className="rounded px-3 py-2 text-left hover:bg-sunken" onClick={() => act(rpc('thread.settle', { threadId: id, settled: !t.settledAt }))}>{t.settledAt ? 'Unsettle' : 'Mark settled'}</button>
                <button className="rounded px-3 py-2 text-left hover:bg-sunken" onClick={async () => {
                  const title = window.prompt?.('Rename thread', t.title);
                  if (title) act(rpc('thread.rename', { threadId: id, title }));
                }}>Rename</button>
                <button className="rounded px-3 py-2 text-left text-danger hover:bg-sunken" onClick={async () => {
                  if (window.confirm?.('Delete this thread?')) { await act(rpc('thread.delete', { threadId: id })); go({ name: 'workspace', id: t.workspaceId }); }
                }}>Delete</button>
              </div>
            )}
          </div>
        }
      />
      <div className="gutter flex flex-wrap items-center gap-2 border-b border-line py-1.5 text-xs">
        <ProfileChip profile={profile} />
        <select id="thread-mode" aria-label="Permissions" className="rounded-md border border-line bg-panel px-1.5 py-0.5" value={t.permissionMode}
          onChange={(e) => act(rpc('thread.setMode', { threadId: id, mode: e.target.value as PermissionMode }))}>
          {modes.map((m) => <option key={m} value={m}>{MODE_LABEL[m]}</option>)}
        </select>
        {parent && <button className="truncate text-muted underline-offset-2 hover:underline" onClick={() => go({ name: 'thread', id: parent.id })}>⑂ from {parent.title}</button>}
        {t.settledAt && <span className="rounded-full bg-sunken px-2 py-0.5 text-muted">Settled</span>}
      </div>
      {note && <div className="gutter bg-sunken py-1 text-xs text-muted">{note}</div>}

      <div ref={scroller} className="min-h-0 flex-1 overflow-y-auto"
        onScroll={(e) => { const el = e.currentTarget; stick.current = el.scrollHeight - el.scrollTop - el.clientHeight < 80; }}>
        <div className="gutter mx-auto flex max-w-3xl flex-col gap-3 py-4">
          {items.map((it, i) => <ItemView key={`${it.kind}-${i}`} it={it} threadId={id} />)}
          {t.status === 'running' && <div className="dot-pulse text-sm text-accent">Working…</div>}
        </div>
      </div>
      <Composer threadId={id} busy={busy} />
    </div>
  );
}
const EMPTY: StoredEvent[] = [];

function ForkButton({ threadId, seq }: { threadId: string; seq: number }) {
  const { profiles, go } = useStore();
  const [open, setOpen] = useState(false);
  const fork = async (profileId?: string) => {
    setOpen(false);
    const f = await act(rpc('thread.fork', { threadId, atSeq: seq, profileId }));
    if (f) go({ name: 'thread', id: f.id });
  };
  return (
    <span className="relative">
      <button className="text-xs text-muted hover:text-fg" onClick={() => setOpen((v) => !v)}>⑂ Branch from here</button>
      {open && (
        <div className="absolute bottom-6 left-0 z-20 flex w-56 flex-col rounded-lg border border-line bg-panel p-1 text-sm shadow-lg">
          <button className="rounded px-3 py-2 text-left hover:bg-sunken" onClick={() => fork()}>Same profile</button>
          <div className="px-3 pt-1 text-[11px] tracking-wider text-muted uppercase">Continue with</div>
          {profiles.map((p) => (
            <button key={p.id} className="flex items-center gap-2 rounded px-3 py-1.5 text-left hover:bg-sunken" onClick={() => fork(p.id)}>
              <span className="h-2 w-2 rounded-full" style={{ background: p.color }} />{p.name}
            </button>
          ))}
        </div>
      )}
    </span>
  );
}

function ItemView({ it, threadId }: { it: Item; threadId: string }) {
  const [open, setOpen] = useState(false);
  switch (it.kind) {
    case 'user':
      return <div className="prose-msg self-end rounded-2xl rounded-br-md bg-accent px-3.5 py-2 text-accent-fg" style={{ maxWidth: '85%' }}>{it.text}</div>;
    case 'assistant':
      return <div className="prose-msg"><Markdownish text={it.text} /></div>;
    case 'reasoning':
      return (
        <button onClick={() => setOpen((v) => !v)} className="text-left text-xs text-muted">
          {open ? <div className="prose-msg italic">{it.text}</div> : '▸ Thinking'}
        </button>
      );
    case 'tool':
      return (
        <div className={`rounded-lg border text-sm ${it.isError ? 'border-danger/40' : 'border-line'} bg-panel`}>
          <button onClick={() => setOpen((v) => !v)} className="flex w-full min-w-0 items-center gap-2 px-3 py-2 text-left">
            <span className="font-mono text-xs text-muted">{it.name}</span>
            <span className="min-w-0 flex-1 truncate font-mono text-xs">{it.input.split('\n')[0]}</span>
            <span className={`text-xs ${it.output === undefined ? 'dot-pulse text-accent' : it.isError ? 'text-danger' : 'text-ok'}`}>
              {it.output === undefined ? '…' : it.isError ? 'failed' : 'done'}
            </span>
          </button>
          {open && (
            <div className="border-t border-line">
              <pre className="max-h-72 overflow-auto px-3 py-2 font-mono text-xs whitespace-pre-wrap">{it.input}</pre>
              {it.output !== undefined && <pre className="max-h-72 overflow-auto border-t border-line bg-sunken px-3 py-2 font-mono text-xs whitespace-pre-wrap">{it.output}</pre>}
            </div>
          )}
        </div>
      );
    case 'approval':
      return <ApprovalCard it={it} threadId={threadId} />;
    case 'note':
      return <div className={`rounded-lg px-3 py-2 text-sm ${it.tone === 'error' ? 'bg-danger/10 text-danger' : 'bg-sunken text-muted'}`}>{it.text}</div>;
    case 'turn_end':
      return <div className="-mt-1"><ForkButton threadId={threadId} seq={it.seq} /></div>;
  }
}

function ApprovalCard({ it, threadId }: { it: Extract<Item, { kind: 'approval' }>; threadId: string }) {
  const respond = (decision: 'allow' | 'allow_session' | 'deny') => act(rpc('thread.respond', { threadId, approvalId: it.id, decision }));
  const label = { allow: 'Allowed', allow_session: 'Allowed for session', deny: 'Denied' } as Record<string, string>;
  return (
    <div className={`rounded-xl border p-3 ${it.decision ? 'border-line bg-panel' : 'border-warn bg-warn-bg'}`}>
      <div className="text-sm font-medium">{it.title}</div>
      {it.detail && <pre className="mt-2 max-h-48 overflow-auto rounded-md bg-sunken px-2 py-1.5 font-mono text-xs whitespace-pre-wrap">{it.detail}</pre>}
      {it.decision ? (
        <div className="mt-2 text-xs text-muted">{label[it.decision]}</div>
      ) : (
        <div className="mt-3 flex flex-wrap gap-2">
          <Button kind="primary" onClick={() => respond('allow')}>Allow</Button>
          <Button onClick={() => respond('allow_session')}>Allow for session</Button>
          <Button kind="danger" onClick={() => respond('deny')}>Deny</Button>
        </div>
      )}
    </div>
  );
}

/** Tiny formatter: fenced code blocks and inline code. Everything else stays as text. */
function Markdownish({ text }: { text: string }) {
  const parts = text.split(/```[\w-]*\n?([\s\S]*?)(?:```|$)/g);
  return (
    <>
      {parts.map((p, i) =>
        i % 2 ? <pre key={i}>{p}</pre> : (
          <span key={i}>{p.split(/(`[^`\n]+`)/g).map((s, j) => (s.startsWith('`') && s.endsWith('`') && s.length > 2 ? <code key={j}>{s.slice(1, -1)}</code> : s))}</span>
        ),
      )}
    </>
  );
}

function Composer({ threadId, busy }: { threadId: string; busy: boolean }) {
  const key = `draft:${threadId}`;
  const [text, setText] = useState(() => { try { return localStorage.getItem(key) ?? ''; } catch { return ''; } });
  useEffect(() => { try { text ? localStorage.setItem(key, text) : localStorage.removeItem(key); } catch {} }, [key, text]);
  const send = async () => {
    const v = text.trim();
    if (!v) return;
    setText('');
    await act(rpc('thread.send', { threadId, text: v }));
  };
  return (
    <div className="safe-bottom gutter border-t border-line bg-panel pt-2">
      <div className="mx-auto flex max-w-3xl items-end gap-2">
        <textarea id="composer" rows={1} placeholder={busy ? 'Agent is working…' : 'Reply…'} value={text}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => { if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) send(); }}
          className="max-h-40 min-h-[40px] flex-1 resize-none rounded-xl border border-line bg-bg px-3 py-2 text-[15px] outline-none focus:border-accent"
          style={{ fieldSizing: 'content' } as any} />
        {busy ? (
          <Button kind="danger" onClick={() => act(rpc('thread.interrupt', { threadId }))}>Stop</Button>
        ) : (
          <Button kind="primary" onClick={send} disabled={!text.trim()}>Send</Button>
        )}
      </div>
    </div>
  );
}

export type { AgentEvent };
