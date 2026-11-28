import { describe, expect, test } from 'bun:test';
import { openDb } from '../src/db';
import { Hub } from '../src/hub';
import { claudeToolDiff, codexChangesDiff, acpContentDiff } from '../src/providers/diff';
import { codexWindows } from '../src/providers/codex';
import { attachmentNote } from '../src/providers/types';

function seed() {
  const store = openDb(':memory:');
  const p = store.upsertProfile({ name: 'W', provider: 'claude', env: {}, command: null, color: '' });
  const w = store.upsertWorkspace({ name: 'P', cwd: '/tmp', defaultProfileId: p.id });
  const mk = (title: string) => store.insertThread({ workspaceId: w.id, profileId: p.id, title, providerSessionId: null, parentThreadId: null, forkPointSeq: null, permissionMode: 'supervised' });
  return { store, p, w, mk };
}

describe('diffs', () => {
  test('Claude Edit becomes a unified diff', () => {
    const d = claudeToolDiff('Edit', { file_path: 'a.ts', old_string: 'const x = 1;\n', new_string: 'const x = 2;\n' })!;
    expect(d).toContain('--- a.ts');
    expect(d).toContain('-const x = 1;');
    expect(d).toContain('+const x = 2;');
  });
  test('Claude Write is an all-add diff', () => {
    expect(claudeToolDiff('Write', { file_path: 'n.md', content: 'hi\n' })).toContain('+hi');
  });
  test('non-edit tools have no diff', () => {
    expect(claudeToolDiff('Bash', { command: 'ls' })).toBeUndefined();
  });
  test('Codex hunks get file headers', () => {
    const d = codexChangesDiff([{ path: 'x.py', kind: { type: 'update' }, diff: '@@ -1 +1 @@\n-a\n+b' }]);
    expect(d.startsWith('--- a/x.py\n+++ b/x.py')).toBe(true);
  });
  test('ACP diff content', () => {
    expect(acpContentDiff([{ type: 'diff', path: 'f', oldText: 'a\n', newText: 'b\n' }])).toContain('+b');
    expect(acpContentDiff([{ type: 'content' }])).toBeUndefined();
  });
});

describe('search', () => {
  test('matches titles and message text, not JSON keys', () => {
    const { store, mk } = seed();
    const a = mk('Fix login bug');
    const b = mk('Other');
    store.appendEvent(b.id, { type: 'user', text: 'The webhook retries are broken' });
    store.appendEvent(b.id, { type: 'tool_call', id: 't', name: 'Bash', input: 'webhook' });
    expect(store.search('login').map((h) => h.threadId)).toEqual([a.id]);
    const hits = store.search('WEBHOOK');
    expect(hits).toHaveLength(1);
    expect(hits[0].seq).not.toBeNull();
    expect(hits[0].snippet).toContain('webhook retries');
    expect(store.search('type')).toHaveLength(0); // JSON key, not content
  });
  test('LIKE wildcards are escaped', () => {
    const { store, mk } = seed();
    mk('100% done');
    mk('plain');
    expect(store.search('%')).toHaveLength(1);
  });
});

describe('usage', () => {
  test('thread usage persists without bumping updatedAt', () => {
    const { store, mk } = seed();
    const t = mk('t');
    const before = store.getThread(t.id)!.updatedAt;
    store.setThreadUsage(t.id, { used: 1000, max: 200000, updatedAt: 1 });
    const after = store.getThread(t.id)!;
    expect(after.usage?.used).toBe(1000);
    expect(after.updatedAt).toBe(before);
  });
  test('live limit events merge by window label', () => {
    const { store, p } = seed();
    const hub = new Hub(store);
    hub.recordLimits(p.id, { windows: [{ label: '5-hour', usedPercent: 10, resetsAt: null }, { label: 'Weekly', usedPercent: 40, resetsAt: null }], plan: 'max' });
    hub.recordLimits(p.id, { windows: [{ label: '5-hour', usedPercent: 25, resetsAt: null }] });
    const u = store.getLimits()[p.id];
    expect(u.plan).toBe('max');
    expect(u.windows.find((w) => w.label === '5-hour')!.usedPercent).toBe(25);
    expect(u.windows.find((w) => w.label === 'Weekly')!.usedPercent).toBe(40);
  });
  test('Codex windows: labels from duration, seconds → ms', () => {
    const w = codexWindows({ primary: { usedPercent: 12.4, windowDurationMins: 300, resetsAt: 100 }, secondary: { usedPercent: 50, windowDurationMins: 10080, resetsAt: null } });
    expect(w).toEqual([{ label: '5-hour', usedPercent: 12, resetsAt: 100000 }, { label: 'Weekly', usedPercent: 50, resetsAt: null }]);
  });
});

describe('attachments', () => {
  test('note lists only non-inlined files', () => {
    const atts = [
      { id: '1', name: 'a.png', mime: 'image/png', size: 1, path: '/u/1/a.png' },
      { id: '2', name: 'log.txt', mime: 'text/plain', size: 2, path: '/u/2/log.txt' },
    ];
    const note = attachmentNote(atts, (a) => a.mime.startsWith('image/'));
    expect(note).toContain('/u/2/log.txt');
    expect(note).not.toContain('a.png');
    expect(attachmentNote(undefined)).toBe('');
  });
});

describe('binary resolution', () => {
  test('finds agents outside the minimal Finder PATH', async () => {
    const { resolveBin, searchPath } = await import('../src/providers/types');
    const saved = process.env.PATH;
    process.env.PATH = '/usr/bin:/bin:/usr/sbin:/sbin';
    try {
      expect(searchPath()).toContain('/.local/bin');
      expect(resolveBin('sh')).toBe('/bin/sh');
      expect(() => resolveBin('definitely-not-a-real-agent-cli')).toThrow(/not found on this Mac/);
      expect(() => resolveBin('claude', '/nope/claude')).toThrow(/not found/);
    } finally {
      process.env.PATH = saved;
    }
  });
});

describe('env files', () => {
  test('parses shell-style env files without running them', async () => {
    const { parseEnvFile } = await import('../src/providers/types');
    expect(parseEnvFile(`# comment\nexport A='x y'\nB="q"\nC=plain # trailing\n\nnot a line\n$(rm -rf /)=1`)).toEqual({ A: 'x y', B: 'q', C: 'plain' });
  });
  test('ENV_FILE values apply; profile values win; account vars from the server never leak', async () => {
    const { profileEnv } = await import('../src/providers/types');
    const f = `/tmp/ap-envfile-${process.pid}`;
    await Bun.write(f, "export ANTHROPIC_API_KEY='from-file'\nexport ANTHROPIC_BASE_URL='https://a.example'\n");
    process.env.ANTHROPIC_API_KEY = 'server-shell';
    try {
      const env = profileEnv({ id: 'p', name: 'x', provider: 'claude', env: { ENV_FILE: f, ANTHROPIC_BASE_URL: 'https://override.example' }, command: null, color: '' });
      expect(env.ANTHROPIC_API_KEY).toBe('from-file');
      expect(env.ANTHROPIC_BASE_URL).toBe('https://override.example');
      expect(env.ENV_FILE).toBeUndefined();
      const plain = profileEnv({ id: 'p', name: 'x', provider: 'claude', env: {}, command: null, color: '' });
      expect(plain.ANTHROPIC_API_KEY).toBeUndefined();
    } finally {
      delete process.env.ANTHROPIC_API_KEY;
      await Bun.file(f).delete();
    }
  });
  test('placeholder env files are refused', async () => {
    const { profileEnv } = await import('../src/providers/types');
    const f = `/tmp/ap-envfile-ph-${process.pid}`;
    await Bun.write(f, "ANTHROPIC_API_KEY='PASTE_KEY_HERE'\n");
    try {
      expect(() => profileEnv({ id: 'p', name: 'x', provider: 'claude', env: { ENV_FILE: f }, command: null, color: '' })).toThrow(/placeholder/);
    } finally { await Bun.file(f).delete(); }
  });
});

describe('projects', () => {
  test('repo names from git URLs', async () => {
    const { repoNameFromUrl } = await import('../src/projects');
    expect(repoNameFromUrl('https://github.com/vercel/next.js.git')).toBe('next.js');
    expect(repoNameFromUrl('git@github.com:owner/my-repo.git')).toBe('my-repo');
    expect(repoNameFromUrl('https://gitlab.com/a/b/c/')).toBe('c');
  });
  test('new project runs git init in a fresh folder and refuses to reuse one', async () => {
    const { createProject } = await import('../src/projects');
    const parent = `/tmp/ap-proj-${process.pid}`;
    try {
      const r = await createProject('new', { name: 'demo app', parent });
      expect(r.dir).toBe(`${parent}/demo app`);
      expect(await Bun.file(`${r.dir}/.git/HEAD`).exists()).toBe(true);
      await Bun.write(`${r.dir}/x`, '1');
      await expect(createProject('new', { name: 'demo app', parent })).rejects.toThrow(/already exists/);
      await expect(createProject('github', { repo: 'not a repo', parent })).rejects.toThrow(/owner\/repo/);
      await expect(createProject('git', { url: 'file:///etc', parent })).rejects.toThrow(/https/);
    } finally {
      await Bun.$`rm -rf ${parent}`.quiet();
    }
  });
});

describe('no project', () => {
  test('a built-in scratch workspace exists and cannot be deleted', async () => {
    const { SCRATCH_WORKSPACE_ID } = await import('@agent-plane/shared');
    const store = openDb(':memory:');
    const w = store.getWorkspace(SCRATCH_WORKSPACE_ID);
    expect(w?.name).toBe('No project');
    expect(() => store.deleteWorkspace(SCRATCH_WORKSPACE_ID)).toThrow(/cannot be deleted/);
    store.ensureScratch('/tmp/agent-plane-scratch');
    expect(store.listWorkspaces().filter((x) => x.id === SCRATCH_WORKSPACE_ID)).toHaveLength(1);
  });
});

describe('projects folder', () => {
  test('defaults to ~/.agent-plane/projects and honours a saved setting', async () => {
    const { projectsDir } = await import('../src/projects');
    const { DATA_DIR } = await import('../src/db');
    expect(projectsDir(null)).toBe(`${DATA_DIR}/projects`);
    expect(projectsDir('/tmp/ap-custom-projects')).toBe('/tmp/ap-custom-projects');
  });
});

describe('cursor models', () => {
  test('maps the Cursor API model list (effort is not passed to the CLI)', async () => {
    const { cursorModelsFromApi } = await import('../src/providers/cursor');
    const list = cursorModelsFromApi({ items: [
      { id: 'gpt-5.5', displayName: 'GPT-5.5', parameters: [{ id: 'reasoning', values: [{ value: 'low' }, { value: 'high' }] }], variants: [{ params: [{ id: 'reasoning', value: 'high' }], displayName: 'High', isDefault: true }] },
      { id: 'claude-4.6-sonnet', displayName: 'Sonnet 4.6' },
      { bogus: true },
    ] });
    expect(list).toEqual([
      { id: 'gpt-5.5', name: 'GPT-5.5', description: undefined, efforts: [] },
      { id: 'claude-4.6-sonnet', name: 'Sonnet 4.6', description: undefined, efforts: [] },
    ]);
  });
  test('falls back to documented names without an API key', async () => {
    const { cursorAdapter } = await import('../src/providers/cursor');
    const list = await cursorAdapter.models!({ id: 'c', name: 'Cursor', provider: 'cursor', env: {}, command: null, color: '' });
    expect(list[0].id).toBe('auto');
    expect(list[0].description).toContain('CURSOR_API_KEY');
  });
});

describe('search in tool activity', () => {
  test('finds commands, output and diffs, including quoted text', () => {
    const store = openDb(':memory:');
    const p = store.upsertProfile({ name: 'W', provider: 'claude', env: {}, command: null, color: '' });
    const w = store.upsertWorkspace({ name: 'P', cwd: '/tmp', defaultProfileId: p.id });
    const t = store.insertThread({ workspaceId: w.id, profileId: p.id, title: 'Importer', providerSessionId: null, parentThreadId: null, forkPointSeq: null, permissionMode: 'supervised' });
    store.appendEvent(t.id, { type: 'user', text: 'fix it' });
    store.appendEvent(t.id, { type: 'tool_call', id: 'a', name: 'Bash', input: 'rg "parseInvoice" src' });
    store.appendEvent(t.id, { type: 'tool_result', id: 'a', output: 'src/importer.ts:3: line.split(",")' });
    const byCmd = store.search('"parseInvoice"');
    expect(byCmd[0]?.kind).toBe('tool');
    expect(byCmd[0]?.snippet).toContain('Bash:');
    expect(store.search('split(",")')[0]?.snippet).toContain('output:');
  });
});
