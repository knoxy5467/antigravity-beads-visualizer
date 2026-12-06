# @scry.entry
# id: hooks.pre-tool-gate~2e5aa953
# kind: code
# summary: >-
#   Antigravity PreToolUse gate that blocks SDLC bypasses and enforces Beads multi-level epic ancestry, TypeScript-only
#   project files, Scry markers, protected-path isolation, and flash_lite reviewer selection.
#   Also: pre_tool_gate, hooks, beads, scry, tdd, attestation, protected-paths
# status: active
# weight: 0.95
# tags: ["topic:workflow", "workflow", "scope:hooks", "hooks", "gate", "beads", "scry", "tdd"]
# rationale: >-
#   Provides an unbypassable PreToolUse gate for all Antigravity tools (matcher .*), covering shell redirects,
#   hooksPath tampering, MCP batch edits, and L0 -> L1 -> task epic ancestry.
# applies: handling PreToolUse .* events, blocking SDLC bypass mutations
# seeded_questions:
#   - "How does pre_tool_gate.py block direct and MCP edits on protected paths?"
#   - "How does pre_tool_gate.py enforce multi-level epic ancestry and flash_lite reviewers?"
# extras:
#   code_hash: 640650b56387e4e7
# @scry.entry.end
"""Antigravity PreToolUse hook enforcing Beads tracking, Scry markers, and TDD."""

from __future__ import annotations

import re
import subprocess
import sys
from pathlib import Path
from typing import Any

HOOKS_DIR = Path(__file__).resolve().parent
if str(HOOKS_DIR) not in sys.path:
    sys.path.insert(0, str(HOOKS_DIR))

from _common import (  # noqa: E402
    REPO_ROOT,
    emit_json,
    extract_target_path,
    extract_written_content,
    get_in_progress_beads,
    has_multi_level_epic,
    is_exempt_path,
    read_hook_input,
    record_gate_hook_event,
    relative_repo_posix,
)

if str(REPO_ROOT) not in sys.path:
    sys.path.insert(0, str(REPO_ROOT))

from tools.attestation import is_protected_code_path  # noqa: E402

FILE_MUTATION_TOOLS = frozenset(
    {"write_file", "edit_file", "write_to_file", "replace_file_content", "multi_replace_file_content"}
)
NEW_FILE_TOOLS = frozenset({"write_file", "write_to_file"})
MCP_APPLY_EDITS_TOOL = "mcp_agy-fast_fast_apply_edits"
CALL_MCP_TOOL = "call_mcp_tool"
MCP_MUTATION_HINTS = ("apply_edits", "edit", "write")

SCRY_REQUIRED_PREFIXES = (
    "src/",
    "tools/",
    "docs/",
    "sidecars/",
    ".agents/hooks/",
    "specs/",
    "wiki/",
    ".agents/agents/",
)
SCRY_REQUIRED_SUFFIXES = frozenset({".py", ".js", ".mjs", ".ts", ".md"})
TS_ONLY_PREFIXES = ("src/", "sidecars/", "tests/unit/", "tests/e2e/")
FORBIDDEN_PROJECT_SUFFIXES = frozenset({".py", ".js", ".mjs"})

PROTECTED_DIR_PREFIXES = (
    "src/",
    "sidecars/",
    "tools/",
    ".agents/hooks/",
    ".beads/hooks/",
    ".beads/attestations/",
    ".github/workflows/",
)
PROTECTED_FILE_PATHS = (".agents/hooks.json",)
ADHOC_MEMORY_NAMES = frozenset({"memory.md", "todo.md", "notes.md", "context.md", "scratchpad.md"})

BD_EDIT_RE = re.compile(r"\bbd(?:\.exe)?\s+edit\b", re.IGNORECASE)
BD_DOCTOR_RE = re.compile(r"\bbd(?:\.exe)?\s+doctor\b", re.IGNORECASE)
GIT_COMMIT_RE = re.compile(r"\bgit(?:\.exe)?\s+commit\b", re.IGNORECASE)
GIT_PUSH_RE = re.compile(r"\bgit(?:\.exe)?\s+push\b", re.IGNORECASE)
GH_PR_CREATE_RE = re.compile(r"\bgh(?:\.exe)?\s+pr\s+create\b", re.IGNORECASE)
CORE_HOOKSPATH_RE = re.compile(r"core\.hooksPath", re.IGNORECASE)
NO_VERIFY_RE = re.compile(r"--no-verify\b", re.IGNORECASE)
COMMIT_DASH_N_RE = re.compile(r"(?:^|\s)-n(?:\s|$)")
BEADS_TRAILER_RE = re.compile(r"Beads-Issue:\s*[A-Za-z0-9][A-Za-z0-9._-]*")
PLACEHOLDER_SCRY_RE = re.compile(
    r"@scry\.(?:entry|bind|anchor)\b[^\n]*\b(?:TBD|TODO|PLACEHOLDER|FIXME|XXX)\b",
    re.IGNORECASE,
)
ALLOWED_SHELL_TOOLS_RE = re.compile(
    r"tools\.(?:opencode_acp_worker|attestation|scry_symbol_guard)"
    r"|\bpytest\b|\bruff\b|\bnpm\b|\bbd(?:\.exe)?\b|\bscry(?:\.exe)?\b",
    re.IGNORECASE,
)
SHELL_WRITE_RE = re.compile(
    r"\bSet-Content\b|\bOut-File\b|\bAdd-Content\b|\btee\b|\bcp\b|\bmv\b"
    r"|\bCopy-Item\b|\bMove-Item\b|\bgit\s+apply\b|\bpython(?:\.exe)?\s+-c\b"
    r"|\bnode(?:\.exe)?\s+-e\b|>>?",
    re.IGNORECASE,
)


def _allow() -> dict[str, Any]:
    return {"decision": "allow"}


def _deny(reason: str) -> dict[str, Any]:
    return {"decision": "deny", "reason": reason}


def _is_protected_rel(rel_path: str) -> bool:
    """Return True when a repo-relative path is protected from direct mutation."""
    rel = rel_path.replace("\\", "/").removeprefix("./")
    if rel in PROTECTED_FILE_PATHS:
        return True
    return any(rel.startswith(prefix) for prefix in PROTECTED_DIR_PREFIXES)


def _command_targets_protected(command_line: str) -> bool:
    """Return True when a shell command references a protected repo path."""
    normalized = command_line.replace("\\", "/")
    for prefix in (*PROTECTED_DIR_PREFIXES, *PROTECTED_FILE_PATHS):
        if prefix in normalized:
            return True
    return False


def _protected_files_changed_since_origin(repo_root: Path) -> list[str]:
    """Return protected files changed between the working tree and origin/main."""
    try:
        proc = subprocess.run(
            ["git", "diff", "--name-only", "origin/main"],
            cwd=str(repo_root),
            capture_output=True,
            text=True,
            timeout=10,
            check=False,
        )
    except (OSError, subprocess.TimeoutExpired):
        return []
    if proc.returncode != 0:
        return []
    changed: list[str] = []
    for line in proc.stdout.splitlines():
        rel = line.strip().replace("\\", "/").removeprefix("./")
        if rel and is_protected_code_path(rel):
            changed.append(rel)
    return changed


def _evaluate_push_attestation(repo_root: Path) -> dict[str, Any] | None:
    """Require a verified review attestation when pushing protected-file changes."""
    changed = _protected_files_changed_since_origin(repo_root)
    if not changed:
        return None
    reachable, active, _err = get_in_progress_beads(repo_root, use_cache=False)
    if not reachable:
        return _deny("Start the Dolt server on port 3307 and claim a bead before pushing.")
    if not active:
        return _deny("Claim an in_progress bead before pushing protected files.")
    try:
        from tools.attestation import verify_attestation
    except ImportError as exc:  # pragma: no cover - defensive
        return _deny(f"Attestation verifier is unavailable: {exc}")
    last_detail = "No verified attestation found for protected changes."
    for bead in active:
        if not isinstance(bead, dict):
            continue
        bead_id = str(bead.get("id") or "").strip()
        if not bead_id:
            continue
        result = verify_attestation(repo_root, bead_id, changed, require_review=True)
        if result.get("ok"):
            return None
        last_detail = str(result.get("detail") or last_detail)
    return _deny(f"Attestation verification failed: {last_detail}")


def _evaluate_command(command_line: str, repo_root: Path = REPO_ROOT) -> dict[str, Any]:
    """Validate shell commands against Beads SDLC rules."""
    if BD_EDIT_RE.search(command_line):
        return _deny("Do not run bd edit because it hangs agents. Use bd update flags.")
    if BD_DOCTOR_RE.search(command_line):
        if ("--fix" in command_line or "--clean" in command_line) and "--yes" not in command_line:
            return _deny("Pass --yes when you run bd doctor --fix or bd doctor --clean.")
    if (GIT_COMMIT_RE.search(command_line) or GIT_PUSH_RE.search(command_line)) and NO_VERIFY_RE.search(
        command_line
    ):
        return _deny("Do not bypass SDLC hooks with --no-verify on git commit or git push.")
    if GIT_COMMIT_RE.search(command_line) and COMMIT_DASH_N_RE.search(command_line):
        return _deny("Do not bypass SDLC hooks with git commit -n.")
    if CORE_HOOKSPATH_RE.search(command_line):
        return _deny("Do not tamper with core.hooksPath; SDLC hooks must stay active.")
    if (
        SHELL_WRITE_RE.search(command_line)
        and _command_targets_protected(command_line)
        and not ALLOWED_SHELL_TOOLS_RE.search(command_line)
    ):
        return _deny(
            "Shell redirects and file writes to protected paths are blocked; "
            "use the OpenCode ACP worker or tools.scry_symbol_guard."
        )
    if (
        GIT_COMMIT_RE.search(command_line)
        and "--no-edit" not in command_line
        and not BEADS_TRAILER_RE.search(command_line)
    ):
        return _deny("Include Beads-Issue: <id> in every git commit message.")
    if GIT_PUSH_RE.search(command_line) or GH_PR_CREATE_RE.search(command_line):
        push_res = _evaluate_push_attestation(repo_root)
        if push_res is not None:
            return push_res
    return _allow()


def _evaluate_subagent(tool_args: dict[str, Any]) -> dict[str, Any]:
    """Require the flash_lite model for reviewer and Hydrogen subagents."""
    role = str(tool_args.get("Role") or tool_args.get("role") or "")
    type_name = str(tool_args.get("TypeName") or tool_args.get("typeName") or "")
    combined = f"{role} {type_name}".lower()
    if "review" in combined or "hydrogen" in combined:
        model = str(tool_args.get("Model") or tool_args.get("model") or "").strip()
        if model != "flash_lite":
            return _deny("Reviewer and Hydrogen subagents must use Model == 'flash_lite'.")
    return _allow()


def _is_mcp_mutation(tool_name: str, tool_args: dict[str, Any]) -> bool:
    """Return True when the tool is an MCP batch edit/apply_edits mutation."""
    if "apply_edits" in tool_name.lower():
        return True
    if tool_name == CALL_MCP_TOOL:
        inner_name = str(tool_args.get("ToolName") or tool_args.get("toolName") or "").lower()
        return any(hint in inner_name for hint in MCP_MUTATION_HINTS)
    return False


def _is_file_mutation_tool(tool_name: str, tool_args: dict[str, Any]) -> bool:
    """Return True when the tool mutates repository files."""
    if tool_name in FILE_MUTATION_TOOLS:
        return True
    return _is_mcp_mutation(tool_name, tool_args)


def _collect_target_paths(tool_args: dict[str, Any]) -> list[str]:
    """Collect every target path from direct and MCP batch mutation arguments."""
    paths: list[str] = []

    def _add(value: Any) -> None:
        if isinstance(value, str) and value.strip():
            paths.append(value.strip())

    _add(extract_target_path(tool_args))
    inner = tool_args.get("Arguments")
    if isinstance(inner, dict):
        _add(extract_target_path(inner))

    edits = tool_args.get("edits")
    if not isinstance(edits, list) and isinstance(inner, dict):
        edits = inner.get("edits")
    if isinstance(edits, list):
        for item in edits:
            if isinstance(item, dict):
                _add(item.get("path") or item.get("Path") or item.get("file_path"))

    deduped: list[str] = []
    for path in paths:
        if path not in deduped:
            deduped.append(path)
    return deduped


def _needs_scry_entry(tool_name: str, tool_args: dict[str, Any], rel_path: str, repo_root: Path) -> bool:
    """Return True when creating a new file under a Scry-required directory."""
    if tool_name not in NEW_FILE_TOOLS or bool(tool_args.get("Append")):
        return False
    if not rel_path.startswith(SCRY_REQUIRED_PREFIXES):
        return False
    target = repo_root / rel_path
    if target.exists() or target.name == "__init__.py":
        return False
    return target.suffix.lower() in SCRY_REQUIRED_SUFFIXES


def evaluate_pre_tool(payload: dict[str, Any], repo_root: Path = REPO_ROOT) -> dict[str, Any]:
    """Evaluate a PreToolUse payload and return allow or deny."""
    tool_call = payload.get("toolCall")
    if not isinstance(tool_call, dict):
        return _allow()
    tool_name = str(tool_call.get("name", ""))
    tool_args = tool_call.get("args")
    if not isinstance(tool_args, dict):
        tool_args = {}

    if tool_name == "run_command":
        return _evaluate_command(str(tool_args.get("CommandLine", "")), repo_root=repo_root)
    if tool_name == "invoke_subagent":
        return _evaluate_subagent(tool_args)
    if not _is_file_mutation_tool(tool_name, tool_args):
        return _allow()

    content = extract_written_content(tool_args)
    if content and PLACEHOLDER_SCRY_RE.search(content):
        return _deny("Replace placeholder Scry IDs with a real ID from scry_mint.")

    target_paths = _collect_target_paths(tool_args)
    if not target_paths:
        return _allow()

    relevant = False
    for target_path in target_paths:
        rel_path = relative_repo_posix(target_path, repo_root=repo_root)
        if rel_path is None:
            continue
        if Path(rel_path).name.lower() in ADHOC_MEMORY_NAMES:
            return _deny("Use Scry for memory and Beads for tasks.")
        if rel_path.startswith(TS_ONLY_PREFIXES):
            if Path(rel_path).suffix.lower() in FORBIDDEN_PROJECT_SUFFIXES:
                return _deny(
                    "Project files under src/, sidecars/, tests/unit/, and tests/e2e/ "
                    "must use TypeScript (.ts). Python is for hooks only."
                )
        if _needs_scry_entry(tool_name, tool_args, rel_path, repo_root):
            if "@scry.entry" not in content:
                return _deny(
                    "Add a minted @scry.entry marker to new files under src/, tools/, docs/, "
                    "sidecars/, .agents/hooks/, specs/, wiki/, or .agents/agents/."
                )
        if _is_protected_rel(rel_path):
            return _deny(
                "Direct Antigravity mutations are blocked on protected paths; "
                "use the OpenCode ACP worker or tools.scry_symbol_guard."
            )
        if is_exempt_path(target_path, repo_root=repo_root):
            continue
        relevant = True

    if not relevant:
        return _allow()

    reachable, active, _err = get_in_progress_beads(repo_root)
    if not reachable:
        return _deny("Start the Dolt server on port 3307 and claim a bead before editing files.")
    if not active:
        return _deny("Claim an in_progress bead with bd update <id> --claim before editing files.")
    last_reason = ""
    for bead in active:
        if not isinstance(bead, dict):
            continue
        bead_id = str(bead.get("id") or "").strip()
        if not bead_id:
            continue
        ok, reason = has_multi_level_epic(repo_root, bead_id)
        if ok:
            return _allow()
        last_reason = reason
    return _deny(last_reason or "Bead requires >= 2 ancestor epics (L0 -> L1 -> task).")


def main() -> int:
    """Read PreToolUse payload from stdin and emit decision JSON."""
    res = evaluate_pre_tool(read_hook_input(), REPO_ROOT)
    if res.get("decision") == "deny":
        record_gate_hook_event(
            hook_name="pre-tool-gate",
            status="failed",
            workspace_path=REPO_ROOT,
            exit_code=1,
            detail=str(res.get("reason", "")),
        )
    emit_json(res)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
