import { describe, expect, it } from "vitest";
import { chainSketch, type Sketch, type SketchBox } from "../src/renderer/TemplatePicker";
import type { LayOutPlan, TemplateBody, TemplateStep, TemplateWire } from "../src/shared/pipelineTemplates";

const step = (key: string, agent: TemplateStep["agent"] = "claude", folder: TemplateStep["folder"] = "new"): TemplateStep => ({ key, name: key, agent, folder, prompt: "" });
const plan = (wires: TemplateWire[], automatic: number[] = []): LayOutPlan => ({
  steps: [],
  wires: wires.map((wire, i) => ({ wire, gate: automatic.includes(i) ? "automatic" : "ask", forced: false, afterStart: false, skipped: false, problem: null })),
  forced: 0,
  problems: [],
});

// a chip is about 16 high and, at 10.5px, about 6px a character plus its padding
const chipRect = (c: NonNullable<Sketch["paths"][number]["chip"]>) => {
  const w = c.text.length * 6 + 14;
  return { l: c.x - w / 2, r: c.x + w / 2, t: c.y, b: c.y + 16 };
};
const hits = (c: ReturnType<typeof chipRect>, b: SketchBox) => c.l < b.x + b.w && c.r > b.x && c.t < b.y + b.h && c.b > b.y;
const chipsOnBoxes = (s: Sketch) => s.paths.flatMap((p) => (p.chip ? s.boxes.filter((b) => hits(chipRect(p.chip!), b)).map((b) => `${p.chip!.text} on ${b.key}`) : []));

describe("the chain drawn small", () => {
  it("keeps a loop's chip off the steps when steps stack in a column", () => {
    // Orchestrator → Coder → Verifier, a second Verifier under the first, the first sending notes back to Coder
    const wires: TemplateWire[] = [
      { from: "orch", to: "coder", type: "handoff" },
      { from: "coder", to: "verifier", type: "handoff" },
      { from: "verifier", to: "coder", type: "feedback", rounds: 3 },
      { from: "coder", to: "security", type: "handoff" },
    ];
    const body: TemplateBody = { startFirst: true, steps: [step("orch"), step("coder", "codex"), step("verifier"), step("security")], wires };
    const s = chainSketch(body, plan(wires), 560);
    const box = (k: string) => s.boxes.find((b) => b.key === k)!;
    expect(box("security").x).toBe(box("verifier").x);
    expect(box("security").y).toBeGreaterThan(box("verifier").y);
    expect(chipsOnBoxes(s)).toEqual([]);
    // the loop between two top-row steps goes over them, inside the sketch
    const loop = s.paths.find((p) => p.kind === "feedback")!;
    expect(loop.chip!.text).toBe("↺ 3 rounds");
    expect(loop.chip!.y).toBeLessThan(box("verifier").y);
    expect(loop.chip!.y).toBeGreaterThanOrEqual(0);
  });

  it("keeps the one-row loop under the steps, its chip centred between their middles", () => {
    const wires: TemplateWire[] = [
      { from: "coder", to: "reviewer", type: "handoff" },
      { from: "reviewer", to: "coder", type: "feedback", rounds: 5 },
    ];
    const s = chainSketch({ startFirst: true, steps: [step("coder"), step("reviewer")], wires }, plan(wires), 400);
    const [coder, reviewer] = s.boxes;
    expect(coder.y).toBe(2);
    const loop = s.paths.find((p) => p.kind === "feedback")!;
    expect(loop.chip).toMatchObject({ text: "↺ 5 rounds", x: (coder.x + coder.w / 2 + reviewer.x + reviewer.w / 2) / 2 });
    expect(loop.chip!.y).toBeGreaterThan(coder.y + coder.h);
    expect(chipsOnBoxes(s)).toEqual([]);
    expect(s.h).toBeGreaterThanOrEqual(chipRect(loop.chip!).b);
  });

  it("draws a loop from a lower row under every step, clear of the terminals below", () => {
    const wires: TemplateWire[] = [
      { from: "coder", to: "a", type: "handoff" },
      { from: "coder", to: "b", type: "handoff" },
      { from: "b", to: "coder", type: "feedback" },
      { from: "a", to: "dev", type: "context" },
    ];
    const body: TemplateBody = { startFirst: true, steps: [step("coder"), step("a"), step("b"), step("dev", "terminal", { sameAs: "a" })], wires };
    const s = chainSketch(body, plan(wires, [0]), 480);
    expect(chipsOnBoxes(s)).toEqual([]);
    const agentsBottom = Math.max(...s.boxes.filter((b) => !b.terminal).map((b) => b.y + b.h));
    const loop = s.paths.find((p) => p.kind === "feedback")!;
    expect(loop.chip!.y).toBeGreaterThanOrEqual(agentsBottom);
    // an automatic handoff in the top row keeps its chip above the row below
    const auto = s.paths.find((p) => p.chip?.text === "automatic")!;
    expect(auto).toBeTruthy();
  });
});

describe("a plan on several tickets drawn small, a ticket to a row", () => {
  // the six-ticket plan: its Orchestrator, the main chain a ticket a step, Writers stop beside it with three context links
  const names: Record<string, string> = { me: "Orchestrator", pathlight: "Pathlight socket", writers: "Writers stop", cst: "CST on VMs", uat: "UAT host", prod: "Production host", data: "Data move", dev: "Dev server" };
  const steps = [step("me"), step("pathlight", "codex"), step("writers"), step("cst"), step("uat"), step("prod"), step("data"), step("dev", "terminal", { sameAs: "me" })].map((s) => ({ ...s, name: names[s.key] }));
  const body = (wires: TemplateWire[]): TemplateBody => ({ startFirst: true, steps, wires });
  const wires: TemplateWire[] = [
    { from: "me", to: "pathlight", type: "handoff" },
    { from: "me", to: "writers", type: "handoff" },
    { from: "pathlight", to: "cst", type: "handoff" },
    { from: "cst", to: "uat", type: "handoff" },
    { from: "uat", to: "prod", type: "handoff" },
    { from: "prod", to: "data", type: "handoff" },
    { from: "writers", to: "uat", type: "context" },
    { from: "writers", to: "prod", type: "context" },
    { from: "writers", to: "data", type: "context" },
    { from: "me", to: "dev", type: "worktree" },
  ];
  const of = new Map<string, string | null>([
    ["me", "5162"],
    ["pathlight", "5160"],
    ["writers", "5163"],
    ["cst", "5159"],
    ["uat", "5161"],
    ["prod", "5162"],
    ["data", "5158"],
    ["dev", "5162"],
  ]);
  const titles = new Map<string, string | null>([
    ["5162", "Move to VMs"],
    ["5160", "Pathlight over sockets"],
    ["5158", null],
  ]);
  const box = (s: Sketch, k: string) => s.boxes.find((b) => b.key === k)!;
  /** Where path `d` ends: its last two numbers. */
  const endOf = (d: string) => d.match(/-?[\d.]+/g)!.slice(-2).map(Number).join(",");
  /** Path `d`'s straight runs, its quarter-turns taken as corners (M, H, V and Q only). */
  const runs = (d: string) => {
    const pts: [number, number][] = [];
    for (const m of d.matchAll(/([MHVQ])\s*([-\d.,\s]+)/g)) {
      const n = m[2].trim().split(/[\s,]+/).map(Number);
      const last = pts[pts.length - 1];
      if (m[1] === "M") pts.push([n[0], n[1]]);
      else if (m[1] === "H") pts.push([n[0], last[1]]);
      else if (m[1] === "V") pts.push([last[0], n[0]]);
      else pts.push([n[2], n[3]]);
    }
    return pts.slice(1).map((p, i) => [pts[i], p] as const);
  };

  it("puts each ticket in a lane, its label at the left, each step in its column and its ticket's lane", () => {
    const s = chainSketch(body(wires), plan(wires), 780, { of, titles });
    expect(s.lanes?.map((l) => [l.ticket, l.title])).toEqual([
      ["5162", "Move to VMs"],
      ["5160", "Pathlight over sockets"],
      ["5163", null],
      ["5159", null],
      ["5161", null],
      ["5158", null],
    ]);
    const laneOf = (k: string) => s.lanes!.findIndex((l) => box(s, k).y >= l.y && box(s, k).y + box(s, k).h <= l.y + l.h);
    expect(["me", "prod", "pathlight", "writers", "cst", "uat", "data"].map(laneOf)).toEqual([0, 0, 1, 2, 3, 4, 5]);
    // its columns line up across the lanes, right of the labels
    expect(box(s, "pathlight").x).toBe(box(s, "writers").x);
    const xs = ["me", "pathlight", "cst", "uat", "prod", "data"].map((k) => box(s, k).x);
    expect(xs).toEqual([...xs].sort((a, b) => a - b));
    expect(new Set(xs).size).toBe(6);
    expect(xs[0]).toBeGreaterThanOrEqual(80);
    // lanes never overlap; the terminal is right under its agent, in its lane; every box is inside the sketch
    for (let i = 1; i < s.lanes!.length; i++) expect(s.lanes![i].y).toBeGreaterThanOrEqual(s.lanes![i - 1].y + s.lanes![i - 1].h);
    expect(box(s, "dev")).toMatchObject({ x: box(s, "me").x, terminal: true });
    expect(box(s, "dev").y).toBeGreaterThan(box(s, "me").y + box(s, "me").h);
    expect(laneOf("dev")).toBe(0);
    for (const b of s.boxes) expect(b.y + b.h).toBeLessThanOrEqual(s.h);
    // the names have room: wider boxes than six in one row of the usual width
    expect(box(s, "me").w).toBeGreaterThan(90);
  });

  it("never ends a context link where a handoff into the same step ends, nor runs it across another step", () => {
    const s = chainSketch(body(wires), plan(wires), 780, { of, titles });
    const ends = (kind: string, to: string) => wires.flatMap((w, i) => (w.to === to && s.paths[i].kind === kind ? [endOf(s.paths[i].d)] : []));
    for (const to of ["uat", "prod", "data"]) {
      expect(ends("context", to)).toHaveLength(1);
      expect(ends("handoff", to)).toHaveLength(1);
      expect(ends("handoff", to)).not.toContain(ends("context", to)[0]);
    }
    wires.forEach((w, i) => {
      if (w.type !== "context") return;
      const others = s.boxes.filter((b) => b.key !== w.from && b.key !== w.to);
      for (const [[x1, y1], [x2, y2]] of runs(s.paths[i].d)) {
        for (const b of others) expect(Math.max(x1, x2) > b.x && Math.min(x1, x2) < b.x + b.w && Math.max(y1, y2) > b.y && Math.min(y1, y2) < b.y + b.h, `${w.from} → ${w.to} over ${b.key}`).toBe(false);
      }
    });
  });

  it("keeps every chip off the steps, a loop within a lane under it and one between lanes under them all", () => {
    const more: TemplateWire[] = [...wires, { from: "cst", to: "pathlight", type: "feedback", rounds: 2 }, { from: "prod", to: "me", type: "feedback", rounds: 4 }];
    // the handoff into Production host sends itself
    const s = chainSketch(body(more), plan(more, [4]), 780, { of, titles });
    expect(chipsOnBoxes(s)).toEqual([]);
    const chip = (t: string) => s.paths.find((p) => p.chip?.text === t)!.chip!;
    expect(chip("automatic")).toBeTruthy();
    // Production host → Orchestrator is within their lane: under it, clear of the next lane
    expect(chip("↺ 4 rounds").y).toBeGreaterThanOrEqual(box(s, "dev").y + box(s, "dev").h);
    expect(chip("↺ 4 rounds").y + 16).toBeLessThanOrEqual(s.lanes![1].y);
    // CST on VMs → Pathlight socket runs between lanes: under them all
    expect(chip("↺ 2 rounds").y).toBeGreaterThanOrEqual(Math.max(...s.boxes.map((b) => b.y + b.h)));
    expect(s.h).toBeGreaterThanOrEqual(chip("↺ 2 rounds").y + 16);
  });

  it("draws a plan on one ticket, or a template, as before", () => {
    const one = new Map([...of].map(([k]): [string, string | null] => [k, "5162"]));
    expect(chainSketch(body(wires), plan(wires), 560, { of: one, titles })).toEqual(chainSketch(body(wires), plan(wires), 560));
    expect(chainSketch(body(wires), plan(wires), 560).lanes).toBeUndefined();
  });
});
