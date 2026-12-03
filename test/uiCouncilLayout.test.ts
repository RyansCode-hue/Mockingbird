import * as fs from "fs";
import * as path from "path";
import { describe, expect, it } from "vitest";
import { tempDir } from "./helpers";

// Council's layout, read in the UI preview in real headless Chrome: local only (CI runners have no desktop); the
// script passes a mock keychain.
const chrome = process.env.CHROME ?? "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
const local = !process.env.CI && fs.existsSync(chrome);

const READ = `(() => {
  const foot = (s) => { const e = document.querySelector(s); return e ? Math.round(e.getBoundingClientRect().bottom) : null; };
  if (!document.querySelector(".collab-bar")) return null;
  return JSON.stringify({ list: foot(".collab-rooms"), composer: foot(".collab-bar"), inspector: foot(".collab-inspector-wrap") });
})()`;

describe.skipIf(!local)("a council's layout", () => {
  it("ends the composer level with the councils list and the inspector on either side of it", async () => {
    // @ts-expect-error — a plain .mjs build script, no type declarations
    const { pageResult } = await import("../scripts/ui-preview.mjs");
    const json: string | null = await pageResult({ size: "1400x900", query: "motion=off&tab=collaborate", outDir: path.join(tempDir("council-layout"), "out"), read: READ });
    if (!json) throw new Error("the preview never showed a council's composer");
    const feet = JSON.parse(json) as { list: number; composer: number; inspector: number };
    expect(feet.list).not.toBeNull();
    expect(feet.composer).toBe(feet.list);
    expect(feet.inspector).toBe(feet.list);
  }, 120_000);
});
