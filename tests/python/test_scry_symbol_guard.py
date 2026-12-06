"""Tests for tools.scry_symbol_guard across Python and TypeScript files."""

from __future__ import annotations

from pathlib import Path

from tools import scry_symbol_guard


def test_python_code_hash_ignores_scry_comment_edits_and_verifies_file(tmp_path: Path) -> None:
    py_file = tmp_path / "tools" / "sample.py"
    py_file.parent.mkdir(parents=True, exist_ok=True)
    py_file.write_text(
        "# @scry.entry\n"
        "# id: tools.sample~11112222\n"
        "# kind: code\n"
        "# summary: Sample module.\n"
        "# status: active\n"
        "# @scry.entry.end\n"
        "def greet(name: str) -> str:\n"
        '    return f"hi {name}"\n',
        encoding="utf-8",
    )
    first_hash = scry_symbol_guard.compute_code_hash(py_file.read_text(encoding="utf-8"))
    stamped = scry_symbol_guard.stamp_code_hash(py_file.read_text(encoding="utf-8"), comment_prefix="#")
    py_file.write_text(stamped, encoding="utf-8")

    ok_res = scry_symbol_guard.verify_file(py_file)
    assert ok_res["ok"] is True
    assert ok_res["recorded_code_hash"] == first_hash

    py_file.write_text(
        py_file.read_text(encoding="utf-8").replace("hi {name}", "hello {name}"),
        encoding="utf-8",
    )
    stale_res = scry_symbol_guard.verify_file(py_file)
    assert stale_res["ok"] is False
    assert any("Stale extras.code_hash" in err for err in stale_res["errors"])


def test_typescript_code_hash_stamp_and_missing_entry_detection(tmp_path: Path) -> None:
    ts_file = tmp_path / "src" / "example.ts"
    ts_file.parent.mkdir(parents=True, exist_ok=True)
    ts_file.write_text(
        "export function add(a: number, b: number): number {\n"
        "  return a + b;\n"
        "}\n",
        encoding="utf-8",
    )
    missing_res = scry_symbol_guard.verify_file(ts_file)
    assert missing_res["ok"] is False
    assert any("Missing @scry.entry" in err for err in missing_res["errors"])

    ts_file.write_text(
        "// @scry.entry\n"
        "// id: src.example~33334444\n"
        "// kind: code\n"
        "// summary: Add two numbers.\n"
        "// status: active\n"
        "// @scry.entry.end\n\n"
        "export function add(a: number, b: number): number {\n"
        "  return a + b;\n"
        "}\n",
        encoding="utf-8",
    )
    stamped = scry_symbol_guard.stamp_code_hash(ts_file.read_text(encoding="utf-8"), comment_prefix="//")
    ts_file.write_text(stamped, encoding="utf-8")

    ok_res = scry_symbol_guard.verify_file(ts_file)
    assert ok_res["ok"] is True
    assert ok_res["recorded_code_hash"] == ok_res["expected_code_hash"]


def test_scry_symbol_guard_covers_agent_hooks_directory() -> None:
    """Verify .agents/hooks/ is included in SCRY_SOURCE_PREFIXES."""
    assert ".agents/hooks/" in scry_symbol_guard.SCRY_SOURCE_PREFIXES
