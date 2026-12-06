# @scry.entry
# id: hooks.common~784f8bd0
# kind: code
# summary: >-
#   Shared helpers for Antigravity SDLC hooks: hook IO, Beads/Scry CLI access, path guards, and epic ancestry.
#   Also: hooks, common, beads, scry, epic, ancestry
# status: active
# weight: 0.85
# tags: ["topic:workflow", "workflow", "scope:hooks", "hooks", "beads", "scry"]
# rationale: >-
#   Centralizes hook plumbing and the unbypassable L0 -> L1 -> task epic ancestry check.
# applies: importing shared hook helpers, validating multi-level epic hierarchy
# seeded_questions:
#   - "How do Antigravity hooks share Beads and Scry helpers?"
# extras:
#   code_hash: 1190a841e88c8c8a
# @scry.entry.end
"""Shared helpers for Antigravity SDLC hooks."""

from __future__ import annotations

import json
import os
import shutil
import subprocess
import sys
from pathlib import Path
from typing import Any

REPO_ROOT = Path(__file__).resolve().parents[2]

EXEMPT_PREFIXES = (
    ".gemini/",
    "brain/",
    "artifacts/",
    ".beads/",
    "agent/drivers/",
    ".pytest_cache/",
    ".ruff_cache/",
    ".venv/",
    "venv/",
    "node_modules/",
    "test-results/",
    "playwright-report/",
)


def read_hook_input() -> dict[str, Any]:
    """Read JSON hook payload from stdin safely."""
    try:
        if sys.stdin is None or sys.stdin.isatty():
            return {}
        raw = sys.stdin.read()
    except OSError:
        return {}
    if not raw or not raw.strip():
        return {}
    try:
        data = json.loads(raw)
    except json.JSONDecodeError:
        return {}
    return data if isinstance(data, dict) else {}


def emit_json(payload: dict[str, Any]) -> None:
    """Write compact JSON hook output to stdout."""
    sys.stdout.write(json.dumps(payload, ensure_ascii=True) + "\n")
    sys.stdout.flush()


def find_bd_executable() -> str | None:
    """Locate the Beads CLI executable on PATH or the default Windows folder."""
    found = shutil.which("bd")
    if found:
        return found
    cand = Path.home() / "AppData" / "Local" / "Programs" / "bd" / "bd.exe"
    return str(cand) if cand.is_file() else None


def find_scry_executable() -> str | None:
    """Locate the Scry CLI executable on PATH."""
    return shutil.which("scry")


def run_bd(args: list[str], cwd: Path = REPO_ROOT, timeout: int = 20) -> tuple[int, str, str]:
    """Run one Beads CLI command and return exit code, stdout, and stderr."""
    bd_exe = find_bd_executable()
    if not bd_exe:
        return 127, "", "bd executable not found"
    try:
        proc = subprocess.run(
            [bd_exe, *args],
            cwd=str(cwd),
            capture_output=True,
            text=True,
            timeout=timeout,
            check=False,
        )
    except (OSError, subprocess.TimeoutExpired) as exc:
        return 1, "", str(exc)
    return proc.returncode, proc.stdout, proc.stderr


def _parse_issues(raw: str) -> list[dict[str, Any]]:
    """Parse JSON list or object output from bd CLI."""
    if not raw.strip():
        return []
    try:
        parsed = json.loads(raw)
    except json.JSONDecodeError:
        return []
    if isinstance(parsed, list):
        return [i for i in parsed if isinstance(i, dict)]
    if isinstance(parsed, dict) and isinstance(parsed.get("issues"), list):
        return [i for i in parsed["issues"] if isinstance(i, dict)]
    if isinstance(parsed, dict):
        return [parsed]
    return []


def get_in_progress_beads(
    cwd: Path = REPO_ROOT,
    use_cache: bool = True,
) -> tuple[bool, list[dict[str, Any]], str]:
    """Return reachability, active in-progress beads, and error text."""
    import time

    cache_file = cwd / ".beads" / ".hook_active_cache.json"
    if use_cache and cache_file.is_file():
        try:
            cached = json.loads(cache_file.read_text(encoding="utf-8"))
            if time.time() - float(cached.get("ts", 0)) < 1800 and cached.get("active"):
                return True, cached["active"], ""
        except (OSError, ValueError, json.JSONDecodeError):
            pass
    code, stdout, stderr = run_bd(["list", "--status", "in_progress", "--readonly", "--json"], cwd=cwd)
    if code != 0:
        return False, [], f"{stdout}\n{stderr}".strip()
    active = _parse_issues(stdout)
    if (cwd / ".beads").is_dir():
        try:
            if active:
                cache_file.write_text(json.dumps({"ts": time.time(), "active": active}), encoding="utf-8")
            else:
                cache_file.unlink(missing_ok=True)
        except OSError:
            pass
    return True, active, ""


def _parent_id(issue: dict[str, Any]) -> str:
    """Return the parent Bead id from a `bd show --json` issue record."""
    parent = str(issue.get("parent") or "").strip()
    if parent:
        return parent
    for dep in issue.get("dependencies") or []:
        if isinstance(dep, dict) and str(dep.get("dependency_type") or "") == "parent-child":
            dep_id = str(dep.get("id") or "").strip()
            if dep_id:
                return dep_id
    return ""


def has_multi_level_epic(repo_root: Path, bead_id: str) -> tuple[bool, str]:
    """Return True when bead_id has at least two ancestor epic Beads (L0 -> L1 -> task)."""
    current = bead_id.strip()
    if not current:
        return False, "A Bead id is required to check epic ancestry."
    cache: dict[str, dict[str, Any]] = {}
    epic_ancestors: list[str] = []
    seen: set[str] = set()
    for _depth in range(8):
        if not current or current in seen:
            break
        seen.add(current)
        issue = cache.get(current)
        if issue is None:
            code, stdout, stderr = run_bd(["show", current, "--json"], cwd=repo_root)
            if code != 0:
                detail = (stderr or stdout).strip()[:160]
                return False, f"Unable to read Bead {current} ancestry: {detail}"
            parsed = _parse_issues(stdout)
            if not parsed:
                return False, f"Bead {current} not found; requires >= 2 ancestor epics."
            issue = parsed[0]
            cache[current] = issue
        parent = _parent_id(issue)
        if not parent:
            break
        parent_issue = cache.get(parent)
        if parent_issue is None:
            code, stdout, stderr = run_bd(["show", parent, "--json"], cwd=repo_root)
            if code != 0:
                detail = (stderr or stdout).strip()[:160]
                return False, f"Unable to read Bead {parent} ancestry: {detail}"
            parsed = _parse_issues(stdout)
            if not parsed:
                break
            parent_issue = parsed[0]
            cache[parent] = parent_issue
        issue_type = str(parent_issue.get("issue_type") or parent_issue.get("type") or "").lower()
        if issue_type == "epic":
            epic_ancestors.append(parent)
        current = parent
    if len(epic_ancestors) >= 2:
        return True, f"{bead_id} has {len(epic_ancestors)} ancestor epics: {', '.join(epic_ancestors)}."
    return False, f"Bead {bead_id} requires >= 2 ancestor epics (found {len(epic_ancestors)})."


def get_ready_count(cwd: Path = REPO_ROOT) -> int | None:
    """Return count of unblocked ready beads, or None if unreachable."""
    code, stdout, _err = run_bd(["ready", "--json"], cwd=cwd)
    return len(_parse_issues(stdout)) if code == 0 else None


def has_beads_workspace(cwd: Path = REPO_ROOT) -> bool:
    """Return True when cwd contains .beads or a linked Git worktree."""
    return (cwd / ".beads").exists() or (cwd / ".git").is_file()


def extract_target_path(tool_args: dict[str, Any]) -> str:
    """Extract target file path from tool call arguments."""
    for key in ("Path", "TargetFile", "path", "file_path"):
        val = tool_args.get(key)
        if isinstance(val, str) and val.strip():
            return val.strip()
    return ""


def extract_written_content(tool_args: dict[str, Any]) -> str:
    """Extract written or replacement content from tool call arguments."""
    for key in ("Content", "CodeContent", "Replacement", "ReplacementContent"):
        val = tool_args.get(key)
        if isinstance(val, str) and val:
            return val
    return ""


def relative_repo_posix(target_path: str, repo_root: Path = REPO_ROOT) -> str | None:
    """Return forward-slash path relative to repo_root, or None if outside."""
    if not target_path:
        return None
    root_norm = Path(os.path.normcase(str(repo_root.resolve())))
    raw = Path(target_path)
    resolved = raw.resolve() if raw.is_absolute() else (repo_root / raw).resolve()
    target_norm = Path(os.path.normcase(str(resolved)))
    try:
        rel = target_norm.relative_to(root_norm)
    except ValueError:
        return None
    return rel.as_posix()


def is_exempt_path(target_path: str, repo_root: Path = REPO_ROOT) -> bool:
    """Return True when target_path is outside repo_root or matches exempt prefixes."""
    rel = relative_repo_posix(target_path, repo_root=repo_root)
    if rel is None:
        return True
    lowered = rel.lower()
    return any(lowered.startswith(prefix) for prefix in EXEMPT_PREFIXES)


def get_git_status_porcelain(cwd: Path = REPO_ROOT) -> list[str]:
    """Return porcelain lines from git status."""
    try:
        proc = subprocess.run(
            ["git", "status", "--porcelain"],
            cwd=str(cwd),
            capture_output=True,
            text=True,
            timeout=8,
            check=False,
        )
    except (OSError, subprocess.TimeoutExpired):
        return []
    return [ln for ln in proc.stdout.splitlines() if ln.strip()] if proc.returncode == 0 else []


def get_staged_files(cwd: Path = REPO_ROOT) -> list[str]:
    """Return staged file paths from git diff --cached --name-only."""
    try:
        proc = subprocess.run(
            ["git", "diff", "--cached", "--name-only"],
            cwd=str(cwd),
            capture_output=True,
            text=True,
            timeout=8,
            check=False,
        )
    except (OSError, subprocess.TimeoutExpired):
        return []
    if proc.returncode != 0:
        return []
    return [ln.strip().replace("\\", "/") for ln in proc.stdout.splitlines() if ln.strip()]


def resolve_sidecar_data_dir() -> Path:
    """Resolve the persistent plugin data directory for the Beads Gatekeeper sidecar."""
    override = os.environ.get("BEADS_PLUGIN_DATA") or os.environ.get("PLUGIN_DATA")
    if override and override.strip():
        return Path(override.strip()).resolve()
    return Path.home() / ".gemini" / "antigravity" / "plugin_data" / "beads-visualizer"


def record_gate_hook_event(
    hook_name: str,
    status: str,
    workspace_path: str | Path,
    gate_id: str | None = None,
    bead_id: str | None = None,
    exit_code: int | None = None,
    detail: str = "",
) -> None:
    """Append one gate hook telemetry event to hook-events.jsonl."""
    import uuid
    from datetime import datetime, timezone

    try:
        data_dir = resolve_sidecar_data_dir()
        data_dir.mkdir(parents=True, exist_ok=True)
        payload: dict[str, Any] = {
            "id": f"hk-{uuid.uuid4().hex[:10]}",
            "hookName": hook_name,
            "workspacePath": str(Path(workspace_path).resolve()),
            "status": status,
            "timestamp": datetime.now(timezone.utc).isoformat().replace("+00:00", "Z"),
        }
        if gate_id:
            payload["gateId"] = gate_id
        if bead_id:
            payload["beadId"] = bead_id
        if exit_code is not None:
            payload["exitCode"] = int(exit_code)
        if detail:
            payload["detail"] = detail[:500]
        events_file = data_dir / "hook-events.jsonl"
        with events_file.open("a", encoding="utf-8") as handle:
            handle.write(json.dumps(payload, ensure_ascii=True) + "\n")
    except OSError:
        return


def read_sidecar_liveness() -> dict[str, Any]:
    """Read sidecar daemonPid and updatedAt from state.json."""
    state_file = resolve_sidecar_data_dir() / "state.json"
    if not state_file.is_file():
        return {}
    try:
        data = json.loads(state_file.read_text(encoding="utf-8"))
        return data if isinstance(data, dict) else {}
    except (OSError, json.JSONDecodeError):
        return {}
