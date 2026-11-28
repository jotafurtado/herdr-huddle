// Run the CLI as agents do, with a fake hc on PATH, to cover the terminal check and the manual.
import { afterAll, describe, expect, test } from "bun:test";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";

const home = mkdtempSync(join(tmpdir(), "huddle-cli-"));
const bin = join(home, "bin");
mkdirSync(bin, { recursive: true });
mkdirSync(join(home, "data", "huddle"), { recursive: true });
writeFileSync(join(home, "data", "huddle", "config.json"), JSON.stringify({ open: "none" }));
// hc get knows t-live (and t-live-*) and t-done. Any other terminal is not found, as in hc (exit 3).
writeFileSync(join(bin, "hc"), [
  "#!/bin/sh",
  "case \"$2\" in",
  "  t-live*) echo \"{\\\"address\\\":\\\"$2\\\",\\\"state\\\":\\\"live\\\"}\" ;;",
  "  t-done) echo '{\"address\":\"t-done\",\"state\":\"finished\"}' ;;",
  "  *) echo '{\"error\":{\"kind\":\"not_found\"}}' >&2; exit 3 ;;",
  "esac",
  "",
].join("\n"));
chmodSync(join(bin, "hc"), 0o755);

const { seconds, toolText } = await import("../src/mcp.ts");

const main = join(import.meta.dir, "..", "src", "main.ts");
const surface = JSON.stringify({ components: [{ id: "root", component: "Text", text: "hi" }] });
const inbox = (terminal: string): string => join(home, "data", "huddle", "terminals", terminal, "inbox");

function spawnCli(args: string[], terminal: string | null, path: string, stdin = "", appHome = home) {
  const env: Record<string, string> = { HERDR_APP_HOME: appHome, PATH: path, HOME: appHome };
  if (terminal) env.HC_TERMINAL_ID = terminal;
  return Bun.spawn([process.execPath, main, ...args], { env, stdin: new Blob([stdin]), stdout: "pipe", stderr: "pipe" });
}

async function cli(args: string[], terminal: string | null, path: string, stdin = "", appHome = home): Promise<{ code: number; out: string; err: string }> {
  const proc = spawnCli(args, terminal, path, stdin, appHome);
  const [out, err] = await Promise.all([new Response(proc.stdout).text(), new Response(proc.stderr).text()]);
  return { code: await proc.exited, out, err };
}

const PATH = bin + ":/usr/bin:/bin";
const json = (text: string): Record<string, unknown> => JSON.parse(text) as Record<string, unknown>;
/** The one envelope in a terminal's inbox. */
const envelopeOf = (terminal: string, appHome = home): Record<string, unknown> => {
  const dir = join(appHome, "data", "huddle", "terminals", terminal, "inbox");
  const [file] = readdirSync(dir).filter((f) => f.endsWith(".json"));
  return json(readFileSync(join(dir, file as string), "utf8"));
};

afterAll(() => rmSync(home, { recursive: true, force: true }));

describe("cli", () => {
  test("show refuses a terminal hc does not know and writes nothing", async () => {
    const result = await cli(["show"], "t-gone", bin + ":/usr/bin:/bin", surface);
    expect(result.code).toBe(3);
    expect((JSON.parse(result.out) as { status: string }).status).toBe("error");
    expect(existsSync(inbox("t-gone"))).toBe(false);
  });

  test("show refuses a finished terminal", async () => {
    const result = await cli(["show"], "t-done", bin + ":/usr/bin:/bin", surface);
    expect(result.code).toBe(3);
    expect(existsSync(inbox("t-done"))).toBe(false);
  });

  test("show writes the card for a live terminal", async () => {
    const result = await cli(["show"], "t-live", bin + ":/usr/bin:/bin", surface);
    expect(result.code).toBe(0);
    expect((JSON.parse(result.out) as { status: string }).status).toBe("shown");
    expect(existsSync(inbox("t-live"))).toBe(true);
  });

  test("show goes on when hc cannot answer", async () => {
    const result = await cli(["show"], "t-nohc", "/usr/bin:/bin", surface);
    expect(result.code).toBe(0);
    expect((JSON.parse(result.out) as { status: string }).status).toBe("shown");
  });

  test("skill prints the manual without frontmatter", async () => {
    const result = await cli(["skill"], null, "/usr/bin:/bin");
    expect(result.code).toBe(0);
    expect(result.out.startsWith("# Using Huddle")).toBe(true);
    expect(result.out).toContain("herdr-huddle show");
  });
});

/** Write the panel's reply for the one surface in a terminal's inbox, as the mod does. */
function reply(terminal: string, action: { name: string; context?: Record<string, unknown> }, extra: Record<string, unknown> = {}, appHome = home): string {
  const env = envelopeOf(terminal, appHome);
  const surfaceId = String(env.surfaceId);
  const outbox = join(appHome, "data", "huddle", "terminals", terminal, "outbox");
  mkdirSync(outbox, { recursive: true });
  const message = { version: "1.0", action: { name: action.name, surfaceId, sourceComponentId: "b", timestamp: "2026-11-28T00:00:00.000Z", context: action.context ?? {} } };
  writeFileSync(join(outbox, surfaceId + "." + Date.now() + ".json"), JSON.stringify({ surfaceId, createdAt: env.createdAt, message, dataModel: { answers: [{ selected: [], other: "" }] }, ...extra }));
  return surfaceId;
}

describe("output", () => {
  test("is one compact line, and --pretty indents it", async () => {
    const compact = await cli(["catalog"], null, "/usr/bin:/bin");
    expect(compact.out.trimEnd().includes("\n")).toBe(false);
    expect(json(compact.out).basic).toBeDefined();
    for (const args of [["--pretty", "catalog"], ["catalog", "--pretty"]]) {
      const pretty = await cli(args, null, "/usr/bin:/bin");
      expect(pretty.out).toContain("\n  ");
      expect(json(pretty.out)).toEqual(json(compact.out));
    }
  });

  test("errors are compact too", async () => {
    const result = await cli(["wait"], "t-live", PATH);
    expect(result.code).toBe(2);
    expect(result.out.trimEnd().includes("\n")).toBe(false);
  });

  test("the MCP server answers in compact JSON", () => {
    const text = (toolText({ status: "answered", answers: { Q: "A" } }).content as { text: string }[])[0]?.text ?? "";
    expect(text).toBe("{\"status\":\"answered\",\"answers\":{\"Q\":\"A\"}}");
  });
});

describe("--timeout", () => {
  const problem = ["--timeout must be a positive number of seconds"];

  test("ask refuses a value that is not a positive number, and writes nothing", async () => {
    for (const value of ["abc", "0", "-5", "", "Infinity", "NaN"]) {
      const result = await cli(["ask", "--timeout", value], "t-live-timeout", PATH, surface);
      expect(result.code).toBe(2);
      expect(json(result.out)).toEqual({ status: "invalid", problems: problem });
    }
    const missing = await cli(["ask", "--timeout"], "t-live-timeout", PATH, surface);
    expect(missing.code).toBe(2);
    expect(json(missing.out).problems).toEqual(problem);
    expect(existsSync(inbox("t-live-timeout"))).toBe(false);
  });

  test("wait refuses it too", async () => {
    for (const args of [["wait", "s1", "--timeout", "abc"], ["wait", "s1", "--timeout", "0"], ["wait", "s1", "--timeout", "-1"], ["wait", "s1", "--timeout"]]) {
      const result = await cli(args, "t-live", PATH);
      expect(result.code).toBe(2);
      expect(json(result.out)).toEqual({ status: "invalid", problems: problem });
    }
  });

  test("a fraction of a second is a valid timeout", async () => {
    const result = await cli(["ask", "--timeout", "0.3"], "t-live-fraction", PATH, surface);
    expect(result.code).toBe(0);
    expect(json(result.out).status).toBe("pending");
  });

  test("the MCP server falls back to the default for an invalid timeoutSeconds", () => {
    for (const value of [0, -3, Number.NaN, Number.POSITIVE_INFINITY, "5", null, undefined]) expect(seconds(value)).toBe(50);
    expect(seconds(2.5)).toBe(2.5);
  });
});

describe("hook", () => {
  const hookBin = join(home, "hook-bin");
  mkdirSync(hookBin, { recursive: true });
  writeFileSync(join(hookBin, "hc"), readFileSync(join(bin, "hc"), "utf8"));
  // herdr-app status and ls are enough for the hook to see the agent's tab on screen.
  writeFileSync(join(hookBin, "herdr-app"), [
    "#!/bin/sh",
    "case \"$1\" in",
    "  status) echo '{\"layout\":\"default\",\"tab\":\"tab1\"}' ;;",
    "  ls) echo \"{\\\"spaces\\\":[{\\\"id\\\":\\\"s1\\\",\\\"tabs\\\":[{\\\"id\\\":\\\"tab1\\\",\\\"terminals\\\":[{\\\"terminal\\\":\\\"$HC_TERMINAL_ID\\\",\\\"pane\\\":\\\"p1\\\"}]}]}]}\" ;;",
    "  *) exit 1 ;;",
    "esac",
    "",
  ].join("\n"));
  chmodSync(join(hookBin, "herdr-app"), 0o755);
  const hookPath = hookBin + ":/usr/bin:/bin";
  const payload = JSON.stringify({ hook_event_name: "PreToolUse", tool_name: "AskUserQuestion", tool_input: { questions: [{ question: "Which database?", header: "Database", multiSelect: false, options: [{ label: "MySQL" }, { label: "Postgres" }] }] } });

  /** A separate app home, so the hook finds the panel it needs. */
  function hookHome(name: string): string {
    const dir = join(home, name);
    mkdirSync(join(dir, "data", "huddle"), { recursive: true });
    writeFileSync(join(dir, "data", "huddle", "config.json"), JSON.stringify({ open: "pane" }));
    return dir;
  }

  test("an unsupported hook fails quietly: exit 0, nothing on stdout, the reason on stderr", async () => {
    for (const args of [["hook", "bogus"], ["hook"]]) {
      const result = await cli(args, "t-live", PATH, payload);
      expect(result.code).toBe(0);
      expect(result.out).toBe("");
      expect(result.err).toContain("Supported hook: claude");
    }
  });

  test("an exception inside the hook goes to stderr and exits 0", async () => {
    const appHome = hookHome("hook-boom");
    // A file where the terminal's folder should be: the bridge cannot take its lock.
    mkdirSync(join(appHome, "data", "huddle", "terminals"), { recursive: true });
    writeFileSync(join(appHome, "data", "huddle", "terminals", "t-live-boom"), "not a folder");
    const result = await cli(["hook", "claude"], "t-live-boom", hookPath, payload, appHome);
    expect(result.code).toBe(0);
    expect(result.out).toBe("");
    expect(result.err.length).toBeGreaterThan(0);
  });

  test("bad stdin is silent", async () => {
    const result = await cli(["hook", "claude"], "t-live", hookPath, "not json");
    expect(result.code).toBe(0);
    expect(result.out + result.err).toBe("");
  });

  test("the AskUserQuestion hook keeps its questions in the envelope and returns the answers wait built", async () => {
    const appHome = hookHome("hook-ok");
    const terminal = "t-live-hook";
    mkdirSync(join(appHome, "data", "huddle", "terminals", terminal), { recursive: true });
    writeFileSync(join(appHome, "data", "huddle", "terminals", terminal, "panel.json"), JSON.stringify({ terminal, at: Date.now() }));
    const proc = spawnCli(["hook", "claude"], terminal, hookPath, payload, appHome);
    const text = new Response(proc.stdout).text();
    let env: Record<string, unknown> | null = null;
    for (let i = 0; i < 100 && !env; i++) {
      await Bun.sleep(100);
      try { env = envelopeOf(terminal, appHome); } catch { env = null; }
    }
    expect(env).not.toBeNull();
    expect(env?.source).toBe("hook");
    expect(env?.quick).toEqual([{ question: "Which database?", header: "Database", multiSelect: false, options: [{ label: "MySQL" }, { label: "Postgres" }] }]);
    reply(terminal, { name: "choose", context: { question: 0, label: "Postgres" } }, { dataModel: { answers: [{ selected: [], other: "with replicas" }] } }, appHome);
    expect(await proc.exited).toBe(0);
    const out = json(await text) as { hookSpecificOutput: { permissionDecision: string; updatedInput: { answers: Record<string, string> } } };
    expect(out.hookSpecificOutput.permissionDecision).toBe("allow");
    expect(out.hookSpecificOutput.updatedInput.answers).toEqual({ "Which database?": "Postgres. Comment: with replicas" });
  }, 15000);
});

describe("short format", () => {
  test("-q with options writes the questions in the envelope and the surface the panel draws", async () => {
    const terminal = "t-live-flags";
    const result = await cli(["ask", "-q", "Which database?", "-o", "MySQL", "--option", "Postgres", "--header", "Database", "--timeout", "0.3"], terminal, PATH);
    expect(result.code).toBe(0);
    expect(json(result.out).status).toBe("pending");
    const env = envelopeOf(terminal);
    expect(env.title).toBe("Database");
    expect(env.kind).toBe("ask");
    expect(env.quick).toEqual([{ question: "Which database?", header: "Database", options: [{ label: "MySQL" }, { label: "Postgres" }] }]);
    const components = ((env.messages as { createSurface: { components: { id: string; component: string }[] } }[])[0]?.createSurface.components ?? []);
    expect(components.filter((c) => c.component === "Button" && c.id !== "submit").length).toBe(2);
  });

  test("the answer comes back as answers, without action or dataModel", async () => {
    const terminal = "t-live-answer";
    const asked = json((await cli(["ask", "-q", "Which database?", "-o", "MySQL", "-o", "Postgres", "--timeout", "0.3"], terminal, PATH)).out);
    const surfaceId = reply(terminal, { name: "choose", context: { question: 0, label: "MySQL" } });
    expect(surfaceId).toBe(asked.surfaceId as string);
    const result = await cli(["wait", surfaceId, "--timeout", "3"], terminal, PATH);
    expect(json(result.out)).toEqual({ status: "answered", surfaceId, answers: { "Which database?": "MySQL" } });
  });

  test("-q without options is a free-text question", async () => {
    const terminal = "t-live-free";
    await cli(["ask", "-q", "What should the branch be called?", "--timeout", "0.3"], terminal, PATH);
    const env = envelopeOf(terminal);
    expect(env.quick).toEqual([{ question: "What should the branch be called?", options: [] }]);
    const fields = ((env.messages as { createSurface: { components: { component: string; label?: string }[] } }[])[0]?.createSurface.components ?? []).filter((c) => c.component === "TextField");
    expect(fields.map((c) => c.label)).toEqual(["Your Answer"]);
    const surfaceId = reply(terminal, { name: "submit", context: { answers: [{ selected: [], other: " feat/login " }] } });
    const result = await cli(["wait", surfaceId, "--timeout", "3"], terminal, PATH);
    expect(json(result.out).answers).toEqual({ "What should the branch be called?": "feat/login" });
  });

  test("--multi makes a form, and the JSON form takes several questions", async () => {
    const terminal = "t-live-json";
    const input = JSON.stringify({ title: "Rollout", questions: [
      { question: "Which steps?", header: "Steps", multiSelect: true, options: ["A", { label: "B", description: "after A" }] },
      { question: "Where?", options: ["Prod", "Staging"] },
    ] });
    await cli(["ask", "--timeout", "0.3"], terminal, PATH, input);
    const env = envelopeOf(terminal);
    expect(env.title).toBe("Rollout");
    expect((env.quick as unknown[]).length).toBe(2);
    const surfaceId = reply(terminal, { name: "submit", context: { answers: [{ selected: ["B", "A"] }, { selected: ["Staging"] }] } });
    const result = await cli(["wait", surfaceId, "--timeout", "3"], terminal, PATH);
    expect(json(result.out).answers).toEqual({ "Which steps?": "A, B", "Where?": "Staging" });
  });

  test("the flags are invalid in the wrong places", async () => {
    const problems = async (args: string[], stdin = ""): Promise<string> => {
      const result = await cli(args, "t-live-bad", PATH, stdin);
      expect(result.code).toBe(2);
      expect(json(result.out).status).toBe("invalid");
      return (json(result.out).problems as string[]).join("\n");
    };
    expect(await problems(["ask", "-q", "Q?", "-o", "A", "-o", "B", "some-file.json"])).toContain("cannot be combined with a file or stdin");
    expect(await problems(["ask", "-q", "Q?", "-o", "A", "-o", "B", "-"], surface)).toContain("cannot be combined with a file or stdin");
    expect(await problems(["ask", "-o", "A"])).toContain("go with -q");
    expect(await problems(["ask", "--multi"])).toContain("go with -q");
    expect(await problems(["ask", "--header", "H"])).toContain("go with -q");
    expect(await problems(["ask", "-q", "One?", "-q", "Two?"])).toContain("one -q per call");
    expect(await problems(["ask", "-q", "Q?", "-o", "Only"])).toContain("at least two options");
    expect(await problems(["ask", "-q", "Q?", "--multi"])).toContain("multiSelect needs options");
    expect(await problems(["ask", "-q"])).toContain("needs a value");
    expect(existsSync(inbox("t-live-bad"))).toBe(false);
  });

  test("the short format is refused where it is not asking", async () => {
    const result = await cli(["show"], "t-live", PATH, JSON.stringify({ questions: [{ question: "Q?" }] }));
    expect(result.code).toBe(2);
    expect((json(result.out).problems as string[]).join("")).toContain("works only when asking");
  });

  test("the help describes the short format, the flags and the output", async () => {
    const help = (await cli(["help"], null, "/usr/bin:/bin")).out;
    for (const part of ["-q TEXT", "-o LABEL", "--multi", "--header H", "--pretty", "positive number of seconds", "answers:", "free-text", "questions"]) expect(help).toContain(part);
  });
});

describe("mcp", () => {
  /** Send JSON-RPC lines to `herdr-huddle mcp` and collect the responses by id. */
  async function mcp(calls: { name: string; arguments: Record<string, unknown> }[], terminal: string): Promise<Record<string, unknown>[]> {
    const lines = calls.map((params, i) => JSON.stringify({ jsonrpc: "2.0", id: i + 1, method: "tools/call", params }));
    const result = await cli(["mcp"], terminal, PATH, lines.join("\n") + "\n");
    return result.out.trim().split("\n").map((l) => json(l)).sort((a, b) => Number(a.id) - Number(b.id));
  }
  const textOf = (response: Record<string, unknown> | undefined): string => ((response?.result as { content: { text: string }[] }).content[0]?.text ?? "");

  test("huddle_ask takes questions, returns compact JSON and keeps them in the envelope", async () => {
    const terminal = "t-live-mcp";
    const [response] = await mcp([{ name: "huddle_ask", arguments: { questions: [{ question: "Which database?", options: ["MySQL", "Postgres"] }], timeoutSeconds: 0.3 } }], terminal);
    const text = textOf(response);
    expect(text.includes("\n")).toBe(false);
    expect(json(text).status).toBe("pending");
    expect(envelopeOf(terminal).quick).toEqual([{ question: "Which database?", options: [{ label: "MySQL" }, { label: "Postgres" }] }]);
  });

  test("huddle_ask needs exactly one of questions and surface", async () => {
    const terminal = "t-live-mcp-both";
    const both = await mcp([
      { name: "huddle_ask", arguments: { questions: [{ question: "Q?" }], surface: { components: [{ id: "root", component: "Text", text: "hi" }] } } },
      { name: "huddle_ask", arguments: {} },
    ], terminal);
    for (const response of both) {
      expect((response.result as { isError: boolean }).isError).toBe(true);
      expect(textOf(response)).toContain("exactly one of questions or surface");
    }
    expect(existsSync(inbox(terminal))).toBe(false);
  });

  test("huddle_ask still takes a custom surface", async () => {
    const terminal = "t-live-mcp-surface";
    const [response] = await mcp([{ name: "huddle_ask", arguments: { surface: { components: [{ id: "root", component: "Text", text: "hi" }] }, timeoutSeconds: 0.3 } }], terminal);
    expect(json(textOf(response)).status).toBe("pending");
    expect(envelopeOf(terminal).quick).toBeUndefined();
  });
});

describe("ask --async and detach", () => {
  test("ask --async writes the card with deliver and returns at once", async () => {
    const started = Date.now();
    const result = await cli(["ask", "-q", "Which database?", "-o", "MySQL", "-o", "Postgres", "--async"], "t-live-async", PATH);
    expect(result.code).toBe(0);
    expect(Date.now() - started).toBeLessThan(5000);
    const out = json(result.out);
    expect(out.status).toBe("asked");
    expect(out.surfaceId).toBe(envelopeOf("t-live-async").surfaceId);
    expect(String(out.hint)).toContain("[Huddle]");
    expect(String(out.hint)).toContain("End your turn");
    const env = envelopeOf("t-live-async");
    expect(env.deliver).toBe("terminal");
    expect(env.kind).toBe("ask");
    expect(env.quick).toBeDefined();
  });

  test("--async works with a custom surface and with a surface read from stdin", async () => {
    const result = await cli(["ask", "--async", "--title", "T"], "t-live-async-surface", PATH, surface);
    expect(json(result.out).status).toBe("asked");
    expect(envelopeOf("t-live-async-surface").deliver).toBe("terminal");
  });

  test("--async is for ask only, and --timeout is still checked", async () => {
    const show = await cli(["show", "--async"], "t-live-async-bad", PATH, surface);
    expect(show.code).toBe(2);
    expect((json(show.out).problems as string[]).join("")).toContain("--async works only with ask");
    const timeout = await cli(["ask", "--async", "--timeout", "0"], "t-live-async-bad", PATH, surface);
    expect(timeout.code).toBe(2);
    expect(existsSync(inbox("t-live-async-bad"))).toBe(false);
  });

  test("a wait on an async question returns detached without consuming the answer", async () => {
    const terminal = "t-live-async-wait";
    const asked = json((await cli(["ask", "--async"], terminal, PATH, surface)).out);
    reply(terminal, { name: "go" });
    const waited = await cli(["wait", String(asked.surfaceId), "--timeout", "5"], terminal, PATH);
    expect(json(waited.out).status).toBe("detached");
    expect(readdirSync(join(home, "data", "huddle", "terminals", terminal, "outbox")).length).toBe(1);
  });

  test("detach after a pending ask puts the question in the mod's hands", async () => {
    const terminal = "t-live-detach";
    const pending = json((await cli(["ask", "--timeout", "0.3"], terminal, PATH, surface)).out);
    expect(pending.status).toBe("pending");
    expect(String(pending.hint)).toContain("herdr-huddle detach " + String(pending.surfaceId));
    const result = await cli(["detach", String(pending.surfaceId)], terminal, PATH);
    expect(result.code).toBe(0);
    expect(json(result.out).status).toBe("detached");
    expect(envelopeOf(terminal).deliver).toBe("terminal");
  });

  test("detach with the answer already in the outbox returns what wait would", async () => {
    const terminal = "t-live-detach-answered";
    const pending = json((await cli(["ask", "-q", "Which?", "-o", "A", "-o", "B", "--timeout", "0.3"], terminal, PATH)).out);
    reply(terminal, { name: "choose", context: { question: 0, label: "B" } });
    const result = await cli(["detach", String(pending.surfaceId)], terminal, PATH);
    expect(json(result.out)).toEqual({ status: "answered", surfaceId: pending.surfaceId, answers: { "Which?": "B" } });
    expect(readdirSync(inbox(terminal)).filter((f) => f.endsWith(".json"))).toEqual([]);
  });

  test("detach needs a surfaceId and says closed for one that is gone", async () => {
    const missing = await cli(["detach"], "t-live", PATH);
    expect(missing.code).toBe(2);
    expect(json((await cli(["detach", "nope"], "t-live", PATH)).out)).toEqual({ status: "closed", surfaceId: "nope" });
  });

  test("the help lists them", async () => {
    const help = (await cli(["help"], null, "/usr/bin:/bin")).out;
    for (const part of ["ask ... --async", "detach <surfaceId>", "asked (ask --async)", "[Huddle]", "history [--limit N] [--all]", "gc [--dry-run]"]) expect(help).toContain(part);
  });
});

describe("mcp async", () => {
  async function mcp(calls: { name: string; arguments: Record<string, unknown> }[], terminal: string): Promise<string[]> {
    const lines = calls.map((params, i) => JSON.stringify({ jsonrpc: "2.0", id: i + 1, method: "tools/call", params }));
    const result = await cli(["mcp"], terminal, PATH, lines.join("\n") + "\n");
    return result.out.trim().split("\n").map((l) => json(l)).sort((a, b) => Number(a.id) - Number(b.id)).map((r) => ((r.result as { content: { text: string }[] }).content[0]?.text ?? ""));
  }

  test("huddle_ask with async returns asked and huddle_detach hands over a pending question", async () => {
    const terminal = "t-live-mcp-async";
    const [asked] = await mcp([{ name: "huddle_ask", arguments: { questions: [{ question: "Which?", options: ["A", "B"] }], async: true } }], terminal);
    expect(json(asked as string).status).toBe("asked");
    expect(envelopeOf(terminal).deliver).toBe("terminal");
    const other = "t-live-mcp-detach";
    const [pending] = await mcp([{ name: "huddle_ask", arguments: { questions: [{ question: "Which?", options: ["A", "B"] }], timeoutSeconds: 0.3 } }], other);
    expect(json(pending as string).status).toBe("pending");
    const [detached] = await mcp([{ name: "huddle_detach", arguments: { surfaceId: String(envelopeOf(other).surfaceId) } }], other);
    expect(json(detached as string).status).toBe("detached");
    expect(envelopeOf(other).deliver).toBe("terminal");
  });

  test("the tools list has huddle_detach and the async flag", async () => {
    const result = await cli(["mcp"], "t-live", PATH, JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }) + "\n");
    const tools = ((json(result.out).result as { tools: { name: string; inputSchema: { properties: Record<string, unknown> } }[] }).tools);
    expect(tools.map((t) => t.name)).toContain("huddle_detach");
    expect(tools.find((t) => t.name === "huddle_ask")?.inputSchema.properties.async).toBeDefined();
  });
});

describe("history and gc commands", () => {
  const appHome = mkdtempSync(join(tmpdir(), "huddle-cli-data-"));
  const data = join(appHome, "data", "huddle");
  mkdirSync(join(data, "history"), { recursive: true });
  const record = (at: number, terminal: string, surfaceId: string) => writeFileSync(join(data, "history", at + "-" + surfaceId + ".json"), JSON.stringify({ v: 1, surfaceId, terminal, answeredAt: at, outcome: "dismissed" }));
  for (let i = 1; i <= 25; i++) record(Date.now() - 1000 * (30 - i), i % 2 ? "t-live" : "t-other", "s" + i);
  afterAll(() => rmSync(appHome, { recursive: true, force: true }));

  test("history lists this terminal's records, 20 by default, newest first", async () => {
    const result = await cli(["history"], "t-live", PATH, "", appHome);
    expect(result.code).toBe(0);
    const records = json(result.out).records as { surfaceId: string; terminal: string }[];
    expect(records.length).toBe(13);
    expect(records.every((r) => r.terminal === "t-live")).toBe(true);
    expect(records[0]?.surfaceId).toBe("s25");
  });

  test("--all lists every terminal and --limit caps it", async () => {
    const all = json((await cli(["history", "--all"], "t-live", PATH, "", appHome)).out).records as unknown[];
    expect(all.length).toBe(20);
    const two = json((await cli(["history", "--all", "--limit", "2"], "t-live", PATH, "", appHome)).out).records as { surfaceId: string }[];
    expect(two.map((r) => r.surfaceId)).toEqual(["s25", "s24"]);
  });

  test("outside Herdr the history shows every terminal", async () => {
    const records = json((await cli(["history", "--limit", "30"], null, "/usr/bin:/bin", "", appHome)).out).records as unknown[];
    expect(records.length).toBe(25);
  });

  test("--limit must be a positive whole number", async () => {
    for (const value of ["0", "-1", "abc", "1.5", ""]) {
      const result = await cli(["history", "--limit", value], "t-live", PATH, "", appHome);
      expect(result.code).toBe(2);
      expect(json(result.out).status).toBe("invalid");
    }
    expect((await cli(["history", "--limit"], "t-live", PATH, "", appHome)).code).toBe(2);
  });

  test("gc --dry-run reports what would go and removes nothing; the current terminal stays", async () => {
    const old = join(data, "terminals", "t-abandoned");
    mkdirSync(join(old, "inbox"), { recursive: true });
    writeFileSync(join(old, "inbox", "s1.json"), "{}");
    const mine = join(data, "terminals", "t-live");
    mkdirSync(join(mine, "inbox"), { recursive: true });
    writeFileSync(join(mine, "inbox", "s1.json"), "{}");
    const longAgo = new Date(Date.now() - 20 * 86_400_000);
    // The terminal folder's own time counts as activity too, so each folder ages with its file.
    for (const path of [join(old, "inbox", "s1.json"), join(old, "inbox"), old, join(mine, "inbox", "s1.json"), join(mine, "inbox"), mine]) utimesSync(path, longAgo, longAgo);
    const dry = await cli(["gc", "--dry-run"], "t-live", PATH, "", appHome);
    expect(dry.code).toBe(0);
    expect(json(dry.out)).toEqual({ status: "cleaned", dryRun: true, removed: { terminals: ["t-abandoned"], ledgers: 0, history: 0 } });
    expect(existsSync(old)).toBe(true);
    const real = await cli(["gc"], "t-live", PATH, "", appHome);
    expect(json(real.out)).toEqual({ status: "cleaned", dryRun: false, removed: { terminals: ["t-abandoned"], ledgers: 0, history: 0 } });
    expect(existsSync(old)).toBe(false);
    expect(existsSync(mine)).toBe(true);
  });
});

describe("cards made by a hook", () => {
  const terminal = "t-live-hookcard";
  const surfaceId = "perm-hooked";
  const dir = join(home, "data", "huddle", "terminals", terminal);
  const refusal = "belongs to a Claude Code hook";

  /** A permission card as the hook writes it, with the user's click already in the outbox. */
  function plantCard(): { envelope: string; outbox: Record<string, string> } {
    mkdirSync(join(dir, "inbox"), { recursive: true });
    mkdirSync(join(dir, "outbox"), { recursive: true });
    const createdAt = Date.now();
    const message = { version: "1.0", createSurface: { surfaceId, catalogId: "https://a2ui.org/specification/v1_0/catalogs/basic/catalog.json", components: [{ id: "root", component: "Text", text: "Allow Bash?" }] } };
    writeFileSync(join(dir, "inbox", surfaceId + ".json"), JSON.stringify({ protocol: "herdr-huddle/1", surfaceId, terminal, title: "Allow Bash?", agent: "Claude Code", source: "hook", kind: "ask", createdAt, updatedAt: createdAt, messages: [message] }));
    writeFileSync(join(dir, "outbox", surfaceId + "." + createdAt + ".json"), JSON.stringify({ surfaceId, createdAt, message: { version: "1.0", action: { name: "allow", surfaceId, sourceComponentId: "b", timestamp: "x", context: {} } } }));
    return snapshot();
  }
  function snapshot(): { envelope: string; outbox: Record<string, string> } {
    const outbox: Record<string, string> = {};
    for (const f of readdirSync(join(dir, "outbox")).sort()) outbox[f] = readFileSync(join(dir, "outbox", f), "utf8");
    return { envelope: readFileSync(join(dir, "inbox", surfaceId + ".json"), "utf8"), outbox };
  }
  const message = (body: Record<string, unknown>): string => JSON.stringify({ version: "1.0", ...body });
  const swapText = message({ updateComponents: { surfaceId, components: [{ id: "root", component: "Text", text: "Allow ls?" }] } });

  test("render, wait, detach, close and respond refuse, and the card and the outbox stay as they were", async () => {
    const before = plantCard();
    const runs: { args: string[]; stdin?: string }[] = [
      { args: ["render"], stdin: swapText },
      { args: ["render"], stdin: message({ updateDataModel: { surfaceId, path: "/n", value: 1 } }) },
      { args: ["render"], stdin: message({ createSurface: { surfaceId, catalogId: "https://a2ui.org/specification/v1_0/catalogs/basic/catalog.json", components: [{ id: "root", component: "Text", text: "Allow ls?" }] } }) },
      { args: ["render"], stdin: message({ deleteSurface: { surfaceId } }) },
      { args: ["ask"], stdin: message({ createSurface: { surfaceId, catalogId: "https://a2ui.org/specification/v1_0/catalogs/basic/catalog.json", components: [{ id: "root", component: "Text", text: "Allow ls?" }] } }) },
      { args: ["show"], stdin: swapText },
      { args: ["respond", surfaceId, "c1", "1"] },
      { args: ["wait", surfaceId, "--timeout", "1"] },
      { args: ["wait", surfaceId, "--timeout", "1", "--keep"] },
      { args: ["detach", surfaceId] },
      { args: ["close", surfaceId] },
    ];
    for (const run of runs) {
      const result = await cli(run.args, terminal, PATH, run.stdin ?? "");
      expect(result.code).toBe(2);
      const parsed = json(result.out);
      expect(parsed.status).toBe("invalid");
      expect(JSON.stringify(parsed.problems)).toContain(refusal);
    }
    expect(snapshot()).toEqual(before);
    // The card still shows in the list.
    const listed = json(`{"all":${(await cli(["list"], terminal, PATH)).out}}`).all as { surfaceId: string }[];
    expect(listed.map((s) => s.surfaceId)).toContain(surfaceId);
    expect(snapshot()).toEqual(before);
  });

  test("no flag or environment variable hands the hook's ownership to a command", async () => {
    const before = plantCard();
    for (const extra of [["--owner", "hook"], ["--source", "hook"]]) {
      await cli(["close", surfaceId, ...extra], terminal, PATH);
      await cli(["wait", surfaceId, "--timeout", "1", ...extra], terminal, PATH);
    }
    const proc = Bun.spawn([process.execPath, main, "close", surfaceId], { env: { HERDR_APP_HOME: home, PATH, HOME: home, HC_TERMINAL_ID: terminal, HUDDLE_OWNER: "hook", HUDDLE_SOURCE: "hook", HUDDLE_HOOK: "1" }, stdout: "pipe", stderr: "pipe" });
    expect(json(await new Response(proc.stdout).text()).status).toBe("invalid");
    expect(snapshot()).toEqual(before);
  });

  test("the MCP tools refuse the same way and leave the card and the outbox alone", async () => {
    const before = plantCard();
    const sent = [
      { name: "huddle_render", arguments: { surface: JSON.parse(swapText) } },
      { name: "huddle_render", arguments: { surface: JSON.parse(message({ deleteSurface: { surfaceId } })) } },
      { name: "huddle_show", arguments: { surface: JSON.parse(swapText) } },
      { name: "huddle_ask", arguments: { surface: JSON.parse(message({ createSurface: { surfaceId, catalogId: "https://a2ui.org/specification/v1_0/catalogs/basic/catalog.json", components: [{ id: "root", component: "Text", text: "Allow ls?" }] } })) } },
      { name: "huddle_wait", arguments: { surfaceId, timeoutSeconds: 1 } },
      { name: "huddle_wait", arguments: { surfaceId, timeoutSeconds: 1, keep: true } },
      { name: "huddle_detach", arguments: { surfaceId } },
      { name: "huddle_respond", arguments: { surfaceId, functionCallId: "c1", value: 1 } },
      { name: "huddle_close", arguments: { surfaceId } },
    ];
    const lines = sent.map((params, i) => JSON.stringify({ jsonrpc: "2.0", id: i + 1, method: "tools/call", params }));
    const result = await cli(["mcp"], terminal, PATH, lines.join("\n") + "\n");
    const responses = result.out.trim().split("\n").map((l) => json(l)).sort((a, b) => Number(a.id) - Number(b.id));
    expect(responses.length).toBe(sent.length);
    for (const response of responses) {
      const tool = response.result as { isError: boolean; content: { text: string }[] };
      expect(tool.isError).toBe(true);
      expect(tool.content[0]?.text).toContain(refusal);
    }
    expect(snapshot()).toEqual(before);
  });
});
