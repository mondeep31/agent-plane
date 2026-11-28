// Context-window and plan-limit indicators.
import type { ContextUsage, LimitWindow, ProfileUsage } from '@agent-plane/shared';

export function fmtTokens(n: number) {
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(n % 1_000_000 ? 1 : 0)}M`;
  if (n >= 1000) return `${Math.round(n / 1000)}k`;
  return String(n);
}

function tone(pct: number) {
  return pct >= 90 ? 'text-error' : pct >= 70 ? 'text-warning' : 'text-muted-foreground';
}
function stroke(pct: number) {
  return pct >= 90 ? 'var(--error)' : pct >= 70 ? 'var(--warning)' : 'var(--muted-foreground)';
}

export function resetsIn(ts: number | null) {
  if (!ts) return '';
  const m = Math.max(0, Math.round((ts - Date.now()) / 60000));
  if (m < 60) return `resets in ${m}m`;
  const h = Math.floor(m / 60);
  if (h < 48) return `resets in ${h}h ${m % 60}m`;
  return `resets in ${Math.round(h / 24)}d`;
}

/** Ring + "42% · 84k / 200k" for the composer footer. */
export function ContextMeter({ usage, compact }: { usage: ContextUsage | null; compact?: boolean }) {
  if (!usage || !usage.max) return null;
  const pct = Math.min(100, Math.round((usage.used / usage.max) * 100));
  const r = 6, c = 2 * Math.PI * r;
  const title = `Context: ${usage.used.toLocaleString()} of ${usage.max.toLocaleString()} tokens (${pct}%)${usage.costUsd != null ? ` · session cost ≈ $${usage.costUsd.toFixed(2)}` : ''}${usage.model ? ` · ${usage.model}` : ''}`;
  return (
    <span className={`inline-flex shrink-0 items-center gap-1.5 px-1 text-2xs tabular-nums ${tone(pct)}`} title={title} aria-label={title}>
      <svg width="16" height="16" viewBox="0 0 16 16" className="-rotate-90">
        <circle cx="8" cy="8" r={r} fill="none" stroke="var(--border)" strokeWidth="2" />
        <circle cx="8" cy="8" r={r} fill="none" stroke={stroke(pct)} strokeWidth="2" strokeLinecap="round" strokeDasharray={`${(pct / 100) * c} ${c}`} />
      </svg>
      {compact ? `${pct}%` : <>{pct}% <span className="hidden sm:inline">· {fmtTokens(usage.used)} / {fmtTokens(usage.max)}</span></>}
    </span>
  );
}

function Bar({ w }: { w: LimitWindow }) {
  const pct = Math.min(100, Math.max(0, w.usedPercent));
  return (
    <div className="flex flex-col gap-1">
      <div className="flex items-baseline justify-between gap-2 text-2xs">
        <span className="text-foreground/90">{w.label}</span>
        <span className={`tabular-nums ${tone(pct)}`}>{pct}% used{w.resetsAt ? <span className="text-muted-foreground"> · {resetsIn(w.resetsAt)}</span> : null}</span>
      </div>
      <div className="h-1 overflow-hidden rounded-full bg-border">
        <div className="h-full rounded-full" style={{ width: `${pct}%`, background: stroke(pct) }} />
      </div>
    </div>
  );
}

export function LimitBars({ usage }: { usage?: ProfileUsage }) {
  if (!usage?.windows.length) return null;
  return <div className="flex flex-col gap-2">{usage.windows.map((w) => <Bar key={w.label} w={w} />)}</div>;
}

/** Highest-pressure window, for a one-line summary. */
export function worstWindow(usage?: ProfileUsage): LimitWindow | null {
  if (!usage?.windows.length) return null;
  return usage.windows.reduce((a, b) => (b.usedPercent > a.usedPercent ? b : a));
}
