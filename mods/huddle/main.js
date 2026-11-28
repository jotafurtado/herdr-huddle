// Huddle is the panel where agents ask questions and you answer. It renders
// A2UI v1.0 surfaces (basic catalog) from data/huddle/terminals/<terminal>/inbox/,
// written by the herdr-huddle CLI, and writes renderer-to-agent actions to .../outbox/.
//
// props { terminal }   panel for one agent, opened beside it by the CLI
// props {}             sidebar block that shows questions from agents in the active tab (or in every tab,
//                      with the All Tabs scope), with one subtab per agent. It opens when a question
//                      arrives in the tab on screen and restores the sidebar after the answer. It sets
//                      the Dock badge and plays a sound for each new question.
// props { example }    displays mods/huddle/examples/<example>.json without writing files
//
// A question the agent detached from (envelope.deliver === "terminal") is answered by whichever
// copy sees the reply in the outbox: it sends the answer to the agent's terminal with hc send. The
// delivery follows the files, not the click, so it also runs after a reload and when the agent
// detaches after the click. Each answer the user gives is recorded in data/huddle/history/.
//
// The panel takes the keyboard only when asked (the Focus Huddle command, or pane.go), never from a click:
// the root tracks focus only while this.keyboard is on. Then keys.js maps the keys: j/k or the arrows pick
// the active card, 1 to 9 pick one of its choices, Enter sends, Backspace dismisses, t answers in the terminal and
// Esc gives the keyboard back to where it was (the terminal that had it, else the pane to the left).
//
// Author: Jota Furtado. MIT license.
import { View, div, svg, image } from "gpui-kit";
import { v_flex, h_flex, ScrollHandle } from "gpui-base";
import * as fs from "fs/promises";
import { theme, props, appHome, readTextFile, writeTextFile, watchFolder, checking, notify, agents, panes, terminals, focused, run, layout, shared, hc, openOverlay, closeOverlay, nextCommand, setBadge, playSound } from "herdr";
import { Surface, buildAction, callFunction, evaluate, failedChecks, replyBody, safeUrl, RENDERER_FUNCTIONS } from "./model.js";
import { Controls, prepare, renderSurface, invalidInputs, commentsOf, button, icon, choicesFor, chooseOption } from "./render.js";
import { keyCommand, moveActive, hintKey } from "./keys.js";
import { EXAMPLES } from "./examples/index.js";
import { deliveryText, hasObscuredField, historyRecord, newestFirst, readRecord, recentLine, RECENT_LIMIT } from "./answers.js";

/** @typedef {import("./types").Entry} Entry */
/** @typedef {import("./types").Host} Host */
/** @typedef {import("./types").Component} Component */
/** @typedef {import("./types").EvalContext} EvalContext */
/** @typedef {import("./types").Envelope} Envelope */
/** @typedef {import("./types").Theme} Theme */
/** @typedef {import("./types").El} El */
/** @typedef {import("./types").Cx} Cx */
/** @typedef {import("./types").AsyncCx} AsyncCx */
/** @typedef {import("./types").JsonValue} JsonValue */
/** @typedef {import("./types").JsonObject} JsonObject */
/** @typedef {import("./types").ActionMessage} ActionMessage */
/** @typedef {import("./types").RendererCall} RendererCall */
/** @typedef {import("./types").FunctionResponse} FunctionResponse */
/** @typedef {import("./types").LayoutNode} LayoutNode */
/** @typedef {import("./types").NodeState} NodeState */
/** @typedef {import("./types").SidebarBlock} SidebarBlock */
/** @typedef {import("./types").StackStep} StackStep */
/** @typedef {import("./types").RestoreSnapshot} RestoreSnapshot */
/** @typedef {{ enabled: boolean; open: string; closePanel: boolean; commentChip: boolean; history: boolean; badge: boolean; sound: boolean }} PanelConfig */
/** @typedef {import("./answers.js").HistoryRecord} HistoryRecord */
/** @typedef {import("./keys.js").Choice} Choice */
/** @typedef {import("./answers.js").PanelAction} PanelAction */
/** @typedef {{ path: string; at: number; message: OutgoingMessage; dataModel?: unknown }} OutboxFile */
/** @typedef {SidebarBlock & { layout: string; userSized: (id: string) => boolean }} SidebarState */
/**
 * A message from the panel to the agent in the outbox.
 * @typedef {ActionMessage
 *   | { version: "1.0"; callAgentFunction: { surfaceId: string; functionCallId: string; callFunction: { "@call": string; args: Record<string, unknown> } } }
 *   | { version: "1.0"; rendererFunctionResponse: FunctionResponse }} OutgoingMessage
 */

/** Theme colors in the format elements accept. */
const colors = () => /** @type {Theme} */ (theme());
/** @param {unknown} error */
const describe = (error) => String(error instanceof Error ? error.message : error);
/** The selected text in a comment, quoted with "> ". @param {Entry} entry */
const quoted = (entry) => {
  const model = entry.surface.dataModel;
  const quote = String(model && typeof model === "object" && !Array.isArray(model) ? model.quote ?? "" : "");
  return quote.split("\n").map((l) => "> " + l).join("\n");
};
/** The text entered in a comment field. @param {Entry} entry */
const commentOf = (entry) => String(evaluate({ "@path": "/comment" }, { surface: entry.surface }) ?? "");

const HEARTBEAT_MS = 20000;
const CLOSE_AFTER_MS = 1600;
/** The panel name matches the sidebar tab title in mod.json. */
const PANEL_NAME = "Huddle";
const TICK_MS = 600;
const SIDEBAR_BEAT_MS = 5000;
/** Wait after turning the keyboard mode on, so the root is drawn with track_focus before it gets the focus. */
const KEYBOARD_FOCUS_DELAY_MS = 60;
/** Without ever seeing the handle focused, the keyboard mode ends after this long. */
const KEYBOARD_GRACE_MS = 2000;
const COMFORTABLE_WIDTH = 440;
/** A delivery turn held longer than this is a copy that died holding it. */
const TURN_STALE_MS = 60000;
/** A card marked sent whose reply vanished from the outbox this long ago was not delivered. */
const REOPEN_AFTER_MS = 5000;
/** The sidebar's scope, remembered between runs. */
const SCOPE_KEY = "huddle.scope";

/** A pending question. An info card never waits for an answer. @param {Entry} e */
const asking = (e) => e.status === "pending" && e.kind !== "info";
/** Open cards first, then by arrival. @param {Entry} a @param {Entry} b */
const byAge = (a, b) => (a.status === b.status ? (a.createdAt ?? 0) - (b.createdAt ?? 0) : a.status === "pending" ? -1 : 1);

/** One record of each kind, drawn by herdr-app check so the Recent list is exercised. @type {HistoryRecord[]} */
const SAMPLE_RECORDS = [
  { v: 1, surfaceId: "s1", terminal: "t1", agent: "Claude Code", title: "Pick a Deployment Target", answeredAt: Date.now(), outcome: "answered", answers: { "Which environment?": "Staging" } },
  { v: 1, surfaceId: "s2", terminal: "t1", agent: "Codex", title: null, answeredAt: Date.now(), outcome: "answered", action: { name: "confirm", context: { replicas: 3 } } },
  { v: 1, surfaceId: "s3", terminal: "t1", agent: "Codex", title: "Secret", answeredAt: Date.now(), outcome: "answered", redacted: true },
  { v: 1, surfaceId: "s4", terminal: "t1", agent: "Codex", title: "Cleanup", answeredAt: Date.now(), outcome: "dismissed" },
  { v: 1, surfaceId: "s5", terminal: "t1", agent: "Codex", title: "Cleanup", answeredAt: Date.now(), outcome: "answerInTerminal" },
  { v: 1, surfaceId: "s6", terminal: "t1", agent: "Codex", title: "Comment on Selection", answeredAt: Date.now(), outcome: "comment", comment: "Use a transaction here." },
];

export default class HuddlePanel extends View {
  /** @param {unknown} _props @param {AsyncCx} cx */
  init(_props, cx) {
    const p = props() ?? {};
    this.terminal = typeof p.terminal === "string" ? p.terminal : null;
    this.data = appHome().replace(/\\/g, "/") + "/data/huddle";
    this.base = this.data + "/terminals";
    this.role = typeof p.role === "string" ? p.role : null;
    this.sidebar = !this.terminal && !p.example && !this.role && !checking();
    if (this.role === "comment-chip") { this.chipTerminal = String(p.terminal ?? ""); this.chipSelection = JSON.stringify(p.selection ?? null); return; }
    /** @type {string | null} */
    this.tab = focused()?.tab ?? null;
    /** @type {string | null} */
    this.selected = null;
    /** The card the keyboard acts on. @type {string | null} */
    this.active = null;
    /**
     * The keyboard mode: on only after Focus Huddle or pane.go, off by default so a click never takes the keyboard.
     * Only while it is on does the root track focus and read keys. @type {boolean}
     */
    this.keyboard = false;
    /** Whether the tick has seen the handle focused since the mode went on. Herdr sends no event when the keyboard leaves. */
    this.keyboardSeen = false;
    /** When the mode went on, in ms. */
    this.keyboardAt = 0;
    /** The terminal that had the keyboard before the mode went on, where Esc sends it back. @type {string | null} */
    this.returnTo = null;
    /** The last terminal seen focused while the mode was off. pane.go moves the focus before it sends "focus". @type {string | null} */
    this.lastTerminal = null;
    this.handle = cx.focus_handle();
    this.scroll = ScrollHandle.new();
    /** The sidebar's scope: the tab on screen or every tab. @type {"tab" | "all"} */
    this.scope = "tab";
    if (this.sidebar) { try { if (localStorage.getItem(SCOPE_KEY) === "all") this.scope = "all"; } catch { /* No storage: the default scope */ } }
    /** The Recent list replaces the cards. */
    this.showRecent = false;
    /** @type {HistoryRecord[]} */
    this.recent = [];
    /** Whether the first reload ended. The Dock badge and the sound wait for it so old questions stay quiet. */
    this.loaded = false;
    /** The number on the Dock badge, 0 when there is none. @type {number} */
    this.badged = 0;
    this.badge = true;
    this.sound = true;
    /** The questions the sound was played for. @type {Set<string>} */
    this.sounded = new Set();
    /** @type {string} */
    this.signature = "";
    /** @type {string} */
    this.viewSignature = "";
    /** @type {Set<string>} */
    this.openedFor = new Set();
    /** @type {string | null | undefined} */
    this.syncedTab = undefined;
    /** @type {number | null} */
    this.retryAt = null;
    /** @type {string | null} */
    this.selSig = null;
    this.selSince = 0;
    /** @type {string | null} */
    this.chipFor = null;
    /** @type {string | null} */
    this.chipId = null;
    /** Comment button diagnostics, stored in sidebar.json. @type {string | null} */
    this.chipState = null;
    /** @type {{ sig: string; at: number } | null} */
    this.lastSelection = null;
    /** @type {number | null} */
    this.lockSince = null;
    /** @type {string | null} */
    this.lastError = null;
    /** @type {AsyncCx | null} */
    this.cxForCalls = null;
    this.syncing = false;
    this.resync = false;
    this.commentChip = true;
    /** @type {Map<string, Entry>} */
    this.entries = new Map();
    /** @type {Set<string>} */
    this.notified = new Set();
    /** Cards this copy is delivering now, so its own reload does not start a second delivery. @type {Set<string>} */
    this.delivering = new Set();
    /** When this copy first found each delivery turn taken. fs has no stat, so a stuck turn is timed here. @type {Map<string, number>} */
    this.turns = new Map();
    this.controls = new Controls();
    /** @type {Host} */
    this.host = {
      theme: colors(),
      controls: this.controls,
      toggles: new Map(),
      dispatch: (entry, c, ctx, cx) => this.dispatch(entry, c, ctx, cx),
      changed: (entry, cx) => { prepare(entry, this.host); cx.notify(); },
      openUrl: (url, cx) => {
        const target = safeUrl(url);
        if (!target) { notify({ title: PANEL_NAME, body: "Blocked a link that is not http, https or mailto.", level: "warning", timeout: 5000 }); return; }
        try { cx.open_url(target); } catch {}
      },
      submitDefault: (entry, cx) => this.submitDefault(entry, cx),
      hints: new Map(),
    };
    if (p.example || checking()) {
      // Render all examples during the check to exercise the entire renderer.
      const names = p.example ? [String(p.example)] : Object.keys(EXAMPLES);
      const examples = /** @type {Record<string, unknown>} */ (EXAMPLES);
      for (const name of names) if (examples[name]) this.ingest("example", name, JSON.stringify(examples[name]), true);
      if (checking()) for (const record of this.controls.map.values()) if (record.kind === "datetime") record.open = true;
      return;
    }
    cx.spawn(async (cx) => {
      await fs.mkdir(this.base, { recursive: true }).catch(() => {});
      await this.reload(cx);
      for (;;) {
        await watchFolder(this.base);
        await this.reload(cx);
      }
    });
    cx.timer.every(10000, (cx) => { cx.spawn(async (cx) => this.reload(cx)); });
    cx.timer.every(TICK_MS, (cx) => this.tick(cx));
    if (this.terminal) {
      this.beat();
      cx.timer.every(HEARTBEAT_MS, () => this.beat());
    }
    if (this.sidebar) {
      this.sidebarBeat();
      cx.timer.every(SIDEBAR_BEAT_MS, () => this.sidebarBeat());
    }
    // Commands: pane.go and the Focus Huddle palette entry send "focus". The Toggle Huddle Scope and
    // Toggle Huddle Recent entries send "scope" and "recent", the same as the header buttons.
    cx.spawn(async (cx) => {
      for (;;) {
        const command = await nextCommand();
        if (command === "focus") this.enterKeyboard(cx);
        else if (command === "scope" && this.sidebar) this.setScope(this.scope === "all" ? "tab" : "all", cx);
        else if (command === "recent") this.toggleRecent(cx);
      }
    });
  }

  async close() {
    if (this.terminal && !props()?.example && !checking()) await fs.unlink(this.presencePath()).catch(() => {});
    if (this.sidebar) await fs.unlink(this.data + "/sidebar.json").catch(() => {});
    // Only the copy that put the number there takes it away. Known race on a reload: if the new copy sets its
    // number before this close runs, this null erases it, and it comes back only when the total changes.
    if (this.sidebar && this.badged) { try { setBadge(null); } catch {} this.badged = 0; }
  }

  /** The sidebar heartbeat lets the CLI defer opening and closing the sidebar to the mod. */
  sidebarBeat() {
    fs.mkdir(this.data, { recursive: true }).then(() => fs.writeFile(this.data + "/sidebar.json", JSON.stringify({ at: Date.now(), tab: this.tab, error: this.lastError, chip: this.chipState ?? null, lastSelection: this.lastSelection ?? null, selection: focused()?.selection ?? null, focusedTerminal: focused()?.terminal ?? null }))).catch(() => {});
  }

  /**
   * The terminal's tab, or null if it is outside this screen's tabs.
   * @param {string} terminal @returns {string | null}
   */
  tabOf(terminal) {
    return panes().find((p) => p.terminal === terminal)?.tab ?? agents().find((a) => a.address === terminal)?.tab ?? null;
  }

  /**
   * Hide cards for closed terminals because nobody is waiting for an answer and
   * agent.focus would fail. Treat remote terminals as active.
   * @param {string} terminal
   */
  alive(terminal) {
    if (terminal.includes("/")) return true;
    try {
      return terminals().some((t) => t.address === terminal && !/exit|dead|finish|gone/i.test(String(t.state ?? "")))
        || agents().some((a) => a.address === terminal);
    } catch {
      return true;
    }
  }

  /** Cards whose terminal still exists. Examples belong to no terminal, so the closed-terminal filter must not hide them. */
  live() {
    return [...this.entries.values()].filter((e) => e.example || this.alive(e.terminal));
  }

  /**
   * The cards of the tab on screen. The sidebar opens and closes by these alone, whatever the scope. A
   * single-agent panel shows all questions for that agent.
   */
  onScreen() {
    const all = this.live();
    if (!this.sidebar) return all;
    return all.filter((e) => this.tabOf(e.terminal) === this.tab);
  }

  /** The cards the panel shows: the tab on screen, or every tab with the All Tabs scope. */
  displayed() {
    return this.sidebar && this.scope === "all" ? this.live() : this.onScreen();
  }

  /**
   * A sent answer disappears shortly after submission. Surfaces with keep stay open.
   * @param {Entry} entry
   */
  visible(entry) {
    return entry.status === "pending" || entry.kept || Date.now() - (entry.sentAt ?? 0) < CLOSE_AFTER_MS;
  }

  /**
   * Periodically check for tab changes, expired answers and new questions in this tab.
   * @param {AsyncCx} cx
   */
  tick(cx) {
    if (this.sidebar) { this.watchSelection(); this.signal(); }
    const now = focused();
    if (this.keyboard) {
      let focus = false;
      try { focus = this.handle.is_focused(); } catch { focus = false; }
      if (focus) this.keyboardSeen = true;
      // The keyboard went elsewhere (a click on another pane, a popup). The first frame after the mode went on has no focus yet.
      else if (this.keyboardSeen || Date.now() - this.keyboardAt > KEYBOARD_GRACE_MS) this.endKeyboard(cx);
    } else if (now?.terminal) this.lastTerminal = now.terminal;
    const tab = now?.tab ?? null;
    if (tab !== this.tab) { this.tab = tab; this.selected = null; }
    const stamp = (/** @type {Entry} */ e) => e.key + "@" + e.createdAt + ":" + e.status;
    // The view redraws when any card shown changes. The sidebar syncs only when a card of the tab on screen does.
    const view = this.displayed().filter((e) => this.visible(e)).map(stamp).join(",");
    if (view !== this.viewSignature) { this.viewSignature = view; cx.notify(); }
    const active = this.onScreen().filter((e) => this.visible(e)).map(stamp);
    const signature = (this.tab ?? "") + "|" + active.join(",");
    const retry = this.retryAt && Date.now() >= this.retryAt;
    if (signature === this.signature && !retry) return;
    this.retryAt = null;
    this.signature = signature;
    cx.notify();
    if (this.sidebar) cx.spawn(async (cx) => this.sync(cx));
  }

  /**
   * Comment in Huddle appears near the pointer after you select text and release
   * the pointer in an agent terminal. The button leaves keyboard focus in the terminal
   * so Cmd+C still works. It disappears when the selection changes or clears.
   */
  watchSelection() {
    const f = focused();
    const sel = f?.selection ?? null;
    const terminal = f?.terminal ?? null;
    const sig = sel && terminal && (sel.start.row !== sel.end.row || sel.start.col !== sel.end.col) ? terminal + ":" + JSON.stringify(sel) : null;
    if (sig !== this.selSig) {
      if (sig) this.lastSelection = { sig, at: Date.now() };
      this.selSig = sig;
      this.selSince = Date.now();
      if (this.chipId && this.chipFor !== sig) this.closeChip();
      return;
    }
    if (!sig || this.chipFor === sig || Date.now() - this.selSince < 450) return;
    if (!agents().some((a) => a.address === terminal)) { this.chipState = "No agent in " + terminal + " (agents: " + agents().map((a) => a.address).join(", ") + ")"; return; }
    if (this.commentChip === false) { this.chipState = "Disabled in config"; return; }
    let at = null;
    try { const p = window.mouse_position(); at = { x: Math.round(p.x) + 10, y: Math.round(p.y) + 14 }; } catch { at = null; }
    this.chipFor = sig;
    if (terminal.includes("/")) return; // Local hc send cannot reach remote terminals.
    try {
      this.chipId = openOverlay({ mod: "huddle", props: { role: "comment-chip", terminal, selection: sel }, kind: "window", frame: "none", width: 196, height: 36, ...(at ? { at } : {}) });
      this.chipState = "Opened " + this.chipId + " at " + JSON.stringify(at);
    } catch (error) {
      this.chipState = "openOverlay failed: " + describe(error);
    }
  }

  closeChip() {
    if (this.chipId) { try { closeOverlay(this.chipId); } catch {} }
    this.chipId = null;
  }

  /** @param {Theme} t @returns {El} */
  renderChip(t) {
    return h_flex().id("huddle-chip").size_full().px(12).gap(7).items_center().justify_center().rounded(9).cursor_pointer()
      .bg(t.popover ?? t.background).border_1().border_color(t.accent).hover((s) => s.bg(t.hover))
      .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
      .on_click((_e, cx) => this.startComment(cx))
      .child(svg(icon("_sparkles")).size(13).text_color(t.accent))
      .child(div().text_size(12.5).font_medium().text_color(t.foreground).child("Comment in Huddle"));
  }

  /**
   * Verify that the focus and selection still match the button, then copy the
   * selection and open a comment card. Restore the clipboard if it still holds the copied text.
   * @param {Cx} cx
   */
  startComment(cx) {
    const terminal = this.chipTerminal;
    const f = focused();
    const overlay = props()?.overlay;
    /** @param {string} message */
    const fail = (message) => {
      notify({ title: "Comment in Huddle", body: message, level: "warning", timeout: 5000 });
      if (overlay) closeOverlay(overlay);
    };
    if (!terminal || f?.terminal !== terminal || JSON.stringify(f?.selection ?? null) !== this.chipSelection) return fail("The selection changed. Select the text again.");
    /** @type {string | undefined} */
    let previous;
    try { previous = cx.read_from_clipboard(); } catch { previous = undefined; }
    const marker = "huddle-copy-marker-" + Date.now();
    try { cx.write_to_clipboard(marker); } catch {}
    run("terminal.copy");
    cx.spawn(async (cx) => {
      /** @type {string | undefined} */
      let quote;
      for (let i = 0; i < 6; i++) {
        try { quote = cx.read_from_clipboard?.(); } catch { quote = undefined; }
        if (quote !== undefined && quote !== marker) break;
        await cx.sleep(60);
      }
      // Restore the clipboard only if it still holds the text just copied.
      try {
        const now = cx.read_from_clipboard?.();
        if (previous !== undefined && (now === quote || now === marker)) cx.write_to_clipboard?.(previous);
      } catch {}
      const text = quote === undefined || quote === marker ? "" : String(quote).trim();
      if (!text) return fail("Could not copy the selected text.");
      try {
        await this.writeCommentDraft(terminal, text);
      } catch (error) {
        return fail("Could not open the comment: " + describe(error));
      }
      run("terminal.clear_selection", { terminal });
      if (overlay) closeOverlay(overlay);
    });
  }

  /** @param {string} terminal @param {string} quote */
  async writeCommentDraft(terminal, quote) {
    const surfaceId = "c" + Date.now().toString(36);
    quote = quote.length > 20000 ? quote.slice(0, 20000) + "\n…" : quote;
    const shown = quote.length > 4000 ? quote.slice(0, 4000) + "\n…" : quote;
    const envelope = {
      protocol: "herdr-huddle/1", surfaceId, terminal, title: "Comment on Selection", agent: /** @type {string | null} */ (null), source: "comment", kind: "comment",
      createdAt: Date.now(), updatedAt: Date.now(),
      messages: [{ version: "1.0", createSurface: { surfaceId, catalogId: "https://a2ui.org/specification/v1_0/catalogs/basic/catalog.json", components: [
        { id: "root", component: "Column", children: ["quote", "comment", "actions"] },
        { id: "quote", component: "Text", variant: "caption", text: shown.split("\n").map((l) => "> " + l).join("\n") },
        { id: "comment", component: "TextField", label: "Comment", variant: "longText", value: { "@path": "/comment" },
          "@checks": [{ condition: { "@call": "required", args: { value: { "@path": "/comment" } } }, message: "Enter a comment." }] },
        { id: "cancelText", component: "Text", text: "Cancel" },
        { id: "cancel", component: "Button", variant: "borderless", child: "cancelText", action: { event: { name: "herdr.dismiss" } } },
        { id: "sendText", component: "Text", text: "Send to Agent" },
        { id: "send", component: "Button", variant: "primary", child: "sendText", action: { event: { name: "herdr.comment", context: { comment: { "@path": "/comment" } } } } },
        { id: "actions", component: "Row", justify: "end", children: ["cancel", "send"] },
      ], dataModel: { comment: "", quote } } }],
    };
    const dir = this.base + "/" + terminal + "/inbox";
    await fs.mkdir(dir, { recursive: true });
    await writeTextFile(dir + "/" + surfaceId + ".json", JSON.stringify(envelope), null);
  }

  /**
   * Send the comment and quoted selection to the agent's terminal.
   * @param {Entry} entry @param {string} comment
   */
  async deliverComment(entry, comment) {
    await this.deliverText(entry.terminal, "Comment on this selection:\n" + quoted(entry) + "\n\n" + comment.trim());
  }

  /**
   * Send one message with all comments numbered in the order they were created.
   * @param {Entry[]} notes
   */
  async deliverComments(notes) {
    const parts = notes.map((e, i) => (i + 1) + ".\n" + quoted(e) + "\n\n" + commentOf(e).trim());
    await this.deliverText(notes[0].terminal, "Comments on these selections:\n\n" + parts.join("\n\n"));
  }

  /** @param {string} terminal @param {string} message */
  async deliverText(terminal, message) {
    // Verify that the agent is still running so a shell cannot receive the text as a command.
    if (!agents().some((a) => a.address === terminal)) throw new Error("The agent is no longer running in this terminal.");
    const sent = await hc(["send", terminal, message]);
    if (sent.code !== 0) throw new Error(sent.stderr || "hc send failed");
  }

  /**
   * Send all pending comments for a terminal. Show a warning and wait if any comment is empty.
   * @param {Entry[]} notes @param {Cx} cx
   */
  sendAllComments(notes, cx) {
    if (notes.some((e) => e.sending)) return;
    const empty = notes.filter((e) => !commentOf(e).trim());
    if (empty.length) { for (const e of empty) e.showAllErrors = true; cx.notify(); return; }
    for (const e of notes) e.sending = true;
    cx.notify();
    cx.spawn(async (cx) => {
      try {
        await this.deliverComments(notes);
        for (const e of notes) {
          await this.recordHistory(e, { name: "herdr.comment", context: { comment: commentOf(e).trim() } }, Date.now());
          await fs.unlink(this.base + "/" + e.terminal + "/inbox/" + safe(e.surfaceId) + ".json").catch(() => {});
          e.status = "sent";
          e.sentAt = Date.now();
        }
      } catch (error) {
        notes[0].errors.push("Could not send the comments: " + describe(error));
      }
      for (const e of notes) e.sending = false;
      cx.notify();
    });
  }

  /** @param {AsyncCx} cx */
  async sync(cx) {
    if (this.syncing) { this.resync = true; return; }
    this.syncing = true;
    try {
      do { this.resync = false; await this.syncOnce(cx); } while (this.resync);
    } catch {
      // The layout is unavailable. Retry when it next changes.
    } finally {
      this.syncing = false;
    }
  }

  /**
   * Open Huddle when a question arrives in the active tab or when switching to a tab
   * with an open question. Restore the sidebar if we opened it and the tab has no questions.
   * Follow Huddle's config.json. The open values none and pane leave the sidebar alone. The closePanel setting controls whether it closes.
   * @param {AsyncCx} cx
   */
  async syncOnce(cx) {
    const config = await this.readConfig();
    this.commentChip = config.commentChip && config.enabled;
    if (!config.enabled || config.open === "none" || config.open === "pane") return;
    if (this.syncedTab !== this.tab) { this.syncedTab = this.tab; this.openedFor = new Set(); }
    const here = this.onScreen();
    const pending = here.filter((e) => e.status === "pending").map((e) => e.key + "@" + e.createdAt);
    const busy = here.some((e) => this.visible(e) && !e.kept);
    if (pending.some((k) => !this.openedFor.has(k))) {
      const opened = await this.withSidebarLock(() => this.openSidebar(cx), cx);
      // Mark the sidebar open once it displays Huddle. Otherwise, retry shortly.
      if (opened) for (const k of pending) this.openedFor.add(k);
      else this.retryAt = Date.now() + 2000;
    } else if (!busy && config.closePanel) {
      await this.withSidebarLock(() => this.restoreSidebar(), cx);
    }
  }

  /** @returns {Promise<PanelConfig>} */
  async readConfig() {
    /** @type {unknown} */
    let raw = null;
    try { raw = JSON.parse((await readTextFile(this.data + "/config.json")) ?? "null"); } catch { raw = null; }
    const r = /** @type {Record<string, unknown>} */ (raw && typeof raw === "object" ? raw : {});
    return { enabled: r.enabled !== false, open: typeof r.open === "string" ? r.open : "auto", closePanel: r.closePanel !== false, commentChip: r.commentChip !== false, history: r.history !== false, badge: r.badge !== false, sound: r.sound !== false };
  }

  /**
   * Share the CLI lock (data/huddle/.sidebar-lock) for sidebar state. Return the result of body, or false if the lock is unavailable.
   * @template T
   * @param {() => Promise<T>} body @param {AsyncCx} cx @returns {Promise<T | false>}
   */
  async withSidebarLock(body, cx) {
    const lock = this.data + "/.sidebar-lock";
    for (let attempt = 0; attempt < 40; attempt++) {
      let got = false;
      try { await fs.mkdir(lock); got = true; } catch { got = false; }
      if (got) {
        this.lockSince = null;
        try { return await body(); } finally { await fs.rmdir(lock).catch(() => {}); }
      }
      this.lockSince = this.lockSince ?? Date.now();
      // Remove stale locks after 10 s, matching the CLI's behavior.
      if (Date.now() - this.lockSince > 10000) { await fs.rmdir(lock).catch(() => {}); this.lockSince = null; }
      await cx.sleep(50);
    }
    return false;
  }

  /**
   * The sidebar block in the active layout, with user changes applied from layouts/.state.
   * @returns {Promise<SidebarState | null>}
   */
  async sidebarState() {
    const name = shownLayoutName();
    if (!name) return null;
    /** @type {{ file?: LayoutNode; nodes?: Record<string, NodeState> } | null} */
    let saved = null;
    try { saved = JSON.parse((await readTextFile(appHome() + "/layouts/.state/" + name + ".json")) ?? "null"); } catch { saved = null; }
    /** @type {LayoutNode | null} */
    let base = saved?.file ?? null;
    if (!base) { try { base = JSON.parse((await readTextFile(appHome() + "/layouts/" + name + ".json")) ?? "null"); } catch { base = null; } }
    if (!base) base = /** @type {LayoutNode | null} */ (layout());
    const root = withState(base, saved?.nodes ?? {});
    const target = findSidebarBlock(root);
    return target ? { ...target, layout: name, userSized: (/** @type {string} */ id) => Boolean(saved?.nodes?.[id]?.size) } : null;
  }

  /**
   * Return true when the sidebar displays Huddle.
   * @param {AsyncCx} cx @returns {Promise<boolean>}
   */
  async openSidebar(cx) {
    const state = await this.sidebarState();
    if (!state) return true;
    if (state.showing) return true;
    const restore = this.data + "/layout-restore.json";
    if (!(await fs.exists(restore).catch(() => false))) {
      /** @type {RestoreSnapshot} */
      const snapshot = { layout: state.layout, child: state.child, stacks: state.stacks.map((s) => ({ stack: s.stack, active: s.active })), hidden: state.hidden, at: Date.now() };
      // Open the sidebar only after saving the snapshot needed to restore it.
      try { await fs.writeFile(restore, JSON.stringify(snapshot)); } catch { return false; }
    }
    for (const s of state.stacks) if (s.active !== s.child) run("layout.select", { stack: s.stack, child: s.child });
    for (const id of state.hidden) run("layout.show", { id });
    // Use a default width on first open. Herdr saves the user's width after a resize.
    if (state.sized && !state.userSized(state.sized.id) && state.sized.px < COMFORTABLE_WIDTH) run("layout.resize", { id: state.sized.id, px: COMFORTABLE_WIDTH });
    await cx.sleep(250);
    return Boolean((await this.sidebarState())?.showing);
  }

  /**
   * Close Panel restores the sidebar or hides it when no snapshot exists.
   * @param {AsyncCx} cx
   */
  async closeSidebar(cx) {
    await this.withSidebarLock(async () => {
      const restore = this.data + "/layout-restore.json";
      if (await fs.exists(restore).catch(() => false)) { await this.restoreSidebar(); return; }
      const state = await this.sidebarState();
      const id = state?.sized?.id;
      if (id) run("layout.hide", { id });
    }, cx);
  }

  async restoreSidebar() {
    const restore = this.data + "/layout-restore.json";
    if (!(await fs.exists(restore).catch(() => false))) return;
    /** @type {Partial<RestoreSnapshot> | null} */
    let saved = null;
    try { saved = JSON.parse(String(await fs.readFile(restore, "utf8"))); } catch { saved = null; }
    const state = await this.sidebarState();
    if (!state) return;
    // The snapshot belongs to a different layout. Keep it until that layout is active again.
    if (saved && saved.layout && saved.layout !== state.layout) return;
    await fs.unlink(restore).catch(() => {});
    // Preserve any sidebar changes made while the question was open.
    if (!saved || !state.showing || saved.child !== state.child) return;
    for (const s of saved.stacks ?? []) if (s.active && s.active !== state.child) run("layout.select", { stack: s.stack, child: s.active });
    for (const id of saved.hidden ?? []) run("layout.hide", { id });
  }

  presencePath() { return this.base + "/" + this.terminal + "/panel.json"; }

  beat() {
    const path = this.presencePath();
    const body = JSON.stringify({ terminal: this.terminal, at: Date.now() });
    fs.mkdir(this.base + "/" + this.terminal, { recursive: true }).then(() => fs.writeFile(path, body)).catch(() => {});
  }

  /** @param {AsyncCx} cx */
  async reload(cx) {
    this.cxForCalls = cx;
    try { await this.reloadInner(); this.lastError = null; } catch (error) { this.lastError = String(error instanceof Error ? error.stack ?? error.message : error); }
    // The envelope may have gained deliver after the last ingest, so look at the files again.
    try { await this.reconcile(cx); } catch (error) { this.lastError = String(error instanceof Error ? error.stack ?? error.message : error); }
    if (this.showRecent) await this.loadRecent();
    if (this.sidebar) {
      try { const config = await this.readConfig(); this.badge = config.badge; this.sound = config.sound; } catch { /* Keep the last settings */ }
      // Questions already waiting when the panel starts do not ring: only the ones that arrive later.
      if (!this.loaded) { this.loaded = true; this.sounded = new Set(this.waiting().map((e) => e.key + "@" + e.createdAt)); }
    }
    cx.notify();
  }

  /** The questions waiting for an answer in every terminal that is still alive. */
  waiting() {
    return [...this.entries.values()].filter((e) => !e.example && e.kind === "ask" && e.status === "pending" && this.alive(e.terminal));
  }

  /**
   * Set the Dock badge to the number of waiting questions, only when the number changes, and play the
   * blocked sound once for the questions that arrived since the last tick. Only the sidebar copy calls it.
   */
  signal() {
    if (!this.loaded) return;
    const waiting = this.waiting();
    const count = this.badge ? waiting.length : 0;
    if (count !== this.badged) {
      try { setBadge(count ? String(count) : null); this.badged = count; } catch { /* The platform has no badge */ }
    }
    const fresh = waiting.map((e) => e.key + "@" + e.createdAt).filter((k) => !this.sounded.has(k));
    for (const k of fresh) this.sounded.add(k);
    if (fresh.length && this.sound) { try { playSound("blocked"); } catch { /* No sound */ } }
  }

  /** Read the newest records of data/huddle/history. A single agent's panel keeps only that terminal's. */
  async loadRecent() {
    const dir = this.data + "/history";
    /** @type {string[]} */
    let names = [];
    try { names = await fs.readdir(dir); } catch { names = []; }
    /** @type {HistoryRecord[]} */
    const records = [];
    for (const name of newestFirst(names)) {
      if (records.length >= RECENT_LIMIT) break;
      const text = await readTextFile(dir + "/" + name).catch(() => /** @type {string | null} */ (null));
      const record = text ? readRecord(text) : null;
      if (!record || (this.terminal && record.terminal !== this.terminal)) continue;
      records.push(record);
    }
    this.recent = records;
  }

  /** @param {Cx} cx */
  toggleRecent(cx) {
    this.showRecent = !this.showRecent;
    cx.notify();
    if (this.showRecent) cx.spawn(async (cx) => { await this.loadRecent(); cx.notify(); });
  }

  /** @param {"tab" | "all"} scope @param {Cx} cx */
  setScope(scope, cx) {
    if (scope === this.scope) return;
    this.scope = scope;
    this.selected = null;
    try { localStorage.setItem(SCOPE_KEY, scope); } catch { /* Not remembered */ }
    cx.notify();
  }

  async reloadInner() {
    const seen = new Set();
    /** @type {string[]} */
    let terminalsDirs = [];
    try { terminalsDirs = await fs.readdir(this.base); } catch { terminalsDirs = []; }
    for (const terminal of terminalsDirs) {
      if (this.terminal && terminal !== this.terminal) continue;
      /** @type {string[]} */
      let files = [];
      try { files = await fs.readdir(this.base + "/" + terminal + "/inbox"); } catch { continue; }
      for (const file of files) {
        if (!file.endsWith(".json")) continue;
        const text = await readTextFile(this.base + "/" + terminal + "/inbox/" + file).catch(() => /** @type {string | null} */ (null));
        if (!text) continue;
        const key = this.ingest(terminal, file.slice(0, -5), text, false);
        if (key) seen.add(key);
      }
    }
    await this.readReplies(terminalsDirs);
    for (const [key, entry] of this.entries) {
      if (entry.example || seen.has(key)) continue;
      this.controls.releaseSurface(key);
      this.entries.delete(key);
    }
  }

  /**
   * An outbox reply for this surface generation counts as sent even after the mod reopens.
   * @param {string[]} terminalsDirs
   */
  async readReplies(terminalsDirs) {
    for (const terminal of terminalsDirs) {
      if (this.terminal && terminal !== this.terminal) continue;
      /** @type {string[]} */
      let files = [];
      try { files = await fs.readdir(this.base + "/" + terminal + "/outbox"); } catch { continue; }
      for (const file of files) {
        const match = /^(.+)\.(\d+)\.json$/.exec(file);
        if (!match) continue;
        const entry = this.entries.get(terminal + "/" + match[1]);
        if (!entry || entry.status !== "pending") continue;
        const text = await readTextFile(this.base + "/" + terminal + "/outbox/" + file).catch(() => /** @type {string | null} */ (null));
        /** @type {{ createdAt?: number; message?: { action?: { name?: unknown } } } | null} */
        let reply = null;
        try { reply = text ? JSON.parse(text) : null; } catch { reply = null; }
        if (reply?.createdAt !== entry.createdAt) continue;
        // Only an action closes the card. Function messages (callAgentFunction, rendererFunctionResponse) leave it open.
        const actionName = reply?.message?.action?.name;
        if (typeof actionName !== "string") continue;
        // An info card stays open until the user closes it.
        if (entry.kind === "info" && actionName !== "herdr.dismiss") continue;
        entry.status = "sent";
        entry.sentAt = entry.sentAt ?? Number(match[2]);
      }
    }
  }

  /**
   * Read a CLI envelope and apply new messages. Return the entry key.
   * @param {string} terminal @param {string} fileId @param {string} text @param {boolean} example
   * @returns {string | null}
   */
  ingest(terminal, fileId, text, example) {
    /** @type {Envelope} */
    let envelope;
    try { envelope = JSON.parse(text); } catch { return this.entries.has(terminal + "/" + fileId) ? terminal + "/" + fileId : null; }
    const surfaceId = String(envelope.surfaceId ?? fileId);
    const key = terminal + "/" + surfaceId;
    let entry = this.entries.get(key);
    if (!entry || entry.createdAt !== envelope.createdAt) {
      if (entry) this.controls.releaseSurface(key);
      entry = { key, terminal, surfaceId, createdAt: envelope.createdAt, applied: 0, surface: new Surface(surfaceId), status: "pending", touched: new Set(), local: new Map(), showAllErrors: false, errors: [], example };
      this.entries.set(key, entry);
    }
    entry.title = envelope.title ?? null;
    entry.agent = envelope.agent ?? null;
    entry.source = envelope.source ?? "cli";
    entry.kind = envelope.kind === "info" || envelope.kind === "comment" ? envelope.kind : "ask";
    entry.quick = Array.isArray(envelope.quick) ? envelope.quick : undefined;
    entry.deliver = envelope.deliver === "terminal";
    const messages = Array.isArray(envelope.messages) ? envelope.messages : [];
    if (messages.length > entry.applied) {
      for (const message of messages.slice(entry.applied)) {
        const error = entry.surface.apply(message);
        if (error) entry.errors.push(error);
      }
      entry.applied = messages.length;
      const answered = entry.waitingCall && entry.surface.agentResponses.get(entry.waitingCall);
      if (answered) {
        entry.waitingCall = null;
        if (answered.error) entry.errors.push("The agent reported an error: " + String(answered.error.message ?? answered.error.code ?? ""));
      }
      if (entry.surface.rendererCalls.length && this.cxForCalls) this.answerRendererCalls(entry, this.cxForCalls);
      if (entry.status === "sent" && envelope.answeredAt === undefined) entry.status = "pending";
      prepare(entry, this.host);
    }
    if (envelope.answeredAt) { entry.status = "sent"; entry.kept = true; entry.sentAt = entry.sentAt ?? envelope.answeredAt; }
    if (!example && entry.kind === "ask" && entry.status === "pending" && !this.notified.has(key + "@" + entry.createdAt)) {
      this.notified.add(key + "@" + entry.createdAt);
      const who = this.agentName(terminal, entry.agent);
      notify({ title: who + " needs your input", body: entry.title ?? "There is a question in Huddle.", level: "info", timeout: 6000, action: { name: "agent.focus", args: { terminal } } });
    }
    return key;
  }

  /** @param {string} terminal @param {string | null} [fallback] @returns {string} */
  agentName(terminal, fallback) {
    const agent = agents().find((a) => a.address === terminal);
    return agent?.program?.name ?? panes().find((p) => p.terminal === terminal)?.program?.name ?? fallback ?? "The agent";
  }

  /** @param {Entry} entry @param {Component} c @param {EvalContext} ctx @param {Cx} cx */
  dispatch(entry, c, ctx, cx) {
    if (entry.status !== "pending") return;
    /** @type {{ functionCall?: { "@call"?: unknown; args?: JsonObject }; event?: { name: string; context?: JsonObject; userMessage?: JsonValue } }} */
    const action = c.action && typeof c.action === "object" && !Array.isArray(c.action) ? c.action : {};
    if (action.functionCall && typeof action.functionCall["@call"] === "string") {
      const name = String(action.functionCall["@call"]);
      if (RENDERER_FUNCTIONS.has(name)) {
        callFunction(name, action.functionCall.args ?? {}, { ...ctx, openUrl: (url) => this.host.openUrl(url, cx) });
        cx.notify();
        return;
      }
      // Request an unsupported function from the agent via callAgentFunction and wait for agentFunctionResponse.
      if (entry.waitingCall) return;
      const args = Object.fromEntries(Object.entries(action.functionCall.args ?? {}).map(([k, v]) => [k, evaluate(v, ctx)]));
      const functionCallId = "f" + Date.now().toString(36) + Math.random().toString(36).slice(2, 5);
      entry.waitingCall = functionCallId;
      this.writeReply(entry, { version: "1.0", callAgentFunction: { surfaceId: entry.surfaceId, functionCallId, callFunction: { "@call": name, args } } }, cx);
      cx.notify();
      return;
    }
    if (!action.event || typeof action.event.name !== "string") return;
    if ((c.variant ?? "default") === "primary") {
      const invalid = invalidInputs(entry, this.host.controls);
      if (invalid.length) { entry.showAllErrors = true; cx.notify(); return; }
    }
    const message = buildAction(entry.surface, c.id, action.event, ctx);
    const comments = commentsOf(entry, this.host.controls);
    if (Object.keys(comments).length) message.action.metadata = { extensions: { herdr_comments: comments } };
    this.send(entry, message, cx);
  }

  /**
   * Enter in a text field triggers the primary button if the surface has exactly one.
   * @param {Entry} entry @param {Cx} cx
   */
  submitDefault(entry, cx) {
    const primaries = [...entry.surface.components.values()].filter((c) => c.component === "Button" && c.variant === "primary"
      && c.action && typeof c.action === "object" && !Array.isArray(c.action) && c.action.event);
    const ctx = { surface: entry.surface, base: "/", index: 0 };
    // Enter must not bypass the checks that keep the button disabled.
    if (primaries.length === 1 && failedChecks(primaries[0], ctx).length === 0) this.dispatch(entry, primaries[0], ctx, cx);
  }

  /** @param {Entry} entry @param {string} name @param {Cx} cx */
  dismiss(entry, name, cx) {
    if (entry.status !== "pending") return;
    /** @type {ActionMessage} */
    const message = { version: "1.0", action: { name, surfaceId: entry.surfaceId, sourceComponentId: "herdr.panel", timestamp: new Date().toISOString(), context: {} } };
    this.send(entry, message, cx);
  }

  /**
   * Write a renderer-to-agent message to the outbox and leave the card state intact.
   * @param {Entry} entry @param {OutgoingMessage} message @param {Cx} cx
   */
  writeReply(entry, message, cx) {
    if (entry.example) return;
    const dir = this.base + "/" + entry.terminal + "/outbox";
    const body = replyBody(entry.surface, entry.surfaceId, entry.createdAt, message);
    cx.spawn(async (cx) => {
      try {
        await fs.mkdir(dir, { recursive: true });
        await writeTextFile(dir + "/" + safe(entry.surfaceId) + "." + Date.now() + "-" + Math.random().toString(36).slice(2, 7) + ".json", body, null);
      } catch (error) {
        entry.errors.push("Could not write the message for the agent: " + describe(error));
      }
      cx.notify();
    });
  }

  /**
   * Execute the agent's callRendererFunction and return a rendererFunctionResponse.
   * @param {Entry} entry @param {Cx} cx
   */
  answerRendererCalls(entry, cx) {
    const calls = entry.surface.rendererCalls.splice(0);
    cx.spawn(async (cx) => {
      // Store completed calls by generation so they run only once across mod reloads.
      const ledger = this.base + "/" + entry.terminal + "/calls-" + safe(entry.surfaceId) + "-" + entry.createdAt + ".json";
      /** @type {string[]} */
      let handled = [];
      try { handled = JSON.parse((await readTextFile(ledger)) ?? "[]"); } catch { handled = []; }
      const fresh = calls.filter((c) => typeof c.call?.functionCallId === "string" && c.call.functionCallId && !handled.includes(c.call.functionCallId));
      if (!fresh.length) return;
      handled = handled.concat(fresh.map((c) => c.call.functionCallId));
      await fs.writeFile(ledger, JSON.stringify(handled)).catch(() => {});
      for (const item of fresh) this.answerRendererCall(entry, item, cx);
    });
  }

  /**
   * Evaluate the call against the dataModel snapshot taken when it arrived.
   * @param {Entry} entry @param {RendererCall} item @param {Cx} cx
   */
  answerRendererCall(entry, item, cx) {
    const call = item.call;
    /** @type {import("./model.js").Surface} */
    const surface = Object.assign(Object.create(Object.getPrototypeOf(entry.surface)), entry.surface, { dataModel: item.dataModel });
    const fn = call.callFunction ?? { "@call": "" };
    /** @type {FunctionResponse} */
    let response;
    try {
      if (!RENDERER_FUNCTIONS.has(fn["@call"])) throw new Error("Unknown renderer function: " + fn["@call"]);
      // The agent cannot open a link by itself. openUrl runs only from a click, in dispatch().
      if (fn["@call"] === "openUrl") throw new Error("openUrl needs a click from the user. Put it on a Button action.");
      const value = /** @type {JsonValue | undefined} */ (callFunction(fn["@call"], fn.args ?? {}, { surface, base: "/", index: 0 }));
      response = { functionCallId: call.functionCallId, value: value === undefined ? null : value };
    } catch (error) {
      response = { functionCallId: call.functionCallId, error: { code: "renderer_error", message: describe(error) } };
    }
    this.writeReply(entry, { version: "1.0", rendererFunctionResponse: response }, cx);
  }

  /** @param {Entry} entry @param {ActionMessage} message @param {Cx} cx */
  send(entry, message, cx) {
    if (entry.kind === "comment") return this.sendComment(entry, message, cx);
    if (entry.kind === "info" && message.action.name === "herdr.dismiss") return this.closeInfo(entry, cx);
    const closesCard = entry.kind !== "info" || message.action.name === "herdr.dismiss";
    if (closesCard) {
      entry.status = "sent";
      entry.sentAt = Date.now();
      entry.sentAs = message.action.name;
    }
    cx.notify();
    if (entry.example) return;
    const dir = this.base + "/" + entry.terminal + "/outbox";
    const body = replyBody(entry.surface, entry.surfaceId, entry.createdAt, message);
    // The reply and the history record share the time, so a copy that fails to deliver can find the record.
    const at = Date.now();
    cx.spawn(async (cx) => {
      /** @type {string | null} */
      let recorded = null;
      try {
        await fs.mkdir(dir, { recursive: true });
        // Record before the reply is visible: whoever delivers it may need to take the record back.
        if (closesCard) recorded = await this.recordHistory(entry, message.action, at);
        await writeTextFile(dir + "/" + safe(entry.surfaceId) + "." + at + ".json", body, null);
      } catch (error) {
        if (closesCard) entry.status = "pending";
        if (recorded) await fs.unlink(recorded).catch(() => {});
        entry.errors.push("Could not save the response: " + describe(error));
        cx.notify();
        return;
      }
      cx.notify();
      // The agent may have detached already, in which case nobody else will pick the reply up.
      if (closesCard) await this.reconcileEntry(entry, cx);
    });
  }

  /**
   * Record the answer in data/huddle/history/<answeredAtMs>-<surfaceId>.json. Return the path,
   * or null when history is off, the card leaves no record, or the write fails: history never
   * blocks an answer. Only the copy that took the click calls it.
   * @param {Entry} entry @param {PanelAction} action @param {number} at
   * @returns {Promise<string | null>}
   */
  async recordHistory(entry, action, at) {
    if (entry.example || checking()) return null;
    try {
      if (!(await this.readConfig()).history) return null;
      const record = historyRecord({
        surfaceId: entry.surfaceId, terminal: entry.terminal, agent: this.agentName(entry.terminal, entry.agent), title: entry.title ?? null,
        kind: entry.kind === "comment" ? "comment" : "ask", source: entry.source ?? "cli", askedAt: entry.createdAt, answeredAt: at,
        quick: entry.quick, redacted: hasObscuredField(entry.surface.components.values()),
      }, action, entry.surface.dataModel);
      if (!record) return null;
      const dir = this.data + "/history";
      await fs.mkdir(dir, { recursive: true });
      const path = dir + "/" + at + "-" + safe(entry.surfaceId) + ".json";
      await writeTextFile(path, JSON.stringify(record), null);
      return path;
    } catch {
      return null;
    }
  }

  /**
   * Deliver the answers of every closed card whose agent detached. Run after each reload.
   * @param {AsyncCx} cx
   */
  async reconcile(cx) {
    for (const entry of [...this.entries.values()]) {
      if (entry.example || entry.kind !== "ask" || entry.status !== "sent" || entry.kept) continue;
      await this.reconcileEntry(entry, cx);
    }
  }

  /**
   * One card: if its envelope says deliver and this generation has an action in the outbox, send the
   * answer to the agent's terminal and clear the files. This copy takes the turn with mkdir so only one
   * copy delivers; it then checks the files again, since another copy may have finished first.
   * @param {Entry} entry @param {AsyncCx | Cx} cx
   */
  async reconcileEntry(entry, cx) {
    if (entry.example || entry.kind !== "ask" || this.delivering.has(entry.key)) return;
    this.delivering.add(entry.key);
    try {
      await this.deliverIfDetached(entry);
    } catch (error) {
      entry.errors.push("Could not deliver the answer: " + describe(error));
    } finally {
      this.delivering.delete(entry.key);
      cx.notify();
    }
  }

  /** @param {Entry} entry */
  async deliverIfDetached(entry) {
    const file = this.base + "/" + entry.terminal + "/inbox/" + safe(entry.surfaceId) + ".json";
    const envelope = await this.readEnvelope(file);
    if (!envelope || envelope.createdAt !== entry.createdAt || envelope.answeredAt !== undefined || (envelope.kind ?? "ask") !== "ask") return;
    // Without deliver the agent still waits and its CLI takes the reply.
    if (envelope.deliver !== "terminal") return;
    const found = await this.outboxFiles(entry);
    const first = found.find((f) => "action" in f.message);
    if (!first) {
      // Another copy failed to deliver and took the reply away: this card is still waiting for an answer.
      if (entry.status === "sent" && Date.now() - (entry.sentAt ?? 0) > REOPEN_AFTER_MS) this.reopen(entry);
      return;
    }
    const turn = this.base + "/" + entry.terminal + "/deliver-" + safe(entry.surfaceId) + "-" + entry.createdAt;
    if (!(await this.takeTurn(turn))) return;
    try {
      // The copy that held the turn before us may have delivered and cleaned up while we waited.
      const again = await this.readEnvelope(file);
      const still = await readTextFile(first.path).catch(() => /** @type {string | null} */ (null));
      if (!again || again.createdAt !== entry.createdAt || again.deliver !== "terminal" || !still) return;
      const action = /** @type {ActionMessage} */ (first.message).action;
      const text = deliveryText({ surfaceId: entry.surfaceId, title: again.title ?? null, quick: again.quick }, action, first.dataModel);
      try {
        await this.deliverText(entry.terminal, text);
      } catch (error) {
        // Take the reply back before the card reopens, or the next reload marks it sent again.
        await fs.unlink(first.path).catch(() => {});
        await fs.unlink(this.data + "/history/" + first.at + "-" + safe(entry.surfaceId) + ".json").catch(() => {});
        this.reopen(entry);
        entry.errors.push("Could not deliver the answer: " + describe(error));
        return;
      }
      await fs.unlink(file).catch(() => {});
      for (const f of found) await fs.unlink(f.path).catch(() => {});
    } finally {
      await fs.rmdir(turn).catch(() => {});
      this.turns.delete(turn);
    }
  }

  /** Put a card back to waiting for an answer. @param {Entry} entry */
  reopen(entry) {
    entry.status = "pending";
    entry.sentAt = undefined;
    entry.sentAs = undefined;
  }

  /**
   * Take the delivery turn with mkdir, which fails when the folder exists. The mod's fs has no stat, so a
   * turn that stays taken for a minute is timed in memory and removed: its copy died holding it.
   * @param {string} turn @returns {Promise<boolean>}
   */
  async takeTurn(turn) {
    try { await fs.mkdir(turn); this.turns.delete(turn); return true; } catch { /* Taken, or the folder cannot be made */ }
    const since = this.turns.get(turn) ?? Date.now();
    this.turns.set(turn, since);
    if (Date.now() - since > TURN_STALE_MS) { await fs.rmdir(turn).catch(() => {}); this.turns.delete(turn); }
    return false;
  }

  /** @param {string} file @returns {Promise<Envelope | null>} */
  async readEnvelope(file) {
    const text = await readTextFile(file).catch(() => /** @type {string | null} */ (null));
    if (!text) return null;
    try { const parsed = JSON.parse(text); return parsed && typeof parsed === "object" ? parsed : null; } catch { return null; }
  }

  /**
   * The outbox files of this card's generation, oldest first. Files from earlier generations stay for the CLI to discard.
   * @param {Entry} entry @returns {Promise<OutboxFile[]>}
   */
  async outboxFiles(entry) {
    const dir = this.base + "/" + entry.terminal + "/outbox";
    /** @type {string[]} */
    let names = [];
    try { names = await fs.readdir(dir); } catch { return []; }
    const pattern = new RegExp("^" + safe(entry.surfaceId) + "\\.(\\d+)(-[a-z0-9]+)?\\.json$");
    /** @type {OutboxFile[]} */
    const out = [];
    for (const name of names) {
      const match = pattern.exec(name);
      if (!match) continue;
      const text = await readTextFile(dir + "/" + name).catch(() => /** @type {string | null} */ (null));
      /** @type {{ createdAt?: number; message?: OutgoingMessage; dataModel?: unknown } | null} */
      let reply = null;
      try { reply = text ? JSON.parse(text) : null; } catch { reply = null; }
      if (!reply?.message || reply.createdAt !== entry.createdAt) continue;
      out.push({ path: dir + "/" + name, at: Number(match[1]), message: reply.message, dataModel: reply.dataModel });
    }
    return out.sort((a, b) => a.at - b.at);
  }

  /**
   * Close an info card at once. Nobody waits for it, so there is no confirmation to show
   * and no reply to write: hide it now and remove its inbox file.
   * @param {Entry} entry @param {Cx} cx
   */
  closeInfo(entry, cx) {
    entry.status = "sent";
    entry.sentAs = "herdr.dismiss";
    entry.sentAt = 0; // Past CLOSE_AFTER_MS, so visible() drops it on this render.
    cx.notify();
    if (entry.example) return;
    cx.spawn(async (cx) => {
      await fs.unlink(this.base + "/" + entry.terminal + "/inbox/" + safe(entry.surfaceId) + ".json").catch(() => {});
      cx.notify();
    });
  }

  /**
   * Send the comment card as a message to the agent's terminal.
   * @param {Entry} entry @param {ActionMessage} message @param {Cx} cx
   */
  sendComment(entry, message, cx) {
    if (entry.sending) return;
    const name = message.action.name;
    const file = this.base + "/" + entry.terminal + "/inbox/" + safe(entry.surfaceId) + ".json";
    entry.sending = true;
    cx.notify();
    cx.spawn(async (cx) => {
      try {
        if (name === "herdr.comment") {
          await this.deliverComment(entry, String(message.action.context?.comment ?? ""));
          await this.recordHistory(entry, message.action, Date.now());
        }
        await fs.unlink(file).catch(() => {});
        entry.status = "sent";
        entry.sentAt = Date.now();
        entry.sentAs = name;
      } catch (error) {
        entry.errors.push("Could not send the comment: " + describe(error));
      }
      entry.sending = false;
      cx.notify();
    });
  }

  /**
   * What the panel draws: the cards of the scope, grouped by agent, and the group on show.
   * The keyboard reads the same view the render draws.
   */
  view() {
    const entries = this.displayed().filter((e) => this.visible(e)).sort(byAge);
    // Show one subtab per agent when multiple agents in this scope have questions.
    const groups = [...new Set(entries.map((e) => e.terminal))];
    /** @param {string} terminal */
    const pendingOf = (terminal) => entries.some((e) => e.terminal === terminal && asking(e));
    let selected = groups.includes(this.selected) ? this.selected : null;
    if (!selected) {
      const mine = focused()?.terminal ?? focused()?.agent ?? null;
      selected = mine && pendingOf(mine) ? mine : (entries.find(asking)?.terminal ?? groups[0] ?? null);
    }
    const shown = groups.length > 1 ? entries.filter((e) => e.terminal === selected) : entries;
    return { entries, groups, selected, pendingOf, shown };
  }

  /**
   * The cards the keyboard can act on, in the order shown, and the active one: the card picked with j/k,
   * or the first. The Recent list has no cards.
   * @param {Entry[]} shown
   */
  keyboardCards(shown) {
    const cards = this.showRecent ? [] : shown.filter((e) => e.status === "pending");
    return { cards, current: cards.find((e) => e.key === this.active) ?? cards[0] ?? null };
  }

  /**
   * A key pressed while the panel has the keyboard. Nothing acts while a text field has it.
   * @param {import("gpui-kit").KeyEvent} event @param {Cx} cx
   */
  onKey(event, cx) {
    if (this.role || !this.keyboard) return;
    const command = keyCommand(event.keystroke, this.controls.typing());
    if (!command) return;
    cx.stop_propagation();
    const view = this.view();
    const { cards, current } = this.keyboardCards(view.shown);
    switch (command.type) {
      case "next": case "prev": {
        const to = moveActive(cards.map((e) => e.key), current?.key ?? null, command.type === "next" ? 1 : -1);
        if (to === null) return;
        this.active = to;
        try { this.scroll.scroll_to_item(view.shown.findIndex((e) => e.key === to)); } catch { /* The list is not drawn yet */ }
        cx.notify();
        return;
      }
      case "choose": {
        const choice = current ? choicesFor(current, this.host)[command.n - 1] : null;
        if (current && choice) this.choose(current, choice, cx);
        return;
      }
      case "submit": if (current) this.submitDefault(current, cx); return;
      case "dismiss": if (current) this.dismiss(current, "herdr.dismiss", cx); return;
      case "terminal": if (current?.source === "hook") this.dismiss(current, "herdr.answerInTerminal", cx); return;
      case "leave": this.leaveKeyboard(cx); return;
    }
  }

  /**
   * Turn the keyboard mode on and give the handle the focus. The mode is marked and the panel redrawn first, then
   * the focus comes after a short wait: the handle only has an element once the root is drawn with track_focus.
   * "focus" arrives again after a popup over the panel closes, and then the mode is already on.
   * @param {AsyncCx} cx
   */
  enterKeyboard(cx) {
    if (!this.keyboard) {
      // pane.go has moved the keyboard before it sends "focus", so focused() may already be this panel.
      this.returnTo = focused()?.terminal ?? this.lastTerminal;
      this.keyboard = true;
      this.keyboardSeen = false;
      this.keyboardAt = Date.now();
    }
    cx.notify();
    cx.spawn(async (cx) => {
      await cx.sleep(KEYBOARD_FOCUS_DELAY_MS);
      if (!this.keyboard) return;
      try { this.handle.focus(); } catch { /* The handle has no element yet; the grace period ends the mode */ }
      cx.notify();
    });
  }

  /**
   * Turn the keyboard mode off. The root stops tracking focus and reading keys, as before the mode.
   * @param {Cx | AsyncCx} cx
   */
  endKeyboard(cx) {
    this.keyboard = false;
    this.keyboardSeen = false;
    cx.notify();
  }

  /**
   * Esc: end the mode and send the keyboard back to the terminal that had it, or to the pane on the left.
   * @param {Cx} cx
   */
  leaveKeyboard(cx) {
    const back = this.returnTo;
    this.returnTo = null;
    this.endKeyboard(cx);
    try {
      if (back && this.alive(back)) run("pane.focus", { terminal: back });
      else run("pane.go", { direction: "left" });
    } catch { /* The command failed: the keyboard stays where it is */ }
  }

  /**
   * Do what a click on the choice does.
   * @param {Entry} entry @param {Choice} choice @param {Cx} cx
   */
  choose(entry, choice, cx) {
    if (choice.kind === "option") { chooseOption(entry, this.host, choice, cx); return; }
    const c = entry.surface.components.get(choice.id);
    if (c) this.dispatch(entry, c, { surface: entry.surface, base: choice.base, index: choice.index }, cx);
  }

  /** @param {Cx} _cx @returns {El} */
  render(_cx) {
    const t = colors();
    if (this.role === "comment-chip") return this.renderChip(t);
    this.host.theme = t;
    const { entries, groups, selected, pendingOf, shown } = this.view();
    const pendingHere = entries.filter(asking).length;
    const all = this.sidebar && this.scope === "all";
    // The notice leads to the other tabs. With All Tabs they are already shown.
    const elsewhere = this.sidebar && !all ? [...this.entries.values()].filter((e) => asking(e) && this.alive(e.terminal) && this.tabOf(e.terminal) !== this.tab).sort(byAge) : [];
    // herdr-app check draws every example. An empty panel there means the renderer was not exercised.
    if (checking() && shown.length === 0) throw new Error("The check drew no example card.");
    if (checking()) this.renderRecent(t, SAMPLE_RECORDS);

    // The keyboard mode is on: the active card gets the accent border. The numbers show only when keys can act.
    // herdr-app check always draws them, to exercise the code.
    const typing = this.controls.typing();
    const inPanel = checking() || this.keyboard;
    const { current } = this.keyboardCards(shown);
    /** @type {Map<string, number>} */
    const hints = new Map();
    if (current && inPanel && !typing) choicesFor(current, this.host).forEach((c, i) => hints.set(hintKey(current.key, c.kind, c.id, c.base, c.value), i + 1));
    this.host.hints = hints;

    // Match Herdr panel headers (Files, Changes) by showing the mod name without an icon.
    const header = h_flex().h(42).flex_none().px(14).gap(8).items_center().border_b_1().border_color(t.border)
      .child(div().flex_1().min_w(0).truncate().font_semibold().text_color(t.foreground).child(this.title()))
      .when(elsewhere.length > 0, (el) => el.child(h_flex().id("huddle-elsewhere").flex_none().h(22).px(8).gap(5).items_center().rounded(6).cursor_pointer().hover((s) => s.bg(t.hover))
        .on_click((_e, cx) => this.setScope("all", cx))
        .child(div().size(6).rounded_full().bg(t.blocked ?? t.accent))
        .child(div().text_size(11.5).text_color(t.muted).child(elsewhere.length === 1 ? "1 in Another Tab" : elsewhere.length + " in Other Tabs"))))
      .when(this.sidebar, (el) => el.child(this.renderScope(t)))
      .child(h_flex().id("huddle-recent-toggle").flex_none().size(26).items_center().justify_center().rounded(6).cursor_pointer()
        .when(this.showRecent, (el) => el.bg(t.selected)).hover((s) => s.bg(t.hover))
        .on_click((_e, cx) => this.toggleRecent(cx))
        .child(svg(icon("_history")).size(15).text_color(this.showRecent ? t.accent : t.muted)))
      .when(pendingHere > 0, (el) => el.child(h_flex().flex_none().h(20).px(7).items_center().rounded_full().bg(t.accent).text_size(11).font_semibold().text_color(t.accent_foreground)
        .child(String(pendingHere))));
    if (this.showRecent) {
      return v_flex().id("huddle-root").size_full().min_h(0).rounded(10).overflow_hidden().bg(t.background).border_1().border_color(t.border).text_color(t.foreground).text_size(13)
        .when(this.keyboard, (el) => el.track_focus(this.handle).on_key_down((e, cx) => this.onKey(e, cx)))
        .child(header).child(this.renderRecent(t, this.recent));
    }
    const strip = groups.length > 1 ? this.renderSubtabs(groups, selected, pendingOf, t) : null;
    const body = shown.length === 0
      ? v_flex().flex_1().items_center().justify_center().gap(8).p(24)
        .child(svg(icon("_message")).size(26).text_color(t.dim))
        .child(div().text_size(13).font_medium().text_color(t.muted).child(this.sidebar ? (all ? "No Questions Right Now" : "No Questions in This Tab") : "No Questions Right Now"))
        .child(div().text_size(12).text_color(t.dim).text_center().child("Questions from your agents appear here."))
        .when(this.sidebar, (el) => el.child(div().pt(6).child(button(t, "huddle-close-panel", "default", false,
          () => [svg(icon("close")).size(13), div().child("Close Panel")], (_e, cx) => { cx.spawn(async (cx) => this.closeSidebar(cx)); }))))
      : v_flex().id("huddle-scroll").flex_1().min_h(0).overflow_y_scrollbar().track_scroll(this.scroll).p(12).gap(12)
        .children(shown.map((e) => this.renderEntry(e, t, inPanel && e === current)));
    // A bar above the cards sends multiple comments for the same agent in one message, away from Herdr notifications.
    const notes = shown.filter((e) => e.kind === "comment" && e.status === "pending" && !e.example);
    const batch = notes.length > 1 && new Set(notes.map((e) => e.terminal)).size === 1 ? notes : [];
    const batchBar = batch.length ? h_flex().flex_none().px(14).py(8).gap(10).items_center().border_b_1().border_color(t.border).bg(t.background)
      .child(div().flex_1().min_w(0).text_size(12).text_color(t.muted).child(batch.length + " comments for " + this.agentName(batch[0].terminal)))
      .child(button(t, "huddle-send-notes", "primary", batch.some((e) => e.sending),
        () => [svg(icon("send")).size(13), div().child(batch.some((e) => e.sending) ? "Sending…" : "Send All to Agent")], (_e, cx) => this.sendAllComments(batch, cx))) : null;
    return v_flex().id("huddle-root").size_full().min_h(0).rounded(10).overflow_hidden().bg(t.background).border_1().border_color(t.border).text_color(t.foreground).text_size(13)
      .when(this.keyboard, (el) => el.track_focus(this.handle).on_key_down((e, cx) => this.onKey(e, cx)))
      .child(header).when(Boolean(batchBar), (el) => el.child(batchBar)).when(Boolean(strip), (el) => el.child(strip)).child(body);
  }

  /**
   * The This Tab and All Tabs control in the sidebar header.
   * @param {Theme} t @returns {El}
   */
  renderScope(t) {
    /** @param {"tab" | "all"} scope @param {string} text */
    const segment = (scope, text) => {
      const on = this.scope === scope;
      return h_flex().id("huddle-scope-" + scope).h(20).px(8).items_center().justify_center().rounded(6).cursor_pointer().text_size(11.5)
        .when(on, (el) => el.bg(t.background).border_1().border_color(t.input).font_medium().text_color(t.foreground))
        .when(!on, (el) => el.text_color(t.muted).hover((s) => s.bg(t.hover)))
        .on_click((_e, cx) => this.setScope(scope, cx)).child(text);
    };
    return h_flex().flex_none().h(26).p(2).gap(2).items_center().rounded(8).bg(t.raised).border_1().border_color(t.border)
      .child(segment("tab", "This Tab")).child(segment("all", "All Tabs"));
  }

  /**
   * The newest answers: the agent, the title, the time and one line saying what happened.
   * @param {HistoryRecord[]} records @param {Theme} t @returns {El}
   */
  renderRecent(t, records) {
    const label = div().flex_none().px(14).pt(10).text_size(11.5).font_medium().text_color(t.dim).child("Recent");
    if (!records.length) {
      return v_flex().flex_1().min_h(0).child(label).child(v_flex().flex_1().items_center().justify_center().gap(8).p(24)
        .child(svg(icon("_history")).size(26).text_color(t.dim))
        .child(div().text_size(13).font_medium().text_color(t.muted).child("No Answers Yet")));
    }
    return v_flex().flex_1().min_h(0).child(label).child(v_flex().id("huddle-recent").flex_1().min_h(0).overflow_y_scrollbar().p(12).gap(8).children(records.map((r) =>
      v_flex().w_full().px(12).py(9).gap(3).rounded(10).border_1().border_color(t.border).bg(t.background)
        .child(h_flex().gap(7).items_center()
          .child(div().flex_none().text_size(12).font_medium().text_color(t.foreground).child(r.agent || "Agent"))
          .child(div().flex_1().min_w(0).truncate().text_size(11.5).text_color(t.dim).child(r.title ?? r.surfaceId))
          .child(div().flex_none().text_size(11).text_color(t.dim).child(ago(r.answeredAt))))
        .child(div().text_size(12.5).text_color(t.muted).child(recentLine(r))))));
  }

  /**
   * Show one subtab per agent, with a dot while the agent is waiting for a reply.
   * @param {string[]} groups @param {string | null} selected @param {(terminal: string) => boolean} pendingOf @param {Theme} t
   * @returns {El}
   */
  renderSubtabs(groups, selected, pendingOf, t) {
    const names = groups.map((terminal) => this.agentName(terminal, terminal));
    /** @param {number} i */
    const label = (i) => names.filter((n) => n === names[i]).length > 1 ? names[i] + " " + (names.slice(0, i + 1).filter((n) => n === names[i]).length) : names[i];
    return h_flex().flex_none().flex_wrap().gap(6).px(12).pt(10).children(groups.map((terminal, i) => {
      const active = terminal === selected;
      const agent = agents().find((a) => a.address === terminal);
      const programIcon = agent?.program?.icon;
      return h_flex().id("huddle-sub-" + safe(terminal)).h(28).px(10).gap(6).items_center().rounded(8).cursor_pointer()
        .border_1().border_color(active ? t.accent : t.border).bg(active ? t.background : t.surface).hover((s) => s.bg(t.hover))
        .on_click((_e, cx) => { this.selected = terminal; cx.notify(); })
        .child(programIcon ? (agent.program.tint ? svg(programIcon).size(13).text_color(t.foreground) : image(programIcon).w(13)) : svg(icon("_terminal")).size(13).text_color(t.muted))
        .child(div().text_size(12).font_medium().text_color(active ? t.foreground : t.muted).child(label(i)))
        .when(pendingOf(terminal), (el) => el.child(div().size(7).rounded_full().bg(t.blocked ?? t.accent)));
    }));
  }

  title() {
    return PANEL_NAME;
  }

  /** @param {Entry} entry @param {Theme} t @param {boolean} [active] The keyboard acts on this card. @returns {El} */
  renderEntry(entry, t, active = false) {
    const agent = agents().find((a) => a.address === entry.terminal);
    const who = agent?.program?.name ?? entry.agent ?? entry.terminal;
    const where = agent ? agent.space_name + " · " + agent.tab_name : entry.terminal;
    const programIcon = agent?.program?.icon;
    const sent = entry.status !== "pending";
    const id = "huddle-" + entry.key.replace(/[^A-Za-z0-9_-]/g, "_");
    // With All Tabs, the space and tab lead to the agent.
    const place = this.terminal ? "" : where;
    const placeEl = this.sidebar && this.scope === "all" && !entry.example
      ? div().id(id + "-place").flex_1().min_w(0).truncate().text_size(11.5).text_color(t.dim).cursor_pointer().hover((s) => s.text_color(t.foreground))
        .on_click(() => { run("agent.focus", { terminal: entry.terminal }); }).child(place)
      : div().flex_1().min_w(0).truncate().text_size(11.5).text_color(t.dim).child(place);
    const top = h_flex().gap(7).items_center()
      .child(programIcon ? (agent.program.tint ? svg(programIcon).size(14).text_color(t.foreground) : image(programIcon).w(14)) : svg(icon("_terminal")).size(14).text_color(t.muted))
      .child(div().text_size(12).font_medium().text_color(t.foreground).child(who))
      .child(placeEl)
      .child(div().text_size(11).text_color(t.dim).child(entry.example ? "" : ago(entry.createdAt)))
      .when(!sent, (el) => el.child(h_flex().id(id + "-dismiss").size(22).items_center().justify_center().rounded(6).cursor_pointer().hover((s) => s.bg(t.hover))
        .on_click((_e, cx) => this.dismiss(entry, "herdr.dismiss", cx)).child(svg(icon("close")).size(13).text_color(t.muted))));
    const info = entry.kind === "info";
    const card = v_flex().w_full().p(14).gap(12).rounded(12).border_1().border_color(active && !sent ? t.accent : sent || info ? t.border : t.input).bg(t.background)
      .child(top)
      .when(Boolean(entry.title), (el) => el.child(div().text_size(14).font_semibold().text_color(t.foreground).child(entry.title)))
      .child(div().w_full().when(sent, (el) => el.opacity(0.6)).child(renderSurface(entry, this.host)))
      .when(entry.errors.length > 0, (el) => el.child(v_flex().gap(2).children(entry.errors.slice(-3).map((m) => div().text_size(11.5).text_color(t.ansi1 ?? t.blocked).child(m)))))
      .when(Boolean(entry.sending), (el) => el.child(div().text_size(11.5).text_color(t.muted).child("Sending to the agent…")))
      .when(Boolean(entry.waitingCall), (el) => el.child(h_flex().gap(6).items_center().text_size(11.5).text_color(t.muted).child(svg(icon("_terminal")).size(12)).child(div().child("Waiting for the agent…"))));
    if (sent && info) return card;
    if (sent) {
      return card.child(h_flex().gap(6).items_center().pt(2).text_size(12).text_color(t.done ?? t.muted)
        .child(svg(icon("check")).size(13)).child(div().child(sentLabel(entry))));
    }
    if (entry.source === "hook") {
      // The footer offers access to the agent's native prompt below the reply controls.
      return card.child(h_flex().pt(10).border_t_1().border_color(t.border)
        .child(h_flex().id(id + "-terminal").gap(6).items_center().cursor_pointer().text_size(12).text_color(t.muted)
          .hover((s) => s.text_color(t.foreground)).on_click((_e, cx) => this.dismiss(entry, "herdr.answerInTerminal", cx))
          .child(svg(icon("_terminal")).size(13)).child(div().child("Answer in Terminal"))));
    }
    return card;
  }
}

/** @param {unknown} s */
const safe = (s) => String(s).replace(/[^A-Za-z0-9_-]/g, "_");

/** The active layout name. */
function shownLayoutName() {
  const name = shared("layout");
  return typeof name === "string" ? name : null;
}

/**
 * Apply the screen state (hidden, active) from layouts/.state to the layout nodes.
 * @param {LayoutNode} node @param {Record<string, NodeState>} nodes @returns {LayoutNode}
 */
function withState(node, nodes) {
  if (!node || typeof node !== "object") return node;
  const over = node.id ? nodes[node.id] : undefined;
  return {
    ...node,
    hidden: over && typeof over.hidden === "boolean" ? over.hidden : node.hidden,
    active: over && typeof over.active === "string" ? over.active : node.active,
    children: Array.isArray(node.children) ? node.children.map((c) => withState(c, nodes)) : node.children,
  };
}

/**
 * Find the huddle sidebar block (without panel or example props) and the path to it,
 * including hidden nodes and the child in each stack that leads to it.
 * @param {LayoutNode} root @returns {SidebarBlock | null}
 */
function findSidebarBlock(root) {
  /** @param {LayoutNode} node @param {LayoutNode[]} path @returns {SidebarBlock | null} */
  const walk = (node, path) => {
    if (!node || typeof node !== "object") return null;
    const content = node.content ?? {};
    /** @type {Record<string, unknown>} */
    const p = content.props ?? {};
    if (node.type === "block" && content.mod === "huddle" && node.id && !("role" in p) && !("terminal" in p) && !("example" in p)) {
      const chain = [...path, node];
      /** @type {StackStep[]} */
      const stacks = [];
      for (let i = 0; i < chain.length - 1; i++) {
        const parent = chain[i];
        const next = chain[i + 1];
        if (parent.type === "stack" && parent.id && next.id) stacks.push({ stack: parent.id, child: next.id, active: parent.active ?? parent.children?.[0]?.id ?? null });
      }
      const hidden = chain.filter((n) => n.hidden === true && n.id).map((n) => n.id);
      // Use the nearest ancestor sized in pixels to determine sidebar width.
      const sizedNode = [...path].reverse().find((n) => n.id && typeof n.size?.px === "number");
      const sized = sizedNode ? { id: sizedNode.id, px: sizedNode.size.px } : null;
      return { child: node.id, stacks, hidden, sized, showing: hidden.length === 0 && stacks.every((s) => s.active === s.child) };
    }
    for (const child of Array.isArray(node.children) ? node.children : []) {
      const found = walk(child, [...path, node]);
      if (found) return found;
    }
    return null;
  };
  return walk(root, []);
}

/** @param {number} ms */
function ago(ms) {
  if (!ms) return "";
  const s = Math.max(0, Math.round((Date.now() - ms) / 1000));
  if (s < 60) return "now";
  if (s < 3600) return Math.floor(s / 60) + " min";
  if (s < 86400) return Math.floor(s / 3600) + " h";
  return Math.floor(s / 86400) + " d";
}

/**
 * The confirmation line of a closed card, matching what actually happened.
 * @param {Entry} entry @returns {string}
 */
function sentLabel(entry) {
  if (entry.kind === "comment") return entry.sentAs === "herdr.comment" ? "Comment sent to the agent." : "Comment discarded.";
  if (entry.sentAs === "herdr.dismiss") return "Question dismissed.";
  if (entry.sentAs === "herdr.answerInTerminal") return "Answer it in the terminal.";
  return entry.deliver ? "Answer sent to the agent's terminal." : "Answer sent. The agent will continue.";
}

