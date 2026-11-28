import { afterAll, beforeEach, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { readHistory } from "../src/history.ts";

const root = mkdtempSync(join(tmpdir(), "huddle-history-"));
afterAll(() => rmSync(root, { recursive: true, force: true }));

let dir = "";
let n = 0;
beforeEach(() => { dir = join(root, "h" + n++); mkdirSync(dir, { recursive: true }); });

const record = (at: number, terminal: string, surfaceId: string, extra: Record<string, unknown> = {}) =>
  writeFileSync(join(dir, at + "-" + surfaceId + ".json"), JSON.stringify({ v: 1, surfaceId, terminal, answeredAt: at, outcome: "answered", ...extra }));

describe("readHistory", () => {
  test("returns the newest first, up to the limit", () => {
    for (let i = 1; i <= 5; i++) record(i * 1000, "t1", "s" + i);
    expect(readHistory(dir, { limit: 3, terminal: null }).map((r) => r.surfaceId)).toEqual(["s5", "s4", "s3"]);
    expect(readHistory(dir, { limit: 99, terminal: null }).length).toBe(5);
  });

  test("orders by the time in the name, not alphabetically", () => {
    record(9_000, "t1", "a");
    record(10_000, "t1", "b");
    expect(readHistory(dir, { limit: 5, terminal: null }).map((r) => r.surfaceId)).toEqual(["b", "a"]);
  });

  test("narrows to one terminal and still fills the limit from it", () => {
    record(1000, "t1", "a");
    record(2000, "t2", "b");
    record(3000, "t2", "c");
    record(4000, "t1", "d");
    expect(readHistory(dir, { limit: 2, terminal: "t2" }).map((r) => r.surfaceId)).toEqual(["c", "b"]);
    expect(readHistory(dir, { limit: 3, terminal: "t1" }).map((r) => r.surfaceId)).toEqual(["d", "a"]);
  });

  test("passes the record through as written", () => {
    record(1000, "t1", "a", { answers: { "Q?": "A" }, redacted: true });
    expect(readHistory(dir, { limit: 1, terminal: null })[0]).toEqual({ v: 1, surfaceId: "a", terminal: "t1", answeredAt: 1000, outcome: "answered", answers: { "Q?": "A" }, redacted: true });
  });

  test("skips files that are not records", () => {
    record(1000, "t1", "good");
    writeFileSync(join(dir, "2000-broken.json"), "{not json");
    writeFileSync(join(dir, "3000-array.json"), "[]");
    writeFileSync(join(dir, "4000-noterminal.json"), JSON.stringify({ surfaceId: "x" }));
    writeFileSync(join(dir, "notes.txt"), "x");
    expect(readHistory(dir, { limit: 10, terminal: null }).map((r) => r.surfaceId)).toEqual(["good"]);
  });

  test("a missing folder has no records", () => {
    expect(readHistory(join(dir, "missing"), { limit: 5, terminal: null })).toEqual([]);
  });
});
