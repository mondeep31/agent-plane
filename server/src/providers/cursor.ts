// Cursor via `cursor-agent -p --output-format stream-json`, one process per turn, resumed by chat id.
// Headless Cursor has no interactive approvals: read_only (no --force) or full_access (--force).
import type { Profile } from '@agent-plane/shared';
import { attachmentNote, profileEnv, resolveBin, truncate, type ProviderAdapter, type ProviderSession, type StartOpts } from './types';

function describeToolCall(tc: any): { name: string; input: string } {
  const key = tc && Object.keys(tc)[0];
  if (!key) return { name: 'tool', input: '' };
  const args = tc[key]?.args ?? {};
  const name = key.replace(/ToolCall$/, '');
  if (args.command) return { name, input: String(args.command) };
  if (args.path) return { name, input: String(args.path) };
  return { name, input: truncate(JSON.stringify(args, null, 2)) };
}

function toolOutput(tc: any): { output: string; isError: boolean } {
  const key = tc && Object.keys(tc)[0];
  const r = key ? tc[key]?.result : undefined;
  if (!r) return { output: 'done', isError: false };
  if (r.success) return { output: truncate(typeof r.success === 'object' ? JSON.stringify(r.success, null, 2) : String(r.success)), isError: false };
  return { output: truncate(JSON.stringify(r.error ?? r.failure ?? r, null, 2)), isError: true };
}

export const cursorAdapter: ProviderAdapter = {
  kind: 'cursor',
  caps: {
    fork: 'handoff',
    modes: ['full_access', 'read_only'],
    note: 'Cursor headless mode cannot ask for approvals: Full access auto-runs tools, Read only blocks edits/commands.',
  },

  async start(o: StartOpts): Promise<ProviderSession> {
    let chatId = o.resumeId ?? null;
    let mode = o.mode;
    let model = o.model;
    let proc: ReturnType<typeof Bun.spawn> | null = null;
    const bin = resolveBin('cursor-agent', o.profile.command);

    return {
      async send(text, atts) {
        if (proc) throw new Error('A turn is already running');
        text = text + attachmentNote(atts);
        o.cb.emit({ type: 'turn_start' });
        const args = [bin, '-p', '--output-format', 'stream-json'];
        if (mode === 'full_access') args.push('--force');
        if (model) args.push('--model', model); // per turn, so switching applies to the next message
        if (chatId) args.push('--resume', chatId);
        args.push(text);
        const p = Bun.spawn(args, { cwd: o.cwd, env: profileEnv(o.profile), stdin: 'ignore', stdout: 'pipe', stderr: 'pipe' });
        proc = p;
        (async () => {
          const dec = new TextDecoder();
          let buf = '';
          let gotResult = false;
          let msgN = 0;
          for await (const chunk of p.stdout) {
            buf += dec.decode(chunk, { stream: true });
            let nl: number;
            while ((nl = buf.indexOf('\n')) >= 0) {
              const line = buf.slice(0, nl).trim();
              buf = buf.slice(nl + 1);
              if (!line.startsWith('{')) continue;
              let m: any;
              try { m = JSON.parse(line); } catch { continue; }
              if (m.session_id && m.session_id !== chatId) { chatId = m.session_id; o.cb.setSessionId(m.session_id); }
              if (m.type === 'assistant') {
                const t = (m.message?.content ?? []).filter((c: any) => c.type === 'text').map((c: any) => c.text).join('');
                if (t) o.cb.emit({ type: 'text_delta', id: `${chatId}:${msgN}`, text: t });
              } else if (m.type === 'tool_call') {
                msgN++;
                if (m.subtype === 'started') o.cb.emit({ type: 'tool_call', id: m.call_id, ...describeToolCall(m.tool_call) });
                else if (m.subtype === 'completed') o.cb.emit({ type: 'tool_result', id: m.call_id, ...toolOutput(m.tool_call) });
              } else if (m.type === 'result') {
                gotResult = true;
                if (m.is_error) o.cb.emit({ type: 'error', message: String(m.result ?? 'Cursor error') });
              }
            }
          }
          const code = await p.exited;
          if (!gotResult && code !== 0) {
            const err = await new Response(p.stderr).text();
            o.cb.emit({ type: 'error', message: err.trim().slice(-1000) || `cursor-agent exited ${code}` });
          }
          proc = null;
          o.cb.emit({ type: 'turn_end', reason: code === 0 ? 'completed' : 'failed' });
        })();
      },
      async interrupt() { proc?.kill('SIGINT'); },
      async setMode(m) { mode = m; },
      async setModel(m) { model = m; },
      async close() { proc?.kill(); },
    };
  },

  // cursor-agent has no model-list command; offer its documented model names. Any other name can be typed in the picker.
  async models() {
    return ['auto', 'gpt-5', 'sonnet-4', 'sonnet-4-thinking', 'opus-4.1'].map((id, i) => ({ id, name: id, efforts: [], isDefault: i === 0 }));
  },

  async probe(profile: Profile) {
    let bin: string;
    try { bin = resolveBin('cursor-agent', profile.command); } catch (e: any) { return { ok: false, error: e.message }; }
    const p = Bun.spawn([bin, 'status'], { env: profileEnv(profile), stdin: 'ignore', stdout: 'pipe', stderr: 'pipe' });
    const timer = setTimeout(() => p.kill(), 15000);
    const out = (await new Response(p.stdout).text()).replace(/\x1b\[[0-9;]*[A-Za-z]/g, '');
    await p.exited;
    clearTimeout(timer);
    if (/not logged in|logged out/i.test(out)) return { ok: false, error: 'Not logged in (run `cursor-agent login`)' };
    const m = out.match(/Logged in(?: as)?\s+([^\s]+@[^\s]+)/i);
    if (m) return { ok: true, account: m[1] };
    if (/Logged in/i.test(out)) return { ok: true, account: 'Cursor account' };
    return { ok: false, error: out.trim().split('\n').slice(-2).join(' ') || 'Not logged in (run `cursor-agent login`)' };
  },
};
