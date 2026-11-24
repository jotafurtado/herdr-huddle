# Huddle

**Huddle, A2UI for Herdr.** Your coding agents stop, ask, and get back to work. You answer with a click.

![Huddle in the Herdr sidebar: a Claude Code question with options, next to the agent's terminal](preview.png)

When an agent running in [Herdr](https://herdr.dev) needs a decision, the question no longer scrolls by as a paragraph you have to read and type an answer to. It shows up as a native card next to the agent's terminal, with buttons, choices, fields and dates. You click, the agent gets structured JSON, and the work goes on.

Huddle speaks the open [A2UI v1.0](https://a2ui.org) protocol (the basic catalog, plus a catalog of its own) and draws it with Herdr's native components (GPUI), in the colors of your theme. No web view, no browser, no server.

## Why Huddle

- **Questions become forms.** Single choice, multiple choice, free text, dates, sliders, checkboxes. One click instead of typing "option 2, but use Postgres".
- **Claude Code works with zero prompting.** A hook routes Claude Code's built-in AskUserQuestion to the panel. The agent does not need to know Huddle exists.
- **Any agent can use it.** A CLI (`herdr-huddle`) and an MCP server give Codex, Gemini, Antigravity, OpenCode and the rest the same panel.
- **Not just questions.** Agents can pin info cards with tables, charts, flow and sequence diagrams, code with a Copy button, step lists and metrics, and update them live without blocking.
- **Talk back while you read.** Select any text in an agent's terminal, click **Comment in Huddle** and write a comment. Collect several comments and send them all at once.
- **Follows your screen.** The sidebar shows only the questions from the tab you are looking at, one subtab per agent, and points you to questions waiting in other tabs.

## Screens

| Ask | Show | Comment |
|---|---|---|
| ![A question card with options and a free text answer](docs/media/ask.png) | ![An info card with metrics, a bar chart, a sequence diagram and a table](docs/media/show.png) | ![Two comments on selected text, ready to send together](docs/media/comment.png) |

## How It Works

1. The agent calls `herdr-huddle ask` with an A2UI surface, or the MCP tool `huddle_ask`, or Claude Code's AskUserQuestion, which the hook intercepts.
2. The CLI validates the messages against the catalog, writes the surface to `~/.config/herdr-app/data/huddle/terminals/<terminal>/inbox/` and opens the panel.
3. The `huddle` mod draws the surface. You click, choose, fill in.
4. The mod writes your action (an A2UI `action` message plus the data model) to `outbox/`. The CLI hands it back to the agent and closes the panel when no question is left.

## What's in the Box

| Piece | What it does | Needed? |
|---|---|---|
| `mods/huddle/` | The panel: an A2UI v1.0 renderer in GPUI | Yes |
| `cli/` (`herdr-huddle`) | The bridge between agents and the panel: `ask`, `show`, `render`, `wait`, `respond`, `close`, `skill`, `mcp`, `hook` | Yes |
| A few lines in your global `AGENTS.md` | Tells any agent to ask through the panel, to show tables, charts and progress there, and where to find the format | Recommended |
| `herdr-huddle` skill | Teaches agents the surface format, with examples. `herdr-huddle skill` prints the same manual, so installing it is optional | Optional |
| Claude Code plugin | The AskUserQuestion hook, plus the skill | Claude Code only |
| MCP server (`herdr-huddle mcp`) | The same operations as MCP tools | Optional |

## Install

Requires [Herdr](https://herdr.dev) and [Bun](https://bun.sh) on your PATH.

The easy way: ask your agent, inside Herdr:

```text
Read ~/.config/herdr-app/AGENTS.md, then RECIPE.md in <this repo>, and install the Huddle mod and its CLI.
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

## Usage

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

To try the panel without an agent, open one of the built-in examples: `showcase` (a full form), `quick` (a one-click question), `form` or `dashboard` (tables, charts and diagrams):

```sh
herdr-app do tab.new --mod huddle --props '{"example":"dashboard"}'
```

`herdr-huddle catalog` lists every component and function the panel accepts.

## In the Sidebar

Huddle feels best docked in the right sidebar, next to Files and Changes. There it follows the tab on screen and shows only the questions from that tab's agents. When two or more agents ask at once, each gets a subtab with a dot while it waits; once answered, the subtab goes away.

When a question arrives in the tab you are on, or you switch to a tab that has one, the sidebar opens on Huddle. After you answer and nothing is left in that tab, the sidebar goes back to how it was (closed, or on Files, for example). If you switched it to something else in the meantime, it stays as you left it. Questions from other tabs show in the header as `2 in Other Tabs`; one click takes you to the agent.

Herdr's shipped layout and tab bar are read-only, so docking takes a personal copy of each:

1. `herdr-app do layout.clone` the layout you use, and add this block to its `panel-body` stack:
   `{ "id": "huddle", "type": "block", "content": { "mod": "huddle" } }`
2. `herdr-app do mod.clone` the `tabs` mod, and add a button next to Files and Changes:
   `panelButton("huddle", "Huddle", "mods/huddle/icons/_sparkles.svg")`
3. In your cloned layout, point the tab bar block at the cloned tabs mod instead of `tabs`.

Run `herdr-app commands` for the exact arguments of both commands. Or ask your agent to do it.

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

A surface usually costs more tokens than Markdown, except for flows and diagrams, and compact JSON narrows the gap. What you get for it is a structured answer instead of free text to parse.

## Comment in Huddle

Select text in an agent's terminal and a **Comment in Huddle** button appears near the pointer. It leaves keyboard focus in the terminal, so Cmd+C still copies. A click opens the quoted selection with a comment box; **Send to Agent** delivers the quote and your comment to that agent's terminal.

Reading a long answer and reacting as you go? Keep selecting. With two or more comments for the same agent, a bar at the top offers **Send All to Agent**, which delivers them as one numbered message.

The button is watched by the sidebar copy of Huddle, so it works once Huddle is docked in the sidebar and has been shown at least once. It covers agents on this computer.

Programs that capture the mouse, such as Claude Code in fullscreen mode, keep the selection to themselves: hold Shift while you drag. `"commentChip": false` in `config.json` turns the button off.

## Functions Between Agent and Panel

Both directions of A2UI v1.0:

- A button with a `functionCall` to a function the panel does not have becomes `callAgentFunction`. `wait` returns `status: "call"` and the agent answers with `herdr-huddle respond` (MCP: `huddle_respond`).
- The agent sends `callRendererFunction` (for example, `formatDate`); the panel runs it and `wait` returns `status: "functionResult"`. `openUrl` is the exception: it opens only `http`, `https` and `mailto` links, and only from a button you click.

## Configuration

`~/.config/herdr-app/data/huddle/config.json` (optional):

```json
{ "open": "auto", "closePanel": true, "hook": true, "enabled": true, "commentChip": true }
```

- `open`: `auto` uses the huddle block in the layout if there is one, otherwise a pane to the right of the agent (default); `layout` only the block; `pane` only the pane; `none` opens nothing.
- `closePanel`: puts the sidebar back as it was (or closes the agent's pane) when no question is left in the tab.
- `enabled`: `false` turns everything off; the CLI and MCP return `disabled` and the hook lets Claude Code ask in the terminal.
- `hook`: turns off the AskUserQuestion hook without uninstalling the plugin.
- `commentChip`: shows the Comment in Huddle button when you select text in an agent's terminal.

## Limits

- Only the A2UI v1.0 basic catalog and the Herdr catalog; other catalogs are rejected. `Image` uses Herdr's image loader (paths relative to `~/.config/herdr-app`); a remote URL may not show. `Video` and `AudioPlayer` become a button that opens the system app. `Modal` opens inline in the card.
- A question from an agent whose tab is not on screen waits in the inbox until you visit that tab, and Herdr shows the agent as working, not waiting for you. That is why the Claude Code hook only uses the panel when the agent's tab is on screen; otherwise Claude Code asks in the terminal as usual, and Herdr lets you know.
- The sidebar copy of the mod starts the first time Huddle shows and keeps running with the sidebar closed; from then on it opens the sidebar when you enter a tab with a question. Before that, the agent's `wait` does it.
- The CLI waits 100 s by default and returns `pending`; the agent calls `wait` again. The Claude Code hook waits up to 28 min; if you do not answer, the question goes back to the terminal. If no panel shows a sign of life within 6 s of the question (the mod is not installed, the pane did not open), it goes back to the terminal right away.
- An agent that runs its commands through a daemon started in another terminal carries that terminal's `HC_TERMINAL_ID`. When that terminal is gone, the CLI answers `error` instead of writing a card nobody would see. Start Codex with `--no-daemon` inside Herdr.
- Built and tested on macOS.

## Credits

Huddle implements [A2UI](https://a2ui.org), the open protocol for agent-generated interfaces, published by the A2UI project under Apache 2.0. Huddle is an independent project, not affiliated with A2UI or Herdr.

## License

[MIT](LICENSE), by Jota Furtado. Lucide icons (ISC) and A2UI schemas (Apache 2.0): see [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).
