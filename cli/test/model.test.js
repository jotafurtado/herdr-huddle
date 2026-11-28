import { describe, expect, test } from "bun:test";
import { Surface, replyBody, interpolate, expandChildren, evalString, callFunction, failedChecks, buildAction, setAt, getAt, safeUrl, formatNumber } from "../../mods/huddle/model.js";

const surface = () => {
  const s = new Surface("x");
  s.apply({ version: "1.0", createSurface: { surfaceId: "x", components: [{ id: "root", component: "Text", text: "hi" }], dataModel: { user: { name: "Jota" }, items: [{ n: "a" }, { n: "b" }], v: 1234.5 } } });
  return s;
};

describe("model", () => {
  test("formatString with a path and a function", () => {
    const s = surface();
    expect(interpolate("Hello ${/user/name}, ${formatNumber(value:${/v}, decimals:2)}".replaceAll("§", "$"), { surface: s, base: "/" })).toBe("Hello Jota, 1,234.50");
  });

  test("template and relative path", () => {
    const s = surface();
    const kids = expandChildren({ componentId: "row", path: "/items" }, { surface: s, base: "/" });
    expect(kids.map((k) => k.base)).toEqual(["/items/0", "/items/1"]);
    expect(evalString({ "@path": "n" }, { surface: s, base: "/items/1" })).toBe("b");
  });

  test("updateDataModel deletes a value set to null", () => {
    const s = surface();
    s.apply({ version: "1.0", updateDataModel: { surfaceId: "x", path: "/user/name", value: null } });
    expect(s.dataModel.user).toEqual({});
  });

  test("checks and actions with resolved context", () => {
    const s = surface();
    const ctx = { surface: s, base: "/" };
    expect(failedChecks({ "@checks": [{ condition: { "@call": "required", args: { value: { "@path": "/nada" } } }, message: "Required." }] }, ctx)).toEqual(["Required."]);
    const msg = buildAction(s, "go", { name: "ok", context: { who: { "@path": "/user/name" }, fixed: 1 } }, ctx);
    expect(msg.action.context).toEqual({ who: "Jota", fixed: 1 });
    expect(msg.version).toBe("1.0");
  });

  test("logic and formatting functions", () => {
    const ctx = { surface: surface(), base: "/" };
    expect(callFunction("or", { values: [{ "@call": "required", args: { value: "" } }, true] }, ctx)).toBe(true);
    expect(callFunction("formatCurrency", { value: 10, currency: "BRL" }, ctx)).toBe("R$10.00");
    expect(formatNumber(-1234567.891, 1)).toBe("-1,234,567.9");
    expect(setAt({}, "/a/0/b", 1)).toEqual({ a: [{ b: 1 }] });
  });

  test("a path cannot reach Object.prototype", () => {
    for (const path of ["/__proto__/leak", "/constructor/prototype/leak", "/a/__proto__/leak"]) {
      expect(setAt({}, path, "yes")).toEqual({});
      expect(/** @type {Record<string, unknown>} */ ({}).leak).toBeUndefined();
    }
    expect(getAt({}, "/toString")).toBeUndefined();
    expect(getAt({}, "/constructor/name")).toBeUndefined();
    const s = surface();
    expect(s.apply({ version: "1.0", updateDataModel: { surfaceId: "x", path: "/__proto__/leak", value: 1 } })).toContain("not allowed");
    s.set("/__proto__/leak", "/", "typed");
    expect(/** @type {Record<string, unknown>} */ ({}).leak).toBeUndefined();
    expect(s.dataModel.user).toEqual({ name: "Jota" });
  });

  test("openUrl accepts only web and mail links", () => {
    expect(safeUrl(" https://herdr.dev/mods ")).toBe("https://herdr.dev/mods");
    expect(safeUrl("mailto:someone@example.com")).toBe("mailto:someone@example.com");
    for (const url of ["file:///etc/passwd", "javascript:alert(1)", "vscode://open?x=1", "/usr/bin/open", "https://", "http://a b", "", null, 42]) expect(safeUrl(url)).toBeNull();
    /** @type {string[]} */
    const opened = [];
    callFunction("openUrl", { url: "https://a2ui.org" }, { surface: surface(), base: "/", openUrl: (url) => opened.push(url) });
    // With no opener in the context, as in an agent's callRendererFunction, nothing opens.
    callFunction("openUrl", { url: "https://a2ui.org" }, { surface: surface(), base: "/" });
    expect(opened).toEqual(["https://a2ui.org"]);
  });

  test("sendDataModel: absent means true, only an explicit false turns it off", () => {
    const create = (extra) => { const s = new Surface("y"); s.apply({ version: "1.0", createSurface: { surfaceId: "y", components: [{ id: "root", component: "Text", text: "hi" }], dataModel: { n: 1 }, ...extra } }); return s; };
    expect(new Surface("y").sendDataModel).toBe(true);
    expect(create({}).sendDataModel).toBe(true);
    expect(create({ sendDataModel: true }).sendDataModel).toBe(true);
    expect(create({ sendDataModel: false }).sendDataModel).toBe(false);
    // Only false counts: other falsy values keep sending.
    for (const value of [0, null, ""]) expect(create({ sendDataModel: value }).sendDataModel).toBe(true);
  });

  test("the outbox body carries the data model unless sendDataModel is false", () => {
    const message = { version: "1.0", action: { name: "ok" } };
    const body = (extra) => { const s = new Surface("y"); s.apply({ version: "1.0", createSurface: { surfaceId: "y", components: [], dataModel: { n: 1 }, ...extra } }); return JSON.parse(replyBody(s, "y", 42, message)); };
    expect(body({})).toEqual({ surfaceId: "y", createdAt: 42, message, dataModel: { n: 1 } });
    expect(body({ sendDataModel: true }).dataModel).toEqual({ n: 1 });
    const withheld = body({ sendDataModel: false });
    expect("dataModel" in withheld).toBe(false);
    expect(withheld).toEqual({ surfaceId: "y", createdAt: 42, message });
  });
});
