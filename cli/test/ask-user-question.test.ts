import { describe, expect, test } from "bun:test";
import { answersFrom, defaultTitle, parseAsk, questionsToSurface, quickAsk, readQuestions, readQuick } from "../src/ask-user-question.ts";
import { ValidationError, validateSurface } from "../src/validate.ts";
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

describe("short format", () => {
  const problemsOf = (input: unknown): string => {
    try { readQuick(input); } catch (error) { return error instanceof ValidationError ? error.problems.join("\n") : String(error); }
    return "";
  };

  test("options are strings or {label, description}, and the result matches the envelope's quick", () => {
    const { title, questions } = readQuick({ title: "T", questions: [{ question: " Which? ", header: "H", multiSelect: true, options: [" A ", { label: "B", description: "second" }] }, { question: "Where?", options: ["X", "Y"] }] });
    expect(title).toBe("T");
    expect(questions).toEqual([
      { question: "Which?", header: "H", multiSelect: true, options: [{ label: "A" }, { label: "B", description: "second" }] },
      { question: "Where?", options: [{ label: "X" }, { label: "Y" }] },
    ]);
  });

  test("a single question may omit options and is then free text", () => {
    expect(readQuick({ questions: [{ question: "Name?" }] }).questions).toEqual([{ question: "Name?", options: [] }]);
    expect(readQuick({ questions: [{ question: "Name?", options: [] }] }).questions[0]?.options).toEqual([]);
  });

  test("several questions need two options each, a single one needs two or none", () => {
    expect(problemsOf({ questions: [{ question: "A?", options: ["x", "y"] }, { question: "B?" }] })).toContain("questions[1].options needs at least two options when asking several questions");
    expect(problemsOf({ questions: [{ question: "A?", options: ["x", "y"] }, { question: "B?", options: ["only"] }] })).toContain("questions[1].options needs at least two");
    expect(problemsOf({ questions: [{ question: "A?", options: ["only"] }] })).toContain("or omit options for a free-text answer");
  });

  test("refuses the shapes that would answer wrongly", () => {
    expect(problemsOf({ questions: [] })).toContain("non-empty array");
    expect(problemsOf({})).toContain("non-empty array");
    expect(problemsOf("text")).toContain("Expected {title?, questions");
    expect(problemsOf({ questions: [{ question: "" }] })).toContain("questions[0].question is required");
    expect(problemsOf({ questions: [{ question: "Q?", options: ["a", "a"] }] })).toContain("repeats a label");
    expect(problemsOf({ questions: [{ question: "Q?", options: ["a", "b"] }, { question: "Q?", options: ["a", "b"] }] })).toContain("repeats an earlier question");
    expect(problemsOf({ questions: [{ question: "Q?", multiSelect: true }] })).toContain("multiSelect needs options");
    expect(problemsOf({ questions: [{ question: "Q?", choices: ["a"] }] })).toContain("has no property \"choices\"");
    expect(problemsOf({ questions: [{ question: "Q?", options: [{ description: "no label" }, 3] }] })).toContain("use a string or {label, description?}");
    expect(problemsOf({ questions: [{ question: "Q?", options: "a,b" }] })).toContain("options must be an array");
    expect(problemsOf({ title: 3, questions: [{ question: "Q?" }] })).toContain("title must be a string");
  });

  test("quickAsk builds a valid surface, titled by the header or the count", () => {
    const one = quickAsk({ questions: [{ question: "Which?", header: "Pick", options: ["a", "b"] }] }, "ask-1");
    expect(validateSurface(one.messages)).toEqual([]);
    expect(one.title).toBe("Pick");
    expect(one.quick?.[0]?.question).toBe("Which?");
    expect(quickAsk({ title: "Mine", questions: [{ question: "Which?" }] }, "ask-2").title).toBe("Mine");
    expect(quickAsk({ questions: [{ question: "A?", options: ["x", "y"] }, { question: "B?", options: ["x", "y"] }] }, "ask-3").title).toBe("2 Questions");
    expect(defaultTitle([{ question: "Q?", options: [] }])).toBe("Question");
  });

  test("a free-text question has the Your Answer field and Send, and no option buttons", () => {
    const { messages } = quickAsk({ questions: [{ question: "Name?" }] }, "ask-4");
    expect(validateSurface(messages)).toEqual([]);
    const components = (messages[0]?.createSurface as JsonObject).components as JsonObject[];
    expect(components.filter((c) => c.component === "TextField").map((c) => c.label)).toEqual(["Your Answer"]);
    expect(components.filter((c) => c.component === "Button").map((c) => c.id)).toEqual(["submit"]);
    expect(components.find((c) => c.id === "submit-label")?.text).toBe("Send");
  });

  test("parseAsk reads the short format and anything else as before", () => {
    const quick = parseAsk(JSON.stringify({ questions: [{ question: "Q?", options: ["a", "b"] }] }), () => "x");
    expect(quick.quick?.length).toBe(1);
    expect((quick.messages[0]?.createSurface as JsonObject).surfaceId).toBe("ask-x");
    const custom = parseAsk(JSON.stringify({ title: "T", components: [{ id: "root", component: "Text", text: "hi" }] }), () => "y");
    expect(custom.quick).toBeUndefined();
    expect(custom.title).toBe("T");
    expect(() => parseAsk("", () => "z")).toThrow(ValidationError);
  });
});
