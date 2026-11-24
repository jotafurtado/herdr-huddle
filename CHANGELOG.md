# Changelog

## 0.0.1 (2026-11-23)

First public release.

- Huddle panel for Herdr: agent questions as native cards next to the terminal, rendered from A2UI v1.0 (basic catalog).
- Herdr catalog: Table, Chart (bar, line, donut), Diagram (flow and sequence), Code with a Copy button, Steps and Metric.
- `herdr-huddle` CLI (`ask`, `show`, `render`, `wait`, `respond`, `close`, `list`, `catalog`, `skill`, `doctor`) and an MCP server with the same operations.
- Claude Code plugin: AskUserQuestion lands in the panel through a PreToolUse hook, plus the `herdr-huddle` skill.
- Info cards that never block the agent and never notify.
- Comment in Huddle: comment on text selected in an agent's terminal, one at a time or several at once with Send All to Agent.
- Sidebar mode that follows the tab on screen, with subtabs per agent and a pointer to questions in other tabs.
