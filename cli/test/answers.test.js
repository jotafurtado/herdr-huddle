import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { answersFrom, cardLabel, commentsOf, deliveryText, hasObscuredField, historyRecord, withComment } from "../../mods/huddle/answers.js";

const single = [{ question: "Which database?", options: [{ label: "MySQL" }, { label: "Postgres" }] }];
const form = [
  { question: "Which steps?", multiSelect: true, options: [{ label: "A" }, { label: "B" }, { label: "C" }] },
  { question: "Which environment?", options: [{ label: "Prod" }, { label: "Staging" }] },
];

describe("answers.js", () => {
  test("has no imports, so the CLI and the mod can both load it", () => {
    const source = readFileSync(new URL("../../mods/huddle/answers.js", import.meta.url), "utf8");
    expect(source).not.toMatch(/^\s*import\s/m);
    expect(source).not.toMatch(/\bfrom\s+["']/);
  });

  test("withComment joins an answer and a comment, or returns whichever there is", () => {
    expect(withComment("A", "why")).toBe("A. Comment: why");
    expect(withComment("A", "")).toBe("A");
    expect(withComment("", "why")).toBe("why");
    expect(withComment("", "")).toBe("");
  });

  test("a click on a quick option answers with its label", () => {
    expect(answersFrom(single, "choose", { question: 0, label: "Postgres" }, {})).toEqual({ "Which database?": "Postgres" });
  });

  test("text typed before the click comes from the data model and becomes a comment", () => {
    expect(answersFrom(single, "choose", { question: 0, label: "Postgres" }, { answers: [{ selected: [], other: " with replicas " }] })).toEqual({ "Which database?": "Postgres. Comment: with replicas" });
  });

  test("a click on a question that does not exist, or without a label, answers nothing", () => {
    expect(answersFrom(single, "choose", { question: 5, label: "x" }, {})).toEqual({});
    expect(answersFrom(single, "choose", { question: 0 }, {})).toEqual({});
  });

  test("the form lists the selections in option order, whatever the click order", () => {
    const context = { answers: [{ selected: ["C", "A"] }, { selected: ["Prod"] }] };
    expect(answersFrom(form, "submit", context, {})).toEqual({ "Which steps?": "A, C", "Which environment?": "Prod" });
  });

  test("the form's comments are keyed by picker id and go after the selection, or stand alone", () => {
    const context = { answers: [{ selected: ["B"] }, { selected: [] }] };
    const comments = { "q0-choice": "run it first", "q1-choice": " Staging 2 " };
    expect(answersFrom(form, "submit", context, {}, comments)).toEqual({ "Which steps?": "B. Comment: run it first", "Which environment?": "Staging 2" });
  });

  test("a quick question's Send button sends the field as the answer, a free-text question included", () => {
    expect(answersFrom(single, "submit", { answers: [{ selected: [], other: "SQLite" }] }, {})).toEqual({ "Which database?": "SQLite" });
    const free = [{ question: "Name?", options: [] }];
    expect(answersFrom(free, "submit", { answers: [{ selected: [], other: " feat/login " }] }, {})).toEqual({ "Name?": "feat/login" });
  });

  test("the picks come from the data model when the action context has none", () => {
    expect(answersFrom(form, "submit", {}, { answers: [{ selected: ["A"] }, { selected: ["Staging"] }] })).toEqual({ "Which steps?": "A", "Which environment?": "Staging" });
  });

  test("an unanswered question has no key, and junk in the picks is ignored", () => {
    expect(answersFrom(form, "submit", { answers: [{ selected: [1, null, "A"] }, "nonsense"] }, {})).toEqual({ "Which steps?": "A" });
    expect(answersFrom(form, "submit", {}, undefined)).toEqual({});
  });

  describe("deliveryText", () => {
    const card = { surfaceId: "s1", title: "Pick a database", quick: single };
    const action = (name, context = {}, extra = {}) => ({ name, context, ...extra });

    test("a quick card answers with the answers keyed by question", () => {
      const text = deliveryText(card, action("choose", { question: 0, label: "Postgres" }));
      expect(text).toBe('[Huddle] Answer to "Pick a database" (s1): {"answers":{"Which database?":"Postgres"}}');
    });

    test("a quick card folds the picker comments into the answers", () => {
      const text = deliveryText({ ...card, quick: form }, action("submit", { answers: [{ selected: ["B"] }, { selected: ["Prod"] }] }, { metadata: { extensions: { herdr_comments: { "q0-choice": " why " } } } }));
      expect(JSON.parse(text.slice(text.indexOf(": {") + 2))).toEqual({ answers: { "Which steps?": "B. Comment: why", "Which environment?": "Prod" } });
    });

    test("a custom surface answers with the action name, its context, the comments and the data model", () => {
      const text = deliveryText({ surfaceId: "s2", title: "Deploy" }, action("deploy", { env: "prod" }, { metadata: { extensions: { herdr_comments: { pick: "now" } } } }), { branch: "main" });
      expect(text).toBe('[Huddle] Answer to "Deploy" (s2): {"action":"deploy","context":{"env":"prod"},"comments":{"pick":"now"},"dataModel":{"branch":"main"}}');
    });

    test("leaves out comments when there are none and the data model when the reply has none", () => {
      expect(deliveryText({ surfaceId: "s2", title: "Deploy" }, action("deploy", { env: "prod" }))).toBe('[Huddle] Answer to "Deploy" (s2): {"action":"deploy","context":{"env":"prod"}}');
    });

    test("leaves out a data model above 4000 characters, whole, and keeps one right at the limit", () => {
      const at = { pad: "x".repeat(4000 - '{"pad":""}'.length) };
      expect(JSON.stringify(at).length).toBe(4000);
      expect(JSON.parse(deliveryText({ surfaceId: "s" }, action("go"), at).split(": ").slice(1).join(": ")).dataModel).toEqual(at);
      const over = { pad: "x".repeat(4001 - '{"pad":""}'.length) };
      expect(deliveryText({ surfaceId: "s" }, action("go"), over)).toBe('[Huddle] Answer to "s" (s): {"action":"go","context":{}}');
    });

    test("a dismissal tells the agent not to ask again", () => {
      expect(deliveryText(card, action("herdr.dismiss"))).toBe('[Huddle] The user dismissed "Pick a database" (s1) without answering. Do not ask it again; continue with what you have.');
    });

    test("answering in the terminal asks the agent to ask there", () => {
      expect(deliveryText(card, action("herdr.answerInTerminal"))).toContain('wants to answer "Pick a database" (s1) in the terminal');
    });

    test("the message is one line even when the title and the answers have line breaks", () => {
      const text = deliveryText({ surfaceId: "s3", title: "Line one\n\nline two", quick: [{ question: "Q?", options: [] }] }, action("submit", { answers: [{ selected: [], other: "a\nb" }] }));
      expect(text).not.toMatch(/[\r\n]/);
      expect(text).toContain('"Line one line two"');
    });
  });

  describe("cardLabel", () => {
    test("collapses line breaks, cuts at 80 characters and falls back to the surface id", () => {
      expect(cardLabel({ surfaceId: "s", title: "a\r\nb\n c" })).toBe("a b c");
      expect(cardLabel({ surfaceId: "s", title: "x".repeat(200) })).toBe("x".repeat(80));
      expect(cardLabel({ surfaceId: "s", title: "  \n " })).toBe("s");
      expect(cardLabel({ surfaceId: "s", title: null })).toBe("s");
      expect(cardLabel({ surfaceId: "s" })).toBe("s");
    });
  });

  test("commentsOf keeps the non-empty comments, trimmed", () => {
    expect(commentsOf({ name: "x", metadata: { extensions: { herdr_comments: { a: " hi ", b: "  ", c: 3 } } } })).toEqual({ a: "hi" });
    expect(commentsOf({ name: "x" })).toEqual({});
  });

  test("hasObscuredField finds an obscured TextField and nothing else", () => {
    expect(hasObscuredField([{ component: "Text" }, { component: "TextField", variant: "obscured" }])).toBe(true);
    expect(hasObscuredField([{ component: "TextField", variant: "shortText" }, { component: "Text", variant: "obscured" }])).toBe(false);
    expect(hasObscuredField(new Map([["a", { component: "TextField", variant: "obscured" }]]).values())).toBe(true);
    expect(hasObscuredField([])).toBe(false);
  });

  describe("historyRecord", () => {
    const base = { surfaceId: "s1", terminal: "t1", agent: "Claude Code", title: "Deploy", kind: "ask", source: "cli", askedAt: 10, answeredAt: 20 };

    test("a custom answer keeps the action name and context, and the comments", () => {
      const record = historyRecord(base, { name: "deploy", context: { env: "prod" }, metadata: { extensions: { herdr_comments: { pick: "now" } } } });
      expect(record).toEqual({ v: 1, ...base, outcome: "answered", action: { name: "deploy", context: { env: "prod" } }, comments: { pick: "now" } });
    });

    test("a quick answer keeps the answers and no action", () => {
      const record = historyRecord({ ...base, quick: single }, { name: "choose", context: { question: 0, label: "MySQL" } });
      expect(record).toEqual({ v: 1, ...base, quick: undefined, outcome: "answered", answers: { "Which database?": "MySQL" } });
      expect(record).not.toHaveProperty("action");
    });

    test("a card that asked for a secret keeps no context, answers or comments", () => {
      const secret = { name: "save", context: { password: "hunter2" }, metadata: { extensions: { herdr_comments: { p: "note" } } } };
      const record = historyRecord({ ...base, redacted: true }, secret);
      expect(record).toEqual({ v: 1, ...base, outcome: "answered", redacted: true, action: { name: "save" } });
      expect(JSON.stringify(record)).not.toContain("hunter2");
      const quick = historyRecord({ ...base, redacted: true, quick: single }, { name: "choose", context: { question: 0, label: "MySQL" } });
      expect(quick).not.toHaveProperty("answers");
    });

    test("a dismissal and an answer in the terminal carry no action", () => {
      expect(historyRecord(base, { name: "herdr.dismiss", context: {} })).toEqual({ v: 1, ...base, outcome: "dismissed" });
      expect(historyRecord(base, { name: "herdr.answerInTerminal", context: {} })).toEqual({ v: 1, ...base, outcome: "answerInTerminal" });
    });

    test("a sent comment keeps the comment and the quote cut at 500 characters; a discarded one leaves nothing", () => {
      const comment = { ...base, kind: "comment", source: "comment", title: "Comment on Selection" };
      const record = historyRecord(comment, { name: "herdr.comment", context: { comment: " fix this " } }, { quote: "q".repeat(900), comment: "x" });
      expect(record).toMatchObject({ outcome: "comment", comment: "fix this", kind: "comment" });
      expect(record.quote).toBe("q".repeat(500));
      expect(historyRecord(comment, { name: "herdr.dismiss", context: {} })).toBeNull();
    });
  });
});
