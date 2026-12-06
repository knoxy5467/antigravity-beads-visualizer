# Contributing Guide

Follow [START_HERE.md](START_HERE.md) to set up `.venv`, `node_modules`, Beads (`bd`), Scry (`scry`), and Playwright Chromium.

## Pull Request Checklist

1. Claim one Bead (`bd update <id> --claim --json`) and work on branch `bead/<id>` or a feature branch.
2. Write failing tests first:
   - Python hooks and gates: `tests/python/`
   - TypeScript core and sidecar logic: `tests/unit/`
   - UI layout, interaction, and sidebar checks: `tests/e2e/` (Playwright)
3. Keep all project source code and project tests in strict TypeScript (`.ts`). Python is allowed only for hooks and `tools/`.
4. Add minted `@scry.entry` markers (`scry_mint`) to new files under `src/`, `tools/`, `docs/`, or `sidecars/`.
5. Run all local verification gates before opening a pull request:
   - `.venv/Scripts/ruff check tools/ tests/python/ .agents/hooks/`
   - `.venv/Scripts/python -m pytest tests/python/`
   - `npm run typecheck`
   - `npm run build:plugin`
   - `npm run test:unit`
   - `npm run test:e2e`
   - `python -m tools.sdlc_gate green-bar --with-e2e`
6. Run `python -m tools.pii_guard tests/ docs/ README.md CONTRIBUTING.md test-results/` and confirm `"ok": true`.
7. Complete `code-reviewer` audit and resolve all blocking or major findings.
8. Open one pull request per Bead with `Beads-Issue: <id>` and `## UI Evidence` for UI changes.
9. Close code Beads only after the pull request merges into `main`, then run `bd dolt push`.

## Playwright UI TDD Loop

Every edit under `src/ui/` must follow strict Playwright TDD:

1. **Red:** Add or update a Playwright test in `tests/e2e/` (include a narrow `380x900` sidebar check when layout changes) and run `npx playwright test` to confirm it fails.
2. **Green:** Write minimal TypeScript, HTML, and CSS in `src/ui/` until `npm run test:e2e` passes under `BEADS_TEST_ENV=synthetic`.
3. **PII Scan:** Verify generated screenshots and videos in `test-results/` with `python -m tools.pii_guard tests/ docs/ test-results/`.
4. **Gate Enforcement:** `.agents/hooks/stop_gate.py` blocks agent stop when `src/ui/` has edits without `tests/e2e/` changes, and `tools/sdlc_gate.py` (`pr-gate`) blocks pull requests that modify `src/ui/` without `tests/e2e/*.spec.ts`.

## Release Process

The [Release workflow](.github/workflows/release.yml) builds and publishes plugin archives automatically:

1. Verify `main` is green on CI.
2. Create and push an annotated version tag:
   ```bash
   git tag -a v0.1.0 -m "Release v0.1.0"
   git push origin v0.1.0
   ```
3. GitHub Actions runs `ruff`, `pytest`, `npm run typecheck`, `npm run build:plugin`, `npm run test:unit`, `npm run test:e2e`, and `pii_guard`.
4. GitHub Actions packages `dist/plugin/` into `.tar.gz`, `.zip`, and `SHA256SUMS.txt` and publishes the GitHub Release.
