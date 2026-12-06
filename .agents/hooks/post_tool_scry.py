# @scry.entry
# id: hooks.post-tool-scry~79598855
# kind: code
# summary: >-
#   Antigravity PostToolUse hook that refreshes the Scry index after direct source/doc edits,
#   MCP batch apply_edits, and OpenCode ACP worker runs.
#   Also: post_tool_scry, hooks, scry, index, mcp, acp
# status: active
# weight: 0.85
# tags: ["topic:workflow", "workflow", "scope:hooks", "hooks", "scry", "index"]
# rationale: >-
#   Keeps code-attached Scry memory fresh after direct edits, MCP batch edits, and ACP worker
#   mutations so retrieval never reads a stale index.
# applies: handling PostToolUse file mutations, MCP apply_edits, and ACP worker run_command
# seeded_questions:
#   - "How does post_tool_scry.py refresh the Scry index after MCP batch edits or ACP worker runs?"
# extras:
#   code_hash: 1e829a351c70497e
# @scry.entry.end
"""Antigravity PostToolUse hook for Scry SQLite cache refresh."""

from __future__ import annotations

import os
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
    find_scry_executable,
    is_exempt_path,
    read_hook_input,
    relative_repo_posix,
)

MCP_APPLY_EDITS_TOOL = "mcp_agy-fast_fast_apply_edits"
RUN_COMMAND_TOOL = "run_command"
FILE_MUTATION_TOOLS = frozenset(
    {
        "write_file",
        "edit_file",
        "write_to_file",
        "replace_file_content",
        "multi_replace_file_content",
        MCP_APPLY_EDITS_TOOL,
    }
)
TRACKED_TOOLS = FILE_MUTATION_TOOLS | {RUN_COMMAND_TOOL}
INDEXED_SUFFIXES = frozenset({".py", ".js", ".mjs", ".ts", ".md"})
ACP_WORKER_RE = re.compile(r"opencode_acp_worker", re.IGNORECASE)


def _candidate_paths(tool_name: str, tool_args: dict[str, Any]) -> list[str]:
    """Return candidate file paths from a file mutation tool call."""
    if tool_name == MCP_APPLY_EDITS_TOOL:
        paths: list[str] = []
        edits = tool_args.get("edits")
        if isinstance(edits, list):
            for edit in edits:
                if isinstance(edit, dict):
                    path = extract_target_path(edit)
                    if path:
                        paths.append(path)
        return paths
    single = extract_target_path(tool_args)
    return [single] if single else []


def _acp_worker_ran(tool_name: str, tool_args: dict[str, Any]) -> bool:
    """Return True when a run_command invoked the OpenCode ACP worker."""
    if tool_name != RUN_COMMAND_TOOL:
        return False
    command = tool_args.get("CommandLine")
    if not isinstance(command, str):
        return False
    return bool(ACP_WORKER_RE.search(command))


def _has_indexed_target(tool_name: str, tool_args: dict[str, Any], repo_root: Path) -> bool:
    """Return True when the mutation touches an indexed, non-exempt source or doc."""
    for target_path in _candidate_paths(tool_name, tool_args):
        if is_exempt_path(target_path, repo_root=repo_root):
            continue
        rel_path = relative_repo_posix(target_path, repo_root=repo_root)
        if rel_path and Path(rel_path).suffix.lower() in INDEXED_SUFFIXES:
            return True
    return False


def handle_post_tool(payload: dict[str, Any], repo_root: Path = REPO_ROOT) -> dict[str, Any]:
    """Refresh the Scry SQLite index after indexed source, doc, or ACP worker edits."""
    tool_call = payload.get("toolCall")
    if not isinstance(tool_call, dict):
        return {}
    tool_name = str(tool_call.get("name", ""))
    if tool_name not in TRACKED_TOOLS:
        return {}
    tool_args = tool_call.get("args")
    if not isinstance(tool_args, dict):
        return {}

    if tool_name == RUN_COMMAND_TOOL:
        if not _acp_worker_ran(tool_name, tool_args):
            return {}
    elif not _has_indexed_target(tool_name, tool_args, repo_root):
        return {}

    if not (repo_root / "agent" / "drivers").exists():
        return {}
    scry_exe = find_scry_executable()
    if not scry_exe:
        return {}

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
            timeout=10,
            check=False,
        )
    except (OSError, subprocess.TimeoutExpired):
        return {}
    return {}


def main() -> int:
    """Read PostToolUse payload and emit an empty JSON object."""
    emit_json(handle_post_tool(read_hook_input(), REPO_ROOT))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
