// The panel's keyboard logic. Pure JavaScript with no imports from Herdr, so the tests in
// cli/test/keys.test.js run it as it is. main.js reads the keys and applies the result;
// render.js draws the numbers.
// Author: Jota Furtado. MIT license.
import { evaluate, evalString, expandChildren, failedChecks } from "./model.js";

/** @typedef {import("./types").Component} Component */
/** @typedef {import("./types").EvalContext} EvalContext */
/** @typedef {import("./model.js").Surface} Surface */

/** Keys 1 to 9 address a card's choices. */
export const MAX_CHOICES = 9;
const MAX_DEPTH = 48;

/**
 * What a key press asks of the panel.
 * @typedef {{ type: "next" } | { type: "prev" } | { type: "choose"; n: number } | { type: "submit" }
 *   | { type: "dismiss" } | { type: "terminal" } | { type: "leave" }} KeyCommand
 */

/**
 * The command a key press means, or null when it means nothing here. keystroke is the chord as Herdr
 * spells it ("j", "down", "shift-j"), so a key with a modifier never matches. While a text field has the
 * keyboard nothing acts, Escape included: the field keeps every key, so a Backspace meant for the text
 * can never dismiss the card.
 * @param {string} keystroke @param {boolean} typing
 * @returns {KeyCommand | null}
 */
export function keyCommand(keystroke, typing) {
  if (typing) return null;
  switch (keystroke) {
    case "down": case "j": return { type: "next" };
    case "up": case "k": return { type: "prev" };
    case "enter": return { type: "submit" };
    case "backspace": case "delete": return { type: "dismiss" };
    case "t": return { type: "terminal" };
    case "escape": return { type: "leave" };
    default: return /^[1-9]$/.test(keystroke) ? { type: "choose", n: Number(keystroke) } : null;
  }
}

/**
 * The key of the card an arrow or j/k press moves to. The ends do not wrap. With no current card, the first.
 * @param {string[]} keys @param {string | null} current @param {number} delta
 * @returns {string | null}
 */
export function moveActive(keys, current, delta) {
  if (!keys.length) return null;
  const at = current === null ? -1 : keys.indexOf(current);
  if (at < 0) return keys[0];
  return keys[Math.min(keys.length - 1, Math.max(0, at + delta))];
}

/**
 * One thing a number key can do on a card.
 * button: click a Button that carries an event. option: pick an option of a ChoicePicker; next is the
 * picker's whole value after the pick (exclusive replaces, multiple toggles).
 * @typedef {object} Choice
 * @property {"button" | "option"} kind
 * @property {string} id The component id.
 * @property {string} base The data model base the component renders under.
 * @property {number} index The template index.
 * @property {string} label
 * @property {string} [value] The option's value.
 * @property {string[]} [next]
 */

/**
 * @typedef {object} ChoiceOptions
 * @property {(component: Component, ctx: EvalContext) => unknown} [read] The picker's current value; the renderer
 *   passes one that sees the values edited locally.
 * @property {(component: Component, ctx: EvalContext) => string} [query] The text in the picker's filter field.
 */

/**
 * Children the renderer draws for a component. Tabs and Modal content are not walked: what they hide
 * is not on screen, so it gets no number.
 * @param {Component} c @param {EvalContext} ctx
 * @returns {{ id: string; base: string; index: number }[]}
 */
function childrenOf(c, ctx) {
  switch (c.component) {
    case "Row": case "Column": case "List": return expandChildren(c.children, ctx);
    case "Card": case "Button": return c.child ? [{ id: String(c.child), base: ctx.base, index: ctx.index }] : [];
    default: return [];
  }
}

/** @param {Component | undefined} c */
const isLayout = (c) => c?.component === "Column" || c?.component === "Row" || c?.component === "Card";

/** @param {Component} c */
const hasEvent = (c) => Boolean(c.action && typeof c.action === "object" && !Array.isArray(c.action) && /** @type {{ event?: unknown }} */ (c.action).event);

/**
 * A Button carrying "@metadata": {"extensions": {"herdr_key": false}} stays out of the numbered choices, so
 * no key from 1 to 9 can press it. A click still works. The permission card uses it for the button that saves
 * a rule for good.
 * @param {Component} c
 */
function keyable(c) {
  const meta = c["@metadata"];
  const ext = meta && typeof meta === "object" && !Array.isArray(meta) ? meta.extensions : null;
  return !(ext && typeof ext === "object" && !Array.isArray(ext) && ext.herdr_key === false);
}

/**
 * The first text under a component, for the label of a button.
 * @param {Surface} surface @param {string} id @param {EvalContext} ctx @param {number} depth
 * @returns {string}
 */
function textUnder(surface, id, ctx, depth = 0) {
  const c = surface.components.get(id);
  if (!c || depth > 6) return "";
  if (c.component === "Text") return evalString(c.text, ctx);
  for (const kid of childrenOf(c, ctx)) {
    const text = textUnder(surface, kid.id, { ...ctx, base: kid.base, index: kid.index }, depth + 1);
    if (text) return text;
  }
  return "";
}

/**
 * The choices of a card, in the order the keys 1 to 9 reach them: option buttons (a Button whose child is a
 * layout and that carries an event); otherwise the options of the current ChoicePicker (the first without a
 * value, or the first of all); otherwise the Buttons that carry an event. Buttons that fail their own @checks
 * are disabled and left out, as are Buttons with herdr_key false, options a picker's filter hides and pickers
 * with nothing to pick.
 * @param {Surface} surface @param {ChoiceOptions} [options]
 * @returns {Choice[]}
 */
export function choicesOf(surface, options = {}) {
  const read = options.read ?? ((/** @type {Component} */ c, /** @type {EvalContext} */ ctx) => evaluate(c.value, ctx));
  /** @type {Choice[]} */
  const optionButtons = [];
  /** @type {Choice[]} */
  const buttons = [];
  /** @type {{ id: string; base: string; index: number; multi: boolean; selected: string[]; options: { value: string; label: string }[] }[]} */
  const pickers = [];
  const seen = new Set();
  /** @param {string} id @param {string} base @param {number} index @param {number} depth */
  const walk = (id, base, index, depth) => {
    if (depth > MAX_DEPTH) return;
    const c = surface.components.get(id);
    if (!c || seen.has(id + "@" + base)) return;
    seen.add(id + "@" + base);
    const ctx = { surface, base, index };
    if (c.component === "Button" && hasEvent(c)) {
      if (keyable(c) && failedChecks(c, ctx).length === 0) {
        const label = textUnder(surface, String(c.child), ctx);
        (isLayout(surface.components.get(String(c.child))) ? optionButtons : buttons).push({ kind: "button", id, base, index, label });
      }
    } else if (c.component === "ChoicePicker") {
      const raw = read(c, ctx);
      const selected = Array.isArray(raw) ? raw.map(String) : raw === undefined || raw === null || raw === "" ? [] : [String(raw)];
      const query = String(options.query?.(c, ctx) ?? "").trim().toLowerCase();
      const list = /** @type {{ value?: unknown; label?: unknown }[]} */ (Array.isArray(c.options) ? c.options : [])
        .map((o) => ({ value: String(o.value), label: evalString(o.label, ctx) }))
        .filter((o) => !query || o.label.toLowerCase().includes(query));
      if (list.length) pickers.push({ id, base, index, multi: c.variant === "multipleSelection", selected, options: list });
    }
    for (const kid of childrenOf(c, ctx)) walk(kid.id, kid.base, kid.index, depth + 1);
  };
  walk("root", "/", 0, 0);
  if (optionButtons.length) return optionButtons.slice(0, MAX_CHOICES);
  const current = pickers.find((p) => p.selected.length === 0) ?? pickers[0];
  if (current) {
    return current.options.slice(0, MAX_CHOICES).map((o) => ({
      kind: "option", id: current.id, base: current.base, index: current.index, label: o.label.split("\n")[0], value: o.value,
      next: current.multi ? (current.selected.includes(o.value) ? current.selected.filter((v) => v !== o.value) : [...current.selected, o.value]) : [o.value],
    }));
  }
  return buttons.slice(0, MAX_CHOICES);
}

/**
 * The key the renderer looks a choice's number up by, in the map main.js builds for the active card.
 * @param {string} entryKey @param {"button" | "option"} kind @param {string} id @param {string} base @param {string} [value]
 * @returns {string}
 */
export const hintKey = (entryKey, kind, id, base, value) => entryKey + "|" + id + "@" + base + (kind === "option" ? "#" + value : "");
