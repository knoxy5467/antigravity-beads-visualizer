# CI/CD, Beads, and Scry Gates

GitHub Actions enforces Beads issue tracking, Scry metadata freshness, Playwright UI TDD, and zero-PII checks on every pull request to `main`.

## 1. PR Gate (`ci.yml` + `tools.sdlc_gate`)

Every pull request must pass `python -m tools.sdlc_gate pr-gate --require-bd --verify-beads-exist`:

- **Single Beads Issue:** All commits in `origin/main..HEAD` and the PR body must reference exactly one valid `Beads-Issue: <id>` trailer.
- **Playwright UI TDD:** Any change under `src/ui/` or `sidecars/` requires Playwright E2E test changes under `tests/e2e/` and `## UI Evidence` screenshots from `BEADS_TEST_ENV=synthetic`.
- **Zero PII:** `tools.pii_guard` scans fixtures, `docs/`, `wiki/`, `README.md`, `CONTRIBUTING.md`, and `test-results/`.

## 2. Scry Block and Code Hash Verification (`tools.scry_symbol_guard`)

All source files under `src/`, `sidecars/`, and `tools/` must carry a valid `@scry.entry` header and a fresh `extras.code_hash`:

```bash
# Stamp fresh code hashes before committing
python -m tools.scry_symbol_guard stamp --all

# Verify all tracked source files
python -m tools.scry_symbol_guard verify-all
```

GitHub CI runs both `verify-diff` on pull requests and `verify-all` across the repository.

## 3. Beads Gate Monitor (`beads-gates.yml`)

The `Beads Gate Monitor` workflow runs on `CI` completion, `pull_request`, and `pull_request_review`.
It bootstraps Dolt, runs `bd gate discover` and `bd gate check --escalate`, and extracts CI or review blockers into Beads.

## 4. Alpha Pre-Releases (`release.yml`) and Wiki Sync (`wiki-sync.yml`)

Pushing a tag such as `v0.1.0-alpha.1` runs full Python, TypeScript, unit, Playwright E2E, Scry, and PII checks, packages `.tar.gz` and `.zip` archives with `SHA256SUMS.txt`, and publishes a GitHub **pre-release**.
`wiki-sync.yml` publishes `wiki/*.md` to the GitHub Wiki when `wiki/` changes on `main` or when a release publishes.
