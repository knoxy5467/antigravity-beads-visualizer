"""Unit tests for tools.sdlc_gate."""

from __future__ import annotations

from pathlib import Path

from tools.sdlc_gate import (
    check_language_policy,
    check_ui_pr_evidence,
    evaluate_tdd_gate,
    run_git_commit_msg,
    validate_scry_entry_content,
)


def test_validate_scry_entry_content_accepts_valid_python_and_js_markers() -> None:
    """Verify Python (#) and JS (//) @scry.entry blocks validate cleanly."""
    py_text = (
        "# @scry.entry\n"
        "# id: tools.sample~11111111\n"
        "# kind: code\n"
        "# summary: >-\n"
        "#   Sample helper module. Also: sample\n"
        "# status: active\n"
        "# @scry.entry.end\n"
    )
    js_text = (
        "// @scry.entry\n"
        "// id: src.sample~22222222\n"
        "// kind: code\n"
        "// summary: >-\n"
        "//   Sample JS module. Also: sample\n"
        "// status: active\n"
        "// @scry.entry.end\n"
    )
    assert validate_scry_entry_content(py_text, "tools/sample.py", require_entry=True) == []
    assert validate_scry_entry_content(js_text, "src/sample.mjs", require_entry=True) == []


def test_validate_scry_entry_content_rejects_missing_or_placeholder() -> None:
    """Verify missing or placeholder @scry.entry markers fail validation."""
    missing = "def hello():\n    return 'world'\n"
    placeholder = (
        "# @scry.entry\n# id: tools.sample~TBD\n# kind: code\n# summary: Sample\n# status: active\n# @scry.entry.end\n"
    )
    assert validate_scry_entry_content(missing, "tools/a.py", require_entry=True)
    assert validate_scry_entry_content(placeholder, "tools/b.py", require_entry=True)


def test_run_git_commit_msg_enforces_single_beads_issue(tmp_path: Path) -> None:
    """Verify commit-msg requires exactly one Beads-Issue trailer."""
    msg_ok = tmp_path / "COMMIT_OK"
    msg_ok.write_text("[ASDLC:DEV] Add tree view\n\nBeads-Issue: bv-ui-tree\n", encoding="utf-8")
    assert run_git_commit_msg(msg_ok, repo_root=tmp_path)["ok"] is True

    msg_missing = tmp_path / "COMMIT_MISSING"
    msg_missing.write_text("[ASDLC:DEV] Add tree view\n", encoding="utf-8")
    assert run_git_commit_msg(msg_missing, repo_root=tmp_path)["ok"] is False

    msg_multi = tmp_path / "COMMIT_MULTI"
    msg_multi.write_text(
        "[ASDLC:DEV] Two beads\n\nBeads-Issue: bv-a-one\nBeads-Issue: bv-b-two\n",
        encoding="utf-8",
    )
    assert run_git_commit_msg(msg_multi, repo_root=tmp_path)["ok"] is False


def test_evaluate_tdd_gate_requires_tests_when_prod_changes() -> None:
    """Verify production code edits require matching test edits unless exempt."""
    res_fail = evaluate_tdd_gate(["src/core/graph.mjs"], pr_body="Beads-Issue: bv-data-bd-reader")
    assert res_fail["ok"] is False

    res_pass = evaluate_tdd_gate(
        ["src/core/graph.mjs", "tests/unit/graph.test.mjs"],
        pr_body="Beads-Issue: bv-data-bd-reader",
    )
    assert res_pass["ok"] is True

    res_docs = evaluate_tdd_gate(["docs/README.md"], pr_body="Beads-Issue: bv-docs-readme")
    assert res_docs["ok"] is True


def test_check_ui_pr_evidence_requires_media_and_pii_attestation() -> None:
    """Verify UI changes require ## UI Evidence, media link, and synthetic attestation."""
    no_ui = check_ui_pr_evidence(["tools/sdlc_gate.py"], pr_body="Beads-Issue: bv-a-b")
    assert no_ui["ok"] is True

    missing_section = check_ui_pr_evidence(["src/ui/app.js"], pr_body="Beads-Issue: bv-ui-x")
    assert missing_section["ok"] is False

    valid_body = (
        "Beads-Issue: bv-ui-x\n\n"
        "## UI Evidence\n"
        "![Synthetic UI](docs/assets/pr-preview-synthetic.png)\n"
        "- [x] Captured exclusively from the synthetic test environment (no local PII)\n"
    )
    valid_ui = check_ui_pr_evidence(["src/ui/app.js"], pr_body=valid_body)
    assert valid_ui["ok"] is True


def test_check_language_policy_blocks_non_ts_project_files(tmp_path: Path) -> None:
    """Verify check_language_policy rejects .py, .js, and .mjs under src/ and tests/unit/."""
    (tmp_path / "src").mkdir(parents=True)
    (tmp_path / "src" / "main.ts").write_text("export const x = 1;\n", encoding="utf-8")
    assert check_language_policy(tmp_path)["ok"] is True

    (tmp_path / "src" / "legacy.mjs").write_text("export const y = 2;\n", encoding="utf-8")
    res = check_language_policy(tmp_path)
    assert res["ok"] is False
    assert "src/legacy.mjs" in res["detail"]


def test_evaluate_tdd_gate_requires_playwright_e2e_for_ui_changes() -> None:
    """Verify src/ui/ changes require a Playwright spec in tests/e2e/."""
    res_fail = evaluate_tdd_gate(
        ["src/ui/styles.css", "tests/unit/graph.test.ts"],
        pr_body="Beads-Issue: bv-ui-1",
    )
    assert res_fail["ok"] is False
    assert "tests/e2e/" in res_fail["detail"]

    res_pass = evaluate_tdd_gate(
        ["src/ui/styles.css", "tests/e2e/visualizer.spec.ts"],
        pr_body="Beads-Issue: bv-ui-1",
    )
    assert res_pass["ok"] is True


def test_evaluate_tdd_gate_rejects_tdd_exempt_for_prod_code() -> None:
    """Verify tdd-exempt cannot bypass TDD requirements when production code changes."""
    res = evaluate_tdd_gate(["src/core/graph.ts"], pr_body="Beads-Issue: bv-ie1\ntdd-exempt: urgent")
    assert res["ok"] is False


def test_check_tdd_commit_order_requires_test_before_prod(tmp_path: Path, monkeypatch) -> None:
    """Verify test commits must precede production code commits."""
    import tools.sdlc_gate as gate_mod

    # Prod commit first, test commit second -> FAIL
    bad_log = "sha1\x1f[ASDLC:DEV] code\x1fsrc/a.ts\x1e\nsha2\x1f[ASDLC:TEST] test\x1ftests/unit/a.test.ts\x1e"
    monkeypatch.setattr(gate_mod, "_run_step", lambda *a, **kw: (True, bad_log))
    res_bad = gate_mod.check_tdd_commit_order(tmp_path, "origin/main", "HEAD")
    assert res_bad["ok"] is False

    # Test commit first, prod commit second -> PASS
    good_log = "sha1\x1f[ASDLC:TEST] test\x1ftests/unit/a.test.ts\x1e\nsha2\x1f[ASDLC:DEV] code\x1fsrc/a.ts\x1e"
    monkeypatch.setattr(gate_mod, "_run_step", lambda *a, **kw: (True, good_log))
    res_good = gate_mod.check_tdd_commit_order(tmp_path, "origin/main", "HEAD")
    assert res_good["ok"] is True


def test_check_bead_hierarchy_requires_two_ancestor_epics(tmp_path: Path, monkeypatch) -> None:
    """Verify task beads must have >=2 ancestor epics (L0 -> L1 -> task)."""
    import json

    import tools.sdlc_gate as gate_mod

    db = {
        "bv-flat": {"id": "bv-flat", "issue_type": "task"},
        "bv-l0": {"id": "bv-l0", "issue_type": "epic"},
        "bv-l1": {"id": "bv-l1", "issue_type": "epic", "parent": "bv-l0"},
        "bv-l2": {"id": "bv-l2", "issue_type": "task", "parent": "bv-l1"},
    }
    monkeypatch.setattr(gate_mod, "_run_step", lambda args, **_kw: (True, json.dumps([db[args[2]]])))
    assert gate_mod.check_bead_hierarchy(tmp_path, "bv-flat")["ok"] is False
    assert gate_mod.check_bead_hierarchy(tmp_path, "bv-l2")["ok"] is True


def test_check_cross_family_attestation_verifies_deepseek_and_hydrogen(
    tmp_path: Path, monkeypatch
) -> None:
    """Verify sdlc_gate validates DeepSeek ACP hashes and Hydrogen flash_lite review."""
    import tools.sdlc_gate as gate_mod
    from tools.attestation import compute_file_sha256, compute_tree_sha256, save_attestation, sign_attestation

    monkeypatch.setenv("BEADS_PLUGIN_DATA", str(tmp_path / "plugin_data"))
    monkeypatch.delenv("GITHUB_ACTIONS", raising=False)

    (tmp_path / "src").mkdir(parents=True)
    target = tmp_path / "src" / "x.ts"
    target.write_text("export const x = 1;\n", encoding="utf-8")
    fhash = compute_file_sha256(target)
    thash = compute_tree_sha256({"src/x.ts": fhash})

    att = {
        "schema_version": 1,
        "bead_id": "bv-ie1",
        "implementation": {
            "transport": "opencode-acp",
            "model_id": "opencode/deepseek-v4.1-flash-free",
            "session_id": "sess-1",
            "file_hashes": {"src/x.ts": fhash},
            "tree_sha256": thash,
        },
        "review": {
            "reviewer_model": "flash_lite",
            "verdict": "PASS",
            "subagent_conversation_id": "sub-1",
            "reviewed_tree_sha256": thash,
        },
    }
    save_attestation(tmp_path, "bv-ie1", att)
    sign_attestation("bv-ie1", att)

    res_ok = gate_mod.check_cross_family_attestation(tmp_path, "bv-ie1", ["src/x.ts"], require_review=True)
    assert res_ok["ok"] is True

    target.write_text("export const x = 999;\n", encoding="utf-8")
    res_tamper = gate_mod.check_cross_family_attestation(tmp_path, "bv-ie1", ["src/x.ts"], require_review=True)
    assert res_tamper["ok"] is False
