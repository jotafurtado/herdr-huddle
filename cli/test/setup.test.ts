// herdr-huddle setup: the pure edits on fixtures, then the command in a temporary HERDR_APP_HOME with a
// fake herdr-app on PATH (it logs every call and clones layouts and mods by copying them).
// Nothing here touches the real ~/.config/herdr-app.
import { afterAll, describe, expect, test } from "bun:test";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { addHuddleBlock, addHuddleButton, hasPanelButtons, pointBlocks, tabsModOf } from "../src/setup.ts";
import type { JsonObject } from "../src/types.ts";

const root = mkdtempSync(join(tmpdir(), "huddle-setup-"));
afterAll(() => rmSync(root, { recursive: true, force: true }));

/** The lines of the shipped tabs mod that setup reads and edits, with what is around them trimmed. */
const FACTORY_TABS = `import { View, div, svg, image } from "gpui-kit";
import { h_flex, ScrollHandle } from "gpui-base";
import { spaces, panes, run, openOverlay, theme, window, shared, layout, settings } from "herdr";

function find(node, id) {
  if (node?.id === id) return node;
  for (const child of node?.children ?? []) {
    const found = find(child, id);
    if (found) return found;
  }
  return null;
}

export default class Tabs extends View {
  render() {
    const t = theme();
    const space = spaces().find(p => p.active);
    const root = layout(), sidebar = find(root, "sidebar"), w = window();
    const panel = find(root, "panel"), body = find(root, "panel-body");
    const enabled = shared("workspace.panels") ?? ["files", "changes"];
    this.syncPanel(space, panel, body, enabled);
    const panelButton = (id, label, icon) => {
      const on = panel && !panel.hidden && body?.active === id;
      return h_flex().id(\`panel-\${id}\`).child(svg(icon).size(14)).child(label);
    };
    return h_flex().size_full()
      .child(button("tab-new", "+", () => openOverlay({ mod: "new-menu", kind: "popup", width: 250, height: 512 })))
      .when(enabled.includes("files"), el => el.child(panelButton("files", "Files", "mods/files/file.svg")))
      .when(enabled.includes("changes"), el => el.child(panelButton("changes", "Changes", "mods/changes/changes.svg")))
      .when(w?.buttons, el => el.child(button("minimize", w.platform === "windows" ? svg("mods/tabs/win-min.svg").size(16) : "−", () => run("window.minimize"))));
  }
}
`;

const BUTTON = ".when(enabled.includes(\"huddle\"), el => el.child(panelButton(\"huddle\", \"Huddle\", \"mods/huddle/icons/_sparkles.svg\")))";

const factoryLayout = (tabsMod = "tabs"): JsonObject => ({
  id: "root", type: "row",
  children: [
    { id: "sidebar", type: "block", content: { mod: "agents" } },
    { id: "work", type: "column", children: [
      { id: "tabs", type: "block", content: { mod: tabsMod }, window_drag: true },
      { id: "work-body", type: "row", children: [
        { id: "main", type: "block", content: { tab: "active" } },
        { id: "panel", type: "column", hidden: true, children: [
          { id: "panel-body", type: "stack", active: "files", children: [
            { id: "files", type: "block", content: { mod: "files" } },
            { id: "changes", type: "block", content: { mod: "changes" } },
          ] },
        ] },
      ] },
    ] },
  ],
});

const panelBody = (layout: JsonObject): JsonObject => {
  const find = (node: JsonObject): JsonObject | null => {
    if (node.id === "panel-body") return node;
    for (const child of (node.children as JsonObject[] | undefined) ?? []) { const found = find(child); if (found) return found; }
    return null;
  };
  return find(layout) as JsonObject;
};

describe("addHuddleBlock", () => {
  test("appends the block to panel-body, on a copy", () => {
    const layout = factoryLayout();
    const before = JSON.stringify(layout);
    const edit = addHuddleBlock(layout);
    expect(edit.status).toBe("changed");
    expect(JSON.stringify(layout)).toBe(before);
    const children = panelBody((edit as { value: JsonObject }).value).children as JsonObject[];
    expect(children.map((c) => c.id)).toEqual(["files", "changes", "huddle"]);
    expect(children[2]).toEqual({ id: "huddle", type: "block", content: { mod: "huddle" } });
  });

  test("changes nothing but the new child", () => {
    const edit = addHuddleBlock(factoryLayout()) as { value: JsonObject };
    const expected = factoryLayout();
    (panelBody(expected).children as JsonObject[]).push({ id: "huddle", type: "block", content: { mod: "huddle" } });
    expect(edit.value).toEqual(expected);
  });

  test("a second pass finds it done", () => {
    const once = (addHuddleBlock(factoryLayout()) as { value: JsonObject }).value;
    expect(addHuddleBlock(once)).toEqual({ status: "docked" });
  });

  test("an unrecognised structure is reported, not guessed", () => {
    const noBody = { id: "root", type: "row", children: [{ id: "x", type: "block", content: { mod: "files" } }] };
    expect(addHuddleBlock(noBody).status).toBe("manual");
    expect(addHuddleBlock({ id: "root", type: "row", children: [{ id: "panel-body", type: "column", children: [] }] }).status).toBe("manual");
    expect(addHuddleBlock({ id: "root", type: "row", children: [{ id: "panel-body", type: "stack" }] }).status).toBe("manual");
    expect(addHuddleBlock({}).status).toBe("manual");
    const clash = factoryLayout();
    (panelBody(clash).children as JsonObject[]).push({ id: "huddle", type: "block", content: { mod: "agents" } });
    expect(addHuddleBlock(clash)).toMatchObject({ status: "manual" });
    const renamed = factoryLayout();
    (panelBody(renamed).children as JsonObject[]).push({ id: "huddle-panel", type: "block", content: { mod: "huddle" } });
    expect(addHuddleBlock(renamed)).toMatchObject({ status: "manual" });
  });

  test("a Huddle block for a pane is not the sidebar's", () => {
    const layout = factoryLayout();
    (panelBody(layout).children as JsonObject[]).push({ id: "huddle", type: "block", content: { mod: "huddle", props: { terminal: "t1" } } });
    expect(addHuddleBlock(layout)).toMatchObject({ status: "manual" });
  });
});

describe("addHuddleButton", () => {
  test("adds the button after Changes and lets the enabled list take huddle in", () => {
    const edit = addHuddleButton(FACTORY_TABS);
    expect(edit.status).toBe("changed");
    const out = (edit as { value: string }).value;
    const was = FACTORY_TABS.split("\n");
    const now = out.split("\n");
    expect(now.length).toBe(was.length + 1);
    const changes = was.findIndex((l) => l.includes("panelButton(\"changes\""));
    expect(now[changes + 1]).toBe("      " + BUTTON);
    const enabled = was.findIndex((l) => l.includes("const enabled"));
    expect(now[enabled]).toBe("    const enabled = [...(shared(\"workspace.panels\") ?? [\"files\", \"changes\"]), ...(find(body, \"huddle\") ? [\"huddle\"] : [])];");
    // Every other line is as it was.
    const rest = now.filter((_l, i) => i !== changes + 1 && i !== enabled);
    expect(rest).toEqual(was.filter((_l, i) => i !== enabled));
  });

  test("a second pass finds it done, and so does a mod that has its own huddle button", () => {
    const once = (addHuddleButton(FACTORY_TABS) as { value: string }).value;
    expect(addHuddleButton(once)).toEqual({ status: "docked" });
    const own = FACTORY_TABS.replace("panelButton(\"changes\", \"Changes\"", "panelButton(\"huddle\", \"Huddle\"");
    expect(addHuddleButton(own).status).toBe("docked");
  });

  test("a text without the Files and Changes buttons is reported", () => {
    expect(addHuddleButton("export default class A {}").status).toBe("manual");
    expect(addHuddleButton(FACTORY_TABS.replace(/panelButton\("changes"/g, "tabButton(\"changes\"")).status).toBe("manual");
    expect(addHuddleButton("").status).toBe("manual");
  });

  test("buttons or an enabled list in another form are reported, and nothing is guessed", () => {
    // The buttons are somewhere else than a .when line.
    expect(addHuddleButton(FACTORY_TABS.replace(".when(enabled.includes(\"changes\"), el => el.child(", "|| (").replace("))),", "),")).status).toBe("manual");
    // The enabled list is not the shipped one.
    expect(addHuddleButton(FACTORY_TABS.replace("const enabled = shared(\"workspace.panels\") ?? [\"files\", \"changes\"];", "const enabled = [\"files\", \"changes\"];")).status).toBe("manual");
    // body is not in scope before it.
    expect(addHuddleButton(FACTORY_TABS.replace(", body = find(root, \"panel-body\")", "")).status).toBe("manual");
    // No find helper.
    expect(addHuddleButton(FACTORY_TABS.replace("function find(", "function look(")).status).toBe("manual");
  });

  test("hasPanelButtons wants both", () => {
    expect(hasPanelButtons(FACTORY_TABS)).toBe(true);
    expect(hasPanelButtons("panelButton(\"files\", \"Files\")")).toBe(false);
    expect(hasPanelButtons("")).toBe(false);
  });
});

describe("the tab bar mod of a layout", () => {
  test("is the mod whose text draws the Files and Changes buttons", () => {
    const sources: Record<string, string> = { agents: "export default class {}", tabs: FACTORY_TABS };
    expect(tabsModOf(factoryLayout(), (mod) => sources[mod] ?? null)).toBe("tabs");
    expect(tabsModOf(factoryLayout("my-tabs"), (mod) => (mod === "my-tabs" ? FACTORY_TABS : null))).toBe("my-tabs");
    expect(tabsModOf(factoryLayout(), () => null)).toBeNull();
  });

  test("pointBlocks repoints the block on a copy", () => {
    const layout = factoryLayout();
    const pointed = pointBlocks(layout, "tabs", "my-tabs");
    expect(JSON.stringify(layout)).toContain("\"mod\":\"tabs\"");
    expect(JSON.stringify(pointed)).toContain("\"mod\":\"my-tabs\"");
    expect(JSON.stringify(pointed)).not.toContain("\"mod\":\"tabs\"");
    expect(JSON.stringify(pointed).replace("my-tabs", "tabs")).toBe(JSON.stringify(layout));
  });
});

// The fake herdr-app. status answers with the layout in the file "shown"; layout.clone and mod.clone copy
// what is in the app home; everything it is asked is logged to calls.log; fail-clone makes layout.clone refuse.
const bin = join(root, "bin");
mkdirSync(bin, { recursive: true });
writeFileSync(join(bin, "herdr-app"), String.raw`#!/bin/sh
echo "$*" >> "$HERDR_APP_HOME/calls.log"
case "$1" in
  status)
    layout=$(cat "$HERDR_APP_HOME/shown")
    echo "{\"layout\":\"$layout\",\"tab\":\"tab1\"}" ;;
  do)
    name=$(echo "$3" | sed -n 's/.*"name":"\([^"]*\)".*/\1/p')
    as=$(echo "$3" | sed -n 's/.*"as":"\([^"]*\)".*/\1/p')
    case "$2" in
      layout.clone)
        if [ -f "$HERDR_APP_HOME/fail-clone" ]; then echo "clone refused" >&2; exit 1; fi
        if [ -e "$HERDR_APP_HOME/layouts/$as.json" ]; then echo "exists" >&2; exit 1; fi
        sed "1s/^{/{ \"cloned_from\": {\"name\": \"$name\", \"version\": \"0.0.0\"},/" "$HERDR_APP_HOME/layouts/$name.json" > "$HERDR_APP_HOME/layouts/$as.json"
        echo "$as" > "$HERDR_APP_HOME/shown"
        echo '{}' ;;
      mod.clone)
        if [ -e "$HERDR_APP_HOME/mods/$as" ]; then echo "exists" >&2; exit 1; fi
        cp -R "$HERDR_APP_HOME/mods/$name" "$HERDR_APP_HOME/mods/$as"
        sed "s#mods/$name/#mods/$as/#g" "$HERDR_APP_HOME/mods/$name/main.js" > "$HERDR_APP_HOME/mods/$as/main.js"
        echo "{\"cloned_from\":{\"name\":\"$name\",\"version\":\"0.0.0\"}}" > "$HERDR_APP_HOME/mods/$as/mod.json"
        echo '{}' ;;
      *) exit 1 ;;
    esac ;;
  *) exit 1 ;;
esac
`);
chmodSync(join(bin, "herdr-app"), 0o755);

const main = join(import.meta.dir, "..", "src", "main.ts");
/** Bun keeps its caches under HOME, so HOME is not the app home, whose files the tests compare. */
const userHome = join(root, "user-home");
mkdirSync(userHome, { recursive: true });
let n = 0;

interface Fixture { shown: string; layouts: Record<string, JsonObject>; mods: Record<string, { source: string; cloned?: boolean }> }

/** A fresh app home: the layouts and mods of the fixture, the layout shown, and an empty call log. */
function appHomeWith(fixture: Fixture): string {
  const dir = join(root, "home-" + n++);
  mkdirSync(join(dir, "layouts"), { recursive: true });
  mkdirSync(join(dir, "mods"), { recursive: true });
  for (const [name, layout] of Object.entries(fixture.layouts)) writeFileSync(join(dir, "layouts", name + ".json"), JSON.stringify(layout, null, 2) + "\n");
  for (const [name, mod] of Object.entries(fixture.mods)) {
    mkdirSync(join(dir, "mods", name), { recursive: true });
    writeFileSync(join(dir, "mods", name, "main.js"), mod.source);
    writeFileSync(join(dir, "mods", name, "mod.json"), JSON.stringify(mod.cloned ? { place: "none", cloned_from: { name: "tabs", version: "0.0.0" } } : { place: "none", title: "Tabs" }));
  }
  writeFileSync(join(dir, "shown"), fixture.shown);
  writeFileSync(join(dir, "calls.log"), "");
  return dir;
}

const factory = (): Fixture => ({ shown: "main", layouts: { main: factoryLayout() }, mods: { tabs: { source: FACTORY_TABS } } });

/** Every file under the app home, but the fake's own log and marker, with its content. */
function snapshot(dir: string, at = dir, out: Record<string, string> = {}): Record<string, string> {
  for (const name of readdirSync(at)) {
    const path = join(at, name);
    if (statSync(path).isDirectory()) snapshot(dir, path, out);
    else if (!["calls.log", "shown"].includes(name)) out[path.slice(dir.length)] = readFileSync(path, "utf8");
  }
  return out;
}

const calls = (dir: string): string[] => readFileSync(join(dir, "calls.log"), "utf8").split("\n").filter(Boolean);

async function setupCli(dir: string, args: string[], path = bin + ":/usr/bin:/bin"): Promise<{ code: number; out: string; json: Record<string, unknown> }> {
  const proc = Bun.spawn([process.execPath, main, "setup", ...args], { env: { HERDR_APP_HOME: dir, PATH: path, HOME: userHome }, stdout: "pipe", stderr: "pipe" });
  const out = await new Response(proc.stdout).text();
  const code = await proc.exited;
  return { code, out, json: JSON.parse(out) as Record<string, unknown> };
}

const stepsOf = (result: Record<string, unknown>): Record<string, boolean> =>
  Object.fromEntries((result.steps as { id: string; needed: boolean }[]).map((s) => [s.id, s.needed]));

describe("setup", () => {
  test("on a shipped layout and a shipped tabs mod, prints the plan and writes nothing", async () => {
    const dir = appHomeWith(factory());
    const before = snapshot(dir);
    const result = await setupCli(dir, []);
    expect(result.code).toBe(0);
    expect(result.out.trimEnd().includes("\n")).toBe(false);
    expect(result.json.status).toBe("plan");
    expect(stepsOf(result.json)).toEqual({ "clone-layout": true, "add-block": true, "clone-tabs": true, "add-button": true, "point-tabs": true });
    for (const step of result.json.steps as { id: string; description: string }[]) expect(step.description.length).toBeGreaterThan(10);
    expect(String(result.json.hint)).toContain("setup --apply");
    expect(snapshot(dir)).toEqual(before);
    // The only thing asked of herdr-app is what the window shows.
    expect(calls(dir)).toEqual(["status"]);
  });

  test("--apply clones the layout and the tabs mod, docks Huddle, and leaves Herdr's own files as they were", async () => {
    const dir = appHomeWith(factory());
    const before = snapshot(dir);
    const result = await setupCli(dir, ["--apply"]);
    expect(result.code).toBe(0);
    expect(result.json.status).toBe("applied");
    expect(calls(dir)).toEqual([
      "status",
      "do layout.clone {\"name\":\"main\",\"as\":\"my-main\"}",
      "do mod.clone {\"name\":\"tabs\",\"as\":\"my-tabs\"}",
    ]);
    const after = snapshot(dir);
    // The shipped layout and mod are byte for byte what they were.
    expect(after["/layouts/main.json"]).toBe(before["/layouts/main.json"] as string);
    expect(after["/mods/tabs/main.js"]).toBe(FACTORY_TABS);
    // The clones carry the work.
    const layout = JSON.parse(after["/layouts/my-main.json"] as string) as JsonObject;
    expect((panelBody(layout).children as JsonObject[]).map((c) => c.id)).toEqual(["files", "changes", "huddle"]);
    expect(JSON.stringify(layout)).toContain("\"mod\":\"my-tabs\"");
    expect(JSON.stringify(layout)).not.toContain("\"mod\":\"tabs\"");
    expect(JSON.stringify(layout)).toContain("cloned_from");
    const tabs = after["/mods/my-tabs/main.js"] as string;
    expect(tabs).toContain(BUTTON);
    expect(tabs).toContain("find(body, \"huddle\")");
    // A second run finds the work done, asks nothing of herdr-app but the status, and writes nothing.
    const done = snapshot(dir);
    const log = calls(dir).length;
    for (const args of [[], ["--apply"]]) {
      const again = await setupCli(dir, args);
      expect(again.out).toBe("{\"status\":\"docked\"}\n");
    }
    expect(snapshot(dir)).toEqual(done);
    expect(calls(dir).slice(log)).toEqual(["status", "status"]);
  });

  test("a layout of the user's own, with a shipped tabs mod, is edited in place and only the tabs mod is cloned", async () => {
    const mine = { ...factoryLayout(), cloned_from: { name: "main", version: "0.1.11" } };
    const dir = appHomeWith({ shown: "my-main", layouts: { "my-main": mine, main: factoryLayout() }, mods: { tabs: { source: FACTORY_TABS } } });
    const plan = await setupCli(dir, []);
    expect(stepsOf(plan.json)).toEqual({ "clone-layout": false, "add-block": true, "clone-tabs": true, "add-button": true, "point-tabs": true });
    const result = await setupCli(dir, ["--apply"]);
    expect(result.json.status).toBe("applied");
    expect(calls(dir)).toEqual(["status", "status", "do mod.clone {\"name\":\"tabs\",\"as\":\"my-tabs\"}"]);
    const layout = JSON.parse(readFileSync(join(dir, "layouts", "my-main.json"), "utf8")) as JsonObject;
    expect((panelBody(layout).children as JsonObject[]).map((c) => c.id)).toEqual(["files", "changes", "huddle"]);
    expect(layout.cloned_from).toEqual({ name: "main", version: "0.1.11" });
    expect(JSON.stringify(layout)).toContain("\"mod\":\"my-tabs\"");
    expect(existsSync(join(dir, "layouts", "my-main-2.json"))).toBe(false);
  });

  test("a layout and a tabs mod of the user's own are edited in place, with no clone", async () => {
    const mine = { ...factoryLayout("my-tabs"), cloned_from: { name: "main", version: "0.1.11" } };
    const dir = appHomeWith({ shown: "my-main", layouts: { "my-main": mine }, mods: { "my-tabs": { source: FACTORY_TABS, cloned: true } } });
    const plan = await setupCli(dir, []);
    expect(stepsOf(plan.json)).toEqual({ "clone-layout": false, "add-block": true, "clone-tabs": false, "add-button": true, "point-tabs": false });
    const result = await setupCli(dir, ["--apply"]);
    expect(result.json.status).toBe("applied");
    expect(calls(dir).every((c) => c === "status")).toBe(true);
    expect(readFileSync(join(dir, "mods", "my-tabs", "main.js"), "utf8")).toContain(BUTTON);
    expect(readFileSync(join(dir, "layouts", "my-main.json"), "utf8")).toContain("\"id\": \"huddle\"");
    expect((await setupCli(dir, [])).out).toBe("{\"status\":\"docked\"}\n");
  });

  test("with the block already there and only the button missing, only the button is added", async () => {
    const layout = (addHuddleBlock({ ...factoryLayout("my-tabs"), cloned_from: { name: "main", version: "0" } }) as { value: JsonObject }).value;
    const dir = appHomeWith({ shown: "my-main", layouts: { "my-main": layout }, mods: { "my-tabs": { source: FACTORY_TABS, cloned: true } } });
    const plan = await setupCli(dir, []);
    expect(stepsOf(plan.json)).toEqual({ "clone-layout": false, "add-block": false, "clone-tabs": false, "add-button": true, "point-tabs": false });
    const before = readFileSync(join(dir, "layouts", "my-main.json"), "utf8");
    await setupCli(dir, ["--apply"]);
    expect(readFileSync(join(dir, "layouts", "my-main.json"), "utf8")).toBe(before);
    expect(readFileSync(join(dir, "mods", "my-tabs", "main.js"), "utf8")).toContain(BUTTON);
  });

  test("an already docked setup answers docked, with and without --apply, and writes nothing", async () => {
    const layout = (addHuddleBlock({ ...factoryLayout("my-tabs"), cloned_from: { name: "main", version: "0" } }) as { value: JsonObject }).value;
    const source = (addHuddleButton(FACTORY_TABS) as { value: string }).value;
    const dir = appHomeWith({ shown: "my-main", layouts: { "my-main": layout }, mods: { "my-tabs": { source, cloned: true } } });
    const before = snapshot(dir);
    for (const args of [[], ["--apply"]]) expect((await setupCli(dir, args)).out).toBe("{\"status\":\"docked\"}\n");
    expect(snapshot(dir)).toEqual(before);
    expect(calls(dir)).toEqual(["status", "status"]);
  });

  test("a clone never overwrites: a taken name moves on to the next", async () => {
    const fixture = factory();
    fixture.layouts["my-main"] = factoryLayout();
    fixture.mods["my-tabs"] = { source: "export default class {}" };
    const dir = appHomeWith(fixture);
    const mine = readFileSync(join(dir, "layouts", "my-main.json"), "utf8");
    const result = await setupCli(dir, ["--apply"]);
    expect(result.json.status).toBe("applied");
    expect(calls(dir)).toContain("do layout.clone {\"name\":\"main\",\"as\":\"my-main-2\"}");
    expect(calls(dir)).toContain("do mod.clone {\"name\":\"tabs\",\"as\":\"my-tabs-2\"}");
    expect(readFileSync(join(dir, "layouts", "my-main.json"), "utf8")).toBe(mine);
    expect(readFileSync(join(dir, "mods", "my-tabs", "main.js"), "utf8")).toBe("export default class {}");
    expect(readFileSync(join(dir, "layouts", "my-main-2.json"), "utf8")).toContain("\"mod\": \"my-tabs-2\"");
  });

  test("a layout without panel-body is reported as manual, and nothing is changed or cloned", async () => {
    const noBody = { id: "root", type: "row", children: [{ id: "tabs", type: "block", content: { mod: "tabs" } }] };
    const dir = appHomeWith({ shown: "main", layouts: { main: noBody }, mods: { tabs: { source: FACTORY_TABS } } });
    const before = snapshot(dir);
    for (const args of [[], ["--apply"]]) {
      const result = await setupCli(dir, args);
      expect(result.code).toBe(0);
      expect(result.json.status).toBe("manual");
      expect(String(result.json.reason)).toContain("panel-body");
      expect((result.json.instructions as string[]).length).toBeGreaterThan(2);
      expect((result.json.instructions as string[]).join("\n")).toContain("\"id\":\"huddle\"");
    }
    expect(snapshot(dir)).toEqual(before);
    expect(calls(dir).every((c) => c === "status")).toBe(true);
  });

  test("a tab bar mod without the Files and Changes buttons is reported as manual", async () => {
    const dir = appHomeWith({ shown: "main", layouts: { main: factoryLayout() }, mods: { tabs: { source: "export default class Tabs {}" } } });
    const before = snapshot(dir);
    const result = await setupCli(dir, ["--apply"]);
    expect(result.json.status).toBe("manual");
    expect(String(result.json.reason)).toContain("Files and Changes");
    expect(snapshot(dir)).toEqual(before);
    expect(calls(dir)).toEqual(["status"]);
  });

  test("a tab bar mod laid out differently from the shipped one is reported as manual", async () => {
    const odd = FACTORY_TABS.replace("const enabled = shared(\"workspace.panels\") ?? [\"files\", \"changes\"];", "const enabled = [\"files\", \"changes\"];");
    const dir = appHomeWith({ shown: "main", layouts: { main: factoryLayout() }, mods: { tabs: { source: odd } } });
    const before = snapshot(dir);
    const result = await setupCli(dir, ["--apply"]);
    expect(result.json.status).toBe("manual");
    expect(String(result.json.reason)).toContain("enabled");
    expect(snapshot(dir)).toEqual(before);
    expect(calls(dir)).toEqual(["status"]);
  });

  test("with Herdr not answering, or no layout file, it is manual and writes nothing", async () => {
    const dir = appHomeWith(factory());
    const before = snapshot(dir);
    const noApp = await setupCli(dir, ["--apply"], "/usr/bin:/bin");
    expect(noApp.json.status).toBe("manual");
    expect(String(noApp.json.reason)).toContain("not running");
    const gone = appHomeWith({ ...factory(), shown: "other" });
    const noFile = await setupCli(gone, ["--apply"]);
    expect(noFile.json.status).toBe("manual");
    expect(String(noFile.json.reason)).toContain("other");
    expect(snapshot(dir)).toEqual(before);
  });

  test("a clone that fails stops the setup before anything else is written", async () => {
    const dir = appHomeWith(factory());
    writeFileSync(join(dir, "fail-clone"), "");
    const before = snapshot(dir);
    const result = await setupCli(dir, ["--apply"]);
    expect(result.code).toBe(1);
    expect(result.json.status).toBe("error");
    expect(String(result.json.error)).toContain("layout.clone failed");
    expect(String(result.json.error)).toContain("clone refused");
    expect(snapshot(dir)).toEqual(before);
    expect(calls(dir).some((c) => c.startsWith("do mod.clone"))).toBe(false);
  });

  test("setup is in the help", async () => {
    const proc = Bun.spawn([process.execPath, main, "help"], { env: { PATH: "/usr/bin:/bin", HOME: userHome }, stdout: "pipe", stderr: "pipe" });
    const help = await new Response(proc.stdout).text();
    expect(help).toContain("herdr-huddle setup [--apply]");
  });
});
