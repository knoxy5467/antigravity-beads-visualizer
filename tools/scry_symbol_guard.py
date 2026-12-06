# @scry.entry
# id: tools.scry-symbol-guard~5a7e2c11
# kind: code
# summary: >-
#   Compute canonical code hashes, stamp extras.code_hash, and verify @scry.entry blocks across
#   TypeScript and Python source files.
#   Also: scry_symbol_guard, code_hash, verify_file, verify_diff, verify_all, stamp_code_hash
# status: active
# weight: 0.8
# tags: ["topic:workflow", "workflow", "scope:tools", "tools", "scry", "ci"]
# rationale: >-
#   Enforces fresh @scry.entry metadata and code hashes in GitHub CI across TypeScript and Python.
# applies: stamping code hashes, verifying @scry.entry blocks, checking PR diff Scry freshness
# seeded_questions:
#   - "How does scry_symbol_guard.py verify @scry.entry blocks and extras.code_hash in CI?"
#   - "tools.scry_symbol_guard verify_file verify_diff verify_all"
# extras:
#   code_hash: 291aaab1a4337eb8
# @scry.entry.end
"""Canonical code hashing and @scry.entry verification for TypeScript and Python."""

from __future__ import annotations

import argparse
import hashlib
import json
import re
import subprocess
import sys
from pathlib import Path
from typing import Any

import yaml

REPO_ROOT = Path(__file__).resolve().parents[1]
SCRY_SOURCE_PREFIXES = ("src/", "sidecars/", "tools/", ".agents/hooks/")
SCRY_SOURCE_SUFFIXES = frozenset({".ts", ".py"})
SCRY_REQUIRED_KEYS = ("id", "kind", "summary", "status")

SCRY_BLOCK_OPEN_RE = re.compile(r"^\s*(?:#|//)\s*@scry\.(entry|anchor)(?!\.end)\b")
SCRY_BLOCK_CLOSE_RE = re.compile(r"^\s*(?:#|//)\s*@scry\.(entry|anchor)\.end\b")
SCRY_BIND_LINE_RE = re.compile(r"^\s*(?:#|//)\s*@scry\.bind\b")
CODE_HASH_LINE_RE = re.compile(r"^(\s*(?:#|//)\s*code_hash\s*:\s*)([0-9a-fA-F]{16})\s*$")
EXTRAS_HEADER_RE = re.compile(r"^\s*(?:#|//)\s*extras\s*:\s*$")
ENTRY_END_RE = re.compile(r"^\s*(?:#|//)\s*@scry\.entry\.end\b")
PLACEHOLDER_RE = re.compile(r"\b(?:TBD|TODO|PLACEHOLDER|FIXME|XXX)\b", re.IGNORECASE)


def _strip_comment_prefix(line: str) -> str:
    stripped = line.lstrip()
    if stripped.startswith("// "):
        return stripped[3:]
    if stripped.startswith("//"):
        return stripped[2:]
    if stripped.startswith("# "):
        return stripped[2:]
    if stripped.startswith("#"):
        return stripped[1:]
    return line


def _strip_scry_markers(source_text: str) -> str:
    """Remove @scry.entry, @scry.anchor, and @scry.bind comment lines and normalize whitespace."""
    normalized = source_text.replace("\r\n", "\n").replace("\r", "\n")
    out_lines: list[str] = []
    in_block_kind: str | None = None
    for raw_line in normalized.split("\n"):
        if in_block_kind is not None:
            close_m = SCRY_BLOCK_CLOSE_RE.match(raw_line)
            if close_m and close_m.group(1) == in_block_kind:
                in_block_kind = None
            continue
        open_m = SCRY_BLOCK_OPEN_RE.match(raw_line)
        if open_m:
            in_block_kind = open_m.group(1)
            continue
        if SCRY_BIND_LINE_RE.match(raw_line):
            continue
        cleaned = raw_line.rstrip()
        if not cleaned and (not out_lines or not out_lines[-1]):
            continue
        out_lines.append(cleaned)
    while out_lines and not out_lines[0]:
        out_lines.pop(0)
    while out_lines and not out_lines[-1]:
        out_lines.pop()
    return "\n".join(out_lines)


def compute_code_hash(source_text: str) -> str:
    """Return a 16-hex SHA-256 prefix over source_text excluding @scry.* comments."""
    canonical = _strip_scry_markers(source_text)
    return hashlib.sha256(canonical.encode("utf-8")).hexdigest()[:16]


def _extract_entry_metadata(source_text: str) -> tuple[bool, str | None, list[str]]:
    """Parse the first @scry.entry block and return (has_entry, code_hash, errors)."""
    lines = source_text.replace("\r\n", "\n").replace("\r", "\n").split("\n")
    start_idx: int | None = None
    end_idx: int | None = None
    for idx, line in enumerate(lines):
        if start_idx is None:
            m = SCRY_BLOCK_OPEN_RE.match(line)
            if m and m.group(1) == "entry":
                start_idx = idx
            continue
        if ENTRY_END_RE.match(line):
            end_idx = idx
            break
    if start_idx is None:
        return False, None, ["Missing @scry.entry header."]
    if end_idx is None:
        return False, None, ["Unclosed @scry.entry header."]

    inner_lines = lines[start_idx + 1 : end_idx]
    yaml_text = "\n".join(_strip_comment_prefix(line) for line in inner_lines)
    errors: list[str] = []
    if PLACEHOLDER_RE.search(yaml_text):
        errors.append("Placeholder token inside @scry.entry.")

    try:
        parsed = yaml.safe_load(yaml_text)
    except yaml.YAMLError as exc:
        return True, None, [f"Malformed @scry.entry YAML: {exc}"]

    if not isinstance(parsed, dict):
        return True, None, ["@scry.entry YAML must be a mapping."]

    for key in SCRY_REQUIRED_KEYS:
        val = parsed.get(key)
        if not isinstance(val, str) or not val.strip():
            errors.append(f"Missing required @scry.entry key '{key}'.")

    recorded_hash: str | None = None
    extras = parsed.get("extras")
    if isinstance(extras, dict):
        raw_hash = extras.get("code_hash")
        if isinstance(raw_hash, str) and re.fullmatch(r"[0-9a-fA-F]{16}", raw_hash.strip()):
            recorded_hash = raw_hash.strip().lower()

    return True, recorded_hash, errors


def stamp_code_hash(
    source_text: str,
    *,
    code_hash: str | None = None,
    comment_prefix: str = "#",
) -> str:
    """Insert or update extras.code_hash inside the first @scry.entry block."""
    target_hash = code_hash or compute_code_hash(source_text)
    newline = "\r\n" if "\r\n" in source_text else "\n"
    trailing_nl = source_text.endswith(("\n", "\r"))
    lines = source_text.replace("\r\n", "\n").replace("\r", "\n").split("\n")
    if trailing_nl and lines and lines[-1] == "":
        lines.pop()

    start_idx: int | None = None
    end_idx: int | None = None
    extras_idx: int | None = None
    hash_idx: int | None = None

    for idx, line in enumerate(lines):
        if start_idx is None:
            m = SCRY_BLOCK_OPEN_RE.match(line)
            if m and m.group(1) == "entry":
                start_idx = idx
            continue
        if ENTRY_END_RE.match(line):
            end_idx = idx
            break
        if EXTRAS_HEADER_RE.match(line):
            extras_idx = idx
        if CODE_HASH_LINE_RE.match(line):
            hash_idx = idx

    if start_idx is None or end_idx is None:
        return source_text

    if hash_idx is not None:
        lines[hash_idx] = CODE_HASH_LINE_RE.sub(rf"\g<1>{target_hash}", lines[hash_idx])
    elif extras_idx is not None:
        lines.insert(extras_idx + 1, f"{comment_prefix}   code_hash: {target_hash}")
    else:
        lines.insert(end_idx, f"{comment_prefix}   code_hash: {target_hash}")
        lines.insert(end_idx, f"{comment_prefix} extras:")

    joined = newline.join(lines)
    return joined + newline if trailing_nl else joined


def verify_file(file_path: Path, *, require_code_hash: bool = True) -> dict[str, Any]:
    """Verify @scry.entry presence, required keys, and extras.code_hash freshness."""
    text = file_path.read_text(encoding="utf-8")
    has_entry, recorded_hash, errors = _extract_entry_metadata(text)
    expected_hash = compute_code_hash(text)

    if has_entry and require_code_hash:
        if recorded_hash is None:
            errors.append("Missing extras.code_hash in @scry.entry.")
        elif recorded_hash != expected_hash:
            errors.append(f"Stale extras.code_hash ({recorded_hash} != {expected_hash}).")

    return {
        "path": file_path.as_posix(),
        "ok": len(errors) == 0,
        "expected_code_hash": expected_hash,
        "recorded_code_hash": recorded_hash,
        "errors": errors,
    }


def list_tracked_source_files(repo_root: Path = REPO_ROOT) -> list[Path]:
    """Return tracked TypeScript and Python source files under src/, sidecars/, and tools/."""
    files: list[Path] = []
    for prefix in SCRY_SOURCE_PREFIXES:
        base = repo_root / prefix.rstrip("/")
        if not base.is_dir():
            continue
        for item in sorted(base.rglob("*")):
            if not item.is_file():
                continue
            if item.name == "__init__.py":
                continue
            if item.suffix.lower() not in SCRY_SOURCE_SUFFIXES:
                continue
            if "__pycache__" in item.parts or "node_modules" in item.parts:
                continue
            files.append(item)
    return files


def verify_all(repo_root: Path = REPO_ROOT, *, require_code_hash: bool = True) -> dict[str, Any]:
    """Verify all source files under src/, sidecars/, and tools/."""
    results = [verify_file(path, require_code_hash=require_code_hash) for path in list_tracked_source_files(repo_root)]
    failures = [item for item in results if not item["ok"]]
    return {
        "ok": len(failures) == 0,
        "checked": len(results),
        "failures": failures,
    }


def verify_diff(
    repo_root: Path,
    base_ref: str,
    head_ref: str,
    *,
    require_code_hash: bool = True,
) -> dict[str, Any]:
    """Verify @scry.entry blocks and code hashes on files added or modified in git diff."""
    proc = subprocess.run(  # noqa: S603 - fixed git diff command
        ["git", "diff", "--name-status", "--diff-filter=AM", f"{base_ref}...{head_ref}"],  # noqa: S607
        cwd=str(repo_root),
        capture_output=True,
        text=True,
        timeout=20,
        check=False,
    )
    if proc.returncode != 0:
        return {"ok": False, "checked": 0, "failures": [{"path": "", "errors": [proc.stderr.strip()]}]}

    results: list[dict[str, Any]] = []
    for raw in proc.stdout.splitlines():
        parts = raw.strip().split("\t", 1)
        if len(parts) != 2:
            continue
        rel_path = parts[1].strip().replace("\\", "/")
        if not rel_path.startswith(SCRY_SOURCE_PREFIXES):
            continue
        target = repo_root / rel_path
        if not target.is_file() or target.name == "__init__.py" or target.suffix.lower() not in SCRY_SOURCE_SUFFIXES:
            continue
        results.append(verify_file(target, require_code_hash=require_code_hash))

    failures = [item for item in results if not item["ok"]]
    return {
        "ok": len(failures) == 0,
        "checked": len(results),
        "failures": failures,
    }


def stamp_files(paths: list[Path]) -> list[str]:
    """Stamp fresh extras.code_hash values on every given file."""
    updated: list[str] = []
    for path in paths:
        prefix = "//" if path.suffix.lower() == ".ts" else "#"
        original = path.read_text(encoding="utf-8")
        stamped = stamp_code_hash(original, comment_prefix=prefix)
        if stamped != original:
            path.write_text(stamped, encoding="utf-8")
            updated.append(path.as_posix())
    return updated


def main(argv: list[str] | None = None) -> int:
    """CLI entrypoint for Scry block and code_hash CI checks."""
    parser = argparse.ArgumentParser(description="Verify and stamp @scry.entry code_hash headers.")
    sub = parser.add_subparsers(dest="command", required=True)

    p_stamp = sub.add_parser("stamp")
    p_stamp.add_argument("--all", action="store_true")
    p_stamp.add_argument("--repo-root", default=str(REPO_ROOT))
    p_stamp.add_argument("files", nargs="*")

    p_file = sub.add_parser("verify-file")
    p_file.add_argument("file")

    p_all = sub.add_parser("verify-all")
    p_all.add_argument("--repo-root", default=str(REPO_ROOT))

    p_diff = sub.add_parser("verify-diff")
    p_diff.add_argument("--repo-root", default=str(REPO_ROOT))
    p_diff.add_argument("--base-ref", default="origin/main")
    p_diff.add_argument("--head-ref", default="HEAD")

    args = parser.parse_args(argv)
    if args.command == "stamp":
        repo_root = Path(args.repo_root)
        targets = list_tracked_source_files(repo_root) if args.all else [Path(f) for f in args.files]
        updated = stamp_files(targets)
        print(json.dumps({"ok": True, "updated": updated}, indent=2))
        return 0
    if args.command == "verify-file":
        res = verify_file(Path(args.file))
        print(json.dumps(res, indent=2))
        return 0 if res["ok"] else 1
    if args.command == "verify-all":
        res = verify_all(Path(args.repo_root))
        print(json.dumps(res, indent=2))
        return 0 if res["ok"] else 1
    if args.command == "verify-diff":
        res = verify_diff(Path(args.repo_root), args.base_ref, args.head_ref)
        print(json.dumps(res, indent=2))
        return 0 if res["ok"] else 1
    return 1


if __name__ == "__main__":
    sys.exit(main())
