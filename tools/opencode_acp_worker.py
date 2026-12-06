# @scry.entry
# id: tools.opencode-acp-worker~7f7d62b9
# kind: code
# summary: >-
#   Run headless OpenCode ACP DeepSeek workers and record signed SHA-256 attestations.
#   Also: opencode, acp, deepseek, worker, attestation, tdd
# status: active
# weight: 0.95
# tags: ["topic:workflow", "workflow", "scope:tools", "tools", "opencode", "acp", "deepseek"]
# rationale: >-
#   Executes Red and Green phases through opencode acp with DeepSeek and records verifiable file hashes.
# applies: running DeepSeek ACP workers, enforcing Red-before-Green, signing implementation receipts
# seeded_questions:
#   - "How does tools/opencode_acp_worker.py run opencode acp with DeepSeek and sign attestations?"
#   - "tools.opencode_acp_worker run_opencode_acp_worker"
# extras:
#   code_hash: cf809a08bd8240af
# @scry.entry.end
"""Run headless OpenCode ACP DeepSeek workers and record signed attestations."""

from __future__ import annotations

import argparse
import json
import os
import shutil
import subprocess
import sys
from pathlib import Path
from typing import Any

from tools.attestation import (
    compute_file_sha256,
    compute_tree_sha256,
    is_protected_code_path,
    load_attestation,
    save_attestation,
    sign_attestation,
)

DEFAULT_DEEPSEEK_MODEL = "opencode/deepseek-v4.1-flash-free"


def _find_bd() -> str:
    """Locate bd CLI executable."""
    found = shutil.which("bd")
    if found:
        return found
    cand = Path.home() / "AppData" / "Local" / "Programs" / "bd" / "bd.exe"
    return str(cand) if cand.is_file() else "bd"


def verify_bead_ready_for_worker(repo_root: Path, bead_id: str) -> tuple[bool, str]:
    """Verify the target Bead is in_progress and has >= 2 ancestor epic levels."""
    bd_exe = _find_bd()
    seen: set[str] = set()
    current = bead_id
    epic_depth = 0
    is_in_progress = False

    for step in range(8):
        if current in seen:
            break
        seen.add(current)
        proc = subprocess.run(
            [bd_exe, "show", current, "--json"],
            cwd=str(repo_root),
            capture_output=True,
            text=True,
            timeout=15,
            check=False,
        )
        if proc.returncode != 0:
            return False, f"bd show {current} failed: {proc.stderr.strip() or proc.stdout.strip()}"
        try:
            data = json.loads(proc.stdout)
        except json.JSONDecodeError:
            return False, f"bd show {current} returned non-JSON output."
        item = data[0] if isinstance(data, list) and data else data
        if not isinstance(item, dict):
            return False, f"Unexpected bd show output for {current}."
        if step == 0:
            is_in_progress = item.get("status") == "in_progress"
        elif item.get("issue_type") == "epic":
            epic_depth += 1

        parent_id = str(item.get("parent") or "").strip()
        if not parent_id:
            for dep in item.get("dependencies") or []:
                if isinstance(dep, dict) and dep.get("type") == "parent-child":
                    parent_id = str(dep.get("depends_on_id") or "").strip()
                    if parent_id:
                        break
        if not parent_id:
            break
        current = parent_id

    if not is_in_progress:
        return False, f"Bead {bead_id} must have status in_progress."
    if epic_depth < 2:
        return False, f"Bead {bead_id} requires >= 2 ancestor epics (L0 -> L1 -> task); found {epic_depth}."
    return True, "ok"


def get_changed_files(repo_root: Path) -> list[str]:
    """Return sorted unique repo-relative paths changed vs origin/main or in the working tree."""
    commands = [
        ["git", "diff", "--name-only", "origin/main..HEAD"],
        ["git", "diff", "--cached", "--name-only"],
        ["git", "diff", "--name-only"],
        ["git", "ls-files", "--others", "--exclude-standard"],
    ]
    paths: set[str] = set()
    for cmd in commands:
        proc = subprocess.run(
            cmd,
            cwd=str(repo_root),
            capture_output=True,
            text=True,
            timeout=10,
            check=False,
        )
        if proc.returncode == 0:
            for line in proc.stdout.splitlines():
                cleaned = line.strip().replace("\\", "/")
                if cleaned:
                    paths.add(cleaned)
    return sorted(paths)


def stamp_scry_if_available(repo_root: Path) -> None:
    """Stamp Scry code_hash metadata before computing final SHA-256 file hashes."""
    subprocess.run(
        [sys.executable, "-m", "tools.scry_symbol_guard", "stamp", "--all"],
        cwd=str(repo_root),
        capture_output=True,
        text=True,
        timeout=30,
        check=False,
    )


def surface_scry_if_available(repo_root: Path) -> None:
    """Refresh the local Scry project DB surface after stamping code hashes."""
    if not (repo_root / "agent" / "drivers").exists():
        return
    scry_exe = shutil.which("scry")
    if not scry_exe:
        return
    env = {**os.environ, "PYTHONUTF8": "1"}
    subprocess.run(
        [scry_exe, "surface"],
        cwd=str(repo_root),
        capture_output=True,
        text=True,
        timeout=60,
        check=False,
        env=env,
    )


def _send_acp_request(
    proc: subprocess.Popen[str],
    req_id: int,
    method: str,
    params: dict[str, Any],
    phase: str,
) -> dict[str, Any]:
    """Send one JSON-RPC request to opencode acp and handle permission callbacks."""
    assert proc.stdin is not None
    assert proc.stdout is not None
    msg = {"jsonrpc": "2.0", "id": req_id, "method": method, "params": params}
    proc.stdin.write(json.dumps(msg) + "\n")
    proc.stdin.flush()

    while True:
        line = proc.stdout.readline()
        if not line:
            raise RuntimeError(f"opencode acp closed stdout before answering {method}.")
        try:
            incoming = json.loads(line)
        except json.JSONDecodeError:
            continue
        if incoming.get("id") == req_id:
            if "error" in incoming:
                raise RuntimeError(f"ACP {method} error: {json.dumps(incoming['error'])}")
            return incoming.get("result") or {}
        if incoming.get("method") == "session/request_permission" and "id" in incoming:
            perm_id = incoming["id"]
            p_params = incoming.get("params") or {}
            serialized = json.dumps(p_params).lower()
            options = p_params.get("options") or []
            allow_opt = next(
                (
                    o.get("optionId")
                    for o in options
                    if isinstance(o, dict) and "allow" in str(o.get("kind") or "").lower()
                ),
                None,
            )
            reject_opt = next(
                (
                    o.get("optionId")
                    for o in options
                    if isinstance(o, dict) and "reject" in str(o.get("kind") or "").lower()
                ),
                None,
            )
            forbidden = "--no-verify" in serialized or "core.hookspath" in serialized
            if phase == "green" and ".beads/attestations" in serialized:
                forbidden = True
            chosen = reject_opt if (forbidden or not allow_opt) else allow_opt
            reply = {
                "jsonrpc": "2.0",
                "id": perm_id,
                "result": {"outcome": {"outcome": "selected", "optionId": chosen}},
            }
            proc.stdin.write(json.dumps(reply) + "\n")
            proc.stdin.flush()


def run_opencode_acp_worker(
    repo_root: Path,
    bead_id: str,
    phase: str,
    prompt: str,
    model_id: str = DEFAULT_DEEPSEEK_MODEL,
    verify_cmd: str | None = None,
) -> dict[str, Any]:
    """Run headless opencode acp with DeepSeek and write signed SHA-256 attestation."""
    if "deepseek" not in model_id.lower():
        return {"ok": False, "detail": f"Model must be DeepSeek, got '{model_id}'."}
    if phase not in {"red", "green"}:
        return {"ok": False, "detail": f"Unsupported phase '{phase}'. Use red or green."}

    ok_bead, bead_detail = verify_bead_ready_for_worker(repo_root, bead_id)
    if not ok_bead:
        return {"ok": False, "detail": bead_detail}

    if phase == "green":
        changed_before = get_changed_files(repo_root)
        if not any(p.startswith("tests/") for p in changed_before):
            return {"ok": False, "detail": "Green phase requires existing test changes under tests/ first."}

    proc = subprocess.Popen(
        ["opencode", "acp"],
        cwd=str(repo_root),
        stdin=subprocess.PIPE,
        stdout=subprocess.PIPE,
        stderr=subprocess.PIPE,
        text=True,
        encoding="utf-8",
        errors="replace",
    )
    try:
        _send_acp_request(
            proc,
            1,
            "initialize",
            {
                "protocolVersion": 1,
                "clientCapabilities": {},
                "clientInfo": {"name": "beads-visualizer-acp-runner", "version": "0.1.0"},
            },
            phase,
        )
        sess = _send_acp_request(
            proc,
            2,
            "session/new",
            {"cwd": str(repo_root), "mcpServers": []},
            phase,
        )
        session_id = str(sess.get("sessionId") or "").strip()
        if not session_id:
            return {"ok": False, "detail": "opencode acp did not return a sessionId."}

        opts = sess.get("configOptions") or []
        model_opt = next((o for o in opts if isinstance(o, dict) and o.get("id") == "model"), None)
        if isinstance(model_opt, dict):
            avail = {
                str(v.get("value"))
                for v in (model_opt.get("options") or [])
                if isinstance(v, dict) and v.get("value")
            }
            if avail and model_id not in avail:
                return {
                    "ok": False,
                    "detail": f"Requested DeepSeek model '{model_id}' is not available in opencode acp.",
                }

        _send_acp_request(
            proc,
            3,
            "session/set_config_option",
            {"sessionId": session_id, "configId": "model", "value": model_id},
            phase,
        )
        _send_acp_request(
            proc,
            4,
            "session/set_config_option",
            {"sessionId": session_id, "configId": "mode", "value": "worker"},
            phase,
        )
        prompt_res = _send_acp_request(
            proc,
            5,
            "session/prompt",
            {"sessionId": session_id, "prompt": [{"type": "text", "text": prompt}]},
            phase,
        )
    except RuntimeError as exc:
        return {"ok": False, "detail": str(exc)}
    finally:
        proc.terminate()
        try:
            proc.wait(timeout=5)
        except subprocess.TimeoutExpired:
            proc.kill()

    stamp_scry_if_available(repo_root)
    surface_scry_if_available(repo_root)

    if verify_cmd:
        vproc = subprocess.run(
            verify_cmd,
            cwd=str(repo_root),
            shell=True,
            capture_output=True,
            text=True,
            timeout=120,
            check=False,
        )
        if vproc.returncode != 0:
            return {
                "ok": False,
                "detail": f"Verify command failed ({vproc.returncode}): {(vproc.stdout + vproc.stderr)[-600:]}",
            }

    changed_after = get_changed_files(repo_root)
    protected = [p for p in changed_after if is_protected_code_path(p) and (repo_root / p).is_file()]
    file_hashes = {rel: compute_file_sha256(repo_root / rel) for rel in protected}
    tree_hash = compute_tree_sha256(file_hashes)

    payload = load_attestation(repo_root, bead_id) or {"schema_version": 1, "bead_id": bead_id}
    payload["schema_version"] = 1
    payload["bead_id"] = bead_id
    if phase == "red":
        test_files = [p for p in changed_after if p.startswith("tests/") and (repo_root / p).is_file()]
        payload["tdd_red"] = {
            "transport": "opencode-acp",
            "model_id": model_id,
            "session_id": session_id,
            "test_files": test_files,
        }
    else:
        payload["implementation"] = {
            "transport": "opencode-acp",
            "model_id": model_id,
            "session_id": session_id,
            "stop_reason": str(prompt_res.get("stopReason") or "end_turn"),
            "file_hashes": file_hashes,
            "tree_sha256": tree_hash,
        }
        payload.pop("review", None)

    save_attestation(repo_root, bead_id, payload)
    sign_attestation(bead_id, payload)
    return {
        "ok": True,
        "bead_id": bead_id,
        "phase": phase,
        "model_id": model_id,
        "session_id": session_id,
        "tree_sha256": tree_hash,
        "protected_files": sorted(file_hashes),
    }


def main(argv: list[str] | None = None) -> int:
    """CLI entrypoint for tools.opencode_acp_worker."""
    parser = argparse.ArgumentParser(description="Run OpenCode ACP DeepSeek worker.")
    parser.add_argument("--bead", required=True)
    parser.add_argument("--phase", choices=["red", "green"], required=True)
    parser.add_argument("--prompt", default="")
    parser.add_argument("--prompt-file", type=Path, default=None)
    parser.add_argument("--model", default=os.environ.get("OPENCODE_DEEPSEEK_MODEL", DEFAULT_DEEPSEEK_MODEL))
    parser.add_argument("--verify-cmd", default=None)
    parser.add_argument("--repo-root", type=Path, default=Path.cwd())
    args = parser.parse_args(argv)

    prompt = args.prompt
    if args.prompt_file:
        prompt = args.prompt_file.read_text(encoding="utf-8")
    if not prompt.strip():
        print(json.dumps({"ok": False, "detail": "Provide --prompt or --prompt-file."}))
        return 1

    res = run_opencode_acp_worker(
        repo_root=args.repo_root.resolve(),
        bead_id=args.bead,
        phase=args.phase,
        prompt=prompt,
        model_id=args.model,
        verify_cmd=args.verify_cmd,
    )
    print(json.dumps(res, indent=2))
    return 0 if res.get("ok") else 1


if __name__ == "__main__":
    raise SystemExit(main())
