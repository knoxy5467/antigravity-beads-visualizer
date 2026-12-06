# Getting Started

## Prerequisites

- **Node.js 22+** and **npm**
- **Python 3.12+** (with `.venv` for local hooks and CI scripts)
- **Beads CLI (`bd`)** and **Dolt** (configured on port `3307`)

## Option 1: Install from an Alpha GitHub Release

1. Download the archive from [GitHub Releases](https://github.com/knoxy5467/antigravity-beads-visualizer/releases).
2. Extract the archive into `~/.gemini/config/plugins/beads-visualizer/`.
3. Restart Antigravity or reload plugins.

## Option 2: Build and Install from Source

Run these commands from the repository root:

```bash
npm install
npm run install:plugin
```

`npm run install:plugin` builds `dist/plugin/`, replaces `~/.gemini/config/plugins/beads-visualizer/`, removes stale files, and writes `.build-meta.json` with the package version (`0.1.0-alpha.1`).

You can override the target directory with `BEADS_PLUGIN_INSTALL_DIR` or `--target`:

```bash
node dist/src/scripts/install-plugin.js --target /path/to/plugin
```

## Automatic `post-merge` Plugin Sync Hook

The Git hook [.beads/hooks/post-merge](https://github.com/knoxy5467/antigravity-beads-visualizer/blob/main/.beads/hooks/post-merge) runs `tools.sync_installed_plugin --on-main-only` after you merge or pull `main`.

It runs `npm run typecheck`, `npm run test:unit`, and `npm run install:plugin` automatically when you pull verified changes on `main`.
Set `BEADS_AUTO_SYNC_PLUGIN=0` to skip automatic sync for one shell session.

## Start Dolt Server on Port `3307`

This repository uses Dolt server mode on `127.0.0.1:3307` (`.beads/metadata.json`).
Start the Dolt server before you open the visualizer on a live workspace:

```bash
bd dolt start
bd status --json
```

## Run Standalone or Synthetic Mode

```bash
# Live workspace mode
npm run start:standalone

# Synthetic mode (zero local PII, no bd calls)
BEADS_TEST_ENV=synthetic BEADS_FIXTURE_PATH=tests/fixtures/synthetic-beads.json npm run start:standalone
```

<!-- @scry.entry
id: wiki.getting-started~42904a91
kind: spec
summary: >-
  Install, build, plugin-sync, Dolt startup, and standalone or synthetic run steps for new users.
  Also: getting-started, install, plugin, dolt, standalone, synthetic
status: active
weight: 0.7
tags: ["topic:docs", "docs", "scope:wiki", "wiki", "install", "setup"]
rationale: >-
  Defines the verified setup sequence so contributors reach a working plugin and Dolt server quickly.
applies: installing the plugin, building from source, starting Dolt, running standalone or synthetic mode
seeded_questions:
  - "How do I install and run the Beads Visualizer?"
  - "wiki/Getting-Started.md"
@scry.entry.end -->
