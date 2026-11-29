# agent-plane

## Running locally

Always run the server on the existing data folder, `~/.agent-plane` (the default). It holds the real profiles, workspaces and threads.

- Never set `AGENT_PLANE_HOME` to a new or empty folder (e.g. `~/.agent-plane-dev`). A fresh folder makes the app look reset: no profiles, no workspaces, no threads.
- Leave `AGENT_PLANE_PORT` at the default 4477. `web/vite.config.ts` proxies to 4477, so `bun run dev` only works against that port.
- The installed Mac app (`/Applications/agent-plane.app`) uses the same folder and port, and runs `cloudflared` from `~/.agent-plane/cloudflared/`. Don't run both on `~/.agent-plane` at once. Before starting from this checkout, check `lsof -iTCP:4477 -sTCP:LISTEN`. If the installed app is running, ask the user to quit it from the menu bar first.

Start:

```sh
bun install
bun run build    # builds web/dist
bun run start    # http://127.0.0.1:4477, uses ~/.agent-plane
# or: bun run dev  (hot reload UI on :5177, proxies to :4477)
```

The server prints a one-time pairing link on startup. Open it to authorize the browser.
