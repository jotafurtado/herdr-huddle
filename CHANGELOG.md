# Changelog

## Unreleased

- A comment box under every ChoicePicker of a question card, always open: the person can add details to the chosen option or write another answer. Comments come back as `comments` in the answer (and in `action.metadata.extensions.herdr_comments`), keyed by picker id, without touching the data model. `"@metadata": {"extensions": {"herdr_comment": false}}` turns it off.
- AskUserQuestion: numbered questions when there are several; comments go after the chosen options (`A, B. Comment: ...`) and replace the separate Other Answer field in forms. In a quick question, text typed before clicking an option becomes a comment on it.
- Code: the header is a flat row above the code block, without the extra border and background around it.
- Info cards close at once on the `x`, without the 1.6 s dimmed pause, and the mod deletes their inbox file.
- Skill: agents number every question (Q1, Q2...), continuing across the cards of one interview.

## 0.0.1 (2026-11-23)

First public release.

- Huddle panel for Herdr: agent questions as native cards next to the terminal, rendered from A2UI v1.0 (basic catalog).
- Herdr catalog: Table, Chart (bar, line, donut), Diagram (flow and sequence), Code with a Copy button, Steps and Metric.
- `herdr-huddle` CLI (`ask`, `show`, `render`, `wait`, `respond`, `close`, `list`, `catalog`, `skill`, `doctor`) and an MCP server with the same operations.
- Claude Code plugin: AskUserQuestion lands in the panel through a PreToolUse hook, plus the `herdr-huddle` skill.
- Info cards that never block the agent and never notify.
- Comment in Huddle: comment on text selected in an agent's terminal, one at a time or several at once with Send All to Agent.
- Sidebar mode that follows the tab on screen, with subtabs per agent and a pointer to questions in other tabs.
