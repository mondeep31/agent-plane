# Project brief: agent-plane

## What it is
A control room for coding agents. One always-on Mac runs Claude Code, Codex, Cursor and ACP agents under several logged-in accounts. agent-plane groups their sessions into workspaces and lets you drive them from a laptop browser or a phone (installed PWA or Android app, over a Cloudflare Tunnel protected by Cloudflare Access).

It is a tool you operate, not a marketing site. Every design decision is judged by how fast a glance answers: **what needs me, what is running, what finished.**

## Who uses it
- **The owner, at the desk.** Several agents running in parallel across projects. Wants to scan, approve, branch and switch models without hunting.
- **The owner, away from the desk.** Phone in hand. Wants to see what is blocked on an approval, tap Allow, read a diff, send a one-line follow-up.

## Goals (in order)
1. **Surface what needs attention.** Approvals and errors must be impossible to miss, from any screen.
2. **Make parallel work legible.** Which agent, which account, which model, how full its context is, how close the account is to its limits.
3. **Stay out of the way.** Quiet chrome; the agent's output is the content.

## Requirements
- Phone-first layouts that grow to a three-pane desktop.
- Light and dark, following the system.
- Keyboard-driven on desktop (⌘K launcher, Enter to send, Esc to close).
- WCAG 2.1 AA contrast. Status is shown by shape and words, not colour alone.
- Fast: no web fonts on the critical path, no layout shift when streaming.

## Screens
1. Workspaces (home)
2. Workspace: thread list + new-task composer
3. Thread: timeline + composer
4. Profiles (accounts, logins, plan limits)
5. Search
6. Launcher (⌘K)
7. Agent picker (account, model, effort, permissions)
