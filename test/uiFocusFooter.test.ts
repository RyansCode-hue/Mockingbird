import * as fs from "fs";
import * as path from "path";
import { describe, expect, it } from "vitest";
import { FOCUS_HEAD } from "../src/shared/landscape";
import { tempDir } from "./helpers";

// A focused workspace's header and footer, read in the UI preview in real headless Chrome: local only (CI runners
// have no desktop); the script passes a mock keychain.
const chrome = process.env.CHROME ?? "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
const local = !process.env.CI && fs.existsSync(chrome);

const READ = `(() => {
  const foot = document.querySelector(".ls-node.focus .ls-foot");
  const folder = foot?.querySelector(".cell.folder");
  const meta = foot?.querySelector(".cell.ls-fmeta");
  if (!foot || !folder || !meta) return null;
  const fn = folder.querySelector(".fn").getBoundingClientRect();
  const files = folder.querySelector(".mini").getBoundingClientRect();
  const f = foot.getBoundingClientRect();
  const cells = [...foot.children];
  const head = document.querySelector(".ls-node.focus .ls-fhead");
  const hr = head.getBoundingClientRect();
  const inHead = [...head.querySelectorAll(".ls-back, .ls-tab, .ls-tab-new, .chip")].filter((e) => e.getBoundingClientRect().height > 0);
  return JSON.stringify({
    headH: Math.round(hr.height),
    headClear: Math.min(...inHead.map((e) => { const r = e.getBoundingClientRect(); return Math.min(r.top - hr.top, hr.bottom - r.bottom); })),
    headCount: inHead.length,
    header: document.querySelector(".ls-node.focus .ls-fhead")?.textContent ?? "",
    meta: [...meta.children].map((c) => c.textContent),
    afterFolder: cells.indexOf(meta) === cells.indexOf(folder) + 1,
    filesGap: Math.round(files.left - fn.right),
    filesWhole: files.right <= folder.getBoundingClientRect().right + 0.5 && files.right <= f.right,
  });
})()`;

async function focused(size: string): Promise<{ headH: number; headClear: number; headCount: number; header: string; meta: string[]; afterFolder: boolean; filesGap: number; filesWhole: boolean }> {
  // @ts-expect-error — a plain .mjs build script, no type declarations
  const { pageResult } = await import("../scripts/ui-preview.mjs");
  const json: string | null = await pageResult({ size, query: "motion=off&lsFocus=s1", outDir: path.join(tempDir("focus-footer"), "out"), read: READ });
  if (!json) throw new Error("the preview never showed the focused workspace's footer");
  return JSON.parse(json);
}

describe.skipIf(!local)("a focused workspace's header and footer", () => {
  it("carries the agent, model, status and branch after the folder, none of them left in the header; Files whole and clear of the folder's name, wide or crowded", async () => {
    for (const size of ["1800x900", "1400x900"]) {
      const a = await focused(size);
      expect(a.header, size).not.toMatch(/Claude|opus|working/);
      expect(a.meta, size).toEqual(["Claude", "opus", "working", "5101-orgDropdowns"]);
      expect(a.afterFolder, size).toBe(true);
      expect(a.filesGap, size).toBeGreaterThanOrEqual(6);
      expect(a.filesWhole, size).toBe(true);
      // the header is one line of tabs and chips, FOCUS_HEAD tall and no taller than they need: its tallest control
      // sits whole, 5–8 px from either edge
      expect(a.headH, size).toBe(FOCUS_HEAD);
      expect(a.headCount, size).toBeGreaterThan(3);
      expect(a.headClear, size).toBeGreaterThanOrEqual(5);
      expect(a.headClear, size).toBeLessThanOrEqual(8);
    }
  }, 180_000);
});
