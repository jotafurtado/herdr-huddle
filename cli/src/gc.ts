// Clean up Huddle's data folder: stale terminal folders, spent function ledgers and old history.
// Every function takes the data folder and the current time, so tests control both.
// Author: Jota Furtado. MIT license.
import { lstatSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const HOUR_MS = 3_600_000;
const DAY_MS = 24 * HOUR_MS;
const IDLE_TERMINAL_MS = DAY_MS;
const ABANDONED_TERMINAL_MS = 14 * DAY_MS;
const SPENT_LEDGER_MS = DAY_MS;
const PANEL_FRESH_MS = HOUR_MS;
const HISTORY_KEEP = 500;
const HISTORY_MAX_AGE_MS = 90 * DAY_MS;
export const GC_INTERVAL_MS = HOUR_MS;

export interface GcOptions {
  /** The data/huddle folder. */
  dataDir: string;
  /** The current time in ms. */
  now: number;
  /** The folder of this terminal is never removed. */
  keepTerminal: string | null;
  /** Report what would go without removing it. */
  dryRun: boolean;
}

export interface GcRemoved { terminals: string[]; ledgers: number; history: number }

export const historyDirOf = (dataDir: string): string => join(dataDir, "history");
const gcStamp = (dataDir: string): string => join(dataDir, ".gc-at");

/** The modification time of a file or folder without following links, or null when it is not there. */
function mtimeOf(path: string): number | null {
  try { return lstatSync(path).mtimeMs; } catch { return null; }
}

function entries(dir: string): { name: string; path: string; file: boolean; folder: boolean }[] {
  try {
    return readdirSync(dir).map((name) => {
      const path = join(dir, name);
      const stat = lstatSync(path);
      return { name, path, file: stat.isFile(), folder: stat.isDirectory() };
    });
  } catch {
    return [];
  }
}

/** The newest modification time among the files under dir, links not followed, or null with no files. */
function newestFile(dir: string): number | null {
  let newest: number | null = null;
  for (const entry of entries(dir)) {
    const at = entry.folder ? newestFile(entry.path) : entry.file ? mtimeOf(entry.path) : null;
    if (at !== null && (newest === null || at > newest)) newest = at;
  }
  return newest;
}

/**
 * Whether a terminal folder holds nothing worth keeping. It goes when nothing in it changed for
 * 14 days, or when it has no question, no reply and no live panel and nothing changed for 24 hours.
 */
export function terminalIsStale(dir: string, now: number): boolean {
  // The folder's own time counts too: it moves when .lock or .panel-lock is made or removed, which
  // is how a render or wait in another process shows it is working there with every file still old.
  const newest = Math.max(newestFile(dir) ?? 0, mtimeOf(dir) ?? 0) || now;
  const age = now - newest;
  if (age > ABANDONED_TERMINAL_MS) return true;
  if (age <= IDLE_TERMINAL_MS) return false;
  if (entries(join(dir, "inbox")).some((e) => e.file && e.name.endsWith(".json"))) return false;
  if (entries(join(dir, "outbox")).length > 0) return false;
  const panel = mtimeOf(join(dir, "panel.json"));
  return panel === null || now - panel > PANEL_FRESH_MS;
}

/** The function-call ledgers of a terminal older than a day whose surface left the inbox. */
export function spentLedgers(dir: string, now: number): string[] {
  const out: string[] = [];
  for (const entry of entries(dir)) {
    const match = /^calls-(.+)-(\d+)\.json$/.exec(entry.name);
    if (!match || !entry.file) continue;
    const at = mtimeOf(entry.path);
    if (at === null || now - at <= SPENT_LEDGER_MS) continue;
    if (mtimeOf(join(dir, "inbox", match[1] + ".json")) === null) out.push(entry.path);
  }
  return out;
}

/** The history files beyond the newest 500 or older than 90 days. The name starts with the answer time in ms. */
export function expiredHistory(dir: string, now: number): string[] {
  const records = entries(dir)
    .filter((e) => e.file)
    .flatMap((e) => { const m = /^(\d+)-.+\.json$/.exec(e.name); return m ? [{ path: e.path, at: Number(m[1]) }] : []; })
    .sort((a, b) => b.at - a.at);
  return records.filter((r, i) => i >= HISTORY_KEEP || now - r.at > HISTORY_MAX_AGE_MS).map((r) => r.path);
}

/** Remove what has expired, or only list it with dryRun. Never touches the current terminal's folder or the files beside terminals/ and history/. */
export function gc(options: GcOptions): GcRemoved {
  const removed: GcRemoved = { terminals: [], ledgers: 0, history: 0 };
  const drop = (path: string) => { if (!options.dryRun) rmSync(path, { recursive: true, force: true }); };
  const terminals = join(options.dataDir, "terminals");
  for (const entry of entries(terminals)) {
    if (!entry.folder) continue;
    if (entry.name !== options.keepTerminal && terminalIsStale(entry.path, options.now)) {
      removed.terminals.push(entry.name);
      drop(entry.path);
      continue;
    }
    for (const ledger of spentLedgers(entry.path, options.now)) {
      removed.ledgers++;
      drop(ledger);
    }
  }
  for (const path of expiredHistory(historyDirOf(options.dataDir), options.now)) {
    removed.history++;
    drop(path);
  }
  removed.terminals.sort();
  return removed;
}

/** Whether an hour has passed since the last automatic run. A stamp from the future counts as due. */
export function gcDue(dataDir: string, now: number): boolean {
  try {
    const last = Number(readFileSync(gcStamp(dataDir), "utf8"));
    return !Number.isFinite(last) || last > now || now - last >= GC_INTERVAL_MS;
  } catch {
    return true;
  }
}

/**
 * Run gc at most once an hour. Never throws and does nothing but synchronous file operations,
 * so a render can call it first. Returns whether it ran.
 */
export function autoGc(dataDir: string, now: number, keepTerminal: string | null): boolean {
  try {
    if (!gcDue(dataDir, now)) return false;
    mkdirSync(dataDir, { recursive: true });
    // Stamp first, so a failure part way does not make every render try again.
    writeFileSync(gcStamp(dataDir), String(now));
    gc({ dataDir, now, keepTerminal, dryRun: false });
    return true;
  } catch {
    return false;
  }
}
