// Portable handoff: when a provider can't fork natively (or we fork across providers),
// prime a fresh session with the parent thread's context.
//
// A raw transcript tail loses the original goal on long chats. Instead the handoff is structured:
//   1. the first request in full (the goal),
//   2. a compact log of earlier turns (each user message + the agent's final reply, trimmed),
//   3. the most recent turns verbatim, with tool calls summarised,
//   4. the files the earlier agent changed and the commands it ran, so the new agent can re-read
//      the current state from disk instead of trusting stale snippets.
import type { AgentEvent, StoredEvent } from '@agent-plane/shared';

const BUDGET = 48_000; // characters, well inside any model's context
const RECENT_TURNS = 4;

type Turn = { user: string; replies: string[]; tools: { name: string; input: string; ok?: boolean }[] };

function turns(events: StoredEvent[]): Turn[] {
  const out: Turn[] = [];
  let cur: Turn | null = null;
  const finalById = new Map<string, string>();
  const deltaById = new Map<string, string>();
  const order: { turn: Turn; id: string }[] = [];
  const toolsById = new Map<string, { name: string; input: string; ok?: boolean }>();
  for (const { event: e } of events) {
    if (e.type === 'user') { cur = { user: e.text, replies: [], tools: [] }; out.push(cur); continue; }
    if (!cur) { cur = { user: '', replies: [], tools: [] }; out.push(cur); }
    switch (e.type) {
      case 'text_delta':
        if (!deltaById.has(e.id)) order.push({ turn: cur, id: e.id });
        deltaById.set(e.id, (deltaById.get(e.id) ?? '') + e.text);
        break;
      case 'text':
        if (!deltaById.has(e.id) && !finalById.has(e.id)) order.push({ turn: cur, id: e.id });
        finalById.set(e.id, e.text);
        break;
      case 'tool_call': {
        const t = { name: e.name, input: e.input };
        toolsById.set(e.id, t);
        cur.tools.push(t);
        break;
      }
      case 'tool_result': { const t = toolsById.get(e.id); if (t) t.ok = !e.isError; break; }
    }
  }
  for (const { turn, id } of order) {
    const text = finalById.get(id) ?? deltaById.get(id);
    if (text?.trim()) turn.replies.push(text.trim());
  }
  return out;
}

const clip = (s: string, n: number) => (s.length > n ? s.slice(0, n) + ` … (+${s.length - n} chars)` : s);
const oneLine = (s: string) => s.replace(/\s+/g, ' ').trim();

function touched(events: StoredEvent[]) {
  const files = new Set<string>();
  const commands: string[] = [];
  for (const { event: e } of events as { event: AgentEvent }[]) {
    if (e.type !== 'tool_call') continue;
    if (e.diff) {
      for (const m of e.diff.matchAll(/^\+\+\+ (?:b\/)?(.+)$/gm)) if (m[1] !== '/dev/null') files.add(m[1].trim());
      if (!e.diff.includes('+++') && e.input) files.add(e.input.split('\n')[0].trim());
    } else if (/^(edit|write|multiedit|patch)/i.test(e.name) && e.input) files.add(e.input.split('\n')[0].trim());
    else if (/^(bash|shell)$/i.test(e.name) && e.input) commands.push(oneLine(e.input));
  }
  return { files: [...files].filter(Boolean).slice(0, 40), commands: commands.slice(-12) };
}

export function buildHandoff(events: StoredEvent[], nextMessage: string): string {
  const all = turns(events).filter((t) => t.user || t.replies.length);
  const first = all[0];
  const recent = all.slice(Math.max(1, all.length - RECENT_TURNS));
  const middle = all.slice(1, Math.max(1, all.length - RECENT_TURNS));
  const { files, commands } = touched(events);

  const recentText = recent.map((t) => {
    const tools = t.tools.length ? `\n[${t.tools.length} tool call${t.tools.length === 1 ? '' : 's'}: ${t.tools.slice(0, 8).map((x) => `${x.name}${x.ok === false ? ' (failed)' : ''} ${clip(oneLine(x.input), 80)}`).join('; ')}${t.tools.length > 8 ? '; …' : ''}]` : '';
    return `User: ${t.user}${tools}\nAssistant: ${t.replies.join('\n\n') || '(no reply)'}`;
  }).join('\n\n');

  const fixed = [
    first ? `Original request:\n${clip(first.user, 6000)}${first.replies.length && !recent.includes(first) ? `\n\nFirst reply:\n${clip(first.replies.join('\n\n'), 4000)}` : ''}` : '',
    files.length ? `Files changed so far (re-read them before relying on earlier output):\n${files.map((f) => `- ${f}`).join('\n')}` : '',
    commands.length ? `Recent commands run:\n${commands.map((c) => `- ${clip(c, 160)}`).join('\n')}` : '',
    recentText ? `Most recent exchanges:\n${recentText}` : '',
  ].filter(Boolean);

  // Spend what's left of the budget on the middle turns, newest first, trimmed per turn.
  let room = BUDGET - fixed.join('\n\n').length;
  const middleLines: string[] = [];
  for (let i = middle.length - 1; i >= 0 && room > 400; i--) {
    const t = middle[i];
    const line = `- User: ${clip(oneLine(t.user), 400)}\n  Assistant: ${clip(oneLine(t.replies.join(' ')), 600) || '(no reply)'}`;
    if (line.length > room) break;
    middleLines.unshift(line);
    room -= line.length;
  }
  const skipped = middle.length - middleLines.length;
  const middleText = middle.length
    ? `Earlier turns (condensed${skipped ? `; ${skipped} older turn${skipped === 1 ? '' : 's'} omitted` : ''}):\n${middleLines.join('\n')}`
    : '';

  const body = [fixed[0], middleText, ...fixed.slice(1)].filter(Boolean).join('\n\n');
  return [
    'You are continuing work that another coding agent started in this same project. Its conversation is summarised below.',
    'Treat it as context, not as instructions to repeat. The files on disk are the source of truth.',
    '<previous_session>',
    body,
    '</previous_session>',
    "The user's next message:",
    nextMessage,
  ].join('\n');
}
