// Home: start a thread, after T3 Code's new-thread screen.
// "What should we build in {project}?" where the project name opens a picker
// (projects, No project, Add project); "or start without a project" switches to a scratch chat.
import { useEffect, useMemo, useRef, useState } from 'react';
import { Bell, Check, FolderPlus, LayoutGrid, Search, SquareDashed, X } from 'lucide-react';
import { currentEndpoint, enable, support } from '../notifications';
import { SCRATCH_WORKSPACE_ID, type Workspace } from '@agent-plane/shared';
import { useAttachments } from '../attach';
import { Composer } from '../composer';
import { Monogram, showAddWorkspace } from '../launcher';
import { modeFor, type AgentChoice } from '../models';
import { act, useStore } from '../store';
import { Button, MoreHorizontalButton, StatusGlyph, timeAgo, TopBar } from '../ui';
import { ProviderLogo } from '../logos';
import { rpc } from '../ws';
import { sortThreads } from './Workspaces';

const LAST_KEY = 'start:workspace';

export function Start({ workspaceId }: { workspaceId?: string }) {
  const { workspaces, threads, profiles, caps, go } = useStore();
  const projects = useMemo(() => workspaces.filter((w) => w.id !== SCRATCH_WORKSPACE_ID), [workspaces]);

  // Which project: the route's, else the last one used here, else the most recently active, else No project.
  const initial = useMemo(() => {
    if (workspaceId) return workspaceId;
    let last: string | null = null;
    try { last = localStorage.getItem(LAST_KEY); } catch {}
    if (last && workspaces.some((w) => w.id === last)) return last;
    const recent = Object.values(threads).filter((t) => t.workspaceId !== SCRATCH_WORKSPACE_ID).sort((a, b) => b.updatedAt - a.updatedAt)[0];
    return recent?.workspaceId ?? projects[0]?.id ?? SCRATCH_WORKSPACE_ID;
  }, [workspaceId]); // eslint-disable-line react-hooks/exhaustive-deps
  const [wsId, setWsId] = useState(initial);
  useEffect(() => { setWsId(initial); }, [initial]);
  const ws = workspaces.find((w) => w.id === wsId);
  const scratch = wsId === SCRATCH_WORKSPACE_ID;
  const pick = (id: string) => { setWsId(id); try { localStorage.setItem(LAST_KEY, id); } catch {} };

  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const att = useAttachments();
  const settings = useStore((s) => s.settings);
  const defaultProfile = ws?.defaultProfileId ?? settings?.defaultProfileId ?? profiles[0]?.id ?? '';
  const [choice, setChoice] = useState<AgentChoice>(() => ({ profileId: defaultProfile, model: null, effort: null, mode: modeFor(caps, profiles.find((p) => p.id === defaultProfile), settings?.defaultMode ?? undefined) }));
  useEffect(() => {
    if (!choice.profileId && defaultProfile) setChoice((c) => ({ ...c, profileId: defaultProfile, mode: modeFor(caps, profiles.find((p) => p.id === defaultProfile), settings?.defaultMode ?? undefined) }));
  }, [defaultProfile]); // eslint-disable-line react-hooks/exhaustive-deps

  const ready = !!(text.trim() || att.items.length) && !att.busy && !!choice.profileId && !!ws;
  const start = async () => {
    if (!ready || busy) return;
    setBusy(true);
    const t = await act(rpc('thread.create', {
      workspaceId: wsId, profileId: choice.profileId, text: text.trim(), attachments: att.items,
      permissionMode: choice.mode, model: choice.model, effort: choice.effort,
    }));
    setBusy(false);
    if (t) { setText(''); att.clear(); go({ name: 'thread', id: t.id }); }
  };

  const open = useMemo(() => Object.values(threads).filter((t) => t.workspaceId === wsId && !t.settledAt).sort(sortThreads), [threads, wsId]);

  if (!profiles.length) {
    return (
      <div className="flex min-h-0 flex-1 flex-col">
        <TopBar crumbs={[{ label: 'Welcome' }]} />
        <div className="gutter mx-auto flex w-full max-w-md flex-1 flex-col items-center justify-center gap-3 pb-[12vh] text-center">
          <h1 className="text-[28px] leading-9 font-normal tracking-[-0.03em]">Connect your agents</h1>
          <p className="text-[13px] leading-relaxed text-muted-foreground">Add a profile for each account you use: Claude Code work and personal, Codex, Cursor, or any ACP agent.</p>
          <Button variant="primary" onClick={() => go({ name: 'profiles' })}>Set up profiles</Button>
        </div>
      </div>
    );
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <TopBar
        crumbs={[
          scratch ? { icon: <SquareDashed className="size-4 text-faint" />, label: 'No project' } : { icon: ws ? <Monogram name={ws.name} small /> : undefined, label: ws?.name ?? '' },
          { label: 'New thread' },
        ]}
        right={
          <div className="flex items-center gap-0.5">
            <span className="md:hidden"><IconLink label="Threads and projects" onClick={() => go({ name: 'workspaces' })}><LayoutGrid className="size-4" /></IconLink></span>
            <span className="md:hidden"><IconLink label="Search" onClick={() => go({ name: 'search' })}><Search className="size-4" /></IconLink></span>
            {!scratch && ws && <MoreHorizontalButton label={`Open ${ws.name}`} onClick={() => go({ name: 'workspace', id: ws.id })} />}
          </div>
        }
      />
      <div className="min-h-0 flex-1 overflow-y-auto">
        <div className="gutter mx-auto flex w-full max-w-[44rem] flex-col">
          <div className={`flex flex-col justify-center ${open.length ? 'min-h-[calc(72dvh-44px)] pt-8' : 'min-h-[calc(100dvh-44px-env(safe-area-inset-top,0px))] pb-[8vh]'}`}>
          <div className="mb-6 flex flex-col items-center gap-2 text-center">
            <h1 className="text-[28px] leading-9 font-normal tracking-[-0.03em] text-balance sm:text-[34px] sm:leading-[42px]">
              {scratch ? 'What should we work on?' : <>What should we build in <ProjectPicker current={ws} projects={projects} onPick={pick} />?</>}
            </h1>
            {scratch ? (
              projects.length ? <ProjectPicker current={ws} projects={projects} onPick={pick} asSubtitle /> : <span className="text-[15px] text-foreground/90">No project</span>
            ) : (
              <button onClick={() => pick(SCRATCH_WORKSPACE_ID)} className="text-[15px] text-muted-foreground transition-colors hover:text-foreground">or start without a project</button>
            )}
          </div>

          <NotifyNudge />
          <Composer id="start" value={text} onText={setText} placeholder={scratch ? 'Ask anything. / commands' : 'Ask anything. @ files, $ skills, / commands'} workspaceId={wsId} filesEnabled={!scratch}
            onSubmit={start} canSubmit={ready && !busy} att={att} choice={choice} onChoice={setChoice} autoFocus rows={2} />
          </div>

          {open.length > 0 && (
            <section className="flex flex-col pb-12">
              <h2 className="px-2 pb-1 text-xs text-faint">Open in {scratch ? 'No project' : ws?.name}</h2>
              {open.map((t) => <RecentRow key={t.id} id={t.id} />)}
            </section>
          )}
        </div>
      </div>
    </div>
  );
}

/** One-line prompt to turn on notifications, on phones only, until done or dismissed. */
function NotifyNudge() {
  const [show, setShow] = useState(false);
  const [busy, setBusy] = useState(false);
  const notify = useStore((st) => st.notify);
  useEffect(() => {
    let dismissed = false;
    try { dismissed = localStorage.getItem('nudge:notify') === 'off'; } catch {}
    const phone = matchMedia('(max-width: 767px)').matches;
    if (dismissed || !phone || !support().ok) return;
    currentEndpoint().then((e) => setShow(!e)).catch(() => {});
  }, []);
  if (!show) return null;
  const hide = () => { setShow(false); try { localStorage.setItem('nudge:notify', 'off'); } catch {} };
  return (
    <div className="mb-3 flex items-center gap-2 rounded-xl border border-border bg-card px-3 py-2 text-xs">
      <Bell className="size-3.5 shrink-0 text-muted-foreground" />
      <span className="flex-1 text-muted-foreground">Get notified when an agent needs you</span>
      <button disabled={busy} onClick={async () => {
        setBusy(true);
        try { await enable(); setShow(false); notify('Notifications are on for this device.'); } catch (e: any) { notify(e?.message ?? String(e)); }
        setBusy(false);
      }} className="font-medium text-foreground">{busy ? 'Turning on…' : 'Turn on'}</button>
      <button aria-label="Dismiss" onClick={hide} className="text-faint hover:text-foreground"><X className="size-3.5" /></button>
    </div>
  );
}

function IconLink({ label, onClick, children }: { label: string; onClick: () => void; children: React.ReactNode }) {
  return <button type="button" aria-label={label} title={label} onClick={onClick} className="flex size-7 items-center justify-center rounded-md text-muted-foreground hover:bg-accent hover:text-foreground">{children}</button>;
}

function RecentRow({ id }: { id: string }) {
  const t = useStore((s) => s.threads[id]);
  const provider = useStore((s) => s.profiles.find((p) => p.id === t?.profileId)?.provider);
  const go = useStore((s) => s.go);
  if (!t) return null;
  return (
    <button onClick={() => go({ name: 'thread', id })} className="flex items-center gap-3 rounded-lg px-2 py-2 text-left transition-colors hover:bg-accent">
      <StatusGlyph status={t.status} />
      <span className="min-w-0 flex-1">
        <span className="block truncate text-[14px]">{t.title}</span>
        <span className="block truncate text-xs text-muted-foreground">
          {t.status === 'awaiting_approval' ? <span className="text-warning">Waiting for approval</span> : t.status === 'error' ? <span className="text-error">Failed</span> : t.lastLine}
        </span>
      </span>
      {provider && <ProviderLogo provider={provider} className="size-3.5" />}
      <span className="w-7 text-right text-xs text-faint tabular-nums">{timeAgo(t.updatedAt)}</span>
    </button>
  );
}

/** The underlined project name in the heading; opens a searchable project list. */
function ProjectPicker({ current, projects, onPick, asSubtitle }: { current?: Workspace; projects: Workspace[]; onPick: (id: string) => void; asSubtitle?: boolean }) {
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState('');
  const [active, setActive] = useState(0);
  const ref = useRef<HTMLSpanElement>(null);
  const input = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!open) return;
    setQ(''); setActive(0);
    setTimeout(() => input.current?.focus(), 0);
    const onDown = (e: PointerEvent) => { if (!ref.current?.contains(e.target as Node)) setOpen(false); };
    document.addEventListener('pointerdown', onDown);
    return () => document.removeEventListener('pointerdown', onDown);
  }, [open]);

  const term = q.trim().toLowerCase();
  const rows: { key: string; label: string; icon: React.ReactNode; selected?: boolean; run: () => void }[] = [
    ...projects.filter((p) => !term || p.name.toLowerCase().includes(term)).map((p) => ({
      key: p.id, label: p.name, icon: <Monogram name={p.name} small />, selected: current?.id === p.id, run: () => onPick(p.id),
    })),
    ...(!term || 'no project'.includes(term) ? [{ key: SCRATCH_WORKSPACE_ID, label: 'No project', icon: <SquareDashed className="size-4 text-faint" />, selected: current?.id === SCRATCH_WORKSPACE_ID, run: () => onPick(SCRATCH_WORKSPACE_ID) }] : []),
    { key: '__add', label: 'Add project', icon: <FolderPlus className="size-4 text-muted-foreground" />, run: showAddWorkspace },
  ];
  const choose = (i: number) => { rows[i]?.run(); setOpen(false); };

  return (
    <span ref={ref} className="relative inline-block">
      <button type="button" onClick={() => setOpen((v) => !v)} aria-haspopup="listbox" aria-expanded={open}
        className={asSubtitle
          ? 'text-[15px] text-foreground/90 underline decoration-faint decoration-1 underline-offset-4 transition-colors hover:decoration-foreground'
          : 'underline decoration-faint decoration-2 underline-offset-[6px] transition-colors hover:decoration-foreground'}>
        {asSubtitle ? 'No project' : current?.name}
      </button>
      {open && (
        <div role="listbox" className="pop-in absolute top-full left-1/2 z-40 mt-2 w-72 max-w-[calc(100vw-24px)] -translate-x-1/2 rounded-xl border border-border bg-popover p-1 text-left text-[13px] font-normal tracking-normal shadow-float">
          <div className="flex items-center gap-2 border-b border-border px-2 pb-1">
            <Search className="size-3.5 text-faint" />
            <input ref={input} id="project-search" value={q} placeholder="Search projects…" autoComplete="off"
              onChange={(e) => { setQ(e.target.value); setActive(0); }}
              onKeyDown={(e) => {
                if (e.key === 'ArrowDown') { e.preventDefault(); setActive((a) => Math.min(rows.length - 1, a + 1)); }
                else if (e.key === 'ArrowUp') { e.preventDefault(); setActive((a) => Math.max(0, a - 1)); }
                else if (e.key === 'Enter') { e.preventDefault(); choose(active); }
                else if (e.key === 'Escape') setOpen(false);
              }}
              className="h-8 min-w-0 flex-1 bg-transparent text-[16px] outline-none placeholder:text-faint sm:text-[13px]" />
          </div>
          <div className="max-h-72 overflow-y-auto pt-1">
            {rows.map((r, i) => (
              <button key={r.key} type="button" role="option" aria-selected={!!r.selected} onMouseMove={() => setActive(i)} onClick={() => choose(i)}
                className={`flex h-8 w-full items-center gap-2 rounded-md px-2 text-left ${active === i ? 'bg-accent' : ''} ${r.key === '__add' ? 'mt-1 text-muted-foreground' : ''}`}>
                {r.icon}
                <span className="min-w-0 flex-1 truncate">{r.label}</span>
                {r.selected && <Check className="size-3.5 shrink-0" />}
              </button>
            ))}
          </div>
        </div>
      )}
    </span>
  );
}
