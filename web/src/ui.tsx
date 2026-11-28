import { useEffect, useRef, useState, type ReactNode } from 'react';
import { ChevronLeft } from 'lucide-react';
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

const STATUS: Record<ThreadStatus, { label: string; dot: string; text: string }> = {
  idle: { label: 'Idle', dot: 'bg-muted-foreground/50', text: 'text-muted-foreground' },
  running: { label: 'Working', dot: 'bg-foreground pulse-dot', text: 'text-foreground' },
  awaiting_approval: { label: 'Needs approval', dot: 'bg-warning', text: 'text-warning' },
  error: { label: 'Error', dot: 'bg-error', text: 'text-error' },
};

export function StatusDot({ status }: { status: ThreadStatus }) {
  return <span className={`size-1.5 shrink-0 rounded-full ${STATUS[status].dot}`} title={STATUS[status].label} />;
}

export function StatusLabel({ t }: { t: Thread }) {
  const s = STATUS[t.status];
  return (
    <span className={`inline-flex items-center gap-1.5 text-2xs font-medium ${s.text}`}>
      <StatusDot status={t.status} />
      {s.label}
    </span>
  );
}

export function Header({ title, subtitle, back, right }: { title: ReactNode; subtitle?: ReactNode; back?: () => void; right?: ReactNode }) {
  return (
    <header className="safe-top sticky top-0 z-10 bg-background/80 backdrop-blur-md">
      <div className="gutter flex h-13 items-center gap-2">
        {back && (
          <Button variant="ghost-muted" size="icon" onClick={back} aria-label="Back" className="-ml-2 md:hidden"><ChevronLeft /></Button>
        )}
        <div className="flex min-w-0 flex-1 flex-col">
          <div className="truncate text-[13px] font-medium">{title}</div>
          {subtitle && <div className="truncate text-2xs text-muted-foreground">{subtitle}</div>}
        </div>
        {right}
      </div>
    </header>
  );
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
        <div className={`absolute z-30 flex min-w-48 flex-col rounded-lg border border-border bg-popover p-1 text-[13px] shadow-lg shadow-black/10 ${align === 'end' ? 'right-0' : 'left-0'} ${side === 'bottom' ? 'top-full mt-1' : 'bottom-full mb-1'}`}>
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
  if (s < 60) return 'now';
  if (s < 3600) return `${Math.floor(s / 60)}m`;
  if (s < 86400) return `${Math.floor(s / 3600)}h`;
  return `${Math.floor(s / 86400)}d`;
}
