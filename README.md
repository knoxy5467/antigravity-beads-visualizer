# Antigravity Beads Visualizer

[![CI](https://github.com/knoxy5467/antigravity-beads-visualizer/actions/workflows/ci.yml/badge.svg)](https://github.com/knoxy5467/antigravity-beads-visualizer/actions/workflows/ci.yml)
[![Release](https://github.com/knoxy5467/antigravity-beads-visualizer/actions/workflows/release.yml/badge.svg)](https://github.com/knoxy5467/antigravity-beads-visualizer/actions/workflows/release.yml)

Read-only Antigravity plugin and standalone viewer for Beads meta-epics, sub-epics, dependency graphs, gates, workflow lanes, and the `beads-gatekeeper` autonomous sidecar.

> [!WARNING]
> **Alpha Release (`v0.1.0-alpha.1`):** This project is in early Alpha and is not yet release-ready. Read the [GitHub Wiki](https://github.com/knoxy5467/antigravity-beads-visualizer/wiki) for setup and troubleshooting steps.

## Screenshots

All screenshots below come from the synthetic test environment (`BEADS_TEST_ENV=synthetic` and `tests/fixtures/synthetic-beads.json`) with zero local PII.

### Vertical Sidebar Views (`380x900`)

| Epic Tree and Inspector | Workflow Board | Sidecar and Gates |
| :---: | :---: | :---: |
| ![Vertical Sidebar Epic Tree](docs/assets/synthetic-sidebar-tree.png) | ![Vertical Sidebar Workflow Board](docs/assets/synthetic-sidebar-board.png) | ![Vertical Sidebar Gates and Sidecar](docs/assets/synthetic-sidebar-gates.png) |

### Desktop Graph and Sidecar Views

| Dependency DAG | Sidecar Workflows |
| :---: | :---: |
| ![Dependency DAG](docs/assets/synthetic-dag.png) | ![Sidecar Workflows](docs/assets/synthetic-sidecar-workflows.png) |

## Features

- **Vertical Sidebar-First UI:** Stacks the header, tabs, filters, lanes, and collapsible sidecar panels cleanly inside narrow Antigravity side panes (`380px`) and expands to multi-column layouts on desktop.
- **Highlight-to-Quote and Side Questions:** Highlight any text or click `Quote` on a tree node to open a floating popover that attaches a quote pill to chat (`updateModelContext`) or sends a side question (`sendMessage`).
- **Four Core Views:** Inspect nested `L0`/`L1`/`L2` epics (`Tree`), directed `blocks` and `parent-child` edges (`DAG`), four workflow lanes (`Board`), and `Gates & Sidecar` status (`Gates`).
- **Antigravity-Hosted Sidecar (`beads-gatekeeper`):** Supervises `dolt sql-server` on port `3307`, monitors Beads gates, isolates workers in `.worktrees/<id>` with `allowed_files` path locks, and enforces per-bead deterministic state transitions.
- **Shared `bd-ctl` IPC CLI:** Connects both Antigravity and external OpenCode clients over a local socket (`\\.\pipe\beads-sidecar` on Windows, `/tmp/beads-sidecar.sock` on POSIX) through a serialized mutation queue.

## Quick Start

### 1. Install from GitHub Releases or Build Locally

Download the latest archive from [GitHub Releases](https://github.com/knoxy5467/antigravity-beads-visualizer/releases) and extract it to `~/.gemini/config/plugins/beads-visualizer/`, or build from source:

```bash
npm install
npm run install:plugin
```

`npm run install:plugin` builds `dist/plugin/` and installs the bundle into `~/.gemini/config/plugins/beads-visualizer/`.
The `.beads/hooks/post-merge` Git hook also syncs the installed plugin automatically when verified changes merge to `main`.

### 2. Run Standalone Mode or Synthetic Mode

```bash
# Live workspace mode (reads local bd JSON)
npm run start:standalone

# Synthetic mode (zero bd calls, zero local PII)
BEADS_TEST_ENV=synthetic BEADS_FIXTURE_PATH=tests/fixtures/synthetic-beads.json npm run start:standalone
```

### 3. Run Unit and Playwright E2E Tests

```bash
npm run typecheck
npm run test:unit
npm run test:e2e
```

### 4. Use `bd-ctl` with the Running Sidecar

```bash
node dist/plugin/bin/bd-ctl.mjs status
node dist/plugin/bin/bd-ctl.mjs context <bead-id>
node dist/plugin/bin/bd-ctl.mjs plan-apply <dag.json>
node dist/plugin/bin/bd-ctl.mjs takeover <bead-id>
node dist/plugin/bin/bd-ctl.mjs pause <epic-id>
node dist/plugin/bin/bd-ctl.mjs resume <epic-id>
node dist/plugin/bin/bd-ctl.mjs dispute <bead-id> "Reason"
```

## Documentation

- [GitHub Wiki](https://github.com/knoxy5467/antigravity-beads-visualizer/wiki) — Alpha user guide, sidecar architecture, CI gates, and troubleshooting (`wiki/`).
- [START_HERE.md](START_HERE.md) — Local setup for Python, Node.js, Beads, Scry, and Playwright.
- [AGENTS.md](AGENTS.md) — Mandatory Beads, Scry, strict TypeScript, and Playwright TDD rules.
- [CONTRIBUTING.md](CONTRIBUTING.md) — Contributor workflow, Playwright UI TDD loop, and release steps.
- [docs/ADR_0003_AUTONOMOUS_MULTI_AGENT_SIDECAR.md](docs/ADR_0003_AUTONOMOUS_MULTI_AGENT_SIDECAR.md) — Autonomous sidecar architecture and cross-family roster.
- [specs/autonomous-sidecar/spec.md](specs/autonomous-sidecar/spec.md) — TypeScript contracts and Gherkin scenarios.
