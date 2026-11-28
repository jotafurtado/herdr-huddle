import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";

const home = mkdtempSync(join(tmpdir(), "huddle-test-"));
process.env.HERDR_APP_HOME = home;
mkdirSync(join(home, "data", "huddle"), { recursive: true });
writeFileSync(join(home, "data", "huddle", "config.json"), JSON.stringify({ open: "none" }));
const { render, wait, close, pendingCount, commentsFrom } = await import("../src/bridge.ts");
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
