import { describe, expect, it } from "vitest";
import {
  activityLine,
  blockedOnYou,
  DOT_COLOUR,
  firstToSend,
  frameLabel,
  frameRects,
  FRAME_PAD,
  groupPipelines,
  listLine,
  progressLine,
  sheetRows,
  shownFor,
  stepState,
  TONE_COLOUR,
  wireState,
  type Tone,
  type WireRow,
} from "../src/renderer/pipelineViewModel";
import { pipelineFixtures } from "../src/preview/pipelinesStub";
import type { PipelineSummary, StepView, WireView } from "../src/shared/pipelineApi";
import type { Tile } from "../src/shared/landscapeModel";
import type { SessionInfo } from "../src/shared/types";
import type { Gate } from "../src/shared/wires";

// The Pipelines list's, the Pipeline view's and the frames' plain logic: rows in order, each state's words and colour
// (amber only for what waits on you), the list's groups, and where a frame goes.

const NOW = new Date(2026, 11, 1, 12, 0).getTime();
const [backoffice, donor] = pipelineFixtures(NOW);

const step = (over: Partial<StepView> = {}): StepView => ({
  id: "a",
  title: "Coder",
  ticket: "5101",
  agent: "claude",
  model: null,
  area: "5101",
  stage: 1,
  stageWord: "Coding",
  status: "working",
  live: "idle",
  exitCode: null,
  startedAt: NOW - 60_000 * 30,
  finishedAt: null,
  exitedAt: null,
  promptAt: NOW - 60_000 * 12,
  waitingSince: null,
  waitingReason: null,
  ...over,
});
const wire = (gate: Partial<Gate>, over: Partial<WireView> = {}): WireView => ({
  id: "w",
  from: "a",
  to: "b",
  type: "handoff",
  when: "finished",
  gate: { state: "idle", gate: "ask", ...gate },
  pending: null,
  delivery: null,
  rounds: null,
  ...over,
});
const pending = { id: "p1", body: "Do the next part.", at: NOW, flags: [] };

describe("the run sheet", () => {
  it("lists each step in stage order with the wires out of it after it, a step's context links as one row", () => {
    const rows = sheetRows(backoffice, NOW);
    expect(rows.map((r) => (r.kind === "step" ? `step ${r.id}` : `${r.glyph} ${r.to}`))).toEqual([
      "step pv-orch",
      "→ Pathlight socket",
      "→ Writers stop",
      "step pv-pathlight",
      "→ CST on VMs",
      "step pv-writers",
      "⇢ UAT host",
      "step pv-cst",
      "→ UAT host",
      "step pv-uat",
      "→ Production host",
      "step pv-prod",
      "→ Data move",
      "step pv-data",
    ]);
    const states = Object.fromEntries(rows.map((r) => [r.kind === "step" ? r.id : r.key, r.state]));
    expect(states).toMatchObject({
      "pv-orch": "Done · finished 11:40",
      pvw1: "Sent 10:42 · approved with the plan",
      pvw3: "Ready to send",
      "pv-writers": "Working 38m",
      "pv-cst": "Not started · waits for its handoff",
      pvw4: "Can read it",
      pvw5: "When it finishes · asks you",
      pvw6: "When its PR merges · asks you",
    });
    // the one handoff waiting for you is what the view selects first, and Send would send its message whole
    expect(firstToSend(rows)).toBe("pvw3");
    expect((rows.find((r) => r.kind === "wire" && r.key === "pvw3") as WireRow).send).toEqual({ wire: "pvw3", pending: "pvp3", body: backoffice.wires[2].pending!.body });
  });

  it("names a feedback wire's round, and groups several context links from one step", () => {
    const fb = sheetRows(donor, NOW).find((r) => r.kind === "wire" && r.type === "feedback") as WireRow;
    expect(fb.label).toBe("feedback · round 1 of 3");
    const v = { steps: [step({ id: "a" }), step({ id: "b", title: "UAT" }), step({ id: "c", title: "Prod" })], wires: [wire({}, { id: "c1", type: "context", to: "b" }), wire({}, { id: "c2", type: "context", to: "c" })] };
    expect(sheetRows(v, NOW).filter((r) => r.kind === "wire")).toMatchObject([{ key: "c1", wires: ["c1", "c2"], to: "UAT, Prod", state: "They can read it" }]);
  });

  it("never puts a ticket's stage, or the stage column's word, in a step's state", () => {
    for (const s of [step(), step({ status: "done", finishedAt: NOW }), step({ status: "not-started", live: "not started" }), step({ live: "working" }), step({ live: "closed" }), step({ status: "failed", exitCode: 1 })]) {
      const { state } = stepState(s, [], NOW);
      for (const word of ["Coding", "Local testing", "BA", "Stakeholder", "Stage"]) expect(state).not.toContain(word);
    }
  });
});

describe("colour", () => {
  // every state a row can be in, and whether it waits on a person
  const cases: [what: string, tone: Tone, blocked: boolean][] = [
    ["ready at an asking gate", wireState(wire({ state: "ready", pendingId: "p1" }, { pending }), NOW).tone, true],
    ["held at an automatic gate", wireState(wire({ state: "ready", gate: "automatic", pendingId: "p1" }, { pending, delivery: { id: "p1", state: "held", at: NOW, why: "It can't start by itself." } }), NOW).tone, true],
    ["failed to send", wireState(wire({ state: "ready", gate: "automatic", pendingId: "p1" }, { pending, delivery: { id: "p1", state: "failed", at: NOW, why: "Its pane closed." } }), NOW).tone, true],
    ["may have reached it", wireState(wire({ state: "ready", unconfirmed: true }, { delivery: { id: "p1", state: "unconfirmed", at: NOW } }), NOW).tone, true],
    ["left unsent in a prompt", wireState(wire({ state: "sent", placed: true }, { delivery: { id: "p1", state: "placed", at: NOW } }), NOW).tone, true],
    ["ready at an automatic gate, sending by itself", wireState(wire({ state: "ready", gate: "automatic", pendingId: "p1" }, { pending }), NOW).tone, false],
    ["sending", wireState(wire({ state: "sending" }), NOW).tone, false],
    ["sent", wireState(wire({ state: "sent" }, { delivery: { id: "p1", state: "sent", at: NOW } }), NOW).tone, false],
    ["blocked by a rule", wireState(wire({ state: "blocked", why: "needs approve" }), NOW).tone, false],
    ["idle", wireState(wire({}), NOW).tone, false],
    ["a context link", wireState(wire({}, { type: "context" }), NOW).tone, false],
    ["a step asking you", stepState(step({ live: "waiting", waitingReason: "Allow Bash?" }), [], NOW).tone, true],
    ["a step working", stepState(step({ live: "working" }), [], NOW).tone, false],
    ["a step done", stepState(step({ status: "done", finishedAt: NOW }), [], NOW).tone, false],
    ["a step failed", stepState(step({ status: "failed", exitCode: 2 }), [], NOW).tone, false],
    ["a step not started", stepState(step({ status: "not-started", live: "not started" }), [], NOW).tone, false],
    ["a step idle, unfinished", stepState(step(), [], NOW).tone, false],
  ];
  it.each(cases)("%s is amber only when it waits on you", (_what, tone, blocked) => {
    expect(tone === "you").toBe(blocked);
  });

  it("draws amber for the blocked-on-you tone and no other", () => {
    for (const [tone, colour] of Object.entries(TONE_COLOUR)) expect(colour.includes("amber")).toBe(tone === "you");
    for (const [tone, dot] of Object.entries(DOT_COLOUR)) expect(`${dot.fill} ${dot.ring}`.includes("amber")).toBe(tone === "you");
    const rows = sheetRows(backoffice, NOW);
    expect(rows.filter(blockedOnYou).map((r) => (r.kind === "wire" ? r.key : r.id))).toEqual(["pvw3"]);
  });
});

describe("the selected handoff", () => {
  it("shows what waits at a wire whole, and what Send does with it; a step's start prompt; and the last that went", () => {
    const rows = sheetRows(backoffice, NOW);
    expect(shownFor("pvw3", backoffice, rows, NOW)).toMatchObject({ title: "Ready to send", tone: "you", fromTo: "Pathlight socket → CST on VMs", body: backoffice.wires[2].pending!.body, note: "Sending starts CST on VMs with this as its prompt.", send: { wire: "pvw3", pending: "pvp3" } });
    expect(shownFor("pv-writers", backoffice, rows, NOW)).toMatchObject({ title: "Writers stop's start prompt", body: expect.stringContaining("Stop the legacy writers"), send: null });
    expect(shownFor("pvw5", backoffice, rows, NOW)).toMatchObject({ body: null, note: "Nothing has gone along it yet.", send: null });
    expect(shownFor("nothing", backoffice, rows, NOW)).toBeNull();
  });
});

describe("Activity and progress", () => {
  it("words each kind of entry as a sentence", () => {
    expect(backoffice.activity.map((a) => activityLine(a))).toEqual([
      "Pathlight socket's handoff to CST on VMs was held. It waits for you to send it.",
      "Writers stop started, with its prompt.",
      "Pathlight socket started, with its prompt.",
      "Renamed “Backoffice onto VMs” (it was “Orchestrator”).",
    ]);
    expect(activityLine({ kind: "exited", at: NOW, step: "a", title: "Coder", code: 2 })).toBe("Coder exited with code 2.");
    expect(activityLine({ kind: "startFailed", at: NOW, step: "a", title: "Coder", why: "its repo is gone" })).toBe("Coder didn't start: its repo is gone");
    expect(activityLine({ kind: "handoff", at: NOW, handoff: "p", wire: "w", from: "a", to: "b", fromTitle: "Coder", toTitle: "Tester", state: "sent", automatic: true })).toBe("Coder's handoff to Tester was sent by itself.");
    expect(activityLine({ kind: "renamed", at: NOW, name: null, was: "Mine" })).toBe("Its name went back to the one from its steps (it was “Mine”).");
  });

  it("says how far it's got, what's working and what waits for you", () => {
    expect(progressLine(backoffice.summary, NOW)).toBe("2 of 7 done · now: Writers stop (working 38m) · 1 handoff waits for you");
    expect(listLine(backoffice.summary)).toBe("#5162 · 2 of 7");
    expect(listLine(donor.summary)).toBe("#5120 · 3 of 5 · round 1 of 3");
    expect(listLine({ ...donor.summary, done: 5 })).toBe("#5120 · done · round 1 of 3");
    expect(frameLabel(backoffice.summary)).toEqual({ progress: "2 of 7", you: "1 to send" });
    expect(frameLabel({ done: 1, steps: 3, waits: 0, asks: 2 })).toEqual({ progress: "1 of 3", you: "2 asking" });
  });
});

describe("the list's groups", () => {
  const summary = (id: string, areas: string[]): PipelineSummary => ({ ...backoffice.summary, id, name: id, areas });
  it("lists a pipeline once, under its first step's area, and gives every ticket area its group", () => {
    const groups = groupPipelines(
      [summary("cross", ["5101", "5102"]), summary("p2", ["5102"]), summary("elsewhere", ["Helpdesk"])],
      [
        { key: "5101", title: "#5101 Org dropdowns", ticket: { id: "5101", title: "Org dropdowns" } },
        { key: "5102", title: "#5102 Quick view", ticket: { id: "5102", title: "Quick view" } },
        { key: "5110", title: "#5110", ticket: { id: "5110", title: "" } },
        { key: "scratch", title: "Scratch", ticket: null },
      ]
    );
    expect(groups.map((g) => [g.area.key, g.pipelines.map((p) => p.id)])).toEqual([
      ["5101", ["cross"]],
      ["5102", ["p2"]],
      ["5110", []],
      ["Helpdesk", ["elsewhere"]],
    ]);
  });
});

describe("frames", () => {
  const s = (id: string): SessionInfo => ({ id, title: id, createdAt: 1 }) as SessionInfo;
  const tile = (id: string, area: string, x: number, y: number, hidden = false): Tile => ({ key: id, area, stack: null, members: [s(id)], front: s(id), rect: { x, y, w: 100, h: 80 }, hidden });
  it("frames a pipeline in each area it's drawn in, padded around its cards, and none where its area is collapsed", () => {
    const layout = { tiles: [tile("a", "A", 0, 0), tile("b", "A", 200, 100), tile("c", "B", 1000, 0), tile("x", "A", 600, 600)], ghosts: [tile("d", "C", 0, 2000, true)] };
    expect(frameRects(layout, ["a", "b", "c", "d"])).toEqual([
      { area: "A", rect: { x: -FRAME_PAD.side, y: -FRAME_PAD.top, w: 300 + 2 * FRAME_PAD.side, h: 180 + FRAME_PAD.top + FRAME_PAD.bottom } },
      { area: "B", rect: { x: 1000 - FRAME_PAD.side, y: -FRAME_PAD.top, w: 100 + 2 * FRAME_PAD.side, h: 80 + FRAME_PAD.top + FRAME_PAD.bottom } },
    ]);
  });
});
