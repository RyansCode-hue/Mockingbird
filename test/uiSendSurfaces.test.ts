import * as fs from "fs";
import * as path from "path";
import { describe, expect, it } from "vitest";
import { tempDir } from "./helpers";

// ?pipeSend=ready's waiting handoff (sendAudit.ts and planAudit.ts' laidLanes, which run in the page): its wire, its
// pending and what it says
const SEND_WIRE = "lw3";
const SEND_PENDING = "pvp3";
const PATHLIGHT_DONE =
  "#5160 is done: Pathlight talks to the VM's Postgres through the host socket (compose + env updated, deploy notes in docs/vm.md). Your turn: move CST to the Pathlight VMs. Diff attached (+184 −61).";

// A waiting handoff sent from wherever you look (S5, PipeSend.dc.html): the waiting card, the wire's pill, Needs you
// grouped by pipeline and the banner over a focused terminal, in the UI preview in real headless Chrome: local only (CI
// runners have no desktop); the script passes a mock keychain. ?landscapeSendAudit (src/preview/sendAudit.ts) reads
// each place on ?pipeSend=ready's laid-out lanes, double-clicks its Send with the mouse pressed for real, and reports
// what it showed and what main was asked.
const chrome = process.env.CHROME ?? "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
const local = !process.env.CI && fs.existsSync(chrome);

async function audit(part: string, more = "", mode = "ready"): Promise<Record<string, any>> {
  // @ts-expect-error — a plain .mjs build script, no type declarations
  const { pageResult } = await import("../scripts/ui-preview.mjs");
  const json: string | null = await pageResult({
    size: "1600x1000",
    query: `motion=off&pipeSend=${mode}&landscapeSendAudit=${part}${more}`,
    outDir: path.join(tempDir(`send-${part}`), "out"),
    read: `document.getElementById("mb-send-audit")?.textContent ?? null`,
    limitMs: 90_000,
  });
  if (!json) throw new Error(`the preview didn't finish its send audit (${part})`);
  const out = JSON.parse(json);
  expect(out.error).toBeUndefined();
  return out;
}

/** The one send every place's Send makes: the message shown, under its pending, as it waits (no cost to ask: CST hasn't started). */
const ONE_SEND = [["wiresSend", SEND_WIRE, SEND_PENDING, PATHLIGHT_DONE, null]];

describe.skipIf(!local)("Send wherever you look (S5)", { timeout: 120_000 }, () => {
  it("sends from the waiting card: what waits, Preview and Send; a double click sends the message shown once, starting the step", async () => {
    const o = await audit("card");
    expect(o.card).toEqual({ text: "Handoff from Pathlight socket is ready.", buttons: ["Preview", "Send"], waiting: ["ln-cst"] });
    // a pointer's click only: no Tab stop
    expect(o.sent.shown).toEqual({ label: "Send", pending: SEND_PENDING, tab: -1 });
    expect(o.sent.sends).toEqual(ONE_SEND);
    // the Send started the step it was for: a workspace now, no longer waiting
    expect(o.after).toEqual({ waits: false, started: true });
  });

  it("sends from the wire's pill, drawn zoomed out to cards too; a double click sends the message shown once", async () => {
    const o = await audit("pill");
    expect(o.pill).toEqual({ text: "Ready · Send", onScreen: true, band: "cards" });
    expect(o.lanePills).toEqual([SEND_WIRE]);
    expect(o.sent.shown).toEqual({ label: "Ready · Send", pending: SEND_PENDING, tab: -1 });
    expect(o.sent.sends).toEqual(ONE_SEND);
    expect(o.after).toEqual({ pill: false });
  });

  it("groups Needs you by pipeline, and sends from it off the landscape, bringing neither the landscape nor its popover up", async () => {
    const o = await audit("needs");
    const lanes = o.groups.find((g: { name: string }) => g.name === "Backoffice onto VMs");
    expect(lanes).toEqual({ name: "Backoffice onto VMs", note: "#5162 · 2 of 7", items: [`wire:${SEND_WIRE}`, "s:ln-pathlight"] });
    // what's in no pipeline (a permission prompt, a join request) keeps its place under a header of its own
    expect(o.groups.at(-1)).toMatchObject({ name: "Not in a pipeline", note: null });
    expect(o.groups.at(-1).items).toContain("s:s2");
    expect(o.item).toEqual({ text: "Pathlight socket → CST on VMs: ready to send (sending starts it)", meta: "Wire ready · #5162", pipe: "pipe-ln-orch" });
    expect(o.sent.shown).toMatchObject({ label: "Send", tab: -1 });
    expect(o.sent.sends).toEqual(ONE_SEND);
    expect(o.after).toEqual({ tab: "dashboard", popover: false, item: false });
  });

  it("puts a banner over the focused step's terminal while its handoff waits, and sends from it once on a double click", async () => {
    const o = await audit("banner", "&lsFocus=ln-pathlight");
    expect(o.banner).toEqual({
      rows: [{ text: "Step finished. Its handoff to CST on VMs is ready.", dir: "out", wire: SEND_WIRE, buttons: ["Preview", "Send"] }],
      // a row's worth, as the terminal under it was told (sendBannerHeight)
      height: 48,
      aboveTerm: true,
    });
    expect(o.sent.shown).toEqual({ label: "Send", pending: SEND_PENDING, tab: -1 });
    expect(o.sent.sends).toEqual(ONE_SEND);
    expect(o.after).toEqual({ banner: false });
  });

  it("puts the same banner over the receiving step's terminal, saying where the handoff comes from, and sends from it once", async () => {
    const o = await audit("banner", "&lsFocus=ln-cst", "into");
    expect(o.banner).toEqual({ rows: [{ text: "Handoff from Pathlight socket is ready.", dir: "in", wire: SEND_WIRE, buttons: ["Preview", "Send"] }], height: 48, aboveTerm: true });
    expect(o.sent.sends).toEqual(ONE_SEND);
    expect(o.after).toEqual({ banner: false });
  });
});
