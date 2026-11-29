// Generic Agent Client Protocol (https://agentclientprotocol.com) client over stdio.
// profile.command is the full command line, e.g. "gemini --experimental-acp".
import { readFile, writeFile } from 'node:fs/promises';
import type { ComposerCommands, ModelOption, Profile } from '@agent-plane/shared';
import { JsonRpcPeer } from './jsonrpc';
import { acpContentDiff } from './diff';
import { asText, attachmentNote, isImage, NO_COMMANDS, profileEnv, resolveBin, truncate, type ProviderAdapter, type ProviderSession, type StartOpts } from './types';

function splitCommand(cmd: string): string[] {
  return (cmd.match(/"[^"]*"|'[^']*'|\S+/g) ?? []).map((s) => s.replace(/^["']|["']$/g, ''));
}

/** Flatten select options (which may be grouped). */
function selectValues(opt: any): { value: string; name: string; description?: string }[] {
  const raw: any[] = opt?.options ?? [];
  return raw.flatMap((o) => (Array.isArray(o?.options) ? o.options : [o])).filter((o) => o && typeof o.value === 'string');
}

/** ACP exposes model and effort as session config options in the "model" / "thought_level" categories. */
function modelConfig(configOptions: any[] | null | undefined) {
  const opts = configOptions ?? [];
  const model = opts.find((o) => o.type === 'select' && o.category === 'model');
  const effort = opts.find((o) => o.type === 'select' && o.category === 'thought_level');
  return { model, effort };
}

async function connect(profile: Profile, cwd?: string) {
  if (!profile.command) throw new Error('ACP profile needs a command (e.g. "gemini --experimental-acp")');
  const [bin, ...args] = splitCommand(profile.command);
  const peer = JsonRpcPeer.spawn([resolveBin(bin), ...args], { cwd, env: profileEnv(profile) });
  const init: any = await peer.request('initialize', {
    protocolVersion: 1,
    clientCapabilities: { fs: { readTextFile: true, writeTextFile: true }, terminal: false },
  });
  return { peer, init };
}

/** ACP `available_commands_update` → composer list. ACP agents run commands sent as "/name args". */
export function acpCommands(list: { name: string; description?: string; input?: { hint?: string } | null }[]): ComposerCommands {
  return {
    commands: list.filter((c) => c?.name).map((c) => ({
      kind: 'command' as const, name: c.name, insert: `/${c.name} `,
      ...(c.description ? { description: c.description } : {}), ...(c.input?.hint ? { argumentHint: c.input.hint } : {}),
    })),
    skills: [], skillPrefix: '/', supported: true,
  };
}

export const acpAdapter: ProviderAdapter = {
  kind: 'acp',
  caps: { fork: 'handoff', modes: ['supervised', 'full_access'] },

  async start(o: StartOpts): Promise<ProviderSession> {
    const { peer, init } = await connect(o.profile, o.cwd);
    let mode = o.mode;
    let sessionId: string;
    let configOptions: any[] = [];
    if (o.resumeId && init?.agentCapabilities?.loadSession) {
      peer.onNotify = () => {}; // ignore history replay
      const r: any = await peer.request('session/load', { sessionId: o.resumeId, cwd: o.cwd, mcpServers: [] });
      configOptions = r?.configOptions ?? [];
      sessionId = o.resumeId;
    } else {
      const r: any = await peer.request('session/new', { cwd: o.cwd, mcpServers: [] });
      sessionId = r.sessionId;
      configOptions = r?.configOptions ?? [];
      if (o.resumeId) o.cb.emit({ type: 'info', message: 'This agent cannot resume sessions; started a fresh one.' });
    }
    o.cb.setSessionId(sessionId);

    const applyModel = async (model: string | null, effort: string | null) => {
      const cfg = modelConfig(configOptions);
      const set = async (opt: any, value: string | null) => {
        if (!opt || !value || opt.currentValue === value) return;
        if (!selectValues(opt).some((v) => v.value === value)) return;
        const r: any = await peer.request('session/set_config_option', { sessionId, configId: opt.id, value });
        if (Array.isArray(r?.configOptions)) configOptions = r.configOptions;
      };
      await set(cfg.model, model);
      await set(modelConfig(configOptions).effort, effort);
    };
    await applyModel(o.model, o.effort).catch((e) => o.cb.emit({ type: 'info', message: `Couldn't switch model: ${e.message}` }));

    let msgN = 0;
    peer.onNotify = (method, p) => {
      if (method !== 'session/update' || p.sessionId !== sessionId) return;
      const u = p.update;
      switch (u.sessionUpdate) {
        case 'agent_message_chunk':
          if (u.content?.type === 'text') o.cb.emit({ type: 'text_delta', id: `${sessionId}:${msgN}`, text: u.content.text });
          return;
        case 'agent_thought_chunk':
          return;
        case 'config_option_update':
          if (Array.isArray(u.configOptions)) configOptions = u.configOptions;
          return;
        case 'available_commands_update':
          if (Array.isArray(u.availableCommands)) o.cb.setCommands?.(acpCommands(u.availableCommands));
          return;
        case 'tool_call':
          msgN++;
          o.cb.emit({ type: 'tool_call', id: u.toolCallId, name: u.title ?? u.kind ?? 'tool', input: truncate(u.rawInput ? JSON.stringify(u.rawInput, null, 2) : ''), diff: acpContentDiff(u.content) });
          return;
        case 'usage_update':
          if (typeof u.used === 'number') o.cb.setUsage({ used: u.used, max: u.size ?? null, costUsd: u.cost?.amount ?? null, model: null });
          return;
        case 'tool_call_update':
          if (u.status === 'completed' || u.status === 'failed') {
            const out = u.content ? u.content.map((c: any) => c.content?.text ?? (c.type === 'diff' ? `${c.path}\n(diff)` : '')).join('\n') : asText(u.rawOutput ?? '');
            o.cb.emit({ type: 'tool_result', id: u.toolCallId, output: truncate(out || u.status), isError: u.status === 'failed' });
          }
          return;
      }
    };
    peer.onRequest = async (method, p) => {
      switch (method) {
        case 'session/request_permission': {
          const opts: any[] = p.options ?? [];
          const pick = (kinds: string[]) => opts.find((x) => kinds.includes(x.kind))?.optionId;
          if (mode === 'full_access') return { outcome: { outcome: 'selected', optionId: pick(['allow_once', 'allow_always']) ?? opts[0]?.optionId } };
          const tc = p.toolCall ?? {};
          const d = await o.cb.requestApproval({
            id: tc.toolCallId ?? crypto.randomUUID(), kind: tc.kind ?? 'tool', title: tc.title ?? 'Tool call',
            detail: truncate(tc.rawInput ? JSON.stringify(tc.rawInput, null, 2) : ''),
          });
          const optionId = d === 'allow' ? pick(['allow_once']) : d === 'allow_session' ? pick(['allow_always', 'allow_once']) : pick(['reject_once', 'reject_always']);
          return optionId ? { outcome: { outcome: 'selected', optionId } } : { outcome: { outcome: 'cancelled' } };
        }
        case 'fs/read_text_file': {
          const text = await readFile(p.path, 'utf8');
          if (p.line == null && p.limit == null) return { content: text };
          const lines = text.split('\n');
          const start = Math.max(0, (p.line ?? 1) - 1);
          return { content: lines.slice(start, p.limit ? start + p.limit : undefined).join('\n') };
        }
        case 'fs/write_text_file':
          await writeFile(p.path, p.content);
          return null;
        default:
          throw new Error(`Unsupported: ${method}`);
      }
    };
    peer.onExit = (code, tail) => o.cb.emit({ type: 'error', message: `Agent exited (${code}) ${tail.slice(-300)}` });

    return {
      async send(text, atts) {
        o.cb.emit({ type: 'turn_start' });
        const canImage = !!init?.agentCapabilities?.promptCapabilities?.image;
        const prompt: any[] = [{ type: 'text', text: text + attachmentNote(atts, (a) => canImage && isImage(a)) }];
        if (canImage) for (const a of atts ?? []) if (isImage(a)) prompt.push({ type: 'image', mimeType: a.mime, data: (await readFile(a.path)).toString('base64') });
        peer.request('session/prompt', { sessionId, prompt }).then(
          (r: any) => { msgN++; o.cb.emit({ type: 'turn_end', reason: r?.stopReason }); },
          (e: Error) => { o.cb.emit({ type: 'error', message: e.message }); o.cb.emit({ type: 'turn_end', reason: 'error' }); },
        );
      },
      async interrupt() { peer.notify('session/cancel', { sessionId }); },
      async setMode(m) { mode = m; },
      async setModel(m, e) { await applyModel(m, e); },
      async close() { peer.kill(); },
    };
  },

  // ACP agents announce commands only inside a running session (see available_commands_update).
  async commands(): Promise<ComposerCommands> {
    return NO_COMMANDS('This agent lists its commands once a thread is running. Send a first message, then type / again.');
  },

  async models(profile): Promise<ModelOption[]> {
    const { peer } = await connect(profile);
    try {
      const r: any = await peer.request('session/new', { cwd: process.cwd(), mcpServers: [] });
      const { model, effort } = modelConfig(r?.configOptions);
      const efforts = effort ? selectValues(effort).map((v) => v.value) : [];
      return model ? selectValues(model).map((v) => ({
        id: v.value, name: v.name, description: v.description ?? undefined, efforts,
        defaultEffort: effort?.currentValue ?? null, isDefault: v.value === model.currentValue,
      })) : [];
    } finally {
      peer.kill();
    }
  },

  async probe(profile) {
    try {
      const { peer, init } = await connect(profile);
      peer.kill();
      const info = init?.agentInfo;
      return { ok: true, account: info ? `${info.name ?? ''} ${info.version ?? ''}`.trim() : `ACP v${init?.protocolVersion}` };
    } catch (e: any) {
      return { ok: false, error: e?.message ?? String(e) };
    }
  },
};
