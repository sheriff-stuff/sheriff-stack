#!/usr/bin/env python3
"""Collect local Claude Code sessions and installed skills for scoring.

Scans Claude Code project history, discovers project, user and plugin
skills, detects which sessions used which skills, and emits:

  <out>/inventory.json        - skills, per-session stats, sampling decisions
  <out>/transcripts/<id>.md   - condensed transcripts for sampled sessions

Everything runs locally; nothing is uploaded. Python 3.9+, stdlib only.
"""

import argparse
import hashlib
import json
import os
import re
import subprocess
import sys
from datetime import datetime, timedelta, timezone
from functools import lru_cache
from pathlib import Path

MAX_MSG_CHARS = 1500
MAX_TOOL_CHARS = 500

CODE_EDIT_HINTS = ("edit_file", "create_file", "str_replace", "write_file")
CLAUDE_CODE_EDIT_TOOLS = {"Edit", "MultiEdit", "NotebookEdit", "Write"}


def parse_args():
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument(
        "--claude-home",
        default=os.environ.get("CLAUDE_CONFIG_DIR", "~/.claude"),
        help="Claude Code config directory (default: CLAUDE_CONFIG_DIR or ~/.claude)",
    )
    p.add_argument(
        "--repo",
        action="append",
        default=[],
        help="project to include (repeatable; default: git root of cwd, else cwd)",
    )
    p.add_argument(
        "--all-conversations",
        action="store_true",
        help="score conversations from every project represented in local history",
    )
    p.add_argument("--include-global-skills", action="store_true",
                   help="also discover <claude-home>/skills and the skills of installed plugins")
    p.add_argument("--days", type=int, default=45, help="only consider sessions modified in the last N days")
    p.add_argument("--max-sessions", type=int, default=12, help="max sessions to sample for scoring")
    p.add_argument("--per-skill", type=int, default=3, help="max sampled sessions per skill")
    p.add_argument("--no-skill", type=int, default=4, help="max sampled sessions that used no skill")
    p.add_argument("--skills-dir", action="append", default=[], help="extra skills directory to scan (repeatable)")
    p.add_argument("--include-subagents", action="store_true", help="include subagent sessions")
    p.add_argument("--out", default="./bounty-hunter-report")
    return p.parse_args()


def resolve_repo(repo_arg) -> Path:
    if repo_arg:
        return Path(repo_arg).expanduser().resolve()
    try:
        res = subprocess.run(
            ["git", "rev-parse", "--show-toplevel"], capture_output=True, text=True, timeout=10
        )
        if res.returncode == 0 and res.stdout.strip():
            return Path(res.stdout.strip()).resolve()
    except (subprocess.TimeoutExpired, OSError):
        pass
    return Path.cwd().resolve()


def resolve_repos(repo_args):
    if not repo_args:
        return [resolve_repo(None)]
    repos = []
    seen = set()
    for value in repo_args:
        repo = resolve_repo(value)
        if repo in seen:
            continue
        seen.add(repo)
        repos.append(repo)
    return repos


def read_json(path: Path):
    try:
        return json.loads(path.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return None


def skill_record(name, skill_md: Path, scope, source_path=None, plugin=None):
    try:
        text = skill_md.read_text(encoding="utf-8", errors="replace")
        stat = skill_md.stat()
    except OSError:
        return None
    desc = ""
    m = re.search(r"^description:\s*(.+)$", text, re.MULTILINE)
    if m:
        desc = m.group(1).strip().strip("\"'")[:300]
    return {
        "name": name,
        "scope": scope,
        "plugin": plugin,
        "path": str(source_path or skill_md),
        "installed_path": str(skill_md),
        "description": desc,
        "bytes": stat.st_size,
        "modified_at": datetime.fromtimestamp(stat.st_mtime, tz=timezone.utc).isoformat(),
    }


def same_path(a, b) -> bool:
    try:
        return Path(a).resolve() == Path(b).resolve()
    except OSError:
        return False


def git_remote_urls(repo: Path):
    """Read remote URLs from .git/config without starting git."""
    config = repo / ".git" / "config"
    try:
        text = config.read_text(encoding="utf-8", errors="replace")
    except OSError:
        return []
    return re.findall(r"^\s*url\s*=\s*(\S+)", text, re.MULTILINE)


def normalize_repo_slug(value: str) -> str:
    value = value.strip().lower().rstrip("/")
    if value.endswith(".git"):
        value = value[:-4]
    value = value.replace(":", "/")
    return "/".join(value.split("/")[-2:])


class LocalClones:
    """Find local git checkouts of a remote repository, such as owner/repo."""

    def __init__(self, repos):
        candidates = set()
        for root in [Path.home(), *(repo.parent for repo in repos)]:
            try:
                candidates.update(child for child in root.iterdir() if (child / ".git").is_dir())
            except OSError:
                continue
        candidates.update(repo for repo in repos if (repo / ".git").is_dir())
        self._by_slug = {}
        for repo in sorted(candidates):
            for url in git_remote_urls(repo):
                self._by_slug.setdefault(normalize_repo_slug(url), repo)

    def find(self, remote: str):
        if not remote:
            return None
        return self._by_slug.get(normalize_repo_slug(remote))


def remote_of(source):
    """Return the remote repository named by a marketplace or plugin source."""
    if not isinstance(source, dict):
        return None
    return source.get("repo") or source.get("url")


def plugin_source_root(plugin_name, marketplace, clones: LocalClones):
    """Return the editable local directory a plugin is built from, or None."""
    if not marketplace:
        return None
    mp_source = marketplace.get("source") or {}
    if mp_source.get("source") == "directory":
        mp_root = Path(mp_source["path"]) if mp_source.get("path") else None
    else:
        mp_root = clones.find(remote_of(mp_source))
    listing = {}
    install_location = marketplace.get("installLocation")
    for listing_root in (mp_root, Path(install_location) if install_location else None):
        if listing_root and not listing:
            listing = read_json(listing_root / ".claude-plugin" / "marketplace.json") or {}
    entry = next(
        (p for p in listing.get("plugins", []) if p.get("name") == plugin_name),
        None,
    )
    if entry is None:
        return None
    plugin_source = entry.get("source")
    if isinstance(plugin_source, str):
        return (mp_root / plugin_source).resolve() if mp_root else None
    clone = clones.find(remote_of(plugin_source))
    if clone and isinstance(plugin_source, dict) and plugin_source.get("path"):
        return clone / plugin_source["path"]
    return clone


def discover_plugin_skills(claude_home: Path, repos):
    """Skills from installed, enabled plugins, named the way the Skill tool calls them."""
    plugins_dir = claude_home / "plugins"
    installed = (read_json(plugins_dir / "installed_plugins.json") or {}).get("plugins", {})
    marketplaces = read_json(plugins_dir / "known_marketplaces.json") or {}
    enabled = (read_json(claude_home / "settings.json") or {}).get("enabledPlugins", {})
    clones = LocalClones(repos)

    skills = {}
    for key, installs in sorted(installed.items()):
        if enabled.get(key) is False:
            continue
        plugin_name, _, marketplace_name = key.partition("@")
        for install in installs:
            scope = install.get("scope")
            if scope != "user" and not any(same_path(install.get("projectPath", ""), r) for r in repos):
                continue
            install_path = Path(install.get("installPath", ""))
            skills_root = install_path / "skills"
            if not skills_root.is_dir():
                continue
            source_root = plugin_source_root(plugin_name, marketplaces.get(marketplace_name), clones)
            for skill_md in sorted(skills_root.rglob("SKILL.md")):
                name = f"{plugin_name}:{skill_md.parent.name}"
                if name in skills:
                    continue
                source = None
                if source_root:
                    candidate = source_root / skill_md.relative_to(install_path)
                    source = candidate if candidate.is_file() else None
                record = skill_record(name, skill_md, "plugin", source, plugin=key)
                if record:
                    skills[name] = record
            break
    return skills


def discover_skills(repos, claude_home: Path, extra_dirs, include_global: bool):
    if isinstance(repos, Path):
        repos = [repos]
    roots = [(repo / ".claude" / "skills", "project") for repo in repos]
    if include_global:
        roots.append((claude_home / "skills", "user"))
    roots += [(Path(d).expanduser(), "extra") for d in extra_dirs]

    skills = {}
    for root, scope in roots:
        if not root.is_dir():
            continue
        for skill_md in sorted(root.glob("*/SKILL.md")):
            name = skill_md.parent.name
            if name in skills:
                continue
            record = skill_record(name, skill_md, scope, source_path=skill_md.resolve())
            if record:
                skills[name] = record
    if include_global:
        for name, record in discover_plugin_skills(claude_home, repos).items():
            skills.setdefault(name, record)
    return skills


def find_claude_session_files(claude_home: Path, cutoff: datetime, include_subagents: bool):
    """Find recent Claude Code parent sessions and, optionally, sidechains."""
    projects = claude_home / "projects"
    if not projects.is_dir():
        return []

    candidates = list(projects.glob("*/*.jsonl"))
    if include_subagents:
        candidates.extend(projects.glob("*/*/subagents/*.jsonl"))

    files = []
    for path in candidates:
        try:
            mtime = datetime.fromtimestamp(path.stat().st_mtime, tz=timezone.utc)
        except OSError:
            continue
        if mtime >= cutoff:
            files.append((mtime, path))
    files.sort(key=lambda item: item[0], reverse=True)
    return files


def truncate(text: str, limit: int) -> str:
    text = text.strip()
    if len(text) <= limit:
        return text
    return text[:limit] + f" …[truncated {len(text) - limit} chars]"


def extract_text(content) -> str:
    if isinstance(content, str):
        return content
    parts = []
    if isinstance(content, list):
        for block in content:
            if isinstance(block, dict):
                t = block.get("text") or block.get("content") or ""
                if isinstance(t, str) and t:
                    parts.append(t)
            elif isinstance(block, str):
                parts.append(block)
    return "\n".join(parts)


def iter_jsonl_records(path: Path):
    """Yield every valid JSON object without loading the whole file."""
    stream = path.open("r", encoding="utf-8", errors="replace")

    def records():
        with stream:
            for line in stream:
                try:
                    yield json.loads(line)
                except (json.JSONDecodeError, ValueError):
                    continue

    return records()


def detect_skill_candidates(text: str):
    """Extract possible installed-skill names from one tool argument payload."""
    normalized = text.replace("\\", "/")
    candidates = set(re.findall(r"(?:^|/)skills/+([^/]+)/+", normalized))
    candidates.update(re.findall(
        r'"(?:skill|name|bundled_skill_id)"\s*:\s*"([^"]+)"',
        normalized,
    ))
    return candidates


def parse_claude_session(path: Path, include_subagents: bool):
    """Normalize one Claude Code JSONL session to the shared transcript shape."""
    try:
        records = iter_jsonl_records(path)
    except OSError:
        return None

    meta = {}
    stats = {
        "user_turns": 0,
        "assistant_turns": 0,
        "tool_calls": 0,
        "repeated_tool_calls": 0,
        "error_outputs": 0,
    }
    entries = []
    seen_calls = {}
    seen_assistant_messages = set()
    used_tool_names = set()
    skills_used = set()
    has_code_edit_hint = False
    first_ts = last_ts = None
    is_sidechain = False

    for obj in records:
        ts = obj.get("timestamp")
        if ts:
            first_ts = first_ts or ts
            last_ts = ts

        if obj.get("isSidechain"):
            is_sidechain = True
            if not include_subagents:
                return None

        if not meta and obj.get("sessionId"):
            session_id = obj.get("sessionId")
            agent_id = obj.get("agentId")
            meta = {
                "id": f"{session_id}-{agent_id}" if agent_id else session_id,
                "cwd": obj.get("cwd"),
                "started_at": ts,
                "originator": "claude-code",
                "thread_source": "subagent" if obj.get("isSidechain") else None,
                "cli_version": obj.get("version"),
                "entrypoint": obj.get("entrypoint"),
            }
        elif meta:
            meta["cwd"] = meta.get("cwd") or obj.get("cwd")
            meta["started_at"] = meta.get("started_at") or ts
            meta["cli_version"] = meta.get("cli_version") or obj.get("version")
            meta["entrypoint"] = meta.get("entrypoint") or obj.get("entrypoint")
            agent_id = obj.get("agentId")
            if agent_id and not meta["id"].endswith(f"-{agent_id}"):
                meta["id"] = f"{obj.get('sessionId') or meta['id']}-{agent_id}"

        record_type = obj.get("type")
        message = obj.get("message")
        if record_type not in ("user", "assistant") or not isinstance(message, dict):
            continue

        role = message.get("role") or record_type
        content = message.get("content")
        blocks = content if isinstance(content, list) else [{"type": "text", "text": content}]
        has_user_text = False

        if role == "assistant":
            message_id = message.get("id") or obj.get("uuid")
            if message_id and message_id not in seen_assistant_messages:
                seen_assistant_messages.add(message_id)
                stats["assistant_turns"] += 1

        for block in blocks:
            if not isinstance(block, dict):
                continue
            block_type = block.get("type")
            if block_type == "text":
                text = block.get("text")
                if not isinstance(text, str) or not text or looks_injected(text):
                    continue
                if role == "user":
                    has_user_text = True
                    entries.append(("user", truncate(text, MAX_MSG_CHARS)))
                elif role == "assistant":
                    entries.append(("assistant", truncate(text, MAX_MSG_CHARS)))
            elif block_type == "tool_use":
                stats["tool_calls"] += 1
                name = str(block.get("name") or "unknown")
                args = block.get("input") or {}
                args_text = args if isinstance(args, str) else json.dumps(args, ensure_ascii=False)
                key = hashlib.sha1((name + args_text).encode()).hexdigest()
                seen_calls[key] = seen_calls.get(key, 0) + 1
                if seen_calls[key] > 1:
                    stats["repeated_tool_calls"] += 1
                used_tool_names.add(name)
                skills_used.update(detect_skill_candidates(args_text))
                has_code_edit_hint = has_code_edit_hint or any(
                    hint in args_text for hint in CODE_EDIT_HINTS
                )
                if name == "Skill" and isinstance(args, dict):
                    skill_name = args.get("skill")
                    if skill_name:
                        skills_used.add(skill_name)
                entries.append((f"tool:{name}", truncate(args_text, MAX_TOOL_CHARS)))
            elif block_type == "tool_result":
                result = extract_text(block.get("content"))
                low = result[:2000].lower()
                if block.get("is_error") or "error" in low or "failed" in low or "traceback" in low:
                    stats["error_outputs"] += 1
                entries.append(("output", truncate(result, MAX_TOOL_CHARS)))

        if role == "user" and has_user_text:
            stats["user_turns"] += 1

    if not meta:
        meta = {
            "id": path.stem,
            "cwd": None,
            "started_at": first_ts,
            "originator": "claude-code",
            "thread_source": "subagent" if is_sidechain else None,
        }
    elif is_sidechain:
        meta["thread_source"] = "subagent"

    stats["first_ts"] = first_ts
    stats["last_ts"] = last_ts
    stats["has_code_edits"] = (
        bool(used_tool_names & CLAUDE_CODE_EDIT_TOOLS)
        or has_code_edit_hint
    )
    return meta, stats, entries, sorted(skills_used)


def looks_injected(text: str) -> bool:
    head = text.lstrip()[:80]
    return head.startswith("<") and any(
        tag in head
        for tag in (
            "environment_context", "user_instructions", "ENVIRONMENT", "system-reminder",
            "permissions", "collaboration_mode", "recommended_plugins", "turn_context",
            "user_info",
        )
    )



CHUNK_BYTES = 50_000
STRONG_EDGE_MIN_BYTES = 20_000
STRONG_EDGE_TIE_BYTES = 5_000
TRANSCRIPT_HEADER_LINES = 8
COMMIT_RE = re.compile(r"\bgit\b[^\n]{0,60}?\bcommit\b")
COMPACTION_PREFIX = "This session is being continued"
STRONG_EDGES_STRONGEST_FIRST = ("user message", "compaction", "after commit", "Skill call")


def entry_block(role, text) -> str:
    return f"[{role}] {text}\n\n"


def strong_edge(entries, i):
    role, text = entries[i]
    if role == "tool:Poll":
        return None
    if role == "user":
        return "compaction" if text.startswith(COMPACTION_PREFIX) else "user message"
    if (i >= 2 and entries[i - 1][0] == "output" and entries[i - 2][0].startswith("tool:")
            and COMMIT_RE.search(entries[i - 2][1])):
        return "after commit"
    if role == "tool:Skill":
        return "Skill call"
    return None


def last_cut_within_size_limit(pos, start):
    last = start + 1
    while last + 1 < len(pos) and pos[last + 1] - pos[start] <= CHUNK_BYTES:
        last += 1
    return last


def strongest_late_cut(entries, pos, start, cuts):
    strong = [(i, strong_edge(entries, i)) for i in cuts
              if pos[i] - pos[start] >= STRONG_EDGE_MIN_BYTES and strong_edge(entries, i)]
    if not strong:
        return None
    last = strong[-1][0]
    near_last = [(i, edge) for i, edge in strong if pos[last] - pos[i] < STRONG_EDGE_TIE_BYTES]
    return min(near_last, key=lambda cut: (STRONG_EDGES_STRONGEST_FIRST.index(cut[1]), -cut[0]))


def last_cut_before_assistant_message(entries, cuts):
    return next(((i, "assistant message") for i in reversed(cuts) if entries[i][0] == "assistant"), None)


def last_cut_before_tool_call(entries, cuts):
    return next(((i, "tool call") for i in reversed(cuts)
                 if entries[i][0].startswith("tool:") and entries[i][0] != "tool:Poll"), None)


def size_limit_cut(entries, cuts):
    cut = cuts[-1]
    while cut > cuts[0] and entries[cut][0] == "tool:Poll":
        cut -= 1
    return cut, "size limit"


def chunk_entries(entries):
    """Cut entries into unbroken chunks of at most CHUNK_BYTES, at natural edges.

A scorer skims a long transcript but reads a 50 KB chunk in full, so each
chunk goes to its own reader. Each chunk should make sense alone. The cut:

1. Never falls inside an entry.
2. Falls at the last strong edge before CHUNK_BYTES. From strongest to
   weakest: before a user message, before a compaction (the agent restarted
   from a summary), after a commit (a piece of work is closed), before a
   Skill call (a new phase starts). Strong edges less than
   STRONG_EDGE_TIE_BYTES apart go to the stronger one.
3. Counts a strong edge only from STRONG_EDGE_MIN_BYTES into the chunk.
   An early commit would otherwise make a tiny chunk.
4. Otherwise falls before the last assistant message, with no minimum: a
   chunk that starts where the agent states its next step is worth being
   small. Build sessions can go 300 KB without a strong edge.
5. Otherwise falls before the last tool call, but never before a Poll,
   which collects the output of the REPL call before it.

Returns (start, end, reason) tuples, where end is exclusive and reason
names the edge the chunk starts at.
"""
    pos = [0]
    for role, text in entries:
        pos.append(pos[-1] + len(entry_block(role, text).encode("utf-8")))
    chunks = []
    start, start_reason, n = 0, "session start", len(entries)
    while start < n:
        if pos[n] - pos[start] <= CHUNK_BYTES:
            chunks.append((start, n, start_reason))
            break
        cuts = range(start + 1, last_cut_within_size_limit(pos, start) + 1)
        cut, cut_reason = (
            strongest_late_cut(entries, pos, start, cuts)
            or last_cut_before_assistant_message(entries, cuts)
            or last_cut_before_tool_call(entries, cuts)
            or size_limit_cut(entries, cuts)
        )
        chunks.append((start, cut, start_reason))
        start, start_reason = cut, cut_reason
    return chunks


def entry_start_lines(entries):
    """1-based line of each entry in the rendered transcript, plus the line after the last."""
    lines, line = [], TRANSCRIPT_HEADER_LINES + 1
    for role, text in entries:
        lines.append(line)
        line += entry_block(role, text).count("\n")
    lines.append(line)
    return lines


def write_chunks(session_dir: Path, transcript_path: Path, sid, entries):
    """Write outline.md and chunk-NN.md for one session; return their paths."""
    session_dir.mkdir(parents=True, exist_ok=True)
    lines = entry_start_lines(entries)
    task = next((text for role, text in entries if role == "user"), "(none)")

    outline = [f"# Outline of session {sid}", f"- full transcript: {transcript_path}", ""]
    for i, (role, text) in enumerate(entries):
        is_commit = role.startswith("tool:") and COMMIT_RE.search(text)
        if role in ("user", "assistant") or role == "tool:Skill" or is_commit:
            outline.append(f"L{lines[i]} {entry_block(role, text)}")
    outline_path = session_dir / "outline.md"
    outline_path.write_text("\n".join(outline), encoding="utf-8")

    chunks = chunk_entries(entries)
    paths = []
    for k, (start, end, reason) in enumerate(chunks, 1):
        header = [
            f"# Session {sid}, chunk {k} of {len(chunks)}",
            f"- full transcript: {transcript_path}, lines {lines[start]} to {lines[end] - 1}",
            f"- starts at: {reason}",
            f"- session task: {truncate(task, 500)}",
            "",
        ]
        body = "".join(entry_block(role, text) for role, text in entries[start:end])
        path = session_dir / f"chunk-{k:02d}.md"
        path.write_text("\n".join(header) + "\n" + body, encoding="utf-8")
        paths.append(str(path))
    return str(outline_path), paths


def render_transcript(meta, stats, skills_used, entries) -> str:
    lines = [
        f"# Session {meta.get('id')}",
        f"- cwd: {meta.get('cwd')}",
        f"- started: {meta.get('started_at') or stats.get('first_ts')}",
        f"- skills detected: {', '.join(skills_used) or '(none)'}",
        f"- stats: {stats['user_turns']} user turns, {stats['assistant_turns']} assistant turns, "
        f"{stats['tool_calls']} tool calls ({stats['repeated_tool_calls']} repeated), "
        f"{stats['error_outputs']} error-ish outputs, code edits: {stats['has_code_edits']}",
        "",
        "## Condensed transcript",
        "",
    ]
    for role, text in entries:
        lines.append(f"[{role}] {text}")
        lines.append("")
    return "\n".join(lines)


@lru_cache(maxsize=None)
def git_common_dir(path: Path):
    """Return the .git directory shared by a checkout and all its worktrees, or None."""
    if not path.is_dir():
        return None
    try:
        res = subprocess.run(
            ["git", "-C", str(path), "rev-parse", "--path-format=absolute", "--git-common-dir"],
            capture_output=True, text=True, timeout=10,
        )
    except (subprocess.TimeoutExpired, OSError):
        return None
    if res.returncode != 0 or not res.stdout.strip():
        return None
    return Path(res.stdout.strip()).resolve()


def session_matches_repo(cwd, repo: Path) -> bool:
    """True when a session's recorded cwd belongs to this repo.

    Three ways to match:
    1. cwd is inside the repo root.
    2. cwd is in a git worktree of the same repository, wherever that
       worktree is on disk.
    3. cwd's trailing directory name equals the repo's name, for sessions
       imported from another machine where the checkout path differs.
       This can over-match when two projects share a directory name.
    """
    if not cwd:
        return False
    p = Path(cwd)
    try:
        if p.resolve().is_relative_to(repo):
            return True
    except OSError:
        pass  # cwd from another machine may not exist locally
    try:
        common = git_common_dir(p.resolve())
    except OSError:
        common = None
    if common is not None and common == git_common_dir(repo):
        return True
    return p.name == repo.name or repo.name in p.parts


def session_matches_repos(cwd, repos) -> bool:
    return any(session_matches_repo(cwd, repo) for repo in repos)


def infer_session_repos(sessions):
    repos = []
    seen = set()
    for session in sessions:
        cwd = session["meta"].get("cwd")
        if not cwd:
            continue
        path = Path(cwd).expanduser()
        if not path.is_dir():
            continue
        try:
            result = subprocess.run(
                ["git", "-C", str(path), "rev-parse", "--show-toplevel"],
                capture_output=True,
                text=True,
                timeout=10,
            )
        except (subprocess.TimeoutExpired, OSError):
            continue
        if result.returncode != 0 or not result.stdout.strip():
            continue
        repo = Path(result.stdout.strip()).resolve()
        if repo in seen:
            continue
        seen.add(repo)
        repos.append(repo)
    return repos


def normalize_path_text(text: str) -> str:
    """Make Windows and JSON-escaped paths comparable with forward-slash paths."""
    return re.sub(r"/+", "/", text.replace("\\", "/")).lower()


def detect_skills_from_entries(entries, skills):
    """Find skills a session used from Skill tool calls or reads of their SKILL.md."""
    tool_text = "\n".join(text for role, text in entries if role.startswith("tool:"))
    path_text = normalize_path_text(tool_text)
    detected = set()
    for name, record in skills.items():
        markers = (f'"skill": "{name}"',)
        if any(marker in tool_text for marker in markers):
            detected.add(name)
        elif any(normalize_path_text(record[key]) in path_text for key in ("path", "installed_path")):
            detected.add(name)
    return detected


def main():
    args = parse_args()
    if args.all_conversations and args.repo:
        print(
            "error: --all-conversations cannot be combined with --repo",
            file=sys.stderr,
        )
        sys.exit(2)
    claude_home = Path(args.claude_home).expanduser()
    out_dir = Path(args.out).expanduser()
    transcripts_dir = out_dir / "transcripts"

    if not (claude_home / "projects").is_dir():
        print(
            f"error: Claude Code project history not found at {claude_home / 'projects'}",
            file=sys.stderr,
        )
        sys.exit(1)
    transcripts_dir.mkdir(parents=True, exist_ok=True)

    repos = [] if args.all_conversations else resolve_repos(args.repo)
    skills = discover_skills(repos, claude_home, args.skills_dir, args.include_global_skills)
    cutoff = datetime.now(timezone.utc) - timedelta(days=args.days)

    sessions = []
    in_scope_count = 0
    session_files = find_claude_session_files(claude_home, cutoff, args.include_subagents)
    for mtime, path in session_files:
        parsed = parse_claude_session(path, args.include_subagents)
        if parsed is None:
            continue
        meta, stats, entries, skills_used = parsed
        if not args.all_conversations and not session_matches_repos(meta.get("cwd"), repos):
            continue
        in_scope_count += 1
        if stats["assistant_turns"] < 1 or stats["tool_calls"] < 1:
            continue
        sessions.append({
            "meta": meta,
            "stats": stats,
            "skills_used": skills_used,
            "file": str(path),
            "modified_at": mtime.isoformat(),
            "_entries": entries,
        })

    if args.all_conversations:
        repos = infer_session_repos(sessions)
        skills = discover_skills(repos, claude_home, args.skills_dir, args.include_global_skills)
    installed_skill_names = set(skills)
    for session in sessions:
        detected = detect_skills_from_entries(session["_entries"], skills)
        session["skills_used"] = sorted(
            (set(session["skills_used"]) | detected) & installed_skill_names
        )

    sessions.sort(key=lambda session: session["modified_at"], reverse=True)

    # Sample: newest-first, up to per-skill sessions per skill, then no-skill sessions.
    sampled_ids = set()
    per_skill_count = {name: 0 for name in skills}
    for s in sessions:
        if len(sampled_ids) >= args.max_sessions:
            break
        for name in s["skills_used"]:
            if per_skill_count.get(name, 0) < args.per_skill:
                per_skill_count[name] = per_skill_count.get(name, 0) + 1
                sampled_ids.add(s["meta"]["id"])
                break
    no_skill_taken = 0
    for s in sessions:
        if len(sampled_ids) >= args.max_sessions or no_skill_taken >= args.no_skill:
            break
        if not s["skills_used"] and s["meta"]["id"] not in sampled_ids:
            sampled_ids.add(s["meta"]["id"])
            no_skill_taken += 1

    for s in sessions:
        sid = s["meta"]["id"]
        s["sampled"] = sid in sampled_ids
        if s["sampled"]:
            tpath = transcripts_dir / f"{sid}.md"
            tpath.write_text(
                render_transcript(s["meta"], s["stats"], s["skills_used"], s["_entries"]),
                encoding="utf-8",
            )
            s["transcript_path"] = str(tpath)
            s["outline_path"], s["chunk_paths"] = write_chunks(
                transcripts_dir / sid, tpath, sid, s["_entries"]
            )
        del s["_entries"]

    skill_usage = {name: 0 for name in skills}
    for s in sessions:
        for name in s["skills_used"]:
            skill_usage[name] += 1

    if args.all_conversations:
        conversation_scope = "all"
        scope_name = "all-conversations"
    elif len(repos) == 1:
        conversation_scope = "projects"
        scope_name = repos[0].name
    else:
        conversation_scope = "projects"
        scope_name = "multiple-projects"

    inventory = {
        "generated_at": datetime.now(timezone.utc).isoformat(),
        "claude_home": str(claude_home),
        "conversation_scope": conversation_scope,
        "repo": str(repos[0]) if len(repos) == 1 else None,
        "repos": [str(repo) for repo in repos],
        "repo_name": scope_name,
        "repo_names": [repo.name for repo in repos],
        "window_days": args.days,
        "skills": sorted(skills.values(), key=lambda x: x["name"]),
        "skill_usage": skill_usage,
        "stats": {
            "session_files_in_window": len(session_files),
            "session_records_in_window": len(session_files),
            "sessions_in_repo": in_scope_count,
            "sessions_in_scope": in_scope_count,
            "sessions_considered": len(sessions),
            "sessions_sampled": len(sampled_ids),
            "skills_found": len(skills),
            "skills_used": sum(1 for v in skill_usage.values() if v > 0),
        },
        "sessions": sessions,
    }
    (out_dir / "inventory.json").write_text(json.dumps(inventory, indent=2), encoding="utf-8")

    st = inventory["stats"]
    print(
        "scope:             "
        + ("all conversations" if args.all_conversations else ", ".join(str(repo) for repo in repos))
    )
    print(f"skills found:      {st['skills_found']} ({st['skills_used']} used in window)")
    print(f"sessions in window: {st['session_records_in_window']} records, {st['sessions_in_scope']} in scope, {st['sessions_considered']} scoreable")
    print(f"sessions sampled:  {st['sessions_sampled']} -> {transcripts_dir}")
    print(f"inventory:         {out_dir / 'inventory.json'}")


if __name__ == "__main__":
    main()
