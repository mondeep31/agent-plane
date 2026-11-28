import { describe, expect, test } from 'bun:test';
import { openDb } from '../src/db';
import { actionToken, checkActionToken, NotificationService, type Sender } from '../src/push';
import { updateSettings } from '../src/settings';

const sub = (n: number) => ({ endpoint: `https://push.example/${n}`, keys: { p256dh: `p${n}`, auth: `a${n}` } });
const flush = () => new Promise((r) => setTimeout(r, 5));

function setup(status = 201) {
  const store = openDb(':memory:');
  const p = store.upsertProfile({ name: 'Claude · Work', provider: 'claude', env: {}, command: null, color: '' });
  const w = store.upsertWorkspace({ name: 'payments', cwd: '/tmp', defaultProfileId: p.id });
  const t = store.insertThread({ workspaceId: w.id, profileId: p.id, title: 'Make webhooks idempotent', providerSessionId: null, parentThreadId: null, forkPointSeq: null, permissionMode: 'supervised' });
  const sent: { endpoint: string; payload: any }[] = [];
  let code = status;
  const sender: Sender = async (s, payload) => { sent.push({ endpoint: s.endpoint, payload: JSON.parse(payload) }); return code; };
  const svc = new NotificationService(store, 'secret-token', sender);
  store.addPushSub(sub(1), 'Phone');
  store.addPushSub(sub(2), 'Laptop');
  const ev = (event: any) => svc.onEvent({ seq: 0, threadId: t.id, ts: Date.now(), event });
  return { store, svc, t, p, sent, ev, setCode: (c: number) => { code = c; } };
}

describe('notifications', () => {
  test('approval sends Allow/Deny with a token that only works for that approval', async () => {
    const { sent, ev, t } = setup();
    ev({ type: 'approval_request', id: 'ap1', kind: 'Bash', title: 'Run: bun run db:migrate', detail: '' });
    await flush();
    expect(sent).toHaveLength(2);
    const p = sent[0].payload;
    expect(p.title).toBe('Claude · Work needs approval');
    expect(p.body).toContain('Run: bun run db:migrate · payments');
    expect(p.actions.map((a: any) => a.action)).toEqual(['allow', 'deny']);
    expect(p.data.approvalId).toBe('ap1');
    expect(checkActionToken('secret-token', t.id, 'ap1', p.data.actionToken)).toBe(true);
    expect(checkActionToken('secret-token', t.id, 'ap2', p.data.actionToken)).toBe(false);
    expect(checkActionToken('other', t.id, 'ap1', p.data.actionToken)).toBe(false);
    expect(actionToken('secret-token', t.id, 'ap1')).toBe(p.data.actionToken);
  });

  test('short turns are quiet, long turns say Finished, errors say Failed', async () => {
    const { sent, ev, store } = setup();
    updateSettings(store, { notifyFinishedAfterSecs: 0 });
    ev({ type: 'turn_start' });
    ev({ type: 'turn_end', reason: 'success' });
    await flush();
    expect(sent.map((s) => s.payload.title)).toEqual(['Finished: Make webhooks idempotent', 'Finished: Make webhooks idempotent']);

    sent.length = 0;
    updateSettings(store, { notifyFinishedAfterSecs: 3600 });
    ev({ type: 'turn_start' });
    ev({ type: 'turn_end', reason: 'success' });
    await flush();
    expect(sent).toHaveLength(0);

    ev({ type: 'turn_start' });
    ev({ type: 'error', message: 'Type errors in charge.ts' });
    ev({ type: 'turn_end', reason: 'error' });
    await flush();
    expect(sent[0].payload.title).toBe('Failed: Make webhooks idempotent');
    expect(sent[0].payload.body).toBe('Type errors in charge.ts');

    sent.length = 0;
    ev({ type: 'turn_start' });
    ev({ type: 'turn_end', reason: 'interrupted' });
    await flush();
    expect(sent).toHaveLength(0);
  });

  test('skips devices that are looking at the app', async () => {
    const { sent, ev, svc } = setup();
    svc.setVisible(sub(2).endpoint, true);
    ev({ type: 'approval_request', id: 'ap1', kind: 'Bash', title: 'Run: ls', detail: '' });
    await flush();
    expect(sent.map((s) => s.endpoint)).toEqual([sub(1).endpoint]);
    svc.setVisible(sub(2).endpoint, false);
    ev({ type: 'approval_request', id: 'ap2', kind: 'Bash', title: 'Run: ls', detail: '' });
    await flush();
    expect(sent).toHaveLength(3);
  });

  test('plan limit notifies once per window period', async () => {
    const { sent, svc, p } = setup();
    const at = Date.now() + 3600e3;
    svc.onLimits(p.id, { windows: [{ label: '5-hour', usedPercent: 92, resetsAt: at }, { label: 'Weekly', usedPercent: 40, resetsAt: null }], updatedAt: 0 });
    svc.onLimits(p.id, { windows: [{ label: '5-hour', usedPercent: 95, resetsAt: at }], updatedAt: 0 });
    await flush();
    expect(sent).toHaveLength(2); // one window, two devices, once
    expect(sent[0].payload.body).toContain('5-hour limit 92% used');
    svc.onLimits(p.id, { windows: [{ label: '5-hour', usedPercent: 91, resetsAt: at + 5 * 3600e3 }], updatedAt: 0 });
    await flush();
    expect(sent).toHaveLength(4);
  });

  test('gone subscriptions are removed; settings switch kinds off', async () => {
    const { sent, ev, store, setCode } = setup();
    setCode(410);
    ev({ type: 'approval_request', id: 'ap1', kind: 'Bash', title: 'Run: ls', detail: '' });
    await flush();
    expect(store.listPushSubs()).toHaveLength(0);

    setCode(201);
    store.addPushSub(sub(3), 'Tablet');
    updateSettings(store, { notify: { approval: false, finished: true, failed: true, limits: true } });
    sent.length = 0;
    ev({ type: 'approval_request', id: 'ap2', kind: 'Bash', title: 'Run: ls', detail: '' });
    await flush();
    expect(sent).toHaveLength(0);
  });
});
