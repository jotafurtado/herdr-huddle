// The cards for permission requests and plans, and the decision each click stands for. No panel needed.
import { describe, expect, test } from "bun:test";
import { PLAN_LIMIT, REVIEW_LIMIT, decide, decisionFor, hookOutput, permissionCard, planCard, toolLabel, usableSuggestion, type PermissionCard } from "../src/permission.ts";
import { validateSurface } from "../src/validate.ts";
import { Surface } from "../../mods/huddle/model.js";
import { choicesOf } from "../../mods/huddle/keys.js";
import type { A2uiMessage, AnswerAction, JsonObject, WaitResult } from "../src/types.ts";

/** The createSurface body of a card's message. */
const surfaceOf = (card: PermissionCard): { components: JsonObject[]; dataModel: JsonObject; catalogId: string; sendDataModel: boolean } =>
  (card.message as unknown as { createSurface: { components: JsonObject[]; dataModel: JsonObject; catalogId: string; sendDataModel: boolean } }).createSurface;
const byId = (card: PermissionCard, id: string): JsonObject | undefined => surfaceOf(card).components.find((c) => c.id === id);
const ids = (card: PermissionCard): string[] => surfaceOf(card).components.map((c) => String(c.id));
const click = (name: string, context: JsonObject = {}): AnswerAction => ({ name, context });

const rules = { type: "addRules", rules: [{ toolName: "Bash", ruleContent: "npm test:*" }], behavior: "allow", destination: "localSettings" };
const mode = { type: "setMode", mode: "acceptEdits", destination: "session" };

/** The ids the number keys reach on a card, in order, as the panel computes them. */
function numbered(card: PermissionCard): string[] {
  const surface = new Surface("s");
  surface.apply(card.message);
  return choicesOf(surface).map((c: { id: string }) => c.id);
}

/** The card must be one the renderer's own validation accepts. */
function expectValid(card: PermissionCard | null): PermissionCard {
  expect(card).not.toBeNull();
  const messages: A2uiMessage[] = [(card as PermissionCard).message];
  expect(validateSurface(messages)).toEqual([]);
  return card as PermissionCard;
}

describe("toolLabel", () => {
  test("an MCP tool reads as server: tool, anything else stays as it is", () => {
    expect(toolLabel("mcp__github__create_issue")).toBe("github: create_issue");
    expect(toolLabel("mcp__my_server__tool__v2")).toBe("my_server: tool__v2");
    expect(toolLabel("Bash")).toBe("Bash");
    expect(toolLabel("mcp__broken")).toBe("mcp__broken");
  });
});

describe("usableSuggestion", () => {
  test("an allow rule is usable and comes back as Claude Code sent it", () => {
    const found = usableSuggestion([rules]);
    expect(found?.label).toBe("Always Allow");
    expect(found?.raw).toBe(rules);
    expect(found?.rules).toBe("Bash(npm test:*)");
    expect(found?.caption).toContain("localSettings");
  });

  test("the acceptEdits mode is usable", () => {
    const found = usableSuggestion([mode]);
    expect(found?.label).toBe("Allow and Switch to acceptEdits");
    expect(found?.raw).toBe(mode);
    expect(found?.rules).toBeNull();
  });

  test("it is the first usable one, skipping what is not", () => {
    const other = { type: "setMode", mode: "plan", destination: "session" };
    expect(usableSuggestion([other, mode, rules])?.raw).toBe(mode);
    expect(usableSuggestion([other, rules, mode])?.raw).toBe(rules);
  });

  test("no other mode is ever usable", () => {
    for (const name of ["bypassPermissions", "auto", "dontAsk", "plan", "default", "acceptEditsPlus", "ACCEPTEDITS", ""]) {
      expect(usableSuggestion([{ type: "setMode", mode: name, destination: "session" }])).toBeNull();
    }
  });

  test("a rule is usable only as allow", () => {
    for (const behavior of ["deny", "ask", "", undefined]) expect(usableSuggestion([{ ...rules, behavior }])).toBeNull();
    expect(usableSuggestion([{ type: "removeRules", rules: rules.rules, behavior: "allow", destination: "localSettings" }])).toBeNull();
    expect(usableSuggestion([{ type: "addDirectories", directories: ["/tmp"], destination: "session" }])).toBeNull();
  });

  test("a malformed suggestion is skipped", () => {
    expect(usableSuggestion(undefined)).toBeNull();
    expect(usableSuggestion("addRules")).toBeNull();
    expect(usableSuggestion([null, 3, "x", [], {}])).toBeNull();
    expect(usableSuggestion([{ ...rules, rules: [] }])).toBeNull();
    expect(usableSuggestion([{ ...rules, rules: [{ ruleContent: "x" }] }])).toBeNull();
    expect(usableSuggestion([{ ...rules, rules: [{ toolName: "" }] }])).toBeNull();
    expect(usableSuggestion([{ ...rules, rules: [{ toolName: "Bash", ruleContent: 3 }] }])).toBeNull();
    expect(usableSuggestion([{ ...rules, rules: [{ toolName: "Bash" }, "oops"] }])).toBeNull();
    expect(usableSuggestion([{ ...rules, destination: "somewhere" }])).toBeNull();
    expect(usableSuggestion([{ ...rules, destination: undefined }])).toBeNull();
    expect(usableSuggestion([{ ...mode, destination: "elsewhere" }])).toBeNull();
  });

  test("a rule too long to show whole is not offered", () => {
    const long = { ...rules, rules: [{ toolName: "Bash", ruleContent: "x".repeat(REVIEW_LIMIT) }] };
    expect(usableSuggestion([long])).toBeNull();
    expect(usableSuggestion([long, mode])?.raw).toBe(mode);
  });

  test("several rules show one per line, and a rule with no content shows its tool", () => {
    const many = { ...rules, rules: [{ toolName: "Bash", ruleContent: "git status" }, { toolName: "Read" }] };
    expect(usableSuggestion([many])?.rules).toBe("Bash(git status)\nRead");
    expect(usableSuggestion([many])?.caption).toContain("these rules");
  });
});

describe("permission card", () => {
  test("a Bash command shows in full under its description, with a reason field and the three buttons", () => {
    const card = expectValid(permissionCard("perm-1", "Bash", { command: "npm test -- --watch=false", description: "Run the tests" }, [rules]));
    expect(card.kind).toBe("permission");
    expect(card.title).toBe("Allow Bash?");
    expect(byId(card, "description")?.text).toBe("Run the tests");
    expect(byId(card, "code-0")).toMatchObject({ component: "Code", code: "npm test -- --watch=false", title: "Command", language: "bash" });
    expect(byId(card, "reason")).toMatchObject({ component: "TextField", label: "Reason (optional)", variant: "longText" });
    expect(byId(card, "deny-label")?.text).toBe("Deny");
    expect(byId(card, "suggestion-label")?.text).toBe("Always Allow");
    expect(byId(card, "allow-label")?.text).toBe("Allow");
    expect(byId(card, "allow")?.variant).toBe("primary");
    expect(byId(card, "deny")?.variant).toBeUndefined();
    expect(byId(card, "actions")?.children).toEqual(["deny", "suggestion", "allow"]);
    expect(byId(card, "suggestion-rules")).toMatchObject({ component: "Code", code: "Bash(npm test:*)" });
    expect(byId(card, "suggestion-caption")?.text).toContain("localSettings");
    expect(card.suggestion?.raw).toBe(rules);
  });

  test("only the suggestion button is kept off the number keys", () => {
    const card = expectValid(permissionCard("perm-1", "Bash", { command: "ls" }, [rules]));
    expect(byId(card, "suggestion")?.["@metadata"]).toEqual({ extensions: { herdr_key: false } });
    expect(byId(card, "deny")?.["@metadata"]).toBeUndefined();
    expect(byId(card, "allow")?.["@metadata"]).toBeUndefined();
    const edits = expectValid(permissionCard("perm-1", "Edit", { file_path: "/a.ts", old_string: "a", new_string: "b" }, [mode]));
    expect(byId(edits, "suggestion")?.["@metadata"]).toEqual({ extensions: { herdr_key: false } });
  });

  test("with a suggestion, key 1 is Deny and key 2 is Allow; the suggestion is only a click", () => {
    for (const suggestions of [[rules], [mode]]) {
      const card = expectValid(permissionCard("perm-1", "Bash", { command: "ls" }, suggestions));
      expect(numbered(card)).toEqual(["deny", "allow"]);
    }
    const plain = expectValid(permissionCard("perm-1", "Bash", { command: "ls" }, undefined));
    expect(numbered(plain)).toEqual(["deny", "allow"]);
    const plan = expectValid(planCard("plan-1", { plan: "Do it", planFilePath: "/p.md" }));
    expect(numbered(plan)).toEqual(["keep", "approve"]);
  });

  test("the surface is a Herdr catalog surface that does not send its data model", () => {
    const card = expectValid(permissionCard("perm-1", "Bash", { command: "ls" }, undefined));
    expect(surfaceOf(card).catalogId).toBe("urn:herdr-huddle:catalog:herdr:v1");
    expect(surfaceOf(card).sendDataModel).toBe(false);
    expect(surfaceOf(card).dataModel).toEqual({ reason: "" });
  });

  test("every button reports the reason field in its context", () => {
    const card = expectValid(permissionCard("perm-1", "Bash", { command: "ls" }, [mode]));
    for (const id of ["deny", "suggestion", "allow"]) {
      expect(byId(card, id)?.action).toEqual({ event: { name: id, context: { reason: { "@path": "/reason" } } } });
    }
  });

  test("the acceptEdits suggestion becomes Allow and Switch to acceptEdits, with no rule block", () => {
    const card = expectValid(permissionCard("perm-1", "Edit", { file_path: "/a.ts", old_string: "a", new_string: "b" }, [mode]));
    expect(byId(card, "suggestion-label")?.text).toBe("Allow and Switch to acceptEdits");
    expect(byId(card, "suggestion-rules")).toBeUndefined();
  });

  test("with no usable suggestion there is no suggestion button", () => {
    const risky = [{ type: "setMode", mode: "bypassPermissions", destination: "session" }, { type: "setMode", mode: "auto", destination: "session" }, { type: "setMode", mode: "dontAsk", destination: "session" }];
    for (const suggestions of [undefined, [], risky, [{ ...rules, behavior: "deny" }]]) {
      const card = expectValid(permissionCard("perm-1", "Bash", { command: "ls" }, suggestions));
      expect(card.suggestion).toBeNull();
      expect(ids(card).some((id) => id.startsWith("suggestion"))).toBe(false);
      expect(byId(card, "actions")?.children).toEqual(["deny", "allow"]);
    }
  });

  test("a mode other than acceptEdits never becomes a button, whatever else is in the list", () => {
    const card = expectValid(permissionCard("perm-1", "Bash", { command: "ls" }, [{ type: "setMode", mode: "bypassPermissions", destination: "session" }, mode]));
    expect(card.suggestion?.raw).toBe(mode);
    expect(JSON.stringify(card.message)).not.toContain("bypassPermissions");
  });

  test("a command that runs outside the sandbox says so", () => {
    const card = expectValid(permissionCard("perm-1", "Bash", { command: "curl x", dangerouslyDisableSandbox: true }, undefined));
    expect(byId(card, "note-0")?.text).toBe("This command runs outside the sandbox.");
    const plain = expectValid(permissionCard("perm-1", "Bash", { command: "curl x" }, undefined));
    expect(byId(plain, "note-0")).toBeUndefined();
  });

  test("Edit shows the path, what goes and what comes", () => {
    const card = expectValid(permissionCard("perm-1", "Edit", { file_path: "/src/a.ts", old_string: "const a = 1;", new_string: "const a = 2;", replace_all: true }, undefined));
    expect(byId(card, "code-0")).toMatchObject({ title: "File", code: "/src/a.ts" });
    expect(byId(card, "code-1")).toMatchObject({ title: "Remove", code: "const a = 1;", language: "ts" });
    expect(byId(card, "code-2")).toMatchObject({ title: "Add", code: "const a = 2;", language: "ts" });
    expect(byId(card, "note-0")?.text).toBe("Replaces every occurrence.");
  });

  test("Write shows the path and the content", () => {
    const card = expectValid(permissionCard("perm-1", "Write", { file_path: "/notes/readme.md", content: "# Title" }, undefined));
    expect(byId(card, "code-0")).toMatchObject({ title: "File", code: "/notes/readme.md" });
    expect(byId(card, "code-1")).toMatchObject({ title: "Content", code: "# Title", language: "markdown" });
  });

  test("MultiEdit shows each change in order", () => {
    const card = expectValid(permissionCard("perm-1", "MultiEdit", { file_path: "/a.php", edits: [{ old_string: "a", new_string: "b" }, { old_string: "c", new_string: "d" }] }, undefined));
    expect(["code-0", "code-1", "code-2", "code-3", "code-4"].map((id) => byId(card, id)?.title)).toEqual(["File", "Remove 1", "Add 1", "Remove 2", "Add 2"]);
    expect(byId(card, "code-4")).toMatchObject({ code: "d", language: "php" });
  });

  test("NotebookEdit shows the notebook and the new source", () => {
    const card = expectValid(permissionCard("perm-1", "NotebookEdit", { notebook_path: "/n.ipynb", new_source: "print(1)", edit_mode: "insert", cell_id: "c1" }, undefined));
    expect(byId(card, "code-0")).toMatchObject({ title: "Notebook", code: "/n.ipynb" });
    expect(byId(card, "code-1")).toMatchObject({ title: "New Source", code: "print(1)" });
    expect(byId(card, "note-0")?.text).toBe("Mode: insert, cell c1.");
  });

  test("any other tool shows its whole input as JSON, and so does an input of an unexpected shape", () => {
    const input = { url: "https://example.com", prompt: "read it" };
    const web = expectValid(permissionCard("perm-1", "WebFetch", input, undefined));
    expect(byId(web, "code-0")).toMatchObject({ title: "Input", language: "json", code: JSON.stringify(input, null, 2) });
    const odd = expectValid(permissionCard("perm-1", "Bash", { cmd: "ls" }, undefined));
    expect(byId(odd, "code-0")?.code).toBe(JSON.stringify({ cmd: "ls" }, null, 2));
    const brokenEdit = expectValid(permissionCard("perm-1", "MultiEdit", { file_path: "/a", edits: [{ old_string: "a" }] }, undefined));
    expect(byId(brokenEdit, "code-0")?.title).toBe("Input");
  });

  test("an MCP tool is titled server: tool", () => {
    const card = expectValid(permissionCard("perm-1", "mcp__github__create_issue", { title: "x" }, undefined));
    expect(card.title).toBe("Allow github: create_issue?");
  });

  test("the content to review may be as long as REVIEW_LIMIT, and no longer", () => {
    expect(REVIEW_LIMIT).toBe(6000);
    expectValid(permissionCard("perm-1", "Bash", { command: "x".repeat(6000) }, undefined));
    expect(permissionCard("perm-1", "Bash", { command: "x".repeat(6001) }, undefined)).toBeNull();
    // Every piece counts, not only the first one.
    expect(permissionCard("perm-1", "Edit", { file_path: "/a", old_string: "x".repeat(2998), new_string: "y".repeat(3000) }, undefined)).not.toBeNull();
    expect(permissionCard("perm-1", "Edit", { file_path: "/a", old_string: "x".repeat(2999), new_string: "y".repeat(3000) }, undefined)).toBeNull();
    expect(permissionCard("perm-1", "Write", { file_path: "/a", content: "z".repeat(6001) }, undefined)).toBeNull();
    expect(permissionCard("perm-1", "WebFetch", { prompt: "q".repeat(6000) }, undefined)).toBeNull();
    // So does the description above them.
    expect(permissionCard("perm-1", "Bash", { command: "x".repeat(5990), description: "d".repeat(11) }, undefined)).toBeNull();
  });

  test("the card never carries a cut-down version of what is over the limit", () => {
    expect(permissionCard("perm-1", "Bash", { command: "x".repeat(7000) }, [rules, mode])).toBeNull();
  });

  test("no card without a usable tool name or input", () => {
    expect(permissionCard("perm-1", undefined, { command: "ls" }, undefined)).toBeNull();
    expect(permissionCard("perm-1", "", { command: "ls" }, undefined)).toBeNull();
    expect(permissionCard("perm-1", 7, { command: "ls" }, undefined)).toBeNull();
    expect(permissionCard("perm-1", "Bash tool", { command: "ls" }, undefined)).toBeNull();
    expect(permissionCard("perm-1", "T".repeat(101), { command: "ls" }, undefined)).toBeNull();
    for (const input of [undefined, null, "ls", 3, [], ["ls"]]) expect(permissionCard("perm-1", "Bash", input, undefined)).toBeNull();
  });

  test("AskUserQuestion and ExitPlanMode are not permission cards", () => {
    expect(permissionCard("perm-1", "AskUserQuestion", { questions: [] }, undefined)).toBeNull();
    expect(permissionCard("perm-1", "ExitPlanMode", { plan: "x" }, undefined)).toBeNull();
  });
});

describe("plan card", () => {
  test("shows the plan, its file, a feedback field and the two buttons", () => {
    const card = expectValid(planCard("plan-1", { plan: "# Plan\n\n1. Do it", planFilePath: "/home/me/.claude/plans/p_1.md" }));
    expect(card.kind).toBe("plan");
    expect(card.title).toBe("Review Plan");
    expect(byId(card, "plan")?.text).toBe("# Plan\n\n1. Do it");
    expect(byId(card, "plan-path")).toMatchObject({ variant: "caption", text: "/home/me/.claude/plans/p_1.md" });
    expect(byId(card, "feedback")).toMatchObject({ label: "Feedback (optional)", variant: "longText" });
    expect(byId(card, "keep-label")?.text).toBe("Keep Planning");
    expect(byId(card, "approve-label")?.text).toBe("Approve Plan");
    expect(byId(card, "approve")?.variant).toBe("primary");
    expect(byId(card, "keep")?.variant).toBeUndefined();
    expect(byId(card, "actions")?.children).toEqual(["keep", "approve"]);
    expect(surfaceOf(card).sendDataModel).toBe(false);
    expect(surfaceOf(card).dataModel).toEqual({ feedback: "" });
    expect(card.suggestion).toBeNull();
  });

  test("the file line is left out when there is no path", () => {
    expect(byId(expectValid(planCard("plan-1", { plan: "p" })), "plan-path")).toBeUndefined();
  });

  test("a plan may be as long as PLAN_LIMIT, and no longer", () => {
    expect(PLAN_LIMIT).toBe(12000);
    expectValid(planCard("plan-1", { plan: "p".repeat(12000) }));
    expect(planCard("plan-1", { plan: "p".repeat(12001) })).toBeNull();
  });

  test("no card without a plan", () => {
    for (const input of [undefined, null, "plan", [], {}, { plan: "" }, { plan: "   " }, { plan: 3 }, { planFilePath: "/p.md" }]) expect(planCard("plan-1", input)).toBeNull();
  });
});

describe("decide", () => {
  const bash = expectValid(permissionCard("perm-1", "Bash", { command: "ls" }, [rules]));
  const edit = expectValid(permissionCard("perm-1", "Edit", { file_path: "/a", old_string: "a", new_string: "b" }, [mode]));
  const plain = expectValid(permissionCard("perm-1", "Bash", { command: "ls" }, undefined));
  const plan = expectValid(planCard("plan-1", { plan: "# Plan", planFilePath: "/p.md", extra: { nested: [1, 2] } }));

  test("Allow allows, and nothing more", () => {
    expect(decide(bash, click("allow", { reason: "ok" }))).toEqual({ behavior: "allow" });
  });

  test("the suggestion allows and hands the suggestion back unchanged", () => {
    const decision = decide(bash, click("suggestion"));
    expect(decision).toEqual({ behavior: "allow", updatedPermissions: [rules] });
    expect(decision && "updatedPermissions" in decision ? decision.updatedPermissions?.[0] : null).toBe(rules);
    expect(decide(edit, click("suggestion"))).toEqual({ behavior: "allow", updatedPermissions: [mode] });
  });

  test("the suggestion button means nothing when the card had none", () => {
    expect(decide(plain, click("suggestion"))).toBeNull();
  });

  test("Deny denies, with the reason when there is one", () => {
    expect(decide(bash, click("deny", { reason: "  use a dry run  " }))).toEqual({ behavior: "deny", message: "The user denied this request in Huddle. Reason: use a dry run" });
    const contexts: JsonObject[] = [{}, { reason: "" }, { reason: "   " }, { reason: 4 }, { reason: null }];
    for (const context of contexts) {
      expect(decide(bash, click("deny", context))).toEqual({ behavior: "deny", message: "The user denied this request in Huddle." });
    }
  });

  test("Approve Plan allows with the tool input as received", () => {
    const decision = decide(plan, click("approve", { feedback: "ignored" }));
    expect(decision).toEqual({ behavior: "allow", updatedInput: { plan: "# Plan", planFilePath: "/p.md", extra: { nested: [1, 2] } } });
    expect(decision && "updatedInput" in decision ? decision.updatedInput : null).toBe(plan.toolInput);
  });

  test("Keep Planning denies with the fixed sentence and the feedback", () => {
    expect(decide(plan, click("keep", { feedback: " add a rollback step " }))).toEqual({ behavior: "deny", message: "The user wants to keep planning.\n\nFeedback: add a rollback step" });
    expect(decide(plan, click("keep", {}))).toEqual({ behavior: "deny", message: "The user wants to keep planning." });
    expect(decide(plan, click("keep", { feedback: "  " }))).toEqual({ behavior: "deny", message: "The user wants to keep planning." });
  });

  test("only the card's own buttons decide: everything else is no decision", () => {
    const stray = ["herdr.dismiss", "herdr.answerInTerminal", "herdr.comment", "submit", "choose", "Allow", "ALLOW", "allow ", " allow", "always", "acceptEdits", "approve", "keep", "", "allow.deny", "__proto__"];
    for (const name of stray) for (const card of [bash, plain]) expect(decide(card, click(name))).toBeNull();
    for (const name of ["herdr.dismiss", "herdr.answerInTerminal", "allow", "deny", "suggestion", "submit", "Approve", "approve ", "", "keep "]) expect(decide(plan, click(name))).toBeNull();
  });

  test("a plan card never answers to the permission buttons, and a permission card never to the plan buttons", () => {
    for (const name of ["allow", "deny", "suggestion"]) expect(decide(plan, click(name))).toBeNull();
    for (const name of ["approve", "keep"]) expect(decide(bash, click(name))).toBeNull();
  });

  test("allow comes only from Allow, the suggestion button and Approve Plan", () => {
    const names = ["allow", "deny", "suggestion", "approve", "keep", "herdr.dismiss", "herdr.answerInTerminal", "anything"];
    const allowing = (card: PermissionCard) => names.filter((name) => decide(card, click(name))?.behavior === "allow");
    expect(allowing(bash)).toEqual(["allow", "suggestion"]);
    expect(allowing(plain)).toEqual(["allow"]);
    expect(allowing(plan)).toEqual(["approve"]);
    const denying = (card: PermissionCard) => names.filter((name) => decide(card, click(name))?.behavior === "deny");
    expect(denying(bash)).toEqual(["deny"]);
    expect(denying(plan)).toEqual(["keep"]);
  });
});

describe("hookOutput", () => {
  test("follows the PermissionRequest contract", () => {
    expect(hookOutput({ behavior: "allow" })).toEqual({ hookSpecificOutput: { hookEventName: "PermissionRequest", decision: { behavior: "allow" } } });
    expect(hookOutput({ behavior: "allow", updatedPermissions: [rules] })).toEqual({ hookSpecificOutput: { hookEventName: "PermissionRequest", decision: { behavior: "allow", updatedPermissions: [rules] } } });
    expect(hookOutput({ behavior: "allow", updatedInput: { plan: "p" } })).toEqual({ hookSpecificOutput: { hookEventName: "PermissionRequest", decision: { behavior: "allow", updatedInput: { plan: "p" } } } });
    expect(hookOutput({ behavior: "deny", message: "no" })).toEqual({ hookSpecificOutput: { hookEventName: "PermissionRequest", decision: { behavior: "deny", message: "no" } } });
  });
});

describe("decisionFor", () => {
  const bash = expectValid(permissionCard("perm-1", "Bash", { command: "ls" }, [rules]));
  const plan = expectValid(planCard("plan-1", { plan: "# Plan" }));
  const S = "perm-1";

  test("an answer that is an action decides, as decide says", () => {
    expect(decisionFor(bash, { status: "answered", surfaceId: S, action: click("allow") })).toEqual({ behavior: "allow" });
    expect(decisionFor(bash, { status: "answered", surfaceId: S, action: click("deny", { reason: "no" }) })).toMatchObject({ behavior: "deny" });
    expect(decisionFor(plan, { status: "answered", surfaceId: S, action: click("approve") })).toMatchObject({ behavior: "allow" });
    expect(decisionFor(bash, { status: "answered", surfaceId: S, action: click("herdr.dismiss") })).toBeNull();
  });

  test("every other way the wait ends is no decision, a timeout (pending) first", () => {
    const ended: WaitResult[] = [
      { status: "pending", surfaceId: S, hint: "No answer yet." },
      { status: "closed", surfaceId: S },
      { status: "dismissed", surfaceId: S, reason: "dismiss" },
      { status: "dismissed", surfaceId: S, reason: "answerInTerminal" },
      { status: "disabled", surfaceId: S, hint: "Huddle is disabled." },
      { status: "detached", surfaceId: S, hint: "Detached." },
      { status: "call", surfaceId: S, functionCallId: "f1", call: { name: "allow", args: {} }, hint: "The panel requested allow." },
      { status: "functionResult", surfaceId: S, functionCallId: "f1", value: "allow" },
    ];
    for (const result of ended) for (const card of [bash, plan]) expect(decisionFor(card, result)).toBeNull();
    for (const card of [bash, plan]) expect(decisionFor(card, null)).toBeNull();
  });

  test("the answers of a short-format card never decide, whatever they say", () => {
    for (const card of [bash, plan]) {
      expect(decisionFor(card, { status: "answered", surfaceId: S, answers: { "Allow?": "allow", allow: "allow", approve: "approve" } })).toBeNull();
    }
  });
});
