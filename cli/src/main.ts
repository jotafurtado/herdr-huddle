#!/usr/bin/env bun
// herdr-huddle lets agents ask questions in Huddle.
// Author: Jota Furtado. MIT license.
import { readFileSync } from "node:fs";
import { render, wait, detach, close, listSurfaces, newSurfaceId, isEnabled, askedResult, DISABLED_HINT } from "./bridge.ts";
import { currentTerminal, appRunning, dataDir, historyDir, readConfig, terminalState, staleTerminalHint } from "./herdr.ts";
import { gc } from "./gc.ts";
import { readHistory } from "./history.ts";
import { parseMessages, ValidationError, COMPONENT_NAMES, FUNCTION_NAMES, HERDR_COMPONENT_NAMES, BASIC_CATALOG_ID, HERDR_CATALOG_ID } from "./validate.ts";
import { parseAsk, quickAsk, type AskInput } from "./ask-user-question.ts";
import { runMcp } from "./mcp.ts";
import { runClaudeHook } from "./hook-claude.ts";
import { setup } from "./setup.ts";
import { VERSION } from "./version.ts";
import type { JsonObject, JsonValue } from "./types.ts";

const HELP = "herdr-huddle " + VERSION + ": questions, info cards and comments in Huddle, the Herdr panel.\n\n" +
"Usage:\n" +
"  herdr-huddle ask -q TEXT [-o LABEL]... [--multi] [--header H] [--title T] [--timeout S]\n" +
"                                                          Short form: one question with options, or free text without -o\n" +
"  herdr-huddle ask [file|-] [--title T] [--timeout S]      Short format JSON or a custom surface; wait for the answer (default: 100 s)\n" +
"  herdr-huddle ask ... --async                            Put the question in the panel and return at once; the answer reaches this terminal later\n" +
"  herdr-huddle render [file|-] [--title T]                Render or update a surface and return immediately\n" +
"  herdr-huddle show [file|-] [--title T]                  Show an info card without blocking (table, chart, diagram, steps, metrics, code)\n" +
"  herdr-huddle wait <surfaceId> [--timeout S] [--keep]     Wait for a surface response\n" +
"  herdr-huddle detach <surfaceId>                         Stop waiting for a question: the answer reaches this terminal as a [Huddle] message\n" +
"  herdr-huddle close <surfaceId>                          Remove a surface from the panel\n" +
"  herdr-huddle respond <surfaceId> <callId> [json|-] [--error MSG]  Reply to a function call from the panel\n" +
"  herdr-huddle list                                       List surfaces for this terminal\n" +
"  herdr-huddle history [--limit N] [--all]                Answers given in the panel, newest first (default: 20, this terminal)\n" +
"  herdr-huddle gc [--dry-run]                             Remove stale terminal folders, spent ledgers and old history\n" +
"  herdr-huddle catalog                                    List supported components and functions\n" +
"  herdr-huddle skill                                      Print the agent manual: surface format, components, examples\n" +
"  herdr-huddle doctor                                     Check the installation\n" +
"  herdr-huddle setup [--apply]                            Dock Huddle in the sidebar next to Files and Changes: print the plan, or do it\n" +
"  herdr-huddle mcp                                        Run the MCP server (stdio)\n" +
"  herdr-huddle hook claude                                Run the Claude Code hook (AskUserQuestion, permission requests, plans)\n\n" +
"Asynchronous answers: ask --async, or detach after a pending wait, ends your wait. Finish your turn: the user's answer arrives in this\n" +
"terminal as a message that starts with [Huddle]. Without a reply the surface stays in the panel until the user answers or dismisses it.\n\n" +
"Global: --pretty indents the JSON output, which is a single compact line by default.\n" +
"--timeout takes a positive number of seconds.\n\n" +
"Short format (ask only):\n" +
"  {\"title\"?, \"questions\": [{\"question\", \"header\"?, \"multiSelect\"?, \"options\"?: [string | {label, description?}]}]}\n" +
"  A single question may omit options and becomes a free-text question (Your Answer, Send).\n" +
"  Several questions need at least two options each. Question texts must be unique.\n" +
"  Flags: -q|--question TEXT (one per call), -o|--option LABEL (repeat), --multi, --header H.\n" +
"  -q reads neither a file nor stdin. Several questions go in the JSON form.\n\n" +
"Input otherwise: shorthand JSON {title?, components, dataModel?}, an A2UI v1.0 message,\n" +
"an array of messages, or JSONL. Omit the file to read from stdin.\n" +
"Response: short format {status: answered, surfaceId, answers: {\"<question>\": \"<answer>\"}}; custom surface\n" +
"{status: answered, action: {name, context, userMessage?}, dataModel?, comments?}. Other statuses: asked (ask --async) | detached |\n" +
"shown | rendered | pending | dismissed | closed | call | functionResult | disabled | invalid (exit 2) | error (exit 3: outside Herdr, or a stale terminal).\n" +
"A surface created with sendDataModel: false omits dataModel.\n";

function flag(args: string[], name: string): string | null {
  const i = args.indexOf(name);
  if (i < 0) return null;
  const value = args[i + 1] ?? null;
  args.splice(i, 2);
  return value;
}

function bool(args: string[], name: string): boolean {
  const i = args.indexOf(name);
  if (i < 0) return false;
  args.splice(i, 1);
  return true;
}

async function input(source: string | undefined): Promise<string> {
  if (source && source !== "-") return readFileSync(source, "utf8");
  return await new Response(Bun.stdin.stream()).text();
}

/** Set by the global --pretty flag. Agents read the compact one-line form. */
let pretty = false;

function print(value: unknown): void {
  process.stdout.write(JSON.stringify(value, null, pretty ? 2 : undefined) + "\n");
}

/** Remove every occurrence of a flag that takes a value, and return the values in order. */
function flagAll(args: string[], names: string[]): string[] {
  const values: string[] = [];
  for (let i = args.findIndex((a) => names.includes(a)); i >= 0; i = args.findIndex((a) => names.includes(a))) {
    const value = args[i + 1];
    if (value === undefined) throw new ValidationError([(args[i] ?? names[0]) + " needs a value"]);
    values.push(value);
    args.splice(i, 2);
  }
  return values;
}

/** --timeout in seconds. A missing, non-numeric, zero or negative value is invalid. */
function timeoutSeconds(args: string[], fallback: number): number {
  const i = args.indexOf("--timeout");
  if (i < 0) return fallback;
  const raw = args[i + 1];
  args.splice(i, 2);
  const seconds = raw === undefined ? Number.NaN : Number(raw);
  if (!Number.isFinite(seconds) || seconds <= 0) throw new ValidationError(["--timeout must be a positive number of seconds"]);
  return seconds;
}

/** The short format from -q, -o, --multi and --header, or null when -q is absent. */
function quickFromFlags(args: string[]): JsonObject | null {
  const questions = flagAll(args, ["-q", "--question"]);
  const options = flagAll(args, ["-o", "--option"]);
  const multi = bool(args, "--multi");
  const header = flag(args, "--header");
  const [question] = questions;
  if (question === undefined) {
    if (options.length || multi || header !== null) throw new ValidationError(["-o, --multi and --header go with -q. Example: herdr-huddle ask -q \"Which database?\" -o MySQL -o Postgres"]);
    return null;
  }
  if (questions.length > 1) throw new ValidationError(["Use one -q per call. For several questions, send {\"questions\": [...]} as JSON."]);
  if (args.length) throw new ValidationError(["-q cannot be combined with a file or stdin (" + args[0] + "). Use one or the other."]);
  return { questions: [{ question, ...(header !== null ? { header } : {}), ...(multi ? { multiSelect: true } : {}), ...(options.length ? { options } : {}) }] };
}

/** A hook must never break the agent's tool call: any failure goes to stderr and the exit code stays 0. */
async function runHook(args: string[]): Promise<void> {
  const quiet = (error: unknown): never => {
    process.stderr.write("herdr-huddle hook: " + (error instanceof Error ? error.message : String(error)) + "\n");
    process.exit(0);
  };
  process.on("uncaughtException", quiet);
  process.on("unhandledRejection", quiet);
  try {
    if (args[0] !== "claude") throw new Error("Supported hook: claude");
    await runClaudeHook(await new Response(Bun.stdin.stream()).text());
  } catch (error) {
    quiet(error);
  }
}

function needTerminal(): string {
  const terminal = currentTerminal();
  if (!terminal) {
    print({ status: "error", error: "This agent is outside Herdr (HC_TERMINAL_ID is unset). Ask in the terminal." });
    process.exit(3);
  }
  return terminal;
}

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  pretty = bool(args, "--pretty");
  const command = args.shift() ?? "help";
  switch (command) {
    case "ask":
    case "render":
    case "show": {
      const title = flag(args, "--title");
      const detached = bool(args, "--async");
      if (detached && command !== "ask") throw new ValidationError(["--async works only with ask."]);
      // Check the flags before anything is written or read.
      const timeout = command === "ask" ? timeoutSeconds(args, 100) : (flag(args, "--timeout"), 0);
      const quick = command === "ask" ? quickFromFlags(args) : null;
      const quickParsed = quick ? quickAsk(quick, "ask-" + newSurfaceId()) : null;
      const terminal = needTerminal();
      if (!isEnabled()) return print({ status: "disabled", surfaceId: null, hint: DISABLED_HINT });
      if ((await terminalState(terminal)) === "missing") {
        print({ status: "error", error: staleTerminalHint(terminal) });
        process.exit(3);
      }
      const text = quickParsed ? "" : await input(args[0]);
      const parsed: AskInput = quickParsed ?? (command === "ask" ? parseAsk(text, newSurfaceId) : parseMessages(text, newSurfaceId));
      const kind = command === "show" ? "info" : command === "ask" ? "ask" : undefined;
      const shown = await render(parsed.messages, { terminal, title: title ?? parsed.title, source: "cli", agent: process.env.CLAUDECODE ? "Claude Code" : null, kind, quick: parsed.quick, deliver: detached });
      if (command === "show") return print({ status: "shown", surfaceId: shown.surfaceId, updated: shown.updated, hint: "To update the card, use herdr-huddle render with the same surfaceId. To remove it, run herdr-huddle close " + shown.surfaceId });
      if (command === "render") return print({ status: "rendered", surfaceId: shown.surfaceId, updated: shown.updated });
      if (detached) return print(askedResult(shown.surfaceId));
      return print(await wait(terminal, shown.surfaceId, timeout * 1000, false));
    }
    case "wait": {
      const keep = bool(args, "--keep");
      const timeout = timeoutSeconds(args, 100);
      const terminal = needTerminal();
      const surfaceId = args[0];
      if (!surfaceId) throw new ValidationError(["Provide a surfaceId: herdr-huddle wait <surfaceId>"]);
      return print(await wait(terminal, surfaceId, timeout * 1000, keep));
    }
    case "detach": {
      const terminal = needTerminal();
      const surfaceId = args[0];
      if (!surfaceId) throw new ValidationError(["Provide a surfaceId: herdr-huddle detach <surfaceId>"]);
      return print(await detach(terminal, surfaceId));
    }
    case "history": {
      const all = bool(args, "--all");
      const hasLimit = args.includes("--limit");
      const raw = flag(args, "--limit");
      const limit = hasLimit ? Number(raw ?? Number.NaN) : 20;
      if (!Number.isInteger(limit) || limit <= 0) throw new ValidationError(["--limit must be a positive whole number"]);
      // Outside Herdr there is no terminal to narrow to, so every record shows.
      return print({ records: readHistory(historyDir(), { limit, terminal: all ? null : currentTerminal() }) });
    }
    case "gc": {
      const dryRun = bool(args, "--dry-run");
      return print({ status: "cleaned", dryRun, removed: gc({ dataDir: dataDir(), now: Date.now(), keepTerminal: currentTerminal(), dryRun }) });
    }
    case "close": {
      const terminal = needTerminal();
      const surfaceId = args[0];
      if (!surfaceId) throw new ValidationError(["Provide a surfaceId: herdr-huddle close <surfaceId>"]);
      await close(terminal, surfaceId);
      return print({ status: "closed", surfaceId });
    }
    case "respond": {
      const terminal = needTerminal();
      const errorMessage = flag(args, "--error");
      const [surfaceId, functionCallId, raw] = args;
      if (!surfaceId || !functionCallId) throw new ValidationError(["Usage: herdr-huddle respond <surfaceId> <functionCallId> [JSON value|-] [--error MSG]"]);
      let value: JsonValue = null;
      if (!errorMessage) {
        const text = raw === "-" ? await input("-") : (raw ?? "null");
        try { value = JSON.parse(text) as JsonValue; } catch { value = text; }
      }
      const response: JsonObject = errorMessage ? { functionCallId, error: { code: "agent_error", message: errorMessage } } : { functionCallId, value };
      await render([{ version: "1.0", agentFunctionResponse: response }], { terminal, title: null, source: "cli", agent: null, surfaceId });
      return print({ status: "responded", surfaceId, functionCallId });
    }
    case "list": return print(listSurfaces(needTerminal()));
    case "catalog": return print({ basic: { catalogId: BASIC_CATALOG_ID, components: COMPONENT_NAMES, functions: FUNCTION_NAMES }, herdr: { catalogId: HERDR_CATALOG_ID, extends: "basic", components: HERDR_COMPONENT_NAMES, schema: "docs/spec/herdr_catalog.json" } });
    case "doctor": {
      const terminal = currentTerminal();
      const running = await appRunning();
      const state = terminal ? await terminalState(terminal) : null;
      return print({ version: VERSION, terminal, terminalState: state, ...(state === "missing" && terminal ? { hint: staleTerminalHint(terminal) } : {}), herdrApp: running ? "running" : "not running or missing from PATH", dataDir: dataDir(), config: readConfig(), ok: Boolean(terminal) && running && state !== "missing" });
    }
    case "setup": return print(await setup(bool(args, "--apply")));
    case "skill": case "--skill": {
      // The manual ships with the CLI, so agents do not depend on an installed skill.
      const manual = readFileSync(new URL("../../skills/herdr-huddle/SKILL.md", import.meta.url), "utf8");
      return void process.stdout.write(manual.replace(/^---\n[\s\S]*?\n---\n+/, ""));
    }
    case "mcp": return runMcp();
    case "hook": return runHook(args);
    case "version": case "--version": case "-V": return void process.stdout.write(VERSION + "\n");
    default: return void process.stdout.write(HELP);
  }
}

main().catch((error: unknown) => {
  if (error instanceof ValidationError) {
    print({ status: "invalid", problems: error.problems });
    process.exit(2);
  }
  print({ status: "error", error: error instanceof Error ? error.message : String(error) });
  process.exit(1);
});
