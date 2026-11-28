// A2UI v1.0 protocol types for the CLI and envelope types shared with the mod.
// Author: Jota Furtado. MIT license.

import type { Question } from "../../mods/huddle/answers.js";

export type { Question };

export type JsonValue = string | number | boolean | null | JsonValue[] | { [key: string]: JsonValue };
export type JsonObject = { [key: string]: JsonValue };

export interface A2uiComponent extends JsonObject {
  id: string;
  component: string;
}

export type A2uiMessage = JsonObject & { version: "1.0" };

export interface ActionMessage {
  version: "1.0";
  action: {
    name: string;
    surfaceId: string;
    sourceComponentId: string;
    timestamp: string;
    context: JsonObject;
    userMessage?: string;
    /** Renderer metadata. Huddle sends the pickers' comments in extensions.herdr_comments. */
    metadata?: { extensions?: JsonObject };
  };
}

/** The envelope the CLI writes to inbox/<surfaceId>.json for the mod to render. */
export interface Envelope {
  protocol: "herdr-huddle/1";
  surfaceId: string;
  terminal: string;
  title: string | null;
  agent: string | null;
  source: "cli" | "mcp" | "hook";
  createdAt: number;
  updatedAt: number;
  answeredAt?: number;
  /** An ask surface waits for a user action and counts as pending. An info surface stays until the user or agent closes it. */
  kind?: "ask" | "info" | "comment";
  /** The questions of a quick card or an AskUserQuestion surface. wait turns the user's action into answers from them. */
  quick?: Question[];
  /** The agent ended its turn. The mod sends the answer to the agent's terminal as a message and wait no longer consumes it. */
  deliver?: "terminal";
  /** callAgentFunction requests delivered to the agent and still awaiting agentFunctionResponse. */
  pendingCalls?: string[];
  messages: A2uiMessage[];
}

/** An A2UI v1.0 renderer-to-agent request for a function the panel cannot run. */
export interface CallAgentFunctionMessage {
  version: "1.0";
  callAgentFunction: { surfaceId: string; functionCallId: string; callFunction: { "@call": string; args?: JsonObject } };
}

export interface FunctionResponse { functionCallId: string; value?: JsonValue; error?: { code: string; message: string } }

/** The panel's response to an agent callRendererFunction request. */
export interface RendererFunctionResponseMessage { version: "1.0"; rendererFunctionResponse: FunctionResponse }

/** A user action or function message written by the mod to outbox/<surfaceId>.<ms>.json. */
export interface Reply {
  surfaceId: string;
  createdAt: number;
  message: ActionMessage | CallAgentFunctionMessage | RendererFunctionResponseMessage;
  /** Absent when the surface was created with sendDataModel: false. */
  dataModel?: JsonValue;
}

/** The part of the user's action an agent needs. The ids and the timestamp stay in the outbox. */
export interface AnswerAction { name: string; context: JsonObject; userMessage?: string }

export type WaitResult =
  | { status: "answered"; surfaceId: string; action: AnswerAction; dataModel?: JsonValue; comments?: Record<string, string> }
  | { status: "answered"; surfaceId: string; answers: Record<string, string> }
  | { status: "dismissed"; surfaceId: string; reason: "dismiss" | "answerInTerminal" }
  | { status: "pending"; surfaceId: string; hint: string }
  | { status: "call"; surfaceId: string; functionCallId: string; call: { name: string; args: JsonObject }; dataModel?: JsonValue; hint: string }
  | { status: "functionResult"; surfaceId: string; functionCallId: string; value?: JsonValue; error?: { code: string; message: string } }
  | { status: "closed"; surfaceId: string }
  | { status: "detached"; surfaceId: string; hint: string }
  | { status: "disabled"; surfaceId: string | null; hint: string };

/** What ask --async returns: the question is in the panel and the answer comes to the terminal as a message. */
export interface AskedResult { status: "asked"; surfaceId: string; hint: string }

export const isObject =(value: unknown): value is JsonObject =>
  typeof value === "object" && value !== null && !Array.isArray(value);
