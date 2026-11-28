// Shared mod types for the editor and tsc (checkJs). Herdr does not load this file.
// Author: Jota Furtado. MIT license.

import type { Surface } from "./model.js";

export type JsonValue = string | number | boolean | null | JsonValue[] | JsonObject;
export interface JsonObject { [key: string]: JsonValue }

/** An incoming A2UI component. Only id and component are guaranteed. */
export interface Component extends JsonObject { id: string; component: string }

/** Dynamic value context with the surface, template item base path and item index. */
export interface EvalContext {
  surface: Surface;
  base?: string;
  index?: number;
  openUrl?: (url: string) => void;
}

/** A resolved ChildList child. */
export interface ChildRef { id: string; base: string; index: number }

/** An incoming agent-to-renderer message. Fields are optional until validated. */
export interface IncomingMessage {
  version?: string;
  createSurface?: { surfaceId?: string; catalogId?: string; sendDataModel?: boolean; dataModel?: JsonValue; components?: Component[] };
  updateComponents?: { surfaceId?: string; components?: Component[] };
  updateDataModel?: { surfaceId?: string; path?: string; value?: JsonValue };
  deleteSurface?: { surfaceId?: string };
  callRendererFunction?: RendererCall["call"];
  agentFunctionResponse?: FunctionResponse;
}

export type Color = import("gpui-kit").Color;
export type El = import("gpui-kit").NativeElement;
export type Cx = import("gpui-kit").Context;
export type AsyncCx = import("gpui-kit").AsyncContext;
export type ClickHandler = (event: import("gpui-kit").ClickEvent, cx: Cx) => void;

/** Named theme colors from Herdr's theme() in the format elements accept. */
export type Theme = Record<string, Color>;

type InputState = import("gpui-base").InputState;
type TextareaState = import("gpui-base").TextareaState;
type SliderState = import("gpui-base").SliderState;
type CalendarStateHandle = import("gpui-base").CalendarStateHandle;
type SliderValue = import("gpui-base").SliderValue;

/** Retained state to release when the surface is removed. */
export interface Releasable { release(): unknown }

export interface TextControl {
  kind: "text"; variant: string; state: InputState | TextareaState; states: Releasable[];
  focused: boolean; lastWritten: string | null; component: Component; ctx: EvalContext;
}
export interface SliderControl {
  kind: "slider"; state: SliderState; states: Releasable[]; min: number; max: number;
  lastWritten: SliderValue | null; live: SliderValue; component: Component; ctx: EvalContext;
}
export interface FilterControl {
  kind: "filter"; state: InputState; states: Releasable[]; query: string; focused: boolean; component?: Component; ctx?: EvalContext;
}
export interface DateTimeControl {
  kind: "datetime"; mode: "date" | "time" | "datetime"; state: InputState; calendar: CalendarStateHandle | null; states: Releasable[];
  focused: boolean; open: boolean; lastWritten: string | null; component: Component; ctx: EvalContext;
}
/** The comment box under a ChoicePicker. Its text goes back with the action, not into the data model. */
export interface CommentControl {
  kind: "comment"; state: TextareaState; states: Releasable[]; focused: boolean; component?: Component; ctx?: EvalContext;
}
export type ControlRecord = TextControl | SliderControl | FilterControl | DateTimeControl | CommentControl;

/** A panel surface with its CLI envelope, model and interaction state. */
export interface Entry {
  key: string;
  terminal: string;
  surfaceId: string;
  createdAt: number;
  applied: number;
  surface: Surface;
  status: "pending" | "sent";
  touched: Set<string>;
  local: Map<string, JsonValue>;
  showAllErrors: boolean;
  errors: string[];
  example: boolean;
  title?: string | null;
  agent?: string | null;
  source?: string;
  kind?: "ask" | "info" | "comment";
  kept?: boolean;
  sentAt?: number;
  /** The action that closed the card (herdr.dismiss, herdr.answerInTerminal, herdr.comment or the agent's event). */
  sentAs?: string;
  sending?: boolean;
  waitingCall?: string | null;
  /** The questions of a quick card or an AskUserQuestion surface, from the envelope. */
  quick?: import("./answers.js").Question[];
  /** The agent detached: the mod sends the answer to its terminal. */
  deliver?: boolean;
}

/** The panel operations the renderer requests. */
export interface Host {
  theme: Theme;
  controls: import("./render.js").Controls;
  toggles: Map<string, number | boolean>;
  /** The numbers the active card shows while the panel has the keyboard, by hintKey. Empty otherwise. */
  hints: Map<string, number>;
  dispatch(entry: Entry, c: Component, ctx: EvalContext, cx: Cx): void;
  changed(entry: Entry, cx: Cx): void;
  openUrl(url: string, cx: Cx): void;
  submitDefault(entry: Entry, cx: Cx): void;
}

export interface RenderFlags { inButton: boolean; disabled: boolean; modalTrigger?: boolean }

/** The envelope the CLI writes to inbox/<surfaceId>.json. */
export interface Envelope {
  protocol?: string;
  surfaceId?: string;
  terminal?: string;
  title?: string | null;
  agent?: string | null;
  source?: string;
  kind?: string;
  createdAt?: number;
  updatedAt?: number;
  answeredAt?: number;
  /** The questions of a quick card or an AskUserQuestion surface. The CLI turns the action into answers from them. */
  quick?: import("./answers.js").Question[];
  /** The agent ended its turn: the mod sends the answer to its terminal instead of leaving it for wait. */
  deliver?: string;
  messages?: IncomingMessage[];
}

/** A node from layouts/<nome>.json with only the fields the mod reads. */
export interface LayoutNode {
  id?: string;
  type?: string;
  hidden?: boolean;
  active?: string;
  size?: { px?: number; weight?: number };
  content?: { mod?: string; props?: Record<string, unknown> };
  children?: LayoutNode[];
}

/** Per-node state saved in layouts/.state/<nome>.json. */
export interface NodeState { hidden?: boolean; active?: string; size?: unknown }

export interface StackStep { stack: string; child: string; active: string | null }

/** The sidebar block location and the changes needed to show it. */
export interface SidebarBlock {
  child: string;
  stacks: StackStep[];
  hidden: string[];
  sized: { id: string; px: number } | null;
  showing: boolean;
}

/** The snapshot taken before opening the sidebar, used to restore it. */
export interface RestoreSnapshot {
  layout: string;
  child: string;
  stacks: { stack: string; active: string | null }[];
  hidden: string[];
  at: number;
}

/** An A2UI FunctionCall with { "@call": name, args }. */
export interface FunctionCall { "@call": string; args?: JsonObject }

/** The renderer-to-agent message for a user action. */
export interface ActionMessage {
  version: "1.0";
  action: {
    name: string; surfaceId: string; sourceComponentId: string; timestamp: string; context: JsonObject; userMessage?: string;
    /** Renderer metadata. Huddle sends the pickers' comments in extensions.herdr_comments. */
    metadata?: { extensions: JsonObject };
  };
}

/** An incoming callRendererFunction with the dataModel at the time it arrived. */
export interface RendererCall { call: { functionCallId: string; surfaceId?: string; callFunction: FunctionCall }; dataModel: JsonValue }

/** The agent's response to a callAgentFunction. */
export interface FunctionResponse { functionCallId: string; value?: JsonValue; error?: { code: string; message: string } }
