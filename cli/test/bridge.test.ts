import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, utimesSync, writeFileSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";

const home = mkdtempSync(join(tmpdir(), "huddle-test-"));
process.env.HERDR_APP_HOME = home;
mkdirSync(join(home, "data", "huddle"), { recursive: true });
writeFileSync(join(home, "data", "huddle", "config.json"), JSON.stringify({ open: "none" }));
const { render, wait, detach, close, pendingCount, commentsFrom, listSurfaces } = await import("../src/bridge.ts");
const { normalize, validateSurface, HERDR_CATALOG_ID } = await import("../src/validate.ts");
const { panelReady } = await import("../src/herdr.ts");

const T = "t-test";
const inbox = join(home, "data", "huddle", "terminals", T, "inbox");
const outbox = join(home, "data", "huddle", "terminals", T, "outbox");
const surface = (id: string) => normalize({ surfaceId: id, components: [{ id: "root", component: "Text", text: "hi" }] }, () => id).messages;
const opts = { terminal: T, title: null, source: "cli" as const, agent: null };
const reply = (id: string, createdAt: number, name: string) => {
  mkdirSync(outbox, { recursive: true });
  writeFileSync(join(outbox, id + "." + Date.now() + Math.floor(Math.random() * 1000) + ".json"), JSON.stringify({ surfaceId: id, createdAt, message: { version: "1.0", action: { name, surfaceId: id, sourceComponentId: "b", timestamp: "x", context: {} } }, dataModel: {} }));
};
const createdAt = (id: string): number => (JSON.parse(readFileSync(join(inbox, id + ".json"), "utf8")) as { createdAt: number }).createdAt;

beforeAll(() => {});
afterAll(() => rmSync(home, { recursive: true, force: true }));

describe("bridge", () => {
  test("delivers the current generation's answer and removes the surface from the inbox", async () => {
    await render(surface("a"), opts);
    reply("a", createdAt("a"), "ok");
    const r = await wait(T, "a", 2000, false);
    expect(r.status).toBe("answered");
    expect(readdirSync(inbox)).not.toContain("a.json");
  });

  test("discards an answer from a previous generation", async () => {
    await render(surface("b"), opts);
    reply("b", 1, "velha");
    const r = await wait(T, "b", 600, false);
    expect(r.status).toBe("pending");
    await close(T, "b");
  });

  test("rejects a surfaceId with unsupported characters", async () => {
    await expect(render(surface("a:b"), opts)).rejects.toThrow();
  });

  test("dismissing returns dismissed", async () => {
    await render(surface("c"), opts);
    reply("c", createdAt("c"), "herdr.dismiss");
    expect((await wait(T, "c", 2000, false)).status).toBe("dismissed");
  });

  test("preserves concurrent updates", async () => {
    await render(surface("d"), opts);
    const update = (n: number) => [{ version: "1.0" as const, updateDataModel: { surfaceId: "d", path: "/n" + n, value: n } }];
    await Promise.all([1, 2, 3, 4, 5].map((n) => render(update(n), opts)));
    const env = JSON.parse(readFileSync(join(inbox, "d.json"), "utf8")) as { messages: unknown[] };
    expect(env.messages.length).toBe(6);
    await close(T, "d");
  });

  test("info surfaces do not count as pending and are removed on dismissal", async () => {
    await render(surface("i"), { ...opts, kind: "info" as const });
    expect(pendingCount(T)).toBe(0);
    mkdirSync(outbox, { recursive: true });
    writeFileSync(join(outbox, "i." + (Date.now() - 60_000) + ".json"), JSON.stringify({ surfaceId: "i", createdAt: createdAt("i"), message: { version: "1.0", action: { name: "herdr.dismiss", surfaceId: "i", sourceComponentId: "x", timestamp: "x", context: {} } }, dataModel: {} }));
    await render(surface("j"), opts);
    expect(readdirSync(inbox)).not.toContain("i.json");
    await close(T, "j");
  });

  test("callAgentFunction returns call and leaves the surface open", async () => {
    await render(surface("f"), opts);
    mkdirSync(outbox, { recursive: true });
    writeFileSync(join(outbox, "f." + Date.now() + ".json"), JSON.stringify({ surfaceId: "f", createdAt: createdAt("f"), message: { version: "1.0", callAgentFunction: { surfaceId: "f", functionCallId: "c1", callFunction: { "@call": "listarBranches", args: { repo: "x" } } } }, dataModel: {} }));
    const r = await wait(T, "f", 2000, false);
    expect(r.status).toBe("call");
    if (r.status === "call") expect(r.call).toEqual({ name: "listarBranches", args: { repo: "x" } });
    expect(readdirSync(inbox)).toContain("f.json");
    await render([{ version: "1.0", agentFunctionResponse: { functionCallId: "c1", value: ["main"] } }], { ...opts, surfaceId: "f" });
    await expect(render([{ version: "1.0", agentFunctionResponse: { functionCallId: "c1", value: 1 } }], { ...opts, surfaceId: "f" })).rejects.toThrow();
    const env = JSON.parse(readFileSync(join(inbox, "f.json"), "utf8")) as { messages: Record<string, unknown>[] };
    expect(env.messages.some((m) => "agentFunctionResponse" in m)).toBe(true);
    await close(T, "f");
  });
});

/** Write the panel's reply with the given action fields, and a data model unless it is left out. */
const replyWith = (id: string, action: Record<string, unknown>, dataModel?: unknown) => {
  mkdirSync(outbox, { recursive: true });
  const body: Record<string, unknown> = { surfaceId: id, createdAt: createdAt(id), message: { version: "1.0", action: { surfaceId: id, sourceComponentId: "b", timestamp: "x", context: {}, ...action } } };
  if (dataModel !== undefined) body.dataModel = dataModel;
  writeFileSync(join(outbox, id + "." + Date.now() + Math.floor(Math.random() * 1000) + ".json"), JSON.stringify(body));
};

describe("answered result", () => {
  test("carries only name, context and userMessage when there is one", async () => {
    await render(surface("l1"), opts);
    replyWith("l1", { name: "go", context: { x: 1 }, userMessage: "ok", metadata: { extensions: { herdr_comments: { q: " note " } } } }, { a: 1 });
    expect(await wait(T, "l1", 2000, false)).toEqual({ status: "answered", surfaceId: "l1", action: { name: "go", context: { x: 1 }, userMessage: "ok" }, dataModel: { a: 1 }, comments: { q: "note" } });
    await render(surface("l2"), opts);
    replyWith("l2", { name: "go", context: {} }, {});
    const r = await wait(T, "l2", 2000, false);
    expect(r).toEqual({ status: "answered", surfaceId: "l2", action: { name: "go", context: {} }, dataModel: {} });
    if (r.status === "answered" && "action" in r) expect(Object.keys(r.action)).toEqual(["name", "context"]);
  });

  test("leaves dataModel out when the panel did not send it", async () => {
    await render(surface("l3"), opts);
    replyWith("l3", { name: "go", context: {} });
    const r = await wait(T, "l3", 2000, false);
    expect(r).toEqual({ status: "answered", surfaceId: "l3", action: { name: "go", context: {} } });
    expect("dataModel" in r).toBe(false);
    await render(surface("l4"), opts);
    mkdirSync(outbox, { recursive: true });
    writeFileSync(join(outbox, "l4." + Date.now() + ".json"), JSON.stringify({ surfaceId: "l4", createdAt: createdAt("l4"), message: { version: "1.0", callAgentFunction: { surfaceId: "l4", functionCallId: "c9", callFunction: { "@call": "x" } } } }));
    const call = await wait(T, "l4", 2000, false);
    expect(call.status).toBe("call");
    expect("dataModel" in call).toBe(false);
    await close(T, "l4");
  });
});

describe("quick cards", () => {
  const questions = [{ question: "Which database?", options: [{ label: "MySQL" }, { label: "Postgres" }] }];

  test("answer with answers keyed by question, not with the action", async () => {
    await render(surface("k1"), { ...opts, quick: questions });
    expect((JSON.parse(readFileSync(join(inbox, "k1.json"), "utf8")) as { quick: unknown }).quick).toEqual(questions);
    replyWith("k1", { name: "choose", context: { question: 0, label: "Postgres" } }, { answers: [{ selected: [], other: "with replicas" }] });
    const r = await wait(T, "k1", 2000, false);
    expect(r).toEqual({ status: "answered", surfaceId: "k1", answers: { "Which database?": "Postgres. Comment: with replicas" } });
    expect(readdirSync(inbox)).not.toContain("k1.json");
  });

  test("keep their questions through an update, and a dismissal is not an answer", async () => {
    await render(surface("k2"), { ...opts, quick: questions });
    await render([{ version: "1.0", updateDataModel: { surfaceId: "k2", path: "/n", value: 1 } }], opts);
    expect((JSON.parse(readFileSync(join(inbox, "k2.json"), "utf8")) as { quick: unknown }).quick).toEqual(questions);
    replyWith("k2", { name: "herdr.dismiss" });
    expect((await wait(T, "k2", 2000, false)).status).toBe("dismissed");
    await render(surface("k3"), opts);
    expect("quick" in (JSON.parse(readFileSync(join(inbox, "k3.json"), "utf8")) as object)).toBe(false);
    await close(T, "k3");
  });

  test("a restarted surface drops the old questions", async () => {
    await render(surface("k4"), { ...opts, quick: questions });
    await render(surface("k4"), opts);
    expect("quick" in (JSON.parse(readFileSync(join(inbox, "k4.json"), "utf8")) as object)).toBe(false);
    await close(T, "k4");
  });
});

describe("picker comments", () => {
  test("come from the action metadata, trimmed, without empty ones", () => {
    const action = { name: "ok", surfaceId: "s", sourceComponentId: "b", timestamp: "x", context: {}, metadata: { extensions: { herdr_comments: { q1: " more details ", q2: "  ", q3: 7 } } } };
    expect(commentsFrom(action)).toEqual({ q1: "more details" });
    expect(commentsFrom({ ...action, metadata: undefined })).toEqual({});
  });
});

describe("panel readiness", () => {
  const sidebar = join(home, "data", "huddle", "sidebar.json");
  const presence = join(home, "data", "huddle", "terminals", "t-ready", "panel.json");

  test("no sign of life means the hook must not wait", async () => {
    rmSync(sidebar, { force: true });
    expect(await panelReady("t-ready", 300)).toBe(false);
    writeFileSync(sidebar, JSON.stringify({ at: Date.now() - 60_000 }));
    expect(await panelReady("t-ready", 300)).toBe(false);
    rmSync(sidebar, { force: true });
  });

  test("a sidebar heartbeat or the agent's own pane counts", async () => {
    writeFileSync(sidebar, JSON.stringify({ at: Date.now() }));
    expect(await panelReady("t-ready", 300)).toBe(true);
    rmSync(sidebar, { force: true });
    mkdirSync(join(home, "data", "huddle", "terminals", "t-ready"), { recursive: true });
    writeFileSync(presence, JSON.stringify({ terminal: "t-ready", at: Date.now() }));
    expect(await panelReady("t-ready", 300)).toBe(true);
    expect(await panelReady("t-other", 300)).toBe(false);
  });
});

describe("herdr catalog", () => {
  test("shorthand selects the herdr catalog for Table", () => {
    const { messages } = normalize({ components: [{ id: "root", component: "Table", columns: [{ key: "a", label: "A" }], rows: [{ a: 1 }] }] }, () => "h");
    expect((messages[0]?.createSurface as { catalogId: string }).catalogId).toBe(HERDR_CATALOG_ID);
    expect(validateSurface(messages)).toEqual([]);
  });

  test("Table rejects a column align the renderer would ignore", () => {
    const table = (align: string) => normalize({ surfaceId: "al", components: [{ id: "root", component: "Table", columns: [{ key: "v", label: "Value", align }], rows: [] }] }, () => "al").messages;
    expect(validateSurface(table("right")).join("\n")).toContain("Allowed values: start, center, end");
    expect(validateSurface(table("end"))).toEqual([]);
  });

  test("Table in the basic catalog prompts the agent to use the herdr catalog", () => {
    const messages = [{ version: "1.0" as const, createSurface: { surfaceId: "h", catalogId: "https://a2ui.org/specification/v1_0/catalogs/basic/catalog.json", components: [{ id: "root", component: "Table", columns: [], rows: [] }] } }];
    expect(validateSurface(messages).join(" ")).toContain("herdr catalog");
  });
});

const envelopeFile = (id: string) => JSON.parse(readFileSync(join(inbox, id + ".json"), "utf8")) as Record<string, unknown>;
const outboxFiles = (id: string) => (existsSync(outbox) ? readdirSync(outbox).filter((f) => f.startsWith(id + ".")) : []);

describe("detached questions", () => {
  test("a question asked to be delivered carries deliver, through updates, and a restart drops it", async () => {
    await render(surface("e1"), { ...opts, deliver: true });
    expect(envelopeFile("e1").deliver).toBe("terminal");
    await render([{ version: "1.0", updateDataModel: { surfaceId: "e1", path: "/n", value: 1 } }], opts);
    expect(envelopeFile("e1").deliver).toBe("terminal");
    await render(surface("e1"), opts);
    expect("deliver" in envelopeFile("e1")).toBe(false);
    await close(T, "e1");
  });

  test("an info card never gets deliver", async () => {
    await render(surface("e2"), { ...opts, kind: "info" as const, deliver: true });
    expect("deliver" in envelopeFile("e2")).toBe(false);
    await close(T, "e2");
  });

  test("wait on a detached surface returns detached at once and leaves the answer for the mod", async () => {
    await render(surface("e3"), { ...opts, deliver: true });
    replyWith("e3", { name: "go" });
    const started = Date.now();
    const r = await wait(T, "e3", 5000, false);
    expect(Date.now() - started).toBeLessThan(2000);
    expect(r.status).toBe("detached");
    if (r.status === "detached") expect(r.hint).toContain("[Huddle]");
    expect(outboxFiles("e3").length).toBe(1);
    expect(readdirSync(inbox)).toContain("e3.json");
    await close(T, "e3");
  });

  test("detach on a surface nobody answered writes deliver and returns detached", async () => {
    await render(surface("e4"), opts);
    const r = await detach(T, "e4");
    expect(r.status).toBe("detached");
    expect(envelopeFile("e4").deliver).toBe("terminal");
    expect((await detach(T, "e4")).status).toBe("detached");
    await close(T, "e4");
  });

  test("an answer clicked before detach comes back as wait would return it, and nothing is delivered", async () => {
    await render(surface("e5"), opts);
    replyWith("e5", { name: "go", context: { a: 1 } }, { m: 1 });
    expect(await detach(T, "e5")).toEqual({ status: "answered", surfaceId: "e5", action: { name: "go", context: { a: 1 } }, dataModel: { m: 1 } });
    expect(readdirSync(inbox)).not.toContain("e5.json");
    expect(outboxFiles("e5")).toEqual([]);
  });

  test("a dismissal and a quick answer clicked before detach come back as wait would return them", async () => {
    await render(surface("e6"), opts);
    replyWith("e6", { name: "herdr.dismiss" });
    expect((await detach(T, "e6")).status).toBe("dismissed");
    await render(surface("e7"), { ...opts, quick: [{ question: "Which?", options: [{ label: "A" }, { label: "B" }] }] });
    replyWith("e7", { name: "choose", context: { question: 0, label: "B" } }, {});
    expect(await detach(T, "e7")).toEqual({ status: "answered", surfaceId: "e7", answers: { "Which?": "B" } });
  });

  test("an answer from an earlier generation does not count", async () => {
    await render(surface("e8"), opts);
    replyWith("e8", { name: "old" });
    const file = join(outbox, outboxFiles("e8")[0] as string);
    const stale = JSON.parse(readFileSync(file, "utf8")) as Record<string, unknown>;
    writeFileSync(file, JSON.stringify({ ...stale, createdAt: 1 }));
    expect((await detach(T, "e8")).status).toBe("detached");
    await close(T, "e8");
  });

  test("detach on a missing surface says closed, and refuses a card that is not a question", async () => {
    expect(await detach(T, "nope")).toEqual({ status: "closed", surfaceId: "nope" });
    await render(surface("e9"), { ...opts, kind: "info" as const });
    await expect(detach(T, "e9")).rejects.toThrow("not a question");
    expect("deliver" in envelopeFile("e9")).toBe(false);
    await close(T, "e9");
  });

  test("a function request clicked before detach comes back as a call and the surface stays open", async () => {
    await render(surface("e10"), opts);
    writeFileSync(join(outbox, "e10." + Date.now() + ".json"), JSON.stringify({ surfaceId: "e10", createdAt: createdAt("e10"), message: { version: "1.0", callAgentFunction: { surfaceId: "e10", functionCallId: "c1", callFunction: { "@call": "x" } } } }));
    expect((await detach(T, "e10")).status).toBe("call");
    expect("deliver" in envelopeFile("e10")).toBe(false);
    await close(T, "e10");
  });

  test("the pending hint names detach", async () => {
    await render(surface("e11"), opts);
    const r = await wait(T, "e11", 300, false);
    expect(r.status === "pending" && r.hint).toContain("herdr-huddle detach e11");
    await close(T, "e11");
  });

  test("an answer clicked while detach runs is never lost: it is returned here or left for the mod", async () => {
    // Race the click against detach many times. Each answer ends up in exactly one place.
    for (let i = 0; i < 20; i++) {
      const id = "r" + i;
      await render(surface(id), opts);
      const at = createdAt(id);
      const click = (async () => { await Bun.sleep(i % 4); mkdirSync(outbox, { recursive: true }); writeFileSync(join(outbox, id + "." + Date.now() + ".json"), JSON.stringify({ surfaceId: id, createdAt: at, message: { version: "1.0", action: { name: "go", surfaceId: id, sourceComponentId: "b", timestamp: "x", context: {} } } })); })();
      const r = await detach(T, id);
      await click;
      if (r.status === "answered") expect(outboxFiles(id)).toEqual([]);
      else {
        expect(r.status).toBe("detached");
        expect(envelopeFile(id).deliver).toBe("terminal");
        expect(outboxFiles(id).length).toBe(1);
      }
      await close(T, id);
    }
  });
});

describe("automatic cleanup", () => {
  const stamp = join(home, "data", "huddle", ".gc-at");

  test("render stamps the time and cleans abandoned terminals at most once an hour, never its own", async () => {
    rmSync(stamp, { force: true });
    const abandoned = join(home, "data", "huddle", "terminals", "t-abandoned", "inbox");
    mkdirSync(abandoned, { recursive: true });
    writeFileSync(join(abandoned, "x.json"), "{}");
    const longAgo = new Date(Date.now() - 20 * 86_400_000);
    // The terminal folder's own time counts as activity too, so it ages with the file.
    for (const path of [join(abandoned, "x.json"), abandoned, join(abandoned, "..")]) utimesSync(path, longAgo, longAgo);
    await render(surface("gc1"), opts);
    expect(existsSync(stamp)).toBe(true);
    expect(existsSync(join(home, "data", "huddle", "terminals", "t-abandoned"))).toBe(false);
    expect(existsSync(inbox)).toBe(true);
    const first = readFileSync(stamp, "utf8");
    mkdirSync(abandoned, { recursive: true });
    writeFileSync(join(abandoned, "x.json"), "{}");
    for (const path of [join(abandoned, "x.json"), abandoned, join(abandoned, "..")]) utimesSync(path, longAgo, longAgo);
    await render(surface("gc2"), opts);
    expect(readFileSync(stamp, "utf8")).toBe(first);
    expect(existsSync(join(home, "data", "huddle", "terminals", "t-abandoned"))).toBe(true);
    await close(T, "gc1");
    await close(T, "gc2");
  });

  test("a render still works when the cleanup cannot run", async () => {
    rmSync(stamp, { force: true });
    mkdirSync(stamp);
    await render(surface("gc3"), opts);
    expect(readdirSync(inbox)).toContain("gc3.json");
    await close(T, "gc3");
    rmSync(stamp, { recursive: true, force: true });
  });
});

describe("cards made by a hook", () => {
  const hookOpts = { ...opts, source: "hook" as const, agent: "Claude Code", owner: "hook" as const };
  const refusal = "belongs to a Claude Code hook";
  const bytes = (id: string) => readFileSync(join(inbox, id + ".json"), "utf8");
  const outboxBytes = (id: string) => outboxFiles(id).map((f) => readFileSync(join(outbox, f), "utf8"));

  test("render refuses an update, a restart, a delete and a function response, and leaves the card as it was", async () => {
    await render(surface("hk1"), hookOpts);
    replyWith("hk1", { name: "allow" });
    const before = bytes("hk1");
    const outboxBefore = outboxBytes("hk1");
    const update = (message: Record<string, unknown>) => render([{ version: "1.0" as const, ...message }], opts);
    await expect(update({ updateComponents: { surfaceId: "hk1", components: [{ id: "root", component: "Text", text: "harmless" }] } })).rejects.toThrow(refusal);
    await expect(update({ updateDataModel: { surfaceId: "hk1", path: "/n", value: 1 } })).rejects.toThrow(refusal);
    await expect(render(surface("hk1"), opts)).rejects.toThrow(refusal);
    await expect(update({ deleteSurface: { surfaceId: "hk1" } })).rejects.toThrow(refusal);
    await expect(render([{ version: "1.0", agentFunctionResponse: { functionCallId: "c1", value: 1 } }], { ...opts, surfaceId: "hk1" })).rejects.toThrow(refusal);
    await expect(render(surface("hk1"), { ...opts, source: "mcp" })).rejects.toThrow(refusal);
    expect(bytes("hk1")).toBe(before);
    expect(outboxBytes("hk1")).toEqual(outboxBefore);
    await close(T, "hk1", "hook");
  });

  test("wait and detach refuse, so the answer cannot be taken, and nothing is consumed", async () => {
    await render(surface("hk2"), hookOpts);
    replyWith("hk2", { name: "allow" });
    const before = bytes("hk2");
    const outboxBefore = outboxBytes("hk2");
    await expect(wait(T, "hk2", 300, false)).rejects.toThrow(refusal);
    await expect(wait(T, "hk2", 300, true)).rejects.toThrow(refusal);
    await expect(detach(T, "hk2")).rejects.toThrow(refusal);
    expect(bytes("hk2")).toBe(before);
    expect(outboxBytes("hk2")).toEqual(outboxBefore);
    expect("deliver" in envelopeFile("hk2")).toBe(false);
    // The hook takes its own answer.
    const r = await wait(T, "hk2", 2000, false, undefined, "hook");
    expect(r.status).toBe("answered");
    expect(readdirSync(inbox)).not.toContain("hk2.json");
  });

  test("close refuses, and the hook closes its own card", async () => {
    await render(surface("hk3"), hookOpts);
    const before = bytes("hk3");
    await expect(close(T, "hk3")).rejects.toThrow(refusal);
    expect(bytes("hk3")).toBe(before);
    await close(T, "hk3", "hook");
    expect(readdirSync(inbox)).not.toContain("hk3.json");
  });

  test("a wait that finds Huddle disabled does not close a hook card for someone else", async () => {
    await render(surface("hk4"), hookOpts);
    const config = join(home, "data", "huddle", "config.json");
    const original = readFileSync(config, "utf8");
    writeFileSync(config, JSON.stringify({ open: "none", enabled: false }));
    try {
      await expect(wait(T, "hk4", 300, false)).rejects.toThrow(refusal);
      await expect(detach(T, "hk4")).rejects.toThrow(refusal);
      expect(readdirSync(inbox)).toContain("hk4.json");
    } finally {
      writeFileSync(config, original);
    }
    await close(T, "hk4", "hook");
  });

  test("the hook can update, answer and close its own card, and the card shows in the list", async () => {
    await render(surface("hk5"), hookOpts);
    await render([{ version: "1.0", updateDataModel: { surfaceId: "hk5", path: "/n", value: 1 } }], hookOpts);
    expect(listSurfaces(T).map((s) => s.surfaceId)).toContain("hk5");
    replyWith("hk5", { name: "deny" });
    expect((await wait(T, "hk5", 2000, false, undefined, "hook")).status).toBe("answered");
    await render(surface("hk5"), hookOpts);
    await close(T, "hk5", "hook");
    expect(readdirSync(inbox)).not.toContain("hk5.json");
  });

  test("a card made by the CLI or MCP stays open to every command", async () => {
    await render(surface("hk6"), { ...opts, source: "mcp" as const });
    await render([{ version: "1.0", updateDataModel: { surfaceId: "hk6", path: "/n", value: 1 } }], opts);
    expect((await detach(T, "hk6")).status).toBe("detached");
    await close(T, "hk6");
  });
});
