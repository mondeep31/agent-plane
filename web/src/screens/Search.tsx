import { useEffect, useMemo, useRef, useState } from 'react';
import { FileText, Search as SearchIcon, SquareTerminal, X } from 'lucide-react';
import type { FileHit, SearchHit } from '@agent-plane/shared';
import { Monogram } from '../launcher';
import { act, useStore } from '../store';
import { Header, ProfileTag, StatusGlyph, Tabs, timeAgo, useProfile } from '../ui';
import { rpc } from '../ws';

function Highlight({ text, q }: { text: string; q: string }) {
  if (!q) return <>{text}</>;
  const i = text.toLowerCase().indexOf(q.toLowerCase());
  if (i < 0) return <>{text}</>;
  return <>{text.slice(0, i)}<mark className="hit">{text.slice(i, i + q.length)}</mark>{text.slice(i + q.length)}</>;
}

type Scope = 'threads' | 'files';

export function Search() {
  const { go, workspaces } = useStore();
  const threads = useStore((s) => s.threads);
  const [q, setQ] = useState('');
  const [scope, setScope] = useState<Scope>('threads');
  const [hits, setHits] = useState<SearchHit[] | null>(null);
  const [files, setFiles] = useState<FileHit[] | null>(null);
  const [loading, setLoading] = useState(false);
  const input = useRef<HTMLInputElement>(null);

  useEffect(() => { input.current?.focus(); }, []);
  useEffect(() => {
    const term = q.trim();
    if (term.length < 2) { setHits(null); setFiles(null); return; }
    setLoading(true);
    const t = setTimeout(() => {
      // Thread search is instant (SQLite); file search runs ripgrep across projects.
      rpc('search', { query: term }).then(setHits).catch(() => setHits([])).finally(() => setLoading(false));
      setFiles(null);
      rpc('search.files', { query: term }).then(setFiles).catch(() => setFiles([]));
    }, 200);
    return () => clearTimeout(t);
  }, [q]);

  const wsById = useMemo(() => Object.fromEntries(workspaces.map((w) => [w.id, w])), [workspaces]);
  const openThread = (h: SearchHit) => { useStore.setState({ focusSeq: h.seq }); go({ name: 'thread', id: h.threadId }); };
  const term = q.trim();

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <Header title="Search" subtitle="Threads, tool output and project files" back={() => history.back()}>
        <Tabs value={scope} onChange={setScope} items={[
          { id: 'threads', label: 'Threads', count: hits?.length },
          { id: 'files', label: 'Files', count: files?.length },
        ]} />
      </Header>
      <div className="min-h-0 flex-1 overflow-y-auto">
        <div className={`flex min-h-full flex-col ${term.length < 2 ? 'justify-center pb-[12vh]' : ''}`}>
      <div className="gutter pt-4 pb-3">
        <div className="lane flex h-10 items-center gap-2 rounded-xl border border-input bg-card px-3 focus-within:border-foreground/25">
          <SearchIcon className="size-4 shrink-0 text-muted-foreground" />
          <input ref={input} id="search-input" type="search" value={q} onChange={(e) => setQ(e.target.value)}
            placeholder={scope === 'files' ? 'Search code in your projects…' : 'Search threads, commands and output…'}
            className="min-w-0 flex-1 bg-transparent text-[16px] outline-none placeholder:text-faint sm:text-[14px] [&::-webkit-search-cancel-button]:hidden" />
          {q && <button aria-label="Clear" onClick={() => setQ('')} className="text-muted-foreground hover:text-foreground"><X className="size-4" /></button>}
        </div>
      </div>
        <div className="gutter lane pb-6">
          {term.length < 2 ? (
            <p className="px-1 pt-2 text-center text-[13px] text-muted-foreground">Search threads, commands, tool output and the code in your projects. Type at least 2 characters.</p>
          ) : scope === 'threads' ? (
            loading && !hits ? <p className="shimmer px-1 py-8 text-center text-[13px]">Searching…</p>
            : !hits?.length ? <p className="px-1 py-8 text-center text-[13px] text-muted-foreground">No threads match “{term}”.{files?.length ? <> <button className="text-foreground underline underline-offset-2" onClick={() => setScope('files')}>{files.length} file match{files.length === 1 ? '' : 'es'}</button></> : null}</p>
            : (
              <div className="overflow-hidden rounded-xl border border-border bg-card">
                {hits.map((h, i) => {
                  const t = threads[h.threadId];
                  if (!t) return null;
                  return (
                    <button key={`${h.threadId}-${h.seq}`} onClick={() => openThread(h)}
                      className={`flex w-full flex-col gap-1 px-4 py-3 text-left hover:bg-accent ${i ? 'border-t border-border' : ''}`}>
                      <div className="flex min-w-0 items-center gap-2">
                        <StatusGlyph status={t.status} settled={!!t.settledAt} />
                        <span className="min-w-0 flex-1 truncate text-[13px] font-medium"><Highlight text={t.title} q={term} /></span>
                        <span className="shrink-0 text-2xs text-muted-foreground tabular-nums">{timeAgo(t.updatedAt)}</span>
                      </div>
                      {h.snippet && (
                        <div className={`flex min-w-0 items-start gap-1.5 text-xs text-muted-foreground ${h.kind === 'tool' ? 'font-mono text-2xs' : ''}`}>
                          {h.kind === 'tool' && <SquareTerminal className="mt-px size-3 shrink-0 text-faint" />}
                          <span className="line-clamp-2 break-all"><Highlight text={h.snippet} q={term} /></span>
                        </div>
                      )}
                      <div className="flex items-center gap-3">
                        <span className="text-2xs text-muted-foreground">{wsById[t.workspaceId]?.name}</span>
                        <HitProfile id={t.profileId} />
                      </div>
                    </button>
                  );
                })}
              </div>
            )
          ) : (
            files === null ? <p className="shimmer px-1 py-8 text-center text-[13px]">Searching project files…</p>
            : !files.length ? <p className="px-1 py-8 text-center text-[13px] text-muted-foreground">No files in your projects contain “{term}”.</p>
            : <FileResults hits={files} q={term} />
          )}
        </div>
        </div>
      </div>
    </div>
  );
}

function FileResults({ hits, q }: { hits: FileHit[]; q: string }) {
  const workspaces = useStore((s) => s.workspaces);
  const go = useStore((s) => s.go);
  const groups = useMemo(() => {
    const m = new Map<string, FileHit[]>();
    for (const h of hits) m.set(h.workspaceId, [...(m.get(h.workspaceId) ?? []), h]);
    return [...m.entries()];
  }, [hits]);
  return (
    <div className="flex flex-col gap-4">
      {groups.map(([wid, list]) => {
        const w = workspaces.find((x) => x.id === wid);
        return (
          <section key={wid} className="flex flex-col gap-1.5">
            <button onClick={() => go({ name: 'workspace', id: wid })} className="flex items-center gap-2 self-start px-1 text-xs text-muted-foreground hover:text-foreground">
              {w && <Monogram name={w.name} small />}{w?.name}<span className="text-faint tabular-nums">{list.length}</span>
            </button>
            <div className="overflow-hidden rounded-xl border border-border bg-card">
              {list.map((h, i) => (
                <button key={`${h.path}:${h.line}:${i}`} title={w ? `${w.cwd}/${h.path}` : h.path}
                  onClick={() => w && act(rpc('fs.reveal', { path: `${w.cwd}/${h.path}`.replace(/\/[^/]+$/, '') }))}
                  className={`flex w-full min-w-0 items-start gap-2.5 px-4 py-2 text-left hover:bg-accent ${i ? 'border-t border-border' : ''}`}>
                  <FileText className="mt-0.5 size-3.5 shrink-0 text-faint" />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate font-mono text-xs"><Highlight text={h.path} q={h.line == null ? q : ''} />{h.line != null && <span className="text-faint">:{h.line}</span>}</span>
                    {h.snippet && <span className="block truncate font-mono text-2xs text-muted-foreground"><Highlight text={h.snippet} q={q} /></span>}
                  </span>
                </button>
              ))}
            </div>
          </section>
        );
      })}
    </div>
  );
}

function HitProfile({ id }: { id: string }) {
  return <ProfileTag profile={useProfile(id)} />;
}
