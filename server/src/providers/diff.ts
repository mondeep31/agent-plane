// Turn provider-specific edit payloads into a unified diff for the UI.
import { createTwoFilesPatch } from 'diff';

const MAX = 60_000;

function cap(s: string) {
  return s.length > MAX ? s.slice(0, MAX) + '\n… (diff truncated)' : s;
}

/** Unified diff between two strings, without the "Index:/====" header noise. */
export function unified(path: string, before: string, after: string): string {
  const p = createTwoFilesPatch(path, path, before, after, '', '', { context: 3 });
  return p.split('\n').filter((l) => !l.startsWith('Index:') && !l.startsWith('====')).join('\n').trim();
}

/** Claude Code's Edit / MultiEdit / Write tool inputs → unified diff. */
export function claudeToolDiff(name: string, input: any): string | undefined {
  try {
    if (name === 'Edit' && typeof input?.old_string === 'string')
      return cap(unified(input.file_path ?? 'file', input.old_string, input.new_string ?? ''));
    if (name === 'MultiEdit' && Array.isArray(input?.edits))
      return cap(input.edits.map((e: any) => unified(input.file_path ?? 'file', e.old_string ?? '', e.new_string ?? '')).join('\n'));
    if (name === 'Write' && typeof input?.content === 'string')
      return cap(unified(input.file_path ?? 'file', '', input.content));
  } catch {}
  return undefined;
}

/** Codex fileChange item → unified diff (Codex already supplies per-file diffs). */
export function codexChangesDiff(changes: { path: string; kind?: any; diff: string }[]): string {
  return cap(changes.map((c) => {
    const d = c.diff ?? '';
    if (d.startsWith('---') || d.startsWith('diff ')) return d;
    const kind = c.kind?.type ?? c.kind;
    const from = kind === 'add' ? '/dev/null' : `a/${c.path}`;
    const to = kind === 'delete' ? '/dev/null' : `b/${c.path}`;
    return `--- ${from}\n+++ ${to}\n${d}`;
  }).join('\n'));
}

/** ACP tool_call content of type "diff" ({path, oldText, newText}) → unified diff. */
export function acpContentDiff(content: any[] | undefined): string | undefined {
  const diffs = (content ?? []).filter((c) => c?.type === 'diff');
  if (!diffs.length) return undefined;
  return cap(diffs.map((c) => unified(c.path ?? 'file', c.oldText ?? '', c.newText ?? '')).join('\n'));
}
