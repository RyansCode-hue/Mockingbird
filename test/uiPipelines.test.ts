import * as fs from "fs";
import * as path from "path";
import { describe, expect, it } from "vitest";
import { tempDir } from "./helpers";

// The Pipelines list, a pipeline's view, its frames on the canvas and a ticket's Stages from them, in the UI preview in
// real headless Chrome: local only (CI runners have no desktop); the script passes a mock keychain.
// ?pipelinesAudit (src/preview/pipelinesAudit.ts) works them with the page's own events and reports what it saw and
// what main was asked. The lanes fixture (?lsWires&lsPlan=lanes&lsLaid) works its pipelines out from what's drawn, as
// main does (src/preview/livePipelines.ts).
const chrome = process.env.CHROME ?? "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
const local = !process.env.CI && fs.existsSync(chrome);
const LANES = "lsWires&lsPlan=lanes&lsLaid";

async function audit(part: string, query = ""): Promise<Record<string, any>> {
  // @ts-expect-error — a plain .mjs build script, no type declarations
  const { pageResult } = await import("../scripts/ui-preview.mjs");
  const json: string | null = await pageResult({
    size: "1600x1000",
    query: `motion=off${query ? `&${query}` : ""}&pipelinesAudit=${part}`,
    outDir: path.join(tempDir("ui-pipelines"), "out"),
    read: `document.getElementById("mb-pipelines-audit")?.textContent ?? null`,
    limitMs: 90_000,
  });
  if (!json) throw new Error("the preview didn't finish its pipelines audit");
  const out = JSON.parse(json);
  expect(out.error).toBeUndefined();
  return out;
}

describe.skipIf(!local)("the Pipelines list", () => {
  it("groups pipelines under their first step's area, each ticket area with its stage and next step, which moves it", async () => {
    const o = await audit("list", "pipes=list");
    expect(o.count).toBe("4 · 1 needs you");
    expect(o.groups.map((g: any) => [g.area, g.rows.map((r: any) => r.name)])).toEqual([
      ["5101", ["Org dropdowns"]],
      ["5102", ["Pathways quick view"]],
      ["5110", []],
      ["backoffice", ["Backoffice onto VMs"]],
      ["5120", ["Shape donor export"]],
    ]);
    expect(o.groups[0]).toMatchObject({ stage: "Local testing", next: ["Create PR to dev…"] });
    // a ticket area with no pipeline still leads with its Stages
    expect(o.groups[2]).toMatchObject({ stage: "Stages", next: ["Start coding"] });
    expect(o.groups[3].rows[0]).toMatchObject({ needs: "1", sub: "#5162 · 2 of 7" });
    expect(o.broken).toBe(false);
    // a plain stage move runs from the list; Create PR… opens the Stages dialog on its form
    expect(o.nextLabel).toBe("Ready for stakeholder testing");
    expect(o.stageCalls).toEqual([["5102", "stakeholder", "Pathways quick view freezes"]]);
    expect(o.dialogAfterMove).toBe(false);
    expect(o.prDialog).toEqual({ title: "Stages — #5101 Org dropdowns remember the last org", prForm: true });
  });

  it("says why when the pipelines can't be worked out, which never reads as none", async () => {
    const broken = await audit("broken", "pipes=broken");
    expect(broken.broken).toMatch(/^Pipelines can't be shown\. The wires can't be read/);
    expect(broken.empty).toBeNull();
    const empty = await audit("empty", "pipes=empty");
    expect(empty.broken).toBeNull();
    expect(empty.empty).toMatch(/^No pipelines yet/);
    // the tickets' Stages are there either way
    expect(broken.ticketGroups).toEqual(["5101", "5102", "5110"]);
    expect(empty.ticketGroups).toEqual(["5101", "5102", "5110"]);
  });
});

describe.skipIf(!local)("a pipeline's view", () => {
  it("opens from the list, ⌘K and its frame, with its run sheet, stages per ticket lane and Activity; Esc closes it", async () => {
    const o = await audit("open", LANES);
    expect(o.fromList).toMatchObject({
      pipe: "pipe-ln-orch",
      name: "Backoffice onto VMs",
      origin: "6 tickets · 7 steps · laid out from the Orchestrator's plan in #5162",
      progress: "2 of 7 done · now: Writers stop (working 38m) · 1 handoff waits for you",
      runSlot: true,
      current: "true",
    });
    expect(o.fromList.lanes.map((l: any) => l.ticket)).toEqual(["5162", "5160", "5163", "5159", "5161", "5158"]);
    expect(o.fromList.lanes.every((l: any) => l.stage === "Coding")).toBe(true);
    expect(o.fromList.steps.map((s: any) => s.id)).toEqual(["ln-orch", "ln-pathlight", "ln-writers", "ln-cst", "ln-uat", "ln-prod", "ln-data"]);
    expect(o.fromList.steps[2].state).toBe("Working 38m");
    // the one amber row is the handoff waiting for you
    expect(o.fromList.wires.filter((w: any) => w.tone === "you")).toEqual([{ id: "lw3", tone: "you", state: "Ready to send" }]);
    expect(o.fromList.wires.find((w: any) => w.id === "lw6").state).toBe("When its PR merges · asks you");
    expect(o.fromList.activity[0]).toBe("Pathlight socket's handoff to CST on VMs is ready. It waits for you to send it.");
    expect(o.paletteRow).toBe("Pipeline · Backoffice onto VMs — its run sheet, handoffs and activity");
    expect(o.fromPalette).toBe("pipe-ln-orch");
    expect(o.fromFrame).toBe("pipe-ln-orch");
    expect(o.escClosed).toBe(true);
  });

  it("sends exactly the message shown on the selected handoff, edited", async () => {
    const o = await audit("send", LANES);
    expect(o.shown).toMatchObject({ title: "Ready to send", note: "Sending starts CST on VMs with this as its prompt." });
    expect(o.shown.body).toMatch(/^#5160 is done: Pathlight talks/);
    expect(o.sent[0]).toEqual({ wire: "lw3", pending: "pvp3", exact: true });
  });
});

describe.skipIf(!local)("frames on the canvas", () => {
  it("frame each pipeline in every area it's in, with what waits on you, and a row's double-click frames it", async () => {
    const o = await audit("frames", LANES);
    expect(o.frames).toContainEqual({ pipe: "pipe-ln-orch", area: "5162", label: "Backoffice onto VMs2 of 71 to sendOpen" });
    // a pipeline whose wires cross areas is framed in each
    const across = o.frames.filter((f: any) => f.pipe === "pipe-s5").map((f: any) => f.area);
    expect(across.sort()).toEqual(["5102", "5120"]);
    expect(o.you).toBe("1 to send");
    expect(o.insideBefore).toBe(false);
    expect(o.insideAfter).toBe(true);
    expect(o.viewOpen).toBe(false);
  });
});

describe.skipIf(!local)("Stages everywhere", () => {
  it("ends the pipeline strip with the step's ticket's stage, which opens its Stages", async () => {
    const o = await audit("strip", `${LANES}&lsFocus=ln-pathlight`);
    expect(o).toMatchObject({ chip: "Coding", headerChip: false, dialog: "Stages — #5160 Pathlight talks to the API over a socket" });
  });

  it("shows an unwired ticket workspace's stage in its focus header", async () => {
    const o = await audit("header", "lsFocus=s1");
    expect(o).toMatchObject({ headerChip: "Local testing", strip: false, dialog: "Stages — #5101 Org dropdowns remember the last org" });
  });

  it("says Stages on the header of an area whose ticket isn't tracked yet, and its stage where it is", async () => {
    const o = await audit("area");
    expect(o.a5110[0]).toEqual({ text: "Stages", tip: "Stages — track this ticket from coding to done" });
    expect(o.a5101[0]).toEqual({ text: "Local testing", tip: "Stages — where this ticket is, and its next step" });
    expect(o.dialog).toBe("Stages — #5110");
  });
});
