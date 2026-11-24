// Run the CLI as agents do, with a fake hc on PATH, to cover the terminal check and the manual.
import { afterAll, describe, expect, test } from "bun:test";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";

const home = mkdtempSync(join(tmpdir(), "huddle-cli-"));
const bin = join(home, "bin");
mkdirSync(bin, { recursive: true });
mkdirSync(join(home, "data", "huddle"), { recursive: true });
writeFileSync(join(home, "data", "huddle", "config.json"), JSON.stringify({ open: "none" }));
// hc get knows t-live and t-done. Any other terminal is not found, as in hc (exit 3).
writeFileSync(join(bin, "hc"), [
  "#!/bin/sh",
  "case \"$2\" in",
  "  t-live) echo '{\"address\":\"t-live\",\"state\":\"live\"}' ;;",
  "  t-done) echo '{\"address\":\"t-done\",\"state\":\"finished\"}' ;;",
  "  *) echo '{\"error\":{\"kind\":\"not_found\"}}' >&2; exit 3 ;;",
  "esac",
  "",
].join("\n"));
chmodSync(join(bin, "hc"), 0o755);

const main = join(import.meta.dir, "..", "src", "main.ts");
const surface = JSON.stringify({ components: [{ id: "root", component: "Text", text: "hi" }] });
const inbox = (terminal: string): string => join(home, "data", "huddle", "terminals", terminal, "inbox");

async function cli(args: string[], terminal: string | null, path: string, stdin = ""): Promise<{ code: number; out: string }> {
  const env: Record<string, string> = { HERDR_APP_HOME: home, PATH: path, HOME: home };
  if (terminal) env.HC_TERMINAL_ID = terminal;
  const proc = Bun.spawn([process.execPath, main, ...args], { env, stdin: new Blob([stdin]), stdout: "pipe", stderr: "pipe" });
  const out = await new Response(proc.stdout).text();
  return { code: await proc.exited, out };
}

afterAll(() => rmSync(home, { recursive: true, force: true }));

describe("cli", () => {
  test("show refuses a terminal hc does not know and writes nothing", async () => {
    const result = await cli(["show"], "t-gone", bin + ":/usr/bin:/bin", surface);
    expect(result.code).toBe(3);
    expect((JSON.parse(result.out) as { status: string }).status).toBe("error");
    expect(existsSync(inbox("t-gone"))).toBe(false);
  });

  test("show refuses a finished terminal", async () => {
    const result = await cli(["show"], "t-done", bin + ":/usr/bin:/bin", surface);
    expect(result.code).toBe(3);
    expect(existsSync(inbox("t-done"))).toBe(false);
  });

  test("show writes the card for a live terminal", async () => {
    const result = await cli(["show"], "t-live", bin + ":/usr/bin:/bin", surface);
    expect(result.code).toBe(0);
    expect((JSON.parse(result.out) as { status: string }).status).toBe("shown");
    expect(existsSync(inbox("t-live"))).toBe(true);
  });

  test("show goes on when hc cannot answer", async () => {
    const result = await cli(["show"], "t-nohc", "/usr/bin:/bin", surface);
    expect(result.code).toBe(0);
    expect((JSON.parse(result.out) as { status: string }).status).toBe("shown");
  });

  test("skill prints the manual without frontmatter", async () => {
    const result = await cli(["skill"], null, "/usr/bin:/bin");
    expect(result.code).toBe(0);
    expect(result.out.startsWith("# Using Huddle")).toBe(true);
    expect(result.out).toContain("herdr-huddle show");
  });
});
