// "New" launcher, after T3 Code's: a keyboard-driven palette listing workspaces, with a second
// step to add one from a new git project, a local folder, a git URL or a GitHub repo.
import { useEffect, useMemo, useRef, useState } from 'react';
import { ArrowLeft, CornerLeftUp, Folder, FolderGit2, FolderPlus, Github, Link2, Loader2, Plus } from 'lucide-react';
import type { Workspace } from '@agent-plane/shared';
import { act, useStore } from './store';
import { rpc } from './ws';

type Step = 'projects' | 'sources' | 'new' | 'git' | 'github' | 'folder';
type Row = { key: string; label: string; detail?: string; icon: React.ReactNode; hint?: string; run: () => void };

let openLauncher: () => void = () => {};
export const showLauncher = () => openLauncher();

const initials = (name: string) => {
  const parts = name.split(/[\s\-_.]+/).filter(Boolean);
  return ((parts[0]?.[0] ?? '') + (parts[1]?.[0] ?? parts[0]?.[1] ?? '')).toUpperCase() || '·';
};
// Muted monogram tints, picked by name so a workspace keeps its colour.
const TINTS = ['#22c55e', '#ec4899', '#ef4444', '#3b82f6', '#a855f7', '#eab308', '#14b8a6', '#f97316'];
const tintFor = (s: string) => TINTS[[...s].reduce((h, c) => (h * 31 + c.charCodeAt(0)) >>> 0, 7) % TINTS.length];

export function Monogram({ name }: { name: string }) {
  const c = tintFor(name);
  return (
    <span className="flex size-5 shrink-0 items-center justify-center rounded-[5px] font-mono text-[9px] font-bold tracking-tight"
      style={{ color: c, background: `color-mix(in srgb, ${c} 14%, transparent)` }}>{initials(name)}</span>
  );
}

const isMac = typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform);
const MOD = isMac ? '⌘' : 'Ctrl ';

function Kbd({ children }: { children: React.ReactNode }) {
  return <kbd className="inline-flex h-5 min-w-5 items-center justify-center rounded border border-border bg-muted px-1 font-sans text-[10px] text-muted-foreground">{children}</kbd>;
}

export function Launcher() {
  const { workspaces, threads, route, go, profiles } = useStore();
  const [open, setOpen] = useState(false);
  const [step, setStep] = useState<Step>('projects');
  const [q, setQ] = useState('');
  const [active, setActive] = useState(0);
  const [busy, setBusy] = useState(false);
  const [projectsDir, setProjectsDir] = useState('');
  const [browse, setBrowse] = useState<{ path: string; dirs: string[] } | null>(null);
  const input = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);

  openLauncher = () => { setStep('projects'); setQ(''); setActive(0); setOpen(true); };

  // ⌘K / ⌘N open it from anywhere.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && !e.shiftKey && (e.key === 'k' || e.key === 'K')) { e.preventDefault(); openLauncher(); }
    };
    addEventListener('keydown', onKey);
    return () => removeEventListener('keydown', onKey);
  }, []);
  useEffect(() => { if (open) setTimeout(() => input.current?.focus(), 0); }, [open, step]);
  useEffect(() => { if (open && !projectsDir) rpc('fs.home', {}).then((r) => setProjectsDir(r.projectsDir)).catch(() => {}); }, [open]); // eslint-disable-line react-hooks/exhaustive-deps

  const currentWs = route.name === 'workspace' ? route.id : route.name === 'thread' ? threads[route.id]?.workspaceId : null;
  const close = () => { setOpen(false); setBusy(false); };
  const goTo = (w: Workspace) => { close(); go({ name: 'workspace', id: w.id }); };
  const defaultProfileId = profiles[0]?.id ?? null;

  const create = async (source: 'new' | 'git' | 'github', value: string) => {
    if (!value.trim()) return;
    setBusy(true);
    const params = source === 'new' ? { name: value } : source === 'git' ? { url: value } : { repo: value };
    const w = await act(rpc('workspace.createFrom', { source, ...params, parent: projectsDir, defaultProfileId }));
    setBusy(false);
    if (w) goTo(w);
  };
  const openDir = async (path: string) => {
    const r = await act(rpc('fs.list', { path }));
    if (r) { setBrowse(r); setQ(''); setActive(0); }
  };
  const addFolder = async (path: string) => {
    setBusy(true);
    const name = path.split('/').filter(Boolean).pop() ?? 'Workspace';
    const existing = workspaces.find((w) => w.cwd === path);
    const w = existing ?? (await act(rpc('workspace.upsert', { name, cwd: path, defaultProfileId })));
    setBusy(false);
    if (w) goTo(w);
  };

  const rows: Row[] = useMemo(() => {
    const term = q.trim().toLowerCase();
    if (step === 'projects') {
      const sorted = [...workspaces].sort((a, b) => (a.id === currentWs ? -1 : b.id === currentWs ? 1 : 0));
      const ws = sorted.filter((w) => !term || w.name.toLowerCase().includes(term) || w.cwd.toLowerCase().includes(term));
      const list: Row[] = ws.map((w, i) => ({
        key: w.id, label: w.name, icon: <Monogram name={w.name} />,
        detail: [w.id === currentWs ? 'Current' : null, w.cwd].filter(Boolean).join(' · '),
        hint: i < 9 ? `${MOD}${i + 1}` : undefined, run: () => goTo(w),
      }));
      if (!term || 'new workspace add project'.includes(term))
        list.push({ key: '__new', label: 'New workspace', detail: 'Create, clone or add a folder', icon: <Plus className="size-4 text-muted-foreground" />, run: () => { setStep('sources'); setQ(''); setActive(0); } });
      return list;
    }
    if (step === 'sources') {
      const all: Row[] = [
        { key: 'new', label: 'New project', detail: 'Start a new Git repository from a name', icon: <FolderGit2 className="size-4 text-muted-foreground" />, run: () => { setStep('new'); setQ(''); } },
        { key: 'folder', label: 'Local folder', detail: 'Browse a folder on this Mac', icon: <FolderPlus className="size-4 text-muted-foreground" />, run: () => { setStep('folder'); openDir(projectsDir || '~'); } },
        { key: 'git', label: 'Git URL', detail: 'Clone from a remote URL', icon: <Link2 className="size-4 text-muted-foreground" />, run: () => { setStep('git'); setQ(''); } },
        { key: 'github', label: 'GitHub repository', detail: 'Clone owner/repo with your GitHub login', icon: <Github className="size-4 text-muted-foreground" />, run: () => { setStep('github'); setQ(''); } },
      ];
      return all.filter((r) => !term || r.label.toLowerCase().includes(term));
    }
    if (step === 'folder' && browse) {
      const dirs = browse.dirs.filter((d) => !term || d.toLowerCase().includes(term));
      return [
        { key: '__use', label: `Use ${browse.path.split('/').pop() || browse.path}`, detail: browse.path, icon: <FolderPlus className="size-4 text-muted-foreground" />, run: () => addFolder(browse.path) },
        { key: '__up', label: '..', detail: 'Parent folder', icon: <CornerLeftUp className="size-4 text-muted-foreground" />, run: () => openDir(browse.path + '/..') },
        ...dirs.map((d) => ({ key: d, label: d, icon: <Folder className="size-4 text-muted-foreground" />, run: () => openDir(`${browse.path}/${d}`) })),
      ];
    }
    return [];
  }, [step, q, workspaces, currentWs, browse, projectsDir]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => { setActive(0); }, [q, step]);
  useEffect(() => { listRef.current?.querySelector<HTMLElement>(`[data-i="${active}"]`)?.scrollIntoView({ block: 'nearest' }); }, [active]);

  const back = () => {
    if (step === 'projects') return close();
    setStep(step === 'sources' ? 'projects' : 'sources');
    setQ('');
  };
  const formStep = step === 'new' || step === 'git' || step === 'github';
  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'Escape') { e.preventDefault(); close(); return; }
    if (e.key === 'Backspace' && !q) { e.preventDefault(); back(); return; }
    if (formStep) {
      if (e.key === 'Enter') { e.preventDefault(); create(step as 'new' | 'git' | 'github', q); }
      return;
    }
    if (e.key === 'ArrowDown') { e.preventDefault(); setActive((a) => Math.min(rows.length - 1, a + 1)); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); setActive((a) => Math.max(0, a - 1)); }
    else if (e.key === 'Enter') { e.preventDefault(); rows[active]?.run(); }
    else if (step === 'projects' && (e.metaKey || e.ctrlKey) && /^[1-9]$/.test(e.key)) { e.preventDefault(); rows[+e.key - 1]?.run(); }
  };

  if (!open) return null;
  const placeholder = { projects: 'Search workspaces…', sources: 'Search…', folder: 'Filter folders…', new: 'Project name, e.g. billing-service', git: 'https://github.com/owner/repo.git or git@…', github: 'owner/repo' }[step];
  const formHelp = {
    new: `Creates ${projectsDir || '…'}/<name> and runs git init.`,
    git: `Clones into ${projectsDir || '…'}.`,
    github: `Clones with gh into ${projectsDir || '…'}. Private repos work if you're logged in to gh.`,
  } as Record<string, string>;

  return (
    <div className="fixed inset-0 z-50 flex items-start justify-center bg-black/50 px-3 pt-[12vh] backdrop-blur-[2px]" onPointerDown={(e) => { if (e.target === e.currentTarget) close(); }}>
      <div role="dialog" aria-label="Open or add a workspace" className="flex max-h-[70vh] w-full max-w-xl flex-col overflow-hidden rounded-2xl border border-border bg-popover shadow-2xl shadow-black/40">
        <div className="flex items-center gap-2 px-4">
          <button type="button" aria-label="Back" onClick={back} className="text-muted-foreground hover:text-foreground"><ArrowLeft className="size-4" /></button>
          <input ref={input} id="launcher-input" value={q} onChange={(e) => setQ(e.target.value)} onKeyDown={onKeyDown} placeholder={placeholder}
            autoComplete="off" spellCheck={false} disabled={busy}
            className="h-12 min-w-0 flex-1 bg-transparent text-[16px] outline-none placeholder:text-muted-foreground/70 sm:text-[14px]" />
          {busy && <Loader2 className="size-4 animate-spin text-muted-foreground" />}
        </div>

        <div ref={listRef} className="min-h-0 flex-1 overflow-y-auto border-t border-border px-2 pb-2">
          {formStep ? (
            <div className="flex flex-col gap-3 px-2 py-4">
              <div className="text-xs text-muted-foreground">{formHelp[step]}</div>
              <div className="flex items-center gap-2">
                <button type="button" disabled={busy || !q.trim()} onClick={() => create(step as 'new' | 'git' | 'github', q)}
                  className="h-8 rounded-lg border border-primary bg-primary px-3 text-[13px] font-medium text-primary-foreground disabled:opacity-50">
                  {busy ? (step === 'new' ? 'Creating…' : 'Cloning…') : step === 'new' ? 'Create project' : 'Clone'}
                </button>
                <span className="text-2xs text-muted-foreground">or press Enter</span>
              </div>
            </div>
          ) : (
            <>
              <div className="px-2 pt-3 pb-1 text-2xs font-medium text-muted-foreground">
                {step === 'projects' ? 'Workspaces' : step === 'sources' ? 'Add a workspace from' : browse?.path}
              </div>
              {rows.length === 0 && <div className="px-2 py-4 text-[13px] text-muted-foreground">Nothing matches.</div>}
              {rows.map((r, i) => (
                <button key={r.key} type="button" data-i={i} onMouseMove={() => setActive(i)} onClick={r.run}
                  className={`flex w-full min-w-0 items-center gap-3 rounded-lg px-2 py-2 text-left ${active === i ? 'bg-accent' : ''}`}>
                  {r.icon}
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-[13px]">{r.label}</span>
                    {r.detail && <span className="block truncate text-2xs text-muted-foreground">{r.detail}</span>}
                  </span>
                  {r.hint && <span className="hidden shrink-0 text-2xs text-muted-foreground sm:inline">{r.hint}</span>}
                </button>
              ))}
            </>
          )}
        </div>

        <div className="hidden items-center gap-4 border-t border-border px-4 py-2 text-2xs text-muted-foreground sm:flex">
          <span className="flex items-center gap-1"><Kbd>↑</Kbd><Kbd>↓</Kbd> Navigate</span>
          <span className="flex items-center gap-1"><Kbd>Enter</Kbd> Select</span>
          <span className="flex items-center gap-1"><Kbd>⌫</Kbd> Back</span>
          <span className="flex items-center gap-1"><Kbd>Esc</Kbd> Close</span>
          <span className="ml-auto flex items-center gap-1"><Kbd>{MOD.trim()}</Kbd><Kbd>K</Kbd> Open</span>
        </div>
      </div>
    </div>
  );
}
