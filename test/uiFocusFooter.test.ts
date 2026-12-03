import * as fs from "fs";
import * as path from "path";
import { describe, expect, it } from "vitest";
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
  return JSON.stringify({
    header: document.querySelector(".ls-node.focus .ls-fhead")?.textContent ?? "",
    meta: [...meta.children].map((c) => c.textContent),
    afterFolder: cells.indexOf(meta) === cells.indexOf(folder) + 1,
    filesGap: Math.round(files.left - fn.right),
    filesWhole: files.right <= folder.getBoundingClientRect().right + 0.5 && files.right <= f.right,
  });
})()`;

async function focused(size: string): Promise<{ header: string; meta: string[]; afterFolder: boolean; filesGap: number; filesWhole: boolean }> {
  // @ts-expect-error — a plain .mjs build script, no type declarations
  const { pageResult } = await import("../scripts/ui-preview.mjs");
  const json: string | null = await pageResult({ size, query: "motion=off&lsFocus=s1", outDir: path.join(tempDir("focus-footer"), "out"), read: READ });
  if (!json) throw new Error("the preview never showed the focused workspace's footer");
  return JSON.parse(json);
}

describe.skipIf(!local)("a focused workspace's footer", () => {
  it("carries the agent, model, status and branch after the folder, none of them left in the header; Files whole and clear of the folder's name, wide or crowded", async () => {
    for (const size of ["1800x900", "1400x900"]) {
      const a = await focused(size);
      expect(a.header, size).not.toMatch(/Claude|opus|working/);
      expect(a.meta, size).toEqual(["Claude", "opus", "working", "5101-orgDropdowns"]);
      expect(a.afterFolder, size).toBe(true);
      expect(a.filesGap, size).toBeGreaterThanOrEqual(6);
      expect(a.filesWhole, size).toBe(true);
    }
  }, 180_000);
});
