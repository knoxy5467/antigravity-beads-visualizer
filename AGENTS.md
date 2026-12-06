# Agent and Contributor SDLC Guide

This guide defines the mandatory Beads, Scry, strict TDD, and UI PR evidence workflow for this repository.

## 1. Tool Responsibilities and Persistence

- **Beads (`bd`):** Tracks meta-epics, sub-epics, tasks, gates, claims, and six-key notes on `refs/dolt/data` at `origin`.
- **Scry (`scry`):** Stores code-attached architecture context, invariants, and lessons with `@scry.entry` markers in tracked files.
- **Dolt Server:** Uses pinned `dolt` on port `3307` (`dolt_mode: "server"`, `dolt_database: "bv"`).

Hard invariants:
- Create the multi-level epic hierarchy (`L0 -> L1 -> task`) before any code edit.
- Never commit `.beads/dolt/`, `.beads/embeddeddolt/`, `agent/project.db`, or `agent/drivers/@local/scry/data/`.
- Never run `bd edit`. Always pass `--yes` to `bd doctor --fix` or `bd doctor --clean`.
- Never push directly to `main`. Every change enters `main` through a pull request with one `Beads-Issue: <id>`.
- Use Red-before-Green TDD. Write the failing test first, then the production code. The `tdd-exempt:` bypass is not available.
- Implement protected files only through `tools/opencode_acp_worker.py` (OpenCode ACP DeepSeek). Protected files are `src/`, `sidecars/`, `tools/`, `.agents/hooks/`, `.agents/hooks.json`, `.beads/hooks/`, and `.github/workflows/`. Hydrogen (`flash_lite`) reviews the result. Record it in the signed `.beads/attestations/<id>.json` file.
- Add Scry records to all code, hooks, specs, docs, and wiki files. Use `scry_mint` for IDs, Scry entry blocks, `scry surface`, and `scry_symbol_guard`. Do not create ad-hoc `MEMORY.md` or `TODO.md` files.
- Enforce Playwright UI TDD: every change under `src/ui/` must start with a failing Playwright E2E test in `tests/e2e/*.spec.ts` (including `380x900` narrow sidebar verification) under `BEADS_TEST_ENV=synthetic`. Both `.agents/hooks/stop_gate.py` and `tools/sdlc_gate.py` (`pr-gate`) enforce this rule.
- Use strict TypeScript (`.ts`) for all project code and project tests (`src/`, `sidecars/`, `tests/unit/`, `tests/e2e/`). Restrict Python strictly to hooks (`.agents/hooks/`, `.beads/hooks/`, `tools/`, `tests/python/`).
- Include synthetic test-environment screenshots or videos in `## UI Evidence` on every UI pull request.
- Verify zero local PII with `python -m tools.pii_guard` before every commit and pull request.

## 2. Hooks and Formulas

Antigravity loads [.agents/hooks.json](.agents/hooks.json) automatically (`SessionStart`, `PreToolUse`, `PostToolUse`, `Stop`).
Git runs `.beads/hooks/` (`pre-commit`, `commit-msg`, `pre-push`) through `python -m tools.sdlc_gate`.
See [docs/PERSISTENCE_AND_SDLC_LESSONS.md](docs/PERSISTENCE_AND_SDLC_LESSONS.md) for full details.
