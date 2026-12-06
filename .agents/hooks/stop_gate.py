# @scry.entry
# id: hooks.stop-gate~98cac95d
# kind: code
# summary: >-
#   Antigravity Stop hook that blocks turn end on forbidden staged caches, missing Playwright
#   E2E coverage, blank bead notes, or a task without L0 -> L1 -> task epic ancestry.
#   Also: stop_gate, hooks, beads, tdd, epics
# status: active
# weight: 0.9
# tags: ["topic:workflow", "workflow", "scope:hooks", "hooks", "gate", "beads", "tdd"]
# rationale: >-
#   Enforces SDLC hygiene at turn end so dirty work cannot stop without E2E evidence, six-key
#   notes, and a multi-level epic hierarchy.
# applies: handling Stop events, enforcing staged-file, TDD, and epic ancestry hygiene
# seeded_questions:
#   - "How does stop_gate.py enforce multi-level epic ancestry and E2E coverage at turn end?"
# extras:
#   code_hash: e6e4d8d1750f5c3c
# @scry.entry.end
"""Antigravity Stop hook enforcing staged cache safety and bead handoff notes."""

from __future__ import annotations

import sys
from pathlib import Path
from typing import Any

HOOKS_DIR = Path(__file__).resolve().parent
if str(HOOKS_DIR) not in sys.path:
    sys.path.insert(0, str(HOOKS_DIR))

from _common import (  # noqa: E402
    REPO_ROOT,
    emit_json,
    get_git_status_porcelain,
    get_in_progress_beads,
    get_staged_files,
    has_multi_level_epic,
    is_exempt_path,
    read_hook_input,
    record_gate_hook_event,
)

FORBIDDEN_STAGED_PREFIXES = (
    ".beads/dolt/",
    ".beads/embeddeddolt/",
    ".beads/proxieddb/",
    "agent/project.db",
    "agent/drivers/@local/scry/data/",
    "agent/drivers/@local/scry/runtime/",
)

ANCESTRY_UNREADABLE_HINTS = ("unable to read", "not found")


def _porcelain_path(line: str) -> str:
    """Extract target file path from a git status --porcelain line."""
    raw = line[3:].strip() if len(line) > 3 else line.strip()
    if " -> " in raw:
        raw = raw.split(" -> ", 1)[1].strip()
    return raw.strip('"')


def _ancestry_blocking(reason: str) -> bool:
    """Return True when ancestry is confirmed flat rather than merely unreadable."""
    lowered = reason.lower()
    return not any(hint in lowered for hint in ANCESTRY_UNREADABLE_HINTS)


def evaluate_stop(payload: dict[str, Any], repo_root: Path = REPO_ROOT) -> dict[str, Any]:
    """Check turn-end SDLC hygiene and force continuation once on hard violations."""
    if payload.get("terminationReason") != "NO_TOOL_CALL" or bool(payload.get("continuationActive")):
        return {"decision": "allow"}

    violations: list[str] = []
    for staged in get_staged_files(repo_root):
        if any(staged.lower().startswith(p) for p in FORBIDDEN_STAGED_PREFIXES):
            violations.append("Unstage binary Dolt or Scry cache files before stopping.")
            break

    dirty = [
        ln for ln in get_git_status_porcelain(repo_root) if not is_exempt_path(_porcelain_path(ln), repo_root=repo_root)
    ]
    if dirty:
        dirty_paths = [_porcelain_path(ln).replace("\\", "/") for ln in dirty]
        ui_dirty = [
            p
            for p in dirty_paths
            if p.startswith("src/ui/") and Path(p).suffix.lower() in {".ts", ".html", ".css"}
        ]
        e2e_dirty = [p for p in dirty_paths if p.startswith("tests/e2e/")]
        if ui_dirty and not e2e_dirty:
            violations.append("Update or add a Playwright E2E test in tests/e2e/ for UI changes under src/ui/.")

        reachable, active, _err = get_in_progress_beads(repo_root, use_cache=False)
        if reachable and active and all(not str(b.get("notes") or "").strip() for b in active):
            violations.append("Record six-key notes on your active bead or close it before stopping.")

        if reachable and active:
            ok, reason = has_multi_level_epic(repo_root, str(active[0].get("id") or ""))
            if not ok and _ancestry_blocking(reason):
                violations.append(
                    reason or "Bead requires >= 2 ancestor epics (L0 -> L1 -> task)."
                )

    if violations:
        record_gate_hook_event(
            hook_name="stop-gate",
            status="failed",
            workspace_path=repo_root,
            exit_code=1,
            detail=" ".join(violations),
        )
        return {"decision": "continue", "reason": " ".join(violations)}
    return {"decision": "allow"}


def main() -> int:
    """Read Stop payload from stdin and emit decision JSON."""
    emit_json(evaluate_stop(read_hook_input(), REPO_ROOT))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
