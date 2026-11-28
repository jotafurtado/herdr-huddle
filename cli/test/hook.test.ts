// The Claude Code hook as Claude Code runs it: a process fed a payload on stdin, a fake herdr-app on
// PATH, and the panel played by the test (it reads the inbox and writes the outbox). The permission
// hook must say nothing, and exit 0, in every case that is not a click on one of its own buttons.
import { afterAll, describe, expect, test } from "bun:test";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";

const home = mkdtempSync(join(tmpdir(), "huddle-hook-"));
afterAll(() => rmSync(home, { recursive: true, force: true }));

const bin = join(home, "bin");
mkdirSync(bin, { recursive: true });
// status says which layout and tab the window shows (FAKE_LAYOUT, FAKE_TAB); ls puts the agent's terminal in tab1.
writeFileSync(join(bin, "herdr-app"), [
  "#!/bin/sh",
  "case \"$1\" in",
  "  status) echo \"{\\\"layout\\\":\\\"${FAKE_LAYOUT:-default}\\\",\\\"tab\\\":\\\"${FAKE_TAB:-tab1}\\\"}\" ;;",
  "  ls) if [ -n \"$FAKE_LS_EMPTY\" ]; then echo '{\"spaces\":[]}'; else echo \"{\\\"spaces\\\":[{\\\"id\\\":\\\"s1\\\",\\\"tabs\\\":[{\\\"id\\\":\\\"tab1\\\",\\\"terminals\\\":[{\\\"terminal\\\":\\\"$HC_TERMINAL_ID\\\",\\\"pane\\\":\\\"p1\\\"}]}]}]}\"; fi ;;",
  "  *) exit 1 ;;",
  "esac",
  "",
].join("\n"));
chmodSync(join(bin, "herdr-app"), 0o755);
const PATH = bin + ":/usr/bin:/bin";

const main = join(import.meta.dir, "..", "src", "main.ts");
const json = (text: string): Record<string, unknown> => JSON.parse(text) as Record<string, unknown>;

interface SetupOptions {
  config?: Record<string, unknown>;
  /** A live panel for the terminal (panel.json), as the mod writes it. */
  panel?: boolean;
  /** A live sidebar (sidebar.json). */
  sidebar?: boolean;
  /** A layout with the huddle block in panel-body, shown or not. */
  layout?: { name: string; showing: boolean };
}

/** An app home with a config and the signs of life a panel gives. */
function setup(name: string, options: SetupOptions = {}): { appHome: string; terminal: string } {
  const appHome = join(home, name);
  const terminal = "t-hook-" + name;
  mkdirSync(join(appHome, "data", "huddle", "terminals", terminal), { recursive: true });
  writeFileSync(join(appHome, "data", "huddle", "config.json"), JSON.stringify(options.config ?? { open: "pane" }));
  if (options.panel ?? true) writeFileSync(join(appHome, "data", "huddle", "terminals", terminal, "panel.json"), JSON.stringify({ terminal, at: Date.now() }));
  if (options.sidebar) writeFileSync(join(appHome, "data", "huddle", "sidebar.json"), JSON.stringify({ at: Date.now() }));
  if (options.layout) {
    mkdirSync(join(appHome, "layouts"), { recursive: true });
    writeFileSync(join(appHome, "layouts", options.layout.name + ".json"), JSON.stringify({
      id: "root", type: "row",
      children: [{ id: "panel-body", type: "stack", active: options.layout.showing ? "huddle" : "files", children: [
        { id: "files", type: "block", content: { mod: "files" } },
        { id: "huddle", type: "block", content: { mod: "huddle" } },
      ] }],
    }));
  }
  return { appHome, terminal };
}

interface Hook { appHome: string; terminal: string; proc: ReturnType<typeof Bun.spawn>; out: Promise<string>; err: Promise<string> }

function start(name: string, payload: unknown, options: SetupOptions & { env?: Record<string, string>; path?: string; terminal?: string | null } = {}): Hook {
  const { appHome, terminal } = setup(name, options);
  const env: Record<string, string> = { HERDR_APP_HOME: appHome, PATH: options.path ?? PATH, HOME: appHome, ...options.env };
  const id = options.terminal === undefined ? terminal : options.terminal;
  if (id) env.HC_TERMINAL_ID = id;
  const stdin = typeof payload === "string" ? payload : JSON.stringify(payload);
  const proc = Bun.spawn([process.execPath, main, "hook", "claude"], { env, stdin: new Blob([stdin]), stdout: "pipe", stderr: "pipe" });
  return { appHome, terminal, proc, out: new Response(proc.stdout as ReadableStream).text(), err: new Response(proc.stderr as ReadableStream).text() };
}

const inboxDir = (h: Hook) => join(h.appHome, "data", "huddle", "terminals", h.terminal, "inbox");
const outboxDir = (h: Hook) => join(h.appHome, "data", "huddle", "terminals", h.terminal, "outbox");
const inboxFiles = (h: Hook): string[] => (existsSync(inboxDir(h)) ? readdirSync(inboxDir(h)).filter((f) => f.endsWith(".json")) : []);

/** The envelope the hook wrote, once it is there. */
async function envelopeOf(h: Hook): Promise<Record<string, unknown>> {
  for (let i = 0; i < 160; i++) {
    const [file] = inboxFiles(h);
    if (file) { try { return json(readFileSync(join(inboxDir(h), file), "utf8")); } catch { /* Still being written */ } }
    await Bun.sleep(50);
  }
  throw new Error("The hook wrote no card");
}

/** Answer the card the way the panel does: an action in the outbox for this generation. */
function click(h: Hook, envelope: Record<string, unknown>, name: string, context: Record<string, unknown> = {}): void {
  const surfaceId = String(envelope.surfaceId);
  mkdirSync(outboxDir(h), { recursive: true });
  const message = { version: "1.0", action: { name, surfaceId, sourceComponentId: name, timestamp: "2026-11-28T00:00:00.000Z", context } };
  writeFileSync(join(outboxDir(h), surfaceId + "." + Date.now() + ".json"), JSON.stringify({ surfaceId, createdAt: envelope.createdAt, message }));
}

async function finish(h: Hook): Promise<{ code: number; out: string; err: string }> {
  return { code: await h.proc.exited, out: await h.out, err: await h.err };
}

/** The hook was run and said nothing, and Claude Code carries on with its own prompt. */
function expectSilent(result: { code: number; out: string }): void {
  expect(result.code).toBe(0);
  expect(result.out).toBe("");
}

const permission = (tool: string, toolInput: unknown, extra: Record<string, unknown> = {}) => ({ hook_event_name: "PermissionRequest", session_id: "s", cwd: "/p", permission_mode: "default", tool_name: tool, tool_input: toolInput, ...extra });
const bash = permission("Bash", { command: "npm test", description: "Run the tests" });
const rule = { type: "addRules", rules: [{ toolName: "Bash", ruleContent: "npm test:*" }], behavior: "allow", destination: "localSettings" };
const planInput = { plan: "# Plan\n\n1. Do the thing", planFilePath: "/home/me/.claude/plans/plan.md" };
const exitPlan = permission("ExitPlanMode", planInput);
const decision = (out: string): Record<string, unknown> => ((json(out).hookSpecificOutput as Record<string, unknown>).decision as Record<string, unknown>);

describe("a permission request", () => {
  test("Allow answers allow, from a card for the agent's terminal", async () => {
    const h = start("perm-allow", permission("Bash", { command: "npm test", description: "Run the tests" }, { permission_suggestions: [rule] }));
    const envelope = await envelopeOf(h);
    expect(envelope).toMatchObject({ source: "hook", kind: "ask", title: "Allow Bash?", agent: "Claude Code", terminal: h.terminal });
    expect(envelope.quick).toBeUndefined();
    expect(String(envelope.surfaceId).startsWith("perm-")).toBe(true);
    click(h, envelope, "allow", { reason: "" });
    const result = await finish(h);
    expect(result.code).toBe(0);
    expect(result.out).toBe("{\"hookSpecificOutput\":{\"hookEventName\":\"PermissionRequest\",\"decision\":{\"behavior\":\"allow\"}}}\n");
  }, 20000);

  test("the suggestion answers allow with the suggestion handed back unchanged", async () => {
    const h = start("perm-always", permission("Bash", { command: "npm test" }, { permission_suggestions: [{ type: "setMode", mode: "plan", destination: "session" }, rule] }));
    click(h, await envelopeOf(h), "suggestion", { reason: "" });
    const result = await finish(h);
    expect(result.code).toBe(0);
    expect(json(result.out)).toEqual({ hookSpecificOutput: { hookEventName: "PermissionRequest", decision: { behavior: "allow", updatedPermissions: [rule] } } });
  }, 20000);

  test("the acceptEdits suggestion answers allow with the mode handed back", async () => {
    const mode = { type: "setMode", mode: "acceptEdits", destination: "session" };
    const h = start("perm-mode", permission("Edit", { file_path: "/a.ts", old_string: "a", new_string: "b" }, { permission_suggestions: [mode] }));
    click(h, await envelopeOf(h), "suggestion");
    expect(decision((await finish(h)).out)).toEqual({ behavior: "allow", updatedPermissions: [mode] });
  }, 20000);

  test("a suggestion that is not an allow rule or acceptEdits never reaches the card", async () => {
    const risky = [{ type: "setMode", mode: "bypassPermissions", destination: "session" }, { type: "setMode", mode: "auto", destination: "session" }, { type: "setMode", mode: "dontAsk", destination: "session" }];
    const h = start("perm-risky", permission("Bash", { command: "ls" }, { permission_suggestions: risky }));
    const envelope = await envelopeOf(h);
    expect(JSON.stringify(envelope)).not.toMatch(/bypassPermissions|dontAsk|"auto"/);
    expect(JSON.stringify(envelope)).not.toContain("\"id\":\"suggestion\"");
    // Even a click on a button the card does not have decides nothing.
    click(h, envelope, "suggestion");
    expectSilent(await finish(h));
  }, 20000);

  test("Deny answers deny with the reason", async () => {
    const h = start("perm-deny", bash);
    click(h, await envelopeOf(h), "deny", { reason: "use --dry-run first" });
    const result = await finish(h);
    expect(result.code).toBe(0);
    expect(decision(result.out)).toEqual({ behavior: "deny", message: "The user denied this request in Huddle. Reason: use --dry-run first" });
  }, 20000);

  test("Deny without a reason still answers deny", async () => {
    const h = start("perm-deny-bare", bash);
    click(h, await envelopeOf(h), "deny", {});
    expect(decision((await finish(h)).out)).toEqual({ behavior: "deny", message: "The user denied this request in Huddle." });
  }, 20000);

  test("the card is removed from the panel once it is answered", async () => {
    const h = start("perm-clean", bash);
    click(h, await envelopeOf(h), "allow");
    await finish(h);
    expect(inboxFiles(h)).toEqual([]);
  }, 20000);
});

describe("a plan", () => {
  test("Approve Plan answers allow with the tool input as received", async () => {
    const h = start("plan-approve", exitPlan);
    const envelope = await envelopeOf(h);
    expect(envelope).toMatchObject({ source: "hook", kind: "ask", title: "Review Plan" });
    expect(String(envelope.surfaceId).startsWith("plan-")).toBe(true);
    click(h, envelope, "approve", { feedback: "" });
    const result = await finish(h);
    expect(result.code).toBe(0);
    expect(json(result.out)).toEqual({ hookSpecificOutput: { hookEventName: "PermissionRequest", decision: { behavior: "allow", updatedInput: planInput } } });
  }, 20000);

  test("Keep Planning answers deny with the fixed sentence and the feedback", async () => {
    const h = start("plan-keep", exitPlan);
    click(h, await envelopeOf(h), "keep", { feedback: "add a rollback step" });
    expect(decision((await finish(h)).out)).toEqual({ behavior: "deny", message: "The user wants to keep planning.\n\nFeedback: add a rollback step" });
  }, 20000);
});

describe("silence", () => {
  test("a dismissal, Answer in Terminal and a click on nothing the card has all print nothing", async () => {
    for (const [name, action] of [["dismiss", "herdr.dismiss"], ["terminal", "herdr.answerInTerminal"], ["stray", "submit"], ["stray-case", "Allow"], ["stray-plan", "approve"]] as const) {
      const h = start("quiet-" + name, bash);
      click(h, await envelopeOf(h), action, { reason: "ok" });
      expectSilent(await finish(h));
      expect(inboxFiles(h)).toEqual([]);
    }
    for (const [name, action] of [["dismiss", "herdr.dismiss"], ["terminal", "herdr.answerInTerminal"], ["stray", "allow"]] as const) {
      const h = start("quiet-plan-" + name, exitPlan);
      click(h, await envelopeOf(h), action);
      expectSilent(await finish(h));
    }
  }, 40000);

  test("a card taken off the panel by someone else prints nothing", async () => {
    const h = start("quiet-closed", bash);
    await envelopeOf(h);
    rmSync(join(inboxDir(h), inboxFiles(h)[0] as string));
    expectSilent(await finish(h));
  }, 20000);

  test("Huddle switched off while the card waits prints nothing and takes the card away", async () => {
    const h = start("quiet-disabled", bash);
    await envelopeOf(h);
    writeFileSync(join(h.appHome, "data", "huddle", "config.json"), JSON.stringify({ open: "pane", enabled: false }));
    expectSilent(await finish(h));
    expect(inboxFiles(h)).toEqual([]);
  }, 20000);

  test("a signal that ends the hook while the card waits prints nothing and takes the card away", async () => {
    for (const signal of ["SIGTERM", "SIGINT", "SIGHUP"] as const) {
      const h = start("quiet-" + signal.toLowerCase(), bash);
      await envelopeOf(h);
      h.proc.kill(signal);
      expectSilent(await finish(h));
      for (let i = 0; i < 40 && inboxFiles(h).length > 0; i++) await Bun.sleep(50);
      expect(inboxFiles(h)).toEqual([]);
    }
  }, 30000);

  test("a wait that runs out prints nothing and takes the card away", async () => {
    // HUDDLE_HOOK_WAIT_MS stands in for the 28 minutes the hook waits for the user.
    for (const [name, payload] of [["timeout-perm", bash], ["timeout-plan", exitPlan]] as const) {
      const h = start(name, payload, { env: { HUDDLE_HOOK_WAIT_MS: "1500" } });
      await envelopeOf(h);
      expectSilent(await finish(h));
      for (let i = 0; i < 40 && inboxFiles(h).length > 0; i++) await Bun.sleep(50);
      expect(inboxFiles(h)).toEqual([]);
    }
  }, 30000);

  test("a panel that gives no sign of life prints nothing and takes the card away", async () => {
    const h = start("quiet-nopanel", bash, { panel: false });
    expectSilent(await finish(h));
    expect(inboxFiles(h)).toEqual([]);
  }, 30000);

  test("an error inside the hook goes to stderr, prints nothing and exits 0", async () => {
    // A file where the terminal's folder should be: the bridge cannot take its lock.
    const { appHome, terminal } = setup("quiet-boom", { panel: false });
    rmSync(join(appHome, "data", "huddle", "terminals", terminal), { recursive: true });
    writeFileSync(join(appHome, "data", "huddle", "terminals", terminal), "not a folder");
    const proc = Bun.spawn([process.execPath, main, "hook", "claude"], { env: { HERDR_APP_HOME: appHome, PATH, HOME: appHome, HC_TERMINAL_ID: terminal }, stdin: new Blob([JSON.stringify(bash)]), stdout: "pipe", stderr: "pipe" });
    const [out, err] = await Promise.all([new Response(proc.stdout).text(), new Response(proc.stderr).text()]);
    expect(await proc.exited).toBe(0);
    expect(out).toBe("");
    expect(err.length).toBeGreaterThan(0);
  }, 20000);

  test("nothing is shown, and nothing printed, when Huddle or the card kind is off", async () => {
    const cases: [string, Record<string, unknown>, unknown][] = [
      ["off-enabled", { open: "pane", enabled: false }, bash],
      ["off-hook", { open: "pane", hook: false }, bash],
      ["off-permissions", { open: "pane", permissions: false }, bash],
      ["off-plans", { open: "pane", plans: false }, exitPlan],
    ];
    for (const [name, config, payload] of cases) {
      const h = start(name, payload, { config });
      expectSilent(await finish(h));
      expect(inboxFiles(h)).toEqual([]);
    }
  }, 30000);

  test("the other card kind is still shown when only one is off", async () => {
    const h = start("off-one", exitPlan, { config: { open: "pane", permissions: false } });
    const envelope = await envelopeOf(h);
    expect(envelope.title).toBe("Review Plan");
    click(h, envelope, "herdr.dismiss");
    expectSilent(await finish(h));
    const g = start("off-other", bash, { config: { open: "pane", plans: false } });
    expect((await envelopeOf(g)).title).toBe("Allow Bash?");
    click(g, await envelopeOf(g), "herdr.dismiss");
    expectSilent(await finish(g));
  }, 30000);

  test("a request with more to review than the card shows whole gets no card", async () => {
    for (const [name, payload] of [
      ["big-bash", permission("Bash", { command: "x".repeat(6001) })],
      ["big-write", permission("Write", { file_path: "/a", content: "y".repeat(6001) })],
      ["big-edit", permission("Edit", { file_path: "/a", old_string: "x".repeat(3000), new_string: "y".repeat(3000) })],
      ["big-json", permission("WebFetch", { prompt: "z".repeat(6000) })],
      ["big-plan", permission("ExitPlanMode", { plan: "p".repeat(12001) })],
    ] as const) {
      const h = start(name, payload);
      expectSilent(await finish(h));
      expect(inboxFiles(h)).toEqual([]);
    }
  }, 40000);

  test("content right at the limit still gets its card", async () => {
    const h = start("edge-bash", permission("Bash", { command: "x".repeat(6000) }));
    const envelope = await envelopeOf(h);
    expect(JSON.stringify(envelope)).toContain("x".repeat(6000));
    click(h, envelope, "herdr.dismiss");
    expectSilent(await finish(h));
    const p = start("edge-plan", permission("ExitPlanMode", { plan: "p".repeat(12000) }));
    expect(JSON.stringify(await envelopeOf(p))).toContain("p".repeat(12000));
    click(p, await envelopeOf(p), "herdr.dismiss");
    expectSilent(await finish(p));
  }, 30000);

  test("AskUserQuestion in a permission request is left to its own hook", async () => {
    const h = start("quiet-ask", permission("AskUserQuestion", { questions: [{ question: "Which?", options: [{ label: "A" }, { label: "B" }] }] }));
    expectSilent(await finish(h));
    expect(inboxFiles(h)).toEqual([]);
  }, 20000);

  test("a payload that is not a permission request or a question gets no card", async () => {
    const payloads: [string, unknown][] = [
      ["bad-json", "not json"],
      ["empty", ""],
      ["array", []],
      ["no-input", { hook_event_name: "PermissionRequest", tool_name: "Bash" }],
      ["string-input", permission("Bash", "ls")],
      ["no-tool", { hook_event_name: "PermissionRequest", tool_input: { command: "ls" } }],
      ["no-plan", permission("ExitPlanMode", { planFilePath: "/p.md" })],
      ["other-event", { hook_event_name: "Notification", tool_name: "Bash", tool_input: { command: "ls" } }],
      ["pre-tool-use", { hook_event_name: "PreToolUse", tool_name: "Bash", tool_input: { command: "ls" } }],
    ];
    for (const [name, payload] of payloads) {
      const h = start("quiet-" + name, payload);
      const result = await finish(h);
      expectSilent(result);
      expect(inboxFiles(h)).toEqual([]);
    }
  }, 40000);

  test("outside Herdr, or with Herdr not running, nothing is shown", async () => {
    const outside = start("quiet-outside", bash, { terminal: null });
    expectSilent(await finish(outside));
    expect(inboxFiles(outside)).toEqual([]);
    const stopped = start("quiet-stopped", bash, { path: "/usr/bin:/bin" });
    expectSilent(await finish(stopped));
    expect(inboxFiles(stopped)).toEqual([]);
  }, 20000);
});

describe("where the card may go", () => {
  const sidebarLayout = { name: "huddle-layout", showing: true };
  const away = { FAKE_TAB: "tab2", FAKE_LAYOUT: "huddle-layout" };

  test("with the agent's tab off screen and no sidebar, nothing is shown, for permissions, plans and questions", async () => {
    const question = { hook_event_name: "PreToolUse", tool_name: "AskUserQuestion", tool_input: { questions: [{ question: "Which?", options: [{ label: "A" }, { label: "B" }] }] } };
    for (const [name, payload] of [["away-perm", bash], ["away-plan", exitPlan], ["away-ask", question]] as const) {
      const h = start(name, payload, { env: { FAKE_TAB: "tab2" } });
      expectSilent(await finish(h));
      expect(inboxFiles(h)).toEqual([]);
    }
  }, 30000);

  test("with the sidebar alive and showing Huddle, a card is shown for an agent in another tab", async () => {
    const question = { hook_event_name: "PreToolUse", tool_name: "AskUserQuestion", tool_input: { questions: [{ question: "Which database?", options: [{ label: "MySQL" }, { label: "Postgres" }] }] } };
    for (const [name, payload, title] of [["side-perm", bash, "Allow Bash?"], ["side-plan", exitPlan, "Review Plan"], ["side-ask", question, "Question"]] as const) {
      const h = start(name, payload, { panel: false, sidebar: true, layout: sidebarLayout, env: away, config: { open: "auto" } });
      const envelope = await envelopeOf(h);
      expect(envelope.title).toBe(title);
      click(h, envelope, "herdr.dismiss");
      await finish(h);
    }
  }, 40000);

  test("a sidebar that is not showing Huddle does not count", async () => {
    const h = start("side-hidden", bash, { panel: false, sidebar: true, layout: { name: "huddle-layout", showing: false }, env: away, config: { open: "auto" } });
    expectSilent(await finish(h));
    expect(inboxFiles(h)).toEqual([]);
  }, 20000);

  test("a sidebar with no sign of life does not count", async () => {
    const h = start("side-dead", bash, { panel: false, layout: sidebarLayout, env: away, config: { open: "auto" } });
    expectSilent(await finish(h));
    expect(inboxFiles(h)).toEqual([]);
  }, 20000);

  test("a terminal Herdr does not list gets no card, even with the sidebar showing Huddle", async () => {
    const h = start("side-gone", bash, { panel: false, sidebar: true, layout: sidebarLayout, env: { ...away, FAKE_LS_EMPTY: "1" }, config: { open: "auto" } });
    expectSilent(await finish(h));
    expect(inboxFiles(h)).toEqual([]);
  }, 20000);

  test("open: none uses a panel only if one is already showing", async () => {
    const none = start("none-nopanel", bash, { panel: false, config: { open: "none" } });
    expectSilent(await finish(none));
    expect(inboxFiles(none)).toEqual([]);
    const showing = start("none-panel", bash, { config: { open: "none" } });
    const envelope = await envelopeOf(showing);
    click(showing, envelope, "allow");
    expect(decision((await finish(showing)).out)).toEqual({ behavior: "allow" });
  }, 20000);
});

describe("doctor", () => {
  const KEYS = ["open", "layout", "closePanel", "hook", "enabled", "commentChip", "history", "badge", "sound", "permissions", "plans"];

  async function doctorConfig(name: string, config: Record<string, unknown> | null): Promise<Record<string, unknown>> {
    const appHome = join(home, name);
    mkdirSync(join(appHome, "data", "huddle"), { recursive: true });
    if (config) writeFileSync(join(appHome, "data", "huddle", "config.json"), JSON.stringify(config));
    const proc = Bun.spawn([process.execPath, main, "doctor"], { env: { HERDR_APP_HOME: appHome, PATH: "/usr/bin:/bin", HOME: appHome }, stdout: "pipe", stderr: "pipe" });
    const out = await new Response(proc.stdout).text();
    await proc.exited;
    return json(out).config as Record<string, unknown>;
  }

  test("shows every key of config.json with its default when there is no file", async () => {
    const config = await doctorConfig("doctor-none", null);
    expect(Object.keys(config)).toEqual(KEYS);
    expect(config).toEqual({
      open: "auto", layout: { panel: "panel", stack: "panel-body", child: "huddle" }, closePanel: true, hook: true, enabled: true,
      commentChip: true, history: true, badge: true, sound: true, permissions: true, plans: true,
    });
  });

  test("an empty file or one with unrelated keys gives the same defaults", async () => {
    const defaults = await doctorConfig("doctor-defaults", null);
    expect(await doctorConfig("doctor-empty", {})).toEqual(defaults);
    expect(await doctorConfig("doctor-unrelated", { nothing: 1 })).toEqual(defaults);
  });

  test("shows what the file sets, and the default for the rest", async () => {
    const config = await doctorConfig("doctor-set", { open: "none", commentChip: false, history: false, badge: false, sound: false, permissions: false, plans: false, hook: false });
    expect(Object.keys(config)).toEqual(KEYS);
    expect(config).toMatchObject({ open: "none", closePanel: true, hook: false, enabled: true, commentChip: false, history: false, badge: false, sound: false, permissions: false, plans: false });
  });

  test("only false turns a key off", async () => {
    const config = await doctorConfig("doctor-truthy", { permissions: 0, plans: null, badge: "no", sound: true });
    expect(config).toMatchObject({ permissions: true, plans: true, badge: true, sound: true });
  });
});
