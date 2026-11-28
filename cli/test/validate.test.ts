import { describe, expect, test } from "bun:test";
import { isQuickInput, normalize, parseMessages, validateSurface, ValidationError } from "../src/validate.ts";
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

describe("short question format", () => {
  test("is recognized by questions without components or message keys", () => {
    expect(isQuickInput({ questions: [{ question: "Q?" }] })).toBe(true);
    expect(isQuickInput({ title: "T", questions: "oops" })).toBe(true);
    expect(isQuickInput({ questions: [], components: [] })).toBe(false);
    expect(isQuickInput({ questions: [], createSurface: { surfaceId: "a" } })).toBe(false);
    expect(isQuickInput([{ questions: [] }])).toBe(false);
    expect(isQuickInput(null)).toBe(false);
    expect(isQuickInput("questions")).toBe(false);
  });

  test("normalize refuses it with a pointer to ask instead of a confusing message-key error", () => {
    expect(() => normalize({ questions: [{ question: "Q?" }] }, id)).toThrow(ValidationError);
    try { normalize({ questions: [{ question: "Q?" }] }, id); } catch (error) {
      expect((error as ValidationError).problems.join("")).toContain("works only when asking");
    }
  });

  test("shorthand with both components and questions stays a surface", () => {
    const { messages } = normalize({ components: [{ id: "root", component: "Text", text: "hi" }], questions: "kept as data" }, id);
    expect(messages[0]?.createSurface).toBeDefined();
  });
});
