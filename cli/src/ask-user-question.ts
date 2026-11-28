// Convert Claude Code's native AskUserQuestion prompt into an A2UI surface
// and convert the panel's answer back into the format Claude Code expects.
// Author: Jota Furtado. MIT license.
import { BASIC_CATALOG_ID } from "./validate.ts";
import { type A2uiMessage, type JsonObject, type JsonValue, isObject } from "./types.ts";

export interface Question {
  question: string;
  header?: string;
  multiSelect?: boolean;
  options: { label: string; description?: string }[];
}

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
      components.push({ id: "q" + i + "-other", component: "TextField", label: "Comment or Other Answer", placeholder: "Type first to add details to the option you pick", variant: "shortText", value: path("/answers/" + i + "/other"), weight: 1 });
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

/** An answer with the user's comment after it, or the comment alone when no option was chosen. */
const withComment = (answer: string, comment: string): string => (answer && comment ? answer + ". Comment: " + comment : answer || comment);

/**
 * Build the question-to-answer map AskUserQuestion expects in answers.
 * comments holds the panel's comment boxes, keyed by picker id (q<i>-choice).
 */
export function answersFrom(questions: Question[], actionName: string, context: JsonObject, dataModel: JsonValue, comments: Record<string, string> = {}): Record<string, string> {
  const out: Record<string, string> = {};
  const fromContext = Array.isArray(context.answers) ? context.answers : null;
  const fromModel = isObject(dataModel) && Array.isArray(dataModel.answers) ? dataModel.answers : null;
  const list = fromContext ?? fromModel ?? [];
  if (actionName === "choose") {
    const i = typeof context.question === "number" ? context.question : 0;
    const q = questions[i];
    const a = list[i];
    // Text typed in the quick question's field before the click is a comment on the option.
    const note = isObject(a ?? null) && typeof (a as JsonObject).other === "string" ? ((a as JsonObject).other as string).trim() : "";
    if (q && typeof context.label === "string") out[q.question] = withComment(context.label, note);
    return out;
  }
  questions.forEach((q, i) => {
    const a = list[i];
    const selected = isObject(a ?? null) && Array.isArray((a as JsonObject).selected) ? ((a as JsonObject).selected as JsonValue[]).filter((s): s is string => typeof s === "string") : [];
    const other = isObject(a ?? null) && typeof (a as JsonObject).other === "string" ? ((a as JsonObject).other as string).trim() : "";
    const comment = comments["q" + i + "-choice"]?.trim() ?? "";
    // Return answers in option order, regardless of click order, to match the native picker.
    const rank = (label: string): number => { const at = q.options.findIndex((o) => o.label === label); return at < 0 ? q.options.length : at; };
    selected.sort((x, y) => rank(x) - rank(y));
    // The quick question's Send button sends the field as the answer itself.
    const answer = !selected.length && other ? other : withComment(selected.join(", "), comment);
    if (answer) out[q.question] = answer;
  });
  return out;
}
