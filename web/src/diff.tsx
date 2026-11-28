// Unified diff viewer: per-file sections, +/- coloring, old/new line numbers.
import { useMemo, useState } from 'react';
import { ChevronRight, FileDiff } from 'lucide-react';

type Line = { kind: 'add' | 'del' | 'ctx' | 'hunk'; text: string; a?: number; b?: number };
type FileDiffT = { path: string; lines: Line[]; added: number; removed: number };

export function parseDiff(diff: string): FileDiffT[] {
  const files: FileDiffT[] = [];
  let cur = null as FileDiffT | null;
  let a = 0, b = 0;
  const start = (path: string): FileDiffT => { const f: FileDiffT = { path, lines: [], added: 0, removed: 0 }; files.push(f); cur = f; return f; };
  for (const raw of diff.split('\n')) {
    if (raw.startsWith('diff --git')) { start(raw.split(' b/')[1] ?? raw.slice(11)); continue; }
    if (raw.startsWith('--- ')) {
      const from = raw.slice(4).replace(/^a\//, '').split('\t')[0];
      if (!cur || cur.lines.length) start(from === '/dev/null' ? '' : from);
      continue;
    }
    if (raw.startsWith('+++ ')) {
      const to = raw.slice(4).replace(/^b\//, '').split('\t')[0];
      if (cur && (to !== '/dev/null' || !cur.path)) cur.path = to === '/dev/null' ? cur.path : to;
      continue;
    }
    if (!cur) start('changes');
    const f = cur!;
    const m = raw.match(/^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@(.*)$/);
    if (m) { a = +m[1]; b = +m[2]; f.lines.push({ kind: 'hunk', text: m[3]?.trim() ?? '' }); continue; }
    if (raw.startsWith('\\')) continue; // "\ No newline at end of file"
    if (raw.startsWith('+')) { f.lines.push({ kind: 'add', text: raw.slice(1), b: b++ }); f.added++; }
    else if (raw.startsWith('-')) { f.lines.push({ kind: 'del', text: raw.slice(1), a: a++ }); f.removed++; }
    else if (raw.startsWith(' ') || (raw === '' && f.lines.length)) f.lines.push({ kind: 'ctx', text: raw.slice(1), a: a++, b: b++ });
  }
  return files.filter((f) => f.lines.length);
}

export function DiffStat({ diff }: { diff: string }) {
  const files = useMemo(() => parseDiff(diff), [diff]);
  const add = files.reduce((n, f) => n + f.added, 0);
  const del = files.reduce((n, f) => n + f.removed, 0);
  if (!add && !del) return null;
  return (
    <span className="shrink-0 font-mono text-2xs tabular-nums">
      {add > 0 && <span className="text-success">+{add}</span>}{add > 0 && del > 0 && ' '}{del > 0 && <span className="text-error">−{del}</span>}
    </span>
  );
}

export function DiffView({ diff }: { diff: string }) {
  const files = useMemo(() => parseDiff(diff), [diff]);
  if (!files.length) return <pre className="px-3 py-2 font-mono text-2xs whitespace-pre-wrap text-muted-foreground">{diff}</pre>;
  return (
    <div className="flex flex-col">
      {files.map((f, i) => <FileSection key={i} f={f} first={i === 0} defaultOpen={files.length <= 3} />)}
    </div>
  );
}

function FileSection({ f, first, defaultOpen }: { f: FileDiffT; first: boolean; defaultOpen: boolean }) {
  const [open, setOpen] = useState(defaultOpen);
  return (
    <div className={first ? '' : 'border-t border-border'}>
      <button onClick={() => setOpen((v) => !v)} className="flex w-full min-w-0 items-center gap-2 px-3 py-1.5 text-left text-xs hover:bg-accent">
        <ChevronRight className={`size-3.5 shrink-0 text-muted-foreground transition-transform ${open ? 'rotate-90' : ''}`} />
        <FileDiff className="size-3.5 shrink-0 text-muted-foreground" />
        <span className="min-w-0 flex-1 truncate font-mono text-2xs">{f.path || 'file'}</span>
        <span className="shrink-0 font-mono text-2xs tabular-nums">
          <span className="text-success">+{f.added}</span> <span className="text-error">−{f.removed}</span>
        </span>
      </button>
      {open && (
        <div className="max-h-96 overflow-auto border-t border-border font-mono text-2xs leading-[1.6]">
          <table className="w-full border-collapse">
            <tbody>
              {f.lines.map((l, i) =>
                l.kind === 'hunk' ? (
                  <tr key={i} className="bg-muted text-muted-foreground"><td colSpan={3} className="px-3 py-0.5">{l.text ? `@@ ${l.text}` : '⋯'}</td></tr>
                ) : (
                  <tr key={i} className={l.kind === 'add' ? 'diff-add' : l.kind === 'del' ? 'diff-del' : ''}>
                    <td className="w-px px-2 text-right text-muted-foreground/60 select-none tabular-nums">{l.a ?? ''}</td>
                    <td className="w-px px-2 text-right text-muted-foreground/60 select-none tabular-nums">{l.b ?? ''}</td>
                    <td className="pr-3 whitespace-pre"><span className="select-none text-muted-foreground/70">{l.kind === 'add' ? '+' : l.kind === 'del' ? '−' : ' '}</span>{l.text}</td>
                  </tr>
                ),
              )}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
