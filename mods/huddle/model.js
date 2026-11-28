// A2UI v1.0 surface model with components, a data model, bindings,
// basic catalog functions and validation. It runs independently of rendering
// and Herdr, so the same code works in the mod and in tests (node --test).
// Author: Jota Furtado. MIT license.

/** @typedef {import("./types").JsonValue} JsonValue */
/** @typedef {import("./types").JsonObject} JsonObject */
/** @typedef {import("./types").Component} Component */
/** @typedef {import("./types").EvalContext} EvalContext */
/** @typedef {import("./types").ChildRef} ChildRef */
/** @typedef {import("./types").RendererCall} RendererCall */
/** @typedef {import("./types").FunctionResponse} FunctionResponse */
/** @typedef {import("./types").ActionMessage} ActionMessage */
/** @typedef {import("./types").IncomingMessage} IncomingMessage */

export const BASIC_CATALOG_ID = "https://a2ui.org/specification/v1_0/catalogs/basic/catalog.json";

// ---------- JSON Pointer (RFC 6901) ----------

/** @param {string} path @returns {string[]} */
export function parsePointer(path) {
  if (path === "" || path === "/") return [];
  const body = path.startsWith("/") ? path.slice(1) : path;
  return body.split("/").map((t) => t.replace(/~1/g, "/").replace(/~0/g, "~"));
}

/** Path tokens that would reach Object.prototype instead of the surface's own data. */
const UNSAFE_TOKENS = new Set(["__proto__", "constructor", "prototype"]);
/** @param {unknown} path @returns {boolean} */
export const unsafePath = (path) => typeof path === "string" && parsePointer(path).some((t) => UNSAFE_TOKENS.has(t));
/** @param {object} node @param {string | number} key */
const own = (node, key) => Object.prototype.hasOwnProperty.call(node, key);

/**
 * The link as the system may open it, or null. Only what a browser or a mail client opens:
 * no file:, javascript: or app schemes.
 * @param {unknown} url @returns {string | null}
 */
export function safeUrl(url) {
  if (typeof url !== "string") return null;
  const text = url.trim();
  return /^(https?:\/\/|mailto:)\S+$/i.test(text) ? text : null;
}

/** @param {(string | number)[]} tokens @returns {string} */
export function formatPointer(tokens) {
  return "/" + tokens.map((t) => String(t).replace(/~/g, "~0").replace(/\//g, "~1")).join("/");
}

/**
 * Resolve an absolute path ("/a/b") or a relative path ("b") against a template item's base path.
 * @param {unknown} path @param {string} [base] @returns {string}
 */
export function resolvePath(path, base) {
  if (typeof path !== "string") return base ?? "/";
  if (path.startsWith("/")) return path;
  const baseTokens = base && base !== "/" ? parsePointer(base) : [];
  return formatPointer([...baseTokens, ...parsePointer(path)]);
}

/** @param {JsonValue | undefined} root @param {string} path @returns {JsonValue | undefined} */
export function getAt(root, path) {
  let node = root;
  for (const token of parsePointer(path)) {
    if (node === null || node === undefined || typeof node !== "object") return undefined;
    // Own properties only, so a path never reads what the object inherits.
    node = Array.isArray(node) ? node[Number(token)] : own(node, token) ? node[token] : undefined;
  }
  return node;
}

/**
 * Write value at path, creating objects and arrays along the way. A null value deletes the key. Return the new root.
 * @param {JsonValue} root @param {string} path @param {JsonValue} value @returns {JsonValue}
 */
export function setAt(root, path, value) {
  const tokens = parsePointer(path);
  if (tokens.length === 0) return value === null ? {} : value;
  const top = root && typeof root === "object" ? root : {};
  // A path through __proto__ would write to every object in the panel. Leave the model as it is.
  if (tokens.some((t) => UNSAFE_TOKENS.has(t))) return top;
  /** @type {Record<string | number, JsonValue>} */
  let node = /** @type {Record<string | number, JsonValue>} */ (top);
  for (let i = 0; i < tokens.length - 1; i++) {
    const key = Array.isArray(node) ? Number(tokens[i]) : tokens[i];
    let next = Array.isArray(node) || own(node, key) ? node[key] : undefined;
    if (next === null || next === undefined || typeof next !== "object") {
      next = /^\d+$/.test(tokens[i + 1]) ? [] : {};
      node[key] = next;
    }
    node = /** @type {Record<string | number, JsonValue>} */ (next);
  }
  const last = tokens[tokens.length - 1];
  if (Array.isArray(node)) {
    const index = last === "-" ? node.length : Number(last);
    if (value === null) node.splice(index, 1);
    else node[index] = value;
  } else if (value === null) {
    delete node[last];
  } else {
    node[last] = value;
  }
  return top;
}

/** @type {<T>(value: T) => T} */
export const clone = (value) => (value === undefined ? undefined : JSON.parse(JSON.stringify(value)));

// ---------- Surface ----------

export class Surface {
  /** @param {string} id */
  constructor(id) {
    this.id = id;
    this.catalogId = BASIC_CATALOG_ID;
    /** @type {Map<string, Component>} */
    this.components = new Map();
    /** @type {JsonValue} */
    this.dataModel = {};
    /** Whether replies carry the data model. Only an explicit false in createSurface turns it off. */
    this.sendDataModel = true;
    /** Pending callRendererFunction requests. @type {RendererCall[]} */
    this.rendererCalls = [];
    /** agentFunctionResponse indexed by functionCallId. @type {Map<string, FunctionResponse>} */
    this.agentResponses = new Map();
    this.revision = 0;
  }

  /**
   * Apply an agent-to-renderer message. Return null or an error description.
   * @param {IncomingMessage} message
   * @returns {string | null}
   */
  apply(message) {
    this.revision++;
    if (!message || typeof message !== "object") return "Invalid message";
    if (message.version !== undefined && message.version !== "1.0") return "Unsupported version: " + message.version;
    if (message.createSurface) {
      const m = message.createSurface;
      if (m.catalogId) this.catalogId = m.catalogId;
      // An absent flag keeps sending: the CLI in the installed plugin reads dataModel from every reply.
      this.sendDataModel = m.sendDataModel !== false;
      if (m.dataModel && typeof m.dataModel === "object") this.dataModel = clone(m.dataModel);
      if (Array.isArray(m.components)) this.putComponents(m.components);
      return null;
    }
    if (message.updateComponents) {
      if (!Array.isArray(message.updateComponents.components)) return "updateComponents requires a components array";
      this.putComponents(message.updateComponents.components);
      return null;
    }
    if (message.updateDataModel) {
      const m = message.updateDataModel;
      if (unsafePath(m.path)) return "updateDataModel path is not allowed: " + m.path;
      this.dataModel = setAt(this.dataModel, m.path ?? "/", m.value === undefined ? null : clone(m.value));
      return null;
    }
    if (message.deleteSurface) return null;
    if (message.callRendererFunction) { this.rendererCalls.push({ call: message.callRendererFunction, dataModel: clone(this.dataModel) }); return null; }
    if (message.agentFunctionResponse) {
      const r = message.agentFunctionResponse;
      this.agentResponses.set(String(r.functionCallId), r);
      return null;
    }
    return "Unknown message type";
  }

  /** @param {Component[]} list */
  putComponents(list) {
    for (const component of list) {
      if (component && typeof component.id === "string" && typeof component.component === "string") {
        this.components.set(component.id, component);
      }
    }
  }

  /** @param {unknown} path @param {string} [base] @returns {JsonValue | undefined} */
  get(path, base) { return getAt(this.dataModel, resolvePath(path, base)); }
  /** @param {unknown} path @param {string} base @param {JsonValue} value */
  set(path, base, value) { this.dataModel = setAt(this.dataModel, resolvePath(path, base), value); this.revision++; }
}

// ---------- Dynamic Value Evaluation ----------

/** @param {unknown} v @returns {v is { "@path": string }} */
export const isBinding = (v) => v !== null && typeof v === "object" && !Array.isArray(v) && typeof (/** @type {Record<string, unknown>} */ (v))["@path"] === "string";
/** @param {unknown} v @returns {v is { "@call": string; args?: JsonObject }} */
export const isCall = (v) => v !== null && typeof v === "object" && !Array.isArray(v) && typeof (/** @type {Record<string, unknown>} */ (v))["@call"] === "string";

/** @param {unknown} value @param {EvalContext} ctx @returns {unknown} */
export function evaluate(value, ctx) {
  if (isBinding(value)) return ctx.surface.get(value["@path"], ctx.base);
  if (isCall(value)) return callFunction(value["@call"], value.args ?? {}, ctx);
  return value;
}

/** @param {unknown} value @param {EvalContext} ctx @returns {string} */
export function evalString(value, ctx) {
  const v = evaluate(value, ctx);
  if (v === undefined || v === null) return "";
  return typeof v === "string" ? v : typeof v === "object" ? JSON.stringify(v) : String(v);
}

/** @param {unknown} v */
const truthy = (v) => (v && typeof v === "object" && "valid" in v ? Boolean(v.valid) : Boolean(v));

/** @param {unknown} value @param {EvalContext} ctx @returns {boolean} */
export function evalBool(value, ctx) {
  return truthy(evaluate(value, ctx));
}

/** @param {JsonObject} args @param {EvalContext} ctx @returns {Record<string, unknown>} */
function evalArgs(args, ctx) {
  /** @type {Record<string, unknown>} */
  const out = {};
  for (const [k, v] of Object.entries(args)) out[k] = Array.isArray(v) ? v.map((x) => evaluate(x, ctx)) : evaluate(v, ctx);
  return out;
}

/** @param {number} n */
const pad = (n) => String(n).padStart(2, "0");
const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const DAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

/** @param {unknown} value @param {unknown} pattern @returns {string} */
export function formatDate(value, pattern) {
  const date = value instanceof Date ? value : new Date(typeof value === "number" ? value : String(value ?? ""));
  if (Number.isNaN(date.getTime())) return String(value ?? "");
  const h = date.getHours();
  /** @type {Record<string, string>} */
  const table = {
    yyyy: String(date.getFullYear()), yy: String(date.getFullYear()).slice(-2),
    MMMM: MONTHS[date.getMonth()], MMM: MONTHS[date.getMonth()].slice(0, 3), MM: pad(date.getMonth() + 1), M: String(date.getMonth() + 1),
    dd: pad(date.getDate()), d: String(date.getDate()),
    EEEE: DAYS[date.getDay()], E: DAYS[date.getDay()].slice(0, 3),
    HH: pad(h), H: String(h), hh: pad(h % 12 || 12), h: String(h % 12 || 12),
    mm: pad(date.getMinutes()), ss: pad(date.getSeconds()), a: h < 12 ? "AM" : "PM",
  };
  return String(pattern ?? "").replace(/yyyy|yy|MMMM|MMM|MM|M|dd|d|EEEE|E|HH|H|hh|h|mm|ss|a|'[^']*'/g, (tok) =>
    tok.startsWith("'") ? tok.slice(1, -1) : table[tok] ?? tok);
}

/**
 * Number in US English format (1,234.56).
 * @param {unknown} value @param {unknown} [decimals] @param {unknown} [grouping] @returns {string}
 */
export function formatNumber(value, decimals, grouping = true) {
  const n = Number(value);
  if (value === null || value === undefined || value === "" || !Number.isFinite(n)) return String(value ?? "");
  const fixed = decimals === undefined || decimals === null ? String(Math.round(n * 1e6) / 1e6) : n.toFixed(Number(decimals));
  const [int, frac] = fixed.split(".");
  const sign = int.startsWith("-") ? "-" : "";
  const digits = sign ? int.slice(1) : int;
  const grouped = grouping === false ? digits : digits.replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  return sign + grouped + (frac ? "." + frac : "");
}

/** @type {Record<string, string>} */
const CURRENCY = { BRL: "R$", USD: "$", EUR: "€", GBP: "£", JPY: "¥" };

/**
 * Interpolate ${/path}, ${relative} and ${function(arg:value)} in formatString.
 * @param {unknown} template @param {EvalContext} ctx @returns {string}
 */
export function interpolate(template, ctx) {
  let out = "";
  let i = 0;
  const s = String(template ?? "");
  while (i < s.length) {
    if (s[i] === "\\" && s.startsWith("${", i + 1)) { out += "${"; i += 3; continue; }
    if (s.startsWith("${", i)) {
      let depth = 1, j = i + 2;
      while (j < s.length && depth > 0) {
        if (s.startsWith("${", j)) { depth++; j += 2; continue; }
        if (s[j] === "}") depth--;
        j++;
      }
      const v = evalExpr(s.slice(i + 2, j - 1).trim(), ctx);
      out += v === undefined || v === null ? "" : typeof v === "object" ? JSON.stringify(v) : String(v);
      i = j;
      continue;
    }
    out += s[i++];
  }
  return out;
}

/** @param {string} expr @param {EvalContext} ctx @returns {unknown} */
function evalExpr(expr, ctx) {
  const call = /^([A-Za-z_]\w*)\(([\s\S]*)\)$/.exec(expr);
  if (call) {
    /** @type {Record<string, unknown>} */
    const args = {};
    for (const part of splitArgs(call[2])) {
      const m = /^([A-Za-z_]\w*)\s*:\s*([\s\S]*)$/.exec(part.trim());
      if (m) args[m[1]] = literal(m[2].trim(), ctx);
    }
    return callFunction(call[1], args, ctx, true);
  }
  return ctx.surface.get(expr, ctx.base);
}

/** @param {string} text @returns {string[]} */
function splitArgs(text) {
  /** @type {string[]} */
  const parts = [];
  let depth = 0, quote = null, current = "";
  for (const ch of text) {
    if (quote) { current += ch; if (ch === quote) quote = null; continue; }
    if (ch === "'" || ch === '"') { quote = ch; current += ch; continue; }
    if (ch === "(" || ch === "{") depth++;
    if (ch === ")" || ch === "}") depth--;
    if (ch === "," && depth === 0) { parts.push(current); current = ""; continue; }
    current += ch;
  }
  if (current.trim()) parts.push(current);
  return parts;
}

/** @param {string} text @param {EvalContext} ctx @returns {unknown} */
function literal(text, ctx) {
  if (/^'[\s\S]*'$|^"[\s\S]*"$/.test(text)) return text.slice(1, -1);
  if (text.startsWith("${") && text.endsWith("}")) return evalExpr(text.slice(2, -1).trim(), ctx);
  if (/^-?\d+(\.\d+)?$/.test(text)) return Number(text);
  if (text === "true" || text === "false") return text === "true";
  return ctx.surface.get(text, ctx.base);
}

/** @param {unknown} ok */
const valid = (ok) => ({ valid: Boolean(ok) });
/** @param {unknown} v */
const isEmpty = (v) => v === undefined || v === null || v === false || (typeof v === "string" && v.trim() === "") || (Array.isArray(v) && v.length === 0);

/** preEvaluated marks arguments that were already evaluated, such as those in formatString expressions. */
/** Functions the panel runs locally. Other action.functionCall requests go to the agent via callAgentFunction. */
export const RENDERER_FUNCTIONS = new Set(["required","regex","length","numeric","email","formatString","formatNumber","formatCurrency","formatDate","pluralize","openUrl","and","or","not","now"].concat(["@index"]));

/**
 * @param {string} name @param {Record<string, unknown>} rawArgs @param {EvalContext} ctx @param {boolean} [preEvaluated]
 * @returns {unknown}
 */
export function callFunction(name, rawArgs, ctx, preEvaluated = false) {
  if (name === "@index") return (ctx.index ?? 0) + Number(evaluate(rawArgs.offset ?? 0, ctx) ?? 0);
  /** @type {Record<string, unknown>} */
  const a = preEvaluated ? rawArgs : evalArgs(/** @type {JsonObject} */ (rawArgs), ctx);
  switch (name) {
    case "required": return valid(!isEmpty(a.value));
    case "regex": try { return valid(new RegExp(String(a.pattern)).test(String(a.value ?? ""))); } catch { return valid(false); }
    case "length": {
      const len = a.value === undefined || a.value === null ? 0 : Array.isArray(a.value) ? a.value.length : String(a.value).length;
      return valid((a.min === undefined || len >= Number(a.min)) && (a.max === undefined || len <= Number(a.max)));
    }
    case "numeric": {
      const n = Number(a.value);
      const ok = a.value !== "" && a.value !== null && a.value !== undefined && Number.isFinite(n);
      return valid(ok && (a.min === undefined || n >= Number(a.min)) && (a.max === undefined || n <= Number(a.max)));
    }
    case "email": return valid(/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(a.value ?? "")));
    case "formatString": return interpolate(a.value, ctx);
    case "formatNumber": return formatNumber(a.value, a.decimals, a.grouping);
    case "formatCurrency": {
      const code = String(a.currency ?? "").toUpperCase();
      const symbol = CURRENCY[code] ?? code;
      return (symbol ?? "") + formatNumber(a.value, a.decimals ?? 2, a.grouping);
    }
    case "formatDate": return formatDate(a.value, a.format);
    case "pluralize": {
      const n = Number(a.value);
      if (n === 0 && a.zero !== undefined) return a.zero;
      if (n === 1 && a.one !== undefined) return a.one;
      if (n === 2 && a.two !== undefined) return a.two;
      return a.other ?? a.many ?? a.few ?? "";
    }
    case "openUrl": if (ctx.openUrl && typeof a.url === "string") ctx.openUrl(a.url); return null;
    case "and": return Array.isArray(a.values) && a.values.every(truthy);
    case "or": return Array.isArray(a.values) && a.values.some(truthy);
    case "not": return !truthy(a.value);
    case "now": return new Date().toISOString();
    default: return undefined;
  }
}

/**
 * Messages from failed @checks on a component.
 * @param {Component} component @param {EvalContext} ctx @returns {string[]}
 */
export function failedChecks(component, ctx) {
  const checks = /** @type {{ condition?: JsonValue; message?: string }[]} */ (Array.isArray(component["@checks"]) ? component["@checks"] : []);
  /** @type {string[]} */
  const failed = [];
  for (const check of checks) if (!evalBool(check.condition, ctx)) failed.push(check.message || "Invalid value.");
  return failed;
}

/**
 * Build the renderer-to-agent event message with its resolved context.
 * @param {Surface} surface @param {string} componentId
 * @param {{ name: string; context?: JsonObject; userMessage?: JsonValue }} event
 * @param {EvalContext} ctx @returns {ActionMessage}
 */
export function buildAction(surface, componentId, event, ctx) {
  /** @type {JsonObject} */
  const context = {};
  for (const [k, v] of Object.entries(event.context ?? {})) {
    const resolved = /** @type {JsonValue} */ (clone(evaluate(v, ctx)));
    context[k] = resolved === undefined ? null : resolved;
  }
  /** @type {ActionMessage["action"]} */
  const action = { name: event.name, surfaceId: surface.id, sourceComponentId: componentId, timestamp: new Date().toISOString(), context };
  if (event.userMessage !== undefined) action.userMessage = evalString(event.userMessage, ctx);
  return { version: /** @type {const} */ ("1.0"), action };
}

/**
 * The JSON text of an outbox file. A surface created with sendDataModel: false
 * leaves the dataModel key out.
 * @param {Surface} surface @param {string} surfaceId @param {number} createdAt @param {unknown} message
 * @returns {string}
 */
export function replyBody(surface, surfaceId, createdAt, message) {
  return JSON.stringify({ surfaceId, createdAt, message, ...(surface.sendDataModel ? { dataModel: surface.dataModel } : {}) });
}

/**
 * Children from a ChildList as [{ id, base, index }]. A template creates one child per list item.
 * @param {unknown} children @param {EvalContext} ctx @returns {ChildRef[]}
 */
export function expandChildren(children, ctx) {
  if (Array.isArray(children)) return children.map((id) => ({ id, base: ctx.base, index: ctx.index }));
  const template = /** @type {{ componentId?: unknown; path?: unknown }} */ (children);
  if (template && typeof template === "object" && typeof template.componentId === "string") {
    const componentId = template.componentId;
    const listPath = resolvePath(template.path, ctx.base);
    const list = getAt(ctx.surface.dataModel, listPath);
    /** @param {string | number} key */
    const join = (key) => (listPath === "/" ? "" : listPath) + "/" + String(key).replace(/~/g, "~0").replace(/\//g, "~1");
    if (Array.isArray(list)) return list.map((_, i) => ({ id: componentId, base: join(i), index: i }));
    if (list && typeof list === "object") return Object.keys(list).map((k, i) => ({ id: componentId, base: join(k), index: i }));
  }
  return [];
}
