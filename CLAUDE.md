# Project Instructions for AI Agents

This file provides instructions and context for AI coding agents working on this project.

<!-- BEGIN BEADS INTEGRATION v:1 profile:minimal hash:1105d646 -->
## Beads Issue Tracker

This project uses **bd (beads)** for issue tracking. Run `bd prime` to see full workflow context and commands.

### Quick Reference

```bash
bd ready              # Find available work
bd show <id>          # View issue details
bd update <id> --claim  # Claim work
bd close <id>         # Complete work
```

### Rules

- Use `bd` for ALL task tracking — do NOT use TodoWrite, TaskCreate, or markdown TODO lists
- Run `bd prime` for detailed command reference and session close protocol
- Use `bd remember` for persistent knowledge — do NOT use MEMORY.md files

**Architecture in one line:** issues live in a local Dolt DB; sync uses `refs/dolt/data` on your git remote; `.beads/issues.jsonl` is a passive export. See https://github.com/gastownhall/beads/blob/main/docs/core-concepts/sync-concepts.md for details and anti-patterns.

## Agent Context Profiles

The managed Beads block is task-tracking guidance, not permission to override repository, user, or orchestrator instructions.

- **Conservative (default)**: Use `bd` for task tracking. Do not run git commits, git pushes, or Dolt remote sync unless explicitly asked. At handoff, report changed files, validation, and suggested next commands.
- **Minimal**: Keep tool instruction files as pointers to `bd prime`; use the same conservative git policy unless active instructions say otherwise.
- **Team-maintainer**: Only when the repository explicitly opts in, agents may close beads, run quality gates, commit, and push as part of session close. A current "do not commit" or "do not push" instruction still wins.

## Session Completion

This protocol applies when ending a Beads implementation workflow. It is subordinate to explicit user, repository, and orchestrator instructions.

1. **File issues for remaining work** - Create beads for anything that needs follow-up
2. **Run quality gates** (if code changed) - Tests, linters, builds
3. **Update issue status** - Close finished work, update in-progress items
4. **Handle git/sync by active profile**:
   ```bash
   # Conservative/minimal/default: report status and proposed commands; wait for approval.
   git status

   # Team-maintainer opt-in only, unless current instructions forbid it:
   git pull --rebase
   git push
   git status
   ```
5. **Hand off** - Summarize changes, validation, issue status, and any blocked sync/commit/push step

**Critical rules:**
- Explicit user or orchestrator instructions override this Beads block.
- Do not commit or push without clear authority from the active profile or the current user request.
- If a required sync or push is blocked, stop and report the exact command and error.
<!-- END BEADS INTEGRATION -->


## SDLC Invariants

- Create the multi-level epic hierarchy (`L0 -> L1 -> task`) before any code edit.
- Use Red-before-Green TDD. Write the failing test first, then the production code. The `tdd-exempt:` bypass is not available.
- Implement protected files only through `tools/opencode_acp_worker.py` (OpenCode ACP DeepSeek). Protected files are `src/`, `sidecars/`, `tools/`, `.agents/hooks/`, `.agents/hooks.json`, `.beads/hooks/`, and `.github/workflows/`. Hydrogen (`flash_lite`) reviews the result. Record it in the signed `.beads/attestations/<id>.json` file.
- Add Scry records to all code, hooks, specs, docs, and wiki files. Use `scry_mint` for IDs, Scry entry blocks, `scry surface`, and `scry_symbol_guard`. Do not create ad-hoc `MEMORY.md` or `TODO.md` files.

## Build & Test

```bash
npm run typecheck
npm run build:plugin
npm run test:unit
npm run test:e2e
python -m tools.sdlc_gate green-bar --with-e2e
python -m tools.pii_guard tests/ docs/ README.md CONTRIBUTING.md test-results/
```

## Architecture Overview

- `src/core/`: Pure TypeScript graph, DAG, lane, and six-key note models.
- `src/mcp/` and `src/standalone/`: Read-only MCP App stdio server and standalone HTTP server.
- `src/ui/`: Vertical sidebar-first 4-tab UI (`Tree`, `DAG`, `Board`, `Gates`), Issue Inspector, and floating `SelectionQuotePopover`.
- `sidecars/beads-gatekeeper/`: Antigravity-hosted `beads-sidecar` daemon (Dolt supervisor, deterministic gatekeeper, API concurrency pool, Git worktree and path-lock manager, per-bead state machine, OpenCode/Antigravity worker router, and `bd-ctl` IPC socket server).

## Conventions & Patterns

- Write all project code and tests (`src/`, `sidecars/`, `tests/unit/`, `tests/e2e/`) in strict TypeScript (`.ts`).
- Write all UI changes under `src/ui/` using Playwright TDD in `tests/e2e/*.spec.ts` first under `BEADS_TEST_ENV=synthetic`.
- Add minted `@scry.entry` markers (`scry_mint`) to new files under `src/`, `tools/`, `docs/`, `sidecars/`, and `wiki/`.
- Include `Beads-Issue: <id>` in every commit and pull request.
