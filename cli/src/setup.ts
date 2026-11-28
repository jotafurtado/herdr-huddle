// herdr-huddle setup: dock Huddle in the sidebar next to Files and Changes.
// The edits are pure functions over the layout JSON and the text of the tab bar mod, so they
// are the same on every run (a second run finds the work done) and a shape they do not know is
// reported, never guessed at. Only setup --apply writes anything.
// Author: Jota Furtado. MIT license.
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { appHome, run, shownLayout } from "./herdr.ts";
import { type JsonObject, type JsonValue, isObject } from "./types.ts";

/** Herdr replaces its own layouts and mods on every start, so these are cloned before they are edited. */
const SHIPPED_LAYOUTS = ["main", "terminals", "win98"];
const SHIPPED_MODS = ["tabs"];
const NAME = /^[A-Za-z0-9_.-]+$/;

/** The block that goes in the layout's panel-body stack. */
export const HUDDLE_BLOCK: JsonObject = { id: "huddle", type: "block", content: { mod: "huddle" } };
const BUTTON_LINE = ".when(enabled.includes(\"huddle\"), el => el.child(panelButton(\"huddle\", \"Huddle\", \"mods/huddle/icons/_sparkles.svg\")))";
const ENABLED_LINE = "const enabled = [...(shared(\"workspace.panels\") ?? [\"files\", \"changes\"]), ...(find(body, \"huddle\") ? [\"huddle\"] : [])];";

/** What an edit found: the work was already done, a changed copy, or a shape it will not touch. */
export type Edit<T> = { status: "docked" } | { status: "changed"; value: T } | { status: "manual"; reason: string };

const isNode = (value: unknown): value is JsonObject => isObject(value as JsonValue);
const childrenOf = (node: JsonObject): JsonObject[] => (Array.isArray(node.children) ? node.children.filter(isNode) : []);

/** The first node with this id, depth first. */
function findNode(node: JsonObject, id: string): JsonObject | null {
  if (node.id === id) return node;
  for (const child of childrenOf(node)) {
    const found = findNode(child, id);
    if (found) return found;
  }
  return null;
}

/** A block that shows Huddle's sidebar, not a pane (terminal), a role or an example. */
function isSidebarBlock(node: JsonObject): boolean {
  const content = isNode(node.content) ? node.content : null;
  if (node.type !== "block" || !content || content.mod !== "huddle") return false;
  const props = isNode(content.props) ? content.props : {};
  return !("role" in props) && !("terminal" in props) && !("example" in props);
}

/**
 * Add the huddle block to the layout's panel-body stack, on a copy. The layout is left alone and
 * reported manual when there is no panel-body stack, or when a block with the id huddle is not Huddle's.
 */
export function addHuddleBlock(layout: JsonObject): Edit<JsonObject> {
  const stack = findNode(layout, "panel-body");
  if (!stack || stack.type !== "stack" || !Array.isArray(stack.children)) return { status: "manual", reason: "The layout has no panel-body stack, which is where Files and Changes live." };
  const children = childrenOf(stack);
  const same = children.find((c) => c.id === "huddle");
  if (same) return isSidebarBlock(same) ? { status: "docked" } : { status: "manual", reason: "The panel-body stack already has a child with the id huddle that is not Huddle's block." };
  if (children.some(isSidebarBlock)) return { status: "manual", reason: "The panel-body stack has a Huddle block with another id. Tabs selects the block with the id huddle." };
  const copy = JSON.parse(JSON.stringify(layout)) as JsonObject;
  const target = findNode(copy, "panel-body") as JsonObject;
  (target.children as JsonValue[]).push(JSON.parse(JSON.stringify(HUDDLE_BLOCK)) as JsonObject);
  return { status: "changed", value: copy };
}

/** The mods a layout shows, in tree order, each once. */
function modsOf(node: JsonObject, into: string[] = []): string[] {
  const content = isNode(node.content) ? node.content : null;
  if (node.type === "block" && content && typeof content.mod === "string" && NAME.test(content.mod) && !into.includes(content.mod)) into.push(content.mod);
  for (const child of childrenOf(node)) modsOf(child, into);
  return into;
}

/** Whether the text of a tab bar mod draws the Files and Changes buttons. */
export function hasPanelButtons(source: string): boolean {
  return /panelButton\(\s*["']files["']/.test(source) && /panelButton\(\s*["']changes["']/.test(source);
}

/** The mod in the layout that draws the Files and Changes buttons, found by its text. */
export function tabsModOf(layout: JsonObject, sourceOf: (mod: string) => string | null): string | null {
  return modsOf(layout).find((mod) => { const source = sourceOf(mod); return source !== null && hasPanelButtons(source); }) ?? null;
}

/** Point every block that shows one mod at another, on a copy. */
export function pointBlocks(layout: JsonObject, from: string, to: string): JsonObject {
  const copy = JSON.parse(JSON.stringify(layout)) as JsonObject;
  const visit = (node: JsonObject): void => {
    const content = isNode(node.content) ? node.content : null;
    if (node.type === "block" && content && content.mod === from) content.mod = to;
    for (const child of childrenOf(node)) visit(child);
  };
  visit(copy);
  return copy;
}

/**
 * Add the Huddle button to the tab bar mod's text: a panelButton line after the Changes one, and the
 * enabled list taking huddle in when the layout has the block (workspace.panels only knows Files and
 * Changes). Manual when the text is not laid out the way the shipped tabs mod is, so nothing is guessed.
 */
export function addHuddleButton(source: string): Edit<string> {
  if (/panelButton\(\s*["']huddle["']/.test(source)) return { status: "docked" };
  if (!hasPanelButtons(source)) return { status: "manual", reason: "The tab bar mod does not draw the Files and Changes buttons." };
  const lines = source.split("\n");
  const changes = lines.findIndex((l) => /^\s*\.when\(enabled\.includes\("changes"\),.*panelButton\("changes",/.test(l));
  const files = lines.findIndex((l) => /^\s*\.when\(enabled\.includes\("files"\),.*panelButton\("files",/.test(l));
  if (changes < 0 || files < 0) return { status: "manual", reason: "The Files and Changes buttons are not in the form .when(enabled.includes(\"files\"), el => el.child(panelButton(...)))." };
  const enabled = lines.findIndex((l) => /^\s*const enabled = shared\("workspace\.panels"\) \?\? \[[^\]]*\];\s*$/.test(l));
  const body = lines.findIndex((l) => /\bbody = find\(\s*root,\s*"panel-body"\s*\)/.test(l));
  if (enabled < 0 || body < 0 || body > enabled || !/\bfunction find\(|\bconst find\s*=/.test(source)) {
    return { status: "manual", reason: "The enabled list is not the shipped one: const enabled = shared(\"workspace.panels\") ?? [...], after body = find(root, \"panel-body\")." };
  }
  const indent = (line: string): string => /^\s*/.exec(line)?.[0] ?? "";
  const out = [...lines];
  out.splice(changes + 1, 0, indent(lines[changes] as string) + BUTTON_LINE);
  // The enabled line sits before the buttons, so its index is still right.
  out[enabled] = indent(lines[enabled] as string) + ENABLED_LINE;
  return { status: "changed", value: out.join("\n") };
}

export interface SetupStep { id: string; description: string; needed: boolean }

export type SetupResult =
  | { status: "docked" }
  | { status: "plan"; steps: SetupStep[]; hint: string }
  | { status: "applied"; steps: SetupStep[]; hint: string }
  | { status: "manual"; reason: string; instructions: string[] };

/** The steps by hand, for a layout this setup does not recognise. */
const instructions = (): string[] => [
  "Clone the layout in use if it is one Herdr ships: herdr-app do layout.clone '{\"name\":\"main\",\"as\":\"my-main\"}'.",
  "Add " + JSON.stringify(HUDDLE_BLOCK) + " to the children of the panel-body stack in the layout file (~/.config/herdr-app/layouts/<name>.json).",
  "Clone the mod that draws the tab bar if it is one Herdr ships: herdr-app do mod.clone '{\"name\":\"tabs\",\"as\":\"my-tabs\"}', and point the layout's tab bar block (content.mod) to the clone.",
  "In the clone's main.js, add " + BUTTON_LINE + " next to the Files and Changes buttons, and make the enabled list take huddle in when the layout has the block: " + ENABLED_LINE,
];

const manual = (reason: string): SetupResult => ({ status: "manual", reason, instructions: instructions() });

const layoutFile = (name: string): string => join(appHome(), "layouts", name + ".json");
const modFolder = (name: string): string => join(appHome(), "mods", name);

function readText(file: string): string | null {
  try { return readFileSync(file, "utf8"); } catch { return null; }
}

function readJsonObject(file: string): JsonObject | null {
  const text = readText(file);
  if (text === null) return null;
  try {
    const value: unknown = JSON.parse(text);
    return isNode(value) ? value : null;
  } catch {
    return null;
  }
}

/** Herdr's own mod or layout carries no cloned_from, and is replaced on every start. */
const isShippedLayout = (name: string, layout: JsonObject): boolean => SHIPPED_LAYOUTS.includes(name) && !("cloned_from" in layout);
const isShippedMod = (name: string): boolean => SHIPPED_MODS.includes(name) && !("cloned_from" in (readJsonObject(join(modFolder(name), "mod.json")) ?? {}));

/** my-<name>, or my-<name>-2 and so on, the first one that is free. A clone never overwrites. */
function freeName(base: string, taken: (name: string) => boolean): string {
  for (let n = 1; ; n++) {
    const name = "my-" + base + (n > 1 ? "-" + n : "");
    if (!taken(name)) return name;
  }
}

async function until(done: () => boolean, ms: number): Promise<boolean> {
  const deadline = Date.now() + ms;
  while (!done()) {
    if (Date.now() >= deadline) return false;
    await Bun.sleep(50);
  }
  return true;
}

/** What setup found, and what each step would do. */
interface Inspection { layoutName: string; layout: JsonObject; shipped: boolean; tabsMod: string; tabsShipped: boolean; steps: SetupStep[] }

async function inspect(): Promise<Inspection | SetupResult> {
  const layoutName = await shownLayout();
  if (!layoutName) return manual("Herdr is not running, or herdr-app is not on PATH, so the layout in use is unknown. Open Herdr and run this again.");
  const layout = readJsonObject(layoutFile(layoutName));
  if (!layout) return manual("The layout in use (" + layoutName + ") has no readable file at " + layoutFile(layoutName) + ".");
  const block = addHuddleBlock(layout);
  if (block.status === "manual") return manual(block.reason);
  const tabsMod = tabsModOf(layout, (mod) => readText(join(modFolder(mod), "main.js")));
  if (!tabsMod) return manual("No mod in the layout draws the Files and Changes buttons.");
  const button = addHuddleButton(readText(join(modFolder(tabsMod), "main.js")) ?? "");
  if (button.status === "manual") return manual(button.reason + " (mod " + tabsMod + ")");
  const shipped = isShippedLayout(layoutName, layout);
  const tabsShipped = isShippedMod(tabsMod);
  const addBlock = block.status === "changed";
  const addButton = button.status === "changed";
  const cloneTabs = tabsShipped && addButton;
  const cloneLayout = shipped && (addBlock || cloneTabs);
  const steps: SetupStep[] = [
    { id: "clone-layout", description: "Clone the layout " + layoutName + ", which Herdr ships and replaces on every start", needed: cloneLayout },
    { id: "add-block", description: "Add the huddle block to the panel-body stack of the layout", needed: addBlock },
    { id: "clone-tabs", description: "Clone the " + tabsMod + " mod, which Herdr ships and replaces on every start", needed: cloneTabs },
    { id: "add-button", description: "Add the Huddle button next to Files and Changes in the tab bar mod", needed: addButton },
    { id: "point-tabs", description: "Point the layout's tab bar to the cloned mod", needed: cloneTabs },
  ];
  return { layoutName, layout, shipped, tabsMod, tabsShipped, steps };
}

const isSetupResult = (value: Inspection | SetupResult): value is SetupResult => "status" in value;

/**
 * Read the state and say what is left to do. With apply, do it: only the steps that are needed, in an
 * order that never leaves the layout pointing at a tab bar without the button. Without it, nothing is
 * written and herdr-app is only asked what the window shows.
 */
export async function setup(apply: boolean): Promise<SetupResult> {
  const found = await inspect();
  if (isSetupResult(found)) return found;
  const needed = found.steps.filter((s) => s.needed);
  if (needed.length === 0) return { status: "docked" };
  if (!apply) return { status: "plan", steps: found.steps, hint: "Run herdr-huddle setup --apply to do the steps marked needed. It changes ~/.config/herdr-app/layouts and mods." };

  let layoutName = found.layoutName;
  let layout = found.layout;
  let tabsMod = found.tabsMod;
  const step = (id: string): boolean => found.steps.some((s) => s.id === id && s.needed);
  const fail = (message: string): never => { throw new Error(message); };

  if (step("clone-layout")) {
    const as = freeName(layoutName, (name) => existsSync(layoutFile(name)));
    const cloned = await run("layout.clone", { name: layoutName, as });
    if (cloned.code !== 0) fail("layout.clone failed: " + cloned.out.trim());
    if (!(await until(() => existsSync(layoutFile(as)), 3000))) fail("layout.clone did not create " + layoutFile(as));
    layoutName = as;
    layout = readJsonObject(layoutFile(as)) ?? fail("The cloned layout " + as + " is not readable.");
  }
  if (step("clone-tabs")) {
    const as = freeName(tabsMod, (name) => existsSync(modFolder(name)));
    const cloned = await run("mod.clone", { name: tabsMod, as });
    if (cloned.code !== 0) fail("mod.clone failed: " + cloned.out.trim());
    if (!(await until(() => existsSync(join(modFolder(as), "main.js")), 3000))) fail("mod.clone did not create " + modFolder(as));
    tabsMod = as;
  }
  if (step("add-button")) {
    const file = join(modFolder(tabsMod), "main.js");
    const edit = addHuddleButton(readText(file) ?? "");
    if (edit.status === "manual") return manual(edit.reason + " (mod " + tabsMod + ")");
    if (edit.status === "changed") writeFileSync(file, edit.value);
  }
  let next = layout;
  if (step("add-block")) {
    const edit = addHuddleBlock(next);
    if (edit.status === "manual") return manual(edit.reason);
    if (edit.status === "changed") next = edit.value;
  }
  if (step("point-tabs")) next = pointBlocks(next, found.tabsMod, tabsMod);
  if (next !== layout) writeFileSync(layoutFile(layoutName), JSON.stringify(next, null, 2) + "\n");
  return { status: "applied", steps: found.steps, hint: "Done. Herdr reloads a changed layout and mod by itself. The Huddle button is in the tab bar next to Files and Changes (layout " + layoutName + ")." };
}
