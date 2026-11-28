// Model + effort picker for the composer, after T3 Code's: a chip opens a panel with
// searchable models on the left and effort levels for the highlighted model on the right.
import { useEffect, useMemo, useRef, useState } from 'react';
import { Check, ChevronDown, Loader2, RefreshCw, Search } from 'lucide-react';
import type { ModelOption, Profile } from '@agent-plane/shared';
import { useStore } from './store';
import { rpc } from './ws';

const EFFORT_LABEL: Record<string, string> = {
  none: 'None', minimal: 'Minimal', low: 'Low', medium: 'Medium', high: 'High', xhigh: 'Extra high', max: 'Max', ultra: 'Ultra',
};
export const effortLabel = (e: string) => EFFORT_LABEL[e] ?? e.charAt(0).toUpperCase() + e.slice(1);

// Shared per-profile model lists so every composer reuses one fetch.
const cache = new Map<string, Promise<ModelOption[]>>();
function loadModels(profileId: string, refresh = false) {
  if (refresh || !cache.has(profileId)) {
    const p = rpc('profile.models', { id: profileId, refresh }).catch((e) => { cache.delete(profileId); throw e; });
    cache.set(profileId, p);
  }
  return cache.get(profileId)!;
}

export function useModels(profile?: Profile) {
  const [list, setList] = useState<ModelOption[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const load = (refresh = false) => {
    if (!profile) return;
    setLoading(true);
    setError(null);
    loadModels(profile.id, refresh).then(setList, (e) => setError(e?.message ?? 'Could not load models')).finally(() => setLoading(false));
  };
  useEffect(() => { setList(null); load(); }, [profile?.id]); // eslint-disable-line react-hooks/exhaustive-deps
  return { list, error, loading, reload: () => load(true) };
}

/** Short chip label like "Opus 5.5 · High". */
export function modelLabel(list: ModelOption[] | null, model: string | null, effort: string | null) {
  const m = model ? list?.find((x) => x.id === model) : list?.find((x) => x.isDefault);
  const name = m?.name ?? model ?? 'Default model';
  return effort ? `${name} · ${effortLabel(effort)}` : name;
}

export function ModelPicker({ profile, model, effort, onChange, side = 'top' }: {
  profile?: Profile;
  model: string | null;
  effort: string | null;
  onChange: (model: string | null, effort: string | null) => void;
  side?: 'top' | 'bottom';
}) {
  const { list, error, loading, reload } = useModels(profile);
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState('');
  const [hover, setHover] = useState<string | null>(null);
  const ref = useRef<HTMLDivElement>(null);
  const search = useRef<HTMLInputElement>(null);
  const notify = useStore((s) => s.notify);

  useEffect(() => {
    if (!open) return;
    setQ('');
    setHover(model ?? list?.find((m) => m.isDefault)?.id ?? null);
    setTimeout(() => search.current?.focus({ preventScroll: true }), 0);
    const onDown = (e: PointerEvent) => { if (!ref.current?.contains(e.target as Node)) setOpen(false); };
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpen(false); };
    document.addEventListener('pointerdown', onDown);
    document.addEventListener('keydown', onKey);
    return () => { document.removeEventListener('pointerdown', onDown); document.removeEventListener('keydown', onKey); };
  }, [open]); // eslint-disable-line react-hooks/exhaustive-deps

  const filtered = useMemo(() => {
    const term = q.trim().toLowerCase();
    const all = list ?? [];
    return term ? all.filter((m) => m.name.toLowerCase().includes(term) || m.id.toLowerCase().includes(term)) : all;
  }, [list, q]);

  // Effort column follows the highlighted model; selecting a model keeps the effort if it still applies.
  const focused = list?.find((m) => m.id === hover) ?? null;
  const current = (model ? list?.find((m) => m.id === model) : list?.find((m) => m.isDefault)) ?? null;
  // Picking the agent's default model while none is pinned stays "default" (null), so it follows the agent's own default.
  const idFor = (m: ModelOption) => (m.isDefault && !model ? null : m.id);
  const pick = (m: ModelOption, e: string | null) => onChange(idFor(m), e && m.efforts.includes(e) ? e : null);
  const customName = q.trim();
  const canUseCustom = !!customName && !(list ?? []).some((m) => m.id === customName);

  if (!profile) return null;
  return (
    <div ref={ref} className="relative min-w-0">
      <button type="button" onClick={() => setOpen((v) => !v)} aria-haspopup="dialog" aria-expanded={open}
        className="flex h-7 min-w-0 items-center gap-1 rounded-md px-1.5 text-xs text-muted-foreground hover:bg-accent hover:text-foreground">
        <span className="truncate">{modelLabel(list, model, effort)}</span>
        <ChevronDown className="size-3 shrink-0" />
      </button>
      {open && (
        <div role="dialog" aria-label="Choose model"
          className={`absolute z-40 flex max-h-[min(420px,70vh)] w-[min(560px,calc(100vw-24px))] overflow-hidden rounded-xl border border-border bg-popover shadow-2xl shadow-black/20 ${side === 'top' ? 'bottom-full mb-2' : 'top-full mt-2'} left-0 max-sm:fixed max-sm:inset-x-3 max-sm:bottom-24 max-sm:top-auto max-sm:mb-0 max-sm:w-auto`}>
          <div className="flex min-w-0 flex-1 flex-col">
            <div className="flex items-center gap-2 border-b border-border px-3">
              <Search className="size-3.5 shrink-0 text-muted-foreground" />
              <input ref={search} id="model-search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search models…"
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    if (filtered[0]) { pick(filtered[0], effort); setOpen(false); }
                    else if (canUseCustom) { onChange(customName, null); setOpen(false); }
                  }
                }}
                className="h-10 min-w-0 flex-1 bg-transparent text-[16px] outline-none placeholder:text-muted-foreground/70 sm:text-[13px]" />
              <button type="button" aria-label="Refresh model list" title="Refresh model list" onClick={() => { reload(); notify('Refreshing models…'); }}
                className="text-muted-foreground hover:text-foreground">
                <RefreshCw className={`size-3.5 ${loading ? 'animate-spin' : ''}`} />
              </button>
            </div>
            <div className="min-h-0 flex-1 overflow-y-auto p-1">
              {loading && !list && <div className="flex items-center gap-2 px-2 py-3 text-xs text-muted-foreground"><Loader2 className="size-3.5 animate-spin" />Asking {profile.name} for its models…</div>}
              {error && <div className="px-2 py-3 text-xs text-error">{error}</div>}
              {list && list.length === 0 && !q && <div className="px-2 py-3 text-xs text-muted-foreground">This agent doesn't list models. Type a model name and press Enter.</div>}
              {filtered.map((m) => {
                const selected = current?.id === m.id;
                return (
                  <button key={m.id} type="button" onMouseEnter={() => setHover(m.id)} onFocus={() => setHover(m.id)}
                    onClick={() => { pick(m, effort); setOpen(false); }}
                    className={`flex w-full min-w-0 items-center gap-2 rounded-md px-2 py-1.5 text-left text-[13px] ${hover === m.id ? 'bg-accent' : ''}`}>
                    <span className="min-w-0 flex-1">
                      <span className="flex items-center gap-1.5">
                        <span className="truncate">{m.name}</span>
                        {m.isDefault && <span className="shrink-0 rounded border border-border px-1 text-[10px] text-muted-foreground">default</span>}
                      </span>
                      {m.description && <span className="block truncate text-2xs text-muted-foreground">{m.description}</span>}
                    </span>
                    {selected && <Check className="size-3.5 shrink-0" />}
                  </button>
                );
              })}
              {canUseCustom && (
                <button type="button" onClick={() => { onChange(customName, null); setOpen(false); }}
                  className="flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-[13px] hover:bg-accent">
                  Use <span className="font-mono text-xs">{customName}</span>
                </button>
              )}
            </div>
          </div>
          <div className="flex w-40 shrink-0 flex-col border-l border-border max-sm:w-32">
            <div className="flex h-10 items-center justify-between border-b border-border px-3 text-xs text-muted-foreground">
              <span>Effort</span>
              {focused && <span className="max-w-20 truncate text-2xs">{focused.name}</span>}
            </div>
            <div className="flex-1 overflow-y-auto p-1">
              {focused && focused.efforts.length > 0 ? (
                <>
                  <EffortRow label="Default" hint={focused.defaultEffort ? effortLabel(focused.defaultEffort) : undefined}
                    selected={current?.id === focused.id && !effort} onClick={() => { pick(focused, null); setOpen(false); }} />
                  {focused.efforts.map((e) => (
                    <EffortRow key={e} label={effortLabel(e)} selected={current?.id === focused.id && effort === e}
                      onClick={() => { onChange(idFor(focused), e); setOpen(false); }} />
                  ))}
                </>
              ) : (
                <div className="px-2 py-3 text-2xs leading-relaxed text-muted-foreground">{focused ? 'This model has no effort setting.' : 'Hover a model to see its effort levels.'}</div>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

function EffortRow({ label, hint, selected, onClick }: { label: string; hint?: string; selected: boolean; onClick: () => void }) {
  return (
    <button type="button" onClick={onClick} className="flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-[13px] hover:bg-accent">
      <span className="flex-1">{label}{hint && <span className="ml-1 text-2xs text-muted-foreground">({hint})</span>}</span>
      {selected && <Check className="size-3.5 shrink-0" />}
    </button>
  );
}
