import { describe, expect, it } from "vitest";
import {
  LANE_CAPTION_W,
  STAGE_CAPTION_H,
  WIRED_COLUMN_GAP,
  pipelineStageTiles,
  planLaneBlock,
  planRelayoutPipeline,
  planTidy,
  resolveLayout,
  stageCaptions,
  ticketLanes,
  type AreaPlan,
  type TidyWire,
} from "../src/renderer/landscapeModel";
import { AREA_HEADER, AREA_PAD, GAP, applyPatch, emptyLandscape, overlaps, presetSize, snapUp, type Area, type Landscape } from "../src/shared/landscape";
import type { SessionInfo } from "../src/shared/types";

// A chain whose agents work on several tickets, laid out a ticket to a row: Tidy, Re-lay out pipeline, and a plan laid
// out into an area that holds more.

const session = (id: string, over: Partial<SessionInfo> = {}): SessionInfo => ({
  id,
  title: id,
  repoPath: "/r",
  cwd: "/r",
  branch: null,
  ticketId: null,
  ticketTitle: null,
  taskGroup: "5162",
  status: "idle",
  createdAt: 0,
  kind: "work",
  extraDirs: [],
  waitingReason: null,
  waitingSince: null,
  agent: "claude",
  ...over,
});
const area = (x: number, y: number, w: number, h: number): Area => ({ x, y, w, h, repos: [] });
const M = presetSize("agent", "M");
const T = (k: string) => (k === "5162" ? "#5162 Move to VMs" : k);
const wire = (from: string, to: string, type: TidyWire["type"] = "handoff"): TidyWire => ({ from, to, type });
const ready = (p: AreaPlan) => {
  if ("refused" in p) throw new Error(`refused: ${p.refused}`);
  return p;
};
const rectIn = (r: ReturnType<typeof resolveLayout>, key: string) => [...r.tiles, ...r.ghosts].find((t) => t.key === key || t.front.id === key)!.rect;
const at = (r: ReturnType<typeof resolveLayout>, key: string) => {
  const { x, y } = rectIn(r, key);
  return { x, y };
};
const noOverlaps = (r: ReturnType<typeof resolveLayout>) => {
  const rects = [...r.tiles, ...r.ghosts].map((t) => t.rect);
  for (const a of rects) for (const b of rects) if (a !== b) expect(overlaps(a, b)).toBe(false);
};

/** The six-ticket plan: the main chain stairs down a ticket a step, Production host back on the Orchestrator's ticket; Writers stop beside it, a context link to three. */
const STEPS: [id: string, title: string, ticket: string][] = [
  ["pathlight", "Pathlight socket", "5160"],
  ["writers", "Writers stop", "5163"],
  ["cst", "CST on VMs", "5159"],
  ["uat", "UAT host", "5161"],
  ["prod", "Production host", "5162"],
  ["data", "Data move", "5158"],
];
const SIX_WIRES = [
  wire("orch", "pathlight"),
  wire("orch", "writers"),
  wire("pathlight", "cst"),
  wire("cst", "uat"),
  wire("uat", "prod"),
  wire("prod", "data"),
  wire("writers", "uat", "context"),
  wire("writers", "prod", "context"),
  wire("writers", "data", "context"),
];

/** Area 5162: its Orchestrator, and the six-ticket plan's steps not started, scattered down its left. */
function sixTickets(more: (l: Landscape) => SessionInfo[] = () => []) {
  const l = emptyLandscape();
  l.areas["5162"] = area(0, 0, 2 * AREA_PAD + 2 * M.w + GAP, AREA_HEADER + 4 * (M.h + GAP) + AREA_PAD);
  l.workspaces.orch = { x: AREA_PAD, y: AREA_HEADER, ...M };
  STEPS.forEach(([id], i) => (l.workspaces[id] = { x: AREA_PAD + ((i + 1) % 2) * (M.w + GAP), y: AREA_HEADER + Math.floor((i + 1) / 2) * (M.h + GAP), ...M }));
  const running = [session("orch", { title: "Orchestrator", role: "orchestrator", ticketId: "5162", ticketTitle: "Move to VMs", tickets: ["5162", "5160", "5159", "5161", "5158", "5163"], createdAt: 1 }), ...more(l)];
  const closed = STEPS.map(([id, title, ticketId], i) => session(id, { title, ticketId, createdAt: 2 + i, planned: { worktree: true } }));
  return { l, running, closed, layout: resolveLayout(l, running, undefined, [], null, closed) };
}

describe("ticket lanes", () => {
  it("are a ticket each in the order their first members come, a later member on an earlier ticket in its lane, those on none first", () => {
    const t = (id: string, ticket: string | null, agent = true) => ({ id, ticket, agent });
    const of = (xs: ReturnType<typeof t>[]) => {
      const got = ticketLanes(xs, (x) => x.ticket, (x) => x.agent);
      return got && { tickets: got.tickets, lanes: xs.map((x) => got.laneOf.get(x)) };
    };
    expect(of([t("o", "5162"), t("p", "5160"), t("w", "5163"), t("prod", "5162")])).toEqual({ tickets: ["5162", "5160", "5163"], lanes: [0, 1, 2, 0] });
    expect(of([t("o", "5162"), t("x", null), t("p", "5160")])).toEqual({ tickets: [null, "5162", "5160"], lanes: [1, 0, 2] });
    // one ticket, or a second one only a terminal's: laid out as one chain
    expect(of([t("o", "5162"), t("c", "5162"), t("x", null)])).toBeNull();
    expect(of([t("o", "5162"), t("dev", "5160", false)])).toBeNull();
  });
});

describe("a chain on several tickets, tidied", () => {
  // the lanes' room for their captions at the left, then the columns; under the columns' caption room, a lane a ticket
  const col = (n: number) => AREA_PAD + LANE_CAPTION_W + n * (M.w + WIRED_COLUMN_GAP);
  const lane = (n: number) => AREA_HEADER + STAGE_CAPTION_H + n * (M.h + GAP);

  it("goes a ticket to a row, each step in its column by its handoffs, so the plan reads as a staircase", () => {
    const { l, running, closed, layout } = sixTickets();
    const p = ready(planTidy(l, layout, "5162", T, SIX_WIRES));
    const r = resolveLayout(applyPatch(l, p.patch!), running, undefined, [], null, closed);
    expect(at(r, "orch")).toEqual({ x: col(0), y: lane(0) });
    // Production host, on the Orchestrator's ticket, in its lane
    expect(at(r, "prod")).toEqual({ x: col(4), y: lane(0) });
    expect(at(r, "pathlight")).toEqual({ x: col(1), y: lane(1) });
    // Writers stop comes in the second column, before CST on VMs in the third: its lane is next
    expect(at(r, "writers")).toEqual({ x: col(1), y: lane(2) });
    expect(at(r, "cst")).toEqual({ x: col(2), y: lane(3) });
    expect(at(r, "uat")).toEqual({ x: col(3), y: lane(4) });
    expect(at(r, "data")).toEqual({ x: col(5), y: lane(5) });
    noOverlaps(r);
    expect(r.areas[0].rect).toMatchObject({ w: col(5) + M.w + AREA_PAD, h: lane(5) + M.h + AREA_PAD });
    // its stages for the Pipeline window are its columns, a column's steps by their lanes
    expect(pipelineStageTiles(r, "orch", SIX_WIRES)?.stages.map((s) => s.map((t) => t.front.id))).toEqual([["orch"], ["pathlight", "writers"], ["cst"], ["uat"], ["prod"], ["data"]]);
  });

  it("captions each lane with its ticket in the room left of it, never on a card, and none once it's out of line", () => {
    const { l, running, closed, layout } = sixTickets();
    const tidied = applyPatch(l, ready(planTidy(l, layout, "5162", T, SIX_WIRES)).patch!);
    const r = resolveLayout(tidied, running, undefined, [], null, closed);
    const caps = stageCaptions(r, SIX_WIRES);
    const lanes = caps.filter((c) => c.lane);
    expect(lanes.map((c) => c.text)).toEqual(["#5162", "#5160", "#5163", "#5159", "#5161", "#5158"]);
    expect(lanes.map((c) => [c.x, c.y, c.lane!.h])).toEqual([0, 1, 2, 3, 4, 5].map((n) => [AREA_PAD, lane(n), M.h]));
    for (const c of lanes) {
      expect(c.w).toBe(LANE_CAPTION_W - GAP);
      for (const t of [...r.tiles, ...r.ghosts]) expect(overlaps({ x: c.x, y: c.y, w: c.w, h: c.lane!.h }, t.rect)).toBe(false);
    }
    // the second column's two share no first word, so no column caption
    expect(caps.filter((c) => !c.lane)).toEqual([]);
    // Writers stop dragged out of its column: its lanes say nothing
    tidied.workspaces.writers = { ...tidied.workspaces.writers!, x: tidied.workspaces.writers!.x + 40 };
    expect(stageCaptions(resolveLayout(tidied, running, undefined, [], null, closed), SIX_WIRES)).toEqual([]);
  });

  it("is the same laid out again by Re-lay out pipeline, from anywhere in it", () => {
    const { l, running, closed, layout } = sixTickets();
    const tidied = applyPatch(l, ready(planTidy(l, layout, "5162", T, SIX_WIRES)).patch!);
    const again = ready(planRelayoutPipeline(tidied, resolveLayout(tidied, running, undefined, [], null, closed), "ghost:data", T, SIX_WIRES));
    expect(again.patch).toBeNull();
  });

  it("re-lays a scattered pipeline out in lanes, its captions' room left of where its first stage was", () => {
    const { l, running, closed } = sixTickets();
    l.areas["5162"].w = 4000;
    l.workspaces.orch = { x: 600, y: AREA_HEADER + 200, ...M };
    const layout = resolveLayout(l, running, undefined, [], null, closed);
    const r = resolveLayout(applyPatch(l, ready(planRelayoutPipeline(l, layout, "orch", T, SIX_WIRES)).patch!), running, undefined, [], null, closed);
    // the leftmost tile was at the area's padding, so the lanes' room starts there
    expect(at(r, "orch")).toEqual({ x: col(0), y: lane(0) });
    expect(at(r, "data")).toEqual({ x: col(5), y: lane(5) });
    noOverlaps(r);
  });

  it("puts a per-ticket Coder and Verifier on each of two tickets in a lane each, the stage captions over the top lane", () => {
    const l = emptyLandscape();
    l.areas["5115"] = area(0, 0, 3000, 3000);
    const ids = ["orch", "c1", "c2", "v1", "v2"];
    ids.forEach((id, i) => (l.workspaces[id] = { x: AREA_PAD, y: AREA_HEADER + i * (M.h + GAP), ...M }));
    const of: Record<string, [string, string]> = { orch: ["Orchestrator", "5115"], c1: ["Coder 5115 – CRM keys", "5115"], c2: ["Coder 5110 – CSV export", "5110"], v1: ["Verifier 5115", "5115"], v2: ["Verifier 5110", "5110"] };
    const sessions = ids.map((id, i) => session(id, { taskGroup: "5115", title: of[id][0], ticketId: of[id][1], createdAt: i + 1 }));
    const wires = [wire("orch", "c1"), wire("orch", "c2"), wire("c1", "v1"), wire("c2", "v2"), wire("v1", "c1", "feedback"), wire("v2", "c2", "feedback")];
    const r = resolveLayout(applyPatch(l, ready(planTidy(l, resolveLayout(l, sessions), "5115", T, wires)).patch!), sessions);
    expect([at(r, "orch"), at(r, "c1"), at(r, "v1")]).toEqual([0, 1, 2].map((n) => ({ x: col(n), y: lane(0) })));
    expect([at(r, "c2"), at(r, "v2")]).toEqual([1, 2].map((n) => ({ x: col(n), y: lane(1) })));
    const caps = stageCaptions(r, wires);
    expect(caps.map((c) => [c.text, c.x, c.y])).toEqual([
      ["Coder", col(1), lane(0) - STAGE_CAPTION_H],
      ["Verifier", col(2), lane(0) - STAGE_CAPTION_H],
      ["#5115", AREA_PAD, lane(0)],
      ["#5110", AREA_PAD, lane(1)],
    ]);
  });

  it("lays out a chain on one ticket exactly as one on none, and two one-ticket chains one under the other", () => {
    const l = emptyLandscape();
    l.areas.Plain = area(0, 0, 3000, 3000);
    const ids = ["o", "c", "v", "c2", "v2"];
    ids.forEach((id, i) => (l.workspaces[id] = { x: AREA_PAD, y: AREA_HEADER + i * (M.h + GAP), ...M }));
    const plain = ids.map((id, i) => session(id, { createdAt: i + 1, taskGroup: "Plain" }));
    const wires = [wire("o", "c"), wire("c", "v"), wire("v", "c", "feedback"), wire("c2", "v2")];
    const unticketed = planTidy(l, resolveLayout(l, plain), "Plain", T, wires);
    const one = ids.map((id, i) => session(id, { createdAt: i + 1, taskGroup: "Plain", ticketId: "5162" }));
    expect(planTidy(l, resolveLayout(l, one), "Plain", T, wires)).toEqual(unticketed);
    // the second chain on another ticket: two chains, each on one, so still no lanes
    const two = one.map((s) => (s.id.endsWith("2") ? { ...s, ticketId: "5160" } : s));
    expect(planTidy(l, resolveLayout(l, two), "Plain", T, wires)).toEqual(unticketed);
    const r = resolveLayout(applyPatch(l, ready(unticketed).patch!), plain);
    expect(at(r, "o")).toEqual({ x: AREA_PAD, y: AREA_HEADER });
    expect(stageCaptions(r, wires).filter((c) => c.lane)).toEqual([]);
  });
});

describe("a plan on several tickets laid out into an area that holds more", () => {
  /** Area 5162 with a workspace of its own beside the Orchestrator, and a closed one under them. */
  const crowded = () =>
    sixTickets((l) => {
      l.workspaces.mine = { x: AREA_PAD + 3 * (M.w + GAP), y: AREA_HEADER, ...M };
      l.areas["5162"].w = 2 * AREA_PAD + 4 * M.w + 3 * GAP;
      return [session("mine", { title: "Spike", createdAt: 0 })];
    });
  const ids = new Set(STEPS.map(([id]) => id));

  it("puts its steps in lanes under everything already there, which stays where it is, and grows the area", () => {
    const { l, running, closed, layout } = crowded();
    // Tidy would move the area's own workspace
    expect("refused" in planTidy(l, layout, "5162", T, SIX_WIRES, { only: new Set([...ids, "orch"]) })).toBe(true);
    const p = ready(planLaneBlock(l, layout, "5162", ids, T, SIX_WIRES));
    expect(p.note).toBe("They went under what #5162 Move to VMs held, in 6 lanes, a ticket to a row, and nothing already in it moved.");
    const r = resolveLayout(applyPatch(l, p.patch!), running, undefined, [], null, closed);
    expect(rectIn(r, "orch")).toEqual(rectIn(layout, "orch"));
    expect(rectIn(r, "mine")).toEqual(rectIn(layout, "mine"));
    // under the Orchestrator and Spike, the Orchestrator's column left out: its steps' columns from the lanes' room
    const top = snapUp(AREA_HEADER + M.h + GAP) + STAGE_CAPTION_H;
    const col = (n: number) => AREA_PAD + LANE_CAPTION_W + n * (M.w + WIRED_COLUMN_GAP);
    const lane = (n: number) => top + n * (M.h + GAP);
    expect(at(r, "prod")).toEqual({ x: col(3), y: lane(0) });
    expect(at(r, "pathlight")).toEqual({ x: col(0), y: lane(1) });
    expect(at(r, "writers")).toEqual({ x: col(0), y: lane(2) });
    expect(at(r, "cst")).toEqual({ x: col(1), y: lane(3) });
    expect(at(r, "uat")).toEqual({ x: col(2), y: lane(4) });
    expect(at(r, "data")).toEqual({ x: col(4), y: lane(5) });
    noOverlaps(r);
    const a = r.areas.find((x) => x.key === "5162")!.rect;
    expect(a.x).toBe(0);
    expect(a.y).toBe(0);
    expect(a.w).toBeGreaterThanOrEqual(col(4) + M.w + AREA_PAD);
    expect(a.h).toBe(lane(5) + M.h + AREA_PAD);
    // its lanes are captioned, the Orchestrator above them none of theirs
    expect(stageCaptions(r, SIX_WIRES).map((c) => [c.text, c.y])).toEqual(["#5162", "#5160", "#5163", "#5159", "#5161", "#5158"].map((t, n) => [t, lane(n)]));
  });

  it("is refused for a plan on one ticket, which goes where there was room as before", () => {
    const { l, running, closed } = crowded();
    const one = closed.map((s) => ({ ...s, ticketId: "5162" }));
    const layout = resolveLayout(l, running, undefined, [], null, one);
    expect(planLaneBlock(l, layout, "5162", ids, T, SIX_WIRES)).toEqual({ refused: "What was laid out in #5162 Move to VMs isn't one chain on two or more tickets" });
    l.areas["5162"].locked = true;
    expect(planLaneBlock(l, resolveLayout(l, running, undefined, [], null, closed), "5162", ids, T, SIX_WIRES)).toEqual({ refused: "#5162 Move to VMs is locked: unlock it to tidy it" });
  });
});
