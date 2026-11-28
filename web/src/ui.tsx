import { useEffect, useRef, useState, type ReactNode } from 'react';
import { ChevronLeft, MoreHorizontal } from 'lucide-react';
import type { Profile, Thread, ThreadStatus } from '@agent-plane/shared';
import { ProviderLogo } from './logos';
import { useStore } from './store';

export const PROVIDER_LABEL: Record<string, string> = { claude: 'Claude Code', codex: 'Codex', cursor: 'Cursor', acp: 'ACP agent' };
export const MODE_LABEL: Record<string, string> = {
  supervised: 'Ask first', accept_edits: 'Auto-edit', full_access: 'Full access', read_only: 'Read only',
};

type Variant = 'primary' | 'outline' | 'ghost' | 'ghost-muted' | 'destructive';
type Size = 'sm' | 'md' | 'icon';

export function Button({ variant = 'outline', size = 'md', className = '', ...p }: React.ButtonHTMLAttributes<HTMLButtonElement> & { variant?: Variant; size?: Size }) {
  const v = {
    primary: 'border-primary bg-primary text-primary-foreground shadow-xs hover:bg-primary/90 shadow-[inset_0_1px_rgb(255_255_255/16%)]',
    outline: 'border-input bg-popover text-foreground shadow-xs/5 hover:bg-accent',
    ghost: 'border-transparent text-foreground hover:bg-accent',
    'ghost-muted': 'border-transparent text-muted-foreground hover:bg-accent hover:text-foreground',
    destructive: 'border-input bg-popover text-error hover:bg-error-surface',
  }[variant];
  const s = { sm: 'h-7 gap-1.5 px-2 text-xs', md: 'h-8 gap-2 px-3 text-[13px]', icon: 'size-8' }[size];
  return (
    <button
      {...p}
      className={`inline-flex shrink-0 items-center justify-center rounded-lg border font-medium whitespace-nowrap transition-[background-color,transform] active:scale-[0.97] disabled:pointer-events-none disabled:opacity-50 [&_svg]:size-4 [&_svg]:shrink-0 ${v} ${s} ${className}`}
    />
  );
}

export function ProfileTag({ profile, className = '' }: { profile?: Profile; className?: string }) {
  if (!profile) return <span className="text-2xs text-muted-foreground">Unknown profile</span>;
  return (
    <span className={`inline-flex min-w-0 items-center gap-1.5 text-2xs text-muted-foreground ${className}`}>
      <ProviderLogo provider={profile.provider} className="size-3" />
      <span className="truncate">{profile.name}</span>
    </span>
  );
}

const STATUS: Record<ThreadStatus, { label: string; text: string }> = {
  idle: { label: 'Idle', text: 'text-muted-foreground' },
  running: { label: 'Working', text: 'text-foreground' },
  awaiting_approval: { label: 'Needs you', text: 'text-warning' },
  error: { label: 'Failed', text: 'text-error' },
};
export const statusLabel = (s: ThreadStatus) => STATUS[s].label;

/**
 * Status by shape as well as colour: idle = hollow ring, working = spinning arc,
 * needs you = filled amber dot with a halo, failed = red square, settled = check.
 */
export function StatusGlyph({ status, settled, className = '' }: { status: ThreadStatus; settled?: boolean; className?: string }) {
  const label = settled ? 'Settled' : STATUS[status].label;
  const box = `inline-flex size-3.5 shrink-0 items-center justify-center ${className}`;
  if (settled) return <span className={box} title={label} aria-label={label}><svg viewBox="0 0 12 12" className="size-3 text-faint"><path d="M2.5 6.2 5 8.5l4.5-5" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" /></svg></span>;
  if (status === 'running') return <span className={box} title={label} aria-label={label}><svg viewBox="0 0 12 12" className="glyph-spin size-3 text-foreground"><circle cx="6" cy="6" r="4.5" fill="none" stroke="currentColor" strokeOpacity=".2" strokeWidth="1.5" /><path d="M6 1.5A4.5 4.5 0 0 1 10.5 6" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" /></svg></span>;
  if (status === 'awaiting_approval') return <span className={box} title={label} aria-label={label}><span className="glyph-halo size-2 rounded-full bg-warning" /></span>;
  if (status === 'error') return <span className={box} title={label} aria-label={label}><span className="size-2 rounded-[2px] bg-error" /></span>;
  return <span className={box} title={label} aria-label={label}><span className="size-2 rounded-full border-[1.5px] border-faint" /></span>;
}

/** Kept for older call sites; renders the glyph. */
export const StatusDot = ({ status }: { status: ThreadStatus }) => <StatusGlyph status={status} />;

export function StatusLabel({ t }: { t: Thread }) {
  const s = STATUS[t.status];
  return (
    <span className={`inline-flex items-center gap-1.5 text-2xs font-medium ${t.settledAt ? 'text-faint' : s.text}`}>
      <StatusGlyph status={t.status} settled={!!t.settledAt} />
      {t.settledAt ? 'Settled' : s.label}
    </span>
  );
}

export function Kbd({ children }: { children: ReactNode }) {
  return <kbd className="inline-flex h-[18px] min-w-[18px] items-center justify-center rounded-[4px] border border-border bg-muted px-1 font-sans text-[10px] leading-none text-muted-foreground">{children}</kbd>;
}

/** Segmented filter control with counts. */
export function Tabs<T extends string>({ value, onChange, items }: { value: T; onChange: (v: T) => void; items: { id: T; label: string; count?: number; tone?: 'warning' }[] }) {
  return (
    <div role="tablist" className="flex items-center gap-0.5 overflow-x-auto">
      {items.map((it) => {
        const on = value === it.id;
        return (
          <button key={it.id} role="tab" aria-selected={on} onClick={() => onChange(it.id)}
            className={`flex h-7 shrink-0 items-center gap-1.5 rounded-md px-2.5 text-xs transition-colors ${on ? 'bg-accent text-foreground' : 'text-muted-foreground hover:text-foreground'}`}>
            {it.label}
            {it.count != null && it.count > 0 && (
              <span className={`font-mono text-[10px] tabular-nums ${it.tone === 'warning' && !on ? 'text-warning' : on ? 'text-muted-foreground' : 'text-faint'}`}>{it.count}</span>
            )}
          </button>
        );
      })}
    </div>
  );
}

export function Header({ title, subtitle, back, right, children }: { title: ReactNode; subtitle?: ReactNode; back?: () => void; right?: ReactNode; children?: ReactNode }) {
  return (
    <header className="safe-top sticky top-0 z-10 border-b border-border bg-background/85 backdrop-blur-md">
      <div className="gutter flex h-14 items-center gap-2">
        {back && (
          <Button variant="ghost-muted" size="icon" onClick={back} aria-label="Back" className="-ml-2 md:hidden"><ChevronLeft /></Button>
        )}
        <div className="flex min-w-0 flex-1 flex-col">
          <h1 className="truncate text-[15px] leading-5 font-semibold tracking-[-0.01em]">{title}</h1>
          {subtitle && <div className="truncate text-xs leading-4 text-muted-foreground">{subtitle}</div>}
        </div>
        {right}
      </div>
      {children && <div className="gutter pb-2">{children}</div>}
    </header>
  );
}

/** Thin breadcrumb bar, like T3's "forq / New thread". */
export function TopBar({ crumbs, back, right }: { crumbs: { icon?: ReactNode; label: ReactNode; onClick?: () => void }[]; back?: () => void; right?: ReactNode }) {
  return (
    <header className="safe-top sticky top-0 z-10 bg-background/85 backdrop-blur-md">
      <div className="gutter flex h-11 items-center gap-2">
        {back && <Button variant="ghost-muted" size="icon" onClick={back} aria-label="Back" className="!size-7 -ml-1.5 md:hidden"><ChevronLeft className="!size-4" /></Button>}
        <nav aria-label="Breadcrumb" className="flex min-w-0 flex-1 items-center gap-2 text-[13px]">
          {crumbs.map((c, i) => {
            const last = i === crumbs.length - 1;
            const inner = <>{c.icon}<span className="truncate">{c.label}</span></>;
            return (
              <span key={i} className={`flex min-w-0 items-center gap-2 ${last ? 'text-foreground' : 'text-muted-foreground'}`}>
                {i > 0 && <span className="text-faint">/</span>}
                {c.onClick ? <button onClick={c.onClick} className="flex min-w-0 items-center gap-1.5 hover:text-foreground">{inner}</button> : <span className="flex min-w-0 items-center gap-1.5">{inner}</span>}
              </span>
            );
          })}
        </nav>
        {right}
      </div>
    </header>
  );
}

/**
 * Scrollable page body whose content is centred both ways: horizontally in a column of `width`,
 * and vertically in the space under the header while it fits. Taller content starts at the top
 * and scrolls normally.
 */
export function Page({ children, width = 'max-w-[44rem]', className = '' }: { children: ReactNode; width?: string; className?: string }) {
  return (
    <div className="min-h-0 flex-1 overflow-y-auto">
      <div className={`gutter mx-auto flex min-h-full w-full ${width} flex-col justify-center py-8 ${className}`}>
        <div className="flex flex-col pb-[6vh]">{children}</div>
      </div>
    </div>
  );
}

export function MoreHorizontalButton({ label, onClick }: { label: string; onClick: () => void }) {
  return <Button variant="ghost-muted" size="icon" className="!size-7" aria-label={label} title={label} onClick={onClick}><MoreHorizontal className="!size-4" /></Button>;
}

export function Field({ label, hint, children }: { label: string; hint?: ReactNode; children: ReactNode }) {
  return (
    <label className="flex flex-col gap-1.5">
      <span className="text-xs font-medium text-muted-foreground">{label}</span>
      {children}
      {hint && <span className="text-2xs text-muted-foreground">{hint}</span>}
    </label>
  );
}

export const inputCls =
  'h-9 w-full rounded-lg border border-input bg-popover px-3 text-[14px] text-foreground shadow-xs/5 outline-none placeholder:text-muted-foreground/70 focus:border-foreground/30 focus:ring-2 focus:ring-foreground/5 sm:h-8 sm:text-[13px]';
export const selectCls =
  'h-7 rounded-md border border-transparent bg-transparent px-1.5 text-xs text-muted-foreground outline-none hover:bg-accent hover:text-foreground focus:border-input';

/** Small popover menu anchored to a trigger. Closes on outside click / Escape. */
export function Menu({ trigger, children, align = 'end', side = 'bottom' }: { trigger: (open: () => void) => ReactNode; children: (close: () => void) => ReactNode; align?: 'start' | 'end'; side?: 'top' | 'bottom' }) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const onDown = (e: PointerEvent) => { if (!ref.current?.contains(e.target as Node)) setOpen(false); };
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpen(false); };
    document.addEventListener('pointerdown', onDown);
    document.addEventListener('keydown', onKey);
    return () => { document.removeEventListener('pointerdown', onDown); document.removeEventListener('keydown', onKey); };
  }, [open]);
  return (
    <div ref={ref} className="relative">
      {trigger(() => setOpen((v) => !v))}
      {open && (
        <div className={`pop-in absolute z-30 flex min-w-48 flex-col rounded-xl border border-border bg-popover p-1 text-[13px] shadow-float ${align === 'end' ? 'right-0' : 'left-0'} ${side === 'bottom' ? 'top-full mt-1' : 'bottom-full mb-1'}`}>
          {children(() => setOpen(false))}
        </div>
      )}
    </div>
  );
}

export function MenuItem({ onClick, children, danger }: { onClick: () => void; children: ReactNode; danger?: boolean }) {
  return (
    <button onClick={onClick} className={`flex h-8 items-center gap-2 rounded-md px-2 text-left hover:bg-accent [&_svg]:size-4 [&_svg]:text-muted-foreground ${danger ? 'text-error [&_svg]:text-error' : ''}`}>
      {children}
    </button>
  );
}

export function MenuLabel({ children }: { children: ReactNode }) {
  return <div className="px-2 pt-1.5 pb-1 text-2xs font-medium text-muted-foreground">{children}</div>;
}

export function useProfile(id?: string | null) {
  return useStore((s) => s.profiles.find((p) => p.id === id));
}

export function timeAgo(ts: number) {
  const s = Math.round((Date.now() - ts) / 1000);
  if (s < 45) return 'now';
  if (s < 60) return '1m';
  if (s < 3600) return `${Math.floor(s / 60)}m`;
  if (s < 86400) return `${Math.floor(s / 3600)}h`;
  return `${Math.floor(s / 86400)}d`;
}
