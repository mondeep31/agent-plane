// Cursor via `cursor-agent -p --output-format stream-json`, one process per turn, resumed by chat id.
// Headless Cursor has no interactive approvals: read_only (no --force) or full_access (--force).
import type { ComposerCommands, ModelOption, Profile } from '@agent-plane/shared';
import { attachmentNote, NO_COMMANDS, profileEnv, resolveBin, truncate, type ProviderAdapter, type ProviderSession, type StartOpts } from './types';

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

const FALLBACK_MODELS: ModelOption[] = ['auto', 'gpt-5', 'sonnet-4', 'sonnet-4-thinking', 'opus-4.1'].map((id, i) => ({
  id, name: id, efforts: [], isDefault: i === 0,
  description: i === 0 ? 'Add CURSOR_API_KEY to this profile to see every model your Cursor plan has' : undefined,
}));

/** Map Cursor's /v1/models body ({ items: ModelListItem[] }) to picker options. */
export function cursorModelsFromApi(body: any): ModelOption[] {
  const items: any[] = Array.isArray(body?.items) ? body.items : Array.isArray(body) ? body : [];
  return items
    .filter((m) => m && typeof m.id === 'string')
    .map((m) => {
      // cursor-agent's --model takes only a model id, so Cursor's per-model parameters (effort, fast) aren't offered.
      return { id: m.id, name: m.displayName || m.id, description: m.description, efforts: [] as string[] };
    });
}

export const cursorAdapter: ProviderAdapter = {
  kind: 'cursor',
  caps: {
    fork: 'handoff',
    modes: ['full_access', 'read_only'],
    note: 'Cursor headless mode cannot ask for approvals: Full access auto-runs tools, Read only blocks edits/commands.',
  },

  async commands(): Promise<ComposerCommands> {
    return NO_COMMANDS("Cursor's headless mode doesn't run slash commands or skills. Describe the task instead.");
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
        const args = [bin, '-p', '--output-format', 'stream-json', '--trust']; // the workspace was chosen in agent-plane; headless runs can't answer Cursor's trust prompt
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
          const turnId = crypto.randomUUID().slice(0, 8); // ids must be unique across turns of the same chat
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
                if (t) o.cb.emit({ type: 'text_delta', id: `${chatId}:${turnId}:${msgN}`, text: t });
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

  /**
   * Full model list from Cursor's API (the same source T3 Code uses), which needs a Cursor API key
   * (CURSOR_API_KEY on the profile or in its ENV_FILE). Without one, fall back to the CLI's documented names.
   */
  async models(profile: Profile) {
    const key = profileEnv(profile).CURSOR_API_KEY?.trim();
    if (!key) return FALLBACK_MODELS;
    const base = (process.env.CURSOR_API_BASE_URL || 'https://api.cursor.com').replace(/\/+$/, '');
    const res = await fetch(`${base}/v1/models`, { headers: { authorization: `Bearer ${key}` }, signal: AbortSignal.timeout(15000) });
    if (res.status === 401 || res.status === 403) throw new Error('Cursor rejected the API key. Check CURSOR_API_KEY on this profile.');
    if (!res.ok) throw new Error(`Cursor model list failed (${res.status}).`);
    return cursorModelsFromApi(await res.json());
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
