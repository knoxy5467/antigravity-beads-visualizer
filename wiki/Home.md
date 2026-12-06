# Antigravity Beads Visualizer Wiki

> [!WARNING]
> **Alpha Release Status (`v0.1.0-alpha.1`)**
> This project is in early Alpha. APIs, sidecar IPC commands, and UI layouts change between Alpha tags. Report issues on GitHub before you use this plugin in critical workflows.

Antigravity Beads Visualizer provides an interactive MCP App pane, a standalone web viewer, and a local `beads-gatekeeper` sidecar daemon for Beads projects.

## Core Capabilities

- **Vertical Sidebar-First UI (`380x900`):** Inspect nested `L0`, `L1`, and `L2` epics (`Tree`), dependency edges (`DAG`), workflow lanes (`Board`), and gate controls (`Gates`).
- **Highlight-to-Quote and Side Questions:** Highlight text or click `Quote` on a tree node to attach a quote pill to chat or open a side question.
- **Autonomous Sidecar (`beads-gatekeeper`):** Monitor Dolt on port `3307`, isolate workers in `.worktrees/<id>`, enforce deterministic gates, and run `bd-ctl` IPC commands.
- **Strict CI/CD Enforcement:** Every pull request links to one Beads issue, verifies `@scry.entry` blocks and code hashes, and passes Playwright UI tests in synthetic mode.

## Wiki Pages

- [Getting Started](Getting-Started) — Install the Alpha plugin or build from source, start Dolt on port `3307`, and enable automatic `post-merge` plugin sync.
- [Visualizer UI Guide](Visualizer-UI-Guide) — Use the `Tree`, `DAG`, `Board`, and `Gates` views and the quote popover.
- [Autonomous Sidecar and bd-ctl](Autonomous-Sidecar-and-bd-ctl) — Operate `beads-gatekeeper`, `bd-ctl`, gate scripts, and OpenCode or Antigravity workers.
- [CI/CD, Beads, and Scry Gates](CI-CD-Beads-and-Scry-Gates) — Understand GitHub Actions PR gates, `scry_symbol_guard`, `beads-gates.yml`, and Alpha pre-releases.
- [Troubleshooting](Troubleshooting) — Fix Dolt port `3307` errors, stale plugin bundles, and sidecar issues.
