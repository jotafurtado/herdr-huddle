// Cards for Claude Code permission requests and plan approvals, and the decision each click stands for.
// Everything here is pure: no panel, no files, no clock. The hook builds a card, waits for the
// action, and asks decide() what to tell Claude Code. Anything decide() does not recognise is no
// decision at all, so Claude Code asks in the terminal.
// Author: Jota Furtado. MIT license.
import { HERDR_CATALOG_ID } from "./validate.ts";
import { type A2uiMessage, type AnswerAction, type JsonObject, type JsonValue, type WaitResult, isObject } from "./types.ts";

/** What the user reads to decide may not be cut short, so a request over this size gets no card. */
export const REVIEW_LIMIT = 6000;
export const PLAN_LIMIT = 12000;
const TOOL_NAME_LIMIT = 100;

/** Where Claude Code can save a suggestion. Anything else is not offered. */
const DESTINATIONS = ["session", "localSettings", "projectSettings", "userSettings", "cliArg"];

/** A permission suggestion Huddle may offer: an allow rule, or the acceptEdits mode. Nothing else. */
export interface UsableSuggestion {
  /** The suggestion exactly as Claude Code sent it. updatedPermissions echoes it back. */
  raw: JsonObject;
  /** The button text. */
  label: "Always Allow" | "Allow and Switch to acceptEdits";
  /** What the button does, in a sentence for the line above the buttons. */
  caption: string;
  /** The rules the button would save, one per line, or null for a mode. Shown verbatim. */
  rules: string | null;
}

/** What the hook tells Claude Code: allow (with the input or permissions to apply) or deny with a message. */
export type Decision =
  | { behavior: "allow"; updatedInput?: JsonObject; updatedPermissions?: JsonObject[] }
  | { behavior: "deny"; message: string };

export interface PermissionCard {
  kind: "permission" | "plan";
  title: string;
  message: A2uiMessage;
  suggestion: UsableSuggestion | null;
  /** The tool_input as Claude Code sent it. Approving a plan hands it back. */
  toolInput: JsonObject;
}

/** The output the hook prints for a decision. */
export const hookOutput = (decision: Decision): JsonObject => ({ hookSpecificOutput: { hookEventName: "PermissionRequest", decision } });

/** mcp__server__tool reads as "server: tool". */
export function toolLabel(tool: string): string {
  const match = /^mcp__(.+?)__(.+)$/.exec(tool);
  return match ? match[1] + ": " + match[2] : tool;
}

const str = (value: unknown): value is string => typeof value === "string";

/** The first suggestion that is an allow rule or the acceptEdits mode, or null. Every other kind and mode is skipped. */
export function usableSuggestion(suggestions: unknown): UsableSuggestion | null {
  if (!Array.isArray(suggestions)) return null;
  for (const item of suggestions) {
    if (!isObject(item as JsonValue)) continue;
    const s = item as JsonObject;
    if (!str(s.destination) || !DESTINATIONS.includes(s.destination)) continue;
    if (s.type === "setMode" && s.mode === "acceptEdits") {
      return { raw: s, label: "Allow and Switch to acceptEdits", caption: "Allow and Switch to acceptEdits changes the mode to acceptEdits. Saved to " + s.destination + ".", rules: null };
    }
    if (s.type === "addRules" && s.behavior === "allow" && Array.isArray(s.rules) && s.rules.length > 0) {
      const rules: string[] = [];
      for (const rule of s.rules) {
        if (!isObject(rule) || !str(rule.toolName) || !rule.toolName || (rule.ruleContent !== undefined && !str(rule.ruleContent))) { rules.length = 0; break; }
        rules.push(rule.toolName + (str(rule.ruleContent) && rule.ruleContent ? "(" + rule.ruleContent + ")" : ""));
      }
      const text = rules.join("\n");
      if (rules.length === 0 || text.length > REVIEW_LIMIT) continue;
      return { raw: s, label: "Always Allow", caption: "Always Allow saves " + (rules.length > 1 ? "these rules" : "this rule") + " to " + s.destination + ".", rules: text };
    }
  }
  return null;
}

const text = (id: string, value: string, variant?: "caption"): JsonObject => (variant ? { id, component: "Text", text: value, variant } : { id, component: "Text", text: value });
const bound = (path: string): JsonObject => ({ "@path": path });
const code = (id: string, value: string, title: string, language?: string): JsonObject => ({ id, component: "Code", code: value, title, ...(language ? { language } : {}) });

/**
 * A button with a text label. The reason or feedback typed in the field rides along in the context.
 * keyed false takes the button out of the number keys.
 */
function button(components: JsonObject[], id: string, label: string, field: string, primary: boolean, keyed = true): void {
  components.push(text(id + "-label", label));
  components.push({
    id,
    component: "Button",
    ...(primary ? { variant: "primary" } : {}),
    // herdr_key false keeps the button off the number keys: a click is the only way to press it.
    ...(keyed ? {} : { "@metadata": { extensions: { herdr_key: false } } }),
    child: id + "-label",
    action: { event: { name: id, context: { [field]: bound("/" + field) } } },
  });
}

/** A piece of what the user reviews: a block of code under a short title. */
interface Piece { title: string; code: string; language?: string }

interface Review { notes: string[]; pieces: Piece[] }

const LANGUAGES: Record<string, string> = { ts: "ts", tsx: "tsx", js: "js", jsx: "jsx", mjs: "js", json: "json", php: "php", py: "python", go: "go", rs: "rust", sh: "bash", md: "markdown", css: "css", html: "html", sql: "sql", yml: "yaml", yaml: "yaml", vue: "vue", rb: "ruby", java: "java", swift: "swift" };

function languageOf(path: string): string | undefined {
  const ext = /\.([A-Za-z0-9]+)$/.exec(path)?.[1]?.toLowerCase();
  return ext ? LANGUAGES[ext] : undefined;
}

/** The tool input as JSON, which is what the user reads for a tool Huddle has no special view of. */
const asJson = (input: JsonObject): Review => ({ notes: [], pieces: [{ title: "Input", code: JSON.stringify(input, null, 2), language: "json" }] });

/**
 * What to show for a tool: the command for Bash, the path and the text that changes for the edit
 * tools, and the whole input as JSON for the rest, and for an input that does not have the shape
 * the tool normally has. Every piece is shown in full.
 */
function reviewOf(tool: string, input: JsonObject): Review {
  if (tool === "Bash" && str(input.command)) {
    return { notes: input.dangerouslyDisableSandbox === true ? ["This command runs outside the sandbox."] : [], pieces: [{ title: "Command", code: input.command, language: "bash" }] };
  }
  if (tool === "Edit" && str(input.file_path) && str(input.old_string) && str(input.new_string)) {
    return {
      notes: input.replace_all === true ? ["Replaces every occurrence."] : [],
      pieces: [{ title: "File", code: input.file_path }, { title: "Remove", code: input.old_string, language: languageOf(input.file_path) }, { title: "Add", code: input.new_string, language: languageOf(input.file_path) }],
    };
  }
  if (tool === "Write" && str(input.file_path) && str(input.content)) {
    return { notes: [], pieces: [{ title: "File", code: input.file_path }, { title: "Content", code: input.content, language: languageOf(input.file_path) }] };
  }
  if (tool === "MultiEdit" && str(input.file_path) && Array.isArray(input.edits) && input.edits.length > 0) {
    const language = languageOf(input.file_path);
    const pieces: Piece[] = [{ title: "File", code: input.file_path }];
    for (const [i, edit] of input.edits.entries()) {
      if (!isObject(edit) || !str(edit.old_string) || !str(edit.new_string)) return asJson(input);
      pieces.push({ title: "Remove " + (i + 1), code: edit.old_string, language }, { title: "Add " + (i + 1), code: edit.new_string, language });
    }
    return { notes: [], pieces };
  }
  if (tool === "NotebookEdit" && str(input.notebook_path) && str(input.new_source)) {
    const mode = str(input.edit_mode) ? input.edit_mode : "replace";
    return { notes: ["Mode: " + mode + (str(input.cell_id) ? ", cell " + input.cell_id : "") + (str(input.cell_type) ? ", " + input.cell_type : "") + "."], pieces: [{ title: "Notebook", code: input.notebook_path }, { title: "New Source", code: input.new_source }] };
  }
  return asJson(input);
}

/**
 * The card for a permission request: the command or edit to review, an optional reason, and the
 * buttons Deny, a suggestion when Claude Code sent a usable one, and Allow. The suggestion saves a
 * permanent rule, so only a click presses it, never a number key. Null when there is
 * nothing safe to show: no tool name, no input, or more to review than REVIEW_LIMIT characters.
 */
export function permissionCard(surfaceId: string, tool: unknown, toolInput: unknown, suggestions: unknown): PermissionCard | null {
  if (!str(tool) || !tool || tool.length > TOOL_NAME_LIMIT || /\s/.test(tool) || tool === "AskUserQuestion" || tool === "ExitPlanMode") return null;
  if (!isObject(toolInput as JsonValue)) return null;
  const input = toolInput as JsonObject;
  const description = str(input.description) && input.description.trim() ? input.description.trim() : null;
  const review = reviewOf(tool, input);
  const size = (description?.length ?? 0) + review.pieces.reduce((n, p) => n + p.code.length, 0);
  if (size > REVIEW_LIMIT) return null;
  const suggestion = usableSuggestion(suggestions);

  const components: JsonObject[] = [];
  const children: string[] = [];
  const add = (...items: JsonObject[]) => { for (const item of items) { components.push(item); children.push(String(item.id)); } };
  if (description) add(text("description", description));
  review.notes.forEach((note, i) => add(text("note-" + i, note, "caption")));
  review.pieces.forEach((p, i) => add(code("code-" + i, p.code, p.title, p.language)));
  add({ id: "reason", component: "TextField", label: "Reason (optional)", placeholder: "Tell Claude why, or what to do instead", variant: "longText", value: bound("/reason") });
  if (suggestion) {
    add(text("suggestion-caption", suggestion.caption, "caption"));
    if (suggestion.rules) add(code("suggestion-rules", suggestion.rules, "Rule"));
  }
  const buttons: string[] = [];
  button(components, "deny", "Deny", "reason", false); buttons.push("deny");
  if (suggestion) { button(components, "suggestion", suggestion.label, "reason", false, false); buttons.push("suggestion"); }
  button(components, "allow", "Allow", "reason", true); buttons.push("allow");
  add({ id: "actions", component: "Row", justify: "end", children: buttons });
  components.push({ id: "root", component: "Column", children });

  return {
    kind: "permission",
    title: "Allow " + toolLabel(tool) + "?",
    message: { version: "1.0", createSurface: { surfaceId, catalogId: HERDR_CATALOG_ID, sendDataModel: false, components, dataModel: { reason: "" } } },
    suggestion,
    toolInput: input,
  };
}

/** The card for ExitPlanMode: the plan, the file it came from, optional feedback, Keep Planning and Approve Plan. */
export function planCard(surfaceId: string, toolInput: unknown): PermissionCard | null {
  if (!isObject(toolInput as JsonValue)) return null;
  const input = toolInput as JsonObject;
  if (!str(input.plan) || !input.plan.trim() || input.plan.length > PLAN_LIMIT) return null;

  const components: JsonObject[] = [];
  const children: string[] = [];
  const add = (...items: JsonObject[]) => { for (const item of items) { components.push(item); children.push(String(item.id)); } };
  add(text("plan", input.plan));
  if (str(input.planFilePath) && input.planFilePath) add(text("plan-path", input.planFilePath, "caption"));
  add({ id: "feedback", component: "TextField", label: "Feedback (optional)", placeholder: "What should change before you approve?", variant: "longText", value: bound("/feedback") });
  button(components, "keep", "Keep Planning", "feedback", false);
  button(components, "approve", "Approve Plan", "feedback", true);
  add({ id: "actions", component: "Row", justify: "end", children: ["keep", "approve"] });
  components.push({ id: "root", component: "Column", children });

  return {
    kind: "plan",
    title: "Review Plan",
    message: { version: "1.0", createSurface: { surfaceId, catalogId: HERDR_CATALOG_ID, sendDataModel: false, components, dataModel: { feedback: "" } } },
    suggestion: null,
    toolInput: input,
  };
}

/** What the user typed in the card's field, trimmed, or "". */
function typed(action: AnswerAction, field: string): string {
  const value = action.context[field];
  return str(value) ? value.trim() : "";
}

/**
 * The decision a click stands for, or null for anything else: the action must be one of the card's
 * own buttons. Allow comes only from Allow, the suggestion button or Approve Plan, and deny only
 * from Deny or Keep Planning.
 */
export function decide(card: PermissionCard, action: AnswerAction): Decision | null {
  if (card.kind === "plan") {
    if (action.name === "approve") return { behavior: "allow", updatedInput: card.toolInput };
    if (action.name === "keep") {
      const feedback = typed(action, "feedback");
      return { behavior: "deny", message: "The user wants to keep planning." + (feedback ? "\n\nFeedback: " + feedback : "") };
    }
    return null;
  }
  if (action.name === "allow") return { behavior: "allow" };
  if (action.name === "suggestion" && card.suggestion) return { behavior: "allow", updatedPermissions: [card.suggestion.raw] };
  if (action.name === "deny") {
    const reason = typed(action, "reason");
    return { behavior: "deny", message: reason ? "The user denied this request in Huddle. Reason: " + reason : "The user denied this request in Huddle." };
  }
  return null;
}

/**
 * The decision for how the wait ended. Only an answer that is an action decides: a timeout (pending), a
 * card that was closed or dismissed, Huddle switched off, a detach, a function call, and the answers of a
 * short-format card all end with no decision, whatever the card or the action name.
 */
export function decisionFor(card: PermissionCard, result: WaitResult | null): Decision | null {
  if (!result || result.status !== "answered" || !("action" in result)) return null;
  return decide(card, result.action);
}
