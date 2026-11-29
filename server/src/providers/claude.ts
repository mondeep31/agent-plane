// Claude Code via the official Agent SDK. Each profile = its own CLAUDE_CONFIG_DIR.
import { query, type CanUseTool, type PermissionMode as ClaudeMode, type Query, type SDKMessage, type SDKUserMessage } from '@anthropic-ai/claude-agent-sdk';
import { readFile } from 'node:fs/promises';
import type { Attachment, ComposerCommands, ComposerItem, LimitWindow, ModelOption, PermissionMode, Profile } from '@agent-plane/shared';
import { claudeToolDiff } from './diff';
import { asText, attachmentNote, isImage, profileEnv, resolveBin, truncate, type ProviderAdapter, type ProviderSession, type StartOpts } from './types';

const MODE_MAP: Record<PermissionMode, ClaudeMode> = {
  supervised: 'default',
  accept_edits: 'acceptEdits',
  full_access: 'bypassPermissions',
  read_only: 'plan',
};

/** Async queue feeding user messages into the streaming-input query. */
class InputQueue implements AsyncIterable<SDKUserMessage> {
  private items: SDKUserMessage[] = [];
  private waiter: ((r: IteratorResult<SDKUserMessage>) => void) | null = null;
  private done = false;
  push(m: SDKUserMessage) {
    if (this.waiter) { const w = this.waiter; this.waiter = null; w({ value: m, done: false }); }
    else this.items.push(m);
  }
  end() { this.done = true; this.waiter?.({ value: undefined as any, done: true }); }
  [Symbol.asyncIterator]() {
    return {
      next: (): Promise<IteratorResult<SDKUserMessage>> => {
        if (this.items.length) return Promise.resolve({ value: this.items.shift()!, done: false });
        if (this.done) return Promise.resolve({ value: undefined as any, done: true });
        return new Promise((r) => (this.waiter = r));
      },
    };
  }
}

/**
 * Use the Claude Code CLI installed on this Mac rather than the SDK's bundled binary.
 * The bundled one lives in node_modules, which a compiled server binary (the Mac app) doesn't have.
 */
export function claudeExecutable(profile: Profile): string {
  try {
    return resolveBin('claude', profile.command);
  } catch {
    throw new Error(profile.command
      ? `Claude Code was not found at ${profile.command}. Fix the binary path in this profile.`
      : 'Claude Code is not installed on this Mac. Install it from https://claude.com/claude-code, or set its path in the profile.');
  }
}

const WINDOW_LABEL: Record<string, string> = {
  five_hour: '5-hour', seven_day: 'Weekly', seven_day_opus: 'Weekly (Opus)', seven_day_sonnet: 'Weekly (Sonnet)', overage: 'Extra usage',
};

/** rate_limit_event.unifiedWindows → windows. Utilization there is a 0–1 fraction. */
function windowsFromEvent(info: any): LimitWindow[] {
  const w = info?.unifiedWindows;
  if (!w || typeof w !== 'object') {
    if (info?.rateLimitType && typeof info.utilization === 'number')
      return [{ label: WINDOW_LABEL[info.rateLimitType] ?? info.rateLimitType, usedPercent: Math.round(info.utilization * 100), resetsAt: info.resetsAt ? info.resetsAt * 1000 : null }];
    return [];
  }
  return Object.entries(w)
    .filter(([, v]: any) => v && typeof v.utilization === 'number')
    .map(([k, v]: any) => ({ label: WINDOW_LABEL[k] ?? k, usedPercent: Math.round(v.utilization * 100), resetsAt: v.resetsAt ? v.resetsAt * 1000 : null }));
}

/** usage() response → windows. Utilization there is already a 0–100 percentage. */
function windowsFromUsage(rl: any): LimitWindow[] {
  if (!rl) return [];
  return Object.keys(WINDOW_LABEL)
    .filter((k) => rl[k] && typeof rl[k].utilization === 'number')
    .map((k) => ({ label: WINDOW_LABEL[k], usedPercent: Math.round(rl[k].utilization), resetsAt: rl[k].resets_at ? Date.parse(rl[k].resets_at) : null }));
}

async function userContent(text: string, atts?: Attachment[]) {
  const images = (atts ?? []).filter(isImage);
  if (!images.length) return text + attachmentNote(atts);
  const blocks: any[] = [];
  for (const a of images) {
    const data = (await readFile(a.path)).toString('base64');
    blocks.push({ type: 'image', source: { type: 'base64', media_type: a.mime === 'image/jpg' ? 'image/jpeg' : a.mime, data } });
  }
  blocks.push({ type: 'text', text: (text || 'See the attached image.') + attachmentNote(atts, isImage) });
  return blocks;
}

/** One-line summary for the work log; full input stays available on expand. */
function toolInputSummary(name: string, input: any): string {
  if (name === 'Bash') return String(input?.command ?? '');
  if (input?.file_path && (name === 'Edit' || name === 'MultiEdit' || name === 'Write' || name === 'Read')) return String(input.file_path);
  return truncate(JSON.stringify(input, null, 2));
}

function describeTool(name: string, input: Record<string, unknown>): { title: string; detail: string } {
  if (name === 'Bash') return { title: `Run: ${String(input.command ?? '').slice(0, 120)}`, detail: String(input.command ?? '') };
  if (name === 'Edit' || name === 'Write' || name === 'MultiEdit' || name === 'NotebookEdit')
    return { title: `${name} ${input.file_path ?? input.notebook_path ?? ''}`, detail: truncate(JSON.stringify(input, null, 2)) };
  return { title: name, detail: truncate(JSON.stringify(input, null, 2)) };
}

/**
 * Built-in commands that only drive Claude Code's terminal UI, or that agent-plane already covers
 * with its own controls (model, effort, rename). They do nothing useful from a phone.
 */
const TERMINAL_ONLY = new Set([
  'clear', 'color', 'config', 'heapdump', 'model', 'effort', 'fast', 'focus', 'import', 'rename', 'output-style',
  'auto-mode-setup', 'autocompact', 'team-onboarding', 'design-consent', 'design-revoke', 'list-agents', 'agents',
  'mcp', 'keybindings-help', 'statusline', 'theme', 'vim', 'terminal-setup', 'exit', 'quit', 'resume', 'login', 'logout',
  'ide', 'permissions', 'hooks', 'workflow-launch-exec', 'memory', 'add-dir', 'doctor', 'upgrade', 'bug', 'feedback', 'release-notes', 'privacy-settings',
]);

type SdkCommand = { name: string; description?: string; argumentHint?: string; builtin?: boolean };

/** Split the SDK's command list into skills and commands for the composer menus. */
export function splitClaudeCommands(all: SdkCommand[], skillNames: Set<string>, terminalOnly: Iterable<string> = []): ComposerCommands {
  const hidden = new Set([...TERMINAL_ONLY, ...terminalOnly]);
  const seen = new Set<string>();
  const commands: ComposerItem[] = [], skills: ComposerItem[] = [];
  for (const c of all) {
    if (!c.name || c.name.startsWith('_') || seen.has(c.name)) continue;
    seen.add(c.name);
    const isSkill = skillNames.has(c.name);
    if (!isSkill && hidden.has(c.name)) continue;
    const item: ComposerItem = {
      kind: isSkill ? 'skill' : 'command', name: c.name, insert: `/${c.name} `,
      ...(c.description ? { description: c.description } : {}), ...(c.argumentHint ? { argumentHint: c.argumentHint } : {}),
    };
    (isSkill ? skills : commands).push(item);
  }
  const byName = (a: ComposerItem, b: ComposerItem) => a.name.localeCompare(b.name);
  return { commands: commands.sort(byName), skills: skills.sort(byName), skillPrefix: '/', supported: true };
}

export const claudeAdapter: ProviderAdapter = {
  kind: 'claude',
  caps: { fork: 'native', modes: ['supervised', 'accept_edits', 'full_access', 'read_only'] },

  async start(o: StartOpts): Promise<ProviderSession> {
    const input = new InputQueue();
    let approvalSeq = 0;
    const q: Query = query({
      prompt: input,
      options: {
        cwd: o.cwd,
        env: profileEnv(o.profile),
        permissionMode: MODE_MAP[o.mode],
        allowDangerouslySkipPermissions: true,
        includePartialMessages: true,
        settingSources: ['user', 'project', 'local'],
        systemPrompt: { type: 'preset', preset: 'claude_code' },
        pathToClaudeCodeExecutable: claudeExecutable(o.profile),
        ...(o.model ? { model: o.model } : {}),
        ...(o.effort ? { effort: o.effort } : {}),
        ...(o.fork
          ? { resume: o.fork.fromSessionId, forkSession: true, ...(o.fork.at ? { resumeSessionAt: o.fork.at } : {}) }
          : o.resumeId ? { resume: o.resumeId } : {}),
        canUseTool: (async (toolName, toolInput, { toolUseID }) => {
          const { title, detail } = describeTool(toolName, toolInput);
          const decision = await o.cb.requestApproval({
            id: toolUseID ?? `claude-${++approvalSeq}`, kind: toolName, title, detail,
          });
          if (decision === 'deny') return { behavior: 'deny', message: 'User denied this action.' };
          return { behavior: 'allow', updatedInput: toolInput, ...(decision === 'allow_session' ? { updatedPermissions: [{ type: 'addRules', rules: [{ toolName }], behavior: 'allow', destination: 'session' }] } : {}) };
        }) satisfies CanUseTool,
      } as any,
    });

    // Pump SDK messages → normalized events.
    (async () => {
      try {
        for await (const m of q) handle(m);
      } catch (e: any) {
        o.cb.emit({ type: 'error', message: e?.message ?? String(e) });
        o.cb.emit({ type: 'turn_end', reason: 'error' });
      }
    })();

    // Stream deltas and final assistant blocks share id `${message.id}:${blockIndex}` so the
    // final block replaces its deltas. lastUuid is the native anchor for forking at turn end.
    let streamMsgId = '';
    // Streamed text per block id. The SDK's final assistant message can number blocks differently
    // from the stream (e.g. thinking at index 0 is omitted), so final text is matched by content.
    const streamed = new Map<string, string>();
    let lastUuid: string | undefined;
    function streamedIdFor(msgId: string, text: string) {
      for (const [id, t] of streamed) if (id.startsWith(`${msgId}:`) && t === text) { streamed.delete(id); return id; }
      return null;
    }
    function handle(m: SDKMessage) {
      if ('session_id' in m && m.session_id) o.cb.setSessionId(m.session_id);
      if (m.type === 'system' && (m as any).subtype === 'commands_changed' && o.cb.setCommands) {
        const all: SdkCommand[] = (m as any).commands ?? [];
        q.reloadSkills().then((r: any) => o.cb.setCommands!(splitClaudeCommands(all, new Set((r?.skills ?? []).map((x: any) => x.name)))), () => {});
      }
      switch (m.type) {
        case 'stream_event': {
          const ev: any = m.event;
          if (m.parent_tool_use_id) return; // subagent chatter
          if (ev.type === 'message_start') streamMsgId = ev.message?.id ?? '';
          else if (ev.type === 'content_block_delta' && ev.delta?.type === 'text_delta') {
            const id = `${streamMsgId}:${ev.index}`;
            streamed.set(id, (streamed.get(id) ?? '') + ev.delta.text);
            o.cb.emit({ type: 'text_delta', id, text: ev.delta.text });
          }
          return;
        }
        case 'assistant': {
          if (m.parent_tool_use_id) return;
          lastUuid = m.uuid;
          const blocks = m.message.content as any[];
          for (let i = 0; i < blocks.length; i++) {
            const block = blocks[i];
            if (block.type === 'text') o.cb.emit({ type: 'text', id: streamedIdFor(m.message.id, block.text) ?? `${m.message.id}:${i}`, text: block.text });
            else if (block.type === 'thinking' && block.thinking) o.cb.emit({ type: 'reasoning', id: `${m.message.id}:${i}`, text: block.thinking });
            else if (block.type === 'tool_use')
              o.cb.emit({ type: 'tool_call', id: block.id, name: block.name, input: toolInputSummary(block.name, block.input), diff: claudeToolDiff(block.name, block.input) });
          }
          return;
        }
        case 'user': {
          if (m.parent_tool_use_id) return;
          const content = (m.message as any).content;
          if (Array.isArray(content))
            for (const block of content)
              if (block.type === 'tool_result')
                o.cb.emit({ type: 'tool_result', id: block.tool_use_id, output: truncate(asText(block.content)), isError: !!block.is_error });
          return;
        }
        case 'rate_limit_event': {
          const windows = windowsFromEvent((m as any).rate_limit_info);
          if (windows.length) o.cb.setLimits({ windows });
          return;
        }
        case 'result': {
          if (m.subtype !== 'success') o.cb.emit({ type: 'error', message: (m as any).errors?.join('\n') || m.subtype });
          o.cb.emit({ type: 'turn_end', reason: m.subtype, ref: lastUuid });
          const cost = (m as any).total_cost_usd ?? null;
          const mu = Object.entries(((m as any).modelUsage ?? {}) as Record<string, any>);
          // The main loop model is the one doing most of the work; helper models (e.g. Haiku for titles) cost less.
          const main = mu.sort((a, b) => (b[1].costUSD ?? 0) - (a[1].costUSD ?? 0))[0];
          // Exact fill comes from the CLI's own context accounting.
          q.getContextUsage({ detail: 'summary' }).then(
            (c) => o.cb.setUsage({ used: c.totalTokens, max: c.maxTokens || main?.[1].contextWindow || null, costUsd: cost, model: main?.[0] ?? null }),
            () => { if (main) o.cb.setUsage({ used: 0, max: main[1].contextWindow ?? null, costUsd: cost, model: main[0] }); },
          );
          return;
        }
      }
    }

    return {
      async send(text, atts) {
        o.cb.emit({ type: 'turn_start' });
        input.push({ type: 'user', message: { role: 'user', content: await userContent(text, atts) }, parent_tool_use_id: null } as SDKUserMessage);
      },
      async interrupt() { await q.interrupt(); },
      async setMode(mode) { await q.setPermissionMode(MODE_MAP[mode]); },
      async setModel(model, effort) {
        // Both apply from the next request; the CLI keeps the conversation.
        await q.setModel(model ?? undefined);
        await q.applyFlagSettings({ effortLevel: (effort ?? null) as any });
      },
      async close() { input.end(); q.close(); },
    };
  },

  async models(profile: Profile): Promise<ModelOption[]> {
    const input = new InputQueue();
    const q = query({ prompt: input, options: { env: profileEnv(profile), pathToClaudeCodeExecutable: claudeExecutable(profile) } });
    try {
      const list = await Promise.race([
        q.supportedModels(),
        new Promise<never>((_, rej) => setTimeout(() => rej(new Error('Timed out listing Claude models')), 20000)),
      ]);
      // "default" is an alias for one of the others: mark the first model it resolves to instead of listing it twice.
      const def = list.find((m) => m.value === 'default');
      const resolved = (m: { value: string; resolvedModel?: string }) => m.resolvedModel ?? m.value;
      const rows = list.filter((m) => m.value !== 'default');
      const defIdx = def ? rows.findIndex((m) => resolved(m) === resolved(def)) : -1;
      return rows.map((m, i) => ({
        id: m.value,
        name: m.displayName,
        description: m.description,
        efforts: m.supportedEffortLevels ?? [],
        isDefault: i === defIdx,
      }));
    } finally {
      input.end();
      q.close();
    }
  },

  async commands(profile: Profile, cwd: string): Promise<ComposerCommands> {
    const input = new InputQueue();
    // Same setting sources as a real session, so the folder's .claude/skills and commands show up.
    const q = query({
      prompt: input,
      options: { cwd, env: profileEnv(profile), settingSources: ['user', 'project', 'local'], pathToClaudeCodeExecutable: claudeExecutable(profile) } as any,
    });
    try {
      const timeout = new Promise<never>((_, rej) => setTimeout(() => rej(new Error('Timed out listing Claude commands')), 20000));
      const init: any = await Promise.race([q.initializationResult(), timeout]);
      const skills: any = await Promise.race([q.reloadSkills(), timeout]).catch(() => ({ skills: [] }));
      return splitClaudeCommands(init.commands ?? [], new Set((skills.skills ?? []).map((x: any) => x.name)));
    } finally {
      input.end();
      q.close();
    }
  },

  async limits(profile: Profile) {
    const input = new InputQueue();
    let q: Query;
    try {
      q = query({ prompt: input, options: { env: profileEnv(profile), pathToClaudeCodeExecutable: claudeExecutable(profile) } });
    } catch {
      return null;
    }
    try {
      const u: any = await Promise.race([
        (q as any).usage_EXPERIMENTAL_MAY_CHANGE_DO_NOT_RELY_ON_THIS_API_YET({ skipBehaviors: true }),
        new Promise<never>((_, rej) => setTimeout(() => rej(new Error('timed out')), 20000)),
      ]);
      if (!u?.rate_limits_available) return { plan: u?.subscription_type ?? null, windows: [] };
      return { plan: u.subscription_type ?? null, windows: windowsFromUsage(u.rate_limits) };
    } catch {
      return null;
    } finally {
      input.end();
      q.close();
    }
  },

  async probe(profile) {
    const input = new InputQueue();
    let q: Query;
    try {
      q = query({ prompt: input, options: { env: profileEnv(profile), pathToClaudeCodeExecutable: claudeExecutable(profile) } });
    } catch (e: any) {
      return { ok: false, error: e?.message ?? String(e) };
    }
    try {
      const info = await Promise.race([
        q.accountInfo(),
        new Promise<never>((_, rej) => setTimeout(() => rej(new Error('timed out')), 20000)),
      ]);
      const account = [info.email, info.organization, info.subscriptionType].filter(Boolean).join(' · ');
      if (account) return { ok: true, account };
      if (info.apiKeySource && info.apiKeySource !== 'none') {
        // Show which endpoint, never the key itself.
        let host = '';
        try { const base = profileEnv(profile).ANTHROPIC_BASE_URL; if (base) host = ` · ${new URL(base).host}`; } catch {}
        return { ok: true, account: `API key${host}` };
      }
      if (info.apiProvider && info.apiProvider !== 'firstParty') return { ok: true, account: info.apiProvider };
      return { ok: false, error: 'Not logged in. Run: CLAUDE_CONFIG_DIR=<dir> claude  then /login' };
    } catch (e: any) {
      return { ok: false, error: e?.message ?? String(e) };
    } finally {
      input.end();
      q.close();
    }
  },
};
