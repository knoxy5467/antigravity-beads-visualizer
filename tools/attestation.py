# @scry.entry
# id: tools.attestation~1936da08
# kind: code
# summary: >-
#   Manage signed DeepSeek OpenCode ACP and Hydrogen flash_lite review attestations.
#   Also: attestation, hmac, sha256, opencode-acp, hydrogen, review, transcript
# status: active
# weight: 0.95
# tags: ["topic:workflow", "workflow", "scope:tools", "tools", "attestation", "security"]
# rationale: >-
#   Provides tamper-evident file-hash, HMAC, and host transcript receipts for unbypassable SDLC gates.
# applies: recording ACP worker hashes, verifying Hydrogen reviews, gating commits and PRs
# seeded_questions:
#   - "How does tools/attestation.py verify DeepSeek ACP hashes and Hydrogen flash_lite reviews?"
#   - "tools.attestation verify_attestation verify_transcript_hydrogen_review"
# extras:
#   code_hash: 0760216475ec2112
# @scry.entry.end
"""Manage signed DeepSeek ACP and Hydrogen flash_lite review attestations."""

from __future__ import annotations

import argparse
import hashlib
import hmac
import json
import os
import re
import secrets
from pathlib import Path
from typing import Any

PROTECTED_CODE_PREFIXES = (
    "src/",
    "sidecars/",
    "tools/",
    ".agents/hooks/",
    ".beads/hooks/",
    ".github/workflows/",
)
PROTECTED_EXACT_PATHS = frozenset({".agents/hooks.json"})
ATTESTATIONS_REL_DIR = Path(".beads") / "attestations"
DEFAULT_REVIEW_MODEL = "flash_lite"


def is_protected_code_path(rel_path: str) -> bool:
    """Return True when rel_path is a protected code, hook, or CI workflow file."""
    norm = rel_path.replace("\\", "/").removeprefix("./")
    return norm.startswith(PROTECTED_CODE_PREFIXES) or norm in PROTECTED_EXACT_PATHS


def resolve_sidecar_data_dir() -> Path:
    """Resolve the persistent out-of-repo data directory for local HMAC keys."""
    override = os.environ.get("BEADS_PLUGIN_DATA") or os.environ.get("PLUGIN_DATA")
    if override and override.strip():
        return Path(override.strip()).resolve()
    return Path.home() / ".gemini" / "antigravity" / "plugin_data" / "beads-visualizer"


def compute_file_sha256(path: Path) -> str:
    """Compute a CRLF-normalized SHA-256 hex digest for a file."""
    raw = path.read_bytes().replace(b"\r\n", b"\n")
    return hashlib.sha256(raw).hexdigest()


def compute_tree_sha256(file_hashes: dict[str, str]) -> str:
    """Compute a deterministic SHA-256 digest over sorted relative path:hash entries."""
    h = hashlib.sha256()
    for rel in sorted(file_hashes):
        h.update(f"{rel}:{file_hashes[rel]}\n".encode("utf-8"))
    return h.hexdigest()


def _canonical_json(payload: dict[str, Any]) -> bytes:
    """Serialize payload deterministically for HMAC signing."""
    return json.dumps(payload, sort_keys=True, separators=(",", ":"), ensure_ascii=True).encode("utf-8")


def get_or_create_hmac_key() -> bytes:
    """Load or create the out-of-repo 32-byte HMAC secret key."""
    data_dir = resolve_sidecar_data_dir()
    data_dir.mkdir(parents=True, exist_ok=True)
    key_path = data_dir / ".attestation.key"
    if key_path.is_file():
        raw = key_path.read_text(encoding="utf-8").strip()
        if raw:
            return bytes.fromhex(raw)
    secret = secrets.token_bytes(32)
    key_path.write_text(secret.hex(), encoding="utf-8")
    return secret


def _sig_path(bead_id: str) -> Path:
    """Return the out-of-repo HMAC signature file path for a Bead."""
    sig_dir = resolve_sidecar_data_dir() / "attestation-sigs"
    sig_dir.mkdir(parents=True, exist_ok=True)
    return sig_dir / f"{bead_id}.sig"


def sign_attestation(bead_id: str, payload: dict[str, Any]) -> str:
    """Sign an attestation payload with the local out-of-repo HMAC key."""
    key = get_or_create_hmac_key()
    digest = hmac.new(key, _canonical_json(payload), hashlib.sha256).hexdigest()
    _sig_path(bead_id).write_text(digest, encoding="utf-8")
    return digest


def verify_local_hmac(bead_id: str, payload: dict[str, Any]) -> tuple[bool, str]:
    """Verify the local out-of-repo HMAC signature for an attestation payload."""
    sig_file = _sig_path(bead_id)
    if not sig_file.is_file():
        return False, f"Missing local HMAC signature for {bead_id}."
    expected = sig_file.read_text(encoding="utf-8").strip()
    key = get_or_create_hmac_key()
    actual = hmac.new(key, _canonical_json(payload), hashlib.sha256).hexdigest()
    if not hmac.compare_digest(expected, actual):
        return False, f"Local HMAC signature mismatch for {bead_id}."
    return True, "ok"


def attestation_path(repo_root: Path, bead_id: str) -> Path:
    """Return the tracked attestation receipt path for a Bead."""
    return repo_root / ATTESTATIONS_REL_DIR / f"{bead_id}.json"


def load_attestation(repo_root: Path, bead_id: str) -> dict[str, Any] | None:
    """Load a tracked Bead attestation receipt when present."""
    path = attestation_path(repo_root, bead_id)
    if not path.is_file():
        return None
    try:
        parsed = json.loads(path.read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError):
        return None
    return parsed if isinstance(parsed, dict) else None


def save_attestation(repo_root: Path, bead_id: str, payload: dict[str, Any]) -> Path:
    """Write a tracked Bead attestation receipt using LF endings."""
    path = attestation_path(repo_root, bead_id)
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(payload, indent=2, sort_keys=True, ensure_ascii=True) + "\n", encoding="utf-8")
    return path


def verify_attestation(
    repo_root: Path,
    bead_id: str,
    changed_protected_files: list[str],
    require_local_hmac: bool = True,
    require_review: bool = True,
) -> dict[str, Any]:
    """Verify DeepSeek ACP hashes, Hydrogen flash_lite review, and local HMAC."""
    payload = load_attestation(repo_root, bead_id)
    if not payload:
        return {"ok": False, "detail": f"Missing attestation receipt .beads/attestations/{bead_id}.json."}
    if payload.get("bead_id") != bead_id:
        return {"ok": False, "detail": f"Attestation bead_id mismatch (expected {bead_id})."}

    impl = payload.get("implementation")
    if not isinstance(impl, dict):
        return {"ok": False, "detail": "Attestation is missing implementation metadata."}
    if impl.get("transport") != "opencode-acp":
        return {"ok": False, "detail": f"Implementation transport must be opencode-acp, got {impl.get('transport')}."}
    model_id = str(impl.get("model_id") or "")
    if "deepseek" not in model_id.lower():
        return {"ok": False, "detail": f"Implementation model must be DeepSeek, got '{model_id}'."}
    if not str(impl.get("session_id") or "").strip():
        return {"ok": False, "detail": "Implementation receipt is missing an ACP session_id."}

    recorded_hashes = impl.get("file_hashes")
    if not isinstance(recorded_hashes, dict):
        return {"ok": False, "detail": "Implementation receipt is missing file_hashes."}

    actual_hashes: dict[str, str] = {}
    for raw_rel in changed_protected_files:
        rel = raw_rel.replace("\\", "/").removeprefix("./")
        abs_path = repo_root / rel
        if not abs_path.is_file():
            continue
        actual = compute_file_sha256(abs_path)
        actual_hashes[rel] = actual
        recorded = recorded_hashes.get(rel)
        if recorded != actual:
            return {"ok": False, "detail": f"File hash mismatch for {rel}: expected {recorded}, got {actual}."}

    expected_tree = compute_tree_sha256(actual_hashes)
    if impl.get("tree_sha256") != expected_tree:
        return {
            "ok": False,
            "detail": f"Tree hash mismatch: expected {impl.get('tree_sha256')}, got {expected_tree}.",
        }

    if require_review:
        review = payload.get("review")
        if not isinstance(review, dict):
            return {"ok": False, "detail": "Attestation is missing Hydrogen flash_lite review."}
        if review.get("reviewer_model") != DEFAULT_REVIEW_MODEL:
            return {
                "ok": False,
                "detail": f"Reviewer model must be {DEFAULT_REVIEW_MODEL}, got {review.get('reviewer_model')}.",
            }
        if str(review.get("verdict") or "").upper() != "PASS":
            return {"ok": False, "detail": f"Hydrogen review verdict is not PASS: {review.get('verdict')}."}
        if not str(review.get("subagent_conversation_id") or "").strip():
            return {"ok": False, "detail": "Hydrogen review receipt is missing subagent_conversation_id."}
        if review.get("reviewed_tree_sha256") != expected_tree:
            return {"ok": False, "detail": "Hydrogen review tree_sha256 does not match implementation tree_sha256."}

    if require_local_hmac and os.environ.get("GITHUB_ACTIONS") != "true":
        ok_hmac, hmac_detail = verify_local_hmac(bead_id, payload)
        if not ok_hmac:
            return {"ok": False, "detail": hmac_detail}

    return {"ok": True, "detail": f"verified ({model_id}, {len(actual_hashes)} files)"}


def _extract_json_verdict(text: str) -> dict[str, Any] | None:
    """Extract a JSON verdict object containing verdict/bead_id/tree_sha256 from text."""
    stripped = text.strip()
    if not stripped:
        return None
    candidates = [stripped]
    for match in re.finditer(r"\{[\s\S]*?\}", stripped):
        candidates.append(match.group(0))
    for cand in candidates:
        try:
            parsed = json.loads(cand)
        except json.JSONDecodeError:
            continue
        if isinstance(parsed, dict) and "verdict" in parsed:
            return parsed
    return None


def _iter_jsonl(path: Path) -> list[dict[str, Any]]:
    """Read JSONL lines safely from a transcript file."""
    if not path.is_file():
        return []
    rows: list[dict[str, Any]] = []
    for line in path.read_text(encoding="utf-8", errors="replace").splitlines():
        raw = line.strip()
        if not raw:
            continue
        try:
            obj = json.loads(raw)
        except json.JSONDecodeError:
            continue
        if isinstance(obj, dict):
            rows.append(obj)
    return rows


def verify_transcript_hydrogen_review(
    transcript_path: Path,
    bead_id: str,
    expected_tree_sha256: str,
) -> dict[str, Any]:
    """Verify a real flash_lite reviewer subagent launch and PASS verdict in transcript.jsonl."""
    rows = _iter_jsonl(transcript_path)
    full_path = transcript_path.with_name("transcript_full.jsonl")
    if full_path.is_file():
        rows.extend(_iter_jsonl(full_path))

    flash_lite_subagents: dict[str, dict[str, Any]] = {}
    for idx, row in enumerate(rows):
        serialized = json.dumps(row, ensure_ascii=True)
        if "invoke_subagent" not in serialized:
            continue
        calls: list[dict[str, Any]] = []
        if row.get("name") == "invoke_subagent":
            calls.append(row)
        for key in ("toolCall", "tool_call", "call"):
            if isinstance(row.get(key), dict) and row[key].get("name") == "invoke_subagent":
                calls.append({**row[key], "result": row.get("result", row[key].get("result"))})
        if isinstance(row.get("tool_calls"), list):
            for tc in row["tool_calls"]:
                if isinstance(tc, dict) and tc.get("name") == "invoke_subagent":
                    calls.append(tc)
        for call in calls:
            args = call.get("args") if isinstance(call.get("args"), dict) else {}
            model = str(args.get("Model") or args.get("model") or "").strip().strip('"')
            role = str(args.get("Role") or args.get("role") or "").strip().strip('"').lower()
            tname = str(args.get("TypeName") or args.get("typeName") or "").strip().strip('"').lower()
            if model != DEFAULT_REVIEW_MODEL:
                continue
            if "review" not in role and "hydrogen" not in role and "review" not in tname and "hydrogen" not in tname:
                continue
            res = call.get("result")
            conv_id = ""
            if isinstance(res, dict):
                conv_id = str(res.get("conversationId") or res.get("conversation_id") or "").strip()
            elif isinstance(res, str):
                m = re.search(r"conversationId[\"']?\s*[:=]\s*[\"']?([0-9a-fA-F-]{8,})", res)
                if m:
                    conv_id = m.group(1)
            if not conv_id:
                for lookahead in rows[idx + 1 : idx + 6]:
                    la_text = str(lookahead.get("content") or "")
                    if "conversationId" in la_text:
                        m = re.search(r"conversationId[\"']?\s*[:=]\s*[\"']?([0-9a-fA-F-]{8,})", la_text)
                        if m:
                            conv_id = m.group(1)
                            break
            if conv_id:
                flash_lite_subagents[conv_id] = {"model": model, "role": role or tname}

    if not flash_lite_subagents:
        return {"ok": False, "detail": "No flash_lite reviewer invoke_subagent call found in transcript."}

    for row in rows:
        sender = str(row.get("sender") or row.get("from") or "").strip()
        if sender not in flash_lite_subagents:
            # Check nested message text containing sender ID and JSON verdict
            text_blob = json.dumps(row, ensure_ascii=True)
            matched_id = next((cid for cid in flash_lite_subagents if cid in text_blob), None)
            if not matched_id:
                continue
            sender = matched_id
        content = row.get("content") or row.get("message") or row.get("text") or ""
        if not isinstance(content, str):
            content = json.dumps(content, ensure_ascii=True)
        verdict_obj = _extract_json_verdict(content)
        if not verdict_obj:
            continue
        if (
            str(verdict_obj.get("verdict") or "").upper() == "PASS"
            and str(verdict_obj.get("bead_id") or "") == bead_id
            and str(verdict_obj.get("tree_sha256") or "") == expected_tree_sha256
        ):
            return {
                "ok": True,
                "subagent_conversation_id": sender,
                "reviewer_model": DEFAULT_REVIEW_MODEL,
                "verdict": "PASS",
                "reviewed_tree_sha256": expected_tree_sha256,
            }

    # Fallback: check subagent's own transcript under <appDataDir>/brain/<subagent_id>/
    brain_root = transcript_path.parents[3] if len(transcript_path.parents) >= 4 else None
    if brain_root and brain_root.is_dir():
        for conv_id in flash_lite_subagents:
            sub_log = brain_root / conv_id / ".system_generated" / "logs" / "transcript.jsonl"
            for sub_row in _iter_jsonl(sub_log):
                content = sub_row.get("content") or sub_row.get("text") or ""
                if not isinstance(content, str):
                    content = json.dumps(content, ensure_ascii=True)
                verdict_obj = _extract_json_verdict(content)
                if (
                    verdict_obj
                    and str(verdict_obj.get("verdict") or "").upper() == "PASS"
                    and str(verdict_obj.get("bead_id") or "") == bead_id
                    and str(verdict_obj.get("tree_sha256") or "") == expected_tree_sha256
                ):
                    return {
                        "ok": True,
                        "subagent_conversation_id": conv_id,
                        "reviewer_model": DEFAULT_REVIEW_MODEL,
                        "verdict": "PASS",
                        "reviewed_tree_sha256": expected_tree_sha256,
                    }

    return {
        "ok": False,
        "detail": f"No PASS verdict for {bead_id} and tree {expected_tree_sha256} from flash_lite reviewer.",
    }


def record_hydrogen_review(
    repo_root: Path,
    bead_id: str,
    transcript_path: Path,
) -> dict[str, Any]:
    """Verify a Hydrogen flash_lite review in transcript.jsonl and sign the receipt."""
    payload = load_attestation(repo_root, bead_id)
    if not payload or not isinstance(payload.get("implementation"), dict):
        return {"ok": False, "detail": f"Missing implementation attestation for {bead_id}."}
    expected_tree = str(payload["implementation"].get("tree_sha256") or "")
    if not expected_tree:
        return {"ok": False, "detail": f"Missing implementation.tree_sha256 for {bead_id}."}

    res = verify_transcript_hydrogen_review(transcript_path, bead_id, expected_tree)
    if not res.get("ok"):
        return res

    payload["review"] = {
        "reviewer_model": DEFAULT_REVIEW_MODEL,
        "verdict": "PASS",
        "subagent_conversation_id": res["subagent_conversation_id"],
        "reviewed_tree_sha256": expected_tree,
    }
    save_attestation(repo_root, bead_id, payload)
    sign_attestation(bead_id, payload)
    return {"ok": True, "bead_id": bead_id, "review": payload["review"]}


def main(argv: list[str] | None = None) -> int:
    """Run CLI subcommands for tools.attestation."""
    parser = argparse.ArgumentParser(description="Manage Beads cross-family attestations.")
    sub = parser.add_subparsers(dest="command", required=True)

    p_rev = sub.add_parser("record-review")
    p_rev.add_argument("--bead", required=True)
    p_rev.add_argument("--transcript", type=Path, required=True)
    p_rev.add_argument("--repo-root", type=Path, default=Path.cwd())

    p_ver = sub.add_parser("verify")
    p_ver.add_argument("--bead", required=True)
    p_ver.add_argument("--repo-root", type=Path, default=Path.cwd())
    p_ver.add_argument("--require-review", action="store_true")
    p_ver.add_argument("files", nargs="*")

    args = parser.parse_args(argv)
    if args.command == "record-review":
        res = record_hydrogen_review(args.repo_root.resolve(), args.bead, args.transcript.resolve())
    else:
        res = verify_attestation(
            args.repo_root.resolve(),
            args.bead,
            args.files,
            require_local_hmac=True,
            require_review=bool(args.require_review),
        )
    print(json.dumps(res, indent=2))
    return 0 if res.get("ok") else 1


if __name__ == "__main__":
    raise SystemExit(main())
