# sheriff-stack

Sheriff's skills, subagents and output style for Claude Code, plus the personal Claude Code and VS Code setup that goes with them.

## Install the plugin

Run these in Claude Code:

```
/plugin marketplace add sheriff-stuff/sheriff-stack
/plugin install sheriff-stack@sheriff-stack
```

This gives you every skill in `skills/`, every subagent in `agents/` and the output style in `output-styles/`. Skills run as `/sheriff-stack:<name>`, for example `/sheriff-stack:walkthrough`. To use a subagent, ask Claude for it by name.

## Folders

| Folder | What it holds | Installed by the plugin? |
| --- | --- | --- |
| `skills/` | Skills, one folder each, with a `SKILL.md` | Yes |
| `agents/` | Subagents, one Markdown file each | Yes |
| `output-styles/` | The Simplified Technical English output style, for short, clear replies | Yes |
| `global/` | Personal setup files. These are global instructions, Claude Code mods and a VS Code extension | No. See [Personal setup](#personal-setup) |
| `docs/` | A map of how the bounty-hunter skill works | No |
| `.claude-plugin/` | The plugin and marketplace files that Claude Code reads | Not applicable |
| `.vscode/` | Editor settings and recommended extensions for this repo | Not applicable |
| `.github/workflows/` | A workflow, run by hand from the Actions tab, that tags the version in `.claude-plugin/plugin.json` and creates its GitHub release | Not applicable |

## Skills

| Skill | What it does | Credit |
| --- | --- | --- |
| `bounty-hunter` | Grades your skills from real conversations and drafts fixes | |
| `bro` | Restates the last message in plain words | [pstack](https://github.com/cursor/plugins/tree/main/pstack) |
| `correct` | Finds mistakes agents repeat in a repo and makes each one impossible | [pstack](https://github.com/cursor/plugins/tree/main/pstack) |
| `grill-me` and `grilling` | Asks hard questions to test a plan | [Matt Pocock](https://github.com/mattpocock/skills) |
| `handoff` | Turns the conversation into a document another agent can pick up | [Matt Pocock](https://github.com/mattpocock/skills) |
| `walkthrough` | Explains how code works and where things belong | [pstack](https://github.com/cursor/plugins/tree/main/pstack), renamed from `how` |
| `backstory` | Explains why code is the way it is, with sources | [pstack](https://github.com/cursor/plugins/tree/main/pstack), renamed from `why` |
| `no-comments` | Runs the `comment-sicko` subagent, then fixes the code it flags | [pstack](https://github.com/cursor/plugins/tree/main/pstack) |
| `principle-fix-root-causes` | Fixes a bug where it starts, not where it shows up | [pstack](https://github.com/cursor/plugins/tree/main/pstack) |
| `principle-redesign-from-first-principles` | Fits a new requirement into a design as if it had been there from the start | [pstack](https://github.com/cursor/plugins/tree/main/pstack) |
| `teach` | Runs `walkthrough` and `backstory` and joins them into one explanation | [pstack](https://github.com/cursor/plugins/tree/main/pstack) |
| `skill-trail` | Draws a skill as a page you can click through | |
| `unslop` | Removes AI-sounding phrases from writing | [pstack](https://github.com/cursor/plugins/tree/main/pstack) |
| `wtf` | Asks the agent why it made its last choice | |

## Subagents

| Subagent | What it does | Credit |
| --- | --- | --- |
| `comment-sicko` | Deletes needless code comments and flags the code that needed them | [pstack](https://github.com/cursor/plugins/tree/main/pstack) |

## Personal setup

The `global/` folder is not part of the plugin. Copy the parts you want into `~/.claude`:

```bash
mkdir -p ~/.claude/mods
cp global/AGENTS.md ~/.claude/AGENTS.md
cp -r global/mods/bold-colour ~/.claude/mods/
```

- `global/AGENTS.md` holds instructions Claude Code loads in every project.
- `global/mods/bold-colour` colours bold text in Claude's replies gold.
- `global/mods/path-links` makes Windows file paths in Claude's replies clickable.
- `global/vscode-markdown-preview-style` is a VS Code extension that styles the Markdown preview to match. Install it with `code --install-extension global/vscode-markdown-preview-style/markdown-preview-style.vsix`.
