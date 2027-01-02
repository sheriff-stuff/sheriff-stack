# sheriff-stack

Sheriff's skills, subagents and output style for Claude Code, plus the personal Claude Code and VS Code setup that goes with them.

## Install the plugin

Run these in Claude Code:

```
/plugin marketplace add sheriff-stuff/sheriff-stack
/plugin install sheriff-stack@sheriff-stack
```

Skills run as `/sheriff-stack:<name>`, for example `/sheriff-stack:walkthrough`. To use a subagent, ask Claude for it by name.

## Folders

| Folder | What it holds | Installed by the plugin? |
| --- | --- | --- |
| `skills/` | Skills, one folder each, with a `SKILL.md` | Yes |
| `agents/` | Subagents, one Markdown file each | Yes |
| `output-styles/` | The Simplified Technical English output style, for short, clear replies | Yes |
| `global/` | Global instructions, Claude Code mods and a VS Code extension | No. See [Personal setup](#personal-setup) |
| `docs/` | A map of how the bounty-hunter skill works | No |
| `.claude-plugin/` | The plugin and marketplace files that Claude Code reads | Not applicable |
| `.vscode/` | Editor settings and recommended extensions for this repo | Not applicable |
| `.github/workflows/` | A workflow that tags the version in `.claude-plugin/plugin.json` and creates its GitHub release. It runs when that file changes on `main` | Not applicable |

## Skills

| Skill | What it does | Credit |
| --- | --- | --- |
| `architect` | Designs a change before any code is written | [pstack](https://github.com/cursor/plugins/tree/main/pstack) |
| `bounty-hunter` | Grades your skills from real conversations and drafts fixes | |
| `bro` | Restates the last message in plain words | [pstack](https://github.com/cursor/plugins/tree/main/pstack) |
| `correct` | Finds mistakes agents repeat in a repo and makes each one impossible | [pstack](https://github.com/cursor/plugins/tree/main/pstack) |
| `create-formal-verification-skill` | Makes a skill that checks one promise your code makes in every case within a set limit, for code that tests rarely reach | [pstack](https://github.com/cursor/plugins/tree/main/pstack) |
| `maintain-formal-verification-skill` | Updates that check after the code changes, and says whether a failure is an outdated check or a bug | [pstack](https://github.com/cursor/plugins/tree/main/pstack) |
| `grill-me` and `grilling` | Ask hard questions to test a plan | [Matt Pocock](https://github.com/mattpocock/skills) |
| `handoff` | Turns the conversation into a document another agent can pick up | [Matt Pocock](https://github.com/mattpocock/skills) |
| `walkthrough` | Explains how code works and where things belong | [pstack](https://github.com/cursor/plugins/tree/main/pstack), renamed from `how` |
| `backstory` | Explains why code is the way it is, with sources | [pstack](https://github.com/cursor/plugins/tree/main/pstack), renamed from `why` |
| `no-comments` | Runs the `comment-sicko` subagent, then fixes the code it flags | [pstack](https://github.com/cursor/plugins/tree/main/pstack) |
| `principle-fix-root-causes` | Traces a bug to where it starts and fixes it there | [pstack](https://github.com/cursor/plugins/tree/main/pstack) |
| `principle-redesign-from-first-principles` | Fits a new requirement into a design as if it had been there from the start | [pstack](https://github.com/cursor/plugins/tree/main/pstack) |
| `statechart` | Runs a TLA+ model or a Lean 4 proof, draws it as a diagram and shows the shortest path to each bug | [pstack](https://github.com/cursor/plugins/tree/main/pstack) |
| `teach` | Runs `walkthrough` and `backstory` and joins them into one explanation | [pstack](https://github.com/cursor/plugins/tree/main/pstack) |
| `skill-trail` | Draws a skill as a page you can click through | |
| `unslop` | Removes AI-sounding phrases from writing | [pstack](https://github.com/cursor/plugins/tree/main/pstack) |
| `wtf` | Asks the agent why it made its last choice | |

## Subagents

| Subagent | What it does | Credit |
| --- | --- | --- |
| `comment-sicko` | Deletes needless code comments and flags the code that needed them | [pstack](https://github.com/cursor/plugins/tree/main/pstack) |

## Personal setup

Copy the parts you want from `global/` into `~/.claude`:

```bash
mkdir -p ~/.claude/mods
cp global/AGENTS.md ~/.claude/AGENTS.md
cp -r global/mods/bold-colour ~/.claude/mods/
```

- `global/AGENTS.md` holds instructions Claude Code loads in every project.
- `global/mods/bold-colour` colours bold text in Claude's replies gold.
- `global/mods/path-links` makes Windows file paths in Claude's replies clickable.
- `global/vscode-markdown-preview-style` is a VS Code extension that makes bold text gold in the Markdown preview too, and inline code smaller. Install it with `code --install-extension global/vscode-markdown-preview-style/markdown-preview-style.vsix`.
