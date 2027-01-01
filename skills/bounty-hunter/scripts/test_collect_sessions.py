#!/usr/bin/env python3

import json
import os
import subprocess
import sys
import tempfile
import unittest
from datetime import datetime, timedelta, timezone
from pathlib import Path
from unittest.mock import patch

from collect_sessions import (
    discover_skills,
    find_claude_session_files,
    chunk_entries,
    entry_start_lines,
    parse_claude_session,
    render_transcript,
    resolve_skills_used,
    session_matches_repos,
)

PREVIOUS_FILE_LIMIT = 8 * 1024 * 1024


def write_jsonl(path, records):
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text("\n".join(json.dumps(record) for record in records) + "\n")


def write_jsonl_past_previous_limit(path, first_record, last_records):
    path.parent.mkdir(parents=True, exist_ok=True)
    filler = json.dumps({"type": "ignored", "padding": "x" * 1024}) + "\n"
    with path.open("w", encoding="utf-8") as stream:
        stream.write(json.dumps(first_record) + "\n")
        while stream.tell() <= PREVIOUS_FILE_LIMIT:
            stream.write(filler)
        for record in last_records:
            stream.write(json.dumps(record) + "\n")


def write_skill(path, description="Skill"):
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(f"---\ndescription: {description}\n---\n")


def write_json(path, data):
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(data))


def install_plugin(claude_home, key, install_path, marketplace, scope="user", project=None):
    installed_file = claude_home / "plugins" / "installed_plugins.json"
    marketplaces_file = claude_home / "plugins" / "known_marketplaces.json"
    installed = json.loads(installed_file.read_text()) if installed_file.exists() else {"plugins": {}}
    marketplaces = json.loads(marketplaces_file.read_text()) if marketplaces_file.exists() else {}
    install = {"scope": scope, "installPath": str(install_path)}
    if project:
        install["projectPath"] = str(project)
    installed["plugins"][key] = [install]
    marketplaces[key.partition("@")[2]] = marketplace
    write_json(installed_file, installed)
    write_json(marketplaces_file, marketplaces)


class SkillDiscoveryTests(unittest.TestCase):
    def test_discovers_project_skills_and_matches_sessions_across_projects(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            first = root / "first"
            second = root / "second"
            write_skill(first / ".claude" / "skills" / "alpha" / "SKILL.md")
            write_skill(second / ".claude" / "skills" / "beta" / "SKILL.md")

            skills = discover_skills([first, second], root / "claude-home", [], False)

            self.assertEqual(set(skills), {"alpha", "beta"})
            self.assertEqual(skills["alpha"]["scope"], "project")
            self.assertTrue(session_matches_repos(second / "src", [first, second]))
            self.assertFalse(session_matches_repos(root / "elsewhere", [first, second]))

    def test_matches_sessions_in_a_worktree_outside_the_repo(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            repo = root / "game-main"
            worktree = root / "game-next"
            other = root / "other"
            git = ["git", "-c", "user.name=t", "-c", "user.email=t@t"]
            for path in (repo, other):
                subprocess.run([*git, "init", "-q", str(path)], check=True)
                subprocess.run([*git, "-C", str(path), "commit", "-q", "--allow-empty", "-m", "init"], check=True)
            subprocess.run([*git, "-C", str(repo), "worktree", "add", "-q", "--detach", str(worktree)], check=True)

            self.assertTrue(session_matches_repos(worktree, [repo.resolve()]))
            self.assertFalse(session_matches_repos(other, [repo.resolve()]))

    def test_matches_a_session_recorded_through_a_link_into_the_repo(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp).resolve()
            repo = root / "game"
            (repo / "src").mkdir(parents=True)
            try:
                (root / "shortcut").symlink_to(repo, target_is_directory=True)
            except OSError as error:
                self.skipTest(f"cannot create symlinks: {error}")

            self.assertTrue(session_matches_repos(root / "shortcut" / "src", [repo]))

    def test_matches_sessions_from_another_machine_by_folder_name(self):
        with tempfile.TemporaryDirectory() as tmp:
            repo = Path(tmp).resolve() / "game"
            repo.mkdir()
            for cwd, expected in (
                ("/imported/me/game", True),
                ("/imported/me/game/src/ui", True),
                ("/imported/me/game-tools", False),
                ("/imported/me/other", False),
                ("", False),
                (None, False),
            ):
                with self.subTest(cwd=cwd):
                    self.assertEqual(session_matches_repos(cwd, [repo]), expected)

    def test_compares_folder_names_when_the_session_path_cannot_be_resolved(self):
        with patch.object(Path, "resolve", side_effect=OSError("unreachable drive")):
            self.assertTrue(session_matches_repos("/offline/game/src", [Path("/work/game")]))
            self.assertFalse(session_matches_repos("/offline/other", [Path("/work/game")]))

    def test_compares_folder_names_when_the_session_folder_cannot_be_read(self):
        with patch.object(Path, "is_dir", side_effect=PermissionError("access denied")):
            self.assertTrue(session_matches_repos("/locked/game/src", [Path("/work/game")]))
            self.assertFalse(session_matches_repos("/locked/other", [Path("/work/game")]))

    def test_global_skills_need_the_flag(self):
        with tempfile.TemporaryDirectory() as tmp:
            claude_home = Path(tmp)
            write_skill(claude_home / "skills" / "mine" / "SKILL.md")

            self.assertEqual(discover_skills([], claude_home, [], False), {})
            skills = discover_skills([], claude_home, [], True)
            self.assertEqual(skills["mine"]["scope"], "user")
            self.assertEqual(
                Path(skills["mine"]["path"]),
                (claude_home / "skills" / "mine" / "SKILL.md").resolve(),
            )

    def test_plugin_skill_from_directory_marketplace_points_at_its_source(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            claude_home = root / "claude-home"
            source = root / "my-plugins"
            write_json(source / ".claude-plugin" / "marketplace.json", {
                "plugins": [{"name": "tools", "source": "./plugins/tools"}],
            })
            write_skill(source / "plugins" / "tools" / "skills" / "lint" / "SKILL.md")
            cache = claude_home / "plugins" / "cache" / "mine" / "tools" / "abc"
            write_skill(cache / "skills" / "lint" / "SKILL.md")
            install_plugin(claude_home, "tools@mine", cache, {
                "source": {"source": "directory", "path": str(source)},
                "installLocation": str(source),
            })

            skills = discover_skills([], claude_home, [], True)

            self.assertEqual(skills["tools:lint"]["scope"], "plugin")
            self.assertEqual(skills["tools:lint"]["plugin"], "tools@mine")
            self.assertEqual(
                Path(skills["tools:lint"]["path"]),
                (source / "plugins" / "tools" / "skills" / "lint" / "SKILL.md").resolve(),
            )

    def test_plugin_skill_from_github_marketplace_uses_a_local_clone(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            claude_home = root / "claude-home"
            repo = root / "work" / "current"
            clone = root / "work" / "guard"
            (repo / ".git").mkdir(parents=True)
            (clone / ".git").mkdir(parents=True)
            (clone / ".git" / "config").write_text(
                '[remote "origin"]\n\turl = https://github.com/Someone/Guard.git\n'
            )
            write_skill(clone / "skills" / "check" / "SKILL.md")
            listing = root / "claude-home" / "plugins" / "marketplaces" / "guard"
            write_json(listing / ".claude-plugin" / "marketplace.json", {
                "plugins": [{"name": "guard", "source": "./"}],
            })
            cache = claude_home / "plugins" / "cache" / "guard" / "guard" / "abc"
            write_skill(cache / "skills" / "check" / "SKILL.md")
            install_plugin(claude_home, "guard@guard", cache, {
                "source": {"source": "github", "repo": "someone/guard"},
                "installLocation": str(listing),
            })

            skills = discover_skills([repo], claude_home, [], True)

            self.assertEqual(
                Path(skills["guard:check"]["path"]),
                (clone / "skills" / "check" / "SKILL.md").resolve(),
            )

    def test_plugin_without_local_source_edits_the_installed_copy(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            claude_home = root / "claude-home"
            cache = claude_home / "plugins" / "cache" / "other" / "pack" / "1.0"
            write_skill(cache / "skills" / "group" / "nested" / "SKILL.md")
            install_plugin(claude_home, "pack@other", cache, {
                "source": {"source": "github", "repo": "other/pack"},
                "installLocation": str(root / "missing"),
            })

            skills = discover_skills([], claude_home, [], True)

            self.assertEqual(skills["pack:nested"]["path"], skills["pack:nested"]["installed_path"])

    def test_marketplace_without_install_location_ignores_the_working_directory(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            claude_home = root / "claude-home"
            repo = root / "work" / "current"
            wrong = root / "work" / "wrong"
            (repo / ".git").mkdir(parents=True)
            (wrong / ".git").mkdir(parents=True)
            (wrong / ".git" / "config").write_text(
                '[remote "origin"]\n\turl = https://github.com/x/wrong.git\n'
            )
            write_skill(wrong / "skills" / "nested" / "SKILL.md")
            write_json(repo / ".claude-plugin" / "marketplace.json", {
                "plugins": [{"name": "pack", "source": {"source": "github", "repo": "x/wrong"}}],
            })
            cache = claude_home / "plugins" / "cache" / "other" / "pack" / "1.0"
            write_skill(cache / "skills" / "nested" / "SKILL.md")
            install_plugin(claude_home, "pack@other", cache, {
                "source": {"source": "github", "repo": "other/pack"},
            })
            cwd = os.getcwd()
            os.chdir(repo)
            try:
                skills = discover_skills([repo], claude_home, [], True)
            finally:
                os.chdir(cwd)

            self.assertEqual(skills["pack:nested"]["path"], skills["pack:nested"]["installed_path"])

    def test_skips_disabled_plugins_and_other_projects_plugins(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            claude_home = root / "claude-home"
            marketplace = {"source": {"source": "github", "repo": "x/y"}}
            for name in ("off", "elsewhere", "here"):
                write_skill(root / name / "skills" / "s" / "SKILL.md")
            install_plugin(claude_home, "off@m", root / "off", marketplace)
            install_plugin(claude_home, "elsewhere@m", root / "elsewhere", marketplace,
                           scope="project", project=root / "other-repo")
            install_plugin(claude_home, "here@m", root / "here", marketplace,
                           scope="project", project=root / "repo")
            write_json(claude_home / "settings.json", {"enabledPlugins": {"off@m": False}})

            skills = discover_skills([root / "repo"], claude_home, [], True)

            self.assertEqual(set(skills), {"here:s"})


class SkillDetectionTests(unittest.TestCase):
    SKILLS = {
        "alpha": {"path": "/repo/.claude/skills/alpha/SKILL.md",
                  "installed_path": "/repo/.claude/skills/alpha/SKILL.md"},
        "pack:beta": {"path": "/src/pack/skills/beta/SKILL.md",
                      "installed_path": "C:\\Users\\me\\.claude\\plugins\\cache\\m\\pack\\2\\skills\\beta\\SKILL.md"},
    }

    def skills_used(self, *records):
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp) / "session.jsonl"
            write_jsonl(path, [{"sessionId": "s", **record} for record in records])
            return resolve_skills_used(parse_claude_session(path, False)[3], self.SKILLS)

    def tool_call(self, name, /, **tool_input):
        return {"type": "assistant", "message": {"role": "assistant", "content": [
            {"type": "tool_use", "name": name, "input": tool_input},
        ]}}

    def user_text(self, text, **fields):
        return {"type": "user", "message": {"role": "user", "content": [{"type": "text", "text": text}]}, **fields}

    def test_counts_skill_calls(self):
        self.assertEqual(self.skills_used(self.tool_call("Skill", skill="pack:beta")), ["pack:beta"])

    def test_counts_reads_of_the_skill_file(self):
        for path in ("/repo/.claude/skills/alpha/SKILL.md", "D:\\worktree\\.claude\\skills\\alpha\\SKILL.md"):
            with self.subTest(path):
                self.assertEqual(self.skills_used(self.tool_call("Read", file_path=path)), ["alpha"])
        self.assertEqual(self.skills_used(self.tool_call("Read", file_path="/src/pack/skills/beta/SKILL.md")),
                         ["pack:beta"])

    def test_counts_skills_loaded_by_a_slash_command_or_a_script(self):
        loads = {
            "/repo/.claude/skills/alpha": "alpha",
            "C:\\Users\\me\\.claude\\plugins\\cache\\m\\pack\\1\\skills\\beta": "pack:beta",
        }
        for directory, name in loads.items():
            with self.subTest(directory):
                text = f"Base directory for this skill: {directory}\n\n# Steps"
                self.assertEqual(self.skills_used(self.user_text(text, isMeta=True)), [name])

    def test_ignores_skills_that_are_only_named(self):
        skill_file = "/repo/.claude/skills/alpha/SKILL.md"
        self.assertEqual(self.skills_used(
            self.tool_call("Write", file_path="/repo/notes.json", content='{"name": "alpha", "skill": "alpha"}'),
            self.tool_call("Edit", file_path=skill_file, old_string="a", new_string="b"),
            self.tool_call("Bash", command=f"git add {skill_file}"),
            self.tool_call("Agent", name="alpha", prompt=f"Review {skill_file}"),
            self.tool_call("Read", file_path="/repo/.claude/skills/alpha/references/notes.md"),
            self.user_text("Base directory for this skill: /repo/.claude/skills/alpha"),
        ), [])


class InventoryTests(unittest.TestCase):
    def test_usage_totals_leave_out_skills_that_are_only_named(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            repo, claude_home, out = root / "repo", root / "claude-home", root / "out"
            for name in ("alpha", "beta"):
                write_skill(repo / ".claude" / "skills" / name / "SKILL.md")
            calls = {
                "ran": {"name": "Skill", "input": {"skill": "alpha"}},
                "named": {"name": "Write", "input": {
                    "file_path": "notes.md", "content": '{"name": "alpha"} .claude/skills/beta/SKILL.md'}},
            }
            for session_id, call in calls.items():
                write_jsonl(claude_home / "projects" / "-repo" / f"{session_id}.jsonl", [{
                    "type": "assistant", "sessionId": session_id, "cwd": str(repo), "uuid": session_id,
                    "message": {"role": "assistant", "content": [{"type": "tool_use", **call}]},
                }])

            subprocess.run(
                [sys.executable, str(Path(__file__).with_name("collect_sessions.py")),
                 "--claude-home", str(claude_home), "--repo", str(repo), "--out", str(out)],
                check=True, capture_output=True,
            )
            inventory = json.loads((out / "inventory.json").read_text(encoding="utf-8"))

            self.assertEqual(inventory["skill_usage"], {"alpha": 1, "beta": 0})
            self.assertEqual(inventory["stats"]["skills_used"], 1)
            self.assertEqual({s["meta"]["id"]: s["skills_used"] for s in inventory["sessions"]},
                             {"ran": ["alpha"], "named": []})


class ClaudeSessionTests(unittest.TestCase):
    def test_discovers_parent_sessions_and_optional_subagents(self):
        with tempfile.TemporaryDirectory() as tmp:
            claude_home = Path(tmp)
            parent = claude_home / "projects" / "-repo" / "parent.jsonl"
            subagent = claude_home / "projects" / "-repo" / "parent" / "subagents" / "agent-child.jsonl"
            old = claude_home / "projects" / "-repo" / "old.jsonl"
            for path in (parent, subagent, old):
                write_jsonl(path, [{"type": "user"}])
            old_time = (datetime.now(timezone.utc) - timedelta(days=10)).timestamp()
            os.utime(old, (old_time, old_time))
            cutoff = datetime.now(timezone.utc) - timedelta(days=1)

            parents = find_claude_session_files(claude_home, cutoff, False)
            with_subagents = find_claude_session_files(claude_home, cutoff, True)

            self.assertEqual([path for _, path in parents], [parent])
            self.assertEqual({path for _, path in with_subagents}, {parent, subagent})

    def test_parses_messages_tools_skills_and_stats(self):
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp) / "session.jsonl"
            common = {
                "sessionId": "session-1",
                "cwd": "/tmp/repo",
                "timestamp": "2026-08-20T10:00:00Z",
                "version": "1.0.0",
            }
            write_jsonl(path, [
                {
                    **common,
                    "type": "user",
                    "uuid": "user-1",
                    "message": {"role": "user", "content": "Improve my skill"},
                },
                {
                    **common,
                    "type": "assistant",
                    "uuid": "assistant-1",
                    "message": {
                        "id": "message-1",
                        "role": "assistant",
                        "content": [
                            {"type": "text", "text": "I will inspect it."},
                            {"type": "tool_use", "name": "Skill", "input": {"skill": "update-skill"}},
                        ],
                    },
                },
                {
                    **common,
                    "type": "assistant",
                    "uuid": "assistant-2",
                    "message": {
                        "id": "message-1",
                        "role": "assistant",
                        "content": [
                            {"type": "tool_use", "name": "Edit", "input": {"file_path": "/tmp/repo/SKILL.md"}}
                        ],
                    },
                },
                {
                    **common,
                    "type": "user",
                    "uuid": "result-1",
                    "message": {
                        "role": "user",
                        "content": [
                            {"type": "tool_result", "is_error": True, "content": "permission denied"}
                        ],
                    },
                },
            ])

            meta, stats, entries, skills = parse_claude_session(path, False)

            self.assertEqual(meta["id"], "session-1")
            self.assertEqual(meta["cwd"], "/tmp/repo")
            self.assertEqual(stats["user_turns"], 1)
            self.assertEqual(stats["assistant_turns"], 1)
            self.assertEqual(stats["tool_calls"], 2)
            self.assertEqual(stats["error_outputs"], 1)
            self.assertTrue(stats["has_code_edits"])
            self.assertEqual(skills, ["update-skill"])
            self.assertIn(("user", "Improve my skill"), entries)
            self.assertIn(("assistant", "I will inspect it."), entries)

    def test_excludes_sidechains_by_default(self):
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp) / "agent-child.jsonl"
            write_jsonl(path, [{
                "type": "user",
                "sessionId": "session-1",
                "agentId": "child-1",
                "isSidechain": True,
                "cwd": "/tmp/repo",
                "timestamp": "2026-08-20T10:00:00Z",
                "message": {"role": "user", "content": "Investigate"},
            }])

            self.assertIsNone(parse_claude_session(path, False))
            parsed = parse_claude_session(path, True)
            self.assertEqual(parsed[0]["id"], "session-1-child-1")
            self.assertEqual(parsed[0]["thread_source"], "subagent")


class StreamingSessionReadTests(unittest.TestCase):
    def test_parses_records_after_previous_file_limit(self):
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp) / "claude.jsonl"
            write_jsonl_past_previous_limit(
                path,
                {
                    "type": "user",
                    "sessionId": "claude-session",
                    "cwd": "/tmp/repo",
                    "timestamp": "2026-08-30T10:00:00Z",
                    "message": {"role": "user", "content": "hello"},
                },
                [{
                    "type": "assistant",
                    "sessionId": "claude-session",
                    "cwd": "/tmp/repo",
                    "timestamp": "2026-08-30T10:01:00Z",
                    "message": {
                        "id": "late-message",
                        "role": "assistant",
                        "content": [
                            {"type": "text", "text": "late claude message"},
                            {
                                "type": "tool_use",
                                "name": "Read",
                                "input": {"file_path": "/tmp/.claude/skills/late-skill/SKILL.md"},
                            },
                        ],
                    },
                }],
            )

            parsed = parse_claude_session(path, False)

            self.assertEqual(parsed[1]["assistant_turns"], 1)
            self.assertEqual(parsed[1]["tool_calls"], 1)
            self.assertEqual(parsed[3], ["/tmp/.claude/skills/late-skill/SKILL.md"])
            self.assertIn(("assistant", "late claude message"), parsed[2])

    def test_keeps_every_entry_of_a_long_session(self):
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp) / "claude.jsonl"
            write_jsonl(path, [{
                "type": "assistant",
                "sessionId": "claude-session",
                "message": {
                    "id": f"message-{index}",
                    "role": "assistant",
                    "content": [{"type": "text", "text": f"message-{index}"}],
                },
            } for index in range(201)])

            _, _, entries, _ = parse_claude_session(path, False)
            rendered = render_transcript({"id": "claude-session"}, {
                "user_turns": 0, "assistant_turns": 201, "tool_calls": 0,
                "repeated_tool_calls": 0, "error_outputs": 0, "has_code_edits": False,
            }, [], entries)

            self.assertEqual(len(entries), 201)
            self.assertEqual(entries[150], ("assistant", "message-150"))
            self.assertIn("message-150", rendered)
            self.assertNotIn("omitted", rendered)



def filler(role, kb):
    return (role, "x" * (kb * 1000 - len(role) - 5))


class ChunkTests(unittest.TestCase):
    def test_chunks_cover_every_entry_in_order_within_the_size_limit(self):
        entries = [filler("tool:Bash", 1) if i % 2 else filler("output", 1) for i in range(300)]
        chunks = chunk_entries(entries)
        self.assertEqual(chunks[0][0], 0)
        self.assertEqual(chunks[-1][1], len(entries))
        for (_, end, _), (start, _, _) in zip(chunks, chunks[1:]):
            self.assertEqual(end, start)
        for start, end, _ in chunks:
            self.assertLessEqual(sum(len(f"[{r}] {t}\n\n") for r, t in entries[start:end]), 50_000)

    def test_cuts_at_a_strong_edge_past_20_kb_before_a_later_assistant_message(self):
        entries = [filler("assistant", 1) for _ in range(10)]
        entries += [filler("output", 1) for _ in range(20)]
        entries += [("user", "a correction")]
        entries += [filler("assistant", 1) for _ in range(60)]
        start, end, _ = chunk_entries(entries)[1]
        self.assertEqual(entries[start], ("user", "a correction"))
        self.assertEqual(chunk_entries(entries)[1][2], "user message")

    def test_ignores_a_strong_edge_under_20_kb(self):
        entries = [filler("output", 1) for _ in range(5)]
        entries += [("user", "early")]
        entries += [filler("assistant", 1) for _ in range(80)]
        cut = chunk_entries(entries)[0][1]
        self.assertNotEqual(entries[cut], ("user", "early"))
        self.assertEqual(entries[cut][0], "assistant")

    def test_counts_a_strong_edge_at_exactly_20_kb(self):
        entries = [filler("output", 20), ("user", "on time"), *[filler("output", 1)] * 60]
        self.assertEqual(chunk_entries(entries)[1][::2], (1, "user message"))

    def test_names_the_edge_each_chunk_starts_at(self):
        compaction = ("user", "This session is being continued from a previous conversation")
        commit = [("tool:Bash", "git commit -m x"), ("output", "done")]
        cases = [
            ("user message", [("user", "next task")], 30),
            ("compaction", [compaction], 30),
            ("after commit", [*commit, filler("output", 1)], 32),
            ("Skill call", [("tool:Skill", "{}")], 30),
            ("assistant message", [("assistant", "next step")], 30),
            ("tool call", [("tool:Bash", "ls")], 30),
            ("size limit", [], 50),
        ]
        for reason, edge, expected_start in cases:
            with self.subTest(reason):
                entries = [*[filler("output", 1)] * 30, *edge, *[filler("output", 1)] * 40]
                start, _, actual_reason = chunk_entries(entries)[1]
                self.assertEqual((start, actual_reason), (expected_start, reason))

    def test_strong_edges_close_together_go_to_the_stronger_one(self):
        edges_strongest_first = [
            [("user", "next task")],
            [("user", "This session is being continued from a previous conversation")],
            [("tool:Bash", "git commit -m x"), ("output", "done"), filler("output", 1)],
            [("tool:Skill", "{}")],
        ]
        reasons = ["user message", "compaction", "after commit", "Skill call"]
        for i, stronger in enumerate(reasons[:-1]):
            for order in ([i, i + 1], [i + 1, i]):
                with self.subTest(stronger=stronger, order=order):
                    first, second = (edges_strongest_first[k] for k in order)
                    entries = [*[filler("output", 1)] * 30, *first, filler("output", 1),
                               *second, *[filler("output", 1)] * 40]
                    self.assertEqual(chunk_entries(entries)[1][2], stronger)

    def test_strong_edges_5_kb_apart_go_to_the_later_one(self):
        entries = [filler("output", 30), filler("user", 5), ("tool:Skill", "{}"), *[filler("output", 1)] * 40]
        self.assertEqual(chunk_entries(entries)[1][::2], (2, "Skill call"))

    def test_equally_strong_edges_close_together_go_to_the_later_one(self):
        entries = [filler("output", 30), filler("user", 1), ("user", "second"), *[filler("output", 1)] * 40]
        self.assertEqual(chunk_entries(entries)[1][0], 2)

    def test_cuts_before_the_last_assistant_message_even_when_a_tool_call_is_later(self):
        entries = [filler("output", 10), ("assistant", "first"), filler("output", 10), ("assistant", "last"),
                   ("tool:Bash", "ls"), *[filler("output", 1)] * 40]
        self.assertEqual(chunk_entries(entries)[1][::2], (3, "assistant message"))

    def test_cuts_before_the_last_tool_call(self):
        entries = [filler("output", 10), ("tool:Bash", "first"), filler("output", 10), ("tool:Bash", "last"),
                   *[filler("output", 1)] * 40]
        self.assertEqual(chunk_entries(entries)[1][::2], (3, "tool call"))

    def test_size_limit_cut_moves_back_from_poll(self):
        entries = [filler("output", 48), ("output", "(dispatched #1)"),
                   *[filler("tool:Poll", 1)] * 3, *[filler("output", 1)] * 40]
        self.assertEqual(chunk_entries(entries)[1][::2], (1, "size limit"))

    def test_an_entry_over_the_limit_gets_its_own_chunk(self):
        entries = [("user", "task"), filler("output", 60), ("assistant", "next step")]
        self.assertEqual(chunk_entries(entries), [
            (0, 1, "session start"), (1, 2, "size limit"), (2, 3, "assistant message"),
        ])

    def test_never_cuts_before_poll(self):
        entries = []
        for _ in range(40):
            entries += [filler("tool:REPL", 1), filler("tool:Poll", 1)]
        for start, _, _ in chunk_entries(entries)[1:]:
            self.assertNotEqual(entries[start][0], "tool:Poll")

    def test_never_cuts_before_poll_after_a_commit(self):
        entries = [filler("output", 1) for _ in range(30)]
        entries += [("tool:REPL", "git commit -m x"), ("output", "(dispatched #1)"), ("tool:Poll", "{}")]
        entries += [filler("output", 1) for _ in range(40)]
        for start, _, _ in chunk_entries(entries)[1:]:
            self.assertNotEqual(entries[start][0], "tool:Poll")

    def test_entry_lines_match_the_rendered_transcript(self):
        entries = [("user", "a"), ("assistant", "b\nc"), ("output", "d")]
        stats = {"user_turns": 1, "assistant_turns": 1, "tool_calls": 0,
                 "repeated_tool_calls": 0, "error_outputs": 0, "has_code_edits": False}
        rendered = render_transcript({"id": "s"}, stats, [], entries).split("\n")
        for (role, text), line in zip(entries, entry_start_lines(entries)):
            self.assertEqual(rendered[line - 1], f"[{role}] {text.splitlines()[0]}")


if __name__ == "__main__":
    unittest.main()
