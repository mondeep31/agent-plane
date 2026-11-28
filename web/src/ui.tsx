import type { ReactNode } from 'react';
import type { Profile, Thread, ThreadStatus } from '@agent-plane/shared';
import { useStore } from './store';

export const PROVIDER_LABEL: Record<string, string> = { claude: 'Claude Code', codex: 'Codex', cursor: 'Cursor', acp: 'ACP agent' };
export const MODE_LABEL: Record<string, string> = {
  supervised: 'Ask first', accept_edits: 'Auto-edit', full_access: 'Full access', read_only: 'Read only',
};

export function Button({ kind = 'plain', className = '', ...p }: React.ButtonHTMLAttributes<HTMLButtonElement> & { kind?: 'primary' | 'plain' | 'ghost' | 'danger' }) {
  const k = {
    primary: 'bg-accent text-accent-fg border-transparent',
    plain: 'bg-panel text-fg border-line',
    ghost: 'bg-transparent text-muted border-transparent hover:text-fg',
    danger: 'bg-panel text-danger border-line',
  }[kind];
  return <button {...p} className={`inline-flex items-center justify-center gap-1.5 rounded-lg border px-3 py-1.5 text-sm font-medium ${k} ${className}`} />;
}

export function ProfileChip({ profile }: { profile?: Profile }) {
  if (!profile) return <span className="text-xs text-muted">unknown profile</span>;
  return (
    <span className="inline-flex items-center gap-1.5 rounded-full border border-line px-2 py-0.5 text-xs text-muted whitespace-nowrap">
      <span className="h-2 w-2 rounded-full" style={{ background: profile.color }} />
      {profile.name}
    </span>
  );
}

const STATUS: Record<ThreadStatus, { label: string; cls: string }> = {
  idle: { label: 'Idle', cls: 'text-muted' },
  running: { label: 'Working', cls: 'text-accent' },
  awaiting_approval: { label: 'Needs you', cls: 'text-warn' },
  error: { label: 'Error', cls: 'text-danger' },
};

export function StatusPill({ t }: { t: Thread }) {
  const s = STATUS[t.status];
  return (
    <span className={`inline-flex items-center gap-1.5 text-xs font-medium ${s.cls}`}>
      <span className={`h-1.5 w-1.5 rounded-full bg-current ${t.status === 'running' ? 'dot-pulse' : ''}`} />
      {s.label}
    </span>
  );
}

export function TopBar({ title, back, right }: { title: ReactNode; back?: () => void; right?: ReactNode }) {
  return (
    <header className="safe-top sticky top-0 z-10 border-b border-line bg-bg/95 backdrop-blur">
      <div className="gutter flex h-12 items-center gap-2">
        {back && (
          <button onClick={back} aria-label="Back" className="-ml-1 rounded-md px-1.5 py-1 text-lg text-muted hover:text-fg md:hidden">‹</button>
        )}
        <div className="min-w-0 flex-1 truncate font-semibold">{title}</div>
        {right}
      </div>
    </header>
  );
}

export function Field({ label, hint, children }: { label: string; hint?: ReactNode; children: ReactNode }) {
  return (
    <label className="flex flex-col gap-1">
      <span className="text-xs font-medium tracking-wide text-muted uppercase">{label}</span>
      {children}
      {hint && <span className="text-xs text-muted">{hint}</span>}
    </label>
  );
}

export const inputCls = 'w-full rounded-lg border border-line bg-panel px-3 py-2 text-[15px] text-fg placeholder:text-muted outline-none focus:border-accent';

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
