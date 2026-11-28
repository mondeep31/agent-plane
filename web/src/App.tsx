import { Launcher } from './launcher';
import { useStore } from './store';
import { Dashboard } from './screens/Dashboard';
import { Profiles } from './screens/Profiles';
import { Search } from './screens/Search';
import { Settings } from './screens/Settings';
import { ThreadView } from './screens/Thread';
import { Start } from './screens/Start';
import { Home, Sidebar } from './screens/Workspaces';

export default function App() {
  const { conn, loaded, route, toast } = useStore();

  if (conn === 'unauthorized') {
    return (
      <div className="gutter mx-auto flex h-full max-w-sm flex-col justify-center gap-2">
        <h1 className="text-base font-medium">Pair this device</h1>
        <p className="text-[13px] leading-relaxed text-muted-foreground">
          On your Mac, click the agent-plane menu-bar icon and choose <span className="text-foreground">Connect phone…</span>, then scan the code.
          This device stays signed in after that.
        </p>
      </div>
    );
  }

  let main;
  if (!loaded) main = <div className="shimmer p-6 text-[13px]">Connecting to your Mac…</div>;
  else if (route.name === 'workspace') main = <Dashboard key={route.id} id={route.id} />;
  else if (route.name === 'workspaces') main = <Home />;
  else if (route.name === 'thread') main = <ThreadView key={route.id} id={route.id} />;
  else if (route.name === 'profiles') main = <Profiles />;
  else if (route.name === 'search') main = <Search />;
  else if (route.name === 'settings') main = <Settings />;
  else main = <Start />;

  return (
    <div className="flex h-full">
      <aside className="hidden w-[272px] shrink-0 border-r border-border bg-background md:block">
        <Sidebar />
      </aside>
      <main className="relative flex min-w-0 flex-1 flex-col">
        {conn !== 'open' && loaded && (
          <div className="safe-top border-b border-border bg-warning-surface">
            <div className="gutter py-1 text-2xs text-warning">Reconnecting to your Mac. Agents keep running.</div>
          </div>
        )}
        {main}
      </main>
      <Launcher />
      {toast && (
        <div className="pointer-events-none fixed inset-x-0 bottom-0 z-50 flex justify-center px-4" style={{ paddingBottom: 'calc(env(safe-area-inset-bottom, 0px) + 96px)' }}>
          <div role="status" className="max-w-md pop-in rounded-lg border border-border bg-popover px-3 py-2 text-[13px] shadow-float">{toast}</div>
        </div>
      )}
    </div>
  );
}
