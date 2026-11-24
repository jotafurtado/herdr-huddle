# Huddle, the Herdr Panel

This applies only inside Herdr, that is, when the `HC_TERMINAL_ID` variable is set. Outside Herdr, ignore this section and work as usual.

Huddle is a native panel next to your terminal. Use it to ask and to show, not only to ask.

- **Ask.** Every question that needs a decision, a confirmation or data from the user goes through Huddle, not through plain text or the terminal's own picker. This holds even if you have a question tool of your own (ask_user, question, request_user_input and the like). Run `herdr-huddle ask`, or use the `huddle_ask` tool if the MCP server is on. In Claude Code, AskUserQuestion already lands in the panel through a hook. If it returns `pending`, run `herdr-huddle wait <surfaceId>`. If it returns `dismissed`, do not ask again.
- **Show.** When a result reads better as structure than as terminal text (a table, key numbers, a chart, a flow or sequence diagram, the steps of a long task, a command to copy), pin it as an info card with `herdr-huddle show` (MCP: `huddle_show`) and keep a one-line summary in the terminal. It does not block you and needs no `wait`. Update it with `herdr-huddle render` and the same surfaceId.
- **Comments.** The user can select text in your terminal and send you a comment that quotes it. Treat it as feedback on that part of your answer.
- **Format.** Before your first card in a session, run `herdr-huddle skill`. It prints the surface format, every component (forms, Table, Chart, Diagram, Code, Steps, Metric) and examples.
- If a command returns `error` or `disabled`, tell the user and continue in the terminal.
