import { afterAll, beforeEach, describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, utimesSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { tmpdir } from "node:os";
import { autoGc, expiredHistory, gc, gcDue, spentLedgers, terminalIsStale } from "../src/gc.ts";

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const NOW = Date.UTC(2026, 10, 28, 12, 0, 0);

const root = mkdtempSync(join(tmpdir(), "huddle-gc-"));
afterAll(() => rmSync(root, { recursive: true, force: true }));

let data = "";
let n = 0;
beforeEach(() => { data = join(root, "data-" + n++); mkdirSync(data, { recursive: true }); });

/** Folders aged by put, keyed by path: the time of the newest file put inside each. */
const aged = new Map<string, number>();

/**
 * Write a file and set its modification time to age ms before NOW. Writing moves the time of its
 * folders to the real clock, and a terminal folder's own time counts as activity, so each folder
 * up to the data folder gets the time of the newest file put inside it.
 */
function put(path: string, age: number, text = "{}"): string {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, text);
  const time = NOW - age;
  utimesSync(path, new Date(time), new Date(time));
  for (let dir = dirname(path); dir !== data && dir !== root && dir !== dirname(dir); dir = dirname(dir)) {
    const at = Math.max(time, aged.get(dir) ?? 0);
    aged.set(dir, at);
    utimesSync(dir, new Date(at), new Date(at));
  }
  return path;
}
const terminal = (name: string) => join(data, "terminals", name);
const run = (options: { keep?: string | null; dryRun?: boolean } = {}) => gc({ dataDir: data, now: NOW, keepTerminal: options.keep ?? null, dryRun: options.dryRun ?? false });

describe("terminal folders", () => {
  test("an idle terminal with no question, reply or live panel goes after 24 hours", () => {
    // The empty inbox goes first: making a folder inside moves the terminal folder's own time.
    mkdirSync(join(terminal("t-idle"), "inbox"), { recursive: true });
    put(join(terminal("t-idle"), "pane.json"), 25 * HOUR);
    expect(run().terminals).toEqual(["t-idle"]);
    expect(existsSync(terminal("t-idle"))).toBe(false);
  });

  test("stays at 24 hours or less", () => {
    put(join(terminal("t-recent"), "pane.json"), 23 * HOUR);
    put(join(terminal("t-edge"), "pane.json"), DAY);
    expect(run().terminals).toEqual([]);
    expect(existsSync(terminal("t-recent"))).toBe(true);
    expect(existsSync(terminal("t-edge"))).toBe(true);
  });

  test("a question in the inbox keeps it, until 14 days pass", () => {
    put(join(terminal("t-ask"), "inbox", "s1.json"), 3 * DAY);
    put(join(terminal("t-old"), "inbox", "s1.json"), 14 * DAY + HOUR);
    expect(run().terminals).toEqual(["t-old"]);
    expect(existsSync(join(terminal("t-ask"), "inbox", "s1.json"))).toBe(true);
    expect(existsSync(terminal("t-old"))).toBe(false);
  });

  test("a reply in the outbox keeps it, and so does a panel seen within the hour", () => {
    put(join(terminal("t-reply"), "outbox", "s1.123.json"), 3 * DAY);
    put(join(terminal("t-panel"), "pane.json"), 3 * DAY);
    put(join(terminal("t-panel"), "panel.json"), 30 * 60_000);
    expect(run().terminals).toEqual([]);
  });

  test("an old panel file does not keep it", () => {
    put(join(terminal("t-oldpanel"), "panel.json"), 2 * DAY);
    expect(run().terminals).toEqual(["t-oldpanel"]);
  });

  test("the newest file anywhere in the folder counts, including the inbox and outbox", () => {
    put(join(terminal("t-active"), "pane.json"), 10 * DAY);
    put(join(terminal("t-active"), "outbox", "s1.1.json"), 2 * HOUR);
    expect(terminalIsStale(terminal("t-active"), NOW)).toBe(false);
  });

  test("a lock made in the folder counts as activity, though every file in it is old", () => {
    // render and wait make .lock (and ensurePanel .panel-lock) and remove it: only the folder's own time moves.
    for (const name of ["t-busy", "t-quiet"]) put(join(terminal(name), "pane.json"), 10 * DAY);
    const busy = terminal("t-busy");
    const clock = Date.now();
    expect(terminalIsStale(busy, clock + 10 * DAY)).toBe(true);
    for (const lock of [".lock", ".panel-lock"]) { mkdirSync(join(busy, lock)); rmSync(join(busy, lock), { recursive: true }); }
    expect(terminalIsStale(busy, clock + HOUR)).toBe(false);
    expect(terminalIsStale(terminal("t-quiet"), NOW)).toBe(true);
    // A lock still held counts as well.
    mkdirSync(join(busy, ".lock"));
    expect(terminalIsStale(busy, clock + HOUR)).toBe(false);
  });

  test("the current terminal's folder is never removed, however old", () => {
    put(join(terminal("t-me"), "inbox", "s1.json"), 40 * DAY);
    put(join(terminal("t-other"), "inbox", "s1.json"), 40 * DAY);
    expect(run({ keep: "t-me" }).terminals).toEqual(["t-other"]);
    expect(existsSync(terminal("t-me"))).toBe(true);
  });

  test("nothing beside terminals/ and history/ is touched", () => {
    for (const name of ["config.json", "sidebar.json", "layout-restore.json", ".sidebar-lock"]) put(join(data, name), 90 * DAY);
    put(join(terminal("t-old"), "inbox", "s1.json"), 90 * DAY);
    run();
    for (const name of ["config.json", "sidebar.json", "layout-restore.json"]) expect(existsSync(join(data, name))).toBe(true);
  });

  test("a link in terminals/ is not followed", () => {
    const outside = join(root, "outside-" + n);
    put(join(outside, "keep.txt"), 90 * DAY);
    mkdirSync(join(data, "terminals"), { recursive: true });
    symlinkSync(outside, join(data, "terminals", "t-link"));
    expect(run().terminals).toEqual([]);
    expect(existsSync(join(outside, "keep.txt"))).toBe(true);
  });
});

describe("ledgers", () => {
  test("a ledger older than a day whose surface left the inbox goes", () => {
    const dir = terminal("t-ledger");
    put(join(dir, "inbox", "live.json"), HOUR);
    put(join(dir, "calls-gone-1700000000000.json"), 2 * DAY);
    put(join(dir, "calls-live-1700000000000.json"), 2 * DAY);
    put(join(dir, "calls-fresh-1700000000000.json"), HOUR);
    put(join(dir, "calls-with-hyphens-1700000000000.json"), 2 * DAY);
    expect(spentLedgers(dir, NOW).map((p) => p.split("/").pop()).sort()).toEqual(["calls-gone-1700000000000.json", "calls-with-hyphens-1700000000000.json"]);
    expect(run().ledgers).toBe(2);
    expect(existsSync(join(dir, "calls-gone-1700000000000.json"))).toBe(false);
    expect(existsSync(join(dir, "calls-live-1700000000000.json"))).toBe(true);
    expect(existsSync(join(dir, "calls-fresh-1700000000000.json"))).toBe(true);
  });

  test("the current terminal's ledgers are cleaned too", () => {
    const dir = terminal("t-me");
    put(join(dir, "inbox", "live.json"), HOUR);
    put(join(dir, "calls-gone-1700000000000.json"), 2 * DAY);
    expect(run({ keep: "t-me" }).ledgers).toBe(1);
  });

  test("a ledger inside a removed folder is not counted twice", () => {
    put(join(terminal("t-old"), "calls-gone-1700000000000.json"), 20 * DAY);
    const removed = run();
    expect(removed.terminals).toEqual(["t-old"]);
    expect(removed.ledgers).toBe(0);
  });
});

describe("history", () => {
  const history = () => join(data, "history");
  const record = (at: number, id = "s") => put(join(history(), at + "-" + id + ".json"), 0);

  test("keeps the 500 newest, and drops what is older than 90 days", () => {
    for (let i = 0; i < 503; i++) record(NOW - i * 1000, "n" + i);
    record(NOW - 91 * DAY, "old");
    const expired = expiredHistory(history(), NOW);
    expect(expired.length).toBe(4);
    expect(expired.some((p) => p.endsWith("-old.json"))).toBe(true);
    expect(expired.some((p) => p.endsWith("-n499.json"))).toBe(false);
    expect(expired.some((p) => p.endsWith("-n500.json"))).toBe(true);
    expect(run().history).toBe(4);
    expect(existsSync(join(history(), (NOW - 499 * 1000) + "-n499.json"))).toBe(true);
    expect(existsSync(join(history(), (NOW - 500 * 1000) + "-n500.json"))).toBe(false);
  });

  test("a record just inside 90 days stays, and files that are not records are left alone", () => {
    record(NOW - 90 * DAY + HOUR, "edge");
    put(join(history(), "notes.txt"), 200 * DAY);
    expect(expiredHistory(history(), NOW)).toEqual([]);
  });
});

describe("dry run", () => {
  test("reports the same as a real run and removes nothing", () => {
    put(join(terminal("t-old"), "inbox", "s1.json"), 20 * DAY);
    put(join(terminal("t-keep"), "inbox", "s1.json"), HOUR);
    put(join(terminal("t-keep"), "calls-gone-1700000000000.json"), 2 * DAY);
    put(join(data, "history", (NOW - 100 * DAY) + "-x.json"), 0);
    const dry = run({ dryRun: true });
    expect(dry).toEqual({ terminals: ["t-old"], ledgers: 1, history: 1 });
    expect(existsSync(terminal("t-old"))).toBe(true);
    expect(existsSync(join(terminal("t-keep"), "calls-gone-1700000000000.json"))).toBe(true);
    expect(existsSync(join(data, "history", (NOW - 100 * DAY) + "-x.json"))).toBe(true);
    expect(run()).toEqual(dry);
    expect(existsSync(terminal("t-old"))).toBe(false);
  });

  test("a missing data folder is nothing to clean", () => {
    expect(gc({ dataDir: join(root, "missing"), now: NOW, keepTerminal: null, dryRun: false })).toEqual({ terminals: [], ledgers: 0, history: 0 });
  });
});

describe("automatic run", () => {
  const stamp = () => join(data, ".gc-at");

  test("runs once, stamps the time, and waits an hour", () => {
    put(join(terminal("t-old"), "inbox", "s1.json"), 20 * DAY);
    expect(gcDue(data, NOW)).toBe(true);
    expect(autoGc(data, NOW, null)).toBe(true);
    expect(readFileSync(stamp(), "utf8")).toBe(String(NOW));
    expect(existsSync(terminal("t-old"))).toBe(false);
    put(join(terminal("t-old2"), "inbox", "s1.json"), 20 * DAY);
    expect(autoGc(data, NOW + HOUR - 1, null)).toBe(false);
    expect(existsSync(terminal("t-old2"))).toBe(true);
    expect(autoGc(data, NOW + HOUR, null)).toBe(true);
    expect(existsSync(terminal("t-old2"))).toBe(false);
  });

  test("never removes the current terminal", () => {
    put(join(terminal("t-me"), "inbox", "s1.json"), 20 * DAY);
    autoGc(data, NOW, "t-me");
    expect(existsSync(terminal("t-me"))).toBe(true);
  });

  test("a stamp from the future or one that is not a number counts as due", () => {
    writeFileSync(stamp(), String(NOW + DAY));
    expect(gcDue(data, NOW)).toBe(true);
    writeFileSync(stamp(), "garbage");
    expect(gcDue(data, NOW)).toBe(true);
  });

  test("swallows an error instead of throwing", () => {
    // The data folder is a file, so the stamp cannot be written.
    const file = join(root, "not-a-folder-" + n);
    writeFileSync(file, "x");
    expect(autoGc(join(file, "huddle"), NOW, null)).toBe(false);
  });
});
