---
name: beads-visualizer-sdlc
description: Run the repository Beads, Scry, strict TDD, and Playwright UI PR evidence lifecycle.
---

# Beads Visualizer SDLC Workflow

Follow this workflow for all changes in the Antigravity Beads Visualizer repository.

## 1. Persistence Rules

- **Beads (`bd`):** Store tasks, meta-epics, sub-epics, gates, and notes in Dolt on `refs/dolt/data`. Never commit `.beads/dolt/`.
- **Scry (`scry`):** Store architecture context and lessons with `@scry.entry` markers in tracked files. Never commit `agent/drivers/@local/scry/data/`.

## 2. Strict TDD and Review Rules

1. Claim one active Bead with `bd update <id> --claim --json`.
2. Create branch `bead/<id>` or a feature branch from `main`.
3. Write failing tests first (`tests/python/`, `tests/unit/`, or `tests/e2e/`). Confirm they fail.
4. Write all project code and project tests in strict TypeScript (`.ts`). Restrict Python to hooks and `tools/` only.
5. Implement minimal code to pass. Add minted `@scry.entry` markers on new `src/`, `tools/`, `docs/`, and `sidecars/` files.
6. Run `npm run typecheck`, `python -m tools.sdlc_gate green-bar --with-e2e`, and `npm run test:e2e`.
7. Run `python -m tools.pii_guard tests/ test-results/ docs/` to confirm zero local PII leaks.
8. Run code review before opening a pull request.
9. Include `Beads-Issue: <id>` in every commit and pull request.
10. If UI files changed, add `## UI Evidence` with synthetic test-environment screenshots or videos.
11. Close code Beads only after the pull request merges into `main`, then run `bd dolt push`.

## 3. Playwright UI TDD Protocol

1. For every change under `src/ui/`, write or extend a failing Playwright spec in `tests/e2e/*.spec.ts` before editing UI source files.
2. Run Playwright exclusively in synthetic mode (`BEADS_TEST_ENV=synthetic` and `BEADS_FIXTURE_PATH=tests/fixtures/synthetic-beads.json`).
3. Include a narrow vertical sidebar check (`380x900`) to confirm zero horizontal overflow (`scrollWidth <= innerWidth + 1`).
4. Both `.agents/hooks/stop_gate.py` and `tools/sdlc_gate.py` (`pr-gate`) reject `src/ui/` edits that lack `tests/e2e/` test updates.
