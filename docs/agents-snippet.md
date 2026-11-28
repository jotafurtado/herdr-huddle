# Huddle, the Herdr Panel

This applies only inside Herdr, that is, when the `HC_TERMINAL_ID` variable is set. Outside Herdr, ignore this section and work as usual.

Huddle is a native panel next to your terminal. Use it to ask and to show, not only to ask.

- **Ask.** Every question that needs a decision, a confirmation or data from the user goes through Huddle, not through plain text or the terminal's own picker. This holds even if you have a question tool of your own (ask_user, question, request_user_input and the like). Run `herdr-huddle ask -q "Which database?" -o MySQL -o Postgres` (leave out `-o` for a free-text answer), or use the `huddle_ask` tool with `questions` if the MCP server is on. In Claude Code, AskUserQuestion already lands in the panel through a hook.
- **Pending.** If a question returns `pending`, run `herdr-huddle detach <surfaceId>` and end your turn: the answer arrives later as a message starting with `[Huddle]`. Use `ask --async` when you can do nothing until the answer. If it returns `dismissed`, do not ask again.
- **Show.** When a result reads better as structure than as terminal text (a table, key numbers, a chart, a flow or sequence diagram, the steps of a long task, a command to copy), pin it as an info card with `herdr-huddle show` (MCP: `huddle_show`) and keep a one-line summary in the terminal. It does not block you and needs no `wait`. Update it with `herdr-huddle render` and the same surfaceId.
- **Comments.** The user can select text in your terminal and send you a comment that quotes it. Treat it as feedback on that part of your answer.
- **Format.** Before a card with fields, dates, a table or a chart, run `herdr-huddle skill`. It prints the short format, the full surface format, every component and examples.
- If a command returns `error` or `disabled`, tell the user and continue in the terminal.
