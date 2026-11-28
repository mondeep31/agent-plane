import { useStore } from './store';
import { Dashboard } from './screens/Dashboard';
import { Profiles } from './screens/Profiles';
import { ThreadView } from './screens/Thread';
import { Sidebar, Workspaces } from './screens/Workspaces';

export default function App() {
  const { conn, loaded, route, toast } = useStore();

  if (conn === 'unauthorized') {
    return (
      <div className="gutter mx-auto flex h-full max-w-md flex-col justify-center gap-3">
        <h1 className="text-xl font-semibold">Pair this device</h1>
        <p className="text-muted">
          Open the pairing link from the agent-plane menu-bar app on your Mac (scan its QR code), or the link the server printed when it started.
          This device will stay signed in after that.
        </p>
      </div>
    );
  }

  let main;
  if (!loaded) main = <div className="p-6 text-muted">Connecting to your Mac…</div>;
  else if (route.name === 'workspace') main = <Dashboard id={route.id} />;
  else if (route.name === 'thread') main = <ThreadView key={route.id} id={route.id} />;
  else if (route.name === 'profiles') main = <Profiles />;
  else main = <Workspaces />;

  return (
    <div className="flex h-full">
      <aside className="hidden w-64 shrink-0 border-r border-line bg-panel md:block">
        <Sidebar />
      </aside>
      <main className="relative flex min-w-0 flex-1 flex-col">
        {conn !== 'open' && loaded && (
          <div className="safe-top bg-warn-bg text-center text-xs text-warn">
            <div className="py-1">Reconnecting to your Mac… agents keep running.</div>
          </div>
        )}
        {main}
      </main>
      {toast && (
        <div className="fixed inset-x-0 bottom-0 z-50 flex justify-center px-4" style={{ paddingBottom: 'calc(env(safe-area-inset-bottom, 0px) + 84px)' }}>
          <div role="status" className="max-w-md rounded-lg border border-line bg-panel px-4 py-2 text-sm shadow-lg">{toast}</div>
        </div>
      )}
    </div>
  );
}
