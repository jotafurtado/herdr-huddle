// Herdr integration for file locations, the agent's terminal, and opening
// or closing the panel beside it.
// Author: Jota Furtado. MIT license.
import { homedir } from "node:os";
import { join } from "node:path";
import { existsSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { isObject, type JsonObject, type JsonValue } from "./types.ts";

export const appHome = (): string => process.env.HERDR_APP_HOME ?? join(homedir(), ".config", "herdr-app");
export const dataDir = (): string => join(appHome(), "data", "huddle");
export const terminalDir = (terminal: string): string => join(dataDir(), "terminals", terminal);
export const inboxDir = (terminal: string): string => join(terminalDir(terminal), "inbox");
export const outboxDir = (terminal: string): string => join(terminalDir(terminal), "outbox");
export const historyDir = (): string => join(dataDir(), "history");

/** The agent's terminal. Herdr exports HC_TERMINAL_ID in each terminal it opens. */
export function currentTerminal(): string | null {
  const id = process.env.HUDDLE_TERMINAL ?? process.env.HC_TERMINAL_ID;
  return id && /^[A-Za-z0-9_.-]+$/.test(id) ? id : null;
}

export type TerminalState = "live" | "missing" | "unknown";

/**
 * Ask hc whether it still runs this terminal. A stale HC_TERMINAL_ID names a terminal
 * that is gone, and a card written for it would never show. Returns unknown when hc
 * cannot answer, so callers do not refuse on a guess.
 */
export async function terminalState(terminal: string): Promise<TerminalState> {
  try {
    const proc = Bun.spawn(["hc", "get", terminal, "--json"], { stdout: "pipe", stderr: "pipe" });
    const timer = setTimeout(() => proc.kill(), 3000);
    const [out, err, code] = await Promise.all([new Response(proc.stdout).text(), new Response(proc.stderr).text(), proc.exited]);
    clearTimeout(timer);
    if (code === 3 || /"kind"\s*:\s*"not_found"/.test(out + err)) return "missing";
    if (code !== 0) return "unknown";
    const state = (JSON.parse(out) as { state?: unknown }).state;
    if (typeof state !== "string") return "unknown";
    return state === "live" ? "live" : "missing";
  } catch {
    return "unknown";
  }
}

export const staleTerminalHint = (terminal: string): string =>
  "Terminal " + terminal + " is not open in Herdr, so nothing sent to Huddle would show. HC_TERMINAL_ID is stale: " +
  "the agent probably runs its commands through a daemon started in another terminal (Codex: start it with --no-daemon). " +
  "Tell the user and continue in the terminal.";

export interface Config {
  /**
   * auto uses the huddle sidebar block alongside Files and Changes when available.
   * Otherwise it opens a pane to the agent's right. layout only uses the block, pane only uses a pane, and none opens neither.
   */
  open: "auto" | "pane" | "layout" | "none";
  layout: { panel: string; stack: string | null; child: string | null };
  /** Close the CLI-opened panel once no questions remain. */
  closePanel: boolean;
  /** Enable the AskUserQuestion hook. */
  hook: boolean;
  /** Enable the Huddle button in the tab bar and allow callers to use the panel. */
  enabled: boolean;
  /** The Comment in Huddle button over text selected in an agent's terminal. The mod reads it. */
  commentChip: boolean;
  /** Record answered questions in data/huddle/history. The mod reads it. */
  history: boolean;
  /** The badge with the number of pending questions. The mod reads it. */
  badge: boolean;
  /** The sound for a new question. The mod reads it. */
  sound: boolean;
  /** Show Claude Code permission requests as cards. Needs hook. */
  permissions: boolean;
  /** Show Claude Code plans (ExitPlanMode) as cards for approval. Needs hook. */
  plans: boolean;
}

const DEFAULT_CONFIG: Config = {
  open: "auto", layout: { panel: "panel", stack: "panel-body", child: "huddle" }, closePanel: true, hook: true, enabled: true,
  commentChip: true, history: true, badge: true, sound: true, permissions: true, plans: true,
};

export function readConfig(): Config {
  const file = join(dataDir(), "config.json");
  if (!existsSync(file)) return DEFAULT_CONFIG;
  try {
    const raw: unknown = JSON.parse(readFileSync(file, "utf8"));
    if (!isObject(raw as JsonValue)) return DEFAULT_CONFIG;
    const r = raw as JsonObject;
    const layout = isObject(r.layout ?? null) ? (r.layout as JsonObject) : {};
    return {
      open: r.open === "layout" || r.open === "none" || r.open === "pane" ? r.open : "auto",
      layout: {
        panel: typeof layout.panel === "string" ? layout.panel : DEFAULT_CONFIG.layout.panel,
        stack: typeof layout.stack === "string" ? layout.stack : layout.stack === null ? null : DEFAULT_CONFIG.layout.stack,
        child: typeof layout.child === "string" ? layout.child : layout.child === null ? null : DEFAULT_CONFIG.layout.child,
      },
      closePanel: r.closePanel !== false,
      hook: r.hook !== false,
      enabled: r.enabled !== false,
      commentChip: r.commentChip !== false,
      history: r.history !== false,
      badge: r.badge !== false,
      sound: r.sound !== false,
      permissions: r.permissions !== false,
      plans: r.plans !== false,
    };
  } catch {
    return DEFAULT_CONFIG;
  }
}

const HERDR_APP_TIMEOUT_MS = 10_000;

export async function herdrApp(args: string[]): Promise<{ code: number; out: string }> {
  try {
    const proc = Bun.spawn(["herdr-app", ...args], { stdout: "pipe", stderr: "pipe" });
    // A hung herdr-app must not hold the agent: callers read a killed call as a failure.
    const timer = setTimeout(() => proc.kill(), HERDR_APP_TIMEOUT_MS);
    const [out, err] = await Promise.all([new Response(proc.stdout).text(), new Response(proc.stderr).text()]);
    const code = await proc.exited;
    clearTimeout(timer);
    return { code, out: out + err };
  } catch {
    return { code: 127, out: "herdr-app was not found on PATH" };
  }
}

export const run = (command: string, args: JsonObject) => herdrApp(["do", command, JSON.stringify(args)]);

/** Check whether the Herdr app is running so the panel can render. */
export async function appRunning(): Promise<boolean> {
  const status = await herdrApp(["status"]);
  return status.code === 0 && status.out.includes("\"layout\"");
}

interface Placement { pane: string; tab: string; space: string }

export async function placementOf(terminal: string): Promise<Placement | null> {
  const ls = await herdrApp(["ls"]);
  if (ls.code !== 0) return null;
  try {
    const data = JSON.parse(ls.out) as { spaces?: { id: string; tabs?: { id: string; terminals?: { terminal: string; pane: string | null }[] }[] }[] };
    for (const space of data.spaces ?? []) for (const tab of space.tabs ?? []) for (const t of tab.terminals ?? []) {
      if (t.terminal === terminal && t.pane) return { pane: t.pane, tab: tab.id, space: space.id };
    }
  } catch {
    return null;
  }
  return null;
}

export async function shownTab(): Promise<string | null> {
  const status = await herdrApp(["status"]);
  try {
    const data = JSON.parse(status.out) as { tab?: string };
    return data.tab ?? null;
  } catch {
    return null;
  }
}

/** Check whether the question goes to the layout sidebar, which is available from any tab. */
export async function usesLayout(): Promise<boolean> {
  const config = readConfig();
  return config.open !== "pane" && config.open !== "none" && (await layoutTarget()) !== null;
}

/**
 * The mod stops running while the sidebar is closed. The waiting caller tracks the
 * active tab and opens the sidebar once per visit to the agent's tab if the mod
 * is not running. The initial read counts as a visit.
 */
export interface TabVisit { tab: string | null | undefined; handled: boolean }

export async function followShownTab(terminal: string, visit: TabVisit): Promise<void> {
  const tab = await shownTab();
  if (tab !== visit.tab) { visit.tab = tab; visit.handled = false; }
  if (visit.handled || !tab) return;
  const placement = await placementOf(terminal);
  if (placement?.tab !== tab) { visit.handled = true; return; }
  // Let the running mod manage the sidebar on this visit.
  if (sidebarAlive()) { visit.handled = true; return; }
  if (!(await usesLayout())) { visit.handled = true; return; }
  const config = readConfig();
  if (config.open === "none" || !config.enabled) { visit.handled = true; return; }
  visit.handled = true;
  await showInLayout();
}

/** Check whether the agent's tab is active. */
export async function agentOnScreen(terminal: string): Promise<boolean> {
  const [placement, tab] = await Promise.all([placementOf(terminal), shownTab()]);
  return Boolean(placement && tab && placement.tab === tab);
}

/**
 * Whether the user can see a card for this terminal right now, which is when a hook may use the panel:
 * the agent's tab is on screen, or the sidebar is alive and showing Huddle (it lists every tab).
 * A terminal Herdr no longer lists never counts, since its cards would never show.
 */
export async function agentVisible(terminal: string): Promise<boolean> {
  if (await agentOnScreen(terminal)) return true;
  if (!sidebarAlive() || (await placementOf(terminal)) === null) return false;
  return Boolean((await layoutTarget())?.showing);
}

interface PaneRecord { pane: string; tab: string; at: number }

const paneFile = (terminal: string) => join(terminalDir(terminal), "pane.json");
const presenceFile = (terminal: string) => join(terminalDir(terminal), "panel.json");

function readJson<T>(file: string): T | null {
  try { return JSON.parse(readFileSync(file, "utf8")) as T; } catch { return null; }
}

/** The sidebar mod writes sidebar.json every 5 s while running and manages its own visibility. */
export function sidebarAlive(): boolean {
  const beat = readJson<{ at?: number }>(join(dataDir(), "sidebar.json"));
  return typeof beat?.at === "number" && Date.now() - beat.at < 15_000;
}

/** The mod writes panel.json every 20 s while rendering this terminal's panel. */
export function panelAlive(terminal: string): boolean {
  const presence = readJson<{ at?: number }>(presenceFile(terminal));
  return typeof presence?.at === "number" && Date.now() - presence.at < 45_000;
}

/**
 * Wait for a sign that a mod copy can draw this terminal's cards: its own pane or the sidebar.
 * False means nothing answered in time, so a question written to the inbox would wait unseen.
 */
export async function panelReady(terminal: string, timeoutMs: number): Promise<boolean> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    if (panelAlive(terminal) || sidebarAlive()) return true;
    if (Date.now() >= deadline) return false;
    await Bun.sleep(200);
  }
}

/** Whether a panel is showing this terminal's cards right now, without opening one. */
export async function panelVisible(terminal: string): Promise<boolean> {
  if (panelAlive(terminal)) return true;
  return sidebarAlive() && Boolean((await layoutTarget())?.showing);
}

/**
 * Ensure a panel exists for the terminal. In pane mode, open the mod to the
 * agent's right and save the pane ID. Reuse a pane opened by the CLI. If its tab is active
 * and the mod stops reporting a heartbeat, reopen the pane.
 */
export async function ensurePanel(terminal: string): Promise<void> {
  const lock = join(terminalDir(terminal), ".panel-lock");
  mkdirSync(terminalDir(terminal), { recursive: true });
  for (let attempt = 0; ; attempt++) {
    try { mkdirSync(lock); break; } catch {
      try { if (Date.now() - statSync(lock).mtimeMs > 15_000) rmSync(lock, { recursive: true, force: true }); } catch { /* Already released */ }
      if (attempt > 300) return;
      await Bun.sleep(50);
    }
  }
  try { await openPanel(terminal); } finally { rmSync(lock, { recursive: true, force: true }); }
}

async function openPanel(terminal: string): Promise<void> {
  const config = readConfig();
  if (config.open === "none" || !config.enabled) return;
  if (config.open !== "pane") {
    const target = await layoutTarget();
    if (target) {
      // The sidebar shows questions for the active tab. While running, the mod opens it
      // when a question arrives or the user switches to the agent's tab.
      if (!sidebarAlive() && (await agentOnScreen(terminal))) await showInLayout();
      return;
    }
    if (config.open === "layout") return;
  }
  if (panelAlive(terminal)) return;
  const placement = await placementOf(terminal);
  if (!placement) return;
  const record = readJson<PaneRecord>(paneFile(terminal));
  if (record && record.tab === placement.tab) {
    const onScreen = (await shownTab()) === placement.tab;
    if (!onScreen) return;
    for (let i = 0; i < 8 && !panelAlive(terminal); i++) await Bun.sleep(250);
    if (panelAlive(terminal)) return;
  }
  const split = await run("pane.split", { direction: "right", pane: placement.pane, mod: "huddle", props: { terminal } });
  try {
    const created = JSON.parse(split.out) as { pane?: string };
    if (created.pane) {
      mkdirSync(terminalDir(terminal), { recursive: true });
      writeFileSync(paneFile(terminal), JSON.stringify({ pane: created.pane, tab: placement.tab, at: Date.now() } satisfies PaneRecord));
    }
  } catch {
    // If the split fails, such as when the layout is unavailable, keep the question in the inbox.
  }
}

/**
 * The huddle block and its path in the active layout state, including hidden
 * nodes (the block itself included) and the child leading to it in each
 * stack, along with that stack's currently selected child.
 */
export interface LayoutTarget {
  layout: string;
  child: string;
  stacks: { stack: string; child: string; active: string | null }[];
  hidden: string[];
  showing: boolean;
}

interface LayoutNode { id?: string; type?: string; hidden?: boolean; active?: string; content?: { mod?: string; props?: Record<string, unknown> }; children?: LayoutNode[] }

interface LayoutState { nodes?: Record<string, { hidden?: boolean; active?: string }> }

/** Herdr saves user changes to visibility, selection and sizing in layouts/.state/<name>.json. */
function effectiveLayout(name: string): LayoutNode | null {
  const root = readJson<LayoutNode>(join(appHome(), "layouts", name + ".json"));
  if (!root) return null;
  const state = readJson<LayoutState>(join(appHome(), "layouts", ".state", name + ".json"));
  const nodes = state?.nodes ?? {};
  const apply = (node: LayoutNode): LayoutNode => {
    const over = node.id ? nodes[node.id] : undefined;
    return {
      ...node,
      hidden: over && typeof over.hidden === "boolean" ? over.hidden : node.hidden,
      active: over && typeof over.active === "string" ? over.active : node.active,
      children: node.children?.map(apply),
    };
  };
  return apply(root);
}

export function findSidebarBlock(root: LayoutNode, layout: string): LayoutTarget | null {
  const walk = (node: LayoutNode, path: LayoutNode[]): LayoutTarget | null => {
    const props = node.content?.props ?? {};
    if (node.type === "block" && node.content?.mod === "huddle" && node.id && !("role" in props) && !("terminal" in props) && !("example" in props)) {
      const chain = [...path, node];
      const stacks: LayoutTarget["stacks"] = [];
      for (let i = 0; i < chain.length - 1; i++) {
        const parent = chain[i] as LayoutNode;
        const next = chain[i + 1] as LayoutNode;
        if (parent.type === "stack" && parent.id && next.id) stacks.push({ stack: parent.id, child: next.id, active: parent.active ?? parent.children?.[0]?.id ?? null });
      }
      const hidden = chain.filter((n) => n.hidden === true && Boolean(n.id)).map((n) => n.id as string);
      return { layout, child: node.id, stacks, hidden, showing: hidden.length === 0 && stacks.every((s) => s.active === s.child) };
    }
    for (const child of node.children ?? []) {
      const found = walk(child, [...path, node]);
      if (found) return found;
    }
    return null;
  };
  return walk(root, []);
}

/** The name of the layout the window shows, or null when Herdr does not answer. */
export async function shownLayout(): Promise<string | null> {
  const status = await herdrApp(["status"]);
  if (status.code !== 0) return null;
  try {
    const name = (JSON.parse(status.out) as { layout?: unknown }).layout;
    return typeof name === "string" && /^[A-Za-z0-9_.-]+$/.test(name) ? name : null;
  } catch {
    return null;
  }
}

export async function layoutTarget(): Promise<LayoutTarget | null> {
  const name = await shownLayout();
  if (!name) return null;
  const root = effectiveLayout(name);
  return root ? findSidebarBlock(root, name) : null;
}

const restoreFile = () => join(dataDir(), "layout-restore.json");

/** The sidebar state before Huddle opened. The mod uses the same format. */
export interface RestoreSnapshot { layout: string; child: string; stacks: { stack: string; active: string | null }[]; hidden: string[]; at: number }

/** The CLI and mod share one lock for the sidebar state. */
async function withSidebarLock(body: () => Promise<void>): Promise<void> {
  const lock = join(dataDir(), ".sidebar-lock");
  mkdirSync(dataDir(), { recursive: true });
  for (let attempt = 0; ; attempt++) {
    try { mkdirSync(lock); break; } catch {
      try { if (Date.now() - statSync(lock).mtimeMs > 10_000) rmSync(lock, { recursive: true, force: true }); } catch { /* Already released */ }
      if (attempt > 200) return;
      await Bun.sleep(50);
    }
  }
  try { await body(); } finally { rmSync(lock, { recursive: true, force: true }); }
}

/** Show the huddle block. Save the previous sidebar state so it can be restored later. */
async function showInLayout(): Promise<void> {
  await withSidebarLock(async () => {
    // Read again under the lock in case another question or the mod just opened the sidebar.
    const target = await layoutTarget();
    if (!target || target.showing) return;
    if (!existsSync(restoreFile())) {
      const snapshot: RestoreSnapshot = { layout: target.layout, child: target.child, stacks: target.stacks.map((s) => ({ stack: s.stack, active: s.active })), hidden: target.hidden, at: Date.now() };
      try { writeFileSync(restoreFile(), JSON.stringify(snapshot)); } catch { return; }
    }
    for (const s of target.stacks) if (s.active !== s.child) await run("layout.select", { stack: s.stack, child: s.child });
    for (const id of target.hidden) await run("layout.show", { id });
  });
}

/**
 * Close the CLI-opened panel when no questions remain. The sidebar mod restores
 * the sidebar while it is running. When it stops, Huddle is no longer displayed
 * and the saved sidebar state is no longer needed.
 */
export async function releasePanel(terminal: string, pendingLeft: number): Promise<void> {
  const config = readConfig();
  if (!config.closePanel) return;
  // A recent snapshot may belong to a sidebar whose mod has yet to report a heartbeat.
  const snapshot = readJson<RestoreSnapshot>(restoreFile());
  if (snapshot && !sidebarAlive() && Date.now() - (snapshot.at ?? 0) > 30_000) rmSync(restoreFile(), { force: true });
  if (pendingLeft > 0) return;
  const record = readJson<PaneRecord>(paneFile(terminal));
  if (!record) return;
  rmSync(paneFile(terminal), { force: true });
  await run("pane.close", { pane: record.pane });
}
