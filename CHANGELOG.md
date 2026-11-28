# Changelog

## 0.1.0 (2026-11-28)

- `--timeout` with a value that is not a positive number (`ask` and `wait`) answers `invalid` with exit 2. In the MCP server, an invalid `timeoutSeconds` falls back to the default.
- `herdr-huddle hook` never exits with a code other than 0 and never writes to stdout when it fails: the error goes to stderr and Claude Code asks in the terminal.
- `sendDataModel`: a missing value counts as `true`, and only an explicit `false` leaves `dataModel` out of the reply file and the result.
- Cards made by a hook (permissions, plans, AskUserQuestion) cannot be changed, answered, detached or closed by `render`, `wait`, `detach`, `close`, `respond` or the MCP tools. A `createSurface` with the same id is refused too. Only the hook, inside its own process, owns them. `list` still shows them.
- Short format: `herdr-huddle ask -q "Which database?" -o MySQL -o Postgres` (also `--multi` and `--header`), or `{"questions": [...]}` as JSON, or `questions` in `huddle_ask`. A single question without options becomes a free-text question. The answer is `{status: "answered", surfaceId, answers: {"<question>": "<answer>"}}`.
- Compact output: one JSON line, and `--pretty` to indent. In `answered`, `action` carries only `name`, `context` and `userMessage`. Comments stay in `comments`.
- Answers after the turn ends: `ask --async` returns `{status: "asked"}` at once, `detach <surfaceId>` does the same for a question that returned `pending` (MCP: `async: true` and `huddle_detach`). The mod sends the answer to the agent's terminal as a message that starts with `[Huddle]`, or a dismissal as a sentence that says not to ask again.
- The AskUserQuestion hook uses the same short format and answer path.
- Two scopes in the sidebar header, `This Tab` and `All Tabs`, remembered between sessions. `All Tabs` lists the questions of every live terminal, and a click on the space and tab text focuses the agent.
- `Recent`: a history button in the header lists the last 30 answers with agent, title, time and a result line. Every answer, dismissal, `Answer in Terminal` and sent comment is saved in `data/huddle/history/` (`"history": false` turns it off). A card with a hidden field is saved as `Redacted`, with no answer.
- Keyboard: `Focus Huddle` (or `pane.go`) gives the keyboard to the panel. Down and `j`, up and `k` switch the active card, `1` to `9` pick a choice, Enter presses the single primary button, Backspace and Delete dismiss, `t` answers in the terminal, Esc gives the keyboard back to where it was.
- Command palette: `Toggle Huddle Scope` and `Toggle Huddle Recent`.
- Badge with the number of pending questions of every live terminal, and a sound for each new one (`"badge": false` and `"sound": false` turn them off).
- Permission requests and plans appear as cards through a `PermissionRequest` hook. `Allow`, `Deny` with an optional reason and, when Claude Code suggests one, `Always Allow` or `Allow and Switch to acceptEdits`. The plan card has `Approve Plan` and `Keep Planning` with feedback. Nothing is approved by a failure: a dismissal, `Answer in Terminal`, a timeout, an error or content above the limit (6000 characters to review, 12000 for a plan) leaves the decision to Claude Code. In an interactive session its own prompt stays in the terminal next to the card and the first answer wins (answering in the terminal removes the card, answering in the card closes the prompt); in `claude -p` a request with no decision is denied. The suggestion button is not reachable by the number keys, only by a click (`1` is `Deny`, `2` is `Allow`). `"permissions": false` and `"plans": false` turn the cards off.
- A Button with `"@metadata": {"extensions": {"herdr_key": false}}` gets no number and no key from `1` to `9` presses it; a click still works.
- The `Recent` line of a quick answer joins a question that ends in `?`, `:`, `.` or `!` to its answer with a space alone (`Which option? Second`).
- The hook shows a card when the agent's tab is on screen, or when the sidebar is alive and showing Huddle.
- `herdr-huddle setup` prints the plan to dock Huddle in the sidebar next to Files and Changes, and `setup --apply` does it. With Huddle docked it answers `docked`; with a layout it does not recognize it answers `manual` with instructions.
- `herdr-huddle history [--limit N] [--all]` lists the answers, newest first.
- `herdr-huddle gc [--dry-run]` removes stale terminal folders, spent function ledgers and old history. It also runs by itself at most once an hour, when something is rendered. The current terminal is never removed.
- `doctor` shows every `config.json` key with its value.
- The skill is shorter and starts with the short format.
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
