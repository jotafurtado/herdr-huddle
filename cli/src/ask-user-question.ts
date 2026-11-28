// Convert questions into an A2UI surface and the panel's answer back into answers.
// Claude Code's native AskUserQuestion prompt and the short format of herdr-huddle ask share
// this path: both put their questions in the envelope's quick field.
// Author: Jota Furtado. MIT license.
import { BASIC_CATALOG_ID, ValidationError, isQuickInput, parseMessages } from "./validate.ts";
import { type A2uiMessage, type JsonObject, type JsonValue, type Question, isObject } from "./types.ts";

export type { Question };
// The answer logic lives in the mod's folder, where the panel can import it too.
export { answersFrom, withComment } from "../../mods/huddle/answers.js";

export function readQuestions(input: unknown): Question[] {
  if (!isObject(input as JsonValue)) return [];
  const list = (input as JsonObject).questions;
  if (!Array.isArray(list)) return [];
  const out: Question[] = [];
  for (const q of list) {
    if (!isObject(q) || typeof q.question !== "string" || !Array.isArray(q.options)) continue;
    const options = q.options.filter(isObject).filter((o) => typeof o.label === "string").map((o) => ({
      label: o.label as string,
      description: typeof o.description === "string" ? o.description : undefined,
    }));
    out.push({ question: q.question, header: typeof q.header === "string" ? q.header : undefined, multiSelect: q.multiSelect === true, options });
  }
  return out;
}

const text = (id: string, value: JsonValue, variant?: "caption"): JsonObject => (variant ? { id, component: "Text", text: value, variant } : { id, component: "Text", text: value });
const path = (p: string): JsonObject => ({ "@path": p });
const call = (name: string, args: JsonObject): JsonObject => ({ "@call": name, args });

/**
 * A single-choice question uses clickable cards that submit immediately.
 * Multiple questions or a multiple-choice question use a form with a Send button.
 * Every question takes free text, as a comment on the chosen option or as the answer itself:
 * quick questions through the field next to Send, the form through the comment box the panel
 * adds under each ChoicePicker. With several questions, each one is numbered.
 * A single question without options is free text: the field is labeled Your Answer.
 */
export function questionsToSurface(surfaceId: string, questions: Question[]): A2uiMessage {
  const components: JsonObject[] = [];
  const rootChildren: string[] = [];
  const quick = questions.length === 1 && !questions[0]?.multiSelect;
  const answers: JsonObject[] = questions.map((): JsonObject => (quick ? { selected: [], other: "" } : { selected: [] }));

  questions.forEach((q, i) => {
    const children: string[] = [];
    // For a single question, the card title already displays the header.
    if (q.header && questions.length > 1) { components.push(text("q" + i + "-header", q.header.toUpperCase(), "caption")); children.push("q" + i + "-header"); }
    components.push(text("q" + i + "-text", questions.length > 1 ? i + 1 + ". " + q.question : q.question));
    children.push("q" + i + "-text");
    if (quick) {
      q.options.forEach((o, k) => {
        const label = "q" + i + "-o" + k;
        const parts = [label + "-label"];
        components.push(text(label + "-label", o.label));
        if (o.description) { components.push(text(label + "-desc", o.description, "caption")); parts.push(label + "-desc"); }
        components.push({ id: label + "-col", component: "Column", children: parts });
        components.push({ id: label, component: "Button", child: label + "-col", action: { event: { name: "choose", context: { question: i, label: o.label } } } });
        children.push(label);
      });
    } else {
      components.push({
        id: "q" + i + "-choice",
        component: "ChoicePicker",
        variant: q.multiSelect ? "multipleSelection" : "mutuallyExclusive",
        displayStyle: "checkbox",
        options: q.options.map((o) => ({ label: o.description ? o.label + "\n" + o.description : o.label, value: o.label })),
        value: path("/answers/" + i + "/selected"),
        "@checks": [{ condition: call("required", { value: path("/answers/" + i + "/selected") }), message: "Choose an option or write a comment." }],
      });
      children.push("q" + i + "-choice");
    }
    if (quick) {
      // Place the free-text field and Send button together below the single-choice options.
      // Without options the field is the answer itself.
      const label = q.options.length ? "Comment or Other Answer" : "Your Answer";
      const placeholder = q.options.length ? "Type first to add details to the option you pick" : "Type your answer";
      components.push({ id: "q" + i + "-other", component: "TextField", label, placeholder, variant: "shortText", value: path("/answers/" + i + "/other"), weight: 1 });
      components.push({ id: "q" + i + "-other-row", component: "Row", align: "end", children: ["q" + i + "-other", "submit"] });
      children.push("q" + i + "-other-row");
    }
    components.push({ id: "q" + i, component: "Column", children });
    if (i > 0) { components.push({ id: "q" + i + "-divider", component: "Divider" }); rootChildren.push("q" + i + "-divider"); }
    rootChildren.push("q" + i);
  });

  components.push(text("submit-label", quick ? "Send" : "Send Answers"));
  components.push({
    id: "submit",
    component: "Button",
    variant: "primary",
    child: "submit-label",
    action: { event: { name: "submit", context: { answers: path("/answers") } } },
    ...(quick ? { "@checks": [{ condition: call("required", { value: path("/answers/0/other") }), message: "Enter your answer." }] } : {}),
  });
  if (!quick) {
    components.push({ id: "actions", component: "Row", justify: "end", children: ["submit"] });
    rootChildren.push("actions");
  }
  components.push({ id: "root", component: "Column", children: rootChildren });

  return { version: "1.0", createSurface: { surfaceId, catalogId: BASIC_CATALOG_ID, components, dataModel: { answers } } };
}

/** The card title when the agent gives none: the header of a single question, or the count. */
export function defaultTitle(questions: Question[]): string {
  return questions.length === 1 ? (questions[0]?.header ?? "Question") : questions.length + " Questions";
}

const QUICK_KEYS = ["title", "questions"];
const QUESTION_KEYS = ["question", "header", "multiSelect", "options"];
const OPTION_KEYS = ["label", "description"];

const unknownKeys = (value: JsonObject, allowed: string[], where: string): string[] =>
  Object.keys(value).filter((k) => !allowed.includes(k)).map((k) => where + " has no property \"" + k + "\". Supported properties: " + allowed.join(", "));

/**
 * Validate the short format {title?, questions: [{question, header?, multiSelect?, options?}]} and
 * return the questions in the shape the envelope keeps. An option is a string or {label, description?}.
 * A single question may omit options and is then free text. With several, each needs two options.
 */
export function readQuick(input: unknown): { title: string | null; questions: Question[] } {
  const problems: string[] = [];
  if (!isObject(input as JsonValue)) throw new ValidationError(["Expected {title?, questions: [...]}."]);
  const root = input as JsonObject;
  problems.push(...unknownKeys(root, QUICK_KEYS, "The input"));
  if (root.title !== undefined && typeof root.title !== "string") problems.push("title must be a string");
  const list = root.questions;
  if (!Array.isArray(list) || list.length === 0) throw new ValidationError([...problems, "questions must be a non-empty array of {question, options?}."]);
  const questions: Question[] = [];
  const seen = new Set<string>();
  list.forEach((raw, i) => {
    const where = "questions[" + i + "]";
    if (!isObject(raw)) { problems.push(where + ": expected an object {question, options?}"); return; }
    problems.push(...unknownKeys(raw, QUESTION_KEYS, where));
    const text = typeof raw.question === "string" ? raw.question.trim() : "";
    if (!text) problems.push(where + ".question is required");
    else if (seen.has(text)) problems.push(where + ".question repeats an earlier question. Answers are keyed by the question text, so each one must be unique");
    seen.add(text);
    if (raw.header !== undefined && typeof raw.header !== "string") problems.push(where + ".header must be a string");
    if (raw.multiSelect !== undefined && typeof raw.multiSelect !== "boolean") problems.push(where + ".multiSelect must be true or false");
    if (raw.options !== undefined && !Array.isArray(raw.options)) problems.push(where + ".options must be an array of strings or {label, description?}");
    const options: Question["options"] = [];
    (Array.isArray(raw.options) ? raw.options : []).forEach((o, k) => {
      const at = where + ".options[" + k + "]";
      if (typeof o === "string") { if (o.trim()) options.push({ label: o.trim() }); else problems.push(at + " is empty"); return; }
      if (!isObject(o) || typeof o.label !== "string" || !o.label.trim()) { problems.push(at + ": use a string or {label, description?}"); return; }
      problems.push(...unknownKeys(o, OPTION_KEYS, at));
      if (o.description !== undefined && typeof o.description !== "string") problems.push(at + ".description must be a string");
      options.push({ label: o.label.trim(), ...(typeof o.description === "string" && o.description.trim() ? { description: o.description.trim() } : {}) });
    });
    if (new Set(options.map((o) => o.label)).size !== options.length) problems.push(where + ".options repeats a label. Each option needs its own label");
    const free = list.length === 1 && options.length === 0;
    if (!free && options.length < 2) problems.push(where + (list.length === 1 ? ".options needs at least two options, or omit options for a free-text answer" : ".options needs at least two options when asking several questions"));
    if (free && raw.multiSelect === true) problems.push(where + ".multiSelect needs options to choose from");
    const header = typeof raw.header === "string" && raw.header.trim() ? raw.header.trim() : undefined;
    questions.push({ question: text, ...(header ? { header } : {}), ...(raw.multiSelect === true ? { multiSelect: true } : {}), options });
  });
  if (problems.length) throw new ValidationError(problems);
  return { title: typeof root.title === "string" && root.title.trim() ? root.title.trim() : null, questions };
}

/** What ask renders: the messages, the title, and the questions when the input was the short format. */
export interface AskInput { messages: A2uiMessage[]; title: string | null; quick?: Question[] }

/** Build the surface for the short format. */
export function quickAsk(input: unknown, surfaceId: string): AskInput {
  const { title, questions } = readQuick(input);
  return { messages: [questionsToSurface(surfaceId, questions)], title: title ?? defaultTitle(questions), quick: questions };
}

/** Parse the input of ask: the short format, or anything parseMessages takes. */
export function parseAsk(text: string, fallbackSurfaceId: () => string): AskInput {
  let json: unknown;
  try { json = JSON.parse(text); } catch { json = undefined; }
  if (isQuickInput(json)) return quickAsk(json, "ask-" + fallbackSurfaceId());
  return parseMessages(text, fallbackSurfaceId);
}
