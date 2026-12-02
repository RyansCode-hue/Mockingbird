import * as fs from "fs";
import * as path from "path";
import { describe, expect, it } from "vitest";
import { tempDir } from "./helpers";

// The window's saved tab, read in the UI preview in real headless Chrome: local only (CI runners have no
// desktop); the script passes a mock keychain. ?tab= saves mb.tab before the app mounts.
const chrome = process.env.CHROME ?? "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
const local = !process.env.CI && fs.existsSync(chrome);

/** Once the top bar is up: the lit tab, whether the landscape is shown, and what mb.tab holds after the mount. */
const READ = `(() => {
  if (!document.querySelector(".tab[data-tab]")) return null;
  window.__tabSeen ??= Date.now();
  const on = document.querySelector(".tab.on")?.getAttribute("data-tab") ?? null;
  const landscape = !!document.querySelector(".ls-viewport");
  if (!(on && landscape) && Date.now() - window.__tabSeen < 3000) return null;
  return JSON.stringify({ on, landscape, saved: localStorage.getItem("mb.tab") });
})()`;

async function opened(tab: string): Promise<{ on: string | null; landscape: boolean; saved: string | null }> {
  // @ts-expect-error — a plain .mjs build script, no type declarations
  const { pageResult } = await import("../scripts/ui-preview.mjs");
  const json: string | null = await pageResult({ query: `motion=off&tab=${tab}`, outDir: path.join(tempDir("savedtab"), "out"), read: READ });
  if (!json) throw new Error("the preview never showed its top bar");
  return JSON.parse(json);
}

describe.skipIf(!local)("the saved tab", () => {
  it("opens on the landscape when the saved tab is one this version doesn't have, and saves the landscape over it", async () => {
    expect(await opened("landscape")).toEqual({ on: "sessions", landscape: true, saved: JSON.stringify("sessions") });
  }, 120_000);
});
