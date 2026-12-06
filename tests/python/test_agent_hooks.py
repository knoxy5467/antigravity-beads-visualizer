"""Unit tests for Antigravity SDLC hooks in .agents/hooks/."""

from __future__ import annotations

import sys
from pathlib import Path

HOOKS_DIR = Path(__file__).resolve().parents[2] / ".agents" / "hooks"
if str(HOOKS_DIR) not in sys.path:
    sys.path.insert(0, str(HOOKS_DIR))

from pre_tool_gate import evaluate_pre_tool  # noqa: E402
from stop_gate import evaluate_stop  # noqa: E402


def test_pre_tool_gate_blocks_bd_edit_and_untagged_commits(tmp_path: Path) -> None:
    """Verify PreToolUse blocks bd edit, unsafe bd doctor, and untagged git commit."""
    res_edit = evaluate_pre_tool(
        {"toolCall": {"name": "run_command", "args": {"CommandLine": "bd edit bv-1"}}},
        repo_root=tmp_path,
    )
    assert res_edit["decision"] == "deny"

    res_doc = evaluate_pre_tool(
        {"toolCall": {"name": "run_command", "args": {"CommandLine": "bd doctor --fix"}}},
        repo_root=tmp_path,
    )
    assert res_doc["decision"] == "deny"

    res_commit = evaluate_pre_tool(
        {"toolCall": {"name": "run_command", "args": {"CommandLine": 'git commit -m "wip"'}}},
        repo_root=tmp_path,
    )
    assert res_commit["decision"] == "deny"


def test_pre_tool_gate_blocks_new_src_file_without_scry_entry(tmp_path: Path) -> None:
    """Verify new files under src/, tools/, or docs/ require @scry.entry."""
    (tmp_path / "src").mkdir()
    target = tmp_path / "src" / "new_mod.ts"
    res = evaluate_pre_tool(
        {
            "toolCall": {
                "name": "write_file",
                "args": {"Path": str(target), "Content": "export const f = (): number => 1;\n"},
            }
        },
        repo_root=tmp_path,
    )
    assert res["decision"] == "deny"
    assert "scry.entry" in res["reason"]


def test_stop_gate_allows_when_continuation_active(tmp_path: Path) -> None:
    """Verify Stop hook does not loop when continuationActive is true."""
    res = evaluate_stop(
        {"terminationReason": "NO_TOOL_CALL", "continuationActive": True},
        repo_root=tmp_path,
    )
    assert res["decision"] == "allow"


def test_pre_tool_gate_enforces_typescript_for_project_dirs(tmp_path: Path) -> None:
    """Verify project directories reject .py, .js, and .mjs files."""
    (tmp_path / "src").mkdir()
    for bad_name in ("app.py", "app.js", "app.mjs"):
        target = tmp_path / "src" / bad_name
        res = evaluate_pre_tool(
            {
                "toolCall": {
                    "name": "write_file",
                    "args": {"Path": str(target), "Content": "// @scry.entry\n// @scry.entry.end\n"},
                }
            },
            repo_root=tmp_path,
        )
        assert res["decision"] == "deny"
        assert "TypeScript" in res["reason"]


def test_get_in_progress_beads_uses_fresh_cache(tmp_path: Path) -> None:
    """Verify get_in_progress_beads reads active beads from fresh cache."""
    import json
    import time

    from _common import get_in_progress_beads

    beads_dir = tmp_path / ".beads"
    beads_dir.mkdir()
    cache_file = beads_dir / ".hook_active_cache.json"
    cache_file.write_text(
        json.dumps({"ts": time.time(), "active": [{"id": "bv-cached-1"}]}),
        encoding="utf-8",
    )
    ok, active, err = get_in_progress_beads(tmp_path)
    assert ok is True
    assert err == ""
    assert active[0]["id"] == "bv-cached-1"


def test_record_gate_hook_event_and_session_liveness(tmp_path: Path, monkeypatch) -> None:
    """Verify hook event telemetry writes hook-events.jsonl and session_start reads liveness."""
    import json

    from _common import read_sidecar_liveness, record_gate_hook_event

    monkeypatch.setenv("BEADS_PLUGIN_DATA", str(tmp_path))
    record_gate_hook_event(
        hook_name="pre-push",
        status="failed",
        workspace_path=str(tmp_path),
        gate_id="bv-gate-ci",
        exit_code=1,
        detail="CI check failed.",
    )
    events_file = tmp_path / "hook-events.jsonl"
    assert events_file.is_file()
    lines = [json.loads(line) for line in events_file.read_text(encoding="utf-8").splitlines() if line.strip()]
    assert len(lines) == 1
    assert lines[0]["hookName"] == "pre-push"
    assert lines[0]["status"] == "failed"
    assert lines[0]["gateId"] == "bv-gate-ci"

    (tmp_path / "state.json").write_text(
        json.dumps({"updatedAt": "2026-11-27T00:00:00Z", "daemonPid": 9876}),
        encoding="utf-8",
    )
    liveness = read_sidecar_liveness()
    assert liveness["daemonPid"] == 9876


def test_stop_gate_requires_playwright_e2e_when_ui_files_dirty(tmp_path: Path, monkeypatch) -> None:
    """Verify Stop hook requires tests/e2e/ changes when src/ui/ files are modified."""
    import stop_gate

    monkeypatch.setattr(stop_gate, "get_staged_files", lambda _root: [])
    monkeypatch.setattr(stop_gate, "get_git_status_porcelain", lambda _root: [" M src/ui/styles.css"])
    monkeypatch.setattr(
        stop_gate,
        "get_in_progress_beads",
        lambda _root, **_kwargs: (
            True,
            [
                {
                    "id": "bv-1",
                    "notes": "COMPLETED: x | IN PROGRESS: y | NEXT: z | BLOCKERS: none | KEY DECISION: a",
                }
            ],
            "",
        ),
    )
    monkeypatch.setattr(stop_gate, "record_gate_hook_event", lambda **_kwargs: None)

    res_block = evaluate_stop({"terminationReason": "NO_TOOL_CALL"}, repo_root=tmp_path)
    assert res_block["decision"] == "continue"
    assert "tests/e2e/" in res_block["reason"]

    monkeypatch.setattr(
        stop_gate,
        "get_git_status_porcelain",
        lambda _root: [" M src/ui/styles.css", " M tests/e2e/visualizer.spec.ts"],
    )
    res_allow = evaluate_stop({"terminationReason": "NO_TOOL_CALL"}, repo_root=tmp_path)
    assert res_allow["decision"] == "allow"


def test_get_in_progress_beads_bypass_cache_clears_stale_cache(tmp_path: Path, monkeypatch) -> None:
    """Verify use_cache=False queries live bd state and removes stale cache when empty."""
    import json
    import time

    import _common

    beads_dir = tmp_path / ".beads"
    beads_dir.mkdir()
    cache_file = beads_dir / ".hook_active_cache.json"
    cache_file.write_text(
        json.dumps({"ts": time.time(), "active": [{"id": "bv-old"}]}),
        encoding="utf-8",
    )
    monkeypatch.setattr(_common, "run_bd", lambda _args, cwd=tmp_path: (0, "[]", ""))

    ok, active, _err = _common.get_in_progress_beads(tmp_path, use_cache=False)
    assert ok is True
    assert active == []
    assert not cache_file.exists()


def test_stop_gate_queries_live_beads_ignoring_stale_cache(tmp_path: Path, monkeypatch) -> None:
    """Verify stop_gate ignores stale .hook_active_cache.json when live beads are empty."""
    import json
    import time

    import _common
    import stop_gate

    beads_dir = tmp_path / ".beads"
    beads_dir.mkdir()
    cache_file = beads_dir / ".hook_active_cache.json"
    cache_file.write_text(
        json.dumps({"ts": time.time(), "active": [{"id": "bv-old", "notes": ""}]}),
        encoding="utf-8",
    )
    monkeypatch.setattr(stop_gate, "get_staged_files", lambda _root: [])
    monkeypatch.setattr(stop_gate, "get_git_status_porcelain", lambda _root: ["?? notes.pdf"])
    monkeypatch.setattr(_common, "run_bd", lambda _args, cwd=tmp_path: (0, "[]", ""))

    res = evaluate_stop({"terminationReason": "NO_TOOL_CALL"}, repo_root=tmp_path)
    assert res["decision"] == "allow"


def test_post_tool_review_records_flash_lite_launch_and_verifies_transcript(
    tmp_path: Path, monkeypatch
) -> None:
    """Verify post_tool_review records flash_lite launches and signs PASS verdicts from transcript."""
    import json

    import post_tool_review

    from tools.attestation import load_attestation, save_attestation, verify_local_hmac

    monkeypatch.setenv("BEADS_PLUGIN_DATA", str(tmp_path / "plugin_data"))
    monkeypatch.setattr(
        post_tool_review,
        "get_in_progress_beads",
        lambda _root, **_kwargs: (True, [{"id": "bv-c63"}], ""),
    )

    # 1. Record valid flash_lite reviewer launch
    res_launch = post_tool_review.handle_post_review(
        {
            "hookEventName": "PostToolUse",
            "toolCall": {
                "name": "invoke_subagent",
                "args": {
                    "TypeName": "hydrogen-reviewer",
                    "Role": "Hydrogen Code Reviewer",
                    "Model": "flash_lite",
                },
            },
        },
        repo_root=tmp_path,
    )
    assert res_launch == {}
    launches = (tmp_path / "plugin_data" / "hydrogen-launches.jsonl").read_text(encoding="utf-8")
    assert "flash_lite" in launches

    # 2. Auto-verify host-delivered PASS verdict on PostInvocation
    save_attestation(
        tmp_path,
        "bv-c63",
        {
            "schema_version": 1,
            "bead_id": "bv-c63",
            "implementation": {
                "transport": "opencode-acp",
                "model_id": "opencode/deepseek-v4.1-flash-free",
                "session_id": "sess-1",
                "file_hashes": {},
                "tree_sha256": "tree-xyz",
            },
        },
    )
    transcript = tmp_path / "transcript.jsonl"
    transcript.write_text(
        "\n".join(
            [
                json.dumps(
                    {
                        "type": "tool_call",
                        "name": "invoke_subagent",
                        "args": {
                            "TypeName": "hydrogen-reviewer",
                            "Role": "Hydrogen Code Reviewer",
                            "Model": "flash_lite",
                        },
                        "result": {"conversationId": "conv-h2"},
                    }
                ),
                json.dumps(
                    {
                        "type": "message",
                        "sender": "conv-h2",
                        "content": json.dumps(
                            {
                                "verdict": "PASS",
                                "bead_id": "bv-c63",
                                "tree_sha256": "tree-xyz",
                                "findings": [],
                            }
                        ),
                    }
                ),
            ]
        )
        + "\n",
        encoding="utf-8",
    )

    res_inv = post_tool_review.handle_post_review(
        {"hookEventName": "PostInvocation", "transcriptPath": str(transcript)},
        repo_root=tmp_path,
    )
    assert res_inv == {}
    att = load_attestation(tmp_path, "bv-c63")
    assert att is not None
    assert att["review"]["reviewer_model"] == "flash_lite"
    assert att["review"]["verdict"] == "PASS"
    assert att["review"]["subagent_conversation_id"] == "conv-h2"
    ok_hmac, _ = verify_local_hmac("bv-c63", att)
    assert ok_hmac is True


def test_pre_tool_gate_blocks_direct_protected_edits_and_mcp_apply_edits(tmp_path: Path, monkeypatch) -> None:
    """Verify PreToolUse denies direct Antigravity edits and batch apply_edits on protected paths."""
    import pre_tool_gate

    monkeypatch.setattr(
        pre_tool_gate,
        "get_in_progress_beads",
        lambda _root, **_kw: (True, [{"id": "bv-ie1"}], ""),
    )
    monkeypatch.setattr(pre_tool_gate, "has_multi_level_epic", lambda _root, _id: (True, "ok"))

    (tmp_path / "src").mkdir()
    target_src = tmp_path / "src" / "app.ts"
    target_src.write_text("// @scry.entry\n// @scry.entry.end\nexport const x = 1;\n", encoding="utf-8")

    res_edit = evaluate_pre_tool(
        {"toolCall": {"name": "edit_file", "args": {"Path": str(target_src), "Replacement": "export const x = 2;"}}},
        repo_root=tmp_path,
    )
    assert res_edit["decision"] == "deny"

    res_mcp = evaluate_pre_tool(
        {
            "toolCall": {
                "name": "mcp_agy-fast_fast_apply_edits",
                "args": {"edits": [{"path": "tools/sdlc_gate.py", "hunks": []}]},
            }
        },
        repo_root=tmp_path,
    )
    assert res_mcp["decision"] == "deny"

    res_lazy = evaluate_pre_tool(
        {
            "toolCall": {
                "name": "call_mcp_tool",
                "args": {
                    "ServerName": "agy-fast_fast",
                    "ToolName": "apply_edits",
                    "Arguments": {"edits": [{"path": ".beads/attestations/bv-ie1.json", "hunks": []}]},
                },
            }
        },
        repo_root=tmp_path,
    )
    assert res_lazy["decision"] == "deny"


def test_pre_tool_gate_blocks_shell_bypasses_and_adhoc_memory_files(tmp_path: Path, monkeypatch) -> None:
    """Verify PreToolUse blocks --no-verify, hooksPath changes, protected shell writes, and MEMORY.md."""
    import pre_tool_gate

    monkeypatch.setattr(
        pre_tool_gate,
        "get_in_progress_beads",
        lambda _root, **_kw: (True, [{"id": "bv-ie1"}], ""),
    )
    monkeypatch.setattr(pre_tool_gate, "has_multi_level_epic", lambda _root, _id: (True, "ok"))

    for bad_cmd in (
        'git commit --no-verify -m "Beads-Issue: bv-ie1"',
        'git commit -n -m "Beads-Issue: bv-ie1"',
        "git push --no-verify origin bead/bv-ie1",
        "git config core.hooksPath /tmp/empty",
        'git -c core.hooksPath=/tmp/empty commit -m "Beads-Issue: bv-ie1"',
        'Set-Content -Path "src/app.ts" -Value "x"',
        'echo "x" > tools/sdlc_gate.py',
    ):
        res = evaluate_pre_tool(
            {"toolCall": {"name": "run_command", "args": {"CommandLine": bad_cmd}}},
            repo_root=tmp_path,
        )
        assert res["decision"] == "deny", f"Expected deny for: {bad_cmd}"

    res_mem = evaluate_pre_tool(
        {"toolCall": {"name": "write_file", "args": {"Path": str(tmp_path / "MEMORY.md"), "Content": "# notes"}}},
        repo_root=tmp_path,
    )
    assert res_mem["decision"] == "deny"
    assert "scry" in res_mem["reason"].lower()


def test_pre_tool_gate_requires_multi_level_epic_and_flash_lite_reviewer(
    tmp_path: Path, monkeypatch
) -> None:
    """Verify PreToolUse enforces >=2 ancestor epics and flash_lite for reviewer subagents."""
    import pre_tool_gate

    res_bad_model = evaluate_pre_tool(
        {
            "toolCall": {
                "name": "invoke_subagent",
                "args": {"TypeName": "research", "Role": "Hydrogen Code Reviewer", "Model": "flash"},
            }
        },
        repo_root=tmp_path,
    )
    assert res_bad_model["decision"] == "deny"
    assert "flash_lite" in res_bad_model["reason"]

    res_good_model = evaluate_pre_tool(
        {
            "toolCall": {
                "name": "invoke_subagent",
                "args": {"TypeName": "research", "Role": "Hydrogen Code Reviewer", "Model": "flash_lite"},
            }
        },
        repo_root=tmp_path,
    )
    assert res_good_model["decision"] == "allow"

    monkeypatch.setattr(
        pre_tool_gate,
        "get_in_progress_beads",
        lambda _root, **_kw: (True, [{"id": "bv-flat"}], ""),
    )
    monkeypatch.setattr(
        pre_tool_gate,
        "has_multi_level_epic",
        lambda _root, _id: (False, "Bead bv-flat requires >= 2 ancestor epics."),
    )
    (tmp_path / "tests" / "unit").mkdir(parents=True)
    res_flat = evaluate_pre_tool(
        {
            "toolCall": {
                "name": "write_file",
                "args": {"Path": str(tmp_path / "tests" / "unit" / "x.test.ts"), "Content": "test\n"},
            }
        },
        repo_root=tmp_path,
    )
    assert res_flat["decision"] == "deny"
    assert "epic" in res_flat["reason"].lower()
