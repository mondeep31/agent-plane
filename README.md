# agent-plane

Run Claude Code, Codex, Cursor and any ACP agent on your always-on Mac, across **multiple accounts**, and drive them from your phone.

<p align="center">
  <img src="docs/screenshots/desktop-flow.gif" alt="Typing / to pick a slash command and @ to mention a file in the agent-plane composer" width="72%">
  &nbsp;
  <img src="docs/screenshots/phone-flow.gif" alt="The same composer flow on a phone" width="24%">
</p>

[Download the Mac app and Android APK](https://github.com/mondeep31/agent-plane/releases/latest) · [Screenshots](#screenshots) · [Run from source](#run-it)

- **Profiles:** one per logged-in account (e.g. Claude work-1, Claude work-2, Claude personal, Codex, Cursor). Each runs with its own `CLAUDE_CONFIG_DIR` / `CODEX_HOME`, so accounts never mix.
- **Workspaces:** named project folders. Each lists its active threads, with the ones that need you sorted to the top. On desktop the sidebar nests each workspace's threads under it.
- **Branch from here:** fork any thread at any finished turn. Same profile uses the provider's native fork (Claude, Codex). A different profile or provider gets a transcript handoff.
- **Settle:** mark a thread done and it drops off the dashboard. Sending it a new message brings it back.
- **One picker:** a single chip in the composer chooses the account, model, effort and permission mode. Picking another account inside a thread continues the chat as a branch on that account.
- **Launcher (⌘K):** jump to any workspace, or add one by creating a new git project, picking a local folder, or cloning a Git URL or GitHub repo.
- **Switch models mid-chat:** pick the model and effort from the composer, the way T3 Code does. The list comes from each agent itself (Claude, Codex, ACP), and the change applies to your next message in the same conversation.
- **Usage tracking:** each thread shows how full its context window is (Claude also shows the estimated session cost). Plan limits (Claude 5-hour and weekly, Codex windows) appear in the sidebar and on the Profiles screen.
- **@ files, $ skills, / commands:** type `@` to mention a file in the workspace, `/` for the agent's slash commands and skills, `$` for Codex skills. Each list comes from the agent itself, including the project's own `.claude/skills` and `.agents/skills`. A picked Codex skill is sent as a real skill input, not just text.
- **Attachments:** send images and files from your phone. Pick them, paste or drop them. Images go to the model directly where supported; other files are saved on the Mac and the agent reads them by path.
- **Readable output:** agent replies render as markdown (headings, lists, tables, code). File edits show as a diff with line numbers.
- **Search:** find any thread by title or message text, including settled ones.
- **Approvals from your phone:** Allow, Allow for session, or Deny tool calls.
- **Restart-safe:** if the Mac app restarts mid-turn, the thread is marked interrupted and any pending approval is closed, so nothing hangs.
- **Push notifications:** your phone buzzes when an agent needs approval (Allow / Deny right in the notification on Android and desktop), finishes a long task, fails, or an account nears its plan limit. Turn them on per device in Settings. Needs HTTPS (your tunnel hostname); on iPhone, add agent-plane to the Home Screen first.
- **Lossless reconnect:** every event is stored with a sequence number. The phone resumes where it left off, and agents keep running while it's offline.

Each profile is your own logged-in CLI, run locally through the official binary or SDK. agent-plane never reads, pools or proxies credentials.

## Screenshots

| Desktop | Phone |
|---|---|
| <img src="docs/screenshots/desktop-commands.png" alt="Slash commands and skills menu"> | <img src="docs/screenshots/phone-commands.png" alt="Slash commands menu on a phone" width="260"> |
| <img src="docs/screenshots/desktop-thread.png" alt="A thread with a markdown reply"> | <img src="docs/screenshots/phone-thread.png" alt="A thread on a phone" width="260"> |
| <img src="docs/screenshots/desktop-profiles.png" alt="Profiles with plan usage per account"> | <img src="docs/screenshots/phone-profiles.png" alt="Profiles on a phone" width="260"> |
| <img src="docs/screenshots/desktop-files.png" alt="@ file mentions"> | <img src="docs/screenshots/phone-home.png" alt="Start screen on a phone" width="260"> |
| <img src="docs/screenshots/desktop-launcher.png" alt="The ⌘K launcher"> | |

## How it works

```
phone (app) ──HTTPS via Cloudflare─┐
Mac webview / browser ─────────────┤
                                   ▼
                      agent-plane server (Bun, 127.0.0.1:4477)
                      ├─ SQLite: profiles, workspaces, threads, event log
                      ├─ claude  → @anthropic-ai/claude-agent-sdk   (CLAUDE_CONFIG_DIR per profile)
                      ├─ codex   → `codex app-server` JSON-RPC      (CODEX_HOME per profile)
                      ├─ cursor  → `cursor-agent -p --output-format stream-json`
                      └─ acp     → any Agent Client Protocol agent over stdio
```

| Path | What |
|---|---|
| `shared/protocol.ts` | Wire types shared by server and web |
| `server/src/hub.ts` | Live sessions, event persistence and fan-out, fork/settle |
| `server/src/providers/*` | One adapter per agent type, plus `handoff.ts` for transcript forks |
| `web/` | React + Tailwind PWA (one UI for Mac and phone). Neutral black/zinc theme that follows the system light/dark setting |
| `mac/` | Tauri v2 menu-bar app that runs the server as a sidecar |

## Run it

**Prebuilt:** grab the `.dmg` (Apple silicon) and `.apk` from [Releases](https://github.com/mondeep31/agent-plane/releases/latest). They aren't code-signed, so open the Mac app once with right-click → **Open**, and allow installs from your browser or file manager on Android.

**From source:** needs [Bun](https://bun.sh) ≥ 1.3 and whichever agent CLIs you use (`claude`, `codex`, `cursor-agent`, …) already logged in.

```sh
bun install
bun run build        # builds the web UI
bun run start        # serves on http://127.0.0.1:4477
```

The server prints a one-time pairing link for this browser. Open **Profiles → Detect on this Mac** to add your accounts, then create a workspace.

Development, with hot reload on :5177 proxying to the server:

```sh
bun run dev
```

### Mac app

```sh
bun run mac:build    # → mac/src-tauri/target/release/bundle/{macos,dmg}
```

The menu-bar app starts the server, restarts it if it crashes, and has **Open**, **Connect phone…**, **Start at login** and **Quit**. It has no Dock icon.

### Phone (Cloudflare Tunnel + Android app)

agent-plane only listens on `127.0.0.1`. A Cloudflare named tunnel publishes it on your own hostname, and the server starts and restarts `cloudflared` whenever `~/.agent-plane/cloudflared/config.yml` exists:

```sh
brew install cloudflared
cloudflared tunnel login                       # once, pick your domain
cloudflared tunnel create agent-plane
cloudflared tunnel route dns agent-plane control.example.com
mv ~/.cloudflared/<tunnel-id>.json ~/.agent-plane/cloudflared/
```

```yaml
# ~/.agent-plane/cloudflared/config.yml
tunnel: <tunnel-id>
credentials-file: /Users/you/.agent-plane/cloudflared/<tunnel-id>.json
ingress:
  - hostname: control.example.com
    service: http://127.0.0.1:4477
  - service: http_status:404
```

Two locks protect the public hostname:
- **Cloudflare Access** in front of it (an email one-time-code login). The server also checks the signed `Cf-Access-Jwt-Assertion` on every request that comes through the tunnel and refuses anything without a valid one, so a misconfigured Access policy can't silently open the app.
- **The pairing token.** Each device pairs once (`--rotate-token` revokes all of them). The `/connect` page stays local-only, even through the tunnel.

To set up Access: in Cloudflare Zero Trust, go to **Access → Applications → Add → Self-hosted**, use your hostname, add a policy that allows only your email, and copy the application's **AUD tag**. Then turn on the server-side check once:

```sh
bun server/src/index.ts --access-team yourteam.cloudflareaccess.com --access-aud <AUD tag>
# --access-off turns it off again
```

The values are saved in the database, so later starts (including the Mac app) keep enforcing it. On startup the server logs whether Access is enforced.

**Android app:** `bun run android:apk` builds `android-app/android/app/build/outputs/apk/debug/app-debug.apk` (needs JDK 21 and the Android SDK). On first launch, paste the pairing link from **Connect phone…**. To pair again, clear the app's data.

#### v1 → v2: from Tailscale to Cloudflare Tunnel

v1 reached the Mac over **Tailscale** (`tailscale serve` gave private HTTPS on the tailnet). That works well, but every device has to run the Tailscale client and stay signed in, and on a phone it competes with other VPNs.

v2 uses a **Cloudflare named tunnel**. The Mac makes an outbound-only connection to Cloudflare, so no ports are opened and no client is needed on the phone. The app gets a stable HTTPS hostname, which push notifications and installing the PWA need. Because the hostname is public, it's protected in layers: Cloudflare Access login at the edge, the server verifying the Access JWT, and the per-device pairing token.

Tailscale still works as a fallback: without a tunnel config, **Connect phone…** shows the `tailscale serve` steps.

### Multiple Claude accounts

Log each account in once with its own config dir:

```sh
CLAUDE_CONFIG_DIR=~/.claude-work claude     # then /login
```

Then add a profile with `CLAUDE_CONFIG_DIR=~/.claude-work`.

For an API key or a custom endpoint, keep the values in a file next to the config, for example `~/.claude-api/env`:

```sh
export ANTHROPIC_BASE_URL='https://your-endpoint'
export ANTHROPIC_API_KEY='sk-…'
```

Then add `ENV_FILE=~/.claude-api/env` to the profile. agent-plane reads the file each time it starts a session and never stores the key itself. **Detect** adds `ENV_FILE` automatically when a config folder has an `env` file. **Check login** on the Profiles screen shows which account each profile is using. Codex works the same way with `CODEX_HOME=~/.codex-work codex login`.

## Permission modes

| Mode | Claude | Codex | Cursor | ACP |
|---|---|---|---|---|
| Ask first | ✓ | ✓ | n/a | ✓ |
| Auto-edit | ✓ | ✓ | n/a | n/a |
| Full access | ✓ | ✓ | ✓ (`--force`) | ✓ |
| Read only | ✓ (plan) | ✓ (read-only sandbox) | ✓ | n/a |

Cursor's headless mode can't ask for approvals, so it only offers Full access or Read only.

## Tests

```sh
bun test server
```

## License

[MIT](LICENSE)
