"""Unit tests for tools.attestation."""

from __future__ import annotations

import json
from pathlib import Path

from tools.attestation import (
    compute_file_sha256,
    compute_tree_sha256,
    save_attestation,
    sign_attestation,
    verify_attestation,
    verify_transcript_hydrogen_review,
)


def test_compute_file_sha256_normalizes_crlf_and_lf(tmp_path: Path) -> None:
    """Verify CRLF and LF line endings yield identical SHA-256 digests."""
    lf_file = tmp_path / "lf.ts"
    crlf_file = tmp_path / "crlf.ts"
    lf_file.write_bytes(b"export const x = 1;\nexport const y = 2;\n")
    crlf_file.write_bytes(b"export const x = 1;\r\nexport const y = 2;\r\n")
    assert compute_file_sha256(lf_file) == compute_file_sha256(crlf_file)


def test_verify_attestation_checks_deepseek_hashes_hmac_and_hydrogen_review(
    tmp_path: Path, monkeypatch
) -> None:
    """Verify full DeepSeek ACP + Hydrogen flash_lite + HMAC attestation validation."""
    monkeypatch.setenv("BEADS_PLUGIN_DATA", str(tmp_path / "plugin_data"))
    monkeypatch.delenv("GITHUB_ACTIONS", raising=False)

    (tmp_path / "src").mkdir(parents=True)
    target = tmp_path / "src" / "feature.ts"
    target.write_text("export const ok = true;\n", encoding="utf-8")
    file_hash = compute_file_sha256(target)
    tree_hash = compute_tree_sha256({"src/feature.ts": file_hash})

    payload = {
        "schema_version": 1,
        "bead_id": "bv-qiz",
        "implementation": {
            "transport": "opencode-acp",
            "model_id": "opencode-go/deepseek-v4.1-flash",
            "session_id": "sess-123",
            "file_hashes": {"src/feature.ts": file_hash},
            "tree_sha256": tree_hash,
        },
        "review": {
            "reviewer_model": "flash_lite",
            "verdict": "PASS",
            "subagent_conversation_id": "sub-abc",
            "reviewed_tree_sha256": tree_hash,
        },
    }
    save_attestation(tmp_path, "bv-qiz", payload)
    sign_attestation("bv-qiz", payload)

    res_ok = verify_attestation(
        tmp_path,
        "bv-qiz",
        ["src/feature.ts"],
        require_local_hmac=True,
        require_review=True,
    )
    assert res_ok["ok"] is True

    # Tampering with the source file must fail hash verification.
    target.write_text("export const ok = false;\n", encoding="utf-8")
    res_tampered = verify_attestation(
        tmp_path,
        "bv-qiz",
        ["src/feature.ts"],
        require_local_hmac=True,
        require_review=True,
    )
    assert res_tampered["ok"] is False
    assert "hash" in res_tampered["detail"].lower()


def test_verify_attestation_rejects_non_deepseek_or_missing_hmac(
    tmp_path: Path, monkeypatch
) -> None:
    """Verify non-DeepSeek models and unsigned receipts are rejected."""
    monkeypatch.setenv("BEADS_PLUGIN_DATA", str(tmp_path / "plugin_data"))
    monkeypatch.delenv("GITHUB_ACTIONS", raising=False)

    (tmp_path / "src").mkdir(parents=True)
    target = tmp_path / "src" / "a.ts"
    target.write_text("export const a = 1;\n", encoding="utf-8")
    file_hash = compute_file_sha256(target)
    tree_hash = compute_tree_sha256({"src/a.ts": file_hash})

    bad_model = {
        "schema_version": 1,
        "bead_id": "bv-1",
        "implementation": {
            "transport": "opencode-acp",
            "model_id": "openai/gpt-5",
            "session_id": "sess-1",
            "file_hashes": {"src/a.ts": file_hash},
            "tree_sha256": tree_hash,
        },
        "review": {
            "reviewer_model": "flash_lite",
            "verdict": "PASS",
            "subagent_conversation_id": "sub-1",
            "reviewed_tree_sha256": tree_hash,
        },
    }
    save_attestation(tmp_path, "bv-1", bad_model)
    sign_attestation("bv-1", bad_model)
    res_model = verify_attestation(tmp_path, "bv-1", ["src/a.ts"], require_local_hmac=True, require_review=True)
    assert res_model["ok"] is False
    assert "deepseek" in res_model["detail"].lower()

    # Unsigned receipt fails local HMAC check.
    good_model = {
        **bad_model,
        "bead_id": "bv-2",
        "implementation": {**bad_model["implementation"], "model_id": "opencode-go/deepseek-v4.1-flash"},
    }
    save_attestation(tmp_path, "bv-2", good_model)
    res_hmac = verify_attestation(tmp_path, "bv-2", ["src/a.ts"], require_local_hmac=True, require_review=True)
    assert res_hmac["ok"] is False
    assert "hmac" in res_hmac["detail"].lower()


def test_verify_transcript_hydrogen_review_parses_subagent_and_verdict(tmp_path: Path) -> None:
    """Verify host transcript parsing confirms a flash_lite subagent PASS verdict."""
    transcript = tmp_path / "transcript.jsonl"
    tree_hash = "abc123"
    events = [
        {
            "type": "tool_call",
            "name": "invoke_subagent",
            "args": {
                "TypeName": "hydrogen-reviewer",
                "Role": "Hydrogen Code Reviewer",
                "Model": "flash_lite",
                "Prompt": "Review bv-qiz",
            },
            "result": {"conversationId": "conv-hydro-1"},
        },
        {
            "type": "message",
            "sender": "conv-hydro-1",
            "content": json.dumps(
                {
                    "verdict": "PASS",
                    "bead_id": "bv-qiz",
                    "tree_sha256": tree_hash,
                    "findings": [],
                }
            ),
        },
    ]
    transcript.write_text("\n".join(json.dumps(e) for e in events) + "\n", encoding="utf-8")

    res = verify_transcript_hydrogen_review(transcript, "bv-qiz", tree_hash)
    assert res["ok"] is True
    assert res["subagent_conversation_id"] == "conv-hydro-1"
    assert res["reviewer_model"] == "flash_lite"
