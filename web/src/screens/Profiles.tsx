import { useState } from 'react';
import type { Profile, ProviderKind } from '@agent-plane/shared';
import { act, useStore } from '../store';
import { Button, Field, inputCls, PROVIDER_LABEL, ProfileChip, TopBar } from '../ui';
import { rpc } from '../ws';

const ENV_HINT: Record<ProviderKind, string> = {
  claude: 'CLAUDE_CONFIG_DIR=~/.claude-work  (leave empty for your default login)',
  codex: 'CODEX_HOME=~/.codex-work  (leave empty for ~/.codex)',
  cursor: 'CURSOR_API_KEY=… (optional; otherwise uses `cursor-agent login`)',
  acp: 'Any env vars the agent needs, one per line',
};

type Draft = Omit<Profile, 'id'> & { id?: string };

export function Profiles() {
  const { profiles, go } = useStore();
  const [editing, setEditing] = useState<Draft | null>(null);
  const [suggested, setSuggested] = useState<Omit<Profile, 'id'>[] | null>(null);
  const [probes, setProbes] = useState<Record<string, { ok: boolean; account?: string; error?: string } | 'loading'>>({});

  const probe = async (id: string) => {
    setProbes((p) => ({ ...p, [id]: 'loading' }));
    const r = await act(rpc('profile.probe', { id }));
    setProbes((p) => ({ ...p, [id]: r ?? { ok: false, error: 'failed' } }));
  };

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <TopBar title="Profiles" back={() => go({ name: 'home' })} />
      <div className="gutter mx-auto flex w-full max-w-2xl flex-1 flex-col gap-3 overflow-y-auto py-4">
        <p className="text-sm text-muted">
          A profile is one logged-in agent account on this Mac. Each runs with its own config folder, so work and personal accounts never mix.
        </p>
        {profiles.map((p) => {
          const pr = probes[p.id];
          return (
            <div key={p.id} className="flex flex-col gap-2 rounded-xl border border-line bg-panel p-3">
              <div className="flex items-center gap-2">
                <ProfileChip profile={p} />
                <span className="text-xs text-muted">{PROVIDER_LABEL[p.provider]}</span>
                <div className="ml-auto flex gap-1">
                  <Button kind="ghost" onClick={() => probe(p.id)}>Check login</Button>
                  <Button kind="ghost" onClick={() => setEditing(p)}>Edit</Button>
                </div>
              </div>
              {(Object.keys(p.env).length > 0 || p.command) && (
                <div className="font-mono text-xs break-all text-muted">
                  {Object.entries(p.env).map(([k, v]) => `${k}=${v}`).join(' ')} {p.command}
                </div>
              )}
              {pr && (
                <div className={`text-xs ${pr === 'loading' ? 'text-muted' : pr.ok ? 'text-ok' : 'text-danger'}`}>
                  {pr === 'loading' ? 'Checking…' : pr.ok ? `✓ ${pr.account ?? 'ready'}` : `✗ ${pr.error}`}
                </div>
              )}
            </div>
          );
        })}

        {editing ? (
          <ProfileForm initial={editing} onDone={() => setEditing(null)} />
        ) : (
          <div className="flex flex-wrap gap-2">
            <Button onClick={() => setEditing({ name: '', provider: 'claude', env: {}, command: null, color: '#d97757' })}>+ Add profile</Button>
            <Button kind="ghost" onClick={async () => setSuggested((await act(rpc('profile.detect', {}))) ?? [])}>Detect on this Mac</Button>
          </div>
        )}

        {suggested && (
          <div className="flex flex-col gap-2 rounded-xl border border-dashed border-line p-3">
            <div className="text-sm font-medium">{suggested.length ? 'Found on this Mac' : 'Nothing new found'}</div>
            {suggested.map((s, i) => (
              <div key={i} className="flex items-center gap-2 text-sm">
                <span className="h-2 w-2 rounded-full" style={{ background: s.color }} />
                <span className="font-medium">{s.name}</span>
                <span className="min-w-0 flex-1 truncate font-mono text-xs text-muted">{Object.entries(s.env).map(([k, v]) => `${k}=${v}`).join(' ') || s.command || 'default login'}</span>
                <Button onClick={async () => { await act(rpc('profile.upsert', s)); setSuggested((l) => l!.filter((x) => x !== s)); }}>Add</Button>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

function ProfileForm({ initial, onDone }: { initial: Draft; onDone: () => void }) {
  const [d, setD] = useState<Draft>(initial);
  const [envText, setEnvText] = useState(Object.entries(initial.env).map(([k, v]) => `${k}=${v}`).join('\n'));
  const [confirmDelete, setConfirmDelete] = useState(false);

  const save = async () => {
    const env: Record<string, string> = {};
    for (const line of envText.split('\n')) {
      const m = line.trim().match(/^([A-Za-z_][A-Za-z0-9_]*)=(.*)$/);
      if (m) env[m[1]] = m[2];
    }
    const r = await act(rpc('profile.upsert', { ...d, env, name: d.name.trim() || PROVIDER_LABEL[d.provider], command: d.command?.trim() || null }));
    if (r) onDone();
  };

  return (
    <div className="flex flex-col gap-3 rounded-xl border border-line bg-panel p-4">
      <div className="grid grid-cols-[1fr_auto] gap-3">
        <Field label="Name"><input id="pf-name" className={inputCls} value={d.name} onChange={(e) => setD({ ...d, name: e.target.value })} placeholder="Claude · Work" /></Field>
        <Field label="Color"><input id="pf-color" type="color" className="h-10 w-12 rounded-lg border border-line bg-panel" value={d.color} onChange={(e) => setD({ ...d, color: e.target.value })} /></Field>
      </div>
      <Field label="Agent">
        <select id="pf-provider" className={inputCls} value={d.provider} onChange={(e) => setD({ ...d, provider: e.target.value as ProviderKind })}>
          {Object.entries(PROVIDER_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
        </select>
      </Field>
      <Field label="Environment" hint={ENV_HINT[d.provider]}>
        <textarea id="pf-env" rows={2} className={`${inputCls} font-mono text-sm`} value={envText} onChange={(e) => setEnvText(e.target.value)} />
      </Field>
      <Field label={d.provider === 'acp' ? 'Command' : 'Binary path (optional)'}
        hint={d.provider === 'acp' ? 'e.g. gemini --experimental-acp' : 'Leave empty to use the one on PATH'}>
        <input id="pf-command" className={`${inputCls} font-mono text-sm`} value={d.command ?? ''} onChange={(e) => setD({ ...d, command: e.target.value })} />
      </Field>
      <div className="flex flex-wrap gap-2">
        <Button kind="primary" onClick={save} disabled={d.provider === 'acp' && !d.command?.trim()}>Save</Button>
        <Button kind="ghost" onClick={onDone}>Cancel</Button>
        {d.id && (confirmDelete
          ? <Button kind="danger" className="ml-auto" onClick={async () => { await act(rpc('profile.delete', { id: d.id! })); onDone(); }}>Confirm delete</Button>
          : <Button kind="ghost" className="ml-auto text-danger" onClick={() => setConfirmDelete(true)}>Delete</Button>)}
      </div>
    </div>
  );
}
