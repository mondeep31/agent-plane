import { create } from 'zustand';
import type { Profile, ProviderCaps, ProviderKind, StoredEvent, Thread, Workspace } from '@agent-plane/shared';
import { client, rpc, type ConnState } from './ws';

export type Route =
  | { name: 'home' }
  | { name: 'workspace'; id: string }
  | { name: 'thread'; id: string }
  | { name: 'profiles' };

interface State {
  conn: ConnState;
  loaded: boolean;
  profiles: Profile[];
  workspaces: Workspace[];
  threads: Record<string, Thread>;
  caps: Partial<Record<ProviderKind, ProviderCaps>>;
  events: Record<string, StoredEvent[]>; // per subscribed thread
  route: Route;
  toast: string | null;
  go(r: Route): void;
  notify(msg: string): void;
}

export const useStore = create<State>((set) => ({
  conn: 'connecting',
  loaded: false,
  profiles: [],
  workspaces: [],
  threads: {},
  caps: {},
  events: {},
  route: parseHash(),
  toast: null,
  go(r) {
    const h = routeToHash(r);
    if (location.hash !== h) history.pushState(null, '', h || location.pathname);
    set({ route: r });
  },
  notify(msg) {
    set({ toast: msg });
    setTimeout(() => set((s) => (s.toast === msg ? { toast: null } : s)), 3500);
  },
}));

function routeToHash(r: Route) {
  if (r.name === 'home') return '';
  if (r.name === 'profiles') return '#profiles';
  return `#${r.name}/${r.id}`;
}
function parseHash(): Route {
  const [name, id] = location.hash.slice(1).split('/');
  if (name === 'profiles') return { name: 'profiles' };
  if ((name === 'workspace' || name === 'thread') && id) return { name, id };
  return { name: 'home' };
}
addEventListener('popstate', () => useStore.setState({ route: parseHash() }));

// ---- live sync ----
const subscribed = new Set<string>();

function lastSeq(threadId: string) {
  const evs = useStore.getState().events[threadId];
  return evs?.length ? evs[evs.length - 1].seq : 0;
}

function appendEvents(threadId: string, incoming: StoredEvent[]) {
  if (!incoming.length) return;
  useStore.setState((s) => {
    const cur = s.events[threadId] ?? [];
    const last = cur.length ? cur[cur.length - 1].seq : 0;
    const fresh = incoming.filter((e) => e.seq > last);
    return fresh.length ? { events: { ...s.events, [threadId]: [...cur, ...fresh] } } : s;
  });
}

export async function subscribe(threadId: string) {
  subscribed.add(threadId);
  const { events } = await rpc('thread.subscribe', { threadId, afterSeq: lastSeq(threadId) });
  appendEvents(threadId, events);
}
export function unsubscribe(threadId: string) {
  subscribed.delete(threadId);
  rpc('thread.unsubscribe', { threadId }).catch(() => {});
}

async function loadState() {
  const s = await rpc('state.get', {});
  useStore.setState({
    loaded: true, profiles: s.profiles, workspaces: s.workspaces, caps: s.caps,
    threads: Object.fromEntries(s.threads.map((t) => [t.id, t])),
  });
  // Resume subscriptions from where we left off; the server replays anything missed.
  for (const id of subscribed) subscribe(id).catch(() => {});
}

client.onState = (conn) => useStore.setState({ conn });
client.onOpen = () => { loadState().catch((e) => useStore.getState().notify(e.message)); };
client.onPush = (m) => {
  switch (m.push) {
    case 'event': appendEvents(m.data.threadId, [m.data]); break;
    case 'thread': useStore.setState((s) => ({ threads: { ...s.threads, [m.data.id]: m.data } })); break;
    case 'thread_deleted': useStore.setState((s) => { const t = { ...s.threads }; delete t[m.data.id]; return { threads: t }; }); break;
    case 'state': useStore.setState({ profiles: m.data.profiles, workspaces: m.data.workspaces }); break;
  }
};
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') client.poke(); });
addEventListener('online', () => client.poke());
client.connect();

export async function act<T>(p: Promise<T>): Promise<T | undefined> {
  try { return await p; } catch (e: any) { useStore.getState().notify(e?.message ?? String(e)); }
}
