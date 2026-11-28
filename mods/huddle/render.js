// A2UI v1.0 renderer (basic catalog) in GPUI. Each catalog component becomes
// native Herdr elements styled with the active theme.
// Author: Jota Furtado. MIT license.
import { div, svg, image } from "gpui-kit";
import { v_flex, h_flex, InputState, Input, TextareaState, Textarea, SliderState, Slider, SliderTrack, SliderIndicator, SliderThumb, CalendarState, TextView, Tabs, Tab } from "gpui-base";
import { evaluate, evalString, expandChildren, failedChecks, isBinding, resolvePath, clone } from "./model.js";
import { renderHerdr } from "./herdr-catalog.js";
import { choicesOf, hintKey } from "./keys.js";

/** @typedef {import("./types").Entry} Entry */
/** @typedef {import("./types").Host} Host */
/** @typedef {import("./types").Component} Component */
/** @typedef {import("./types").EvalContext} EvalContext */
/** @typedef {import("./types").ChildRef} ChildRef */
/** @typedef {import("./types").ControlRecord} ControlRecord */
/** @typedef {import("./types").DateTimeControl} DateTimeControl */
/** @typedef {import("./types").RenderFlags} RenderFlags */
/** @typedef {import("./types").Theme} Theme */
/** @typedef {import("./types").El} El */
/** @typedef {import("./types").Cx} Cx */
/** @typedef {import("./types").ClickHandler} ClickHandler */
/** @typedef {import("./types").JsonValue} JsonValue */

const ICON_DIR = "mods/huddle/icons";
/** @param {string} name */
export const icon = (name) => ICON_DIR + "/" + name + ".svg";
const MAX_DEPTH = 48;
const INPUTS = new Set(["TextField", "CheckBox", "ChoicePicker", "Slider", "DateTimeInput"]);

/** @param {string} surfaceId @param {string} id @param {string} [base] */
const keyOf = (surfaceId, id, base) => surfaceId + "|" + id + "|" + (base ?? "/");
// Injective encoding gives distinct A2UI IDs distinct GPUI IDs.
/** @param {string} key */
const domId = (key) => "a2-" + String(key).replace(/[^A-Za-z0-9]/g, (ch) => "_" + ch.charCodeAt(0).toString(16) + "_");
// The declaration exposes a CalendarState constructor. Older runtimes only offered CalendarState.new().
const makeCalendar = () => {
  const factory = /** @type {{ new?: () => import("gpui-base").CalendarStateHandle }} */ (/** @type {unknown} */ (CalendarState));
  return typeof factory.new === "function" ? factory.new() : new CalendarState();
};
/** @param {string} s */
const markdownLike = (s) => /(\*\*|__|\x60|^#{1,6} |^\s*[-*] |^\s*\d+\. |\n)/m.test(s);

/** Retained control state (InputState, SliderState, etc.) for each component instance. */
export class Controls {
  constructor() {
    /** @type {Map<string, ControlRecord>} */
    this.map = new Map();
  }
  /** @param {string} key */
  get(key) { return this.map.get(key); }
  /**
   * Return the control at key if it matches the requested kind.
   * @template {ControlRecord["kind"]} K
   * @param {string} key @param {K} kind
   * @returns {Extract<ControlRecord, { kind: K }> | undefined}
   */
  of(key, kind) {
    const record = this.map.get(key);
    return record && record.kind === kind ? /** @type {Extract<ControlRecord, { kind: K }>} */ (record) : undefined;
  }
  /** @template {ControlRecord} R @param {string} key @param {R} value @returns {R} */
  set(key, value) { this.map.set(key, value); return value; }
  /** Whether a text field (an input, a textarea, a filter or a date field) has the keyboard. */
  typing() {
    for (const record of this.map.values()) if ("focused" in record && record.focused) return true;
    return false;
  }
  /** @param {string} prefix */
  releaseSurface(prefix) {
    for (const [key, value] of this.map) {
      if (!key.startsWith(prefix + "|")) continue;
      for (const state of value.states ?? []) { try { state.release(); } catch {} }
      this.map.delete(key);
    }
  }
}

/**
 * Walk the surface tree and create control state outside render, as GPUI requires.
 * @param {Entry} entry @param {Host} host
 */
export function prepare(entry, host) {
  const { surface } = entry;
  const seen = new Set();
  /** @param {string} id @param {string} base @param {number} index @param {number} depth */
  const walk = (id, base, index, depth) => {
    if (depth > MAX_DEPTH) return;
    const c = surface.components.get(id);
    const guard = id + "@" + base;
    if (!c || seen.has(guard)) return;
    seen.add(guard);
    const ctx = { surface, base, index };
    const key = keyOf(entry.key, id, base);
    prepareControl(entry, c, key, ctx, host);
    for (const child of childrenOf(c, ctx)) walk(child.id, child.base, child.index, depth + 1);
  };
  walk("root", "/", 0, 0);
}

/** @param {Component} c @param {EvalContext} ctx @returns {ChildRef[]} */
function childrenOf(c, ctx) {
  switch (c.component) {
    case "Row": case "Column": case "List": return expandChildren(c.children, ctx);
    case "Card": case "Button": return c.child ? [{ id: String(c.child), base: ctx.base, index: ctx.index }] : [];
    case "Modal": return [c.trigger, c.content].filter(Boolean).map((id) => ({ id: String(id), base: ctx.base, index: ctx.index }));
    case "Tabs": return tabsOf(c).filter((tab) => tab && tab.child).map((tab) => ({ id: String(tab.child), base: ctx.base, index: ctx.index }));
    default: return [];
  }
}

/** @param {Component} c @returns {{ title?: JsonValue; child?: JsonValue }[]} */
const tabsOf = (c) => /** @type {{ title?: JsonValue; child?: JsonValue }[]} */ (Array.isArray(c.tabs) ? c.tabs : []);

/**
 * @param {Entry} entry @param {Component} c @param {string} prop @param {EvalContext} ctx
 * @param {JsonValue} value @param {Host} host @param {Cx} cx
 */
function writeBack(entry, c, prop, ctx, value, host, cx) {
  const target = c[prop];
  if (isBinding(target)) entry.surface.set(target["@path"], ctx.base, value);
  else entry.local.set(keyOf(entry.key, c.id, ctx.base) + "#" + prop, value);
  entry.touched.add(keyOf(entry.key, c.id, ctx.base));
  host.changed(entry, cx);
}

/**
 * Read a value property from its data model binding or locally edited literal.
 * @param {Entry} entry @param {Component} c @param {string} prop @param {EvalContext} ctx @returns {unknown}
 */
function readValue(entry, c, prop, ctx) {
  const localKey = keyOf(entry.key, c.id, ctx.base) + "#" + prop;
  if (!isBinding(c[prop]) && entry.local.has(localKey)) return entry.local.get(localKey);
  return evaluate(c[prop], ctx);
}

/**
 * A ChoicePicker on a question card has a comment box under its options, always open, unless the agent
 * turns it off with "@metadata": {"extensions": {"herdr_comment": false}}. The comment adds details to the
 * chosen option or stands in for an answer outside them. It never enters the data model: it goes back
 * with the action in metadata.extensions.herdr_comments, keyed by the picker's id.
 * @param {Entry} entry @param {Component} c @returns {boolean}
 */
function hasComment(entry, c) {
  if (c.component !== "ChoicePicker" || entry.kind === "info" || entry.kind === "comment") return false;
  const meta = c["@metadata"];
  const ext = meta && typeof meta === "object" && !Array.isArray(meta) ? meta.extensions : null;
  return !(ext && typeof ext === "object" && !Array.isArray(ext) && ext.herdr_comment === false);
}

/** @param {string} key */
const commentKey = (key) => key + "#comment";

/**
 * The trimmed comment typed under a picker, or "".
 * @param {Controls} controls @param {string} key @returns {string}
 */
const commentAt = (controls, key) => controls.of(commentKey(key), "comment")?.state.value().trim() ?? "";

/**
 * A picker with a comment counts as answered: the comment can be the answer.
 * @param {Entry} entry @param {Controls} controls @param {Component} c @param {EvalContext} ctx @param {string} key @returns {string[]}
 */
function checksFor(entry, controls, c, ctx, key) {
  if (hasComment(entry, c) && commentAt(controls, key)) return [];
  return failedChecks(c, ctx);
}

/** @param {Entry} entry @param {Component} c @param {string} key @param {Host} host */
function prepareComment(entry, c, key, host) {
  if (host.controls.of(key, "comment")) return;
  const state = TextareaState.new({ placeholder: "Comment or another answer (optional)", rows: 1 });
  state.set_auto_grow(1, 6);
  const record = host.controls.set(key, /** @type {import("./types").CommentControl} */ ({ kind: "comment", state, states: [state], focused: false }));
  state.on("change", (_e, cx) => cx.notify());
  state.on("focus", (_e, cx) => { record.focused = true; cx.notify(); });
  state.on("blur", (_e, cx) => { record.focused = false; cx.notify(); });
}

/** @param {Entry} entry @param {Component} c @param {string} key @param {EvalContext} ctx @param {Host} host */
function prepareControl(entry, c, key, ctx, host) {
  if (hasComment(entry, c)) prepareComment(entry, c, commentKey(key), host);
  const controls = host.controls;
  const existing = controls.get(key);
  // An updateComponents message can change the binding under the same ID. Callbacks read it here.
  if (existing) { existing.component = c; existing.ctx = ctx; }
  if (c.component === "TextField") {
    const variant = String(c.variant ?? "shortText");
    const raw = readValue(entry, c, "value", ctx);
    const text = raw === undefined || raw === null ? "" : String(raw);
    if (existing?.kind === "text" && existing.variant === variant) {
      if (!existing.focused && existing.state.value() !== text && existing.lastWritten !== text) existing.state.set_value(text);
      return;
    }
    const placeholder = evalString(c.placeholder, ctx);
    /** @type {import("gpui-base").InputState | import("gpui-base").TextareaState} */
    let state;
    if (variant === "longText") {
      const area = TextareaState.new({ value: text, placeholder, rows: 4 });
      area.set_auto_grow(3, 10);
      state = area;
    } else {
      const input = InputState.new({ value: text, placeholder });
      if (variant === "obscured") input.set_masked(true);
      state = input;
    }
    const record = controls.set(key, /** @type {import("./types").TextControl} */ ({ kind: "text", variant, state, states: [state], focused: false, lastWritten: null, component: c, ctx }));
    state.on("change", (_e, cx) => {
      const value = state.value();
      record.lastWritten = value;
      const out = variant === "number" && value.trim() !== "" && Number.isFinite(Number(value.replace(",", "."))) ? Number(value.replace(",", ".")) : value;
      writeBack(entry, record.component, "value", record.ctx, out, host, cx);
    });
    state.on("focus", (_e, cx) => { record.focused = true; cx.notify(); });
    state.on("blur", (_e, cx) => { record.focused = false; entry.touched.add(key); cx.notify(); });
    if (variant !== "longText") state.on("submit", (_e, cx) => host.submitDefault(entry, cx));
    return;
  }
  if (c.component === "Slider") {
    const min = Number(evaluate(c.min, ctx) ?? 0);
    const max = Number(evaluate(c.max, ctx) ?? 100);
    const value = Number(readValue(entry, c, "value", ctx) ?? min);
    const steps = Number(c.steps ?? 0);
    const step = steps > 0 ? (max - min) / steps : max - min <= 10 ? 0.1 : 1;
    if (existing?.kind === "slider" && existing.min === min && existing.max === max) {
      if (existing.state.value() !== value && existing.lastWritten !== value) existing.state.set_value(Math.min(max, Math.max(min, value)));
      return;
    }
    const state = SliderState.new({ min, max, step, value: Math.min(max, Math.max(min, value)) });
    const record = controls.set(key, /** @type {import("./types").SliderControl} */ ({ kind: "slider", state, states: [state], min, max, lastWritten: null, live: value, component: c, ctx }));
    state.on("change", (v, cx) => { record.live = v; cx.notify(); });
    state.on("release", (v, cx) => { record.lastWritten = v; writeBack(entry, record.component, "value", record.ctx, v, host, cx); });
    return;
  }
  if (c.component === "ChoicePicker" && c.filterable && !existing) {
    const state = InputState.new({ placeholder: "Filter options" });
    const record = controls.set(key, /** @type {import("./types").FilterControl} */ ({ kind: "filter", state, states: [state], query: "", focused: false }));
    state.on("change", (_e, cx) => { record.query = state.value(); cx.notify(); });
    state.on("focus", (_e, cx) => { record.focused = true; cx.notify(); });
    state.on("blur", (_e, cx) => { record.focused = false; cx.notify(); });
    return;
  }
  if (c.component === "DateTimeInput") {
    const raw = readValue(entry, c, "value", ctx);
    const text = raw === undefined || raw === null ? "" : String(raw);
    if (existing?.kind === "datetime") {
      if (!existing.focused && existing.state.value() !== text && existing.lastWritten !== text) existing.state.set_value(text);
      return;
    }
    /** @type {DateTimeControl["mode"]} */
    const mode = c.enableDate && c.enableTime ? "datetime" : c.enableTime ? "time" : "date";
    const placeholder = mode === "time" ? "HH:MM" : mode === "datetime" ? "YYYY-MM-DD HH:MM" : "YYYY-MM-DD";
    const state = InputState.new({ value: text.replace("T", " ").slice(0, mode === "time" ? 5 : 16), placeholder });
    const calendar = mode === "time" ? null : makeCalendar();
    const record = controls.set(key, /** @type {import("./types").DateTimeControl} */ ({ kind: "datetime", mode, state, calendar, states: calendar ? [state, calendar] : [state], focused: false, open: false, lastWritten: null, component: c, ctx }));
    /** @param {string} value @param {Cx} cx */
    const commit = (value, cx) => { record.lastWritten = value; writeBack(entry, record.component, "value", record.ctx, value, host, cx); };
    state.on("change", (_e, cx) => {
      const v = state.value().trim();
      const iso = mode === "datetime" ? v.replace(" ", "T") : v;
      commit(iso, cx);
    });
    state.on("focus", (_e, cx) => { record.focused = true; cx.notify(); });
    state.on("blur", (_e, cx) => { record.focused = false; entry.touched.add(key); cx.notify(); });
    if (calendar) {
      calendar.on("change", (date, cx) => {
        if (typeof date !== "string") return;
        const time = mode === "datetime" ? (state.value().split(" ")[1] ?? "09:00") : "";
        const shown = mode === "datetime" ? date + " " + time : date;
        state.set_value(shown);
        record.open = false;
        commit(mode === "datetime" ? date + "T" + time : date, cx);
      });
    }
  }
}

/**
 * Visit every component reachable from root once per template base.
 * @param {Entry} entry @param {(c: Component, ctx: EvalContext, key: string, base: string) => void} visit
 */
function walkSurface(entry, visit) {
  const { surface } = entry;
  const seen = new Set();
  /** @param {string} id @param {string} base @param {number} index @param {number} depth */
  const walk = (id, base, index, depth) => {
    if (depth > MAX_DEPTH) return;
    const c = surface.components.get(id);
    if (!c || seen.has(id + "@" + base)) return;
    seen.add(id + "@" + base);
    const ctx = { surface, base, index };
    visit(c, ctx, keyOf(entry.key, id, base), base);
    for (const child of childrenOf(c, ctx)) walk(child.id, child.base, child.index, depth + 1);
  };
  walk("root", "/", 0, 0);
}

/**
 * Collect validation errors across the surface so they can block submission.
 * @param {Entry} entry @param {Controls} controls @returns {{ key: string; failed: string[] }[]}
 */
export function invalidInputs(entry, controls) {
  /** @type {{ key: string; failed: string[] }[]} */
  const out = [];
  walkSurface(entry, (c, ctx, key) => {
    if (!INPUTS.has(c.component)) return;
    const failed = checksFor(entry, controls, c, ctx, key);
    if (failed.length) out.push({ key, failed });
  });
  return out;
}

/**
 * The comments typed under the pickers, keyed by picker id (with "@<base>" inside a template).
 * @param {Entry} entry @param {Controls} controls @returns {Record<string, string>}
 */
export function commentsOf(entry, controls) {
  /** @type {Record<string, string>} */
  const out = {};
  walkSurface(entry, (c, _ctx, key, base) => {
    if (!hasComment(entry, c)) return;
    const text = commentAt(controls, key);
    if (text) out[base === "/" ? c.id : c.id + "@" + base] = text;
  });
  return out;
}

// ---------- Rendering ----------

/** @param {Entry} entry @param {Host} host @returns {El} */
export function renderSurface(entry, host) {
  const root = entry.surface.components.get("root");
  if (!root) return div().text_size(12).text_color(host.theme.dim).child("The surface is missing its root component.");
  return renderNode(entry, host, "root", "/", 0, 0, { inButton: false, disabled: entry.status !== "pending" });
}

/**
 * @param {Entry} entry @param {Host} host @param {string} id @param {string} base @param {number} index
 * @param {number} depth @param {RenderFlags} flags @returns {El}
 */
function renderNode(entry, host, id, base, index, depth, flags) {
  const t = host.theme;
  const c = entry.surface.components.get(id);
  if (depth > MAX_DEPTH) return div().text_color(t.dim).child("…");
  if (!c) return div().text_size(11.5).text_color(t.dim).child("[" + id + "?]");
  const ctx = { surface: entry.surface, base, index };
  const key = keyOf(entry.key, id, base);
  const kids = () => childrenOf(c, ctx);
  /** @param {{ id: string; base: string; index: number }} ref @param {Partial<RenderFlags>} [extra] @returns {El} */
  const child = (ref, extra) => renderNode(entry, host, ref.id, ref.base, ref.index, depth + 1, { ...flags, ...extra });
  /** @param {ChildRef} ref @param {El} el */
  const weighted = (ref, el) => {
    const w = entry.surface.components.get(ref.id)?.weight;
    return typeof w === "number" && w > 0 ? el.flex_1().min_w(0) : el;
  };
  /** @param {string} text */
  const label = (text) => div().text_size(11.5).text_color(t.muted).font_medium().child(text);
  /** @param {string[]} failed */
  const errors = (failed) => v_flex().gap(2).children(failed.map((m) => h_flex().gap(4).items_center().text_size(11.5).text_color(t.ansi1 ?? t.blocked)
    .child(svg(icon("error")).size(12).flex_none()).child(div().child(m))));
  const shownErrors = () => (entry.touched.has(key) || entry.showAllErrors ? checksFor(entry, host.controls, c, ctx, key) : []);

  switch (c.component) {
    case "Text": {
      const text = evalString(c.text, ctx);
      const caption = c.variant === "caption";
      if (!flags.inButton && markdownLike(text)) {
        return div().w_full().text_size(caption ? 11.5 : 13).text_color(caption ? t.muted : t.foreground)
          .child(TextView.markdown(domId(key), text).selectable(true));
      }
      if (flags.inButton) return caption ? div().text_size(11.5).text_color(t.muted).child(text) : div().text_size(12.5).child(text);
      return div().text_size(caption ? 11.5 : 13).text_color(caption ? t.muted : t.foreground).child(text);
    }
    case "Column": case "List": case "Row": {
      const horizontal = c.component === "Row" || (c.component === "List" && c.direction === "horizontal");
      let el = (horizontal ? h_flex() : v_flex()).gap(horizontal ? 8 : 10).min_w(0);
      if (horizontal) el = el.flex_wrap();
      if (!horizontal) el = el.w_full();
      el = justify(el, c.justify);
      el = align(el, c.align ?? (horizontal ? "center" : "stretch"));
      return el.children(kids().map((ref) => weighted(ref, child(ref))));
    }
    case "Card":
      return v_flex().w_full().p(12).gap(8).rounded(10).border_1().border_color(t.border).bg(t.background)
        .children(kids().map((ref) => child(ref)));
    case "Divider":
      return c.axis === "vertical" ? div().w(1).self_stretch().min_h(16).bg(t.border) : div().h(1).w_full().bg(t.border);
    case "Icon": {
      const name = evaluate(c.name, ctx);
      if (typeof name === "string") return svg(icon(name)).size(16).flex_none().when(!flags.inButton, (el) => el.text_color(t.muted));
      return div().size(16).flex_none();
    }
    case "Image": {
      const url = evalString(c.url, ctx);
      const variant = String(c.variant ?? "mediumFeature");
      /** @type {Record<string, (number | null)[]>} */
      const sizes = { icon: [24, 24], avatar: [40, 40], smallFeature: [null, 80], mediumFeature: [null, 140], largeFeature: [null, 220], header: [null, 160] };
      const [w, h] = sizes[variant] ?? sizes.mediumFeature;
      let el = image(url).h(h);
      el = w ? el.w(w) : el.w_full();
      if (variant === "avatar") el = el.rounded_full().overflow_hidden();
      else el = el.rounded(8);
      return el;
    }
    case "Video": case "AudioPlayer": {
      const url = evalString(c.url, ctx);
      const text = c.component === "Video" ? "Open Video" : "Open Audio";
      return button(t, domId(key), "default", false, () => [svg(icon("play")).size(14), div().child(text)], (_e, cx) => host.openUrl(url, cx));
    }
    case "Button": {
      const variant = String(c.variant ?? "default");
      const own = failedChecks(c, ctx);
      const disabled = flags.disabled || own.length > 0;
      const content = kids().map((ref) => child(ref, { inButton: true }));
      const inner = entry.surface.components.get(String(c.child));
      const number = hintFor(host, entry, "button", id, base);
      if (inner && (inner.component === "Column" || inner.component === "Row" || inner.component === "Card")) {
        return optionCard(t, domId(key), variant, disabled, content, (_e, cx) => host.dispatch(entry, c, ctx, cx), number);
      }
      const badge = number === null ? [] : [numberBadge(t, number, variant === "primary" ? t.solid_foreground : t.accent)];
      return button(t, domId(key), variant, disabled, () => [...badge, ...content], (_e, cx) => host.dispatch(entry, c, ctx, cx));
    }
    case "TextField": {
      const record = host.controls.of(key, "text");
      const failed = shownErrors();
      const caption = evalString(c.label, ctx);
      /** @param {El} el */
      const frame = (el) => el.px(10).rounded(8).border_1().border_color(failed.length ? (t.ansi1 ?? t.blocked) : record?.focused ? t.accent : t.input)
        .bg(t.background).text_size(12.8).text_color(t.foreground);
      const field = !record ? div().child("…") : record.variant === "longText" ? frame(Textarea.new(/** @type {import("gpui-base").TextareaState} */ (record.state))).py(7).w_full() : frame(Input.new(/** @type {import("gpui-base").InputState} */ (record.state))).h(32).w_full();
      return v_flex().gap(5).w_full().when(Boolean(caption), (el) => el.child(label(caption))).child(field).when(failed.length > 0, (el) => el.child(errors(failed)));
    }
    case "CheckBox": {
      const checked = Boolean(readValue(entry, c, "value", ctx));
      const failed = shownErrors();
      return v_flex().gap(4).child(h_flex().id(domId(key)).gap(8).items_center().cursor_pointer().when(flags.disabled, (el) => el.opacity(0.6))
        .on_click((_e, cx) => { if (!flags.disabled) writeBack(entry, c, "value", ctx, !checked, host, cx); })
        .child(checkMark(t, checked, false))
        .child(div().text_size(13).text_color(t.foreground).child(evalString(c.label, ctx))))
        .when(failed.length > 0, (el) => el.child(errors(failed)));
    }
    case "ChoicePicker": return renderChoice(entry, host, c, ctx, key, flags, label, errors, shownErrors());
    case "Slider": {
      const record = host.controls.of(key, "slider");
      const caption = evalString(c.label, ctx);
      const value = record ? Number(record.live ?? record.state.value()) : Number(readValue(entry, c, "value", ctx) ?? 0);
      const head = h_flex().justify_between().items_center().child(label(caption)).child(div().text_size(12).text_color(t.foreground).font_medium().child(formatSliderValue(value)));
      if (!record) return v_flex().gap(6).w_full().child(head);
      const s = record.state;
      const slider = Slider.new(s).w_full().child(SliderTrack.new(s).flex().items_center().h(22).w_full().cursor_pointer().child(
        SliderIndicator.new(s).relative().w_full().h(5).rounded(3).bg(t.raised).range_style((fill) => fill.rounded(3).bg(t.accent))
          .child(SliderThumb.new(s).id(domId(key) + "-thumb").size(14).rounded(7).bg(t.accent).border_2().border_color(t.background).ml(-7))));
      return v_flex().gap(6).w_full().child(head).child(slider);
    }
    case "DateTimeInput": {
      const record = host.controls.of(key, "datetime");
      const failed = shownErrors();
      const caption = evalString(c.label, ctx);
      if (!record) return v_flex().child(label(caption));
      const field = h_flex().gap(6).items_center()
        .child(Input.new(record.state).flex_1().h(32).px(10).rounded(8).border_1().border_color(record.focused ? t.accent : t.input).bg(t.background).text_size(12.8).text_color(t.foreground))
        .when(Boolean(record.calendar), (el) => el.child(h_flex().id(domId(key) + "-cal").size(32).flex_none().items_center().justify_center().rounded(8).border_1().border_color(t.input).bg(t.raised).cursor_pointer()
          .hover((s) => s.bg(t.hover)).on_click((_e, cx) => { record.open = !record.open; cx.notify(); })
          .child(svg(icon("calendarToday")).size(15).text_color(t.foreground))));
      return v_flex().gap(5).w_full().when(Boolean(caption), (el) => el.child(label(caption))).child(field)
        .when(record.open && Boolean(record.calendar), (el) => el.child(renderCalendar(t, record, domId(key))))
        .when(failed.length > 0, (el) => el.child(errors(failed)));
    }
    case "Tabs": {
      const tabs = tabsOf(c);
      const selected = Math.min(Number(host.toggles.get(key) ?? 0), Math.max(0, tabs.length - 1));
      const bar = h_flex().gap(4).border_b_1().border_color(t.border).children(tabs.map((tab, i) =>
        Tab.new(domId(key) + "-tab-" + i).selected(i === selected).px(10).py(6).text_size(12.5).cursor_pointer()
          .text_color(i === selected ? t.foreground : t.muted).when(i === selected, (el) => el.border_b_2().border_color(t.accent))
          .on_click((_e, cx) => { host.toggles.set(key, i); cx.notify(); }).child(evalString(tab.title, ctx))));
      const current = tabs[selected];
      return v_flex().w_full().gap(10).child(Tabs.new(domId(key)).child(bar))
        .when(Boolean(current?.child), (el) => el.child(child({ id: String(current.child), base, index })));
    }
    case "Modal": {
      const open = Boolean(host.toggles.get(key));
      return v_flex().w_full().gap(8)
        .child(div().id(domId(key) + "-trigger").on_click((_e, cx) => { host.toggles.set(key, !open); cx.notify(); }).child(c.trigger ? child({ id: String(c.trigger), base, index }, { disabled: false, modalTrigger: true }) : div()))
        .when(open && Boolean(c.content), (el) => el.child(v_flex().w_full().p(12).gap(8).rounded(10).border_1().border_color(t.input).bg(t.popover).child(child({ id: String(c.content), base, index }))));
    }
    default:
      return renderHerdr(c, ctx, t, domId(key)) ?? div().text_size(11.5).text_color(t.dim).child("Unsupported component: " + c.component);
  }
}

/**
 * @param {Entry} entry @param {Host} host @param {Component} c @param {EvalContext} ctx @param {string} key
 * @param {RenderFlags} flags @param {(text: string) => El} label @param {(failed: string[]) => El} errors @param {string[]} failed
 * @returns {El}
 */
function renderChoice(entry, host, c, ctx, key, flags, label, errors, failed) {
  const t = host.theme;
  const multi = c.variant === "multipleSelection";
  const raw = readValue(entry, c, "value", ctx);
  const selected = Array.isArray(raw) ? raw.map(String) : raw === undefined || raw === null || raw === "" ? [] : [String(raw)];
  const filter = host.controls.of(key, "filter");
  const query = (filter?.query ?? "").trim().toLowerCase();
  const options = /** @type {{ value?: JsonValue; label?: JsonValue }[]} */ (Array.isArray(c.options) ? c.options : []).map((o) => ({ value: String(o.value), label: evalString(o.label, ctx) }))
    .filter((o) => !query || o.label.toLowerCase().includes(query));
  const comment = hasComment(entry, c) ? host.controls.of(commentKey(key), "comment") : undefined;
  /** @param {string} value @returns {ClickHandler} */
  const toggle = (value) => (_e, cx) => {
    if (flags.disabled) return;
    const next = multi ? (selected.includes(value) ? selected.filter((v) => v !== value) : [...selected, value]) : [value];
    writeBack(entry, c, "value", ctx, next, host, cx);
  };
  const caption = evalString(c.label, ctx);
  const chips = c.displayStyle === "chips";
  const list = chips
    ? h_flex().flex_wrap().gap(6).children(options.map((o, i) => {
      const on = selected.includes(o.value);
      const number = hintFor(host, entry, "option", c.id, ctx.base, o.value);
      return h_flex().id(domId(key) + "-o" + i).h(28).px(11).gap(5).items_center().rounded_full().border_1().cursor_pointer()
        .border_color(on ? t.accent : t.input).bg(on ? t.selected : t.raised).text_size(12.5).text_color(t.foreground)
        .hover((s) => s.bg(t.hover)).on_click(toggle(o.value))
        .when(number !== null, (el) => el.child(numberBadge(t, number, t.accent)))
        .when(on && multi, (el) => el.child(svg(icon("check")).size(12).text_color(t.accent)))
        .child(div().child(o.label.split("\n")[0]));
    }))
    : v_flex().gap(2).children(options.map((o, i) => {
      const on = selected.includes(o.value);
      const number = hintFor(host, entry, "option", c.id, ctx.base, o.value);
      return h_flex().id(domId(key) + "-o" + i).gap(9).items_start().px(8).py(7).rounded(8).cursor_pointer()
        .when(on, (el) => el.bg(t.selected)).hover((s) => s.bg(t.hover)).on_click(toggle(o.value))
        .when(number !== null, (el) => el.child(numberBadge(t, number, t.accent)))
        .child(checkMark(t, on, !multi))
        .child(optionLabel(t, o.label));
    }));
  const typed = comment?.state.value().trim() ?? "";
  // An answered card keeps the comment as text, and drops an empty box.
  const commentBox = !comment ? null
    : flags.disabled ? (typed ? h_flex().gap(6).items_start().text_size(12.5).text_color(t.foreground)
      .child(svg(icon("_message")).size(13).flex_none().mt(2).text_color(t.muted)).child(div().flex_1().min_w(0).child(typed)) : null)
    : Textarea.new(comment.state).w_full().px(10).py(6).rounded(8).border_1().border_color(comment.focused ? t.accent : t.input)
      .bg(t.background).text_size(12.8).text_color(t.foreground);
  return v_flex().gap(6).w_full().when(flags.disabled, (el) => el.opacity(0.7))
    .when(Boolean(caption), (el) => el.child(label(caption)))
    .when(Boolean(filter), (el) => el.child(Input.new(filter.state).h(30).px(10).rounded(8).border_1().border_color(t.input).bg(t.background).text_size(12.5).text_color(t.foreground)))
    .child(list)
    .when(options.length === 0, (el) => el.child(div().text_size(12).text_color(t.dim).child("No options.")))
    .when(Boolean(commentBox), (el) => el.child(/** @type {El} */ (commentBox)))
    .when(failed.length > 0, (el) => el.child(errors(failed)));
}

/** @param {Theme} t @param {DateTimeControl} record @param {string} id @returns {El} */
function renderCalendar(t, record, id) {
  const cal = record.calendar;
  const value = cal.value();
  const today = cal.today();
  const month = cal.month();
  const NAMES = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
  /** @param {"prev" | "next"} dir @param {string} ic */
  const nav = (dir, ic) => h_flex().id(id + "-nav-" + dir).size(26).items_center().justify_center().rounded(6).cursor_pointer().hover((s) => s.bg(t.hover))
    .on_click((_e, cx) => { if (dir === "prev") cal.prev_month(); else cal.next_month(); cx.notify(); }).child(svg(icon(ic)).size(14).text_color(t.foreground));
  const weeks = cal.month_days()[0] ?? [];
  return v_flex().w(252).p(8).gap(4).rounded(10).border_1().border_color(t.input).bg(t.popover)
    .child(h_flex().justify_between().items_center().child(nav("prev", "_chevronLeft"))
      .child(div().text_size(12.5).font_medium().text_color(t.foreground).child(NAMES[month - 1] + " " + cal.year())).child(nav("next", "_chevronRight")))
    .child(h_flex().children(["S", "M", "T", "W", "T", "F", "S"].map((d) => div().w(33).text_center().text_size(11).text_color(t.dim).child(d))))
    .children(weeks.map((week, wi) => h_flex().children(week.map((day, di) => {
      const inMonth = Number(day.slice(5, 7)) === month;
      const on = value === day;
      return h_flex().id(id + "-d" + wi + "-" + di).w(33).h(28).items_center().justify_center().rounded(6).cursor_pointer().text_size(12)
        .text_color(on ? t.accent_foreground : inMonth ? t.foreground : t.dim).when(on, (el) => el.bg(t.accent))
        .when(!on && day === today, (el) => el.border_1().border_color(t.accent)).hover((s) => s.bg(on ? t.accent : t.hover))
        .on_click((_e, cx) => { cal.set_value(day); cx.notify(); }).child(String(Number(day.slice(8, 10))));
    }))));
}

/**
 * The first line of an option label is its name. The remaining lines form its caption.
 * @param {Theme} t @param {string} label @returns {El}
 */
function optionLabel(t, label) {
  const [first, ...rest] = String(label).split("\n");
  const caption = rest.join(" ").trim();
  return v_flex().flex_1().min_w(0).gap(2)
    .child(div().text_size(13).text_color(t.foreground).child(first))
    .when(Boolean(caption), (el) => el.child(div().text_size(11.5).text_color(t.muted).child(caption)));
}

/** @param {Theme} t @param {boolean} on @param {boolean} round @returns {El} */
function checkMark(t, on, round) {
  const box = h_flex().size(16).flex_none().items_center().justify_center().border_1();
  if (round) return box.rounded_full().border_color(on ? t.accent : t.input).bg(t.background).when(on, (el) => el.child(div().size(8).rounded_full().bg(t.accent)));
  return box.rounded(4).border_color(on ? t.accent : t.input).bg(on ? t.accent : t.background)
    .when(on, (el) => el.child(svg(icon("check")).size(12).text_color(t.accent_foreground)));
}

/**
 * A Button with a layout child renders as a left-aligned clickable card.
 * @param {Theme} t @param {string} id @param {string} variant @param {boolean} disabled @param {El[]} content @param {ClickHandler} onClick
 * @param {number | null} [number] The key that picks it, while the panel has the keyboard.
 * @returns {El}
 */
function optionCard(t, id, variant, disabled, content, onClick, number = null) {
  const primary = variant === "primary";
  let el = v_flex().id(id).w_full().px(12).py(9).gap(2).rounded(10).border_1()
    .border_color(primary ? t.accent : t.input).bg(primary ? t.selected : t.raised).text_color(t.foreground);
  const body = number === null ? content : [h_flex().w_full().gap(9).items_start().child(numberBadge(t, number, t.accent)).child(v_flex().flex_1().min_w(0).gap(2).children(content))];
  if (disabled) return el.opacity(0.5).children(body);
  return el.cursor_pointer().hover((s) => s.border_color(t.accent).bg(t.hover)).on_click(onClick).children(body);
}

/**
 * The small numbered square that tells which key picks a choice.
 * @param {Theme} t @param {number} number @param {import("./types").Color} color @returns {El}
 */
function numberBadge(t, number, color) {
  return h_flex().size(16).flex_none().items_center().justify_center().rounded(4).border_1().border_color(color)
    .text_size(10.5).font_semibold().text_color(color).child(String(number));
}

/**
 * The number the active card shows on a choice, or null.
 * @param {Host} host @param {Entry} entry @param {"button" | "option"} kind @param {string} id @param {string} base @param {string} [value]
 * @returns {number | null}
 */
function hintFor(host, entry, kind, id, base, value) {
  return host.hints.get(hintKey(entry.key, kind, id, base, value)) ?? null;
}

/**
 * The card's choices as the keys 1 to 9 reach them, reading the values edited locally and each picker's filter.
 * @param {Entry} entry @param {Host} host
 * @returns {import("./keys.js").Choice[]}
 */
export function choicesFor(entry, host) {
  return choicesOf(entry.surface, {
    read: (c, ctx) => readValue(entry, c, "value", ctx),
    query: (c, ctx) => host.controls.of(keyOf(entry.key, c.id, ctx.base), "filter")?.query ?? "",
  });
}

/**
 * Pick an option of a ChoicePicker from the keyboard, as a click on it would.
 * @param {Entry} entry @param {Host} host @param {import("./keys.js").Choice} choice @param {Cx} cx
 */
export function chooseOption(entry, host, choice, cx) {
  const c = entry.surface.components.get(choice.id);
  if (!c || entry.status !== "pending" || !choice.next) return;
  writeBack(entry, c, "value", { surface: entry.surface, base: choice.base, index: choice.index }, choice.next, host, cx);
}

/**
 * @param {Theme} t @param {string} id @param {string} variant @param {boolean} disabled
 * @param {() => El[]} content @param {ClickHandler} onClick @returns {El}
 */
export function button(t, id, variant, disabled, content, onClick) {
  const primary = variant === "primary";
  const borderless = variant === "borderless";
  let el = h_flex().id(id).h(30).px(borderless ? 4 : 12).gap(6).items_center().justify_center().rounded(8).text_size(12.5).font_medium();
  if (primary) el = el.bg(t.solid).text_color(t.solid_foreground).border_1().border_color(t.solid);
  else if (borderless) el = el.text_color(t.accent);
  else el = el.bg(t.raised).text_color(t.foreground).border_1().border_color(t.input);
  // Use neutral styling for disabled primary buttons.
  if (disabled) return (primary ? el.bg(t.raised).border_color(t.input).text_color(t.dim) : el.opacity(0.5)).children(content());
  return el.cursor_pointer().hover((s) => (borderless ? s.underline() : s.opacity(0.88))).on_click(onClick).children(content());
}

/** @param {El} el @param {unknown} value @returns {El} */
function justify(el, value) {
  switch (value) {
    case "center": return el.justify_center();
    case "end": return el.justify_end();
    case "spaceBetween": return el.justify_between();
    case "spaceAround": return el.justify_around();
    case "spaceEvenly": return el.justify_evenly();
    default: return el;
  }
}

/** @param {El} el @param {unknown} value @returns {El} */
function align(el, value) {
  switch (value) {
    case "start": return el.items_start();
    case "center": return el.items_center();
    case "end": return el.items_end();
    default: return el.items_stretch();
  }
}

/** @param {number | number[]} v @returns {string} */
function formatSliderValue(v) {
  if (Array.isArray(v)) return v.map(formatSliderValue).join(" a ");
  return Number.isInteger(v) ? String(v) : (Math.round(v * 100) / 100).toString().replace(".", ",");
}

export { keyOf, resolvePath, clone };
