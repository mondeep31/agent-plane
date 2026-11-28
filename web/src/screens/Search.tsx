import { useEffect, useMemo, useRef, useState } from 'react';
import { Search as SearchIcon, X } from 'lucide-react';
import type { SearchHit } from '@agent-plane/shared';
import { useStore } from '../store';
import { Header, ProfileTag, StatusDot, timeAgo, useProfile } from '../ui';
import { rpc } from '../ws';

function Highlight({ text, q }: { text: string; q: string }) {
  if (!q) return <>{text}</>;
  const i = text.toLowerCase().indexOf(q.toLowerCase());
  if (i < 0) return <>{text}</>;
  return <>{text.slice(0, i)}<mark className="hit">{text.slice(i, i + q.length)}</mark>{text.slice(i + q.length)}</>;
}

export function Search() {
  const { go, workspaces } = useStore();
  const threads = useStore((s) => s.threads);
  const [q, setQ] = useState('');
  const [hits, setHits] = useState<SearchHit[] | null>(null);
  const [loading, setLoading] = useState(false);
  const input = useRef<HTMLInputElement>(null);

  useEffect(() => { input.current?.focus(); }, []);
  useEffect(() => {
    const term = q.trim();
    if (term.length < 2) { setHits(null); return; }
    setLoading(true);
    const t = setTimeout(() => {
      rpc('search', { query: term }).then((r) => setHits(r)).catch(() => setHits([])).finally(() => setLoading(false));
    }, 180);
    return () => clearTimeout(t);
  }, [q]);

  const wsName = useMemo(() => Object.fromEntries(workspaces.map((w) => [w.id, w.name])), [workspaces]);
  const open = (h: SearchHit) => {
    useStore.setState({ focusSeq: h.seq });
    go({ name: 'thread', id: h.threadId });
  };

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <Header title="Search" subtitle="Thread titles and messages, including settled threads" back={() => history.back()} />
      <div className="gutter pt-1 pb-2">
        <div className="lane flex h-10 items-center gap-2 rounded-xl border border-input bg-card px-3 focus-within:border-foreground/25">
          <SearchIcon className="size-4 shrink-0 text-muted-foreground" />
          <input ref={input} id="search-input" type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search threads…"
            className="min-w-0 flex-1 bg-transparent text-[16px] outline-none placeholder:text-muted-foreground/70 sm:text-[14px] [&::-webkit-search-cancel-button]:hidden" />
          {q && <button aria-label="Clear" onClick={() => setQ('')} className="text-muted-foreground hover:text-foreground"><X className="size-4" /></button>}
        </div>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto">
        <div className="gutter lane pb-4">
          {hits === null ? (
            <p className="px-1 py-6 text-center text-[13px] text-muted-foreground">{q.trim().length === 1 ? 'Keep typing…' : 'Type at least 2 characters.'}</p>
          ) : loading && !hits.length ? (
            <p className="shimmer px-1 py-6 text-center text-[13px]">Searching…</p>
          ) : hits.length === 0 ? (
            <p className="px-1 py-6 text-center text-[13px] text-muted-foreground">No threads match “{q.trim()}”.</p>
          ) : (
            <div className="overflow-hidden rounded-xl border border-border bg-card">
              {hits.map((h, i) => {
                const t = threads[h.threadId];
                if (!t) return null;
                return (
                  <button key={`${h.threadId}-${h.seq}`} onClick={() => open(h)}
                    className={`flex w-full flex-col gap-1 px-4 py-3 text-left hover:bg-accent ${i ? 'border-t border-border' : ''}`}>
                    <div className="flex min-w-0 items-center gap-2">
                      <StatusDot status={t.status} />
                      <span className="min-w-0 flex-1 truncate text-[13px] font-medium"><Highlight text={t.title} q={q.trim()} /></span>
                      {t.settledAt && <span className="shrink-0 rounded border border-border px-1.5 text-2xs text-muted-foreground">Settled</span>}
                      <span className="shrink-0 text-2xs text-muted-foreground tabular-nums">{timeAgo(t.updatedAt)}</span>
                    </div>
                    {h.snippet && <div className="line-clamp-2 text-xs text-muted-foreground"><Highlight text={h.snippet} q={q.trim()} /></div>}
                    <div className="flex items-center gap-3">
                      <span className="text-2xs text-muted-foreground">{wsName[t.workspaceId]}</span>
                      <HitProfile id={t.profileId} />
                    </div>
                  </button>
                );
              })}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

function HitProfile({ id }: { id: string }) {
  return <ProfileTag profile={useProfile(id)} />;
}
