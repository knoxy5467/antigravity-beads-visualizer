# Troubleshooting

## `Dolt server is not reachable at 127.0.0.1:3307`

**Cause:** The repository uses Dolt server mode on port `3307`, and no `dolt sql-server` process listens for this workspace.

**Fix:**
1. Start the Dolt server for this repository:
   ```bash
   bd dolt start
   bd status --json
   ```
2. Click `Refresh` in the Beads Visualizer pane.

## Installed Plugin Shows Old UI or Missing `bd-ctl.mjs`

**Cause:** Antigravity loads the plugin from `~/.gemini/config/plugins/beads-visualizer/`, which can lag behind the repository build.

**Fix:**
1. Run `npm run install:plugin` from the repository root.
2. Verify `plugin.json` and `.build-meta.json` in `~/.gemini/config/plugins/beads-visualizer/` show the current version (`0.1.0-alpha.1`).
3. Reload Antigravity so the MCP server and sidecar restart from the updated bundle.

## `scry_symbol_guard` Reports `Stale extras.code_hash`

**Cause:** A source file under `src/`, `sidecars/`, or `tools/` changed without updating its `extras.code_hash`.

**Fix:**
```bash
python -m tools.scry_symbol_guard stamp --all
python -m tools.scry_symbol_guard verify-all
```

## GitHub Wiki Sync Reports Repository Not Found

**Cause:** GitHub creates the `.wiki.git` backing repository only after the first Wiki page exists on GitHub.

**Fix:** Open the repository **Wiki** tab on GitHub once, create any initial page, and re-run the `Sync GitHub Wiki` workflow.

<!-- @scry.entry
id: wiki.troubleshooting~c78c4741
kind: lesson
summary: >-
  Fixes for Dolt port 3307 errors, stale plugin bundles, stale Scry code hashes, and wiki sync failures.
  Also: troubleshooting, dolt, plugin, scry, code-hash, wiki-sync
status: active
weight: 0.7
tags: ["topic:docs", "docs", "scope:wiki", "wiki", "troubleshooting", "fixes"]
rationale: >-
  Captures verified failure causes and fixes so operators resolve common setup and sync errors fast.
applies: diagnosing Dolt connectivity, refreshing stale plugins, restamping Scry hashes, fixing wiki sync
seeded_questions:
  - "How do I fix the Dolt server or stale plugin errors?"
  - "wiki/Troubleshooting.md"
@scry.entry.end -->
