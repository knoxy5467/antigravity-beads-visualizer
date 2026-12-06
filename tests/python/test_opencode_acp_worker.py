"""Unit tests for tools.opencode_acp_worker."""

from __future__ import annotations

import json
import subprocess
from pathlib import Path

from tools.opencode_acp_worker import run_opencode_acp_worker


def test_opencode_acp_worker_rejects_non_deepseek_model(tmp_path: Path) -> None:
    """Verify worker refuses any model ID that does not target DeepSeek."""
    res = run_opencode_acp_worker(
        repo_root=tmp_path,
        bead_id="bv-qiz",
        phase="green",
        prompt="Implement feature",
        model_id="anthropic/claude-haiku-4.5",
    )
    assert res["ok"] is False
    assert "deepseek" in res["detail"].lower()


def test_opencode_acp_worker_runs_acp_protocol_and_writes_signed_attestation(
    tmp_path: Path, monkeypatch
) -> None:
    """Verify ACP initialize/session/set_config_option/prompt handshake and attestation."""
    monkeypatch.setenv("BEADS_PLUGIN_DATA", str(tmp_path / "plugin_data"))
    monkeypatch.delenv("GITHUB_ACTIONS", raising=False)

    (tmp_path / "tests" / "unit").mkdir(parents=True)
    (tmp_path / "src").mkdir(parents=True)
    (tmp_path / "tests" / "unit" / "sample.test.ts").write_text("test\n", encoding="utf-8")
    target_src = tmp_path / "src" / "sample.ts"
    target_src.write_text("export const v = 1;\n", encoding="utf-8")

    import tools.opencode_acp_worker as worker_mod

    monkeypatch.setattr(
        worker_mod,
        "verify_bead_ready_for_worker",
        lambda _root, _bead_id: (True, "ok"),
    )
    monkeypatch.setattr(
        worker_mod,
        "get_changed_files",
        lambda _root: ["tests/unit/sample.test.ts", "src/sample.ts"],
    )
    monkeypatch.setattr(
        worker_mod,
        "stamp_scry_if_available",
        lambda _root: None,
    )

    recorded_rpc: list[dict] = []

    class FakeProc:
        def __init__(self) -> None:
            self.returncode = 0
            self.stdin = _FakeStdin(self)
            self.stdout = _FakeStdout(self)
            self.stderr = _FakeEmptyStream()
            self._queue: list[str] = []

        def terminate(self) -> None:
            return None

        def wait(self, timeout: int | None = None) -> int:
            return 0

    class _FakeEmptyStream:
        def read(self) -> str:
            return ""

    class _FakeStdin:
        def __init__(self, proc: FakeProc) -> None:
            self.proc = proc

        def write(self, data: str) -> int:
            for line in data.splitlines():
                if not line.strip():
                    continue
                msg = json.loads(line)
                recorded_rpc.append(msg)
                rid = msg.get("id")
                method = msg.get("method")
                if method == "initialize":
                    resp = {"jsonrpc": "2.0", "id": rid, "result": {"protocolVersion": 1}}
                elif method == "session/new":
                    resp = {
                        "jsonrpc": "2.0",
                        "id": rid,
                        "result": {
                            "sessionId": "acp-sess-99",
                            "configOptions": [
                                {
                                    "id": "model",
                                    "options": [{"value": "opencode-go/deepseek-v4.1-flash"}],
                                },
                                {
                                    "id": "mode",
                                    "options": [{"value": "worker"}],
                                },
                            ],
                        },
                    }
                elif method in {"session/set_config_option", "session/prompt"}:
                    resp = {"jsonrpc": "2.0", "id": rid, "result": {"stopReason": "end_turn"}}
                else:
                    resp = {"jsonrpc": "2.0", "id": rid, "result": {}}
                self.proc._queue.append(json.dumps(resp) + "\n")
            return len(data)

        def flush(self) -> None:
            return None

    class _FakeStdout:
        def __init__(self, proc: FakeProc) -> None:
            self.proc = proc

        def readline(self) -> str:
            return self.proc._queue.pop(0) if self.proc._queue else ""

    monkeypatch.setattr(subprocess, "Popen", lambda *a, **kw: FakeProc())

    res = run_opencode_acp_worker(
        repo_root=tmp_path,
        bead_id="bv-qiz",
        phase="green",
        prompt="Implement src/sample.ts",
        model_id="opencode-go/deepseek-v4.1-flash",
    )
    assert res["ok"] is True
    assert res["session_id"] == "acp-sess-99"
    methods = [m["method"] for m in recorded_rpc]
    assert methods == [
        "initialize",
        "session/new",
        "session/set_config_option",
        "session/set_config_option",
        "session/prompt",
    ]
    att_file = tmp_path / ".beads" / "attestations" / "bv-qiz.json"
    assert att_file.is_file()
    att = json.loads(att_file.read_text(encoding="utf-8"))
    assert att["implementation"]["transport"] == "opencode-acp"
    assert att["implementation"]["model_id"] == "opencode-go/deepseek-v4.1-flash"
    assert "src/sample.ts" in att["implementation"]["file_hashes"]


def test_opencode_fallback_config_orders_deepseek_chain() -> None:
    """Verify .opencode/opencode-fallback.jsonc orders opencode-go then commandcode DeepSeek."""
    import re

    cfg_path = Path(__file__).resolve().parents[2] / ".opencode" / "opencode-fallback.jsonc"
    assert cfg_path.is_file()
    raw = re.sub(r"^\s*//.*$", "", cfg_path.read_text(encoding="utf-8"), flags=re.MULTILINE)
    cfg = json.loads(raw)
    assert cfg["enabled"] is True
    assert cfg["fallback_models"][:3] == [
        "opencode-go/deepseek-v4.1-flash",
        "commandcode/deepseek/deepseek-v4.1-flash",
        "commandcode/deepseek/deepseek-v4.1-flash-fast",
    ]
    assert cfg["agents"]["worker"]["fallback_models"] == cfg["fallback_models"]
