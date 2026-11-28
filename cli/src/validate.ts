// Validate A2UI v1.0 messages against the official basic catalog before writing.
// Include the path and reason in errors so the agent can fix them.
// Author: Jota Furtado. MIT license.
import catalog from "../../docs/spec/basic_catalog.json";
import herdrCatalog from "../../docs/spec/herdr_catalog.json";
import { type A2uiMessage, type JsonObject, type JsonValue, isObject } from "./types.ts";

export const BASIC_CATALOG_ID = "https://a2ui.org/specification/v1_0/catalogs/basic/catalog.json";
/** The panel's catalog extends the basic catalog with Table, Chart, Diagram, Code, Steps and Metric. */
export const HERDR_CATALOG_ID = "urn:herdr-huddle:catalog:herdr:v1";
const CATALOG_IDS = [BASIC_CATALOG_ID, HERDR_CATALOG_ID];
const MESSAGE_KINDS = ["createSurface", "updateComponents", "updateDataModel", "deleteSurface", "callRendererFunction", "agentFunctionResponse"] as const;
export const SURFACE_ID = /^[A-Za-z0-9_-]{1,80}$/;
/** A path through these segments would write to Object.prototype in the panel. */
const UNSAFE_PATH = /(^|\/)(__proto__|constructor|prototype)(\/|$)/;
const COMMON_PROPS = new Set(["id", "component", "@catalogId", "@accessibility", "@metadata", "@checks", "weight"]);

interface PropSpec { required: string[]; props: Map<string, string[] | null> }

function specsOf(source: { components: Record<string, unknown> }): Map<string, PropSpec> {
  const out = new Map<string, PropSpec>();
  for (const [name, schema] of Object.entries(source.components)) {
    const parts: unknown[] = isObject(schema as JsonValue) && Array.isArray((schema as { allOf?: unknown[] }).allOf) ? (schema as { allOf: unknown[] }).allOf : [schema];
    const props = new Map<string, string[] | null>();
    const required: string[] = [];
    for (const part of parts) {
      if (!isObject(part as JsonValue)) continue;
      const p = part as { properties?: Record<string, { enum?: string[] }>; required?: string[] };
      for (const [prop, spec] of Object.entries(p.properties ?? {})) props.set(prop, Array.isArray(spec.enum) ? spec.enum : null);
      for (const r of p.required ?? []) required.push(r);
    }
    out.set(name, { required: required.filter((r) => r !== "component"), props });
  }
  return out;
}

const BASIC = specsOf(catalog as { components: Record<string, unknown> });
const HERDR = specsOf(herdrCatalog as { components: Record<string, unknown> });

export const COMPONENT_NAMES = [...BASIC.keys()];
export const HERDR_COMPONENT_NAMES = [...HERDR.keys()];
export const FUNCTION_NAMES = Object.keys((catalog as { functions: Record<string, unknown> }).functions);

export class ValidationError extends Error {
  constructor(readonly problems: string[]) {
    super("Invalid A2UI messages:\n" + problems.map((p) => "  - " + p).join("\n"));
  }
}

/** Parse JSON, an array, JSONL or shorthand into v1.0 messages. */
export function parseMessages(text: string, fallbackSurfaceId: () => string): { messages: A2uiMessage[]; title: string | null } {
  const trimmed = text.trim();
  if (!trimmed) throw new ValidationError(["No messages received. Provide an input file or write to stdin."]);
  let parsed: unknown;
  try {
    parsed = JSON.parse(trimmed);
  } catch {
    try {
      parsed = trimmed.split("\n").filter((l) => l.trim()).map((l) => JSON.parse(l) as unknown);
    } catch (error) {
      throw new ValidationError(["Invalid JSON: " + (error instanceof Error ? error.message : String(error))]);
    }
  }
  return normalize(parsed, fallbackSurfaceId);
}

/** The short question format: {title?, questions: [...]}. Only ask takes it. */
export function isQuickInput(parsed: unknown): parsed is JsonObject {
  return isObject(parsed as JsonValue) && "questions" in (parsed as JsonObject) && !("components" in (parsed as JsonObject)) && !MESSAGE_KINDS.some((k) => k in (parsed as JsonObject));
}

export function normalize(parsed: unknown, fallbackSurfaceId: () => string): { messages: A2uiMessage[]; title: string | null } {
  let title: string | null = null;
  if (isQuickInput(parsed)) throw new ValidationError(["The short format {title?, questions: [...]} works only when asking. Use herdr-huddle ask, or send {components: [...]} here."]);
  // Shorthand { surfaceId?, title?, components, dataModel? } becomes a createSurface message.
  if (isObject(parsed as JsonValue) && Array.isArray((parsed as JsonObject).components) && !MESSAGE_KINDS.some((k) => k in (parsed as JsonObject))) {
    const short = parsed as JsonObject;
    title = typeof short.title === "string" ? short.title : null;
    // Select the herdr catalog when the surface uses one of its components or requests catalog: "herdr".
    const usesHerdr = short.catalog === "herdr" || (Array.isArray(short.components) && short.components.some((c) => isObject(c) && typeof c.component === "string" && HERDR.has(c.component)));
    const createSurface: JsonObject = {
      surfaceId: typeof short.surfaceId === "string" ? short.surfaceId : fallbackSurfaceId(),
      catalogId: usesHerdr ? HERDR_CATALOG_ID : BASIC_CATALOG_ID,
      components: short.components ?? [],
    };
    if (isObject(short.dataModel ?? null)) createSurface.dataModel = short.dataModel ?? {};
    if (typeof short.sendDataModel === "boolean") createSurface.sendDataModel = short.sendDataModel;
    return { messages: [{ version: "1.0", createSurface }], title };
  }
  let list: unknown[] = Array.isArray(parsed) ? parsed : [parsed];
  if (isObject(parsed as JsonValue) && Array.isArray((parsed as JsonObject).messages)) {
    const wrapper = parsed as JsonObject;
    title = typeof wrapper.title === "string" ? wrapper.title : null;
    list = wrapper.messages as unknown[];
  }
  const messages = list.map((m) => {
    if (isObject(m as JsonValue) && (m as JsonObject).version === undefined) return { ...(m as JsonObject), version: "1.0" } as A2uiMessage;
    return m as A2uiMessage;
  });
  return { messages, title };
}

export function surfaceIdOf(message: A2uiMessage): string | null {
  for (const kind of MESSAGE_KINDS) {
    const body = message[kind];
    if (isObject(body ?? null) && typeof (body as JsonObject).surfaceId === "string") return (body as JsonObject).surfaceId as string;
  }
  return null;
}

/** Validate a surface's full message sequence, including previous and new messages. */
export function validateSurface(all: A2uiMessage[], newFrom = 0): string[] {
  const problems: string[] = [];
  const components = new Map<string, JsonObject>();
  let herdr = false;
  all.forEach((message, i) => {
    const where = "message " + (i - newFrom + 1);
    const report = i >= newFrom;
    if (!isObject(message)) { if (report) problems.push(where + ": expected a JSON object"); return; }
    if (message.version !== "1.0") { if (report) problems.push(where + ": version must be \"1.0\""); return; }
    const kinds = MESSAGE_KINDS.filter((k) => k in message);
    if (kinds.length !== 1) { if (report) problems.push(where + ": use exactly one of these keys: " + MESSAGE_KINDS.join(", ")); return; }
    const kind = kinds[0] as (typeof MESSAGE_KINDS)[number];
    const body = message[kind];
    if (!isObject(body ?? null)) { if (report) problems.push(where + "." + kind + ": expected an object"); return; }
    const b = body as JsonObject;
    if (kind === "agentFunctionResponse") {
      if (report && typeof b.functionCallId !== "string") problems.push(where + ".agentFunctionResponse.functionCallId is required");
      if (report && !("value" in b) && !isObject(b.error ?? null)) problems.push(where + ".agentFunctionResponse: provide value or error {code, message}");
      return;
    }
    if (kind === "callRendererFunction") {
      const call = isObject(b.callFunction ?? null) ? (b.callFunction as JsonObject) : null;
      if (report && typeof b.functionCallId !== "string") problems.push(where + ".callRendererFunction.functionCallId is required");
      if (report && (!call || typeof call["@call"] !== "string" || !FUNCTION_NAMES.includes(call["@call"] as string))) problems.push(where + ".callRendererFunction.callFunction.@call must be one of: " + FUNCTION_NAMES.join(", "));
      if (report && call && call["@call"] === "openUrl") problems.push(where + ".callRendererFunction: openUrl needs a click from the user. Put it on a Button: {\"action\": {\"functionCall\": {\"@call\": \"openUrl\", \"args\": {\"url\": \"https://...\"}}}}");
      return;
    }
    if (typeof b.surfaceId === "string" && !SURFACE_ID.test(b.surfaceId) && report) problems.push(where + "." + kind + ".surfaceId \"" + b.surfaceId + "\": use up to 80 letters, digits, underscores, or hyphens");
    if (kind === "createSurface") {
      if (typeof b.surfaceId !== "string" || !b.surfaceId) problems.push(where + ".createSurface.surfaceId is required");
      if (b.catalogId !== undefined && !CATALOG_IDS.includes(String(b.catalogId)) && report) problems.push(where + ".createSurface.catalogId: use one of the supported catalogs: " + CATALOG_IDS.join(" or "));
      herdr = b.catalogId === HERDR_CATALOG_ID;
      if (b.dataModel !== undefined && !isObject(b.dataModel)) problems.push(where + ".createSurface.dataModel must be an object");
      if (b.components !== undefined) collect(b.components, where + ".createSurface.components", components, report ? problems : [], herdr);
    } else if (kind === "updateComponents") {
      collect(b.components ?? null, where + ".updateComponents.components", components, report ? problems : [], herdr);
    } else if (kind === "updateDataModel") {
      if (!("value" in b) && report) problems.push(where + ".updateDataModel.value is required. Use null to delete a value.");
      if (b.path !== undefined && (typeof b.path !== "string" || (b.path !== "" && !b.path.startsWith("/"))) && report) problems.push(where + ".updateDataModel.path must be a JSON Pointer such as /form/name");
      if (typeof b.path === "string" && UNSAFE_PATH.test(b.path) && report) problems.push(where + ".updateDataModel.path \"" + b.path + "\" is not allowed: __proto__, constructor and prototype cannot be path segments");
    }
  });
  if (components.size === 0) return problems;
  if (!components.has("root")) problems.push("Add a component with id \"root\". The surface renders from that component.");
  for (const [id, c] of components) checkReferences(id, c, components, problems);
  return problems;
}

function collect(list: JsonValue | undefined, where: string, into: Map<string, JsonObject>, problems: string[], herdr: boolean): void {
  if (!Array.isArray(list)) { problems.push(where + " must be an array"); return; }
  list.forEach((item, i) => {
    const at = where + "[" + i + "]";
    if (!isObject(item)) { problems.push(at + ": expected an object"); return; }
    if (typeof item.id !== "string" || !item.id) { problems.push(at + ".id is required"); return; }
    if (typeof item.component !== "string") { problems.push(at + " (" + item.id + ").component is required"); return; }
    const spec = BASIC.get(item.component) ?? (herdr ? HERDR.get(item.component) : undefined);
    if (!spec) {
      const hint = HERDR.has(item.component) ? " belongs to the herdr catalog. Use catalogId " + HERDR_CATALOG_ID + " in createSurface. Shorthand selects it automatically." : ". Use one of: " + [...COMPONENT_NAMES, ...HERDR_COMPONENT_NAMES].join(", ");
      problems.push(at + " (" + item.id + "): unknown component \"" + item.component + "\"" + hint);
      return;
    }
    for (const r of spec.required) if (!(r in item) && !(item.component === "Button" && r === "action")) problems.push(at + " (" + item.id + "): " + item.component + "." + r + " is required");
    for (const [prop, value] of Object.entries(item)) {
      if (COMMON_PROPS.has(prop)) continue;
      if (!spec.props.has(prop)) { problems.push(at + " (" + item.id + "): " + item.component + " has no property \"" + prop + "\". Supported properties: " + [...spec.props.keys()].filter((k) => k !== "component").join(", ")); continue; }
      const allowed = spec.props.get(prop);
      if (allowed && typeof value === "string" && !allowed.includes(value)) problems.push(at + " (" + item.id + "): " + item.component + "." + prop + " = \"" + value + "\" is invalid. Allowed values: " + allowed.join(", "));
      checkDynamic(value, at + " (" + item.id + ")." + prop, problems);
    }
    if (item.component === "Button") checkAction(item.action ?? null, at + " (" + item.id + ").action", problems);
    if (item.component === "Table" && Array.isArray(item.columns)) item.columns.forEach((col, ci) => {
      if (!isObject(col) || typeof col.label !== "string") { problems.push(at + " (" + item.id + ").columns[" + ci + "]: each column must be an object with label (a string) and key"); return; }
      // The renderer ignores any other value, so "right" would silently stay left aligned.
      if (col.align !== undefined && !["start", "center", "end"].includes(String(col.align))) problems.push(at + " (" + item.id + ").columns[" + ci + "].align = \"" + String(col.align) + "\" is invalid. Allowed values: start, center, end");
    });
    if (item.component === "Table" && item.columns !== undefined && !Array.isArray(item.columns)) problems.push(at + " (" + item.id + ").columns must be an array");
    into.set(item.id, item);
  });
}

function checkDynamic(value: JsonValue | undefined, where: string, problems: string[]): void {
  if (!isObject(value ?? null)) return;
  const v = value as JsonObject;
  if ("@path" in v && typeof v["@path"] !== "string") problems.push(where + ": @path must be a string such as /form/name");
  for (const key of ["@path", "path"]) {
    const p = v[key];
    if (typeof p === "string" && UNSAFE_PATH.test(p)) problems.push(where + ": path \"" + p + "\" is not allowed: __proto__, constructor and prototype cannot be path segments");
  }
  if ("@call" in v) {
    const name = v["@call"];
    if (typeof name !== "string" || (name !== "@index" && !FUNCTION_NAMES.includes(name))) problems.push(where + ": unknown function \"" + String(name) + "\". Use one of: " + FUNCTION_NAMES.join(", "));
  }
  if ("path" in v && !("@path" in v) && !("componentId" in v) && typeof v.path === "string") problems.push(where + ": to bind to the dataModel, use {\"@path\": \"" + v.path + "\"}");
}

function checkAction(action: JsonValue, where: string, problems: string[]): void {
  if (!isObject(action)) { problems.push(where + " is required. Use {\"event\": {\"name\": \"...\"}}"); return; }
  if (isObject(action.event ?? null)) {
    if (typeof (action.event as JsonObject).name !== "string") problems.push(where + ".event.name is required");
    return;
  }
  if (isObject(action.functionCall ?? null)) return;
  problems.push(where + ": use {\"event\": {\"name\": \"...\", \"context\": {...}}} or {\"functionCall\": {...}}");
}

function checkReferences(id: string, c: JsonObject, all: Map<string, JsonObject>, problems: string[]): void {
  const refs: string[] = [];
  const children = c.children;
  if (Array.isArray(children)) for (const r of children) if (typeof r === "string") refs.push(r);
  if (isObject(children ?? null) && typeof (children as JsonObject).componentId === "string") refs.push((children as JsonObject).componentId as string);
  for (const key of ["child", "trigger", "content"]) if (typeof c[key] === "string") refs.push(c[key] as string);
  if (Array.isArray(c.tabs)) for (const tab of c.tabs) if (isObject(tab) && typeof tab.child === "string") refs.push(tab.child);
  for (const ref of refs) if (!all.has(ref)) problems.push("Component \"" + id + "\" refers to \"" + ref + "\", which does not exist");
}
