# sheriff-stack

A Claude Code plugin, and the marketplace that installs it, holding Ben's skills, subagents and output styles.

## Gotchas

- **`global/AGENTS.md` is the user's global instruction file.** `~/.claude/AGENTS.md` links to it, so an edit changes every session in every project.
- **A `version` in `.claude-plugin/plugin.json` stops pushes from reaching the installed plugin** until the version changes, so leave it out. Without one, each commit is a new version.
