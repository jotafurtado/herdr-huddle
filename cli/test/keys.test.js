import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { Surface } from "../../mods/huddle/model.js";
import { choicesOf, hintKey, keyCommand, moveActive, MAX_CHOICES } from "../../mods/huddle/keys.js";
import { questionsToSurface } from "../src/ask-user-question.ts";

/** A surface built from the components, as the mod builds one from an envelope. */
const surfaceOf = (components, dataModel = {}) => {
  const s = new Surface("s");
  s.apply({ version: "1.0", createSurface: { surfaceId: "s", components, dataModel } });
  return s;
};
const text = (id, value) => ({ id, component: "Text", text: value });
const event = (name) => ({ event: { name } });
const picker = (id, labels, extra = {}) => ({ id, component: "ChoicePicker", value: { "@path": "/" + id }, options: labels.map((l) => ({ label: l, value: l.toLowerCase() })), ...extra });
const fromQuestions = (questions) => {
  const s = new Surface("s");
  s.apply(questionsToSurface("s", questions));
  return s;
};

describe("keys.js", () => {
  test("has no imports from Herdr: only the pure model", () => {
    const source = readFileSync(new URL("../../mods/huddle/keys.js", import.meta.url), "utf8");
    const imports = [...source.matchAll(/^\s*import\s[^;]*from\s+["']([^"']+)["']/gm)].map((m) => m[1]);
    expect(imports).toEqual(["./model.js"]);
    expect(readFileSync(new URL("../../mods/huddle/model.js", import.meta.url), "utf8")).not.toMatch(/^\s*import\s/m);
  });
});

describe("keyCommand", () => {
  test("maps the keys of the spec", () => {
    expect(keyCommand("j", false)).toEqual({ type: "next" });
    expect(keyCommand("down", false)).toEqual({ type: "next" });
    expect(keyCommand("k", false)).toEqual({ type: "prev" });
    expect(keyCommand("up", false)).toEqual({ type: "prev" });
    expect(keyCommand("enter", false)).toEqual({ type: "submit" });
    expect(keyCommand("backspace", false)).toEqual({ type: "dismiss" });
    expect(keyCommand("delete", false)).toEqual({ type: "dismiss" });
    expect(keyCommand("t", false)).toEqual({ type: "terminal" });
    expect(keyCommand("escape", false)).toEqual({ type: "leave" });
  });

  test("1 to 9 choose, 0 and other keys do nothing", () => {
    for (let n = 1; n <= 9; n++) expect(keyCommand(String(n), false)).toEqual({ type: "choose", n });
    for (const key of ["0", "a", "space", "tab", "10", ""]) expect(keyCommand(key, false)).toBeNull();
  });

  test("a chord with a modifier is not a key of the panel", () => {
    for (const key of ["shift-j", "cmd-k", "ctrl-1", "alt-t", "cmd-backspace", "shift-enter", "ctrl-escape"]) expect(keyCommand(key, false)).toBeNull();
  });

  test("while a text field has the keyboard nothing acts, Escape and Backspace included", () => {
    for (const key of ["j", "k", "down", "up", "1", "9", "enter", "backspace", "delete", "t", "escape"]) expect(keyCommand(key, true)).toBeNull();
  });
});

describe("moveActive", () => {
  const keys = ["a", "b", "c"];
  test("moves one card and stops at the ends", () => {
    expect(moveActive(keys, "a", 1)).toBe("b");
    expect(moveActive(keys, "b", 1)).toBe("c");
    expect(moveActive(keys, "c", 1)).toBe("c");
    expect(moveActive(keys, "c", -1)).toBe("b");
    expect(moveActive(keys, "a", -1)).toBe("a");
  });
  test("with no current or an unknown one, the first; with no cards, null", () => {
    expect(moveActive(keys, null, 1)).toBe("a");
    expect(moveActive(keys, "gone", -1)).toBe("a");
    expect(moveActive([], "a", 1)).toBeNull();
    expect(moveActive([], null, 1)).toBeNull();
  });
});

describe("choicesOf", () => {
  test("a layout button is an option button; they come before pickers and plain buttons", () => {
    const s = surfaceOf([
      { id: "root", component: "Column", children: ["send", "p", "o1", "o2"] },
      text("sendText", "Send"), { id: "send", component: "Button", variant: "primary", child: "sendText", action: event("send") },
      picker("p", ["A", "B"]),
      text("l1", "Postgres"), text("d1", "Fast"), { id: "c1", component: "Column", children: ["l1", "d1"] }, { id: "o1", component: "Button", child: "c1", action: event("choose") },
      text("l2", "MySQL"), { id: "c2", component: "Column", children: ["l2"] }, { id: "o2", component: "Button", child: "c2", action: event("choose") },
    ]);
    const choices = choicesOf(s);
    expect(choices.map((c) => [c.kind, c.id, c.label])).toEqual([["button", "o1", "Postgres"], ["button", "o2", "MySQL"]]);
  });

  test("without option buttons, the options of the first picker with no value", () => {
    const s = surfaceOf([
      { id: "root", component: "Column", children: ["one", "two", "send"] },
      picker("one", ["A", "B"]), picker("two", ["X", "Y", "Z"]),
      text("sendText", "Send"), { id: "send", component: "Button", child: "sendText", action: event("send") },
    ], { one: ["a"] });
    const choices = choicesOf(s);
    expect(choices.map((c) => [c.kind, c.id, c.value])).toEqual([["option", "two", "x"], ["option", "two", "y"], ["option", "two", "z"]]);
  });

  test("when every picker has a value, the first picker", () => {
    const s = surfaceOf([{ id: "root", component: "Column", children: ["one", "two"] }, picker("one", ["A", "B"]), picker("two", ["X"])], { one: ["a"], two: ["x"] });
    expect(choicesOf(s).map((c) => c.id)).toEqual(["one", "one"]);
  });

  test("an exclusive picker replaces the value, a multiple one toggles it", () => {
    const exclusive = surfaceOf([{ id: "root", component: "Column", children: ["p"] }, picker("p", ["A", "B"])], { p: ["a"] });
    expect(choicesOf(exclusive).map((c) => c.next)).toEqual([["a"], ["b"]]);
    const multi = surfaceOf([{ id: "root", component: "Column", children: ["p"] }, picker("p", ["A", "B", "C"], { variant: "multipleSelection" })], { p: ["a", "c"] });
    expect(choicesOf(multi).map((c) => c.next)).toEqual([["c"], ["a", "c", "b"], ["a"]]);
  });

  test("a value kept as a string counts, and read overrides the data model", () => {
    const s = surfaceOf([{ id: "root", component: "Column", children: ["one", "two"] }, picker("one", ["A"]), picker("two", ["X"])], { one: "a" });
    expect(choicesOf(s).map((c) => c.id)).toEqual(["two"]);
    expect(choicesOf(s, { read: () => [] }).map((c) => c.id)).toEqual(["one"]);
  });

  test("an option label shows its first line, and the filter hides what it does not match", () => {
    const s = surfaceOf([{ id: "root", component: "Column", children: ["p"] }, picker("p", ["Alpha\nthe first", "Beta", "Alphabet"])]);
    expect(choicesOf(s).map((c) => c.label)).toEqual(["Alpha", "Beta", "Alphabet"]);
    expect(choicesOf(s, { query: () => " ALPHA " }).map((c) => c.value)).toEqual(["alpha\nthe first", "alphabet"]);
    expect(choicesOf(s, { query: () => "nothing" })).toEqual([]);
  });

  test("a picker the filter empties is skipped for the next one", () => {
    const s = surfaceOf([{ id: "root", component: "Column", children: ["one", "two"] }, picker("one", ["A"]), picker("two", ["B"])]);
    expect(choicesOf(s, { query: (c) => (c.id === "one" ? "zzz" : "") }).map((c) => c.id)).toEqual(["two"]);
  });

  test("without pickers or option buttons, the buttons with an event, in order", () => {
    const s = surfaceOf([
      { id: "root", component: "Row", children: ["cancel", "link", "send"] },
      text("cancelText", "Cancel"), { id: "cancel", component: "Button", child: "cancelText", action: event("herdr.dismiss") },
      text("linkText", "Docs"), { id: "link", component: "Button", child: "linkText", action: { functionCall: { "@call": "openUrl", args: { url: "https://example.com" } } } },
      text("sendText", "Send"), { id: "send", component: "Button", variant: "primary", child: "sendText", action: event("send") },
    ]);
    expect(choicesOf(s).map((c) => [c.kind, c.id, c.label])).toEqual([["button", "cancel", "Cancel"], ["button", "send", "Send"]]);
  });

  test("a button with herdr_key false gets no number, and the others keep theirs in order", () => {
    const keyOff = { extensions: { herdr_key: false } };
    const s = surfaceOf([
      { id: "root", component: "Row", children: ["deny", "always", "allow"] },
      text("denyText", "Deny"), { id: "deny", component: "Button", child: "denyText", action: event("deny") },
      text("alwaysText", "Always Allow"), { id: "always", component: "Button", child: "alwaysText", action: event("suggestion"), "@metadata": keyOff },
      text("allowText", "Allow"), { id: "allow", component: "Button", variant: "primary", child: "allowText", action: event("allow") },
    ]);
    expect(choicesOf(s).map((c) => [c.id, c.label])).toEqual([["deny", "Deny"], ["allow", "Allow"]]);
    const on = surfaceOf([
      { id: "root", component: "Row", children: ["a", "b", "c"] },
      text("aText", "A"), { id: "a", component: "Button", child: "aText", action: event("a"), "@metadata": { extensions: { herdr_key: true } } },
      text("bText", "B"), { id: "b", component: "Button", child: "bText", action: event("b"), "@metadata": { extensions: { other: false } } },
      text("cText", "C"), { id: "c", component: "Button", child: "cText", action: event("c"), "@metadata": "no" },
    ]);
    expect(choicesOf(on).map((c) => c.id)).toEqual(["a", "b", "c"]);
  });

  test("herdr_key false also takes an option button out of the numbers", () => {
    const s = surfaceOf([
      { id: "root", component: "Column", children: ["one", "two"] },
      { id: "one", component: "Button", child: "oneCard", action: event("one") },
      { id: "oneCard", component: "Card", child: "oneText" }, text("oneText", "One"),
      { id: "two", component: "Button", child: "twoCard", action: event("two"), "@metadata": { extensions: { herdr_key: false } } },
      { id: "twoCard", component: "Card", child: "twoText" }, text("twoText", "Two"),
    ]);
    expect(choicesOf(s).map((c) => c.id)).toEqual(["one"]);
  });

  test("a button that fails its own checks is disabled and gets no number", () => {
    const s = surfaceOf([
      { id: "root", component: "Row", children: ["a", "b"] },
      text("aText", "Locked"), { id: "a", component: "Button", child: "aText", action: event("a"), "@checks": [{ condition: { "@call": "required", args: { value: { "@path": "/name" } } }, message: "Required." }] },
      text("bText", "Open"), { id: "b", component: "Button", child: "bText", action: event("b") },
    ], { name: "" });
    expect(choicesOf(s).map((c) => c.id)).toEqual(["b"]);
    s.apply({ version: "1.0", updateDataModel: { surfaceId: "s", path: "/name", value: "Jota" } });
    expect(choicesOf(s).map((c) => c.id)).toEqual(["a", "b"]);
  });

  test("at most nine choices", () => {
    const labels = Array.from({ length: 12 }, (_, i) => "Option " + i);
    const s = surfaceOf([{ id: "root", component: "Column", children: ["p"] }, picker("p", labels)]);
    expect(choicesOf(s)).toHaveLength(MAX_CHOICES);
    const buttons = Array.from({ length: 12 }, (_, i) => i);
    const b = surfaceOf([
      { id: "root", component: "Column", children: buttons.map((i) => "b" + i) },
      ...buttons.flatMap((i) => [text("t" + i, "B" + i), { id: "b" + i, component: "Button", child: "t" + i, action: event("e" + i) }]),
    ]);
    expect(choicesOf(b).map((c) => c.id)).toEqual(buttons.slice(0, 9).map((i) => "b" + i));
  });

  test("a template gives one choice per item, with its base and index", () => {
    const s = surfaceOf([
      { id: "root", component: "Column", children: { componentId: "row", path: "/items" } },
      { id: "row", component: "Button", child: "col", action: event("pick") },
      { id: "col", component: "Column", children: ["name"] },
      { id: "name", component: "Text", text: { "@path": "name" } },
    ], { items: [{ name: "one" }, { name: "two" }] });
    expect(choicesOf(s).map((c) => [c.id, c.base, c.index, c.label])).toEqual([["row", "/items/0", 0, "one"], ["row", "/items/1", 1, "two"]]);
  });

  test("Tabs and Modal content are not reached: they may not be on screen", () => {
    const s = surfaceOf([
      { id: "root", component: "Column", children: ["tabs"] },
      { id: "tabs", component: "Tabs", tabs: [{ title: "One", child: "inside" }] },
      text("insideText", "Inside"), { id: "inside", component: "Button", child: "insideText", action: event("x") },
    ]);
    expect(choicesOf(s)).toEqual([]);
  });

  test("a surface with nothing to choose, or a cycle, gives none", () => {
    expect(choicesOf(surfaceOf([text("root", "Just text")]))).toEqual([]);
    expect(choicesOf(surfaceOf([{ id: "root", component: "Column", children: ["root"] }]))).toEqual([]);
    expect(choicesOf(new Surface("empty"))).toEqual([]);
  });

  test("a quick question with options is option buttons, one per option", () => {
    const s = fromQuestions([{ question: "Which database?", options: [{ label: "MySQL" }, { label: "Postgres", description: "Fast" }] }]);
    const choices = choicesOf(s);
    expect(choices.map((c) => [c.kind, c.label])).toEqual([["button", "MySQL"], ["button", "Postgres"]]);
  });

  test("a form is the options of its first unanswered picker, then Send Answers", () => {
    const s = fromQuestions([
      { question: "Which steps?", multiSelect: true, options: [{ label: "A" }, { label: "B" }] },
      { question: "Which environment?", options: [{ label: "Prod" }, { label: "Staging" }] },
    ]);
    const first = choicesOf(s);
    expect(first.map((c) => [c.kind, c.label])).toEqual([["option", "A"], ["option", "B"]]);
    // Once the first question has a value, the second picker is the current one.
    s.apply({ version: "1.0", updateDataModel: { surfaceId: "s", path: "/answers/0/selected", value: ["A"] } });
    expect(choicesOf(s).map((c) => c.label)).toEqual(["Prod", "Staging"]);
    // With every picker answered, the first again.
    s.apply({ version: "1.0", updateDataModel: { surfaceId: "s", path: "/answers/1/selected", value: ["Prod"] } });
    expect(choicesOf(s).map((c) => c.label)).toEqual(["A", "B"]);
  });

  test("a free-text question has Send only once there is an answer to send", () => {
    const s = fromQuestions([{ question: "What name?", options: [] }]);
    expect(choicesOf(s)).toEqual([]);
    s.apply({ version: "1.0", updateDataModel: { surfaceId: "s", path: "/answers/0/other", value: "Jota" } });
    expect(choicesOf(s).map((c) => [c.kind, c.label])).toEqual([["button", "Send"]]);
  });
});

describe("hintKey", () => {
  test("tells buttons and options of one component apart", () => {
    expect(hintKey("t1/s", "button", "ok", "/")).toBe("t1/s|ok@/");
    expect(hintKey("t1/s", "option", "p", "/", "a")).toBe("t1/s|p@/#a");
    expect(hintKey("t1/s", "option", "p", "/", "a")).not.toBe(hintKey("t1/s", "option", "p", "/", "b"));
    expect(hintKey("t1/s", "button", "row", "/items/0")).not.toBe(hintKey("t1/s", "button", "row", "/items/1"));
  });
});
