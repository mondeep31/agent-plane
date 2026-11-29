// The composer's suggestion menus: "@" for files in the workspace, "/" for slash commands and
// skills, "$" for skills on agents that call them that way (Codex). Typing a trigger at the start
// of a word opens the menu. Arrows move, Enter or Tab inserts, Esc closes.
import { useEffect, useMemo, useRef, useState } from 'react';
import { FileText, Loader2, Sparkles, SquareSlash } from 'lucide-react';
import type { ComposerCommands, ComposerItem } from '@agent-plane/shared';
import { rpc } from './ws';

export type Trigger = '@' | '/' | '$';
export interface Token { trigger: Trigger; query: string; start: number; end: number }

/** The trigger token the caret is in, if any. A trigger only counts at the start of a word. */
export function tokenAt(text: string, caret: number): Token | null {
  let i = caret;
  while (i > 0 && !/\s/.test(text[i - 1])) i--;
  const word = text.slice(i, caret);
  const trigger = word[0] as Trigger;
  if (trigger !== '@' && trigger !== '/' && trigger !== '$') return null;
  const query = word.slice(1);
  // "/" mid-path (src/app) or a second trigger isn't a command; slash commands only at the start of the message.
  if (trigger === '/' && text.slice(0, i).trim() !== '') return null;
  if (/[@$/]/.test(query) && trigger !== '@') return null;
  return { trigger, query, start: i, end: caret };
}

/** Case-insensitive subsequence match; prefix matches first, then by name. */
export function filterItems(items: ComposerItem[], query: string, limit = 50): ComposerItem[] {
  const q = query.toLowerCase();
  if (!q) return items.slice(0, limit);
  const scored: { it: ComposerItem; s: number }[] = [];
  for (const it of items) {
    const n = it.name.toLowerCase();
    let s: number;
    if (n.startsWith(q)) s = 3;
    else if (n.includes(q)) s = 2;
    else {
      let j = 0;
      for (const ch of n) if (ch === q[j]) j++;
      if (j < q.length) continue;
      s = 1;
    }
    scored.push({ it, s });
  }
  return scored.sort((a, b) => b.s - a.s || a.it.name.localeCompare(b.it.name)).slice(0, limit).map((x) => x.it);
}

// One fetch per profile+workspace(+thread) shared by every composer, like the model lists.
const commandCache = new Map<string, Promise<ComposerCommands>>();
function loadCommands(profileId: string, workspaceId?: string, threadId?: string) {
  const key = `${profileId}|${workspaceId ?? ''}|${threadId ?? ''}`;
  if (!commandCache.has(key)) {
    const p = rpc('composer.commands', { profileId, workspaceId, threadId }).catch((e) => { commandCache.delete(key); throw e; });
    commandCache.set(key, p);
    // Threads can gain commands once their session starts (ACP), so don't hold those for long.
    if (threadId) setTimeout(() => commandCache.delete(key), 30_000);
  }
  return commandCache.get(key)!;
}

interface Ctx { profileId?: string; workspaceId?: string; threadId?: string; filesEnabled: boolean }

/**
 * Menu state for one textarea. Returns the open token, the rows to show, and a key handler the
 * composer runs before its own (it returns true when it used the key).
 */
export function useMentions(ctx: Ctx, value: string, onText: (v: string) => void, textarea: React.RefObject<HTMLTextAreaElement | null>) {
  const [caret, setCaret] = useState(0);
  const [dismissed, setDismissed] = useState<number | null>(null);
  const [active, setActive] = useState(0);
  const [commands, setCommands] = useState<ComposerCommands | null>(null);
  const [files, setFiles] = useState<ComposerItem[] | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const token = useMemo(() => {
    if (caret < 0) return null; // textarea not focused
    const t = tokenAt(value, Math.min(caret, value.length));
    if (!t || t.start === dismissed) return null;
    if (t.trigger === '@' && !ctx.filesEnabled) return null;
    return t;
  }, [value, caret, dismissed, ctx.filesEnabled]);
  const kind = token?.trigger;

  // Commands and skills: load once per profile/workspace/thread when a / or $ menu first opens.
  useEffect(() => { setCommands(null); }, [ctx.profileId, ctx.workspaceId, ctx.threadId]);
  useEffect(() => {
    if ((kind !== '/' && kind !== '$') || commands || !ctx.profileId) return;
    let live = true;
    setLoading(true); setError(null);
    loadCommands(ctx.profileId, ctx.workspaceId, ctx.threadId)
      .then((c) => { if (live) setCommands(c); }, (e) => { if (live) setError(e?.message ?? 'Could not load commands'); })
      .finally(() => { if (live) setLoading(false); });
    return () => { live = false; };
  }, [kind, commands, ctx.profileId, ctx.workspaceId, ctx.threadId]);

  // Files: the server ranks them; debounce so typing a path doesn't fire a request per key.
  const query = token?.query ?? '';
  useEffect(() => {
    if (kind !== '@' || !ctx.workspaceId) return;
    let live = true;
    const t = setTimeout(() => {
      setLoading(true); setError(null);
      rpc('composer.files', { workspaceId: ctx.workspaceId!, query })
        .then((r) => { if (live) setFiles(r); }, (e) => { if (live) setError(e?.message ?? 'Could not list files'); })
        .finally(() => { if (live) setLoading(false); });
    }, files ? 80 : 0);
    return () => { live = false; clearTimeout(t); };
  }, [kind, query, ctx.workspaceId]); // eslint-disable-line react-hooks/exhaustive-deps

  const rows = useMemo<ComposerItem[]>(() => {
    if (!token) return [];
    if (token.trigger === '@') return files ?? [];
    if (!commands) return [];
    // Agents that call skills with "$" keep them out of the "/" menu, and vice versa.
    const pool = token.trigger === '$'
      ? commands.skills
      : commands.skillPrefix === '/' ? [...commands.commands, ...commands.skills] : commands.commands;
    return filterItems(pool, token.query);
  }, [token, files, commands]);

  useEffect(() => { setActive(0); }, [token?.trigger, token?.start, rows.length]);

  const note = useMemo(() => {
    if (!token || loading || error) return null;
    if (token.trigger === '@') return files && !rows.length ? 'No matching files.' : null;
    if (!commands) return null;
    if (!commands.supported) return commands.note ?? "This agent doesn't offer commands here.";
    if (token.trigger === '$' && commands.skillPrefix === '/') return 'This agent calls skills with /. Type / to see them.';
    if (!rows.length) return commands.note ?? (token.query ? 'Nothing matches.' : token.trigger === '$' ? 'No skills found.' : 'No commands found.');
    return null;
  }, [token, loading, error, files, commands, rows.length]);

  const sync = () => { const el = textarea.current; if (el) setCaret(document.activeElement === el ? el.selectionStart ?? 0 : -1); };

  const pick = (it: ComposerItem) => {
    if (!token) return;
    const after = value.slice(token.end).replace(/^\S*/, ''); // drop the rest of a half-typed word
    const insert = after.startsWith(' ') ? it.insert.trimEnd() : it.insert;
    const next = value.slice(0, token.start) + insert + after;
    const pos = token.start + insert.length;
    onText(next);
    setCaret(pos);
    requestAnimationFrame(() => { const el = textarea.current; if (el) { el.focus(); el.setSelectionRange(pos, pos); } });
  };

  const open = !!token;
  const onKeyDown = (e: React.KeyboardEvent): boolean => {
    if (!open) return false;
    if (e.key === 'Escape') { e.preventDefault(); setDismissed(token!.start); return true; }
    if (!rows.length) return false;
    if (e.key === 'ArrowDown') { e.preventDefault(); setActive((a) => (a + 1) % rows.length); return true; }
    if (e.key === 'ArrowUp') { e.preventDefault(); setActive((a) => (a - 1 + rows.length) % rows.length); return true; }
    if ((e.key === 'Enter' && !e.shiftKey) || e.key === 'Tab') { e.preventDefault(); pick(rows[active]); return true; }
    return false;
  };

  // A new word un-dismisses: Esc only hides the menu for the token it was pressed in.
  useEffect(() => { if (dismissed !== null && token === null && !tokenAt(value, caret)) setDismissed(null); }, [value, caret]); // eslint-disable-line react-hooks/exhaustive-deps

  return { open, token, rows, active, setActive, pick, onKeyDown, sync, loading, error, note };
}

const ICON = { file: FileText, skill: Sparkles, command: SquareSlash } as const;

export function MentionMenu({ m }: { m: ReturnType<typeof useMentions> }) {
  const list = useRef<HTMLDivElement>(null);
  useEffect(() => {
    list.current?.querySelector<HTMLElement>(`[data-i="${m.active}"]`)?.scrollIntoView({ block: 'nearest' });
  }, [m.active]);
  if (!m.open || !m.token) return null;
  const title = m.token.trigger === '@' ? 'Files' : m.token.trigger === '$' ? 'Skills' : 'Commands and skills';
  return (
    <div role="listbox" aria-label={title}
      className="pop-in absolute inset-x-0 bottom-full z-40 mb-2 flex max-h-72 flex-col overflow-hidden rounded-xl border border-border bg-popover shadow-float">
      <div className="flex h-8 shrink-0 items-center gap-2 border-b border-border px-3 text-2xs text-muted-foreground">
        <span className="font-medium text-foreground/80">{title}</span>
        {m.loading && <Loader2 className="size-3 animate-spin" />}
        <span className="flex-1" />
        <span className="hidden sm:inline">↑↓ to move · Enter to insert · Esc to close</span>
      </div>
      <div ref={list} className="min-h-0 flex-1 overflow-y-auto p-1">
        {m.error && <div className="px-2 py-3 text-xs text-error">{m.error}</div>}
        {m.note && <div className="px-2 py-3 text-xs text-muted-foreground">{m.note}</div>}
        {!m.rows.length && m.loading && <div className="px-2 py-3 text-xs text-muted-foreground">Loading…</div>}
        {m.rows.map((it, i) => {
          const Icon = ICON[it.kind];
          return (
            <button key={`${it.kind}:${it.insert}`} type="button" role="option" aria-selected={i === m.active} data-i={i}
              onMouseEnter={() => m.setActive(i)} onMouseDown={(e) => e.preventDefault()} onClick={() => m.pick(it)}
              className={`flex w-full min-w-0 items-center gap-2 rounded-md px-2 py-1.5 text-left text-[13px] ${i === m.active ? 'bg-accent' : ''}`}>
              <Icon className="size-3.5 shrink-0 text-muted-foreground" />
              <span className="min-w-0 flex-1">
                <span className="flex min-w-0 items-baseline gap-1.5">
                  <span className="truncate font-mono text-xs">{it.kind === 'file' ? it.name : it.insert.trim()}</span>
                  {it.argumentHint && <span className="shrink-0 truncate text-2xs text-faint">{it.argumentHint}</span>}
                  {it.kind === 'skill' && m.token!.trigger === '/' && <span className="shrink-0 rounded border border-border px-1 text-[10px] leading-4 text-muted-foreground">skill</span>}
                </span>
                {it.description && <span className="block truncate text-2xs text-muted-foreground">{it.description}</span>}
              </span>
            </button>
          );
        })}
      </div>
    </div>
  );
}
