# Screen specs

Each spec lists what changes from today's build and why. Screenshots of the current state live in `/tmp` during review; references are in `vibe.md`.

## 1. Sidebar
**Problems today:** thread rows all show the same grey dot and "now"; usage block floats at the bottom without a label; workspace monogram and chevron compete.

**Spec**
- Header: app mark + name, then a full-width "Search  ⌘K" field-like button (opens launcher search).
- Group label "Workspaces" with a + on hover.
- Workspace row (28px): chevron (only on hover or when collapsed), monogram, name, right-aligned count of threads that need you (amber number) else nothing.
- Thread row (28px, indent 24px): status glyph (see style guide), title, right-aligned relative time in `faint` mono. Selected row: `accent` fill.
- Footer: a labelled "Plan usage" block (11px label) with one line per account: logo, name, thin bar, percent; then Profiles.

## 2. Workspace (thread list)
**Problems today:** narrow centered column with empty sides; "Active 3" label; Settle button repeated on every row; status shown as grey "Idle" text.

**Spec**
- Page header: workspace name (15/600) with path below in mono `faint`; right side: "New task" primary is the composer, so header holds only the ⋯ menu.
- Filter tabs under the header: **Needs you · Running · All · Settled**, with counts. Default tab: All (needs-you rows pinned to top).
- List: one container, full lane width. Row (56px):
  - Left: status glyph.
  - Middle: title (13/500), one-line preview (12, muted).
  - Right column (tabular): provider logo + model short name, context %, relative time.
  - Hover/focus reveals actions: Settle (check), Branch, ⋯.
- Needs-approval rows: amber glyph and an inline "Review" button replacing the hover actions.
- Empty state: one sentence and the composer; no illustration.

## 3. Thread
**Problems today:** info notes ("Switched to…", "restarted…") use bordered boxes that look like content; "Branch from here" repeats after every turn at the same visual weight; denied approval card has the same weight as a pending one.

**Spec**
- Header: title, then meta line "workspace · provider logo account · model". Right: status label, Settle, ⋯.
- Timeline lane: max 46rem.
- User message: `message` fill bubble, right aligned, 16px radius with 6px bottom-right.
- Agent prose: no container.
- Work log: one line "▸ 3 tool calls · 1 edit +2 −1"; expanded rows indented under a hairline.
- System notes (model switch, restart): centered 11px `faint` text with hairlines either side, no box.
- Turn footer: hidden by default; on hover shows Branch · Copy, small and `faint`.
- Approval card (pending): amber left hairline, title, command in mono, actions. Resolved: collapses to one muted line "Denied · bun run db:migrate".
- Composer as today, plus a "Working · 0:42 · Stop" pill above it while running.

## 4. Profiles
**Problems today:** three plain text buttons per row; usage bars only on some rows make heights uneven.

**Spec**
- Row: logo with colour dot, name, provider tag; second line: login status (✓ email / ✗ Not logged in) in one consistent slot.
- Right: plan usage summary (worst window %) as a compact bar; ⋯ menu for Check login, Refresh usage, Edit.
- Expanding a row shows all windows and the env/command in mono.

## 5. Home (workspaces)
**Problems today:** two rows in a big empty page.

**Spec**
- Header "Workspaces". Below: **Needs you** strip (only when non-empty) listing pending approvals across all workspaces, each one tap away.
- Workspace list: monogram, name, path, then per-workspace counts as glyph + number (needs you, running), last activity time.
- "New workspace ⌘K" as a quiet row at the end of the list, not a separate button.
