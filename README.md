# Huddle

**Huddle, A2UI for Herdr.** Your coding agents stop, ask, and get back to work. You answer with a click.

![Huddle in the Herdr sidebar: a Claude Code question with options, next to the agent's terminal](preview.png)

When an agent running in [Herdr](https://herdr.dev) needs a decision, the question no longer scrolls by as a paragraph you have to read and type an answer to. It shows up as a native card next to the agent's terminal, with buttons, choices, fields and dates. You click, the agent gets structured JSON, and the work goes on.

Huddle speaks the open [A2UI v1.0](https://a2ui.org) protocol (the basic catalog, plus a catalog of its own) and draws it with Herdr's native components (GPUI), in the colors of your theme. No web view, no browser, no server.

## Why Huddle

- **Questions become forms.** Single choice, multiple choice, free text, dates, sliders, checkboxes. One click instead of typing "option 2, but use Postgres".
- **A short way to ask.** `herdr-huddle ask -q "Which database?" -o MySQL -o Postgres` is a whole question. The answer comes back as one short JSON line.
- **Claude Code works with zero prompting.** A hook routes Claude Code's built-in AskUserQuestion, its permission requests and its plans to the panel. The agent does not need to know Huddle exists.
- **Any agent can use it.** A CLI (`herdr-huddle`) and an MCP server give Codex, Gemini, Antigravity, OpenCode and the rest the same panel.
- **Answer later.** An agent can ask and end its turn. Your answer reaches its terminal as a message when you click.
- **Not just questions.** Agents can pin info cards with tables, charts, flow and sequence diagrams, code with a Copy button, step lists and metrics, and update them live without blocking.
- **Talk back while you read.** Select any text in an agent's terminal, click **Comment in Huddle** and write a comment. Collect several comments and send them all at once.
- **Follows your screen, or sees everything.** The sidebar shows the questions from the tab you are looking at, or from every tab, and keeps a list of recent answers.
- **Keyboard and signals.** Answer with the keys, and get a badge and a sound when something waits for you.

## Screens

| Ask | Show | Comment |
|---|---|---|
| ![A question card with options and a free text answer](docs/media/ask.png) | ![An info card with metrics, a bar chart, a sequence diagram and a table](docs/media/show.png) | ![Two comments on selected text, ready to send together](docs/media/comment.png) |

## How It Works

1. The agent calls `herdr-huddle ask`, or the MCP tool `huddle_ask`, or Claude Code asks through AskUserQuestion or a permission request, which the hook intercepts.
2. The CLI validates the question, writes it to `~/.config/herdr-app/data/huddle/terminals/<terminal>/inbox/` and opens the panel.
3. The `huddle` mod draws the card. You click, choose, fill in.
4. The mod writes your action (an A2UI `action` message plus the data model) to `outbox/`. The CLI hands it back to the agent and closes the panel when no question is left. If the agent stopped waiting, the mod sends the answer to its terminal instead.

## What's in the Box

| Piece | What it does | Needed? |
|---|---|---|
| `mods/huddle/` | The panel: an A2UI v1.0 renderer in GPUI | Yes |
| `cli/` (`herdr-huddle`) | The bridge between agents and the panel: `ask`, `show`, `render`, `wait`, `detach`, `respond`, `close`, `list`, `history`, `gc`, `setup`, `skill`, `mcp`, `hook` | Yes |
| A few lines in your global `AGENTS.md` | Tells any agent to ask through the panel, to show tables, charts and progress there, and where to find the format | Recommended |
| `herdr-huddle` skill | Teaches agents the surface format, with examples. `herdr-huddle skill` prints the same manual, so installing it is optional | Optional |
| Claude Code plugin | The hook for AskUserQuestion, permission requests and plans, plus the skill | Claude Code only |
| MCP server (`herdr-huddle mcp`) | The same operations as MCP tools | Optional |

## Install

Requires [Herdr](https://herdr.dev) and [Bun](https://bun.sh) on your PATH.

The easy way: ask your agent, inside Herdr:

```text
Read ~/.config/herdr-app/AGENTS.md, then RECIPE.md in https://github.com/jotafurtado/herdr-huddle, and install the Huddle mod and its CLI.
```

By hand:

```sh
git clone https://github.com/jotafurtado/herdr-huddle
cd herdr-huddle
./install.sh   # links the mod to ~/.config/herdr-app/mods/huddle and the CLI to ~/.local/bin
herdr-huddle doctor
```

Then:

- **Claude Code:** install the plugin. It brings the hook and the skill.

  ```sh
  claude plugin marketplace add .   # from the cloned folder
  claude plugin install herdr-huddle@herdr-huddle
  ```

- **Other agents:** add [docs/agents-snippet.md](docs/agents-snippet.md) to your global instructions file (`AGENTS.md`, `GEMINI.md` or equivalent) The snippet sends agents to `herdr-huddle skill` for the format, so installing the skill from [skills/herdr-huddle](skills/herdr-huddle) is optional. Optionally register the MCP server: command `herdr-huddle`, argument `mcp`.

That's it. With no layout changes, Huddle opens as a pane to the right of the agent that asks.

### Updating the Claude Code Plugin

Claude Code keeps a copy of the plugin per version, so a new `git pull` does not reach it. The permission and plan hooks arrived in 0.1.0. To get them, refresh the marketplace, update the plugin and restart Claude Code:

```sh
git pull   # in the cloned folder
claude plugin marketplace update herdr-huddle
claude plugin update herdr-huddle@herdr-huddle
```

The CLI follows the clone through its link, so it is current right after `git pull`. The mod is a symlink too, and Herdr does not see changes behind a symlink: after the pull, run `touch -h ~/.config/herdr-app/mods/huddle` to reload it. The hook runs the CLI that sits inside the plugin's cached copy, so it only changes with the plugin.

## Usage

The short format comes first. A question with options:

```sh
herdr-huddle ask -q "Which database should the service use?" -o MySQL -o PostgreSQL
```

`-o` repeats. `--multi` lets the user pick several, `--header "Database"` sets the card title, and `--title` overrides it. A question without `-o` asks for free text:

```sh
herdr-huddle ask -q "What should the branch be called?"
```

Several questions go in JSON, on stdin or in a file. Each one needs at least two options, and question texts must be unique. An option is a string or `{label, description?}`:

```sh
herdr-huddle ask <<'JSON'
{"title": "Deploy", "questions": [
  {"question": "Where to deploy?", "options": ["Staging", {"label": "Production", "description": "Needs a release tag"}]},
  {"question": "Which checks?", "multiSelect": true, "options": ["Unit", "E2E", "Lint"]}
]}
JSON
```

The answer is one line, keyed by question:

```json
{"status":"answered","surfaceId":"ask-s1a2","answers":{"Where to deploy?":"Production","Which checks?":"Unit, Lint"}}
```

Add `--pretty` to any command to indent its JSON. MCP: `huddle_ask` takes `questions` (the short format) or `surface` (a full one), exactly one of them.

For fields, dates, sliders, validation or a layout of your own, send a full surface:

```sh
herdr-huddle ask <<'JSON'
{"title": "Pick a Database", "components": [
  {"id": "root", "component": "Column", "children": ["q", "db", "ok"]},
  {"id": "q", "component": "Text", "text": "Which database should the service use?"},
  {"id": "db", "component": "ChoicePicker", "displayStyle": "chips",
   "options": [{"label": "MySQL", "value": "mysql"}, {"label": "PostgreSQL", "value": "pg"}],
   "value": {"@path": "/db"}},
  {"id": "okText", "component": "Text", "text": "Confirm"},
  {"id": "ok", "component": "Button", "variant": "primary", "child": "okText",
   "action": {"event": {"name": "confirm", "context": {"db": {"@path": "/db"}}}}}
], "dataModel": {"db": []}}
JSON
```

It answers with the button that was clicked: `{"status":"answered","surfaceId":"...","action":{"name":"confirm","context":{"db":["pg"]}},"dataModel":{...},"comments":{...}}`. `action` carries only `name`, `context` and `userMessage`. `dataModel` is left out when the surface sets `sendDataModel: false`. `comments` holds the text typed under each ChoicePicker, keyed by picker id.

To try the panel without an agent, open one of the built-in examples: `showcase` (a full form), `quick` (a one-click question), `form` or `dashboard` (tables, charts and diagrams):

```sh
herdr-app do tab.new --mod huddle --props '{"example":"dashboard"}'
```

`herdr-huddle catalog` lists every component and function the panel accepts.

## Answer Later

An agent does not have to wait. Two ways to hand the question over:

- `herdr-huddle ask ... --async` (MCP: `huddle_ask` with `async: true`) puts the question in the panel and returns `{"status":"asked","surfaceId":"...","hint":"..."}` at once.
- When a wait ends with `pending`, `herdr-huddle detach <surfaceId>` (MCP: `huddle_detach`) stops waiting and leaves the question in the panel. If you had already answered, `detach` returns the answer as `wait` would.

In both cases the agent ends its turn. When you answer, the mod sends the answer to the agent's terminal as a message that starts with `[Huddle]`:

```text
[Huddle] Answer to "Deploy" (ask-s1a2): {"answers":{"Where to deploy?":"Production"}}
```

A full surface comes as `{"action": ..., "context": ..., "comments"?, "dataModel"?}` (the data model only when the surface sends it, and only up to 4000 characters). If you dismiss the card, the message says so and tells the agent not to ask again. If the delivery fails (the agent is gone, say), the card goes back to `pending` with `Could not deliver the answer: <reason>`.

Only questions can be detached. A function request from the panel (`callAgentFunction`) on a detached card is never answered, since the agent is not there to answer it.

## In the Sidebar

Huddle feels best docked in the right sidebar, next to Files and Changes. There it follows the tab on screen and shows the questions from that tab's agents. When two or more agents ask at once, each gets a subtab with a dot while it waits; once answered, the subtab goes away.

The header has a control with two scopes, `This Tab` (the default) and `All Tabs`, which remembers your choice. In `This Tab`, questions waiting in other tabs show as `2 in Other Tabs`, and a click switches to `All Tabs`. In `All Tabs`, every live terminal's questions are listed, with subtabs per agent, and a click on a card's space and tab text takes you to its agent. The sidebar still opens and closes by the tab on screen, whatever the scope.

When a question arrives in the tab you are on, or you switch to a tab that has one, the sidebar opens on Huddle. After you answer and nothing is left in that tab, the sidebar goes back to how it was (closed, or on Files, for example). If you switched it to something else in the meantime, it stays as you left it.

The clock icon in the header switches the cards for `Recent`: your last 30 answers, newest first, with agent, title, time and one line that says what happened (`Question: answer`, the action and its context, `Dismissed`, `Answered in Terminal`, the comment you sent, or `Redacted`). With nothing yet it says `No Answers Yet`.

Docking takes a personal copy of Herdr's shipped layout and tab bar, which are read-only. `herdr-huddle setup` does it for you:

```sh
herdr-huddle setup           # prints the plan and changes nothing
herdr-huddle setup --apply   # does only the steps that are still needed
```

It answers `{"status":"docked"}` when Huddle is already there. Otherwise, the plan lists the steps: clone the layout in use if it is the shipped one, add the `huddle` block to its `panel-body` stack, clone the `tabs` mod if it is the shipped one, add a Huddle button next to Files and Changes, and point the layout's tab bar at the cloned mod. When the layout is not one it recognizes (no `panel-body`, no Files and Changes buttons), it changes nothing and answers `manual` with the steps to do by hand. The by-hand version:

1. `herdr-app do layout.clone` the layout you use, and add this block to its `panel-body` stack:
   `{ "id": "huddle", "type": "block", "content": { "mod": "huddle" } }`
2. `herdr-app do mod.clone` the `tabs` mod, and add a button next to Files and Changes:
   `panelButton("huddle", "Huddle", "mods/huddle/icons/_sparkles.svg")`
3. In your cloned layout, point the tab bar block at the cloned tabs mod instead of `tabs`.

## Keyboard

Two things give the keyboard to the panel: moving focus to it with `pane.go` (the Herdr command that moves between panes), or `Focus Huddle` in the command palette. Clicking in the panel does not take the keyboard, so you can keep typing in the terminal. With the panel focused, the active card gets an `accent` border, and every choice on it shows its number.

| Key | What it does |
|---|---|
| Down arrow, `j` | Next card |
| Up arrow, `k` | Previous card |
| `1` to `9` | Pick choice N of the active card |
| Enter | Press the card's single primary button |
| Backspace, Delete | Dismiss the active card |
| `t` | `Answer in Terminal`, on cards made by the hook |
| Esc | Give the keyboard back to where it was before |

The choices of a card, in order: option buttons; else the options of its ChoicePicker (it picks one, or toggles when several are allowed); else the buttons that send an action. On a permission card they follow the buttons from left to right, minus the suggestion (`Always Allow` or `Allow and Switch to acceptEdits`): it saves a rule for good, so only a click presses it. With a suggestion, `1` is `Deny` and `2` is `Allow`. Any Button can be kept off the numbers the same way with `"@metadata": {"extensions": {"herdr_key": false}}`; a click still works. Keys do nothing while a text field has the focus, and the numbers hide. The mode ends when the panel loses the keyboard.

Two more palette entries do what the header buttons do: `Toggle Huddle Scope` (the sidebar copy only) and `Toggle Huddle Recent`.

## Permissions and Plans

With the Claude Code plugin, a permission request that Claude Code would ask in the terminal appears as a card in the panel, and so does a plan waiting for your approval. Claude Code's own allow and deny rules run first; the card only appears for what would have been asked.

In an interactive session Claude Code's native prompt stays in the terminal while the card is up. The first answer wins: answer in the terminal and the hook ends and the card goes away; answer in the card and the prompt in the terminal closes. Herdr shows the agent as `blocked` while the request waits, because the native prompt is on screen. In `claude -p` nobody can answer in a terminal, so a request the card leaves without a decision is denied by Claude Code. This holds for permissions and plans (the `PermissionRequest` hook). AskUserQuestion works differently (the `PreToolUse` hook): the question goes to the terminal only when the hook ends with no answer.

The permission card:

- `Allow <Tool>?` as the title (`mcp__server__tool` shows as `server: tool`), then the tool's description when it has one.
- The content to review, whole, in a code block: the command for Bash, the file path and the text for Edit, Write, MultiEdit and NotebookEdit, and the tool input as JSON for the rest.
- A `Reason (optional)` field.
- `Deny`, then `Always Allow` or `Allow and Switch to acceptEdits` when Claude Code suggests one, then `Allow` as the primary button. A line above the buttons says which rule would be saved and where. The suggestion button answers to a click only, never to a number key. Huddle offers only a rule that allows, or the switch to `acceptEdits`. It never offers `bypassPermissions`, `auto`, `dontAsk` or any other mode.

The plan card, `Review Plan`: the plan in Markdown, the plan file's path, a `Feedback (optional)` field, `Keep Planning` and `Approve Plan` as the primary button.

What each button gives back to Claude Code:

| Button | Decision |
|---|---|
| Allow, Approve Plan | allow (a plan is approved with the input as Claude Code sent it) |
| Always Allow, Allow and Switch to acceptEdits | allow, and the suggested permission update |
| Deny | deny, with your reason |
| Keep Planning | deny, with `The user wants to keep planning.` and your feedback |

Nothing is approved by failure. The dismiss `x`, `Answer in Terminal`, a card removed by someone else, Huddle switched off, a timeout (28 minutes), an error in the hook or no panel to draw the card all end the same way: the hook says nothing and exits with code 0, so the decision stays with Claude Code: its prompt, already on screen in an interactive session, or a denial in `claude -p`. Content to review above 6000 characters, or a plan above 12000, gets no card at all rather than a shortened one.

The hook shows a card when the agent's tab is on screen, or when the sidebar is alive and showing Huddle. Otherwise Claude Code asks in the terminal, as before.

To turn it off, set `"permissions": false` or `"plans": false` in `config.json`, or `"hook": false` for every hook card.

## Show Information

Not every interaction is a question. `herdr-huddle show` (MCP: `huddle_show`) pins an info card: status, progress, a table, a chart, a flow. It does not block the agent, which can keep it current with `updateDataModel`. The card stays until you close it or the agent removes it. Info cards do not trigger notifications.

## The Herdr Catalog

On top of the A2UI v1.0 basic catalog, Huddle ships its own catalog, `urn:herdr-huddle:catalog:herdr:v1` ([docs/spec/herdr_catalog.json](docs/spec/herdr_catalog.json)): **Table**, **Chart** (bar, line and donut), **Diagram** (flow and sequence), **Code** (with a one-click Copy button), **Steps** and **Metric**. All drawn natively in your theme's colors. The short form picks this catalog on its own when a surface uses one of these components.

Is a surface more expensive than plain Markdown? A small measurement (three scenarios, one independent agent run each, output tokens; see [docs/token-study](docs/token-study)):

| Scenario | Markdown | Basic catalog | Herdr catalog | Herdr catalog, compact JSON |
|---|---|---|---|---|
| Question with 3 options | 205 | 623 | 841 | 483 |
| Status of 6 services | 210 | 576 | 576 | 334 |
| OAuth login flow | 414 | 455 | 440 | 270 |

A surface usually costs more tokens than Markdown, except for flows and diagrams, and compact JSON narrows the gap. What you get for it is a structured answer instead of free text to parse. The study came before the short format and does not cover it.

## Comment in Huddle

Select text in an agent's terminal and a **Comment in Huddle** button appears near the pointer. It leaves keyboard focus in the terminal, so Cmd+C still copies. A click opens the quoted selection with a comment box; **Send to Agent** delivers the quote and your comment to that agent's terminal.

Reading a long answer and reacting as you go? Keep selecting. With two or more comments for the same agent, a bar at the top offers **Send All to Agent**, which delivers them as one numbered message.

The button is watched by the sidebar copy of Huddle, so it works once Huddle is docked in the sidebar and has been shown at least once. It covers agents on this computer.

Programs that capture the mouse, such as Claude Code in fullscreen mode, keep the selection to themselves: hold Shift while you drag. `"commentChip": false` in `config.json` turns the button off.

## Badge and Sound

The sidebar copy of Huddle sets the Herdr badge to the number of questions waiting in every live terminal, and clears it at zero. It plays Herdr's `blocked` sound for new questions, but not for questions that were already waiting when Huddle started. Info cards and comments never count. `"badge": false` and `"sound": false` in `config.json` turn them off.

## History and Cleanup

Every question or comment card you close by acting on it (an answer, the `x`, `Answer in Terminal`, a sent comment) leaves a record, and info cards leave none; each record is a file in `~/.config/herdr-app/data/huddle/history/`. The `Recent` list reads them, and so does the CLI:

```sh
herdr-huddle history             # the 20 newest answers of this terminal
herdr-huddle history --limit 50 --all
```

`herdr-huddle gc` cleans up after the panel: terminal folders with no open question, no reply waiting and no activity for a day, folders untouched for 14 days, the function ledgers (`calls-*.json`) of surfaces that are gone, and history records beyond the 500 newest or older than 90 days. Add `--dry-run` to see what would go without removing anything. It never removes the current terminal's folder, `config.json`, `sidebar.json` or `layout-restore.json`. Rendering a card runs the same cleanup by itself, at most once an hour. `"history": false` stops recording.

## Functions Between Agent and Panel

Both directions of A2UI v1.0:

- A button with a `functionCall` to a function the panel does not have becomes `callAgentFunction`. `wait` returns `status: "call"` and the agent answers with `herdr-huddle respond` (MCP: `huddle_respond`).
- The agent sends `callRendererFunction` (for example, `formatDate`); the panel runs it and `wait` returns `status: "functionResult"`. `openUrl` is the exception: it opens only `http`, `https` and `mailto` links, and only from a button you click.

## Configuration

`~/.config/herdr-app/data/huddle/config.json` (optional). Every key with its default:

```json
{
  "open": "auto",
  "layout": { "panel": "panel", "stack": "panel-body", "child": "huddle" },
  "closePanel": true,
  "hook": true,
  "enabled": true,
  "commentChip": true,
  "history": true,
  "badge": true,
  "sound": true,
  "permissions": true,
  "plans": true
}
```

- `open`: `auto` uses the huddle block in the layout if there is one, otherwise a pane to the right of the agent; `layout` only the block; `pane` only the pane; `none` opens nothing.
- `layout`: the names the CLI looks for when it checks whether Huddle is docked: the sidebar `panel` block, the `stack` inside it and Huddle's `child` id. Change them only if your layout names them differently.
- `closePanel`: puts the sidebar back as it was (or closes the agent's pane) when no question is left in the tab.
- `enabled`: `false` turns everything off; the CLI and MCP return `disabled` and the hook lets Claude Code ask in the terminal.
- `hook`: turns off every hook card (questions, permissions and plans) without uninstalling the plugin.
- `commentChip`: shows the Comment in Huddle button when you select text in an agent's terminal.
- `history`: records your answers for `Recent` and `herdr-huddle history`.
- `badge`: the number of waiting questions on Herdr's badge.
- `sound`: a sound for each new question.
- `permissions`: cards for Claude Code permission requests.
- `plans`: cards for Claude Code plans.

Only `false` turns a boolean off. `herdr-huddle doctor` prints the values in effect.

## Security and Privacy

Huddle runs on your machine and sends nothing out of it. It reads and writes files in `~/.config/herdr-app/data/huddle/`: the `inbox/` (cards the agents wrote), the `outbox/` (your actions), a few small state files, and the `history/` folder. The mod also reads the layouts to find its sidebar block, and `herdr-huddle setup --apply`, only when you run it, clones and edits a layout and the `tabs` mod through `herdr-app`. The CLI also asks `herdr-app` and `hc` about terminals and tabs.

The history keeps your answers as plain text, including what you typed in a field, except for a card with an `obscured` field: that record is saved as `Redacted`, with no answer in it. To keep nothing, set `"history": false`, and remove the folder if you like. Do not ask for a secret in a card.

The inbox and the outbox are files that any program running as you can write. An agent that can write to that folder can forge an answer, or approve a permission by writing the outbox file for a card it knows. Huddle closes the easy ways in: a card made by a hook (a permission request, a plan, an AskUserQuestion) cannot be changed, answered, detached or closed by `render`, `wait`, `detach`, `close`, `respond` or any MCP tool, and no flag, variable or argument hands that ownership to a command. That is not a sandbox. Keep `deny` rules in Claude Code for whatever must never be allowed, since they run before any card appears.

## Limits

- Only the A2UI v1.0 basic catalog and the Herdr catalog; other catalogs are rejected. `Image` uses Herdr's image loader (paths relative to `~/.config/herdr-app`); a remote URL may not show. `Video` and `AudioPlayer` become a button that opens the system app. `Modal` opens inline in the card.
- A question from an agent whose tab is not on screen waits in the inbox until you visit that tab, and Herdr shows the agent as working, not waiting for you. That is why the Claude Code hook only uses the panel when the agent's tab is on screen, or when the sidebar is alive and showing Huddle (where `All Tabs` lists it); otherwise Claude Code asks in the terminal as usual, and Herdr lets you know. With the default `This Tab` scope, a card from another tab sits behind the `in Other Tabs` notice until you switch to `All Tabs`.
- The sidebar copy of the mod starts the first time Huddle shows and keeps running with the sidebar closed; from then on it opens the sidebar when you enter a tab with a question. Before that, the agent's `wait` does it. The badge, the sound and the scope belong to that copy.
- The CLI waits 100 s by default and returns `pending`; the agent runs `detach` and ends its turn, or `wait` again. The Claude Code hook waits up to 28 min; if you do not answer, an AskUserQuestion goes back to the terminal (a permission request or a plan was already asking there). If no panel shows a sign of life within 6 s of the question (the mod is not installed, the pane did not open), it goes back to the terminal right away.
- A hook card that is too long to show whole (more than 6000 characters to review in a permission request, more than 12000 in a plan) is not shown. Claude Code asks in the terminal, or denies the request in `claude -p`.
- A detached answer goes to whatever agent runs in that terminal when you click. If none does, the card goes back to `pending` with a message.
- An agent that runs its commands through a daemon started in another terminal carries that terminal's `HC_TERMINAL_ID`. When that terminal is gone, the CLI answers `error` instead of writing a card nobody would see. Start Codex with `--no-daemon` inside Herdr.
- The badge works on macOS only.
- Built and tested on macOS.

## Credits

Huddle implements [A2UI](https://a2ui.org), the open protocol for agent-generated interfaces, published by the A2UI project under Apache 2.0. Huddle is an independent project, not affiliated with A2UI or Herdr.

## License

[MIT](LICENSE), by Jota Furtado. Lucide icons (ISC) and A2UI schemas (Apache 2.0): see [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).
