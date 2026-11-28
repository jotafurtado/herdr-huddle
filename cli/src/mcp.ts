// MCP server (stdio) using the CLI bridge. Tools: huddle_ask, huddle_render,
// huddle_show, huddle_wait, huddle_detach, huddle_respond and huddle_close. JSON-RPC 2.0, one message per line.
// Author: Jota Furtado. MIT license.
import { render, wait, detach, close, newSurfaceId, isEnabled, askedResult, DISABLED_HINT } from "./bridge.ts";
import { currentTerminal, terminalState, staleTerminalHint } from "./herdr.ts";
import { normalize, ValidationError, COMPONENT_NAMES } from "./validate.ts";
import { quickAsk, type AskInput } from "./ask-user-question.ts";
import { type JsonObject, type JsonValue, isObject } from "./types.ts";
import { VERSION } from "./version.ts";

const DEFAULT_WAIT_S = 50;

/** A timeout in seconds from the agent. Anything but a positive number falls back to the default. */
export const seconds = (value: unknown, fallback = DEFAULT_WAIT_S): number => (typeof value === "number" && Number.isFinite(value) && value > 0 ? value : fallback);

const INSTRUCTIONS = "Huddle is a panel in Herdr. When you need a decision, confirmation, or information from the user, " +
  "call huddle_ask. The question appears beside the terminal and returns a structured answer. " +
  "For a plain question pass questions: [{question, options: [\"A\", \"B\"]}], or omit options for a free-text answer. " +
  "For anything richer pass a surface. " +
  "Pass async: true when you can do nothing more until the answer: the question goes to the panel, huddle_ask returns at once, and the answer reaches this terminal later as a message starting with [Huddle]. End your turn then. " +
  "Use huddle_show to pin an info card without asking: tables, charts, flow and sequence diagrams, steps, metrics, and code to copy. " +
  "Components (A2UI v1.0 basic catalog): " + COMPONENT_NAMES.join(", ") + ". If huddle_ask returns pending, call huddle_wait with the surfaceId, or huddle_detach to stop waiting and get the answer as a [Huddle] message.";

const MESSAGES_SCHEMA = {
  description: "An A2UI surface. Supply shorthand {title?, components: [...], dataModel?} with a component whose id is \"root\", or an array of A2UI v1.0 messages (createSurface, updateComponents, updateDataModel).",
  anyOf: [{ type: "object" }, { type: "array", items: { type: "object" } }],
};

const QUESTIONS_SCHEMA = {
  description: "The short form: questions to ask. Each is {question, header?, multiSelect?, options?}; an option is a string or {label, description?}. Question texts must be unique.",
  type: "array",
  items: {
    type: "object",
    properties: {
      question: { type: "string" },
      header: { type: "string", description: "Short label, used as the card title for a single question." },
      multiSelect: { type: "boolean" },
      options: { type: "array", items: { anyOf: [{ type: "string" }, { type: "object", properties: { label: { type: "string" }, description: { type: "string" } }, required: ["label"] }] } },
    },
    required: ["question"],
  },
};

const TOOLS = [
  {
    name: "huddle_ask",
    description: "Ask the user beside the agent in Herdr and wait for the answer. Pass exactly one of questions (the short form) or surface (a custom A2UI surface). " +
      "With questions, returns {status: answered, surfaceId, answers: {\"<question>\": \"<answer>\"}}. A single question may omit options and is then free text; several questions need two options each. " +
      "With surface, waits for the user to click a Button with an action.event and returns {status: answered, action: {name, context, userMessage?}, dataModel?, comments?}; comments maps a ChoicePicker id to the comment the user typed under it. " +
      "If it returns pending, call huddle_wait with the surfaceId, or huddle_detach to stop waiting. With async: true it returns {status: asked, surfaceId, hint} at once and the answer arrives later in the terminal as a message starting with [Huddle]; end your turn.",
    inputSchema: { type: "object", properties: { questions: QUESTIONS_SCHEMA, surface: MESSAGES_SCHEMA, title: { type: "string", description: "Short title displayed at the top of the card." }, timeoutSeconds: { type: "number", description: "Seconds to wait before returning pending. Defaults to 50." }, async: { type: "boolean", description: "Return at once and receive the answer later as a [Huddle] message in the terminal. End your turn after asking." } } },
  },
  {
    name: "huddle_render",
    description: "Render or update a surface and return immediately. To update it, send updateComponents or updateDataModel with the same surfaceId.",
    inputSchema: { type: "object", properties: { surface: MESSAGES_SCHEMA, title: { type: "string" } }, required: ["surface"] },
  },
  {
    name: "huddle_show",
    description: "Show an info card and return immediately. Use it for status, progress, tables, workflows, or summaries. The card stays until the user dismisses it or you call huddle_close. To update it, call huddle_render with the same surfaceId and send only the changed data with updateDataModel.",
    inputSchema: { type: "object", properties: { surface: MESSAGES_SCHEMA, title: { type: "string" } }, required: ["surface"] },
  },
  {
    name: "huddle_wait",
    description: "Wait for the user to act on an existing surface.",
    inputSchema: { type: "object", properties: { surfaceId: { type: "string" }, timeoutSeconds: { type: "number" }, keep: { type: "boolean", description: "Keep the surface in the panel after the user responds." } }, required: ["surfaceId"] },
  },
  {
    name: "huddle_detach",
    description: "Stop waiting for a question that returned pending. It stays in the panel, and the answer reaches this terminal later as a message starting with [Huddle]. If the user already answered, returns the answer as huddle_wait would. End your turn after it returns detached.",
    inputSchema: { type: "object", properties: { surfaceId: { type: "string" } }, required: ["surfaceId"] },
  },
  {
    name: "huddle_respond",
    description: "Reply to a function request from the panel after huddle_wait returns status call. Pass the result in value or provide error. To update the display first, call huddle_render with updateDataModel.",
    inputSchema: { type: "object", properties: { surfaceId: { type: "string" }, functionCallId: { type: "string" }, value: { description: "The function result." }, error: { type: "string", description: "Error message to send in place of value." } }, required: ["surfaceId", "functionCallId"] },
  },
  {
    name: "huddle_close",
    description: "Remove a surface from the panel.",
    inputSchema: { type: "object", properties: { surfaceId: { type: "string" } }, required: ["surfaceId"] },
  },
];

type Id = string | number | null;

function send(message: JsonObject): void {
  process.stdout.write(JSON.stringify(message) + "\n");
}

const result = (id: Id, value: JsonValue) => send({ jsonrpc: "2.0", id, result: value });
const failure = (id: Id, code: number, message: string) => send({ jsonrpc: "2.0", id, error: { code, message } });
export const toolText = (value: JsonValue, isError = false): JsonObject => ({ content: [{ type: "text", text: typeof value === "string" ? value : JSON.stringify(value) }], isError });

export async function callTool(name: string, args: JsonObject, signal: AbortSignal): Promise<JsonObject> {
  const terminal = currentTerminal();
  if (!terminal) return toolText("This agent is outside Herdr (HC_TERMINAL_ID is unset). Ask in the terminal.", true);
  try {
    if ((name === "huddle_ask" || name === "huddle_render" || name === "huddle_show") && !isEnabled()) return toolText({ status: "disabled", surfaceId: null, hint: DISABLED_HINT });
    if (name === "huddle_ask" || name === "huddle_render" || name === "huddle_show") {
      if ((await terminalState(terminal)) === "missing") return toolText(staleTerminalHint(terminal), true);
      const asks = name === "huddle_ask";
      if (asks && (args.surface !== undefined) === (args.questions !== undefined)) return toolText("Provide exactly one of questions or surface.", true);
      const parsed: AskInput = asks && args.questions !== undefined ? quickAsk({ questions: args.questions }, "ask-" + newSurfaceId()) : normalize(args.surface ?? null, newSurfaceId);
      const kind = name === "huddle_show" ? "info" : asks ? "ask" : undefined;
      const shown = await render(parsed.messages, { terminal, title: typeof args.title === "string" ? args.title : parsed.title, source: "mcp", agent: null, kind, quick: parsed.quick, deliver: asks && args.async === true });
      if (name === "huddle_show") return toolText({ status: "shown", surfaceId: shown.surfaceId });
      if (name === "huddle_render") return toolText({ status: "rendered", surfaceId: shown.surfaceId });
      if (args.async === true) return toolText(askedResult(shown.surfaceId) as unknown as JsonValue);
      return toolText(await wait(terminal, shown.surfaceId, seconds(args.timeoutSeconds) * 1000, false, signal) as unknown as JsonValue);
    }
    if (name === "huddle_detach") {
      if (typeof args.surfaceId !== "string") return toolText("surfaceId is required", true);
      return toolText(await detach(terminal, args.surfaceId) as unknown as JsonValue);
    }
    if (name === "huddle_wait") {
      if (typeof args.surfaceId !== "string") return toolText("surfaceId is required", true);
      return toolText(await wait(terminal, args.surfaceId, seconds(args.timeoutSeconds) * 1000, args.keep === true, signal) as unknown as JsonValue);
    }
    if (name === "huddle_respond") {
      if (typeof args.surfaceId !== "string" || typeof args.functionCallId !== "string") return toolText("surfaceId and functionCallId are required", true);
      const response: JsonObject = typeof args.error === "string" ? { functionCallId: args.functionCallId, error: { code: "agent_error", message: args.error } } : { functionCallId: args.functionCallId, value: args.value ?? null };
      await render([{ version: "1.0", agentFunctionResponse: response }], { terminal, title: null, source: "mcp", agent: null, surfaceId: args.surfaceId });
      return toolText({ status: "responded", surfaceId: args.surfaceId, functionCallId: args.functionCallId });
    }
    if (name === "huddle_close") {
      if (typeof args.surfaceId !== "string") return toolText("surfaceId is required", true);
      await close(terminal, args.surfaceId);
      return toolText({ status: "closed", surfaceId: args.surfaceId });
    }
    return toolText("Unknown tool: " + name, true);
  } catch (error) {
    return toolText(error instanceof ValidationError ? error.message : "Error: " + (error instanceof Error ? error.message : String(error)), true);
  }
}

const SUPPORTED_VERSIONS = ["2025-11-25", "2025-06-18", "2025-03-26", "2024-11-05"];
const inFlight = new Map<string, AbortController>();

async function handle(message: JsonObject): Promise<void> {
  const hasId = "id" in message;
  const id: Id = typeof message.id === "string" || typeof message.id === "number" ? message.id : null;
  if (message.jsonrpc !== "2.0" || typeof message.method !== "string" || (hasId && id === null && message.id !== null)) {
    if (hasId) failure(id, -32600, "Invalid JSON-RPC request");
    return;
  }
  const method = message.method;
  const params = isObject(message.params ?? null) ? (message.params as JsonObject) : {};
  if (!hasId) {
    // Only cancellation notifications require handling.
    if (method === "notifications/cancelled" && (typeof params.requestId === "string" || typeof params.requestId === "number")) {
      inFlight.get(String(params.requestId))?.abort();
    }
    return;
  }
  switch (method) {
    case "initialize":
      return result(id, {
        protocolVersion: typeof params.protocolVersion === "string" && SUPPORTED_VERSIONS.includes(params.protocolVersion) ? params.protocolVersion : (SUPPORTED_VERSIONS[0] as string),
        capabilities: { tools: {} },
        serverInfo: { name: "herdr-huddle", version: VERSION },
        instructions: INSTRUCTIONS,
      });
    case "ping": return result(id, {});
    case "tools/list": return result(id, { tools: TOOLS as unknown as JsonValue });
    case "tools/call": {
      const name = typeof params.name === "string" ? params.name : "";
      const args = isObject(params.arguments ?? null) ? (params.arguments as JsonObject) : {};
      const controller = new AbortController();
      inFlight.set(String(id), controller);
      try {
        const value = await callTool(name, args, controller.signal);
        if (!controller.signal.aborted) result(id, value);
      } finally {
        inFlight.delete(String(id));
      }
      return;
    }
    default: return failure(id, -32601, "Unsupported method: " + method);
  }
}

export async function runMcp(): Promise<void> {
  const decoder = new TextDecoder();
  let buffer = "";
  for await (const chunk of Bun.stdin.stream()) {
    buffer += decoder.decode(chunk, { stream: true });
    let newline = buffer.indexOf("\n");
    while (newline >= 0) {
      const line = buffer.slice(0, newline).trim();
      buffer = buffer.slice(newline + 1);
      newline = buffer.indexOf("\n");
      if (!line) continue;
      let message: unknown;
      try { message = JSON.parse(line); } catch { failure(null, -32700, "Invalid JSON"); continue; }
      if (isObject(message as JsonValue)) void handle(message as JsonObject);
      else failure(null, -32600, "Invalid JSON-RPC request");
    }
  }
}
