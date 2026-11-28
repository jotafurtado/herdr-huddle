// Claude Code PreToolUse hook for AskUserQuestion. Show questions in the A2UI
// panel and return answers in updatedInput.answers. If Herdr is unavailable,
// the hook is disabled or the wait times out, return without an answer
// so Claude Code can prompt in the terminal.
// Author: Jota Furtado. MIT license.
import { render, wait, close, newSurfaceId } from "./bridge.ts";
import { agentOnScreen, appRunning, currentTerminal, panelReady, panelVisible, readConfig } from "./herdr.ts";
import { questionsToSurface, readQuestions, answersFrom } from "./ask-user-question.ts";
import { type JsonObject, type JsonValue, isObject } from "./types.ts";

const HOOK_WAIT_MS = 28 * 60 * 1000;
/** How long a panel has to show a sign of life before the question goes back to the terminal. */
const PANEL_READY_MS = 6000;

function output(value: JsonObject): void {
  process.stdout.write(JSON.stringify(value) + "\n");
}

export async function runClaudeHook(stdin: string): Promise<void> {
  let input: unknown;
  try { input = JSON.parse(stdin); } catch { return; }
  if (!isObject(input as JsonValue)) return;
  const event = input as JsonObject;
  if (event.tool_name !== "AskUserQuestion" || !isObject(event.tool_input ?? null)) return;
  const terminal = currentTerminal();
  const config = readConfig();
  if (!terminal || !config.enabled || !config.hook || !(await appRunning())) return;
  // With the agent's tab off-screen, a standalone panel cannot render and Herdr
  // would show the agent as working. Use the native prompt in that case.
  // The sidebar can receive a question from any tab, unlike the standalone panel.
  // A question in a background tab would be hidden in the sidebar while Herdr shows
  // the agent as working. The terminal prompt marks the agent as waiting for the user.
  if (!(await agentOnScreen(terminal))) return;
  // open: "none" never opens a panel, so use the panel only if one is already showing.
  if (config.open === "none" && !(await panelVisible(terminal))) return;
  const toolInput = event.tool_input as JsonObject;
  const questions = readQuestions(toolInput);
  if (questions.length === 0) return;

  const surfaceId = "ask-" + newSurfaceId();
  const title = questions.length === 1 ? (questions[0]?.header ?? "Question") : questions.length + " Questions";
  await render([questionsToSurface(surfaceId, questions)], { terminal, title, source: "hook", agent: "Claude Code" });
  // With no panel to draw the card (the mod is not installed, the pane did not open, the layout
  // has no huddle block), waiting would hold Claude Code for nothing. Let it ask in the terminal.
  if (!(await panelReady(terminal, PANEL_READY_MS))) { await close(terminal, surfaceId); return; }

  const timer = setTimeout(() => { void close(terminal, surfaceId).finally(() => process.exit(0)); }, HOOK_WAIT_MS);
  const cancel = () => { void close(terminal, surfaceId).finally(() => process.exit(0)); };
  process.on("SIGTERM", cancel);
  process.on("SIGINT", cancel);
  process.on("SIGHUP", cancel);

  const result = await wait(terminal, surfaceId, HOOK_WAIT_MS, false);
  clearTimeout(timer);
  if (result.status === "dismissed" && result.reason === "dismiss") {
    output({ hookSpecificOutput: { hookEventName: "PreToolUse", permissionDecision: "deny", permissionDecisionReason: "The user dismissed the question in Huddle without answering. Do not repeat the question; continue with what you have or ask it differently." } });
    return;
  }
  if (result.status !== "answered") return;
  const answers = answersFrom(questions, result.action.name, result.action.context, result.dataModel, result.comments);
  // Leave partial answers to the native prompt so Claude Code can ask for missing answers.
  if (questions.some((q) => !answers[q.question])) return;
  output({ hookSpecificOutput: { hookEventName: "PreToolUse", permissionDecision: "allow", permissionDecisionReason: "Answered in Huddle.", updatedInput: { ...toolInput, answers } } });
}
