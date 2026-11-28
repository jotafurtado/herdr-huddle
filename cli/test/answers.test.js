import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { answersFrom, withComment } from "../../mods/huddle/answers.js";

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
});
