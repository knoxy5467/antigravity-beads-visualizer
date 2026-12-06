# @scry.entry
# id: hooks.post-tool-review~370206e1
# kind: code
# summary: >-
#   Record flash_lite reviewer launches and verify host transcript verdicts into signed attestations.
#   Also: post_tool_review, hydrogen, flash_lite, transcript, attestation, hooks
# status: active
# weight: 0.9
# tags: ["topic:workflow", "workflow", "scope:hooks", "hooks", "review", "attestation"]
# rationale: >-
#   Ensures only host-verified flash_lite subagent PASS verdicts satisfy Hydrogen review gates.
# applies: handling PostToolUse invoke_subagent, handling PostInvocation transcript verification
# seeded_questions:
#   - "How does post_tool_review.py verify Hydrogen flash_lite reviews from transcript.jsonl?"
# extras:
#   code_hash: 333fa3debd8f57ac
# @scry.entry.end
"""Record Hydrogen flash_lite launches and verify host transcript PASS verdicts."""

from __future__ import annotations

import json
import sys
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

HOOKS_DIR = Path(__file__).resolve().parent
if str(HOOKS_DIR) not in sys.path:
    sys.path.insert(0, str(HOOKS_DIR))

from _common import (  # noqa: E402
    REPO_ROOT,
    emit_json,
    get_in_progress_beads,
    read_hook_input,
    resolve_sidecar_data_dir,
)

if str(REPO_ROOT) not in sys.path:
    sys.path.insert(0, str(REPO_ROOT))

from tools.attestation import load_attestation, record_hydrogen_review  # noqa: E402

REVIEW_MODEL = "flash_lite"
REVIEW_TOKENS = ("review", "hydrogen")
LAUNCHES_FILENAME = "hydrogen-launches.jsonl"


def _utc_timestamp() -> str:
    """Return the current UTC time as an ISO-8601 string with a Z suffix."""
    return datetime.now(timezone.utc).isoformat().replace("+00:00", "Z")


def _record_launch(tool_args: dict[str, Any]) -> None:
    """Append one flash_lite reviewer launch record when the tool call matches."""
    model = str(tool_args.get("Model") or tool_args.get("model") or "").strip()
    if model != REVIEW_MODEL:
        return
    role = str(tool_args.get("Role") or tool_args.get("role") or "")
    type_name = str(tool_args.get("TypeName") or tool_args.get("typeName") or "")
    lowered = f"{role} {type_name}".lower()
    if not any(token in lowered for token in REVIEW_TOKENS):
        return

    data_dir = resolve_sidecar_data_dir()
    data_dir.mkdir(parents=True, exist_ok=True)
    record = {
        "timestamp": _utc_timestamp(),
        "model": model,
        "role": role,
        "typeName": type_name,
    }
    with (data_dir / LAUNCHES_FILENAME).open("a", encoding="utf-8") as handle:
        handle.write(json.dumps(record, ensure_ascii=True) + "\n")


def _needs_review(attestation: dict[str, Any]) -> bool:
    """Return True when an attestation has an implementation tree with no matching review."""
    implementation = attestation.get("implementation")
    if not isinstance(implementation, dict):
        return False
    tree_sha256 = str(implementation.get("tree_sha256") or "")
    if not tree_sha256:
        return False
    review = attestation.get("review")
    if isinstance(review, dict) and review.get("reviewed_tree_sha256") == tree_sha256:
        return False
    return True


def handle_post_review(payload: dict[str, Any], repo_root: Path = REPO_ROOT) -> dict[str, Any]:
    """Record reviewer launches and verify host transcript verdicts for active beads."""
    event_name = str(payload.get("hookEventName") or "")

    if event_name == "PostToolUse":
        tool_call = payload.get("toolCall")
        if not isinstance(tool_call, dict) or tool_call.get("name") != "invoke_subagent":
            return {}
        tool_args = tool_call.get("args")
        if isinstance(tool_args, dict):
            _record_launch(tool_args)
        return {}

    if event_name == "PostInvocation":
        transcript_raw = payload.get("transcriptPath")
        if not isinstance(transcript_raw, str) or not transcript_raw.strip():
            return {}
        transcript_path = Path(transcript_raw)
        if not transcript_path.is_file():
            return {}
        reachable, active, _err = get_in_progress_beads(repo_root, use_cache=False)
        if not reachable:
            return {}
        for bead in active:
            if not isinstance(bead, dict):
                continue
            bead_id = str(bead.get("id") or "").strip()
            if not bead_id:
                continue
            attestation = load_attestation(repo_root, bead_id)
            if not isinstance(attestation, dict) or not _needs_review(attestation):
                continue
            record_hydrogen_review(repo_root, bead_id, transcript_path)
        return {}

    return {}


def main() -> int:
    """Read hook payload from stdin and emit an empty JSON object."""
    emit_json(handle_post_review(read_hook_input(), REPO_ROOT))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
