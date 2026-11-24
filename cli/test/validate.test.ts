import { describe, expect, test } from "bun:test";
import { normalize, parseMessages, validateSurface } from "../src/validate.ts";
import type { A2uiMessage } from "../src/types.ts";

const id = () => "fixed";

describe("parseMessages", () => {
  test("shorthand becomes createSurface", () => {
    const { messages, title } = parseMessages(JSON.stringify({ title: "T", components: [{ id: "root", component: "Text", text: "hi" }] }), id);
    expect(title).toBe("T");
    expect(messages[0]?.createSurface).toBeDefined();
    expect(validateSurface(messages)).toEqual([]);
  });

  test("JSONL with default version", () => {
    const text = '{"createSurface":{"surfaceId":"a"}}\n{"updateComponents":{"surfaceId":"a","components":[{"id":"root","component":"Text","text":"x"}]}}';
    const { messages } = parseMessages(text, id);
    expect(messages.map((m) => m.version)).toEqual(["1.0", "1.0"]);
    expect(validateSurface(messages)).toEqual([]);
  });
});

describe("validateSurface", () => {
  const surface = (components: object[]): A2uiMessage[] => normalize({ components }, id).messages;

  test("unknown component, missing root, and broken reference", () => {
    const problems = validateSurface(surface([{ id: "a", component: "Colum", children: [] }, { id: "b", component: "Card", child: "z" }]));
    expect(problems.some((p) => p.includes("Colum"))).toBe(true);
    expect(problems.some((p) => p.includes("root"))).toBe(true);
    expect(problems.some((p) => p.includes("\"z\""))).toBe(true);
  });

  test("invalid property and enum value", () => {
    const problems = validateSurface(surface([{ id: "root", component: "Text", text: "x", variant: "h1", color: "red" }]));
    expect(problems.some((p) => p.includes("variant"))).toBe(true);
    expect(problems.some((p) => p.includes("color"))).toBe(true);
  });

  test("Button missing an action and malformed binding", () => {
    const problems = validateSurface(surface([
      { id: "root", component: "Column", children: ["b", "f"] },
      { id: "t", component: "Text", text: "ok" },
      { id: "b", component: "Button", child: "t" },
      { id: "f", component: "TextField", label: "x", value: { path: "/x" } },
    ]));
    expect(problems.filter((p) => p.includes("action")).length).toBe(1);
    expect(problems.some((p) => p.includes("@path"))).toBe(true);
  });

  test("rejects openUrl without a click and paths through the prototype", () => {
    const base = surface([{ id: "root", component: "Text", text: "hi" }]);
    const sid = id();
    const call: A2uiMessage = { version: "1.0", callRendererFunction: { surfaceId: sid, functionCallId: "f1", callFunction: { "@call": "openUrl", args: { url: "file:///etc/passwd" } } } };
    expect(validateSurface([...base, call], 1).join("\n")).toContain("openUrl needs a click");
    const update: A2uiMessage = { version: "1.0", updateDataModel: { surfaceId: sid, path: "/__proto__/leak", value: 1 } };
    expect(validateSurface([...base, update], 1).join("\n")).toContain("is not allowed");
    const bound = surface([{ id: "root", component: "TextField", label: "x", value: { "@path": "/a/constructor/prototype/leak" } }]);
    expect(validateSurface(bound).join("\n")).toContain("is not allowed");
    const fine = surface([{ id: "root", component: "TextField", label: "x", value: { "@path": "/form/prototypeName" } }]);
    expect(validateSurface(fine)).toEqual([]);
  });

  test("updateDataModel validates only new messages", () => {
    const base = surface([{ id: "root", component: "Text", text: "x" }]);
    const next: A2uiMessage = { version: "1.0", updateDataModel: { surfaceId: "fixed", path: "/a", value: 1 } };
    expect(validateSurface([...base, next], base.length)).toEqual([]);
  });
});
