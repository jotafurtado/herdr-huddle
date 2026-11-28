# Huddle

Huddle, A2UI for Herdr. A panel where your coding agents ask and you answer. When an agent inside Herdr needs a decision, a confirmation or some data, the question shows up as a native card to the right of its terminal, drawn from the open A2UI v1.0 protocol (basic catalog), with buttons, choices, fields, dates and sliders. The answer goes back to the agent as JSON.

![Huddle](preview.png)

The same panel shows what an agent wants to present without asking: tables, charts, flows, sequence diagrams, code, steps and metrics, through the Herdr catalog. And you can comment on text you selected in an agent's terminal: a `Comment in Huddle` button opens the quoted selection with a comment box.

## What You See

Everything uses `theme()`: `surface` background, cards in `background` with an `input` border (`border` once answered), `accent` highlights, the primary button in `solid`/`solid_foreground`, errors in `ansi1`. The root has a 1px `border` outline and 10px corners, like Files and Changes.

1. **Header**, 42px: just the name `Huddle`, semibold, no icon, like Files and Changes; a clickable `2 in Other Tabs` notice with a `blocked` dot when questions wait in tabs off screen (it goes to the agent with `agent.focus`); and, with open questions in this tab, a counter pill in `accent`.
2. **Batch bar**: with two or more pending comments for the same agent, a bar right under the header, `N comments for <agent>` and a primary `Send All to Agent` button with the `send` icon.
3. **Cards**, one per surface, 14px padding and 12px corners, open ones first, then by arrival:
   - Top line: the agent program's icon and name (from `agents()`), the space and tab in the general panel, the time (`now`, `3 min`) and an `x` that dismisses the question.
   - The surface title, 14px semibold. For AskUserQuestion it is the question header (`2 Questions` when there are several); the header caption inside the surface only shows with more than one question.
   - The A2UI surface.
   - Closed: the surface at 60% opacity and a line with a check in `done` that says what happened: `Answer sent. The agent will continue.`, `Question dismissed.`, `Answer it in the terminal.`, `Comment sent to the agent.` or `Comment discarded.`.
   - Questions from AskUserQuestion: a muted footer link `Answer in Terminal` with a terminal icon, above a 1px `border` line.
   - Info card (`kind: "info"`): `border` outline, no footer; it stays until you close it with the `x` or the agent removes it.
   - Comment card: the quoted selection as a caption, a multiline `Comment` field, and `Cancel` and `Send to Agent` buttons. While sending, `Sending to the agent…`; then `Comment sent to the agent.`.
   - Waiting on an agent function: `Waiting for the agent…` with a terminal icon.
4. **Empty**: a message icon and `No Questions in This Tab` (`No Questions Right Now` in an agent's pane), with `Questions from your agents appear here.` In the sidebar, a quiet `Close Panel` button (`default` variant, `close` icon) puts the sidebar back as it was.
5. **Comment button**: with text selected in an agent's terminal for 450 ms (checked every 600 ms), a frameless 196x36 window near the pointer (`openOverlay` with `kind: "window"`), `accent` border, `sparkles` icon and `Comment in Huddle`. It never takes the keyboard; it goes away when the selection changes or ends.
6. **Subtabs**: when two or more agents in the tab on screen have questions, a row of 28px pills under the header, one per agent, with the program's icon and name (numbered when repeated), an `accent` border on the selected one and a `blocked` dot on those waiting for an answer. Once an agent's last question is answered, its subtab goes away.

Basic catalog components:

- `Text`: body 13px, caption 11.5px in `muted`; with simple markdown, `TextView.markdown`.
- `Column`, `Row`, `List`: flex with a 10/8 gap; `Row` wraps; `weight` becomes `flex_1`; `justify` and `align` from the schema.
- `Card`: `border` outline, 12px padding, 10px corners. `Divider`: 1px `border`.
- `Button`: 30px; `primary` in `solid`, `default` in `raised` with an `input` border, `borderless` as a link in `accent`. A disabled primary button turns neutral (`raised`, `input` border, `dim` text). With a layout as its child (a `Column` with a label and a caption), it becomes a clickable option card, left aligned.
- `TextField`: 11.5px label in `muted`, a 32px field with an `accent` border when focused and `ansi1` when invalid; `longText` is a `Textarea` that grows from 3 to 10 lines; `obscured` masks; `number` stores a number.
- `CheckBox`: a 16px box, filled with `accent` and a check when ticked.
- `ChoicePicker`: `chips` as wrapping pills; `checkbox` as rows with a box (multiple) or a dot (exclusive). An option label with a line break shows its first line as the name and the rest as a caption. `filterable` adds a filter field on top. On question cards (not info cards), a comment box sits under the options, always open: a `Textarea` with an `input` border (`accent` when focused) that grows from 1 to 6 lines, placeholder `Comment or another answer (optional)`. The comment never enters the data model. A picker with a comment counts as answered, so its `@checks` do not block the send. Every action sends the comments in `metadata.extensions.herdr_comments`, keyed by the picker id (`id@base` inside a template), and `wait` returns them as `comments`. Answered, the card shows the comment as text with a message icon, and drops an empty box. `"@metadata": {"extensions": {"herdr_comment": false}}` on the component turns it off.
- `Slider`: a 5px track in `raised`, fill and 14px thumb in `accent`, the value right of the label.
- `DateTimeInput`: a `YYYY-MM-DD`, `HH:MM` or `YYYY-MM-DD HH:MM` field, and a calendar button that opens a month grid (`CalendarState`), with today marked.
- `Tabs`: tabs with an `accent` underline on the selected one. `Modal`: the trigger opens the content inline, in a `popover` frame.
- `Icon`: schema names mapped to Lucide in `mods/huddle/icons/`.
- `Image`: `image(url)` in the `variant` sizes. `Video` and `AudioPlayer`: a button that opens the URL.

Herdr catalog components (`urn:herdr-huddle:catalog:herdr:v1`, extends the basic catalog; schema in `docs/spec/herdr_catalog.json`):

- `Table`: `columns` (`key`, `label`, `kind` text, number, badge or code, `align`) and `rows` as objects or lists; `badge` is colored by `tones` (`accent`, `done`, `working`, `blocked`, `idle`, `neutral`); header in `surface`, rows split by `border`.
- `Chart`: `bar` (horizontal bars with the value on the right), `line` (`paint_path` with x in percent, dashed grid) and `pie` (a 132px donut with a legend and percentages). Data in `data` (`{label, value}`) or `labels` + `series`. Values in US English format.
- `Diagram`: `flow` (boxes layered by distance from the start, curves with a chevron, edge labels, `kind` start, end, decision) and `sequence` (participants on top, dashed lifelines, numbered solid or dashed arrows).
- `Code`: `TextView.markdown` in a tilde fence longer than any run inside the code, with a sanitized `language` and an optional `title`. Above the block, a flat row (no border or background) shows the title and a `Copy` button; the language label is the one the markdown block draws (`_copy` icon) that puts the code on the clipboard and turns into `Copied` with a check in `done` for 1.7 s.
- `Steps`: a vertical timeline with `done`, `active`, `failed` and `pending`.
- `Metric`: label, a 22px value, `unit` and `delta` (negative in `blocked`, positive in `done`).

## How It Behaves

- **In the sidebar.** With a `{ "id": "huddle", "type": "block", "content": { "mod": "huddle" } }` block in the layout's `panel-body`, the mod shows only the questions from the terminals of the tab on screen (`focused().tab`, crossed with `panes()` and `agents()`) and follows tab switches. It opens the sidebar when a question arrives in this tab or when you enter a tab with a question: it reads the effective state in `layouts/.state/<name>.json` over `layouts/<name>.json`, runs `layout.select {stack, child}` on each stack along the path and `layout.show` on hidden nodes, and first saves how the sidebar was in `data/huddle/layout-restore.json` (`{layout, child, stacks, hidden, at}`). With no pending question left in this tab, it puts the sidebar back, but only if it still shows Huddle and the record belongs to the layout on screen. The CLI and the mod share one lock, `data/huddle/.sidebar-lock`. The mod only runs while it is shown; with the sidebar closed, whoever waits for the answer (`wait`, the hook) opens it when the question reaches the tab on screen or when you enter the agent's tab. It follows `config.json`: `open` `none` or `pane` leaves the sidebar alone; `closePanel: false` never closes it. Without the block, it opens a pane to the right of the agent. The `Huddle` button in the tab bar is a `panelButton` like Files and Changes.
- **Where questions come from.** Files at `~/.config/herdr-app/data/huddle/terminals/<terminal>/inbox/<surfaceId>.json`, written by the CLI: `{protocol: "herdr-huddle/1", surfaceId, terminal, title, agent, source: "cli" | "mcp" | "hook" | "comment", kind: "ask" | "info" | "comment", createdAt, updatedAt, answeredAt?, pendingCalls?, messages: [A2UI v1.0 messages]}`. Only `ask` counts as a pending question; `info` never blocks the agent. The mod watches `terminals/` with `watchFolder` and rereads every 10 s as a safety net.
- **Messages.** `createSurface` (with inline `components` and `dataModel`), `updateComponents` (by id), `updateDataModel` (`path` as a JSON Pointer, `null` deletes). New messages in the same file apply without losing what you already typed; a different `createdAt` restarts the surface. A path with a `__proto__`, `constructor` or `prototype` segment is refused by the CLI and ignored by the panel, and reads see own properties only.
- **Data binding.** `{"@path"}` absolute or relative to the template item; controls write to the data model on every change. Templates (`{componentId, path}`) render one child per item.
- **Functions.** required, regex, length, numeric, email, formatString (`${/path}`, `${relative}`, `${function(arg:value)}`), formatNumber and formatCurrency in US English format, formatDate (TR35 patterns, English month names), pluralize, openUrl, and, or, not, now, `@index`. `openUrl` opens only `http`, `https` and `mailto` links (anything else shows a `Blocked a link` notice) and only from a click: a `callRendererFunction` that asks for it gets an error.
- **Functions between agent and panel.** An agent's `callRendererFunction` runs in the panel against the `dataModel` as it was on arrival and goes back as `rendererFunctionResponse` in the outbox; answered ones are kept in `terminals/<terminal>/calls-<surfaceId>-<createdAt>.json` so they do not run again when the mod reloads. An `action.functionCall` naming a function the panel does not have becomes `callAgentFunction` in the outbox; the card shows `Waiting for the agent…` and takes no other call until an `agentFunctionResponse` with the same `functionCallId` arrives.
- **Comments.** Only the sidebar copy of the mod (no `props.terminal`) watches selections, so the button needs Huddle docked and shown once. A click on the button checks that focus and selection are unchanged, puts a marker on the clipboard, runs `terminal.copy`, reads the selection, and restores the clipboard only if it still holds what was copied there. The selection keeps up to 20000 characters (4000 show). The card goes to the terminal's inbox with `kind: "comment"`; `Send to Agent` checks that the terminal still runs an agent and sends `Comment on this selection:` with the selection quoted with `>` and the comment, through `hc send`. With two or more pending comments for the same agent, the batch bar sends them all in one message, `Comments on these selections:` with numbered items in the order they were made; a comment left empty holds the send and shows `Enter a comment.`. Terminals on another machine (an address with `/`) get no button. `commentChip: false` in `config.json` turns it off.
- **Validation.** `@checks` show under the field after it loses focus or changes. A primary `Button` only sends with every field valid; otherwise it shows every error. A `Button` with its own `@checks` stays disabled while they fail. Enter in a single-line field triggers the only primary button, if there is one and its own checks pass.
- **Answer.** A click on a `Button` with `action.event` writes `outbox/<surfaceId>.<ms>.json` (function messages use `<surfaceId>.<ms>-<random>.json`) with `{surfaceId, createdAt, message: {version: "1.0", action: {name, surfaceId, sourceComponentId, timestamp, context, userMessage?}}, dataModel}` and marks the card answered; on an info card, only `herdr.dismiss` closes it, at once and with no reply: the mod deletes the inbox file instead of writing to the outbox. The `x` sends the `herdr.dismiss` action; `Answer in Terminal`, `herdr.answerInTerminal`.
- **Quick questions.** A single single-choice AskUserQuestion becomes option cards (one click answers) plus an inline row with an `Other Answer` field and a `Send` button. Several questions or multiple choice become a form with `Send Answers`, with each question numbered (`1. `) and free text from each picker's comment box. The comment goes after the chosen options as `A, B. Comment: <text>`, or alone when no option was chosen. In the quick question, the field is `Comment or Other Answer`: text typed before clicking an option is added to it the same way. Multiple-choice answers come back in option order.
- **Closed terminals.** Cards from a terminal that no longer exists (missing from `terminals()` and `agents()`) leave the panel and the `in Other Tabs` count; their files stay in the inbox.
- **Notifications.** A new question fires `notify` with `<Agent> needs your input`. Info cards and comments never notify.
- **Presence.** An agent's pane (`props.terminal`) writes `terminals/<terminal>/panel.json` every 20 s; the sidebar writes `data/huddle/sidebar.json` every 5 s. Both delete the file on close. With the sidebar alive, the CLI leaves opening and closing to the mod.
- **Answered.** An action in `outbox/` with the surface's `createdAt` marks the card answered (function messages do not), even with no one waiting and after the mod reloads. The card goes away 1.6 s later.
- **Examples.** `props.example` (`showcase`, `quick`, `form`, `dashboard`, from `mods/huddle/examples/index.js`) shows a surface without writing anything: `herdr-app do tab.new --mod huddle --props '{"example":"showcase"}'`. During `herdr-app check`, the mod draws all of them, with the calendar open, to exercise the whole renderer. The check fails with `The check drew no example card.` if none is drawn.

## Built From

- `mods/huddle/model.js`: the surface (components, data model, JSON Pointer, functions, validation, building the action). No Herdr dependency.
- `mods/huddle/render.js`: the renderer. `prepare()` creates `InputState`, `TextareaState`, `SliderState` and `CalendarState` outside `render`, keyed by `surface|component|base`, and frees them when the surface leaves.
- `mods/huddle/herdr-catalog.js`: the Herdr catalog components, called by `render.js` when a name is not in the basic catalog.
- `mods/huddle/main.js`: the panel, reading the inbox and writing the outbox, the sidebar, the comment button and the batch bar, and the functions between agent and panel.
- `mods/huddle/types.d.ts` and `mods/huddle/jsconfig.json`: shared types (Entry, Host, Component, controls, layout) for JSDoc; Herdr does not load the `.d.ts`. `tsc -p mods/huddle/jsconfig.json` checks the whole mod with `checkJs` and `strict`.
- `mods/huddle/mod.json`: `{ "place": "none", "title": "Huddle", "overlay": { "kind": "dialog", "width": 460, "height": 0.8 } }`.
- `cli/`: `herdr-huddle` in TypeScript on Bun, with no runtime dependencies.
  - `ask`, `show`, `render`, `wait`, `respond`, `close`, `list`, `catalog`, `skill`, `doctor`. Accepts the short form `{title?, components, dataModel?}`, one message, a list or JSONL; validates against `docs/spec/basic_catalog.json` and `docs/spec/herdr_catalog.json` and returns `{status: "invalid", problems}` with exit 2. The short form picks the Herdr catalog on its own when it uses one of its components.
  - `show`: writes with `kind: "info"` and returns at once with `{status: "shown"}`.
  - `respond <surfaceId> <functionCallId> [json|-] [--error MSG]`: answers a `callAgentFunction`; rejects an id not in `pendingCalls`.
  - Opens the pane with `pane.split {direction: "right", pane: <agent's pane>, mod: "huddle", props: {terminal}}`, using `herdr-app ls` to find the agent's pane, and closes it with `pane.close` when no question is left. Keeps the id in `terminals/<terminal>/pane.json`.
  - `wait` returns `answered`, `pending` (timed out, 100 s by default), `dismissed`, `closed`, `call` (the panel asked for a function: `{functionCallId, call: {name, args}, dataModel}`, the surface stays open) or `functionResult` (the answer to a `callRendererFunction`).
  - `mcp`: a stdio MCP server with `huddle_ask`, `huddle_show`, `huddle_render`, `huddle_wait`, `huddle_respond`, `huddle_close`.
  - `hook claude`: PreToolUse for AskUserQuestion. Returns `permissionDecision: "allow"` with the full `updatedInput` plus `answers` (question to label, several joined by commas).
- `.claude-plugin/`, `hooks/hooks.json`, `skills/herdr-huddle/`: the Claude Code plugin (a hook with a 1800 s timeout, and the skill).
- `docs/agents-snippet.md`: the lines for the agents' global instructions file. They cover asking, showing info cards and comments, and point to `herdr-huddle skill`, which prints `skills/herdr-huddle/SKILL.md` without its frontmatter.

Herdr functions: `theme`, `props`, `appHome`, `readTextFile`, `writeTextFile`, `watchFolder`, `checking`, `notify`, `agents`, `terminals`, `panes`, `focused`, `run`, `layout`, `shared`, `hc`, `openOverlay`, `closeOverlay`; from GPUI, `window.paint_path`, `window.mouse_position`, `cx.read_from_clipboard` and `cx.write_to_clipboard`. Commands: `pane.split`, `pane.close`, `layout.select`, `layout.show`, `layout.hide`, `layout.resize`, `agent.focus`, `terminal.copy`, `terminal.clear_selection`. Programs: `hc send` (comments) and the `herdr-huddle` CLI on the agent side.

## Install

The mod alone draws nothing: agents reach it through the CLI in this repo. Install both.

1. Clone the repo and run `./install.sh`: it links `mods/huddle` to `~/.config/herdr-app/mods/huddle` and `cli/bin/herdr-huddle` to `~/.local/bin`, and runs `herdr-app check`. It needs Bun. If you copy `mods/huddle` instead of linking it, keep the CLI from the same clone.
2. Ask the person before each of the following steps, since they change files outside this folder:
   - Add `docs/agents-snippet.md` to the global instructions file (`~/.claude/CLAUDE.md`, `~/.codex/AGENTS.md`, `~/.config/opencode/AGENTS.md`, `~/.pi/agent/AGENTS.md`, `~/.gemini/GEMINI.md`; they are often links to a single file, check with `readlink`).
   - Optional, since `herdr-huddle skill` prints the same manual: install the `skills/herdr-huddle` skill where the agents read skills (`~/.agents/skills`, or through the skill manager the person uses).
   - In Claude Code: `claude plugin marketplace add .` (from the clone) and `claude plugin install herdr-huddle@herdr-huddle`.
   - Optional, MCP: register `herdr-huddle mcp` (stdio) with the agents the person wants.
   - Optional, sidebar: `layout.clone` the person's layout and add the `huddle` block to `panel-body`; `mod.clone` the `tabs` mod and add `panelButton("huddle", "Huddle", "mods/huddle/icons/_sparkles.svg")` next to Files and Changes.

## Watch Out

- **Retained state outside render.** `InputState.new`, `TextareaState.new`, `SliderState.new` and `CalendarState.new` fail inside `render`. A generic renderer hits this right away: create everything in a preparation step when the surface is read and after each data change.
- **Elements are single use** and every clickable element needs its own `.id()`. Ids come from a sanitized `surface|component|base`.
- **`<mod>.<command>` only reaches copies on screen.** That is why the exchange goes through files, not `nextCommand`.
- **The hook only acts with the agent's tab on screen.** Otherwise it exits with no answer and Claude Code uses its native prompt, which Herdr marks as waiting for you. After writing the question it gives the panel 6 s to show a sign of life (`panel.json` or `sidebar.json`); with none, it removes the card and exits the same way. With `open: "none"` it uses the panel only if one is already showing. Calls to `herdr-app` are cut off after 10 s.
- **A symlinked mod does not reload on its own.** Herdr reloads a mod when a file in `mods/<name>/` changes, but it does not see changes behind a symlink. After editing, run `touch -h ~/.config/herdr-app/mods/huddle`.
- **The mod's fs is small.** `fs/promises` has `readFile`, `writeFile`, `readdir`, `exists`, `unlink`, `rmdir` and `mkdir`; there is no `rename` or `stat`, and no `setTimeout` (use `cx.sleep` inside `cx.spawn`, or `cx.timer`).
- **An agent's pane only starts when it shows.** A mod copy in a tab or space off screen does not run; the CLI does not depend on it. To avoid opening two panes, the CLI keeps the pane id and only opens another if the agent's tab is on screen and the mod gives no sign of life within 2 s.
- **`herdr-app ls` does not list mod panes**, only terminals. The pane id comes from the `pane.split` reply.
- **`writeTextFile` and `fs` only write inside `~/.config/herdr-app`**, so everything lives in `data/huddle/`.
- **A stale `HC_TERMINAL_ID`.** An agent that runs commands through a daemon (Codex without `--no-daemon`) inherits the id of the terminal that started the daemon. If that terminal is gone, the mod hides the card as one from a closed terminal. So `ask`, `show` and `render` first run `hc get <terminal>` and answer `{status: "error"}` with exit 3 when hc says the terminal is missing or finished; when hc cannot answer, they go on. `doctor` reports `terminalState`.
- **Agent timeouts.** Claude Code's Bash cuts off at 120 s by default and Codex cuts off MCP tools at 60 s; hence `wait` returns `pending` at 100 s (CLI) and 50 s (MCP) so the agent calls again.
- **Hook in auto mode.** Claude Code only accepts `answers` with `permissionDecision: "allow"` together with `updatedInput`.
- **Programs that capture the mouse.** In Claude Code fullscreen (`tui: fullscreen`), vim and other mouse-aware TUIs, dragging selects inside the program, not in the terminal, and the comment button never shows. Hold Shift while dragging.
- **The clipboard only comes back if it held text.** Herdr only reads and writes text there; an image copied before clicking `Comment in Huddle` is lost.
- **`theme()` returns `Record<string, string>`**, but elements want `#${string}`. The mod reads the colors once with the `Theme` type from `types.d.ts`.
- **`ChoicePicker` options have no description.** The AskUserQuestion description goes on the label's second line, and the renderer shows it as a caption.
- **`ChoicePicker` options are static.** There is no `@path` for `options`; agents change them with `updateComponents`.

## Done When

- `herdr-app check mods/huddle` passes, `tsc -p mods/huddle/jsconfig.json` reports nothing, and `herdr-app status` shows no errors.
- `herdr-app do tab.new --mod huddle --props '{"example":"dashboard"}'` shows metrics, a table with badges, bar, line and donut charts, a flow and a sequence diagram.
- `herdr-huddle show` with a `Table` returns `{"status": "shown"}` at once and the card stays in the panel until the `x`.
- Selecting text in an agent's terminal shows `Comment in Huddle`; the click opens the card with the selection, and `Send to Agent` delivers the text to the agent. Two comments show the batch bar, and `Send All to Agent` delivers one numbered message.
- `herdr-app do tab.new --mod huddle --props '{"example":"showcase"}'` shows the `Configure Staging Deployment` card with environment chips, a branch field, notes, steps with checkboxes, replicas on a slider, a date and time with a calendar, `Summary` and `Files` tabs, and the `Cancel` and `Confirm Deployment` buttons; `Confirm Deployment` with an empty branch shows `Enter a branch name.`.
- In an agent inside Herdr, `herdr-huddle ask` opens the panel on the right, the click comes back as `{"status": "answered", ...}` and the panel closes.
- `herdr-huddle ask` with an unknown component returns `invalid` with the reason and the accepted component names.
- In Claude Code with the plugin, AskUserQuestion shows in the panel; a click on an option answers and Claude goes on with that answer; `Answer in Terminal` sends the question back to the terminal.
