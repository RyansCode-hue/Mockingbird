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

// The unattended run's controls and the recoveries, on pipelinesStub's fixtures: its first pipeline runs as ?pipeRun=
// says, and its calls answer as main's PipelineRuns and PipelineRunner do (carryOnAfter included).
describe.skipIf(!local)("a pipeline's unattended run", () => {
  it("turns on from its panel with a checked budget and every stop rule shown, then pauses, resumes and turns off", async () => {
    const o = await audit("run");
    expect(o.off).toMatchObject({ on: false, pill: null, panel: null, banner: null, buttons: ["switch", "send-ready"] });
    expect(o.setup.panel.mode).toBe("setup");
    expect(o.setupValues).toEqual({ budget: "20", startNotStarted: true });
    expect(o.setup.panel.stops).toEqual(["asks", "rounds", "fails", "budget", "sends"].map((rule) => ({ rule, on: true, off: true })));
    expect(o.badBudget).toEqual({ err: "A whole number of sends from 1 to 500", startOff: true });
    expect(o.runCalls).toEqual([["pipe-pv-orch", { budget: 12, startNotStarted: true }]]);
    expect(o.running).toMatchObject({ on: true, sends: "0 of 12 sends", buttons: ["switch", "pause", "send-ready"], pill: { text: "Running unattended", tone: "working" }, banner: null, listRun: { text: "Running", tone: "working" } });
    expect(o.running.panel.rows).toEqual(["Send budget0 of 12 sends used", "Start steps that haven't startedOn"]);
    expect(o.running.activity).toBe("You turned on Run unattended (budget 12 sends).");
    expect(o.pauseCalls).toEqual([["pipe-pv-orch"]]);
    // paused by you: quiet, as nothing waits on you that you didn't ask for
    expect(o.paused).toMatchObject({ pill: { text: "Paused", tone: "quiet" }, banner: { tone: "quiet", lead: "Paused." }, buttons: ["switch", "resume", "send-ready"], listRun: { text: "Paused", tone: "quiet" } });
    expect(o.resumeCalls).toEqual([["pipe-pv-orch"]]);
    expect(o.resumed).toMatchObject({ pill: { text: "Running unattended" }, activity: "The unattended run went on." });
    expect(o.stopCalls).toEqual([["pipe-pv-orch"]]);
    expect(o.stopped).toMatchObject({ on: false, pill: null, panel: null, listRun: null, activity: "Run unattended was turned off." });
    // amber only where you must act: the handoff waiting for your Send, never the run's own controls
    for (const s of [o.off, o.running, o.paused, o.resumed, o.stopped]) expect(s.amber).toEqual(["pvw3"]);
  });

  it("says why a stalled run stopped, by its rule, and its Retry carries the run on", async () => {
    const o = await audit("stalled", "pipeRun=stalled");
    expect(o.before.pill).toEqual({ text: "Stalled", tone: "failed" });
    expect(o.before.banner).toEqual({
      tone: "failed",
      lead: "“UAT host” exited with code 1 before it finished its step.",
      text: "“UAT host” exited with code 1 before it finished its step. The unattended run stopped (a step fails or exits): nothing else sends by itself until you retry the step, skip it, or resume the run.",
      buttons: ["Open UAT host", "Retry"],
    });
    expect(o.retryCalls).toEqual([["pipe-pv-orch", "pv-uat", "retry"]]);
    expect(o.after.said).toEqual({ text: "“UAT host” started again as a fresh conversation in its folder, told what it was told before, with its wires. Its unattended run went on.", tone: "plain" });
    expect(o.after).toMatchObject({ pill: { text: "Running unattended" }, banner: null });
  });

  it("offers each recovery on a step's ⋯ menu, and says why the run stays stopped for another step", async () => {
    const o = await audit("menu", "pipeRun=stalled");
    expect(o.items.map((i: any) => i.t)).toEqual(["Retry", "Re-run from here", "Skip and continue…", "Replace step with…", "Run again on another ticket…", "Open"]);
    const other = "Its unattended run stopped for “UAT host”, which still needs you: it goes on once that's dealt with, or once you resume it.";
    expect(o.retry.calls).toEqual([["pipe-pv-orch", "pv-cst", "retry"]]);
    expect(o.retry.shown.said).toEqual({ text: `“CST on VMs” started again as a fresh conversation in its folder, told what it was told before, with its wires. ${other}`, tone: "you" });
    expect(o.retry.menuOpen).toBe(false);
    // Skip asks what the next steps are told in its place
    expect(o.skipOffEmpty).toBe(true);
    expect(o.skip.calls).toEqual([["pipe-pv-orch", "pv-prod", "Production host is done by hand: carry on with the data move."]]);
    expect(o.skip.shown.said).toEqual({ text: `Production host counts as done, and its handoffs are readied. ${other}`, tone: "you" });
    // Replace: nothing to send until something changes; another agent is a fresh session taking its wires
    expect(o.replaceOffUnchanged).toBe(true);
    expect(o.replaceNote).toBe("A fresh Codex session in its folder, told what it was told before, takes its wires.");
    expect(o.replace.calls).toEqual([["pipe-pv-orch", "pv-writers", { agent: "codex", model: null }]]);
    expect(o.replace.shown.said.tone).toBe("you");
    expect(o.again.calls).toEqual([["pipe-pv-orch", "5170"]]);
    expect(o.again.shown.said).toEqual({ text: "Laid out “Backoffice onto VMs” again on #5170.", tone: "plain" });
    expect(o.again.shown.pill).toEqual({ text: "Stalled", tone: "failed" });
    expect(o.activity).toEqual([
      "You laid it out again on #5170.",
      `Writers stop was recovered, but the unattended run stayed stopped. ${other}`,
      "You replaced Writers stop.",
      `Production host was recovered, but the unattended run stayed stopped. ${other}`,
      "You skipped Production host: it counts as done and its handoffs are readied.",
    ]);
  });

  it("leaves a run you paused stopped after a recovery, and says so in amber", async () => {
    const o = await audit("paused", "pipeRun=paused");
    expect(o.calls).toEqual([["pipe-pv-orch", "pv-uat", "rerun"]]);
    expect(o.after.said).toEqual({ text: "“UAT host” started again as a fresh conversation in its folder, told what it was told before, with its wires. Its unattended run is paused: it goes on once you resume it.", tone: "you" });
    expect(o.after.pill).toEqual({ text: "Paused", tone: "quiet" });
    expect(o.after.activity).toBe("UAT host was recovered, but the unattended run stayed stopped. Its unattended run is paused: it goes on once you resume it.");
    expect(o.before.amber).toEqual(["pvw3"]);
    expect(o.after.amber).toEqual(["pv-notice", "pvw3"]);
  });

  it("sends all ready, exactly the messages shown, and not while one is being edited", async () => {
    const o = await audit("sendReady");
    expect(o.label).toBe("Send all ready (1)");
    expect(o.whileEditing).toEqual({ off: true, tip: "Send or undo your edited message first: Send all ready sends each message as it waits" });
    expect(o.calls).toEqual([["pipe-pv-orch", [{ wire: "pvw3", pending: "pvp3" }]]]);
    expect(o.shown.said).toEqual({ text: "Sent.", tone: "plain" });
    expect(o.after).toEqual({ button: false, amber: [] });
  });

  it("says why it can't run unattended in a team room's area, and keeps its panel open", async () => {
    const o = await audit("room", "pipeRoom");
    expect(o.calls).toEqual([["pipe-pv-orch", { budget: 20, startNotStarted: true }]]);
    expect(o.shown.said).toEqual({
      text: "Run unattended didn't turn on: This pipeline is in a team room's area, where automatic gates are off and its wires aren't shared with your teammates, so it can't run unattended.",
      tone: "failed",
    });
    expect(o.shown).toMatchObject({ on: false, pill: null, panel: { mode: "setup" } });
  });
});
