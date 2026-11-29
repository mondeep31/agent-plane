import { describe, expect, test } from 'bun:test';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { composerFiles, fuzzyScore, rankPaths } from '../src/filesearch';
import { splitClaudeCommands } from '../src/providers/claude';
import { codexSkillItems, skillInputs } from '../src/providers/codex';
import { acpCommands } from '../src/providers/acp';
import { filterItems, tokenAt } from '../../web/src/mentions';

describe('composer @ files', () => {
  const paths = ['README.md', 'server/src/hub.ts', 'server/src/providers/claude.ts', 'web/src/composer.tsx', 'web/src/screens/Thread.tsx', 'docs/deep/nested/hub-notes.md'];

  test('file-name matches beat folder matches, shorter paths win ties', () => {
    expect(rankPaths(paths, 'hub')[0]).toBe('server/src/hub.ts');
    expect(rankPaths(paths, 'comp')[0]).toBe('web/src/composer.tsx');
  });
  test('fuzzy subsequence matches and misses', () => {
    expect(rankPaths(paths, 'wsthr')).toEqual(['web/src/screens/Thread.tsx']);
    expect(fuzzyScore('server/src/hub.ts', 'zzz')).toBeNull();
  });
  test('empty query lists the shallowest files first', () => {
    expect(rankPaths(paths, '')[0]).toBe('README.md');
  });
  test('lists real files in a workspace and quotes paths with spaces', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'ap-files-'));
    mkdirSync(join(dir, 'src'));
    writeFileSync(join(dir, 'src', 'main.ts'), '');
    writeFileSync(join(dir, 'my notes.md'), '');
    const items = await composerFiles({ id: 'w', name: 'w', cwd: dir } as any, 'main');
    expect(items[0]).toMatchObject({ kind: 'file', name: 'main.ts', description: 'src', insert: '@src/main.ts ' });
    const spaced = await composerFiles({ id: 'w2', name: 'w2', cwd: dir } as any, 'notes');
    expect(spaced[0].insert).toBe('@"my notes.md" ');
  });
});

describe('composer commands and skills', () => {
  test('Claude: skills split from commands, terminal-only and internal commands hidden', () => {
    const r = splitClaudeCommands([
      { name: 'compact', description: 'Free up context', argumentHint: '<instructions>', builtin: true },
      { name: 'clear', builtin: true },
      { name: '__remote-workflow', builtin: true },
      { name: 'code-review', description: 'Review the diff', builtin: true },
      { name: 'deploy', description: 'Project command' },
      { name: 'deploy', description: 'duplicate row' },
    ], new Set(['code-review']));
    expect(r.skillPrefix).toBe('/');
    expect(r.skills.map((s) => s.name)).toEqual(['code-review']);
    expect(r.commands.map((c) => c.name)).toEqual(['compact', 'deploy']);
    expect(r.commands[0]).toMatchObject({ insert: '/compact ', argumentHint: '<instructions>' });
  });

  test('Codex: enabled skills become $ items; $name in a message becomes a skill input', () => {
    const items = codexSkillItems([{ skills: [
      { name: 'pdf', description: 'long', interface: { shortDescription: 'Read PDFs' }, path: '/s/pdf/SKILL.md' },
      { name: 'off', description: 'x', path: '/s/off/SKILL.md', enabled: false },
    ] }]);
    expect(items).toEqual([{ kind: 'skill', name: 'pdf', insert: '$pdf ', description: 'Read PDFs' }]);
    const known = new Map([['pdf', '/s/pdf/SKILL.md']]);
    expect(skillInputs('use $pdf on this, costs $5, and $unknown', known)).toEqual([{ type: 'skill', name: 'pdf', path: '/s/pdf/SKILL.md' }]);
  });

  test('ACP: available commands map to / items', () => {
    const r = acpCommands([{ name: 'plan', description: 'Make a plan', input: { hint: 'goal' } }]);
    expect(r.commands[0]).toEqual({ kind: 'command', name: 'plan', insert: '/plan ', description: 'Make a plan', argumentHint: 'goal' });
  });
});

describe('composer trigger parsing', () => {
  test('triggers only at the start of a word; / only at the start of the message', () => {
    expect(tokenAt('@ser', 4)).toEqual({ trigger: '@', query: 'ser', start: 0, end: 4 });
    expect(tokenAt('look at @src/hu', 15)).toMatchObject({ trigger: '@', query: 'src/hu', start: 8 });
    expect(tokenAt('/comp', 5)).toMatchObject({ trigger: '/', query: 'comp' });
    expect(tokenAt('fix this /comp', 14)).toBeNull();
    expect(tokenAt('email a@b', 9)).toBeNull();
    expect(tokenAt('run $pd', 7)).toMatchObject({ trigger: '$', query: 'pd' });
    expect(tokenAt('src/app', 7)).toBeNull();
  });
  test('filter ranks prefix over substring over subsequence', () => {
    const items = ['review', 'code-review', 'reload-skills'].map((name) => ({ kind: 'command' as const, name, insert: `/${name} ` }));
    expect(filterItems(items, 'rev').map((i) => i.name)).toEqual(['review', 'code-review']);
    expect(filterItems(items, 'rldsk').map((i) => i.name)).toEqual(['reload-skills']);
  });
});
