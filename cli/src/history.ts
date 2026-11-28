// Read the answer history the mod writes to data/huddle/history/<answeredAtMs>-<id>.json.
// Author: Jota Furtado. MIT license.
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { isObject, type JsonObject, type JsonValue } from "./types.ts";

export interface HistoryQuery {
  /** The most records to return. */
  limit: number;
  /** Only this terminal's records, or null for every terminal. */
  terminal: string | null;
}

/** The records, newest first. A file that is not a record is skipped. */
export function readHistory(dir: string, query: HistoryQuery): JsonObject[] {
  let names: string[];
  try { names = readdirSync(dir); } catch { return []; }
  const files = names
    .flatMap((name) => { const m = /^(\d+)-.+\.json$/.exec(name); return m ? [{ name, at: Number(m[1]) }] : []; })
    .sort((a, b) => b.at - a.at || (a.name < b.name ? 1 : -1));
  const records: JsonObject[] = [];
  for (const file of files) {
    if (records.length >= query.limit) break;
    let parsed: unknown;
    try { parsed = JSON.parse(readFileSync(join(dir, file.name), "utf8")); } catch { continue; }
    if (!isObject(parsed as JsonValue)) continue;
    const record = parsed as JsonObject;
    if (typeof record.surfaceId !== "string" || typeof record.terminal !== "string") continue;
    if (query.terminal !== null && record.terminal !== query.terminal) continue;
    records.push(record);
  }
  return records;
}
