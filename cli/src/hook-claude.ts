// Claude Code hook. It dispatches on hook_event_name:
// - PreToolUse for AskUserQuestion: show the questions in the A2UI panel and return the answers
//   in updatedInput.answers.
// - PermissionRequest: show a permission request or a plan (ExitPlanMode) as a card and return
//   the decision. AskUserQuestion is left to its PreToolUse hook.
// If Herdr is unavailable, the hook or the card kind is disabled, the content is too long to show
// whole, the wait times out or the card is dismissed, the hook says nothing and exits 0, so Claude
// Code asks in the terminal. A permission request is never allowed because something failed.
// Author: Jota Furtado. MIT license.
import { render, wait, close, newSurfaceId } from "./bridge.ts";
import { agentVisible, appRunning, currentTerminal, panelReady, panelVisible, readConfig } from "./herdr.ts";
import { defaultTitle, questionsToSurface, readQuestions } from "./ask-user-question.ts";
import { decisionFor, hookOutput, permissionCard, planCard, type PermissionCard } from "./permission.ts";
import { type A2uiMessage, type JsonObject, type JsonValue, type Question, type WaitResult, isObject } from "./types.ts";

const HOOK_WAIT_MS = 28 * 60 * 1000;
/** How long the hook waits. HUDDLE_HOOK_WAIT_MS shortens it, which is how the tests reach the timeout. */
function hookWaitMs(): number {
  const ms = Number(process.env.HUDDLE_HOOK_WAIT_MS);
  return Number.isFinite(ms) && ms > 0 ? ms : HOOK_WAIT_MS;
}
/** How long a panel has to show a sign of life before the question goes back to the terminal. */
const PANEL_READY_MS = 6000;

function output(value: JsonObject): void {
  process.stdout.write(JSON.stringify(value) + "\n");
}

/**
 * The terminal whose panel may show a card now, or null when the hook should stay out of it:
 * Herdr is not running, Huddle or its hook is off, nobody can see the card (the agent's tab is off
 * screen and the sidebar is not showing Huddle), or open is "none" and no panel is showing.
 */
async function panelTerminal(): Promise<string | null> {
  const terminal = currentTerminal();
  const config = readConfig();
  if (!terminal || !config.enabled || !config.hook || !(await appRunning())) return null;
  // With the agent's tab off screen, a standalone panel cannot render and Herdr would show the
  // agent as working. The sidebar lists the cards of every tab, so it counts when it shows Huddle.
  if (!(await agentVisible(terminal))) return null;
  // open: "none" never opens a panel, so use the panel only if one is already showing.
  if (config.open === "none" && !(await panelVisible(terminal))) return null;
  return terminal;
}

/**
 * Put a card in the panel and wait for the click. Null when nothing came of it: no panel drew it,
 * or the wait ended without an answer. The card is gone from the panel by then.
 */
async function askInPanel(terminal: string, surfaceId: string, messages: A2uiMessage[], title: string, quick?: Question[]): Promise<WaitResult | null> {
  await render(messages, { terminal, title, source: "hook", agent: "Claude Code", kind: "ask", owner: "hook", ...(quick ? { quick } : {}) });
  // With no panel to draw the card (the mod is not installed, the pane did not open, the layout
  // has no huddle block), waiting would hold Claude Code for nothing. Let it ask in the terminal.
  if (!(await panelReady(terminal, PANEL_READY_MS))) { await close(terminal, surfaceId, "hook"); return null; }

  const waitMs = hookWaitMs();
  const timer = setTimeout(() => { void close(terminal, surfaceId, "hook").finally(() => process.exit(0)); }, waitMs);
  const cancel = () => { void close(terminal, surfaceId, "hook").finally(() => process.exit(0)); };
  process.on("SIGTERM", cancel);
  process.on("SIGINT", cancel);
  process.on("SIGHUP", cancel);

  const result = await wait(terminal, surfaceId, waitMs, false, undefined, "hook");
  clearTimeout(timer);
  // An answer and a dismissal already took the card. Anything else leaves it in the panel.
  if (result.status !== "answered" && result.status !== "dismissed" && result.status !== "closed") await close(terminal, surfaceId, "hook");
  return result;
}

async function askUserQuestion(event: JsonObject): Promise<void> {
  if (!isObject(event.tool_input ?? null)) return;
  const terminal = await panelTerminal();
  if (!terminal) return;
  const toolInput = event.tool_input as JsonObject;
  const questions = readQuestions(toolInput);
  if (questions.length === 0) return;

  const surfaceId = "ask-" + newSurfaceId();
  const result = await askInPanel(terminal, surfaceId, [questionsToSurface(surfaceId, questions)], defaultTitle(questions), questions);
  if (!result) return;
  if (result.status === "dismissed" && result.reason === "dismiss") {
    output({ hookSpecificOutput: { hookEventName: "PreToolUse", permissionDecision: "deny", permissionDecisionReason: "The user dismissed the question in Huddle without answering. Do not repeat the question; continue with what you have or ask it differently." } });
    return;
  }
  // The envelope's quick questions make wait answer with answers keyed by question.
  if (result.status !== "answered" || !("answers" in result)) return;
  const answers = result.answers;
  // Leave partial answers to the native prompt so Claude Code can ask for missing answers.
  if (questions.some((q) => !answers[q.question])) return;
  output({ hookSpecificOutput: { hookEventName: "PreToolUse", permissionDecision: "allow", permissionDecisionReason: "Answered in Huddle.", updatedInput: { ...toolInput, answers } } });
}

/**
 * A permission request or a plan. The only output is a decision that follows from a click on one of
 * the card's own buttons. A dismissal, Answer in Terminal, a timeout and every other end print nothing.
 */
async function permissionRequest(event: JsonObject): Promise<void> {
  const tool = event.tool_name;
  // AskUserQuestion is answered by its PreToolUse hook.
  if (typeof tool !== "string" || tool === "AskUserQuestion") return;
  const isPlan = tool === "ExitPlanMode";
  const config = readConfig();
  if (isPlan ? !config.plans : !config.permissions) return;
  const surfaceId = (isPlan ? "plan-" : "perm-") + newSurfaceId();
  // A request with more to review than the card can show whole gets no card at all.
  const card: PermissionCard | null = isPlan ? planCard(surfaceId, event.tool_input) : permissionCard(surfaceId, tool, event.tool_input, event.permission_suggestions);
  if (!card) return;
  const terminal = await panelTerminal();
  if (!terminal) return;

  const result = await askInPanel(terminal, surfaceId, [card.message], card.title);
  const decision = decisionFor(card, result);
  if (decision) output(hookOutput(decision));
}

export async function runClaudeHook(stdin: string): Promise<void> {
  let input: unknown;
  try { input = JSON.parse(stdin); } catch { return; }
  if (!isObject(input as JsonValue)) return;
  const event = input as JsonObject;
  const name = event.hook_event_name;
  if (name === "PermissionRequest") return permissionRequest(event);
  // An older caller may leave the event name out of the AskUserQuestion payload.
  if ((name === "PreToolUse" || name === undefined) && event.tool_name === "AskUserQuestion") return askUserQuestion(event);
}
