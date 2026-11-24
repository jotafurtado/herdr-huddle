// The A2UI herdr catalog adds Table, Chart, Diagram, Code, Steps and Metric.
// GPUI renders them with theme colors. Lines and arrows use percentage x coordinates
// with paint_path to follow the sidebar width.
// Author: Jota Furtado. MIT license.
import { div, svg, PathBuilder } from "gpui-kit";
import { v_flex, h_flex, TextView } from "gpui-base";
import { evaluate, evalString } from "./model.js";

/** @typedef {import("./types").Component} Component */
/** @typedef {import("./types").EvalContext} EvalContext */
/** @typedef {import("./types").Theme} Theme */
/** @typedef {import("./types").Color} Color */
/** @typedef {import("./types").El} El */
/** @typedef {import("./types").JsonValue} JsonValue */
/** @typedef {`${number}%`} Percent */
/** @typedef {{ key?: string | number; label?: JsonValue; kind?: string; align?: string }} TableColumn */
/** @typedef {{ name: string; values: number[] }} Series */
/** @typedef {{ id: string; label?: JsonValue; kind?: string; tone?: string }} FlowNode */
/** @typedef {{ from: string; to: string; label?: JsonValue }} FlowEdge */
/** @typedef {{ id: string; label?: JsonValue }} Participant */
/** @typedef {{ from: string; to: string; label?: JsonValue; dashed?: boolean }} SequenceMessage */
/** @typedef {{ label?: JsonValue; detail?: JsonValue; status?: string }} Step */

export const HERDR_COMPONENTS = new Set(["Table", "Chart", "Diagram", "Code", "Steps", "Metric"]);

/** @param {string} name */
const icon = (name) => "mods/huddle/icons/" + name + ".svg";
/**
 * An agent-supplied list whose items have yet to be checked.
 * @template [T=JsonValue] @param {unknown} v @returns {Partial<T>[]}
 */
const asArray = (v) => (Array.isArray(v) ? v : []);
/**
 * Accept finite numbers and treat all other values as missing.
 * @param {unknown} v @returns {number | null}
 */
const num = (v) => {
  if (typeof v === "number") return Number.isFinite(v) ? v : null;
  if (typeof v === "string" && v.trim() !== "") { const n = Number(v); return Number.isFinite(n) ? n : null; }
  return null;
};
/** @param {unknown} v @returns {string} */
const text = (v) => (v === null || v === undefined ? "" : typeof v === "object" ? JSON.stringify(v) : String(v));
/**
 * Add transparency to a theme color for highlighted backgrounds.
 * @param {Color} color @param {string} alpha @returns {Color}
 */
const tint = (color, alpha) => (typeof color === "string" && /^#[0-9a-fA-F]{6}$/.test(color) ? /** @type {Color} */ (color + alpha) : color);
/** @param {Theme} t @param {unknown} tone @returns {Color} */
const toneColor = (t, tone) => (/** @type {Record<string, Color>} */ ({ accent: t.accent, done: t.done, working: t.working, blocked: t.blocked, idle: t.idle, neutral: t.muted }))[String(tone)] ?? t.muted;
/** @param {Theme} t @returns {Color[]} */
const palette = (t) => [t.accent, t.done, t.working, t.blocked, t.ansi5 ?? t.idle, t.ansi6 ?? t.muted, t.ansi4 ?? t.foreground, t.idle];
/** @param {number} n @returns {Percent} */
const pct = (n) => /** @type {Percent} */ ((Math.round(n * 100) / 100) + "%");
/** @param {import("gpui-kit").PathBuilder} builder @param {Color} color @returns {El} */
const paint = (builder, color) => window.paint_path(builder.build(), color).absolute().top(0).left(0).size_full();
/** @param {unknown} v @param {string} [unit] @returns {string} */
const formatValue = (v, unit) => {
  const n = Number(v);
  const shown = Number.isFinite(n) ? n.toLocaleString("en-US", { maximumFractionDigits: 2 }) : text(v);
  return unit ? shown + " " + unit : shown;
};

/**
 * Render a herdr catalog component, or return null for an unknown component.
 * @param {Component} c @param {EvalContext} ctx @param {Theme} t @param {string} id @returns {El | null}
 */
export function renderHerdr(c, ctx, t, id) {
  switch (c.component) {
    case "Table": return renderTable(c, ctx, t);
    case "Chart": return renderChart(c, ctx, t);
    case "Diagram": return c.variant === "sequence" ? renderSequence(c, t) : renderFlow(c, t);
    case "Code": return renderCode(c, ctx, t, id);
    case "Steps": return renderSteps(c, ctx, t);
    case "Metric": return renderMetric(c, ctx, t);
    default: return null;
  }
}

/** @param {Component} c @param {EvalContext} ctx @param {Theme} t @returns {El} */
function renderTable(c, ctx, t) {
  /** @type {Partial<TableColumn>[]} */
  const rawColumns = asArray(c.columns);
  const columns = rawColumns.filter((col) => col && typeof col === "object");
  const rows = asArray(evaluate(c.rows, ctx));
  const tones = /** @type {Record<string, JsonValue>} */ (c.tones && typeof c.tones === "object" ? c.tones : {});
  /** @param {unknown} row @param {TableColumn} col @param {number} i @returns {unknown} */
  const valueOf = (row, col, i) => (Array.isArray(row) ? row[typeof col.key === "number" ? col.key : i]
    : row && typeof row === "object" ? (/** @type {Record<string, unknown>} */ (row))[String(col.key ?? col.label)] : undefined);
  /** @param {El} el @param {TableColumn} col */
  const place = (el, col) => (col.align === "end" || (col.align === undefined && col.kind === "number") ? el.justify_end() : col.align === "center" ? el.justify_center() : el);
  /** @param {TableColumn} col @param {unknown} value @returns {El} */
  const cell = (col, value) => {
    if (col.kind === "badge") {
      const color = toneColor(t, tones[text(value)] ?? "neutral");
      return h_flex().h(20).px(8).items_center().rounded_full().bg(tint(color, "26")).text_size(11.5).font_medium().text_color(color).child(text(value));
    }
    const shown = col.kind === "number" && num(value) !== null ? formatValue(num(value)) : text(value);
    return div().min_w(0).truncate().text_size(12.5).text_color(t.foreground).when(col.kind === "code", (el) => el.font_family(t.mono_font ?? "JetBrains Mono").text_size(12)).child(shown);
  };
  const header = h_flex().px(10).py(7).gap(10).border_b_1().border_color(t.border).bg(t.surface)
    .children(columns.map((col) => place(h_flex().flex_1().min_w(0), col).child(div().truncate().text_size(11.5).font_semibold().text_color(t.muted).child(text(col.label)))));
  const body = rows.map((row, r) => h_flex().px(10).py(7).gap(10).items_center().when(r < rows.length - 1, (el) => el.border_b_1().border_color(t.border))
    .children(columns.map((col, i) => place(h_flex().flex_1().min_w(0), col).child(cell(col, valueOf(row, col, i))))));
  const caption = c.caption !== undefined ? evalString(c.caption, ctx) : "";
  return v_flex().w_full().gap(6)
    .child(v_flex().w_full().rounded(8).border_1().border_color(t.border).overflow_hidden().child(header).children(body))
    .when(Boolean(caption), (el) => el.child(div().text_size(11.5).text_color(t.muted).child(caption)));
}

/**
 * Read labels and series from data ({label, value}) or from labels and series.
 * @param {Component} c @param {EvalContext} ctx @returns {{ labels: string[]; series: Series[] }}
 */
function chartData(c, ctx) {
  /** @type {Partial<{ label: JsonValue; value: JsonValue }>[]} */
  const data = asArray(evaluate(c.data, ctx));
  if (data.length) return { labels: data.map((d) => text(d?.label)), series: [{ name: "", values: data.map((d) => num(d?.value) ?? 0) }] };
  const labels = asArray(evaluate(c.labels, ctx)).map(text);
  /** @type {Partial<{ name: JsonValue; values: JsonValue }>[]} */
  const rawSeries = asArray(evaluate(c.series, ctx));
  const series = rawSeries.map((s) => ({ name: text(s?.name), values: asArray(s?.values).map((v) => num(v) ?? 0) }));
  return { labels, series };
}

/** @param {Theme} t @param {string[]} names @param {Color[]} colors @returns {El} */
function legend(t, names, colors) {
  return h_flex().flex_wrap().gap(10).children(names.map((name, i) => h_flex().gap(5).items_center()
    .child(div().size(8).rounded(2).bg(colors[i % colors.length])).child(div().text_size(11.5).text_color(t.muted).child(name))));
}

/** @param {Component} c @param {EvalContext} ctx @param {Theme} t @returns {El} */
function renderChart(c, ctx, t) {
  const { labels, series } = chartData(c, ctx);
  const unit = c.unit !== undefined ? evalString(c.unit, ctx) : "";
  const colors = palette(t);
  if (!series.length || !labels.length) return div().text_size(12).text_color(t.dim).child("No chart data.");
  if (c.variant === "line") return renderLine(c, t, labels, series, unit, colors);
  if (c.variant === "pie") return renderPie(t, labels, series[0].values, unit, colors);
  const max = Math.max(1e-9, ...series.flatMap((s) => s.values.map((v) => Math.abs(v))));
  const rows = labels.map((label, i) => v_flex().w_full().gap(3)
    .child(h_flex().gap(8).child(div().flex_1().min_w(0).truncate().text_size(12).text_color(t.foreground).child(label))
      .when(series.length === 1, (el) => el.child(div().text_size(12).text_color(t.muted).child(formatValue(series[0].values[i], unit)))))
    .children(series.map((s, k) => h_flex().w_full().gap(8).items_center()
      .child(div().flex_1().h(series.length > 1 ? 6 : 8).rounded(4).bg(t.hover ?? t.border).child(div().h_full().rounded(4).bg(colors[k % colors.length]).w(pct(Math.abs(s.values[i] ?? 0) / max * 100))))
      .when(series.length > 1, (el) => el.child(div().w(56).text_size(11).text_color(t.muted).text_right().child(formatValue(s.values[i], unit)))))));
  return v_flex().w_full().gap(10).children(rows).when(series.length > 1, (el) => el.child(legend(t, series.map((s) => s.name), colors)));
}

/**
 * @param {Component} c @param {Theme} t @param {string[]} labels @param {Series[]} series @param {string} unit @param {Color[]} colors
 * @returns {El}
 */
function renderLine(c, t, labels, series, unit, colors) {
  const height = typeof c.height === "number" ? Math.max(80, Math.min(400, c.height)) : 160;
  const pad = 10;
  const values = series.flatMap((s) => s.values);
  const lo = Math.min(0, ...values);
  const hi = Math.max(...values, lo + 1e-9);
  /** @param {number} v */
  const y = (v) => pad + (1 - (v - lo) / (hi - lo)) * (height - 2 * pad);
  const n = labels.length;
  /** @param {number} i */
  const x = (i) => pct(n === 1 ? 50 : (i / (n - 1)) * 100);
  const grid = PathBuilder.stroke(1).dash_array([3, 4]);
  for (const g of [0, 0.5, 1]) grid.move_to("0%", pad + g * (height - 2 * pad)).line_to("100%", pad + g * (height - 2 * pad));
  const lines = series.map((s, k) => {
    const b = PathBuilder.stroke(2);
    s.values.forEach((v, i) => (i === 0 ? b.move_to(x(i), y(v)) : b.line_to(x(i), y(v))));
    return paint(b, colors[k % colors.length]);
  });
  const shownLabels = n <= 6 ? labels : [labels[0], labels[Math.floor(n / 2)], labels[n - 1]];
  return v_flex().w_full().gap(6)
    .child(h_flex().justify_between().text_size(11).text_color(t.dim).child(div().child(formatValue(hi, unit))).child(div().child(formatValue(lo, unit))))
    .child(div().relative().w_full().h(height).child(paint(grid, t.border)).children(lines))
    .child(h_flex().justify_between().children(shownLabels.map((l) => div().text_size(11).text_color(t.muted).child(l))))
    .when(series.length > 1, (el) => el.child(legend(t, series.map((s) => s.name), colors)));
}

/** @param {Theme} t @param {string[]} labels @param {number[]} values @param {string} unit @param {Color[]} colors @returns {El} */
function renderPie(t, labels, values, unit, colors) {
  const size = 132;
  const r = size / 2;
  const inner = r * 0.58;
  const total = values.reduce((a, v) => a + Math.max(0, v), 0) || 1;
  let angle = -Math.PI / 2;
  /** @param {number} radius @param {number} a @returns {[number, number]} */
  const at = (radius, a) => [r + radius * Math.cos(a), r + radius * Math.sin(a)];
  const slices = values.map((v, i) => {
    const sweep = Math.max(0, v) / total * Math.PI * 2;
    const a0 = angle;
    const a1 = angle + Math.min(sweep, Math.PI * 2 - 1e-4);
    angle += sweep;
    if (sweep <= 0) return null;
    const large = a1 - a0 > Math.PI;
    const [ox0, oy0] = at(r, a0); const [ox1, oy1] = at(r, a1);
    const [ix1, iy1] = at(inner, a1); const [ix0, iy0] = at(inner, a0);
    const b = PathBuilder.fill().move_to(ox0, oy0).arc_to(r, r, 0, large, true, ox1, oy1).line_to(ix1, iy1).arc_to(inner, inner, 0, large, false, ix0, iy0).close();
    return paint(b, colors[i % colors.length]);
  }).filter(Boolean);
  const rows = labels.map((label, i) => h_flex().gap(6).items_center()
    .child(div().size(8).rounded(2).flex_none().bg(colors[i % colors.length]))
    .child(div().flex_1().min_w(0).truncate().text_size(12).text_color(t.foreground).child(label))
    .child(div().text_size(11.5).text_color(t.muted).child(unit === "%" ? formatValue(values[i], unit) : formatValue(values[i], unit) + " · " + Math.round(Math.max(0, values[i] ?? 0) / total * 100) + "%")));
  return h_flex().w_full().gap(14).items_center().flex_wrap()
    .child(div().relative().flex_none().size(size).children(slices))
    .child(v_flex().flex_1().min_w(160).gap(6).children(rows));
}

/**
 * Layer a flow by the longest distance from a source, with a bound for cycles.
 * @param {FlowNode[]} nodes @param {FlowEdge[]} edges @returns {Map<string, number>}
 */
function layers(nodes, edges) {
  const ids = nodes.map((n) => n.id);
  const incoming = new Map(ids.map((id) => [id, 0]));
  for (const e of edges) if (incoming.has(e.to) && incoming.has(e.from)) incoming.set(e.to, incoming.get(e.to) + 1);
  /** @type {Map<string, number>} */
  const level = new Map();
  const queue = ids.filter((id) => incoming.get(id) === 0);
  if (!queue.length && ids.length) queue.push(ids[0]);
  for (const id of queue) level.set(id, 0);
  for (let guard = 0; queue.length && guard < ids.length * ids.length + 10; guard++) {
    const id = queue.shift();
    for (const e of edges) {
      if (e.from !== id || !incoming.has(e.to)) continue;
      const next = level.get(id) + 1;
      if (next < ids.length && (level.get(e.to) ?? -1) < next) { level.set(e.to, next); queue.push(e.to); }
    }
  }
  let extra = Math.max(-1, ...level.values()) + 1;
  for (const id of ids) if (!level.has(id)) level.set(id, extra++);
  return level;
}

/** @param {Component} c @param {Theme} t @returns {El} */
function renderFlow(c, t) {
  /** @type {Partial<FlowNode>[]} */
  const rawNodes = asArray(c.nodes);
  /** @type {Partial<FlowEdge>[]} */
  const rawEdges = asArray(c.edges);
  const nodes = rawNodes.filter((n) => n && typeof n.id === "string").map((n) => /** @type {FlowNode} */ (n));
  const edges = rawEdges.filter((e) => e && typeof e.from === "string" && typeof e.to === "string").map((e) => /** @type {FlowEdge} */ (e));
  if (!nodes.length) return div().text_size(12).text_color(t.dim).child("No diagram nodes.");
  const level = layers(nodes, edges);
  /** @type {FlowNode[][]} */
  const rows = [];
  for (const n of nodes) (rows[level.get(n.id)] ??= []).push(n);
  const NODE_H = 38;
  const GAP = 34;
  /** @type {Map<string, { left: number; width: number; center: number; top: number }>} */
  const pos = new Map();
  rows.forEach((row, li) => (row ?? []).forEach((n, j) => {
    const m = row.length;
    const width = Math.min(86 / m, 60);
    const center = ((j + 0.5) / m) * 100;
    pos.set(n.id, { left: center - width / 2, width, center, top: li * (NODE_H + GAP) });
  }));
  const height = (rows.length - 1) * (NODE_H + GAP) + NODE_H;
  const line = PathBuilder.stroke(1.5);
  /** @type {El[]} */
  const marks = [];
  for (const e of edges) {
    const a = pos.get(e.from); const b = pos.get(e.to);
    if (!a || !b) continue;
    const down = b.top > a.top;
    // An edge that skips layers would cross the boxes between them: route it along the right side.
    if (down && b.top - a.top > NODE_H + GAP) {
      const between = [...pos.values()].filter((p) => p.top > a.top && p.top < b.top);
      const side = Math.min(97, Math.max(a.left + a.width, b.left + b.width, ...between.map((p) => p.left + p.width)) + 6);
      const sy1 = a.top + NODE_H / 2; const sy2 = b.top + NODE_H / 2;
      line.move_to(pct(a.left + a.width), sy1).cubic_bezier_to(pct(b.left + b.width), sy2, pct(side), sy1, pct(side), sy2);
      marks.push(svg(icon("_chevronLeft")).size(12).absolute().left(pct(b.left + b.width)).ml(-2).top(sy2 - 6).text_color(t.muted));
      if (e.label) marks.push(div().absolute().left(pct(side)).ml(-8).top((sy1 + sy2) / 2 - 8).px(4).rounded(4).bg(t.background).text_size(10.5).text_color(t.muted).child(String(e.label)));
      continue;
    }
    const y1 = down ? a.top + NODE_H : a.top + NODE_H / 2;
    const y2 = down ? b.top - 2 : b.top + NODE_H / 2;
    const mid = (y1 + y2) / 2;
    if (down) line.move_to(pct(a.center), y1).cubic_bezier_to(pct(b.center), y2, pct(a.center), mid, pct(b.center), mid);
    else line.move_to(pct(a.left + a.width), y1).cubic_bezier_to(pct(b.left + b.width), y2, pct(Math.min(99, a.left + a.width + 6)), y1, pct(Math.min(99, b.left + b.width + 6)), y2);
    if (down) marks.push(svg(icon("_chevronDown")).size(12).absolute().left(pct(b.center)).ml(-6).top(y2 - 9).text_color(t.muted));
    if (e.label) marks.push(div().absolute().left(pct((a.center + b.center) / 2)).ml(6).top(mid - 8).px(4).rounded(4).bg(t.background).text_size(10.5).text_color(t.muted).child(String(e.label)));
  }
  const boxes = nodes.map((n) => {
    const p = pos.get(n.id);
    const color = n.tone ? toneColor(t, n.tone) : n.kind === "decision" ? t.accent : t.border;
    const round = n.kind === "start" || n.kind === "end" ? NODE_H / 2 : 8;
    return h_flex().absolute().left(pct(p.left)).w(pct(p.width)).top(p.top).h(NODE_H).px(8).items_center().justify_center()
      .rounded(round).border_1().border_color(color).bg(n.kind === "decision" ? tint(t.accent, "1a") : t.background)
      .child(div().truncate().text_size(12).text_color(t.foreground).child(String(n.label)));
  });
  return div().relative().w_full().h(height).child(paint(line, t.muted)).children(marks).children(boxes);
}

/** @param {Component} c @param {Theme} t @returns {El} */
function renderSequence(c, t) {
  /** @type {Partial<Participant>[]} */
  const rawPeople = asArray(c.participants);
  /** @type {Partial<SequenceMessage>[]} */
  const rawMessages = asArray(c.messages);
  const people = rawPeople.filter((p) => p && typeof p.id === "string").map((p) => /** @type {Participant} */ (p));
  const messages = rawMessages.filter((m) => m && typeof m.from === "string" && typeof m.to === "string").map((m) => /** @type {SequenceMessage} */ (m));
  if (!people.length) return div().text_size(12).text_color(t.dim).child("No diagram participants.");
  const n = people.length;
  /** @type {Map<string, number>} */
  const x = new Map(people.map((p, i) => [p.id, ((i + 0.5) / n) * 100]));
  const HEAD = 30; const ROW = 40;
  const height = HEAD + 12 + messages.length * ROW + 8;
  const lifelines = PathBuilder.stroke(1).dash_array([3, 4]);
  for (const p of people) lifelines.move_to(pct(x.get(p.id)), HEAD).line_to(pct(x.get(p.id)), height);
  const solid = PathBuilder.stroke(1.5);
  const dashed = PathBuilder.stroke(1.5).dash_array([5, 4]);
  /** @type {El[]} */
  const marks = [];
  messages.forEach((m, k) => {
    const a = x.get(m.from); const b = x.get(m.to);
    if (a === undefined || b === undefined) return;
    const y = HEAD + 12 + k * ROW + 26;
    const right = b >= a;
    if (a === b) {
      solid.move_to(pct(a), y - 8).line_to(pct(Math.min(99, a + 6)), y - 8).line_to(pct(Math.min(99, a + 6)), y).line_to(pct(a), y);
      marks.push(div().absolute().left(pct(a)).ml(6).top(y - 24).text_size(10.5).text_color(t.muted).child(String(m.label)));
      return;
    }
    (m.dashed ? dashed : solid).move_to(pct(a), y).line_to(pct(b), y);
    marks.push(svg(icon(right ? "_chevronRight" : "_chevronLeft")).size(12).absolute().left(pct(b)).ml(right ? -10 : -2).top(y - 6).text_color(m.dashed ? t.muted : t.accent));
    marks.push(h_flex().absolute().left(pct(Math.min(a, b))).w(pct(Math.abs(b - a))).top(y - 19).justify_center()
      .child(div().px(4).rounded(4).bg(t.background).truncate().text_size(10.5).text_color(t.foreground).child((k + 1) + ". " + String(m.label))));
  });
  const heads = people.map((p) => {
    const width = Math.min(92 / n, 40);
    return h_flex().absolute().left(pct(x.get(p.id) - width / 2)).w(pct(width)).top(0).h(HEAD).px(6).items_center().justify_center()
      .rounded(8).border_1().border_color(t.border).bg(t.surface).child(div().truncate().text_size(11.5).font_medium().text_color(t.foreground).child(String(p.label)));
  });
  return div().relative().w_full().h(height).child(paint(lifelines, t.border)).child(paint(solid, t.accent)).child(paint(dashed, t.muted)).children(marks).children(heads);
}

/** Recently copied blocks, used to show confirmation on the button. @type {Map<string, number>} */
const copiedAt = new Map();

/** @param {Component} c @param {EvalContext} ctx @param {Theme} t @param {string} id @returns {El} */
function renderCode(c, ctx, t, id) {
  const code = evalString(c.code, ctx);
  const title = c.title !== undefined ? evalString(c.title, ctx) : "";
  // Use a fence longer than any run of tildes or backticks in the code.
  const longest = Math.max(2, ...(code.match(/~+|`+/g) ?? []).map((s) => s.length));
  const mark = "~".repeat(longest + 1);
  const language = typeof c.language === "string" && /^[A-Za-z0-9_+.#-]{1,24}$/.test(c.language) ? c.language : "";
  const fence = mark + language + "\n" + code + "\n" + mark;
  const copied = Date.now() - (copiedAt.get(id) ?? 0) < 1600;
  const copy = h_flex().id(id + "-copy").gap(4).px(6).h(20).flex_none().items_center().rounded(4).cursor_pointer().text_color(copied ? t.done : t.muted)
    .hover((s) => s.bg(t.hover).text_color(t.foreground))
    .on_click((_e, cx) => {
      try { cx.write_to_clipboard(code); } catch { return; }
      copiedAt.set(id, Date.now());
      cx.notify();
      cx.spawn(async (cx) => { await cx.sleep(1700); cx.notify(); });
    })
    .child(svg(icon(copied ? "check" : "_copy")).size(12)).child(copied ? "Copied" : "Copy");
  return v_flex().w_full().rounded(8).border_1().border_color(t.border).overflow_hidden()
    .child(h_flex().pl(10).pr(4).py(3).gap(8).items_center().border_b_1().border_color(t.border).bg(t.surface).text_size(11.5).text_color(t.muted)
      .child(div().flex_1().min_w(0).overflow_hidden().child(title || language)).child(copy))
    .child(div().px(10).py(4).child(TextView.markdown(id, fence).selectable(true)));
}

/** @param {Component} c @param {EvalContext} ctx @param {Theme} t @returns {El} */
function renderSteps(c, ctx, t) {
  /** @type {Partial<Step>[]} */
  const steps = asArray(evaluate(c.steps, ctx));
  return v_flex().w_full().children(steps.map((s, i) => {
    const status = s?.status ?? "pending";
    const color = status === "done" ? t.done : status === "active" ? t.accent : status === "failed" ? t.blocked : t.border;
    const mark = status === "done" ? svg(icon("check")).size(11).text_color(t.background)
      : status === "failed" ? svg(icon("close")).size(11).text_color(t.background)
      : status === "active" ? div().size(6).rounded_full().bg(t.accent) : null;
    const dot = h_flex().size(18).flex_none().items_center().justify_center().rounded_full()
      .when(status === "done" || status === "failed", (el) => el.bg(color)).when(status === "active" || status === "pending", (el) => el.border_2().border_color(color))
      .when(Boolean(mark), (el) => el.child(mark));
    const last = i === steps.length - 1;
    return h_flex().gap(10).items_start()
      .child(v_flex().items_center().self_stretch().child(dot).when(!last, (el) => el.child(div().w(2).flex_1().min_h(10).bg(status === "done" ? t.done : t.border))))
      .child(v_flex().flex_1().min_w(0).pb(last ? 0 : 12)
        .child(div().text_size(12.5).font_medium().text_color(status === "pending" ? t.muted : t.foreground).child(text(s?.label)))
        .when(Boolean(s?.detail), (el) => el.child(div().text_size(11.5).text_color(t.muted).child(text(s?.detail)))));
  }));
}

/** @param {Component} c @param {EvalContext} ctx @param {Theme} t @returns {El} */
function renderMetric(c, ctx, t) {
  const label = evalString(c.label, ctx);
  const raw = evaluate(c.value, ctx);
  const value = typeof raw === "number" && !Number.isFinite(raw) ? "" : raw;
  const unit = c.unit !== undefined ? evalString(c.unit, ctx) : "";
  const delta = c.delta !== undefined ? evalString(c.delta, ctx) : "";
  const deltaColor = c.tone ? toneColor(t, c.tone) : /^\s*-/.test(delta) ? t.blocked : t.done;
  return v_flex().min_w(110).flex_1().self_stretch().gap(2).p(12).rounded(10).border_1().border_color(t.border).bg(t.background)
    .child(div().text_size(11.5).text_color(t.muted).child(label))
    .child(h_flex().gap(4).items_end()
      .child(div().text_size(22).font_semibold().text_color(t.foreground).child(typeof value === "number" ? formatValue(value) : text(value)))
      .when(Boolean(unit), (el) => el.child(div().pb(3).text_size(12).text_color(t.muted).child(unit))))
    .when(Boolean(delta), (el) => el.child(div().text_size(11.5).font_medium().text_color(deltaColor).child(delta)));
}
