// File bridge to the mod. Write surfaces to the inbox and read replies from the outbox.
// Read and write envelopes under a per-terminal lock.
// Author: Jota Furtado. MIT license.
import { join } from "node:path";
import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, statSync, watch, writeFileSync } from "node:fs";
import { type TabVisit, ensurePanel, followShownTab, inboxDir, outboxDir, releasePanel, panelAlive, terminalDir, readConfig, usesLayout } from "./herdr.ts";
import { surfaceIdOf, validateSurface, ValidationError, SURFACE_ID } from "./validate.ts";
import { answersFrom } from "../../mods/huddle/answers.js";
import { type A2uiMessage, type ActionMessage, type AnswerAction, type Envelope, type JsonObject, type Question, type Reply, type WaitResult, type RendererFunctionResponseMessage, isObject, type JsonValue } from "./types.ts";

/** Keep some headroom below the mod's 1 MiB file limit. */
const MAX_ENVELOPE_BYTES = 900 * 1024;
const LOCK_STALE_MS = 10_000;

const inboxFile = (terminal: string, surfaceId: string) => join(inboxDir(terminal), surfaceId + ".json");

export const DISABLED_HINT = "Huddle is disabled in Herdr (huddle config.json). Ask in the terminal.";
export const isEnabled = (): boolean => readConfig().enabled;

export function newSurfaceId(): string {
  return "s" + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
}

function checkId(surfaceId: string): void {
  if (!SURFACE_ID.test(surfaceId)) throw new ValidationError(["surfaceId \"" + surfaceId + "\" is invalid. Use up to 80 letters, digits, underscores, or hyphens."]);
}

/** Use atomic mkdir for the directory lock. Remove locks older than 10 s. */
export async function withLock<T>(terminal: string, body: () => Promise<T>): Promise<T> {
  const dir = join(terminalDir(terminal), ".lock");
  mkdirSync(terminalDir(terminal), { recursive: true });
  for (let attempt = 0; ; attempt++) {
    try {
      mkdirSync(dir);
      break;
    } catch {
      try { if (Date.now() - statSync(dir).mtimeMs > LOCK_STALE_MS) rmSync(dir, { recursive: true, force: true }); } catch { /* Already released */ }
      if (attempt > 200) throw new Error("Could not acquire the lock for " + dir);
      await Bun.sleep(50);
    }
  }
  try {
    return await body();
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

function readEnvelope(terminal: string, surfaceId: string): Envelope | null {
  const file = inboxFile(terminal, surfaceId);
  if (!existsSync(file)) return null;
  try { return JSON.parse(readFileSync(file, "utf8")) as Envelope; } catch { return null; }
}

function writeEnvelope(envelope: Envelope): void {
  const text = JSON.stringify(envelope);
  if (Buffer.byteLength(text) > MAX_ENVELOPE_BYTES) {
    throw new ValidationError(["The surface exceeds 900 KB. Start over with createSurface and include only the necessary data."]);
  }
  mkdirSync(inboxDir(envelope.terminal), { recursive: true });
  const file = inboxFile(envelope.terminal, envelope.surfaceId);
  const tmp = file + ".tmp-" + process.pid;
  writeFileSync(tmp, text);
  renameSync(tmp, file);
}

export interface RenderOptions {
  terminal: string;
  title: string | null;
  source: Envelope["source"];
  agent: string | null;
  /** Omit to keep the existing surface kind or default to ask for a new surface. */
  kind?: "ask" | "info";
  /** The questions of a quick card or an AskUserQuestion surface. wait answers with answers keyed by question. */
  quick?: Question[];
  /** For messages without their own surfaceId, such as agentFunctionResponse. */
  surfaceId?: string;
}

/**
 * Write a new surface (createSurface) or append messages to an existing one.
 * Start fresh when reusing the ID of an answered surface.
 */
export async function render(messages: A2uiMessage[], options: RenderOptions): Promise<{ surfaceId: string; updated: boolean }> {
  const ids = new Set(messages.map(surfaceIdOf).filter((id): id is string => Boolean(id)));
  if (ids.size === 0 && options.surfaceId) ids.add(options.surfaceId);
  if (ids.size !== 1) throw new ValidationError([ids.size === 0 ? "No message includes a surfaceId." : "Messages refer to multiple surfaces: " + [...ids].join(", ") + ". Send one surface at a time."]);
  const surfaceId = [...ids][0] as string;
  checkId(surfaceId);
  const outcome = await withLock(options.terminal, async () => {
    pruneClosedInfo(options.terminal);
    const creates = messages.some((m) => "createSurface" in m);
    const previous = readEnvelope(options.terminal, surfaceId);
    if (!creates && !previous) throw new ValidationError(["Surface \"" + surfaceId + "\" does not exist. Start with createSurface."]);
    const restart = creates || !previous || previous.answeredAt !== undefined;
    // Accept an agentFunctionResponse only for an unanswered call already delivered by wait.
    let pendingCalls = restart ? [] : [...(previous?.pendingCalls ?? [])];
    for (const m of messages) {
      if (!("agentFunctionResponse" in m)) continue;
      const id = (m.agentFunctionResponse as { functionCallId?: unknown }).functionCallId;
      if (typeof id !== "string" || !pendingCalls.includes(id)) throw new ValidationError(["functionCallId \"" + String(id) + "\" is not pending for this surface. It was already answered, belongs to an earlier generation, or does not exist."]);
      pendingCalls = pendingCalls.filter((p) => p !== id);
    }
    const base: A2uiMessage[] = restart || !previous ? [] : previous.messages;
    const all = [...base, ...messages.filter((m) => !("deleteSurface" in m))];
    const problems = validateSurface(all, base.length);
    if (problems.length) throw new ValidationError(problems);
    if (messages.some((m) => "deleteSurface" in m)) {
      rmSync(inboxFile(options.terminal, surfaceId), { force: true });
      clearReplies(options.terminal, surfaceId);
      return { updated: false, deleted: true };
    }
    const now = Date.now();
    // An update to a quick card keeps its questions.
    const quick = options.quick ?? (restart ? undefined : previous?.quick);
    writeEnvelope({
      protocol: "herdr-huddle/1",
      surfaceId,
      terminal: options.terminal,
      title: options.title ?? previous?.title ?? null,
      agent: options.agent,
      source: options.source,
      kind: options.kind ?? (restart ? "ask" : (previous?.kind ?? "ask")),
      ...(quick ? { quick } : {}),
      ...(pendingCalls.length ? { pendingCalls } : {}),
      createdAt: restart ? now : (previous?.createdAt ?? now),
      updatedAt: now,
      messages: all,
    });
    if (restart) clearReplies(options.terminal, surfaceId);
    return { updated: !restart, deleted: false };
  });
  if (outcome.deleted) await releasePanel(options.terminal, openCount(options.terminal));
  else await ensurePanel(options.terminal);
  return { surfaceId, updated: outcome.updated };
}

/**
 * Remove dismissed info surfaces from the inbox after herdr.dismiss appears in the outbox.
 * Run on every render under the terminal lock.
 */
function pruneClosedInfo(terminal: string): void {
  const dir = inboxDir(terminal);
  if (!existsSync(dir)) return;
  for (const f of readdirSync(dir)) {
    if (!f.endsWith(".json")) continue;
    let envelope: Envelope | null = null;
    try { envelope = JSON.parse(readFileSync(join(dir, f), "utf8")) as Envelope; } catch { continue; }
    if (envelope?.kind !== "info") continue;
    for (const r of repliesFor(terminal, envelope.surfaceId)) {
      // Give an active wait 30 s to receive the dismissal before cleanup.
      const at = Number(r.slice(envelope.surfaceId.length + 1).split(/[.-]/)[0]);
      if (!Number.isFinite(at) || Date.now() - at < 30_000) continue;
      let reply: Reply | null = null;
      try { reply = JSON.parse(readFileSync(join(outboxDir(terminal), r), "utf8")) as Reply; } catch { reply = null; }
      const message = reply?.message;
      if (reply?.createdAt === envelope.createdAt && message && "action" in message && message.action.name === "herdr.dismiss") {
        rmSync(join(dir, f), { force: true });
        clearReplies(terminal, envelope.surfaceId);
        break;
      }
    }
  }
}

function repliesFor(terminal: string, surfaceId: string): string[] {
  const dir = outboxDir(terminal);
  if (!existsSync(dir)) return [];
  const pattern = new RegExp("^" + surfaceId + "\\.\\d+(-[a-z0-9]+)?\\.json$");
  return readdirSync(dir).filter((f) => pattern.test(f)).sort();
}

function clearReplies(terminal: string, surfaceId: string): void {
  for (const f of repliesFor(terminal, surfaceId)) rmSync(join(outboxDir(terminal), f), { force: true });
}

/** The first reply for this surface generation. Discard replies from earlier generations. */
function takeReply(terminal: string, surfaceId: string, createdAt: number): Reply | null {
  for (const f of repliesFor(terminal, surfaceId)) {
    const file = join(outboxDir(terminal), f);
    let reply: Reply | null = null;
    try { reply = JSON.parse(readFileSync(file, "utf8")) as Reply; } catch { reply = null; }
    rmSync(file, { force: true });
    const m = reply?.message;
    const known = Boolean(m && ("action" in m || "callAgentFunction" in m || "rendererFunctionResponse" in m));
    if (reply && isObject(reply as unknown as JsonValue) && known && reply.createdAt === createdAt) return reply;
  }
  return null;
}

/** List this terminal's open questions, info cards and comments to decide whether to close its panel. */
export function openCount(terminal: string): number {
  const dir = inboxDir(terminal);
  if (!existsSync(dir)) return 0;
  let n = 0;
  for (const f of readdirSync(dir)) {
    if (!f.endsWith(".json")) continue;
    try { if ((JSON.parse(readFileSync(join(dir, f), "utf8")) as Envelope).answeredAt === undefined) n++; } catch { /* File still being written */ }
  }
  return n;
}

export function pendingCount(terminal: string): number {
  const dir = inboxDir(terminal);
  if (!existsSync(dir)) return 0;
  let n = 0;
  for (const f of readdirSync(dir)) {
    if (!f.endsWith(".json")) continue;
    try {
      const envelope = JSON.parse(readFileSync(join(dir, f), "utf8")) as Envelope;
      if (envelope.answeredAt === undefined && (envelope.kind ?? "ask") === "ask") n++;
    } catch { /* File still being written */ }
  }
  return n;
}

/**
 * Wait up to timeoutMs for a response. Use keep to leave the surface open after the answer.
 * An aborted signal stops the wait without consuming a reply, as in an MCP cancellation.
 */
export async function wait(terminal: string, surfaceId: string, timeoutMs: number, keep: boolean, signal?: AbortSignal): Promise<WaitResult> {
  checkId(surfaceId);
  const deadline = Date.now() + timeoutMs;
  mkdirSync(outboxDir(terminal), { recursive: true });
  let lastPanelCheck = Date.now();
  let lastTabCheck = 0;
  const visit: TabVisit = { tab: undefined, handled: false };
  const pending = (): WaitResult => ({ status: "pending", surfaceId, hint: "No answer yet. To keep waiting, run herdr-huddle wait " + surfaceId });
  for (;;) {
    if (signal?.aborted) return pending();
    if (!isEnabled()) {
      await close(terminal, surfaceId);
      return { status: "disabled", surfaceId, hint: DISABLED_HINT };
    }
    const taken = await withLock(terminal, async () => {
      const envelope = readEnvelope(terminal, surfaceId);
      if (!envelope) return { closed: true as const };
      const reply = takeReply(terminal, surfaceId, envelope.createdAt);
      if (!reply) return null;
      // A function call leaves the surface open.
      if (!("action" in reply.message)) {
        if ("callAgentFunction" in reply.message) writeEnvelope({ ...envelope, pendingCalls: [...(envelope.pendingCalls ?? []), reply.message.callAgentFunction.functionCallId] });
        return { reply, open: true as const };
      }
      // An info card stays open until the user dismisses it.
      if (envelope.kind === "info" && reply.message.action.name !== "herdr.dismiss") return { reply, quick: undefined };
      if (keep) writeEnvelope({ ...envelope, answeredAt: Date.now() });
      else rmSync(inboxFile(terminal, surfaceId), { force: true });
      return { reply, quick: envelope.quick };
    });
    if (taken && "closed" in taken) return { status: "closed", surfaceId };
    if (taken && "open" in taken) return functionResult(surfaceId, taken.reply);
    if (taken) return finish(terminal, surfaceId, taken.reply, taken.quick);
    const left = deadline - Date.now();
    if (left <= 0) return pending();
    // Periodically check whether the user closed the standalone panel.
    // The mod handles the sidebar as the active tab changes.
    if (Date.now() - lastPanelCheck > 15_000) {
      lastPanelCheck = Date.now();
      if (!panelAlive(terminal) && !(await usesLayout())) await ensurePanel(terminal);
    }
    if (Date.now() - lastTabCheck > 1500) { lastTabCheck = Date.now(); await followShownTab(terminal, visit); }
    await waitForChange(outboxDir(terminal), Math.min(left, 1500), signal);
  }
}

function functionResult(surfaceId: string, reply: Reply): WaitResult {
  const m = reply.message;
  if ("callAgentFunction" in m) {
    const call = m.callAgentFunction;
    return {
      status: "call", surfaceId, functionCallId: call.functionCallId,
      call: { name: call.callFunction["@call"], args: call.callFunction.args ?? {} }, ...(reply.dataModel !== undefined ? { dataModel: reply.dataModel } : {}),
      hint: "The panel requested " + call.callFunction["@call"] + ". Reply with herdr-huddle respond " + surfaceId + " " + call.functionCallId + " '<JSON value>'. Send updateDataModel first if needed, then run wait again.",
    };
  }
  const r = (m as RendererFunctionResponseMessage).rendererFunctionResponse;
  return { status: "functionResult", surfaceId, functionCallId: r.functionCallId, ...(r.error ? { error: r.error } : { value: r.value ?? null }) };
}

async function finish(terminal: string, surfaceId: string, reply: Reply, quick: Question[] | undefined): Promise<WaitResult> {
  if (!("action" in reply.message)) return functionResult(surfaceId, reply);
  const action = reply.message.action;
  await releasePanel(terminal, openCount(terminal));
  if (action.name === "herdr.dismiss") return { status: "dismissed", surfaceId, reason: "dismiss" };
  if (action.name === "herdr.answerInTerminal") return { status: "dismissed", surfaceId, reason: "answerInTerminal" };
  const comments = commentsFrom(action);
  // A quick card answers with the answers keyed by question. Anything else gets the action itself.
  if (quick) return { status: "answered", surfaceId, answers: answersFrom(quick, action.name, action.context, reply.dataModel, comments) };
  return { status: "answered", surfaceId, action: leanAction(action), ...(reply.dataModel !== undefined ? { dataModel: reply.dataModel } : {}), ...(Object.keys(comments).length ? { comments } : {}) };
}

/** The action without the ids, the timestamp and the metadata, which the agent has no use for. */
export function leanAction(action: ActionMessage["action"]): AnswerAction {
  return { name: action.name, context: action.context, ...(typeof action.userMessage === "string" && action.userMessage ? { userMessage: action.userMessage } : {}) };
}

/** The comments typed under the pickers, keyed by picker id, from the action's metadata. */
export function commentsFrom(action: ActionMessage["action"]): Record<string, string> {
  const raw = action.metadata?.extensions?.herdr_comments;
  const out: Record<string, string> = {};
  if (isObject(raw ?? null)) for (const [id, text] of Object.entries(raw as JsonObject)) if (typeof text === "string" && text.trim()) out[id] = text.trim();
  return out;
}

function waitForChange(dir: string, ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    let done = false;
    const end = () => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      signal?.removeEventListener("abort", end);
      try { watcher.close(); } catch { /* Already closed */ }
      resolve();
    };
    const timer = setTimeout(end, ms);
    const watcher = watch(dir, end);
    signal?.addEventListener("abort", end);
  });
}

/** Remove the surface from the panel. */
export async function close(terminal: string, surfaceId: string): Promise<void> {
  checkId(surfaceId);
  await withLock(terminal, async () => {
    rmSync(inboxFile(terminal, surfaceId), { force: true });
    clearReplies(terminal, surfaceId);
  });
  await releasePanel(terminal, openCount(terminal));
}

export interface SurfaceSummary { surfaceId: string; title: string | null; kind: "ask" | "info" | "comment"; answered: boolean; createdAt: number }

export function listSurfaces(terminal: string): SurfaceSummary[] {
  const dir = inboxDir(terminal);
  if (!existsSync(dir)) return [];
  const out: SurfaceSummary[] = [];
  for (const f of readdirSync(dir)) {
    if (!f.endsWith(".json")) continue;
    try {
      const e = JSON.parse(readFileSync(join(dir, f), "utf8")) as Envelope;
      out.push({ surfaceId: e.surfaceId, title: e.title, kind: e.kind ?? "ask", answered: e.answeredAt !== undefined, createdAt: e.createdAt });
    } catch { /* Skip files still being written */ }
  }
  return out;
}
