import { describe, expect, test } from "bun:test";
import { answersFrom, questionsToSurface, readQuestions } from "../src/ask-user-question.ts";
import { validateSurface } from "../src/validate.ts";

const single = readQuestions({ questions: [{ question: "Which database?", header: "Database", options: [{ label: "MySQL", description: "Already in use" }, { label: "Postgres" }] }] });
const multi = readQuestions({ questions: [
  { question: "Which steps?", multiSelect: true, options: [{ label: "A" }, { label: "B" }] },
  { question: "Which environment?", options: [{ label: "Prod" }, { label: "Staging" }] },
] });

describe("AskUserQuestion", () => {
  test("generated surfaces pass validation", () => {
    expect(validateSurface([questionsToSurface("s1", single)])).toEqual([]);
    expect(validateSurface([questionsToSurface("s2", multi)])).toEqual([]);
  });

  test("clicking an option submits the answer", () => {
    expect(answersFrom(single, "choose", { question: 0, label: "Postgres" }, {})).toEqual({ "Which database?": "Postgres" });
  });

  test("form joins multiple selections with commas and prefers free text for a single choice", () => {
    const answers = [{ selected: ["A", "B"], other: "" }, { selected: ["Prod"], other: "  Staging 2 " }];
    expect(answersFrom(multi, "submit", { answers }, {})).toEqual({ "Which steps?": "A, B", "Which environment?": "Staging 2" });
  });

  test("quick question accepts a free-text-only answer", () => {
    expect(answersFrom(single, "submit", { answers: [{ selected: [], other: "SQLite" }] }, {})).toEqual({ "Which database?": "SQLite" });
  });
});
