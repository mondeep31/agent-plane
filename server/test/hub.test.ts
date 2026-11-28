import { describe, expect, test } from 'bun:test';
import type { ApprovalDecision, ProviderKind } from '@agent-plane/shared';
import { openDb } from '../src/db';
import { Hub } from '../src/hub';
import { buildHandoff } from '../src/providers/handoff';
import type { ProviderAdapter, StartOpts } from '../src/providers/types';
import { profileEnv } from '../src/providers/types';

/** Scripted fake provider: echoes text, asks approval when the message contains "rm". */
function fakeAdapter(kind: ProviderKind, fork: 'native' | 'handoff', log: StartOpts[], sent: string[]): ProviderAdapter {
  return {
    kind,
    caps: { fork, modes: ['supervised', 'full_access'] },
    async probe() { return { ok: true, account: 'fake' }; },
    async start(o) {
      log.push(o);
      const sid = o.resumeId ?? `sess-${log.length}`;
      o.cb.setSessionId(sid);
      let turn = 0;
      return {
        async send(text) {
          sent.push(text);
          o.cb.emit({ type: 'turn_start' });
          (async () => {
            let d: ApprovalDecision = 'allow';
            if (text.includes('rm')) d = await o.cb.requestApproval({ id: 'a1', kind: 'command', title: 'Run rm', detail: 'rm -rf x' });
            o.cb.emit({ type: 'text_delta', id: `m${turn}`, text: 'echo: ' });
            o.cb.emit({ type: 'text', id: `m${turn}`, text: `echo: ${text.split('\n').pop()} (${d})` });
            o.cb.emit({ type: 'turn_end', reason: 'completed', ref: `turn-${++turn}` });
          })();
        },
        async interrupt() {},
        async close() {},
      };
    },
  };
}

const tick = () => new Promise((r) => setTimeout(r, 5));

function setup() {
  const store = openDb(':memory:');
  const starts: StartOpts[] = [];
  const sent: string[] = [];
  const adapters = {
    claude: fakeAdapter('claude', 'native', starts, sent),
    codex: fakeAdapter('codex', 'native', starts, sent),
    cursor: fakeAdapter('cursor', 'handoff', starts, sent),
    acp: fakeAdapter('acp', 'handoff', starts, sent),
  };
  const hub = new Hub(store, adapters);
  const work = store.upsertProfile({ name: 'Work', provider: 'claude', env: { CLAUDE_CONFIG_DIR: '~/.claude-second' }, command: null, color: '#f00' });
  const cursor = store.upsertProfile({ name: 'Cursor', provider: 'cursor', env: {}, command: null, color: '#0f0' });
  const ws = store.upsertWorkspace({ name: 'Proj', cwd: '/tmp', defaultProfileId: work.id });
  return { store, hub, starts, sent, work, cursor, ws };
}

describe('store', () => {
  test('events replay after a cursor', () => {
    const { store, ws, work } = setup();
    const t = store.insertThread({ workspaceId: ws.id, profileId: work.id, title: 't', providerSessionId: null, parentThreadId: null, forkPointSeq: null, permissionMode: 'supervised' });
    const a = store.appendEvent(t.id, { type: 'user', text: 'one' });
    const b = store.appendEvent(t.id, { type: 'user', text: 'two' });
    expect(store.eventsAfter(t.id, 0).map((e) => e.seq)).toEqual([a.seq, b.seq]);
    expect(store.eventsAfter(t.id, a.seq).map((e) => (e.event as any).text)).toEqual(['two']);
  });
});

describe('hub', () => {
  test('create → turn completes → idle with last line', async () => {
    const { hub, store, ws, work, starts } = setup();
    const t = await hub.create(ws.id, work.id, 'hello');
    await tick();
    const after = store.getThread(t.id)!;
    expect(after.status).toBe('idle');
    expect(after.providerSessionId).toBe('sess-1');
    expect(after.lastLine).toContain('echo: hello');
    expect(starts[0].profile.env.CLAUDE_CONFIG_DIR).toBe('~/.claude-second');
    expect(store.eventsAfter(t.id, 0).map((e) => e.event.type)).toEqual(['user', 'turn_start', 'text_delta', 'text', 'turn_end']);
  });

  test('approval round-trip', async () => {
    const { hub, store, ws, work } = setup();
    const t = await hub.create(ws.id, work.id, 'please rm it');
    await tick();
    expect(store.getThread(t.id)!.status).toBe('awaiting_approval');
    hub.respond(t.id, 'a1', 'deny');
    await tick();
    expect(store.getThread(t.id)!.status).toBe('idle');
    expect(store.getThread(t.id)!.lastLine).toContain('(deny)');
  });

  test('settle hides; sending unsettles', async () => {
    const { hub, store, ws, work } = setup();
    const t = await hub.create(ws.id, work.id, 'x');
    await tick();
    hub.settle(t.id, true);
    expect(store.getThread(t.id)!.settledAt).not.toBeNull();
    await hub.send(t.id, 'again');
    await tick();
    expect(store.getThread(t.id)!.settledAt).toBeNull();
  });

  test('native fork resumes from the anchor of the last completed turn', async () => {
    const { hub, store, ws, work, starts } = setup();
    const t = await hub.create(ws.id, work.id, 'first');
    await tick();
    await hub.send(t.id, 'second');
    await tick();
    const firstEnd = store.eventsAfter(t.id, 0).find((e) => e.event.type === 'turn_end')!;
    const f = await hub.fork(t.id, firstEnd.seq);
    expect(f.parentThreadId).toBe(t.id);
    expect(starts.at(-1)!.fork).toEqual({ fromSessionId: 'sess-1', at: 'turn-1' });
    const copied = store.eventsAfter(f.id, 0).filter((e) => e.event.type === 'user').map((e) => (e.event as any).text);
    expect(copied).toEqual(['first']);
  });

  test('cross-provider fork primes with a transcript handoff', async () => {
    const { hub, store, ws, work, cursor, sent } = setup();
    const t = await hub.create(ws.id, work.id, 'design the api');
    await tick();
    const last = store.eventsAfter(t.id, 0).at(-1)!;
    const f = await hub.fork(t.id, last.seq, cursor.id);
    await hub.send(f.id, 'now implement it');
    await tick();
    const prompt = sent.at(-1)!;
    expect(prompt).toContain('<transcript>');
    expect(prompt).toContain('User: design the api');
    expect(prompt.endsWith('now implement it')).toBe(true);
  });
});

describe('handoff', () => {
  test('uses final text over deltas', () => {
    const out = buildHandoff([
      { seq: 1, threadId: 't', ts: 0, event: { type: 'user', text: 'hi' } },
      { seq: 2, threadId: 't', ts: 0, event: { type: 'text_delta', id: 'a', text: 'hel' } },
      { seq: 3, threadId: 't', ts: 0, event: { type: 'text', id: 'a', text: 'hello' } },
    ], 'next');
    expect(out).toContain('Assistant: hello');
    expect(out).not.toContain('Assistant: hel\n');
  });
});

describe('profileEnv', () => {
  test('isolates account vars and never overrides HOME', () => {
    process.env.CLAUDE_CONFIG_DIR = '/leak';
    process.env.ANTHROPIC_API_KEY = 'leak';
    const env = profileEnv({ id: 'p', name: 'x', provider: 'claude', env: { CLAUDE_CONFIG_DIR: '~/.claude-third', HOME: '/nope' }, command: null, color: '' });
    expect(env.CLAUDE_CONFIG_DIR).toEndWith('/.claude-third');
    expect(env.ANTHROPIC_API_KEY).toBeUndefined();
    expect(env.HOME).toBe(process.env.HOME);
    delete process.env.CLAUDE_CONFIG_DIR;
    delete process.env.ANTHROPIC_API_KEY;
  });
});

describe('restart recovery', () => {
  test('closes approvals left pending by a previous process', () => {
    const store = openDb(':memory:');
    const p = store.upsertProfile({ name: 'W', provider: 'claude', env: {}, command: null, color: '' });
    const w = store.upsertWorkspace({ name: 'P', cwd: '/tmp', defaultProfileId: p.id });
    const t = store.insertThread({ workspaceId: w.id, profileId: p.id, title: 't', providerSessionId: null, parentThreadId: null, forkPointSeq: null, permissionMode: 'supervised' });
    store.appendEvent(t.id, { type: 'approval_request', id: 'a1', kind: 'Bash', title: 'Run x', detail: '' });
    store.updateThread(t.id, { status: 'awaiting_approval' });
    new Hub(store);
    const types = store.eventsAfter(t.id, 0).map((e) => e.event.type);
    expect(types).toEqual(['approval_request', 'approval_resolved', 'info', 'turn_end']);
    expect(store.getThread(t.id)!.status).toBe('idle');
  });
});
