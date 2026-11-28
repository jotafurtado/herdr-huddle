import { describe, expect, test } from "bun:test";
import { answersFrom, questionsToSurface, readQuestions } from "../src/ask-user-question.ts";
import { validateSurface } from "../src/validate.ts";
import type { JsonObject } from "../src/types.ts";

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

  test("form joins multiple selections with commas", () => {
    const answers = [{ selected: ["A", "B"] }, { selected: ["Prod"] }];
    expect(answersFrom(multi, "submit", { answers }, {})).toEqual({ "Which steps?": "A, B", "Which environment?": "Prod" });
  });

  test("quick question accepts a free-text-only answer", () => {
    expect(answersFrom(single, "submit", { answers: [{ selected: [], other: "SQLite" }] }, {})).toEqual({ "Which database?": "SQLite" });
  });

  test("form appends the panel's comment to the chosen options, or uses it alone", () => {
    const answers = [{ selected: ["B", "A"] }, { selected: [] }];
    const comments = { "q0-choice": "run B first", "q1-choice": " Staging 2 " };
    expect(answersFrom(multi, "submit", { answers }, {}, comments)).toEqual({ "Which steps?": "A, B. Comment: run B first", "Which environment?": "Staging 2" });
  });

  test("text typed before clicking a quick option is a comment on it", () => {
    expect(answersFrom(single, "choose", { question: 0, label: "Postgres" }, { answers: [{ selected: [], other: "with replicas" }] })).toEqual({ "Which database?": "Postgres. Comment: with replicas" });
  });

  test("several questions are numbered, a single one is not", () => {
    const texts = (s: ReturnType<typeof questionsToSurface>) => ((s.createSurface as JsonObject).components as JsonObject[]).filter((c) => String(c.id).endsWith("-text")).map((c) => c.text);
    expect(texts(questionsToSurface("s5", multi))).toEqual(["1. Which steps?", "2. Which environment?"]);
    expect(texts(questionsToSurface("s6", single))).toEqual(["Which database?"]);
  });

  test("form leaves free text to the picker and keeps the field for quick questions", () => {
    const fields = (s: ReturnType<typeof questionsToSurface>) => ((s.createSurface as JsonObject).components as JsonObject[]).filter((c) => c.component === "TextField").map((c) => c.id);
    expect(fields(questionsToSurface("s3", multi))).toEqual([]);
    expect(fields(questionsToSurface("s4", single))).toEqual(["q0-other"]);
  });
});
