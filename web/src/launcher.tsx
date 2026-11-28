// Project launcher, after T3 Code's: a keyboard palette to open a project, create one
// (named folder + git init, optional private GitHub repo), add an existing folder by typing
// its path, or clone from a git URL / GitHub.
import { useEffect, useMemo, useRef, useState } from 'react';
import { ArrowLeft, Check, ChevronRight, CornerLeftUp, Folder, FolderGit2, FolderOpen, FolderPlus, Github, Link2, Loader2, Plus } from 'lucide-react';
import { SCRATCH_WORKSPACE_ID, type Workspace } from '@agent-plane/shared';
import { act, useStore } from './store';
import { Kbd } from './ui';
import { rpc } from './ws';

type Step = 'projects' | 'new' | 'existing' | 'folder' | 'git' | 'github';
type Row = { key: string; label: string; detail?: string; icon: React.ReactNode; hint?: React.ReactNode; trailing?: React.ReactNode; run: () => void };

let openLauncher: (step?: Step) => void = () => {};
export const showLauncher = () => openLauncher('projects');
/** Jump straight to creating a project. */
export const showAddWorkspace = () => openLauncher('new');

const initials = (name: string) => {
  const parts = name.split(/[\s\-_.]+/).filter(Boolean);
  return ((parts[0]?.[0] ?? '') + (parts[1]?.[0] ?? parts[0]?.[1] ?? '')).toUpperCase() || '·';
};
// Muted monogram tints, picked by name so a workspace keeps its colour.
const TINTS = ['#22c55e', '#ec4899', '#ef4444', '#3b82f6', '#a855f7', '#eab308', '#14b8a6', '#f97316'];
const tintFor = (s: string) => TINTS[[...s].reduce((h, c) => (h * 31 + c.charCodeAt(0)) >>> 0, 7) % TINTS.length];

export function Monogram({ name, small, muted }: { name: string; small?: boolean; muted?: boolean }) {
  const c = tintFor(name);
  // `muted` keeps a hint of the project colour without out-shouting the text next to it.
  const fg = muted ? `color-mix(in srgb, ${c} 45%, var(--muted-foreground))` : c;
  const bg = muted ? `color-mix(in srgb, ${c} 8%, transparent)` : `color-mix(in srgb, ${c} 14%, transparent)`;
  return (
    <span className={`flex shrink-0 items-center justify-center rounded-[4px] font-mono font-bold tracking-tight ${small ? 'size-4 text-[8px]' : 'size-5 text-[9px]'}`}
      style={{ color: fg, background: bg }}>{initials(name)}</span>
  );
}

const isMac = typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform);
const MOD = isMac ? '⌘' : 'Ctrl';

/** Split a typed path into the folder to list and the partial name being typed. */
function splitPath(raw: string): { dir: string; partial: string } {
  const v = raw.trim() || '~/';
  const i = v.lastIndexOf('/');
  if (i < 0) return { dir: '~', partial: v };
  return { dir: v.slice(0, i) || '/', partial: v.slice(i + 1) };
}
const tidy = (p: string, home: string) => (home && p.startsWith(home) ? '~' + p.slice(home.length) : p);

export function Launcher() {
  const { workspaces, threads, route, go, profiles } = useStore();
  const [open, setOpen] = useState(false);
  const [step, setStep] = useState<Step>('projects');
  const [q, setQ] = useState('');
  const [active, setActive] = useState(0);
  const [busy, setBusy] = useState(false);
  const [env, setEnv] = useState<{ home: string; projectsDir: string; githubLogin: string | null } | null>(null);
  const [ghPrivate, setGhPrivate] = useState(false);
  const [listing, setListing] = useState<{ path: string; dirs: string[] } | null>(null);
  const [listState, setListState] = useState<'loading' | 'ok' | 'missing'>('loading');
  const input = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);

  const enter = (s: Step, value = '') => { setStep(s); setQ(value); setActive(0); };
  openLauncher = (first: Step = 'projects') => { enter(first, first === 'folder' ? '~/' : ''); setGhPrivate(false); setOpen(true); };

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && !e.shiftKey && (e.key === 'k' || e.key === 'K')) { e.preventDefault(); openLauncher('projects'); }
    };
    addEventListener('keydown', onKey);
    return () => removeEventListener('keydown', onKey);
  }, []);
  useEffect(() => { if (open) setTimeout(() => input.current?.focus(), 0); }, [open, step]);
  useEffect(() => { if (open && !env) rpc('fs.home', {}).then(setEnv).catch(() => {}); }, [open]); // eslint-disable-line react-hooks/exhaustive-deps

  // Folder step: list the directory the typed path points into.
  const { dir: typedDir, partial } = splitPath(q);
  useEffect(() => {
    if (!open || step !== 'folder') return;
    let cancelled = false;
    setListState((st) => (st === 'ok' ? 'ok' : 'loading'));
    rpc('fs.list', { path: typedDir })
      .then((r) => { if (!cancelled) { setListing(r); setListState('ok'); } })
      .catch(() => { if (!cancelled) { setListing(null); setListState('missing'); } });
    return () => { cancelled = true; };
  }, [open, step, typedDir]);

  const currentWs = route.name === 'workspace' ? route.id : route.name === 'thread' ? threads[route.id]?.workspaceId : null;
  const close = () => { setOpen(false); setBusy(false); };
  const goTo = (w: Workspace) => { close(); go({ name: 'workspace', id: w.id }); };
  const defaultProfileId = profiles[0]?.id ?? null;
  const home = env?.home ?? '';

  const create = async () => {
    const value = q.trim();
    if (!value || busy) return;
    setBusy(true);
    const params = step === 'new' ? { source: 'new' as const, name: value, githubPrivate: ghPrivate }
      : step === 'git' ? { source: 'git' as const, url: value } : { source: 'github' as const, repo: value };
    const w = await act(rpc('workspace.createFrom', { ...params, defaultProfileId }));
    setBusy(false);
    if (w) goTo(w);
  };
  const addFolder = async (path: string) => {
    if (busy) return;
    const abs = path.replace(/\/+$/, '') || '/';
    setBusy(true);
    const existing = workspaces.find((w) => w.cwd === abs);
    const name = abs.split('/').filter(Boolean).pop() ?? 'Project';
    const w = existing ?? (await act(rpc('workspace.upsert', { name, cwd: abs, defaultProfileId })));
    setBusy(false);
    if (w) goTo(w);
  };
  const folderPath = () => (listing?.path ?? typedDir).replace(/\/+$/, '') + (partial && listing?.dirs.includes(partial) ? `/${partial}` : '');

  const rows: Row[] = useMemo(() => {
    const term = q.trim().toLowerCase();
    if (step === 'projects') {
      const sorted = workspaces.filter((w) => w.id !== SCRATCH_WORKSPACE_ID).sort((a, b) => (a.id === currentWs ? -1 : b.id === currentWs ? 1 : 0));
      const list: Row[] = sorted
        .filter((w) => !term || w.name.toLowerCase().includes(term) || w.cwd.toLowerCase().includes(term))
        .map((w, i) => ({
          key: w.id, label: w.name, icon: <Monogram name={w.name} />,
          detail: [w.id === currentWs ? 'Current' : 'Local', tidy(w.cwd, home)].join(' · '),
          hint: i < 9 ? <Kbd>{MOD}{i + 1}</Kbd> : undefined, run: () => goTo(w),
        }));
      if (!term || 'new project add'.includes(term))
        list.push({ key: '__new', label: 'New project', detail: 'Create a project or add an existing folder', icon: <Plus className="size-4 text-muted-foreground" />, run: () => enter('new') });
      return list;
    }
    if (step === 'new') {
      return [
        {
          key: 'gh', label: 'Create private repository on GitHub', detail: !env ? 'Checking GitHub login…' : env.githubLogin ?? 'Run gh auth login on your Mac to enable',
          icon: <Github className="size-4 text-muted-foreground" />,
          trailing: <span className={`flex size-4 items-center justify-center rounded border ${ghPrivate ? 'border-foreground bg-foreground text-background' : 'border-input'}`}>{ghPrivate && <Check className="size-3" />}</span>,
          run: () => env?.githubLogin && setGhPrivate((v) => !v),
        },
        { key: 'existing', label: 'Add existing project', detail: 'Open a folder or clone a repository', icon: <FolderPlus className="size-4 text-muted-foreground" />, trailing: <ChevronRight className="size-4 text-faint" />, run: () => enter('existing') },
      ];
    }
    if (step === 'existing') {
      const all: Row[] = [
        { key: 'folder', label: 'Local folder', detail: 'Browse a folder on this Mac', icon: <FolderOpen className="size-4 text-muted-foreground" />, run: () => enter('folder', '~/') },
        { key: 'git', label: 'Git URL', detail: 'Clone from a remote URL', icon: <Link2 className="size-4 text-muted-foreground" />, run: () => enter('git') },
        { key: 'github', label: 'GitHub repository', detail: 'Clone owner/repo with your GitHub login', icon: <Github className="size-4 text-muted-foreground" />, run: () => enter('github') },
      ];
      return all.filter((r) => !term || r.label.toLowerCase().includes(term));
    }
    if (step === 'folder') {
      const dirs = (listing?.dirs ?? []).filter((d) => !partial || d.toLowerCase().startsWith(partial.toLowerCase()));
      const base = tidy((listing?.path ?? typedDir).replace(/\/+$/, ''), home);
      return [
        ...(listing && base !== '/' && base !== '' ? [{ key: '__up', label: '..', icon: <CornerLeftUp className="size-4 text-faint" />, run: () => setQ(tidy(listing!.path.replace(/\/[^/]+\/?$/, '') || '/', home).replace(/\/?$/, '/')) }] : []),
        ...dirs.map((d) => ({ key: d, label: d, icon: <Folder className="size-4 text-muted-foreground" />, run: () => setQ(`${base}/${d}/`.replace(/^\/\//, '/')) })),
      ];
    }
    return [];
  }, [step, q, workspaces, currentWs, listing, env, ghPrivate, partial, typedDir, home]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => { setActive(step === 'folder' && rows[0]?.key === '__up' && rows.length > 1 ? 1 : 0); }, [q, step, listing]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { listRef.current?.querySelector<HTMLElement>(`[data-i="${active}"]`)?.scrollIntoView({ block: 'nearest' }); }, [active]);

  const back = () => {
    if (step === 'projects') return close();
    enter(step === 'new' ? 'projects' : step === 'existing' ? 'new' : 'existing');
  };
  const submit = () => {
    if (step === 'new' || step === 'git' || step === 'github') create();
    else if (step === 'folder') addFolder(folderPath());
  };
  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'Escape') { e.preventDefault(); close(); return; }
    if (e.key === 'Backspace' && !q) { e.preventDefault(); back(); return; }
    if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) { e.preventDefault(); submit(); return; }
    if (step === 'folder' && e.key === 'Backspace' && q.endsWith('/') && q.length > 2) {
      // Backspace past a slash climbs one folder, like T3.
      e.preventDefault();
      setQ(q.replace(/[^/]+\/$/, '') || '~/');
      return;
    }
    if (step === 'folder' && e.key === 'Tab') {
      e.preventDefault();
      const r = rows[active];
      if (r && r.key !== '__up') r.run();
      return;
    }
    if ((step === 'git' || step === 'github') && e.key === 'Enter') { e.preventDefault(); create(); return; }
    if (e.key === 'ArrowDown') { e.preventDefault(); setActive((a) => Math.min(rows.length - 1, a + 1)); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); setActive((a) => Math.max(0, a - 1)); }
    else if (e.key === 'Enter') {
      e.preventDefault();
      if (step === 'new' && !rows.length) create();
      else if (step === 'new' && active === 0 && !q.trim() && rows[0]) rows[0].run();
      else rows[active]?.run();
    }
    else if (step === 'projects' && (e.metaKey || e.ctrlKey) && /^[1-9]$/.test(e.key)) { e.preventDefault(); rows[+e.key - 1]?.run(); }
  };

  if (!open) return null;
  const placeholder: Record<Step, string> = {
    projects: 'Search projects…', new: 'Project name', existing: 'Search…', folder: '~/', git: 'https://github.com/owner/repo.git or git@…', github: 'owner/repo',
  };
  const action: Partial<Record<Step, string>> = { new: 'Create', folder: 'Add', git: 'Clone', github: 'Clone' };
  const canSubmit = step === 'folder' ? listState === 'ok' : !!q.trim();
  const toggleHint = step === 'new' && active === 0;

  return (
    <div className="fixed inset-0 z-50 flex items-start justify-center bg-black/50 px-3 pt-[10vh] backdrop-blur-sm" onPointerDown={(e) => { if (e.target === e.currentTarget) close(); }}>
      <div role="dialog" aria-label="Open or add a project" className="pop-in flex max-h-[72vh] w-full max-w-[600px] flex-col overflow-hidden rounded-[20px] border border-border bg-popover shadow-float">
        <div className="flex items-center gap-3 px-5 pt-4 pb-3">
          <button type="button" aria-label="Back" onClick={back} className="text-muted-foreground transition-colors hover:text-foreground"><ArrowLeft className="size-[18px]" /></button>
          <input ref={input} id="launcher-input" value={q} onChange={(e) => setQ(e.target.value)} onKeyDown={onKeyDown} placeholder={placeholder[step]}
            autoComplete="off" spellCheck={false} disabled={busy}
            className={`h-9 min-w-0 flex-1 bg-transparent text-[16px] outline-none placeholder:text-faint ${step === 'folder' ? 'font-mono text-[15px]' : ''}`} />
          {action[step] && (
            <button type="button" onClick={submit} disabled={!canSubmit || busy}
              className="flex h-8 shrink-0 items-center gap-1.5 rounded-lg border border-border pl-3 pr-1 text-[13px] transition-colors hover:bg-accent disabled:opacity-40">
              {busy ? <><Loader2 className="size-3.5 animate-spin" />{step === 'new' ? 'Creating' : step === 'folder' ? 'Adding' : 'Cloning'}</> : action[step]}
              {!busy && <span className="flex h-6 items-center rounded-md bg-muted px-1.5 text-xs text-muted-foreground">{MOD} Enter</span>}
            </button>
          )}
        </div>

        <div ref={listRef} className="min-h-0 flex-1 overflow-y-auto px-2 pb-2">
          {step === 'new' && (
            <div className="flex items-center gap-3 px-3 py-2.5">
              <FolderGit2 className="size-[18px] shrink-0 text-muted-foreground" />
              <span className="min-w-0">
                <span className="block text-[14px]">{q.trim() ? q.trim() : 'New project'}</span>
                <span className="block truncate text-xs text-muted-foreground">{env ? <>Goes in {tidy(env.projectsDir, home)}{q.trim() ? `/${q.trim()}` : ''}</> : 'Finding your projects folder…'}</span>
              </span>
            </div>
          )}
          {(step === 'git' || step === 'github') && (
            <div className="flex items-center gap-3 px-3 py-2.5">
              {step === 'git' ? <Link2 className="size-[18px] shrink-0 text-muted-foreground" /> : <Github className="size-[18px] shrink-0 text-muted-foreground" />}
              <span className="min-w-0">
                <span className="block text-[14px]">{step === 'git' ? 'Clone from URL' : 'Clone from GitHub'}</span>
                <span className="block truncate text-xs text-muted-foreground">Clones into {tidy(env?.projectsDir ?? '…', home)}{step === 'github' && env?.githubLogin ? ` · signed in as ${env.githubLogin}` : ''}</span>
              </span>
            </div>
          )}

          {rows.length > 0 && (
            <div className="px-3 pt-2 pb-1 text-xs text-faint">
              {step === 'projects' ? 'Projects' : step === 'new' ? 'Options' : step === 'existing' ? 'Sources' : 'Directories'}
            </div>
          )}
          {step === 'folder' && listState === 'ok' && listing && rows.filter((r) => r.key !== '__up').length === 0 && <div className="px-3 py-3 text-[13px] text-muted-foreground">No folders inside. Press {MOD} Enter to add {tidy(folderPath(), home)}.</div>}
          {step === 'folder' && listState === 'missing' && <div className="px-3 py-3 text-[13px] text-muted-foreground">{typedDir} is not a folder on this Mac.</div>}
          {step === 'folder' && listState === 'loading' && !listing && <div className="flex items-center gap-2 px-3 py-3 text-[13px] text-muted-foreground"><Loader2 className="size-3.5 animate-spin" />Reading folders…</div>}
          {rows.map((r, i) => (
            <button key={r.key} type="button" data-i={i} onMouseMove={() => setActive(i)} onClick={r.run}
              className={`flex w-full min-w-0 items-center gap-3 rounded-xl px-3 ${r.detail ? 'py-2.5' : 'py-2'} text-left transition-colors ${active === i ? 'bg-accent' : ''}`}>
              {r.icon}
              <span className="min-w-0 flex-1">
                <span className="block truncate text-[14px]">{r.label}</span>
                {r.detail && <span className="block truncate text-xs text-muted-foreground">{r.detail}</span>}
              </span>
              {r.hint && <span className="hidden shrink-0 sm:inline">{r.hint}</span>}
              {r.trailing}
            </button>
          ))}
        </div>

        <div className="hidden items-center gap-4 border-t border-border bg-background/40 px-5 py-3 text-xs text-muted-foreground sm:flex">
          <span className="flex items-center gap-1.5"><Kbd>↑</Kbd><Kbd>↓</Kbd> Navigate</span>
          <span className="flex items-center gap-1.5"><Kbd>Enter</Kbd> {toggleHint ? 'Toggle' : step === 'folder' ? 'Open' : 'Select'}</span>
          <span className="flex items-center gap-1.5"><Kbd>⌫</Kbd> Back</span>
          <span className="flex items-center gap-1.5"><Kbd>Esc</Kbd> Close</span>
          {step === 'folder' && listing && (
            <button type="button" onClick={() => act(rpc('fs.reveal', { path: folderPath() }))} className="ml-auto text-muted-foreground transition-colors hover:text-foreground">Open in Finder</button>
          )}
        </div>
      </div>
    </div>
  );
}
