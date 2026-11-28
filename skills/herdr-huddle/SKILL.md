---
name: herdr-huddle
description: Ask the user questions and show information (tables, charts, diagrams, progress) in Huddle, a native Herdr panel next to your terminal, using A2UI v1.0, and get the answer back as JSON. Use it whenever you run inside Herdr (HC_TERMINAL_ID is set) and need a decision, a confirmation, a choice between options or data from the user, instead of asking in plain text. Also use it to show status, progress, tables, charts and diagrams without asking anything. Do not use it outside Herdr.
---

# Using Huddle

Huddle is a panel next to your terminal inside Herdr. It does three things:

- **Ask** (`herdr-huddle ask`): a question becomes a card. The user clicks or types, and you get the answer as JSON.
- **Show** (`herdr-huddle show`): an info card with a table, metrics, a chart, a diagram, steps or code to copy. It does not block you.
- **Comments**: the user selects text in your terminal and sends you a comment that quotes it. Treat it as feedback on that part of your answer.

Check first: `echo $HC_TERMINAL_ID` must print a value. Without it, ask in the terminal.

Write the card text (titles, questions, options, buttons) in the language you are using with the user.

## How to Ask

Start with the short format. It covers a choice, a multiple choice and a free-text answer:

```sh
herdr-huddle ask -q "Which database should the service use?" -o MySQL -o PostgreSQL
herdr-huddle ask -q "Which environments?" -o Staging -o Production --multi
herdr-huddle ask -q "What should the branch be called?"
```

`-o` repeats, `--header H` sets the title, and a question without `-o` is free text. For several questions, send JSON (each one needs two options or more, and the question texts must be unique):

```sh
herdr-huddle ask <<'JSON'
{"title": "Deploy", "questions": [
  {"question": "Where to deploy?", "options": ["Staging", {"label": "Production", "description": "Needs a release tag"}]},
  {"question": "Which checks?", "multiSelect": true, "options": ["Unit", "E2E", "Lint"]}
]}
JSON
```

Use a full surface (below) only when you need fields, dates, sliders, validation, several steps or a layout of your own.

Run `ask` with a shell timeout of at least 120 s: it waits 100 s (`--timeout S` changes that). MCP: `huddle_ask` takes `questions` or `surface`.

In Claude Code, AskUserQuestion already lands in the panel through the plugin's hook, and so do permission requests and plans. The hook owns those cards: you cannot change, answer or close them.

## What Comes Back

Short format:

```json
{"status":"answered","surfaceId":"ask-s1a2","answers":{"Where to deploy?":"Production","Which checks?":"Unit, Lint"}}
```

Several choices are joined by commas. A comment the user added follows the choice (`Production. Comment: after 6 pm`).

Full surface:

```json
{"status":"answered","surfaceId":"s1a2b3","action":{"name":"confirm","context":{"env":["prod"]}},"dataModel":{"env":["prod"]},"comments":{"env":"after 6 pm"}}
```

`action.name` is the button, `action.context` its resolved context, `dataModel` the whole form (left out when the surface sets `sendDataModel: false`), `comments` the text typed under each ChoicePicker, keyed by picker id.

Other statuses:

- `pending`: the user has not answered yet. Do not ask again. Run `herdr-huddle detach <surfaceId>` and end your turn: the answer reaches you as a message that starts with `[Huddle]`. To keep waiting instead, run `herdr-huddle wait <surfaceId>`.
- `asked` (from `ask --async`) and `detached`: the question stays in the panel and you are not waiting. End your turn. Do not poll or ask it again.
- `dismissed`: the user closed the card (`reason: "dismiss"`) or chose to answer in the terminal (`reason: "answerInTerminal"`). Do not repeat the question in the panel; go on with what you have, or ask in the terminal when the reason says so.
- `call`: the panel asked you for a function (see below).
- `closed`: the card was removed before an answer.
- `disabled`: the user turned Huddle off. Ask in the terminal and do not try the panel again in this task.
- `invalid` (exit 2): `problems` says what to fix. Fix it and send again.
- `error` (exit 3): Huddle cannot reach your terminal (you are outside Herdr, or `HC_TERMINAL_ID` names a terminal that is gone). Nothing was shown. Tell the user and continue in the terminal.

Output is one compact JSON line. Add `--pretty` to read it indented.

## When the Answer Can Wait

Use `herdr-huddle ask ... --async` when you can do nothing more until the answer (MCP: `async: true`). It returns `{status: "asked"}` at once. End your turn. The answer arrives in your terminal later as a message:

- `[Huddle] Answer to "<title>" (<surfaceId>): {"answers": {...}}` for the short format, or `{"action": ..., "context": ..., "comments"?, "dataModel"?}` for a full surface.
- `[Huddle] The user dismissed "<title>" (<surfaceId>) without answering. Do not ask it again; continue with what you have.`

Read it as the user's answer to that question and continue the task. Do not wait for it with a loop.

`herdr-huddle history [--limit N] [--all]` lists the answers the user gave, newest first (this terminal only, `--all` for every one). Use it to recover an answer you lost from context. Answers are plain text: do not ask for secrets in Huddle.

## Showing Information Without Asking

Status, progress, tables, charts and flows go to the panel with `herdr-huddle show` (MCP: `huddle_show`). It returns the surfaceId right away. The card stays until the user closes it or you run `herdr-huddle close <id>`. Do not `wait` on an info card: show it, sum it up in one line in the terminal, and carry on or end your turn. To update it (a deploy's progress, for example), send `updateDataModel` with the same surfaceId through `herdr-huddle render`: only what changed.

```sh
herdr-huddle show <<'JSON'
{"title": "Staging Deploy", "components": [
  {"id": "root", "component": "Column", "children": ["t", "s"]},
  {"id": "t", "component": "Table", "columns": [{"key": "svc", "label": "Service"}, {"key": "st", "label": "Status", "kind": "badge"}, {"key": "s", "label": "Time (s)", "kind": "number"}],
   "rows": {"@path": "/rows"}, "tones": {"ok": "done", "failed": "blocked"}},
  {"id": "s", "component": "Steps", "steps": [{"label": "Build", "status": "done"}, {"label": "Deploy", "status": "active"}]}
], "dataModel": {"rows": [{"svc": "api", "st": "ok", "s": 41}, {"svc": "billing", "st": "failed", "s": 52}]}}
JSON
```

## Full Surfaces

A surface is a list of components. One must have `id: "root"`, and children are referenced by id. This one asks for an environment and notes:

```sh
herdr-huddle ask <<'JSON'
{"title": "Staging Deploy", "components": [
  {"id": "root", "component": "Column", "children": ["q", "env", "notes", "actions"]},
  {"id": "q", "component": "Text", "text": "Where should I deploy the **feature/login** branch?"},
  {"id": "env", "component": "ChoicePicker", "displayStyle": "chips",
   "options": [{"label": "Staging", "value": "staging"}, {"label": "Production", "value": "prod"}],
   "value": {"@path": "/env"}},
  {"id": "notes", "component": "TextField", "label": "Notes", "variant": "longText", "value": {"@path": "/notes"}},
  {"id": "okText", "component": "Text", "text": "Confirm Deploy"},
  {"id": "ok", "component": "Button", "variant": "primary", "child": "okText",
   "action": {"event": {"name": "confirm", "context": {"env": {"@path": "/env"}, "notes": {"@path": "/notes"}}}}},
  {"id": "actions", "component": "Row", "justify": "end", "children": ["ok"]}
], "dataModel": {"env": ["staging"], "notes": ""}}
JSON
```

### The Herdr Catalog

Besides the basic catalog, the panel has its own (`docs/spec/herdr_catalog.json`). The surface picks it on its own when it uses one of these components. Prefer them to building a table or a flow out of Rows and Columns.

| Component | Properties |
|---|---|
| Table | columns [{key, label, align: start, center or end, kind: text, number, badge or code}], rows (a list or @path), tones {value: done, blocked, working, idle, accent, neutral}, caption |
| Chart | variant: bar, line or pie; data [{label, value}] or labels + series [{name, values}]; unit; height |
| Diagram | variant flow: nodes [{id, label, kind: start, step, decision or end, tone}], edges [{from, to, label}]. variant sequence: participants [{id, label}], messages [{from, to, label, dashed}] |
| Code | code, language, title. The panel adds a Copy button: use it for commands and prompts the user should copy. |
| Steps | steps [{label, status: done, active, pending or failed, detail}] |
| Metric | label, value, unit, delta, tone |

Send compact JSON, without indentation.

### Basic Catalog (A2UI v1.0)

| Component | Properties |
|---|---|
| Text | text, variant: body or caption. Accepts simple markdown. |
| Column, Row | children (a list of ids), justify, align. A child with weight takes the free space. |
| List | children, direction: vertical or horizontal |
| Card | child |
| Divider | axis |
| Button | child (a Text), variant: default, primary or borderless, action |
| TextField | label, value, placeholder, variant: shortText, longText, number or obscured |
| CheckBox | label, value (boolean) |
| ChoicePicker | options [{label, value}], value (a list of strings), variant: mutuallyExclusive or multipleSelection, displayStyle: checkbox or chips, filterable. The panel adds a comment box under it (see Good Practice) |
| Slider | label, min, max, steps, value |
| DateTimeInput | label, value (ISO 8601), enableDate, enableTime |
| Tabs | tabs [{title, child}] |
| Modal | trigger, content |
| Icon | name (check, close, info, warning, error, folder, search, settings, ...) |
| Image, Video, AudioPlayer | url |

- **Data binding:** `{"@path": "/form/name"}` reads and writes the `dataModel`. Editable fields should point to a path.
- **Actions:** `{"event": {"name": "confirm", "context": {"x": {"@path": "/x"}}}}`. The `context` comes back resolved.
- **Text with data:** `{"@call": "formatString", "args": {"value": "Hello ${/user/name}"}}`.
- **Validation:** `"@checks": [{"condition": {"@call": "required", "args": {"value": {"@path": "/x"}}}, "message": "Required."}]`. A primary button does not send while a field is invalid.
- **Lists from data:** `"children": {"componentId": "row", "path": "/items"}`. Inside the template, use relative paths (`{"@path": "name"}`).
- Functions: required, regex, length, numeric, email, formatString, formatNumber, formatCurrency, formatDate, pluralize, openUrl, and, or, not.

`herdr-huddle catalog` lists what the panel accepts. The official schema is at https://a2ui.org/specification/v1.0-a2ui/.

### Functions Between You and the Panel

- **The panel asks you:** a Button with `"action": {"functionCall": {"@call": "listBranches", "args": {...}}}` naming a function the panel does not have. `wait` returns `{"status": "call", "functionCallId", "call": {name, args}}`. Do the work, update the screen with `updateDataModel` if you like, and answer with `herdr-huddle respond <surfaceId> <functionCallId> '<JSON value>'` (or `--error "reason"`). Then run `wait` again. This needs you to wait: a question you detached cannot call functions. ChoicePicker `options` are a fixed list: to change them, send `updateComponents` with the ChoicePicker rewritten.
- **You ask the panel:** the `callRendererFunction` message (for example, `formatDate` in the user's time zone and locale). `wait` returns `{"status": "functionResult", "value"}`. `openUrl` does not work this way: put it on a Button action. It opens only `http`, `https` and `mailto` links, when the user clicks.

## Good Practice

- One short question per card. Titles in Title Case: "Confirm Deploy", "Pick a Database".
- Button labels name the action: "Run Migration", not "OK".
- Say in one sentence what each choice will do.
- Number every question: "Q1 - Database", "Q2 - Deploy Window", in the question text or the picker label. In an interview that spans several cards, keep counting from the previous card (Q10, Q11...), so the person can refer to any question by number.
- The panel puts a comment box under every ChoicePicker on a question card. The person can pick an option and add details, or skip the options and write another answer. A picker with a comment counts as answered, so its `required` check does not block the send. Do not add an "Other" option, a free-text field per question or a general notes field for this. For a closed list where comments make no sense, turn the box off with `"@metadata": {"extensions": {"herdr_comment": false}}`.
- To keep a button off the number keys, because it does something lasting, give it `"@metadata": {"extensions": {"herdr_key": false}}`. It gets no number and only a click presses it.
- To update an open card (progress, next step), send `updateDataModel` or `updateComponents` with the same surfaceId through `herdr-huddle render`.
- After the answer, the card goes away on its own. `herdr-huddle close <id>` removes a card you no longer need.
