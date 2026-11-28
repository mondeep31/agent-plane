// Claude Code via the official Agent SDK. Each profile = its own CLAUDE_CONFIG_DIR.
import { query, type CanUseTool, type PermissionMode as ClaudeMode, type Query, type SDKMessage, type SDKUserMessage } from '@anthropic-ai/claude-agent-sdk';
import type { PermissionMode } from '@agent-plane/shared';
import { asText, profileEnv, truncate, type ProviderAdapter, type ProviderSession, type StartOpts } from './types';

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

function describeTool(name: string, input: Record<string, unknown>): { title: string; detail: string } {
  if (name === 'Bash') return { title: `Run: ${String(input.command ?? '').slice(0, 120)}`, detail: String(input.command ?? '') };
  if (name === 'Edit' || name === 'Write' || name === 'MultiEdit' || name === 'NotebookEdit')
    return { title: `${name} ${input.file_path ?? input.notebook_path ?? ''}`, detail: truncate(JSON.stringify(input, null, 2)) };
  return { title: name, detail: truncate(JSON.stringify(input, null, 2)) };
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
        ...(o.profile.command ? { pathToClaudeCodeExecutable: o.profile.command } : {}),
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
    let lastUuid: string | undefined;
    function handle(m: SDKMessage) {
      if ('session_id' in m && m.session_id) o.cb.setSessionId(m.session_id);
      switch (m.type) {
        case 'stream_event': {
          const ev: any = m.event;
          if (m.parent_tool_use_id) return; // subagent chatter
          if (ev.type === 'message_start') streamMsgId = ev.message?.id ?? '';
          else if (ev.type === 'content_block_delta' && ev.delta?.type === 'text_delta')
            o.cb.emit({ type: 'text_delta', id: `${streamMsgId}:${ev.index}`, text: ev.delta.text });
          return;
        }
        case 'assistant': {
          if (m.parent_tool_use_id) return;
          lastUuid = m.uuid;
          const blocks = m.message.content as any[];
          for (let i = 0; i < blocks.length; i++) {
            const block = blocks[i];
            if (block.type === 'text') o.cb.emit({ type: 'text', id: `${m.message.id}:${i}`, text: block.text });
            else if (block.type === 'thinking' && block.thinking) o.cb.emit({ type: 'reasoning', id: `${m.message.id}:${i}`, text: block.thinking });
            else if (block.type === 'tool_use')
              o.cb.emit({ type: 'tool_call', id: block.id, name: block.name, input: truncate(JSON.stringify(block.input, null, 2)) });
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
        case 'result': {
          if (m.subtype !== 'success') o.cb.emit({ type: 'error', message: (m as any).errors?.join('\n') || m.subtype });
          o.cb.emit({ type: 'turn_end', reason: m.subtype, ref: lastUuid });
          return;
        }
      }
    }

    return {
      async send(text) {
        o.cb.emit({ type: 'turn_start' });
        input.push({ type: 'user', message: { role: 'user', content: text }, parent_tool_use_id: null } as SDKUserMessage);
      },
      async interrupt() { await q.interrupt(); },
      async setMode(mode) { await q.setPermissionMode(MODE_MAP[mode]); },
      async close() { input.end(); q.close(); },
    };
  },

  async probe(profile) {
    const input = new InputQueue();
    const q = query({ prompt: input, options: { env: profileEnv(profile), ...(profile.command ? { pathToClaudeCodeExecutable: profile.command } : {}) } });
    try {
      const info = await Promise.race([
        q.accountInfo(),
        new Promise<never>((_, rej) => setTimeout(() => rej(new Error('timed out')), 20000)),
      ]);
      const account = [info.email, info.organization, info.subscriptionType].filter(Boolean).join(' · ');
      if (account) return { ok: true, account };
      if (info.apiKeySource && info.apiKeySource !== 'none') return { ok: true, account: `API key (${info.apiKeySource})` };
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
