#!/usr/bin/env bun
// herdr-huddle lets agents ask questions in Huddle.
// Author: Jota Furtado. MIT license.
import { readFileSync } from "node:fs";
import { render, wait, close, listSurfaces, newSurfaceId, isEnabled, DISABLED_HINT } from "./bridge.ts";
import { currentTerminal, appRunning, dataDir, readConfig, terminalState, staleTerminalHint } from "./herdr.ts";
import { parseMessages, ValidationError, COMPONENT_NAMES, FUNCTION_NAMES, HERDR_COMPONENT_NAMES, BASIC_CATALOG_ID, HERDR_CATALOG_ID } from "./validate.ts";
import { runMcp } from "./mcp.ts";
import { runClaudeHook } from "./hook-claude.ts";
import { VERSION } from "./version.ts";
import type { JsonObject, JsonValue } from "./types.ts";

const HELP = "herdr-huddle " + VERSION + ": questions, info cards and comments in Huddle, the Herdr panel.\n\n" +
"Usage:\n" +
"  herdr-huddle ask [file|-] [--title T] [--timeout S]      Render and wait for an answer (default: 100 s)\n" +
"  herdr-huddle render [file|-] [--title T]                Render or update a surface and return immediately\n" +
"  herdr-huddle show [file|-] [--title T]                  Show an info card without blocking (table, chart, diagram, steps, metrics, code)\n" +
"  herdr-huddle wait <surfaceId> [--timeout S] [--keep]     Wait for a surface response\n" +
"  herdr-huddle close <surfaceId>                          Remove a surface from the panel\n" +
"  herdr-huddle respond <surfaceId> <callId> [json|-] [--error MSG]  Reply to a function call from the panel\n" +
"  herdr-huddle list                                       List surfaces for this terminal\n" +
"  herdr-huddle catalog                                    List supported components and functions\n" +
"  herdr-huddle skill                                      Print the agent manual: surface format, components, examples\n" +
"  herdr-huddle doctor                                     Check the installation\n" +
"  herdr-huddle mcp                                        Run the MCP server (stdio)\n" +
"  herdr-huddle hook claude                                Run the AskUserQuestion PreToolUse hook\n\n" +
"Input: shorthand JSON {title?, components, dataModel?}, an A2UI v1.0 message,\n" +
"an array of messages, or JSONL. Omit the file to read from stdin. Output is JSON.\n" +
"Response: {status: answered, action: {name, context}, dataModel, comments?} | shown | rendered | pending | dismissed | closed |\n" +
"call | functionResult | disabled | invalid (exit 2) | error (exit 3: outside Herdr, or a stale terminal).\n";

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

function print(value: unknown): void {
  process.stdout.write(JSON.stringify(value, null, 2) + "\n");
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
  const command = args.shift() ?? "help";
  switch (command) {
    case "ask":
    case "render":
    case "show": {
      const terminal = needTerminal();
      if (!isEnabled()) return print({ status: "disabled", surfaceId: null, hint: DISABLED_HINT });
      if ((await terminalState(terminal)) === "missing") {
        print({ status: "error", error: staleTerminalHint(terminal) });
        process.exit(3);
      }
      const title = flag(args, "--title");
      const timeout = Number(flag(args, "--timeout") ?? "100");
      const parsed = parseMessages(await input(args[0]), newSurfaceId);
      const kind = command === "show" ? "info" : command === "ask" ? "ask" : undefined;
      const shown = await render(parsed.messages, { terminal, title: title ?? parsed.title, source: "cli", agent: process.env.CLAUDECODE ? "Claude Code" : null, kind });
      if (command === "show") return print({ status: "shown", surfaceId: shown.surfaceId, updated: shown.updated, hint: "To update the card, use herdr-huddle render with the same surfaceId. To remove it, run herdr-huddle close " + shown.surfaceId });
      if (command === "render") return print({ status: "rendered", surfaceId: shown.surfaceId, updated: shown.updated });
      return print(await wait(terminal, shown.surfaceId, timeout * 1000, false));
    }
    case "wait": {
      const terminal = needTerminal();
      const timeout = Number(flag(args, "--timeout") ?? "100");
      const keep = bool(args, "--keep");
      const surfaceId = args[0];
      if (!surfaceId) throw new ValidationError(["Provide a surfaceId: herdr-huddle wait <surfaceId>"]);
      return print(await wait(terminal, surfaceId, timeout * 1000, keep));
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
    case "skill": case "--skill": {
      // The manual ships with the CLI, so agents do not depend on an installed skill.
      const manual = readFileSync(new URL("../../skills/herdr-huddle/SKILL.md", import.meta.url), "utf8");
      return void process.stdout.write(manual.replace(/^---\n[\s\S]*?\n---\n+/, ""));
    }
    case "mcp": return runMcp();
    case "hook": {
      if (args[0] !== "claude") throw new ValidationError(["Supported hook: claude"]);
      return runClaudeHook(await new Response(Bun.stdin.stream()).text());
    }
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
