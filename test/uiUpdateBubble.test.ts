import * as fs from "fs";
import * as path from "path";
import { describe, expect, it } from "vitest";
import { tempDir } from "./helpers";
import pkg from "../package.json";

// The update bubble beside the corner capsule, read in the UI preview in real headless Chrome: local only (CI runners
// have no desktop); the script passes a mock keychain. ?update= has the preview say an update is out (main's poll)
// and how far the update panel has got with it; nothing is pulled or built.
const chrome = process.env.CHROME ?? "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
const local = !process.env.CI && fs.existsSync(chrome);
const next = pkg.version.replace(/\d+$/, (n) => String(Number(n) + 1));

/**
 * Once the bubble has shown for a second (the panel's progress can come before main's poll names the version): its
 * words, where it stands against the corner capsule and the views, then a click on it.
 */
const READ = `(() => {
  const b = document.querySelector(".upd-bubble");
  if (!b) return null;
  window.__updSeen ??= Date.now();
  if (Date.now() - window.__updSeen < 1000) return null;
  const r = b.getBoundingClientRect();
  if (!window.__updAt) {
    const c = document.querySelector(".side-chrome").getBoundingClientRect();
    const views = document.querySelector(".topbar > .tabs").getBoundingClientRect();
    const glass = getComputedStyle(b).backdropFilter;
    window.__updAt = { text: b.textContent, gap: Math.round(r.left - c.right), middle: Math.round(r.top + r.height / 2 - (c.top + c.height / 2)), h: Math.round(r.height), clearOfViews: views.left - r.right >= 10, glass: glass !== "none" && glass !== "", inStatusBar: !!document.querySelector(".statusbar .update-link") };
    b.click();
    return null;
  }
  return JSON.stringify({ ...window.__updAt, panel: !!document.querySelector(".modal.upd-dlg") });
})()`;

type Bubble = { text: string; gap: number; middle: number; h: number; clearOfViews: boolean; glass: boolean; inStatusBar: boolean; panel: boolean };

async function bubble(state: string, extra = ""): Promise<Bubble> {
  // @ts-expect-error — a plain .mjs build script, no type declarations
  const { pageResult } = await import("../scripts/ui-preview.mjs");
  const json: string | null = await pageResult({ size: "1400x900", query: `motion=off&update=${state}${extra}`, outDir: path.join(tempDir("update-bubble"), "out"), read: READ });
  if (!json) throw new Error(`the preview never showed the update bubble for ?update=${state}`);
  return JSON.parse(json);
}

describe.skipIf(!local)("the update bubble", () => {
  it("pops up 10 px right of the corner capsule, on the toolbar's line, saying how far the update is, and opens the update panel", async () => {
    const said: Record<string, string> = { available: `v${next} available`, building: `Building v${next}…`, ready: `Restart to update to v${next}`, failed: "Update failed" };
    for (const [state, text] of Object.entries(said)) {
      const b = await bubble(state);
      expect(b, state).toEqual({ text, gap: 10, middle: 0, h: 40, clearOfViews: true, glass: true, inStatusBar: false, panel: true });
    }
  }, 240_000);

  it("stands beside the corner capsule off the landscape too, and with the side bar folded", async () => {
    for (const extra of ["&tab=dashboard", "&side=closed"]) {
      const b = await bubble("available", extra);
      expect(b, extra).toMatchObject({ gap: 10, middle: 0, clearOfViews: true, panel: true });
    }
  }, 180_000);
});
