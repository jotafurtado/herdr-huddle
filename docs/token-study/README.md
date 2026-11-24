# Token Study

Three independent Claude Code agents got the same three scenarios: a choice question, the status of 6 services, and an OAuth login flow. One answered in markdown, one built surfaces with the basic catalog, and one with the Herdr catalog. Tokens were counted with `@anthropic-ai/tokenizer` (an approximation of Claude's tokenizer) and cross-checked with `o200k_base`.

| Scenario | Markdown | Basic catalog | Herdr catalog | Herdr catalog, compact JSON |
|---|---|---|---|---|
| A. Question with 3 options | 205 | 623 | 841 | 483 |
| B. Status of 6 services | 210 | 576 | 576 | 334 |
| C. OAuth login flow | 414 | 455 | 440 | 270 |

It is a small sample: one run per scenario, with outputs that differ in content as well as format. Take it as an order of magnitude, not a benchmark. The Herdr catalog surfaces passed the CLI's validation with no fixes.
