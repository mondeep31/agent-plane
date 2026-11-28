# Style guide (living document)

> Update this file whenever a build makes a design decision that differs from it.

## Design philosophy
Quiet chrome, loud state. Neutrals carry structure; colour is reserved for meaning. Density over decoration: one container with hairline rows beats a stack of cards.

## Colour

Tokens live in `web/src/index.css` and are exposed to Tailwind as `bg-*`, `text-*`, `border-*`.

### Neutrals (dark / light)
| Token | Dark | Light | Use |
|---|---|---|---|
| `background` | `#000` | `#fcfcfd` | Page canvas |
| `sidebar` | `#0d0d0d` | `#f7f7f8` | Sidebar, rails |
| `card` | `#0d0d0d` | `#fff` | Raised surfaces: composer, lists |
| `popover` | `#141414` | `#fff` | Menus, picker, launcher |
| `muted` | white/3% | `#f4f4f5` | Subtle fills, code |
| `accent` | white/6% | `#f0f0f1` | Hover and selected rows |
| `border` | white/8% | `#e7e7ea` | Hairlines |
| `input` | white/12% | `#d6d6da` | Control outlines |
| `foreground` | `#ededed` | `#18181b` | Primary text |
| `muted-foreground` | `#8f8f8f` | `#6b6b74` | Secondary text (meets 4.5:1 on its canvas) |
| `faint` | `#5c5c5c` | `#a1a1aa` | Tertiary: timestamps, separators |

### Meaning
| Token | Use |
|---|---|
| `primary` (blue) | The one primary action per screen (send, start). Never decoration. |
| `warning` (amber) | Needs you: pending approval. Also limit bars ≥70%. |
| `error` (red) | Failed turn, failed tool, limit ≥90%, destructive actions. |
| `success` (green) | Diff additions, completed tool checkmarks. |
| Provider brand | Only on the provider logo itself. |

**Do:** pair every colour with a shape or word (icon + label).
**Don't:** tint surfaces with brand colours; don't use colour for emphasis.

## Status glyphs (shape + colour)
| State | Glyph | Colour |
|---|---|---|
| Idle | hollow ring | faint |
| Working | spinning arc | foreground |
| Needs you (approval) | filled dot with halo | warning |
| Failed | filled square (2px radius) | error |
| Settled | check | faint |

Implemented as `StatusGlyph` in `web/src/ui.tsx`. Labels: Idle, Working, Needs you, Failed, Settled.

## Typography
- Sans: `-apple-system, BlinkMacSystemFont, "Inter Variable", system-ui`
- Mono: `ui-monospace, "SF Mono", Menlo`

| Role | Size / line-height | Weight | Notes |
|---|---|---|---|
| Page title | 15 / 20 | 600 | −0.01em tracking |
| Row title | 13 / 18 | 500 | |
| UI body | 13 / 18 | 400 | |
| Prose (agent output) | 14 / 23 | 400 | max ~68ch |
| Meta | 12 / 16 | 400 | muted |
| Micro (2xs) | 11 / 16 | 400–500 | labels, counts, kbd |
| Mono data | 11–12 | 400 | paths, ids, tokens, diffs |

Group labels: 11px, medium, muted, no uppercase.

## Spacing
4px base. Common steps: 4, 6, 8, 12, 16, 24, 32. Rows: 28px (sidebar), 32px (menus), 40–56px (list rows with meta).

## Radius
- 6px: rows, small buttons, chips
- 8px: buttons, inputs
- 12px: lists, panels
- 16px: composer, launcher, picker
- full: avatars, status dots

## Elevation
- Lists and composer: border only, no shadow (dark) / `0 1px 2px rgb(0 0 0 / 4%)` (light).
- Floating (picker, launcher, menus): `0 16px 48px -12px rgb(0 0 0 / 50%)` + border.

## Motion
- 120ms for hover/press, 180ms for popovers (`cubic-bezier(0.32, 0.72, 0, 1)`).
- Working state: 1s linear spin on the arc glyph; shimmer on "Working…" text.
- Respect `prefers-reduced-motion`: no spin, no shimmer.

## Component patterns
- **List container:** one `card` surface, 12px radius, rows separated by `border` hairlines. No cards inside cards.
- **Row actions:** hidden until row hover/focus on desktop; always visible on touch.
- **Composer:** 16px radius `card` with `input` border; textarea on top, a single toolbar row below (attach, agent picker, context meter, send).
- **Kbd hints:** 20px chips, `muted` fill, `border` outline, 10px text.

## Learnings from the first build pass (2026-11-28)
- **Header carries a hairline** (`border-b`) and an optional second row for filter tabs; titles are 15/600.
- **Thread list rows** put status on the left and a fixed-width meta column on the right (model or account, context %, time). Time sits under hover actions so rows never reflow.
- **System notes** (model switch, restart) are centred dividers in `faint`. Only errors keep a filled box.
- **Resolved approvals** collapse to one line: ✓/✕ + decision + command in mono. Pending approvals keep a full card with an amber border, never an amber fill.
- **Working pill** above the composer states the state once ("Working 0:42" / "Waiting for your approval"); Stop lives only in the composer.
- **Profiles** use one row shape for every account; secondary actions moved into a ⋯ menu; details expand inline.
- `.reveal` hides row actions until hover on pointer devices and keeps them visible on touch.
- Floating surfaces share `shadow-float` and a 160ms `pop-in`.

## T3 alignment pass (2026-11-28)
- **Font:** same stack as T3 Code: SF Pro / SF Mono on Apple devices, Inter Variable bundled as the fallback (`@fontsource-variable/inter`). Base UI text 13px, composer 15px.
- **Top bar:** 44px breadcrumb (`workspace / thread`) with no border, replacing the tall title + path header.
- **New thread screen:** centred 34px regular-weight question ("What should we build in {workspace}?") with the composer directly below; open threads listed quietly underneath.
- **Composer:** 20px radius, attach on the left; context, model chip (provider logo + model + effort) and a round neutral send button on the right. Primary blue is no longer used for send. Permission mode sits under the composer as small text.
- **Sidebar:** same black as the canvas; search plus new-workspace and new-thread icons; a flat list of open threads (workspace chip + time, then title + provider logo or status glyph); Settled count and icon buttons at the bottom.

## Start screen and project launcher (2026-11-28)
- **Home is the start screen**, like T3: "What should we build in {project}?" with the project name underlined as a picker (projects, No project, Add project). "or start without a project" switches to "What should we work on?". The old workspace list lives at `#workspaces`.
- **No project** is a built-in workspace (`scratch`) whose threads run in `~/.agent-plane/scratch`; it cannot be deleted and is hidden from project lists.
- **Launcher** is one 600px palette with a 20px radius: back arrow and a single input on top, an action chip on the right ("Create ⌘ Enter", "Add ⌘ Enter", "Clone ⌘ Enter"), grouped rows, and a key-hint footer.
  - New project: name in the input; "Goes in ~/.agent-plane/projects/<name>"; options for a private GitHub repo (signed-in gh user shown) and "Add existing project".
  - Local folder: type a path (`~/co…` filters), Enter or Tab opens a folder, Backspace past a slash climbs up, ⌘ Enter adds it, "Open in Finder" in the footer.
- New projects default to `~/.agent-plane/projects` (setting key `projects_dir`).
