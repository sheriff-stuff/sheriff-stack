# Markdown Preview Style

A local VS Code extension that styles the Markdown preview with `markdown-preview.css`. It is an extension because the preview can't load a `markdown.styles` file from outside the open folder.

## Gotchas

- **VS Code runs the installed copy,** so a change does nothing until `npm run install-local` rebuilds and reinstalls it. The user then runs **Developer: Reload Window**.
- **The editor's Markdown colors are in the user's VS Code `settings.json`,** under `editor.tokenColorCustomizations`, with a copy in this repo's `.vscode/settings.json`. Keep both in step with this file. The gold, `#FFD75F`, matches the user's bold-colour Claude Code mod in `~/.claude/mods/bold-colour`.
