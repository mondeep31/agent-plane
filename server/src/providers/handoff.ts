// Portable handoff: when a provider can't fork natively (or we fork across providers),
// prime a fresh session with a compact transcript of the parent thread.
import type { StoredEvent } from '@agent-plane/shared';

const MAX = 60_000;

export function buildHandoff(events: StoredEvent[], nextMessage: string): string {
  const lines: string[] = [];
  const finalTexts = new Set(events.filter((e) => e.event.type === 'text').map((e) => (e.event as any).id));
  let deltaBuf: { id: string; text: string } | null = null;
  const flush = () => {
    if (deltaBuf && !finalTexts.has(deltaBuf.id)) lines.push(`Assistant: ${deltaBuf.text}`);
    deltaBuf = null;
  };
  for (const { event: e } of events) {
    if (e.type !== 'text_delta') flush();
    switch (e.type) {
      case 'user': lines.push(`User: ${e.text}`); break;
      case 'text': lines.push(`Assistant: ${e.text}`); break;
      case 'text_delta':
        if (deltaBuf && deltaBuf.id !== e.id) flush();
        deltaBuf = deltaBuf ?? { id: e.id, text: '' };
        deltaBuf.text += e.text;
        break;
      case 'tool_call': lines.push(`[tool ${e.name}] ${e.input.slice(0, 300)}`); break;
      case 'tool_result': lines.push(`[result] ${e.output.slice(0, 300)}`); break;
    }
  }
  flush();
  let transcript = lines.join('\n');
  if (transcript.length > MAX) transcript = '…(earlier history truncated)\n' + transcript.slice(-MAX);
  return [
    'You are continuing a conversation that was started in another agent session. Here is the transcript so far:',
    '<transcript>',
    transcript,
    '</transcript>',
    'Continue from here. The user\'s next message:',
    nextMessage,
  ].join('\n');
}
