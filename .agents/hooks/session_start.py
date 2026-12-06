# @scry.entry
# id: hooks.session-start~d6cf1699
# kind: code
# summary: >-
#   Antigravity SessionStart hook that primes Beads and Dolt status, sidecar liveness, and a
#   fresh Scry index before the first turn.
#   Also: session_start, hooks, beads, scry, priming
# status: active
# weight: 0.85
# tags: ["topic:workflow", "workflow", "scope:hooks", "hooks", "scry", "beads"]
# rationale: >-
#   Gives every new session current architecture context and compact SDLC status so agents do
#   not start from a stale Scry index.
# applies: handling SessionStart events, priming Beads and Scry context
# seeded_questions:
#   - "How does session_start.py keep the Scry index fresh at session start?"
# extras:
#   code_hash: 489e7526b6d14734
# @scry.entry.end
"""Antigravity SessionStart hook for Beads and Scry priming."""

from __future__ import annotations

import os
import shutil
import socket
import subprocess
import sys
from pathlib import Path

HOOKS_DIR = Path(__file__).resolve().parent
if str(HOOKS_DIR) not in sys.path:
    sys.path.insert(0, str(HOOKS_DIR))

from _common import (  # noqa: E402
    REPO_ROOT,
    emit_json,
    find_scry_executable,
    get_in_progress_beads,
    get_ready_count,
    has_beads_workspace,
    read_hook_input,
    read_sidecar_liveness,
    run_bd,
)


def _ensure_git_hooks_path(repo_root: Path = REPO_ROOT) -> None:
    """Set local Git core.hooksPath to .beads/hooks when present."""
    if not (repo_root / ".beads" / "hooks").is_dir():
        return
    git_exe = shutil.which("git")
    if not git_exe:
        return
    subprocess.run(
        [git_exe, "config", "core.hooksPath", ".beads/hooks"],
        cwd=str(repo_root),
        capture_output=True,
        text=True,
        timeout=5,
        check=False,
    )


def _refresh_scry_surface(repo_root: Path = REPO_ROOT) -> None:
    """Run `scry surface` so the Scry index is fresh at session start."""
    if not (repo_root / "agent" / "drivers").exists():
        return
    scry_exe = find_scry_executable()
    if not scry_exe:
        return
    env = dict(os.environ)
    env["PYTHONUTF8"] = "1"
    env["PYTHONIOENCODING"] = "utf-8"
    try:
        subprocess.run(
            [scry_exe, "surface"],
            cwd=str(repo_root),
            env=env,
            capture_output=True,
            text=True,
            timeout=15,
            check=False,
        )
    except (OSError, subprocess.TimeoutExpired):
        return


def _dolt_reachable(port: int = 3307) -> bool:
    """Return True when loopback Dolt SQL server accepts TCP connections."""
    try:
        with socket.create_connection(("127.0.0.1", port), timeout=1.0):
            return True
    except OSError:
        return False


def build_session_message(repo_root: Path = REPO_ROOT) -> str:
    """Build compact ASD-STE100 SDLC status message for SessionStart."""
    _ensure_git_hooks_path(repo_root)
    _refresh_scry_surface(repo_root)
    sync_txt = "local"
    if has_beads_workspace(repo_root):
        rc, _out, _err = run_bd(["dolt", "pull"], cwd=repo_root, timeout=8)
        sync_txt = "synced" if rc == 0 else "offline-local"

    reachable, active, _err = get_in_progress_beads(repo_root)
    ready_count = get_ready_count(repo_root) if reachable else None
    active_ids = ", ".join(str(b.get("id", "?")) for b in active[:4]) or "none"
    beads_txt = (
        f"Beads: active=[{active_ids}], ready={ready_count}, sync={sync_txt}."
        if reachable
        else "Beads: Dolt unreachable (start dolt sql-server on port 3307)."
    )
    dolt_txt = f"Dolt: 127.0.0.1:3307 ({'ok' if _dolt_reachable() else 'down'})."
    liveness = read_sidecar_liveness()
    daemon_pid = liveness.get("daemonPid")
    sidecar_txt = f"Sidecar: active (pid={daemon_pid})." if daemon_pid else "Sidecar: idle."
    scry_txt = "Scry: ready." if (repo_root / "agent" / "drivers").exists() else "Scry: run scry init."

    prime_file = repo_root / ".beads" / "PRIME.md"
    prime_txt = prime_file.read_text(encoding="utf-8").strip() if prime_file.is_file() else ""
    status = f"Status: {beads_txt} {dolt_txt} {sidecar_txt} {scry_txt}"
    return f"{prime_txt}\n{status}".strip()


def main() -> int:
    """Emit SessionStart systemMessage JSON."""
    _ = read_hook_input()
    msg = build_session_message(REPO_ROOT)
    emit_json({"injectSteps": [{"systemMessage": {"systemMessage": msg}}]} if msg else {})
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
