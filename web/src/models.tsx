// One picker for agent account + model + effort + permissions, after T3 Code's composer picker.
// Agent tabs on top, searchable models on the left, effort for the highlighted model on the right,
// permission mode in the footer.
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Check, ChevronDown, Eye, Loader2, RefreshCw, Search, ShieldCheck, ShieldOff } from 'lucide-react';
import type { ModelOption, PermissionMode, Profile } from '@agent-plane/shared';
import { ProviderLogo } from './logos';
import { useStore } from './store';
import { MODE_LABEL } from './ui';
import { rpc } from './ws';

const EFFORT_LABEL: Record<string, string> = {
  none: 'None', minimal: 'Minimal', low: 'Low', medium: 'Medium', high: 'High', xhigh: 'Extra high', max: 'Max', ultra: 'Ultra',
};
export const effortLabel = (e: string) => EFFORT_LABEL[e] ?? e.charAt(0).toUpperCase() + e.slice(1);

export interface AgentChoice {
  profileId: string;
  model: string | null; // null = agent default
  effort: string | null; // null = model default
  mode: PermissionMode;
}

// Shared per-profile model lists so every picker reuses one fetch.
const cache = new Map<string, Promise<ModelOption[]>>();
function loadModels(profileId: string, refresh = false) {
  if (refresh || !cache.has(profileId)) {
    const p = rpc('profile.models', { id: profileId, refresh }).catch((e) => { cache.delete(profileId); throw e; });
    cache.set(profileId, p);
  }
  return cache.get(profileId)!;
}

export function useModels(profileId?: string) {
  const [list, setList] = useState<ModelOption[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const load = (refresh = false) => {
    if (!profileId) return;
    setLoading(true);
    setError(null);
    loadModels(profileId, refresh).then(setList, (e) => setError(e?.message ?? 'Could not load models')).finally(() => setLoading(false));
  };
  useEffect(() => { setList(null); load(); }, [profileId]); // eslint-disable-line react-hooks/exhaustive-deps
  return { list, error, loading, reload: () => load(true) };
}

function modelName(list: ModelOption[] | null, model: string | null) {
  const m = model ? list?.find((x) => x.id === model) : list?.find((x) => x.isDefault);
  return m?.name ?? model ?? 'Default';
}

/** Valid permission mode for a profile, keeping the current one when the provider supports it. */
export function modeFor(caps: Record<string, { modes: PermissionMode[] } | undefined>, profile: Profile | undefined, want?: PermissionMode) {
  const modes = (profile && caps[profile.provider]?.modes) || [];
  return want && modes.includes(want) ? want : (modes[0] ?? 'supervised');
}

export function AgentPicker({ value, onChange, side = 'top', crossProfileNote }: {
  value: AgentChoice;
  onChange: (v: AgentChoice) => void;
  side?: 'top' | 'bottom';
  /** Shown when browsing a different account than the current one (e.g. "continues in a branch"). */
  crossProfileNote?: string;
}) {
  const { profiles, caps } = useStore();
  const current = profiles.find((p) => p.id === value.profileId);
  const currentModels = useModels(value.profileId);
  const [open, setOpen] = useState(false);
  const [tab, setTab] = useState(value.profileId);
  const tabProfile = profiles.find((p) => p.id === tab);
  const { list, error, loading, reload } = useModels(open ? tab : undefined);
  const [q, setQ] = useState('');
  const [hover, setHover] = useState<string | null>(null);
  const ref = useRef<HTMLDivElement>(null);
  const search = useRef<HTMLInputElement>(null);
  const place = usePopoverPlacement(ref, open, { width: 640, height: 480, prefer: side });

  useEffect(() => {
    if (!open) return;
    setTab(value.profileId);
    setQ('');
    setTimeout(() => search.current?.focus({ preventScroll: true }), 0);
    const onDown = (e: PointerEvent) => { if (!ref.current?.contains(e.target as Node)) setOpen(false); };
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpen(false); };
    document.addEventListener('pointerdown', onDown);
    document.addEventListener('keydown', onKey);
    return () => { document.removeEventListener('pointerdown', onDown); document.removeEventListener('keydown', onKey); };
  }, [open]); // eslint-disable-line react-hooks/exhaustive-deps

  // Highlight the selected model when its tab's list arrives.
  const sameTab = tab === value.profileId;
  useEffect(() => {
    if (!list) return;
    const sel = sameTab ? (value.model ? list.find((m) => m.id === value.model) : list.find((m) => m.isDefault)) : list.find((m) => m.isDefault);
    setHover(sel?.id ?? list[0]?.id ?? null);
  }, [list, tab]); // eslint-disable-line react-hooks/exhaustive-deps

  const filtered = useMemo(() => {
    const term = q.trim().toLowerCase();
    const all = list ?? [];
    return term ? all.filter((m) => m.name.toLowerCase().includes(term) || m.id.toLowerCase().includes(term)) : all;
  }, [list, q]);

  const focused = list?.find((m) => m.id === hover) ?? null;
  const isSelected = (m: ModelOption) => sameTab && (value.model ? m.id === value.model : !!m.isDefault);
  // The agent's default model stays "default" (null) unless something else was pinned on this account.
  const idFor = (m: ModelOption) => (m.isDefault && !(sameTab && value.model) ? null : m.id);
  const choose = (model: string | null, effort: string | null) => {
    onChange({ profileId: tab, model, effort, mode: modeFor(caps, tabProfile, value.mode) });
    setOpen(false);
  };
  const pickModel = (m: ModelOption) => choose(idFor(m), value.effort && m.efforts.includes(value.effort) ? value.effort : null);
  const custom = q.trim();
  const canUseCustom = !!custom && !(list ?? []).some((m) => m.id === custom);

  // Until the agent reports its models, show the pinned id or the account name rather than "Default".
  const chipModel = currentModels.list ? modelName(currentModels.list, value.model) : (value.model ?? current?.name ?? '…');
  const sameProviderCount = profiles.filter((p) => p.provider === current?.provider).length;

  if (!profiles.length) return null;
  return (
    <div ref={ref} className="relative min-w-0">
      <button type="button" onClick={() => setOpen((v) => !v)} aria-haspopup="dialog" aria-expanded={open}
        title={`${current?.name ?? ''} · ${chipModel}${value.effort ? ` · ${effortLabel(value.effort)}` : ''} · ${MODE_LABEL[value.mode]}`}
        className={`flex h-8 min-w-0 items-center gap-2 rounded-lg px-2.5 text-[13px] transition-colors ${open ? 'bg-accent text-foreground' : 'text-foreground/90 hover:bg-accent'}`}>
        {current && <ProviderLogo provider={current.provider} className="size-4" />}
        <span className="truncate">{chipModel}</span>
        {value.effort && <span className="shrink-0 text-muted-foreground">{effortLabel(value.effort)}</span>}
        {sameProviderCount > 1 && <span className="hidden size-1.5 shrink-0 rounded-full sm:inline-block" style={{ background: current?.color }} title={current?.name} />}
      </button>

      {open && (
        <div role="dialog" aria-label="Choose agent and model"
          style={place ?? { visibility: 'hidden' }}
          className="pop-in fixed z-50 flex flex-col overflow-hidden rounded-xl border border-border bg-popover shadow-float">
          <div className="flex min-h-0 flex-1">
            {/* Agent accounts: one logo per profile, like T3's provider rail */}
            <div className="flex w-12 shrink-0 flex-col items-center gap-1 overflow-y-auto border-r border-border py-1.5" role="tablist" aria-label="Agent account" aria-orientation="vertical">
              {profiles.map((p) => (
                <button key={p.id} type="button" role="tab" aria-selected={tab === p.id} aria-label={p.name} title={p.name}
                  onClick={() => { setTab(p.id); setQ(''); }}
                  className={`relative flex size-9 shrink-0 items-center justify-center rounded-lg ${tab === p.id ? 'bg-accent' : 'opacity-60 hover:bg-accent hover:opacity-100'}`}>
                  <ProviderLogo provider={p.provider} className="size-[18px]" />
                  {/* Same-provider accounts are told apart by their profile colour. */}
                  <span className="absolute right-1 bottom-1 size-1.5 rounded-full ring-2 ring-popover" style={{ background: p.color }} />
                </button>
              ))}
            </div>
            <div className="flex min-w-0 flex-1 flex-col">
              <div className="flex h-9 shrink-0 items-center gap-2 px-3 text-xs">
                {tabProfile && <ProviderLogo provider={tabProfile.provider} className="size-3.5" />}
                <span className="font-medium">{tabProfile?.name}</span>
                {tab === value.profileId && <span className="text-2xs text-muted-foreground">current</span>}
              </div>
              <div className="flex items-center gap-2 border-b border-border px-3">
                <Search className="size-3.5 shrink-0 text-muted-foreground" />
                <input ref={search} id="model-search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search models…" aria-label={`Search ${tabProfile?.name ?? ''} models`}
                  onKeyDown={(e) => {
                    if (e.key !== 'Enter') return;
                    e.preventDefault();
                    if (filtered[0]) pickModel(filtered[0]);
                    else if (canUseCustom) choose(custom, null);
                  }}
                  className="h-10 min-w-0 flex-1 bg-transparent text-[16px] outline-none placeholder:text-muted-foreground/70 sm:text-[13px]" />
                <button type="button" aria-label="Refresh model list" title="Refresh model list" onClick={reload} className="text-muted-foreground hover:text-foreground">
                  <RefreshCw className={`size-3.5 ${loading ? 'animate-spin' : ''}`} />
                </button>
              </div>
              {!sameTab && crossProfileNote && (
                <div className="border-b border-border bg-muted px-3 py-1.5 text-2xs text-muted-foreground">{crossProfileNote.replace('{name}', tabProfile?.name ?? '')}</div>
              )}
              <div className="min-h-0 flex-1 overflow-y-auto p-1">
                {loading && !list && <div className="flex items-center gap-2 px-2 py-3 text-xs text-muted-foreground"><Loader2 className="size-3.5 animate-spin" />Asking {tabProfile?.name} for its models…</div>}
                {error && <div className="px-2 py-3 text-xs text-error">{error}</div>}
                {list && list.length === 0 && !q && <div className="px-2 py-3 text-xs text-muted-foreground">This agent doesn't list its models. Type a model name and press Enter.</div>}
                {filtered.map((m) => (
                  <button key={m.id} type="button" onMouseEnter={() => setHover(m.id)} onFocus={() => setHover(m.id)} onClick={() => pickModel(m)}
                    className={`flex w-full min-w-0 items-center gap-2 rounded-md px-2 py-1.5 text-left text-[13px] ${hover === m.id ? 'bg-accent' : ''}`}>
                    <span className="min-w-0 flex-1">
                      <span className="flex items-center gap-1.5">
                        <span className="truncate">{m.name}</span>
                        {m.isDefault && <span className="shrink-0 rounded border border-border px-1 text-[10px] leading-4 text-muted-foreground">default</span>}
                      </span>
                      {m.description && <span className="block truncate text-2xs text-muted-foreground">{m.description}</span>}
                    </span>
                    {isSelected(m) && <Check className="size-3.5 shrink-0" />}
                  </button>
                ))}
                {canUseCustom && (
                  <button type="button" onClick={() => choose(custom, null)} className="flex w-full items-center gap-1.5 rounded-md px-2 py-1.5 text-left text-[13px] hover:bg-accent">
                    Use <span className="font-mono text-xs">{custom}</span>
                  </button>
                )}
              </div>
            </div>

            <div className="flex w-40 shrink-0 flex-col border-l border-border max-sm:w-28">
              <div className="flex h-10 items-center justify-between gap-2 border-b border-border px-3 text-xs text-muted-foreground">
                <span>Effort</span>
                {focused && <span className="min-w-0 truncate text-2xs">{focused.name}</span>}
              </div>
              <div className="flex-1 overflow-y-auto p-1">
                {focused && focused.efforts.length > 0 ? (
                  <>
                    <EffortRow label="Default" hint={focused.defaultEffort ? effortLabel(focused.defaultEffort) : undefined}
                      selected={isSelected(focused) && !value.effort} onClick={() => choose(idFor(focused), null)} />
                    {focused.efforts.map((e) => (
                      <EffortRow key={e} label={effortLabel(e)} selected={isSelected(focused) && value.effort === e} onClick={() => choose(idFor(focused), e)} />
                    ))}
                  </>
                ) : (
                  <div className="px-2 py-3 text-2xs leading-relaxed text-muted-foreground">{focused ? 'No effort setting for this model.' : 'Point at a model to see its effort levels.'}</div>
                )}
              </div>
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
      <span className="min-w-0 flex-1 truncate">{label}{hint && <span className="ml-1 text-2xs text-muted-foreground">({hint})</span>}</span>
      {selected && <Check className="size-3.5 shrink-0" />}
    </button>
  );
}

const MODE_ICON = { supervised: ShieldCheck, accept_edits: ShieldCheck, full_access: ShieldOff, read_only: Eye } as const;

/** Small permission control that sits under the composer, like T3's "Full access". */
export function ModeSwitch({ value, onChange }: { value: AgentChoice; onChange: (v: AgentChoice) => void }) {
  const { profiles, caps } = useStore();
  const current = profiles.find((p) => p.id === value.profileId);
  const modes = (current && caps[current.provider]?.modes) || [];
  const note = current && caps[current.provider]?.note;
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const place = usePopoverPlacement(ref, open, { width: 256, height: 260, prefer: 'top' });
  useEffect(() => {
    if (!open) return;
    const onDown = (e: PointerEvent) => { if (!ref.current?.contains(e.target as Node)) setOpen(false); };
    document.addEventListener('pointerdown', onDown);
    return () => document.removeEventListener('pointerdown', onDown);
  }, [open]);
  if (!modes.length) return null;
  const Icon = MODE_ICON[value.mode] ?? ShieldCheck;
  return (
    <div ref={ref} className="relative">
      <button type="button" onClick={() => setOpen((v) => !v)} aria-haspopup="menu" aria-expanded={open} title={note ?? undefined}
        className="flex h-6 items-center gap-1.5 rounded-md px-1.5 text-xs text-muted-foreground transition-colors hover:text-foreground">
        <Icon className="size-3.5" />{MODE_LABEL[value.mode]}<ChevronDown className="size-3" />
      </button>
      {open && (
        <div role="menu" style={place ?? { visibility: 'hidden' }} className="pop-in fixed z-50 overflow-y-auto rounded-xl border border-border bg-popover p-1 shadow-float">
          {modes.map((m) => {
            const I = MODE_ICON[m] ?? ShieldCheck;
            return (
              <button key={m} role="menuitemradio" aria-checked={value.mode === m} onClick={() => { onChange({ ...value, mode: m }); setOpen(false); }}
                className="flex w-full items-start gap-2 rounded-md px-2 py-1.5 text-left hover:bg-accent">
                <I className="mt-0.5 size-3.5 shrink-0 text-muted-foreground" />
                <span className="min-w-0 flex-1">
                  <span className="block text-[13px]">{MODE_LABEL[m]}</span>
                  <span className="block text-2xs text-muted-foreground">{MODE_HINT[m]}</span>
                </span>
                {value.mode === m && <Check className="mt-0.5 size-3.5 shrink-0" />}
              </button>
            );
          })}
          {note && <div className="border-t border-border px-2 pt-1.5 pb-1 text-2xs text-muted-foreground">{note}</div>}
        </div>
      )}
    </div>
  );
}

const MODE_HINT: Record<string, string> = {
  supervised: 'Asks before running commands or editing files',
  accept_edits: 'Edits files freely, asks before commands',
  full_access: 'Runs everything without asking',
  read_only: 'Reads and plans, changes nothing',
};

/**
 * Place a popover next to its anchor using fixed positioning, so scroll containers can't clip it.
 * Opens on the preferred side when it fits, otherwise on whichever side has more room, and caps
 * its height to that room. Right edges line up with the anchor; it never leaves the viewport.
 */
export function usePopoverPlacement(anchor: React.RefObject<HTMLElement | null>, open: boolean, opts: { width: number; height: number; prefer?: 'top' | 'bottom' }) {
  const [style, setStyle] = useState<React.CSSProperties | null>(null);
  useLayoutEffect(() => {
    if (!open) { setStyle(null); return; }
    const compute = () => {
      const el = anchor.current;
      if (!el) return;
      const r = el.getBoundingClientRect();
      const vw = window.innerWidth, vh = window.innerHeight, gap = 8, margin = 12;
      const width = Math.min(opts.width, vw - margin * 2);
      const left = Math.min(Math.max(r.right - width, margin), vw - margin - width);
      const above = r.top - gap - margin;
      const below = vh - r.bottom - gap - margin;
      const want = Math.min(opts.height, 0.8 * vh);
      const preferTop = (opts.prefer ?? 'top') === 'top';
      const fitsPreferred = (preferTop ? above : below) >= Math.min(want, 360);
      const useTop = fitsPreferred ? preferTop : above >= below;
      const room = useTop ? above : below;
      setStyle({
        left, width, maxHeight: Math.max(200, Math.min(want, room)),
        ...(useTop ? { bottom: vh - r.top + gap } : { top: r.bottom + gap }),
      });
    };
    compute();
    addEventListener('resize', compute);
    addEventListener('scroll', compute, true);
    return () => { removeEventListener('resize', compute); removeEventListener('scroll', compute, true); };
  }, [open]); // eslint-disable-line react-hooks/exhaustive-deps
  return style;
}
