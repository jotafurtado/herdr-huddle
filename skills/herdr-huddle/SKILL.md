---
name: herdr-huddle
description: Ask the user questions and show information (tables, charts, diagrams, progress) in Huddle, a native Herdr panel next to your terminal, using A2UI v1.0, and get the answer back as JSON. Use it whenever you run inside Herdr (HC_TERMINAL_ID is set) and need a decision, a confirmation, a choice between options or data from the user, instead of asking in plain text. Also use it to show status, progress, tables, charts and diagrams without asking anything. Do not use it outside Herdr.
---

# Using Huddle

Huddle is a panel to the right of your terminal inside Herdr. It does three things:

- **Ask** (`herdr-huddle ask`): a question becomes a card. The user clicks or fills it in, and you
  get the action back as JSON. That is faster for them than reading a paragraph and typing an answer.
- **Show** (`herdr-huddle show`): an info card with a table, metrics, a chart, a diagram, steps or
  code to copy. It does not block you.
- **Comments**: the user selects text in your terminal and sends you a comment that quotes it.

Check first: `echo $HC_TERMINAL_ID` must print a value. Without it, ask in the terminal.

Write the card text (titles, questions, options, buttons) in the language you are using with the user.

## When to Use It

- Choosing between paths ("which approach?", "which database?").
- Confirming before acting ("can I run the migration?").
- Collecting data (names, amounts, dates, several options at once).
- Showing a result that reads better as structure than as terminal text: a table, key numbers,
  a chart, a flow or a sequence, the progress of a long task, a command or prompt to copy.
  See "Showing Information Without Asking".

In Claude Code, the AskUserQuestion tool already lands in this panel through the plugin's hook.
Use the CLI when you need more than multiple choice: fields, dates, sliders, several steps.

## How to Ask

```sh
herdr-huddle ask <<'JSON'
{
  "title": "Staging Deploy",
  "components": [
    {"id": "root", "component": "Column", "children": ["q", "env", "notes", "actions"]},
    {"id": "q", "component": "Text", "text": "Where should I deploy the **feature/login** branch?"},
    {"id": "env", "component": "ChoicePicker", "displayStyle": "chips",
     "options": [{"label": "Staging", "value": "staging"}, {"label": "Production", "value": "prod"}],
     "value": {"@path": "/env"}},
    {"id": "notes", "component": "TextField", "label": "Notes", "variant": "longText", "value": {"@path": "/notes"}},
    {"id": "cancelText", "component": "Text", "text": "Cancel"},
    {"id": "cancel", "component": "Button", "child": "cancelText", "action": {"event": {"name": "cancel"}}},
    {"id": "okText", "component": "Text", "text": "Confirm Deploy"},
    {"id": "ok", "component": "Button", "variant": "primary", "child": "okText",
     "action": {"event": {"name": "confirm", "context": {"env": {"@path": "/env"}, "notes": {"@path": "/notes"}}}}},
    {"id": "actions", "component": "Row", "justify": "end", "children": ["cancel", "ok"]}
  ],
  "dataModel": {"env": ["staging"], "notes": ""}
}
JSON
```

Run it with a shell timeout of at least 120 s. The CLI waits 100 s (`--timeout S` changes that).

## What Comes Back

```json
{"status": "answered", "surfaceId": "s1a2b3", "action": {"name": "confirm", "context": {"env": ["prod"], "notes": ""}}, "dataModel": {"env": ["prod"], "notes": ""}}
```

- `answered`: read `action.name` (which button) and `action.context`. `dataModel` holds the whole form.
- `pending`: the user has not answered yet. Run `herdr-huddle wait <surfaceId>` again. Do not ask again.
- `call`: the panel asked you for a function (see "Functions Between You and the Panel").
- `dismissed`: the user closed the card (`reason: "dismiss"`) or chose to answer in the terminal (`reason: "answerInTerminal"`). Do not repeat the question in the panel; go on with what you have, or ask in the terminal when the reason says so.
- `closed`: the card was removed (by you or another process) before an answer.
- `disabled`: the user turned Huddle off. Ask in the terminal and do not try the panel again in this task.
- `invalid` (exit 2): the `problems` list says what to fix. Fix it and send again.
- `error` (exit 3): Huddle cannot reach your terminal, because you are outside Herdr or `HC_TERMINAL_ID`
  names a terminal that is gone. Nothing was shown. Tell the user and continue in the terminal.

## Showing Information Without Asking

Status, progress, tables, charts and flows also go to the panel, with `herdr-huddle show`
(MCP: `huddle_show`). It does not block: it returns the surfaceId right away. The card stays until the
user closes it or you run `herdr-huddle close <id>`. Do not run `wait` on an info card: show it, sum it up
in one line in the terminal, and carry on or end your turn. Closing it brings back nothing you need. To update
it (a deploy's progress, for example), send `updateDataModel` with the same surfaceId through `herdr-huddle render`: only what changed.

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

## The Herdr Catalog

Besides the basic catalog, the panel has its own catalog (`docs/spec/herdr_catalog.json`). The short form
picks it on its own when the surface uses one of these components. Prefer them to building a table or a flow
out of Rows and Columns: they read better and cost fewer tokens.

| Component | Properties |
|---|---|
| Table | columns [{key, label, align: start, center or end, kind: text, number, badge or code}], rows (a list or @path), tones {value: done, blocked, working, idle, accent, neutral}, caption |
| Chart | variant: bar, line or pie; data [{label, value}] or labels + series [{name, values}]; unit; height |
| Diagram | variant flow: nodes [{id, label, kind: start, step, decision or end, tone}], edges [{from, to, label}]. variant sequence: participants [{id, label}], messages [{from, to, label, dashed}] |
| Code | code, language, title. The panel adds a Copy button: use it for commands and prompts the user should copy. |
| Steps | steps [{label, status: done, active, pending or failed, detail}] |
| Metric | label, value, unit, delta, tone |

Send compact JSON, without indentation: the same surface costs about 40% fewer tokens.

## Functions Between You and the Panel

- **The panel asks you:** a Button with `"action": {"functionCall": {"@call": "listBranches", "args": {...}}}`
  naming a function the panel does not have. `wait` returns `{"status": "call", "functionCallId", "call": {name, args}}`.
  Do the work, update the screen with `updateDataModel` if you like, and answer with
  `herdr-huddle respond <surfaceId> <functionCallId> '<JSON value>'` (or `--error "reason"`). Then run `wait` again.
  ChoicePicker `options` are a fixed list in the component, with no `@path`: to change the options,
  send `updateComponents` with the ChoicePicker rewritten.
- **You ask the panel:** the `callRendererFunction` message (for example, `formatDate` in the user's time zone and locale).
  `wait` returns `{"status": "functionResult", "value"}`. `openUrl` does not work this way: put it on a
  Button action. It opens only `http`, `https` and `mailto` links, when the user clicks.

## Comments From the User

The user can select text in your terminal and click "Comment in Huddle". The comment reaches
you as a regular message that quotes the selected text, and several comments can arrive together as a numbered list.
Treat them as feedback on those parts of your answer.

## Components (A2UI v1.0 Basic Catalog)

Every component has an `id` and a `component`. One of them must have `id: "root"`. Children are referenced by id.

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

## Good Practice

- One short question per card. Titles in Title Case: "Confirm Deploy", "Pick a Database".
- Button labels name the action: "Run Migration", not "OK".
- Say in one sentence what each choice will do.
- Number every question: "Q1 - Database", "Q2 - Deploy Window", in the question text or the picker label. In an interview that spans several cards, keep counting from the previous card (Q10, Q11...), so the person can refer to any question by number.
- The panel puts a comment box under every ChoicePicker on a question card. The person can pick an option and add details, or skip the options and write another answer. A picker with a comment counts as answered, so its `required` check does not block the send. Comments come back in the answer as `comments`, keyed by the picker's id: `{"status": "answered", "action": {...}, "dataModel": {...}, "comments": {"q3": "only on weekdays"}}` (also in `action.metadata.extensions.herdr_comments`). Read them with the picker's value. Do not add an "Other" option, a free-text field per question or a general notes field for this. For a closed list where comments make no sense, turn the box off with `"@metadata": {"extensions": {"herdr_comment": false}}`.
- To update an open card (progress, next step), send `updateDataModel` or `updateComponents` with the same surfaceId through `herdr-huddle render`.
- After the answer, the card goes away on its own. `herdr-huddle close <id>` removes a card you no longer need.
