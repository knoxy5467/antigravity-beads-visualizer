# @scry.entry
# id: tools.sync-installed-plugin~9d4a21c8
# kind: code
# summary: >-
#   Synchronize the installed Antigravity Beads Visualizer plugin after a verified merge to main.
#   Also: sync_installed_plugin, post-merge, hook, install-plugin, alpha
# status: active
# weight: 0.75
# tags: ["topic:workflow", "workflow", "scope:tools", "tools", "plugin"]
# rationale: >-
#   Prevents stale plugin bundles in ~/.gemini/config/plugins/beads-visualizer after verified merges.
# applies: syncing installed plugin, running post-merge plugin build, checking branch guard
# seeded_questions:
#   - "How does sync_installed_plugin.py keep the installed Antigravity plugin up to date?"
#   - "tools.sync_installed_plugin sync_plugin"
# extras:
#   code_hash: 42063e1d07dd1b8b
# @scry.entry.end
"""Synchronize the installed Antigravity Beads Visualizer plugin bundle."""

from __future__ import annotations

import argparse
import json
import os
import shutil
import subprocess
import sys
from pathlib import Path
from typing import Any

REPO_ROOT = Path(__file__).resolve().parents[1]


def current_git_branch(repo_root: Path) -> str:
    """Return the active Git branch name, or an empty string when detached."""
    proc = subprocess.run(  # noqa: S603 - fixed git rev-parse command
        ["git", "rev-parse", "--abbrev-ref", "HEAD"],  # noqa: S607
        cwd=str(repo_root),
        capture_output=True,
        text=True,
        check=False,
        timeout=15,
    )
    if proc.returncode != 0:
        return ""
    return proc.stdout.strip()


def run_npm_step(cmd: list[str], cwd: Path, env: dict[str, str] | None = None) -> tuple[bool, str]:
    """Run one npm command inside cwd and return (ok, combined_output)."""
    npm_exe = shutil.which("npm") or "npm"
    resolved_cmd = [npm_exe, *cmd[1:]] if cmd and cmd[0] == "npm" else cmd
    proc = subprocess.run(  # noqa: S603 - fixed npm command
        resolved_cmd,
        cwd=str(cwd),
        env=env,
        capture_output=True,
        text=True,
        encoding="utf-8",
        errors="replace",
        check=False,
        timeout=240,
    )
    output = "\n".join(part for part in (proc.stdout.strip(), proc.stderr.strip()) if part)
    return proc.returncode == 0, output


def sync_plugin(
    *,
    repo_root: Path = REPO_ROOT,
    on_main_only: bool = True,
    skip_tests: bool = False,
    force: bool = False,
    target_dir: Path | None = None,
) -> dict[str, Any]:
    """Verify and install the built plugin bundle into the local plugin directory."""
    if os.environ.get("BEADS_AUTO_SYNC_PLUGIN", "1").strip() == "0" and not force:
        return {
            "ok": True,
            "skipped": True,
            "reason": "Skipped because BEADS_AUTO_SYNC_PLUGIN=0 is set.",
        }

    branch = current_git_branch(repo_root)
    if on_main_only and not force and branch != "main":
        return {
            "ok": True,
            "skipped": True,
            "branch": branch,
            "reason": f"Skipped on branch '{branch}' because --on-main-only is active.",
        }

    steps: list[list[str]] = []
    if not skip_tests:
        steps.append(["npm", "run", "typecheck"])
        steps.append(["npm", "run", "test:unit"])
    install_cmd = ["npm", "run", "install:plugin"]
    if target_dir is not None:
        install_cmd.extend(["--", "--target", str(target_dir)])
    steps.append(install_cmd)

    results: list[dict[str, Any]] = []
    for cmd in steps:
        ok, output = run_npm_step(cmd, repo_root)
        results.append({"command": " ".join(cmd), "ok": ok, "output": output[-1000:]})
        if not ok:
            return {
                "ok": False,
                "skipped": False,
                "branch": branch,
                "steps": results,
            }

    return {
        "ok": True,
        "skipped": False,
        "branch": branch,
        "steps": results,
    }


def main(argv: list[str] | None = None) -> int:
    """CLI entrypoint for post-merge and manual plugin synchronization."""
    parser = argparse.ArgumentParser(description="Sync the installed Antigravity Beads Visualizer plugin.")
    parser.add_argument("--repo-root", default=str(REPO_ROOT))
    parser.add_argument("--on-main-only", action="store_true")
    parser.add_argument("--skip-tests", action="store_true")
    parser.add_argument("--force", action="store_true")
    parser.add_argument("--target", default=None)
    args = parser.parse_args(argv)

    target_dir = Path(args.target) if args.target else None
    result = sync_plugin(
        repo_root=Path(args.repo_root),
        on_main_only=args.on_main_only,
        skip_tests=args.skip_tests,
        force=args.force,
        target_dir=target_dir,
    )
    print(json.dumps(result, indent=2))
    return 0 if result["ok"] else 1


if __name__ == "__main__":
    sys.exit(main())
