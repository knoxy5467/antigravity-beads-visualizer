"""Tests for tools.sync_installed_plugin."""

from __future__ import annotations

from pathlib import Path
from unittest.mock import MagicMock

from tools import sync_installed_plugin


def test_sync_skips_when_disabled_by_env(monkeypatch, tmp_path: Path) -> None:
    monkeypatch.setenv("BEADS_AUTO_SYNC_PLUGIN", "0")
    result = sync_installed_plugin.sync_plugin(repo_root=tmp_path, on_main_only=False)
    assert result["ok"] is True
    assert result["skipped"] is True
    assert "BEADS_AUTO_SYNC_PLUGIN=0" in result["reason"]


def test_sync_skips_off_main_branch_when_on_main_only(monkeypatch, tmp_path: Path) -> None:
    monkeypatch.delenv("BEADS_AUTO_SYNC_PLUGIN", raising=False)
    monkeypatch.setattr(sync_installed_plugin, "current_git_branch", lambda _root: "feat/topic")
    result = sync_installed_plugin.sync_plugin(repo_root=tmp_path, on_main_only=True)
    assert result["ok"] is True
    assert result["skipped"] is True
    assert "feat/topic" in result["reason"]


def test_sync_runs_typecheck_unit_and_install_on_main(monkeypatch, tmp_path: Path) -> None:
    monkeypatch.delenv("BEADS_AUTO_SYNC_PLUGIN", raising=False)
    monkeypatch.setattr(sync_installed_plugin, "current_git_branch", lambda _root: "main")
    calls: list[list[str]] = []

    def fake_run(cmd: list[str], cwd: Path) -> tuple[bool, str]:
        calls.append(cmd)
        return True, "ok"

    monkeypatch.setattr(sync_installed_plugin, "run_npm_step", fake_run)
    result = sync_installed_plugin.sync_plugin(
        repo_root=tmp_path,
        on_main_only=True,
        skip_tests=False,
        target_dir=tmp_path / "plugin-out",
    )
    assert result["ok"] is True
    assert result["skipped"] is False
    assert [c[:3] for c in calls] == [
        ["npm", "run", "typecheck"],
        ["npm", "run", "test:unit"],
        ["npm", "run", "install:plugin"],
    ]
    assert isinstance(MagicMock(), MagicMock)
