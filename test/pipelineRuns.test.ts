import * as fs from "fs";
import * as path from "path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { PipelineRuns, type PipelineWorld } from "../src/main/pipelineRuns";
import { PIPELINES_CHANGED_MS, registerPipelineIpc } from "../src/main/pipelineIpc";
import { AREA_HEADER, AREA_PAD, emptyLandscape, presetSize, snapUp, type Area } from "../src/shared/landscape";
import { PIPELINE_NAME_MAX, PIPELINES_IPC, type PipelineList, type PipelineView } from "../src/shared/pipelineApi";
import { pipelinesApi } from "../src/preview/pipelinesStub";
import {
  cappedRecord,
  cappedRecords,
  derivePipelines,
  drawnLayout,
  matchPipelines,
  parsePipelineRuns,
  PIPELINE_CAPS,
  PIPELINE_RUNS_FORMAT,
  PIPELINE_RUNS_VERSION,
  stepStatus,
  storedPipelineRuns,
  type DerivedPipeline,
  type DeliveryEvent,
  type Handoff,
  type PipelineRecord,
} from "../src/shared/pipelineRuns";
import type { SessionInfo } from "../src/shared/types";
import { newWire, wireEndOf, WIRE_VERSION, type GateContext, type SourceNote, type Wire, type WireType } from "../src/shared/wires";
import { tempDir } from "./helpers";

// Pipelines as records: the stored file, which pipelines the wires make, matching a record to one through splits and
// merges, the history's caps, and the store that keeps it.

const session = (id: string, over: Partial<SessionInfo> = {}): SessionInfo => ({
  id,
  title: id,
  repoPath: "/r",
  cwd: "/r",
  branch: null,
  ticketId: null,
  ticketTitle: null,
  taskGroup: "A",
  status: "idle",
  createdAt: 0,
  kind: "work",
  extraDirs: [],
  waitingReason: null,
  waitingSince: null,
  agent: "claude",
  ...over,
});
const M = presetSize("agent", "M");
const area = (x: number, more: Partial<Area> = {}): Area => ({ x, y: 0, w: 5000, h: 4000, repos: [], ...more });

/** Sessions, which run, the wire book, and the world the store reads them as. */
function scene() {
  const s = { sessions: [] as SessionInfo[], open: new Set<string>(), links: {} as Record<string, Wire>, notes: {} as Record<string, SourceNote>, collapsed: new Set<string>(), refused: null as string | null };
  let at = 100;
  /** A session in group `group`: running, unless it's `closed` or a not-started step. */
  const add = (id: string, over: Partial<SessionInfo> & { closed?: boolean } = {}) => {
    const { closed, ...rest } = over;
    s.sessions.push(session(id, { createdAt: ++at, ...rest }));
    if (!closed && !rest.planned) s.open.add(id);
    return id;
  };
  const link = (from: string, to: string, type: WireType = "handoff") => {
    const id = `w-${from}-${to}`;
    s.links[id] = newWire(from, to, type, ++at);
    return id;
  };
  const forget = (id: string) => {
    s.sessions = s.sessions.filter((x) => x.id !== id);
    s.open.delete(id);
    for (const [k, w] of Object.entries(s.links)) if (w.from === id || w.to === id) delete s.links[k];
  };
  const context = (): GateContext => ({
    end: (id) => {
      const x = s.sessions.find((y) => y.id === id);
      return x ? wireEndOf(x, { room: null, takenOver: null, placed: true, folder: x.cwd, running: s.open.has(id) }) : null;
    },
    links: s.links,
    notes: s.notes,
    fileRefusal: null,
  });
  const world = (): PipelineWorld | { refused: string } => {
    if (s.refused) return { refused: s.refused };
    const l = emptyLandscape();
    const groups = [...new Set(s.sessions.map((x) => x.taskGroup ?? "A"))];
    groups.forEach((g, i) => (l.areas[g] = area(i * 6000, s.collapsed.has(g) ? { collapsed: true } : {})));
    s.sessions.forEach((x, i) => {
      const g = groups.indexOf(x.taskGroup ?? "A");
      l.workspaces[x.id] = { x: g * 6000 + AREA_PAD + (i % 5) * snapUp(M.w + 40), y: AREA_HEADER + Math.floor(i / 5) * snapUp(M.h + 40), ...M };
    });
    const shown = s.sessions.filter((x) => s.open.has(x.id));
    const closed = s.sessions.filter((x) => !s.open.has(x.id));
    return { landscape: l, shown, closed, known: s.sessions, book: { wv: WIRE_VERSION, links: s.links, notes: s.notes }, context: context() };
  };
  /** The pipelines the wires make now (derivePipelines over the world's layout). */
  const derived = (): DerivedPipeline[] => {
    const w = world();
    if ("refused" in w) throw new Error(w.refused);
    return derivePipelines(drawnLayout(w.landscape, w), Object.values(w.book.links));
  };
  return { s, add, link, forget, world, derived };
}

const record = (over: Partial<PipelineRecord> = {}): PipelineRecord => ({ areas: ["A"], anchor: null, members: [], origin: "wired", createdAt: 1, log: [], handoffs: [], applied: [], ...over });
const derivedOf = (ids: string[], area = "A"): DerivedPipeline => ({ areas: [area], steps: ids.map((id, stage) => ({ id, area, stage, word: `Stage ${stage + 1}` })), sessions: ids });
const handoff = (id: string, at: number, body: string | null = "x".repeat(10)): Handoff => ({ id, kind: "handoff", wire: "w", from: "a", fromTitle: "a", to: "b", toTitle: "b", body, chars: body?.length ?? 10, at, state: "sent" });

/**
 * The stored format, version by version. A field added or made required changes what an older Mockingbird can read:
 * it needs PIPELINE_RUNS_VERSION raised and the new format pinned here, or to be a record an older build keeps verbatim.
 */
const FORMATS: Record<number, typeof PIPELINE_RUNS_FORMAT> = {
  1: {
    file: { fields: ["pipelines", "v"], required: ["pipelines", "v"] },
    record: {
      fields: ["anchor", "applied", "areas", "createdAt", "handoffs", "log", "members", "mergedInto", "name", "origin", "run", "ticket"],
      required: ["anchor", "applied", "areas", "createdAt", "handoffs", "log", "members", "origin"],
    },
    run: { fields: ["budget", "stalled", "startNotStarted", "state", "stops", "used"], required: ["budget", "startNotStarted", "state", "stops", "used"] },
    stalled: { fields: ["rule", "step", "why", "wire"], required: ["why"] },
    handoff: { fields: ["at", "automatic", "body", "chars", "from", "fromTitle", "id", "kind", "state", "to", "toTitle", "why", "wire"], required: ["at", "body", "chars", "id", "kind", "state", "to", "toTitle"] },
    // an applied edit's other fields are kept as written until its slice pins them
    applied: { fields: ["at", "token"], required: ["at", "token"] },
    "activity.started": { fields: ["at", "handoff", "kind", "step", "title"], required: ["at", "kind", "step", "title"] },
    "activity.startFailed": { fields: ["at", "kind", "step", "title", "why"], required: ["at", "kind", "step", "title", "why"] },
    "activity.exited": { fields: ["at", "code", "kind", "step", "title"], required: ["at", "code", "kind", "step", "title"] },
    "activity.handoff": {
      fields: ["at", "automatic", "from", "fromTitle", "handoff", "kind", "state", "to", "toTitle", "why", "wire"],
      required: ["at", "from", "fromTitle", "handoff", "kind", "state", "to", "toTitle", "wire"],
    },
    "activity.renamed": { fields: ["at", "kind", "name", "was"], required: ["at", "kind", "name", "was"] },
    "activity.run": { fields: ["at", "budget", "did", "kind", "step", "why"], required: ["at", "did", "kind"] },
    "activity.recovered": { fields: ["as", "at", "did", "kind", "step", "ticket", "title"], required: ["at", "did", "kind", "step", "title"] },
  },
};

describe("the stored format", () => {
  it("is the one pinned for its PIPELINE_RUNS_VERSION", () => {
    expect(PIPELINE_RUNS_FORMAT, `pipeline-runs.json's format isn't the one pinned for PIPELINE_RUNS_VERSION ${PIPELINE_RUNS_VERSION}`).toEqual(FORMATS[PIPELINE_RUNS_VERSION]);
  });

  it("reads back what it writes, a run and applied edits included; a record it can't read is kept as it was, and said", () => {
    const good = record({
      name: "Backoffice",
      anchor: "o",
      members: ["o", "a"],
      run: { state: "stalled", budget: 20, used: 6, startNotStarted: true, stops: ["asks", "fails"], stalled: { step: "a", why: "exited with code 1" } },
      applied: [{ token: "t1", at: 5, ops: [{ insertStep: "x" }] }],
      log: [{ kind: "exited", at: 4, step: "a", title: "A", code: 1 }],
      handoffs: [handoff("p1", 3)],
    });
    const bad = { areas: ["A"], anchor: 7 };
    const r = parsePipelineRuns(JSON.parse(JSON.stringify(storedPipelineRuns({ p: good }, { old: bad }))));
    if (r.status !== "ok") throw new Error(r.problems.join(" "));
    expect(r.pipelines.p).toEqual(good);
    expect(r.kept).toEqual({ old: bad });
    expect(r.problems).toEqual([expect.stringMatching(/"old".*can't be read.*kept as it is/)]);
    expect(storedPipelineRuns(r.pipelines, r.kept)).toEqual({ v: 1, pipelines: { old: bad, p: good } });
  });

  it("leaves a newer file alone, and calls one that isn't this file bad; none is no history yet", () => {
    expect(parsePipelineRuns({ v: PIPELINE_RUNS_VERSION + 1, pipelines: {} })).toMatchObject({ status: "newer", problems: [expect.stringMatching(/newer Mockingbird/)] });
    expect(parsePipelineRuns([1, 2])).toMatchObject({ status: "bad" });
    expect(parsePipelineRuns({ v: 1, pipelines: [] })).toMatchObject({ status: "bad" });
    expect(parsePipelineRuns(null)).toEqual({ status: "ok", pipelines: {}, kept: {}, problems: [] });
  });
});

describe("which pipelines the wires make", () => {
  it("steps in stage order by the longest path of handoffs; a context wire joins without ordering, and a terminal is no step", () => {
    const t = scene();
    t.add("o", { title: "Orchestrator" });
    t.add("c1", { title: "Coder 5152", planned: { worktree: true } });
    t.add("c2", { title: "Coder 5153", planned: { worktree: true } });
    t.add("v", { title: "Verify", closed: true, status: "dead" });
    t.add("term", { shell: true });
    t.add("x");
    t.link("o", "c1");
    t.link("o", "c2");
    t.link("c1", "v");
    t.link("v", "c1", "feedback");
    t.link("v", "term", "worktree");
    t.link("x", "o", "context");
    const [p, ...more] = t.derived();
    expect(more).toEqual([]);
    expect(p.steps.map((s) => [s.id, s.stage])).toEqual([["o", 0], ["x", 0], ["c1", 1], ["c2", 1], ["v", 2]]);
    expect(p.steps.find((s) => s.id === "c1")!.word).toBe("Coder");
    expect(p.sessions).toContain("term");
    expect(p.areas).toEqual(["A"]);
  });

  it("follows a wire across areas: a two-area chain is one pipeline touching both, and removing that wire splits it", () => {
    const t = scene();
    t.add("a1");
    t.add("a2");
    t.add("b1", { taskGroup: "B" });
    t.add("b2", { taskGroup: "B" });
    t.link("a1", "a2");
    t.link("b1", "b2");
    const across = t.link("a2", "b1");
    const [p, ...more] = t.derived();
    expect(more).toEqual([]);
    expect(p.areas).toEqual(["A", "B"]);
    expect(p.steps.map((s) => [s.id, s.area, s.stage])).toEqual([["a1", "A", 0], ["a2", "A", 1], ["b1", "B", 2], ["b2", "B", 3]]);
    delete t.s.links[across];
    expect(t.derived().map((x) => [x.areas, x.steps.map((s) => s.id)])).toEqual([[["A"], ["a1", "a2"]], [["B"], ["b1", "b2"]]]);
  });

  it("counts a pipeline in a collapsed area", () => {
    const t = scene();
    t.add("a");
    t.add("b");
    t.link("a", "b");
    t.s.collapsed.add("A");
    expect(t.derived().map((p) => p.steps.map((s) => s.id))).toEqual([["a", "b"]]);
  });
});

describe("matching a record to its pipeline", () => {
  it("gives a pipeline with no record an id from its first step, clear of every record's", () => {
    const { matches } = matchPipelines([derivedOf(["a", "b"])], { "pipe-a": record({ anchor: "gone", mergedInto: "z" }) });
    expect(matches).toEqual([{ id: "pipe-a-2", derived: derivedOf(["a", "b"]), record: null }]);
    expect(matchPipelines([derivedOf(["a", "b"])], {}, new Set(["pipe-a"])).matches[0].id).toBe("pipe-a-2");
  });

  it("matches by anchor, and the record takes its areas and steps", () => {
    const d: DerivedPipeline = { areas: ["A", "B"], steps: [...derivedOf(["o", "a"]).steps, { id: "b", area: "B", stage: 2, word: "x" }], sessions: ["o", "a", "b"] };
    const { matches, records } = matchPipelines([d], { r: record({ anchor: "o", members: ["o"] }) });
    expect(matches[0]).toMatchObject({ id: "r", record: { anchor: "o", members: ["o", "a", "b"], areas: ["A", "B"] } });
    expect(records.r).toBe(matches[0].record);
  });

  it("follows its anchor through a split; the other part has none", () => {
    const { matches } = matchPipelines([derivedOf(["c", "d"]), derivedOf(["o", "a"])], { r: record({ anchor: "o", members: ["o", "a", "c", "d"] }) });
    expect(matches.map((m) => [m.id, m.record?.members ?? null])).toEqual([["pipe-c", null], ["r", ["o", "a"]]]);
  });

  it("on a merge the older record wins and the other is merged into it; split again, that one is matched by its anchor and isn't merged", () => {
    const records = { young: record({ anchor: "x", members: ["x", "y"], createdAt: 9 }), old: record({ anchor: "o", members: ["o", "a"], createdAt: 2 }) };
    const merged = matchPipelines([derivedOf(["o", "a", "x", "y"])], records);
    expect(merged.matches.map((m) => m.id)).toEqual(["old"]);
    expect(merged.records.young.mergedInto).toBe("old");
    const split = matchPipelines([derivedOf(["o", "a"]), derivedOf(["x", "y"])], merged.records);
    expect(split.matches.map((m) => m.id)).toEqual(["old", "young"]);
    expect(split.records.young.mergedInto).toBeUndefined();
  });

  it("matches a record whose anchor was forgotten by the most members in common, its first step its new anchor; never a merged one", () => {
    const records = {
      some: record({ anchor: "gone", members: ["gone", "a"], createdAt: 1 }),
      most: record({ anchor: "gone2", members: ["a", "b"], createdAt: 5 }),
      merged: record({ anchor: "gone3", members: ["a", "b", "c"], mergedInto: "most" }),
    };
    const { matches } = matchPipelines([derivedOf(["a", "b", "c"])], records);
    expect(matches).toEqual([expect.objectContaining({ id: "most", record: expect.objectContaining({ anchor: "a", members: ["a", "b", "c"] }) })]);
  });
});

describe("the history's caps", () => {
  const caps = { handoffs: 3, log: 2, bodyChars: 25, fileBodyChars: 35, records: 2 };

  it("keeps a pipeline's newest handoffs and Activity, and drops its oldest bodies first, keeping their length", () => {
    const r = cappedRecord(
      record({
        handoffs: [1, 2, 3, 4].map((n) => handoff(`p${n}`, n)),
        log: [1, 2, 3].map((n) => ({ kind: "exited" as const, at: n, step: "a", title: "A", code: 0 })),
      }),
      caps
    );
    expect(r.handoffs.map((h) => [h.id, h.body === null, h.chars])).toEqual([["p2", true, 10], ["p3", false, 10], ["p4", false, 10]]);
    expect(r.log.map((a) => a.at)).toEqual([2, 3]);
    expect(PIPELINE_CAPS.bodyChars).toBeGreaterThanOrEqual(10 * 40_000);
  });

  it("drops bodies across the file oldest first, then records no pipeline holds, least recently touched first", () => {
    const out = cappedRecords(
      {
        a: record({ handoffs: [handoff("a1", 1), handoff("a2", 5)] }),
        b: record({ handoffs: [handoff("b1", 3), handoff("b2", 6)] }),
        gone: record({ createdAt: 2 }),
        live: record({ createdAt: 0 }),
      },
      new Set(["live", "a", "b"]),
      caps
    );
    expect(Object.keys(out).sort()).toEqual(["a", "b", "live"]);
    expect(out.a.handoffs.map((h) => h.body === null)).toEqual([true, false]);
    expect(out.b.handoffs.map((h) => h.body === null)).toEqual([false, false]);
  });
});

describe("a step's status", () => {
  it("is not started, done once a summary is newer than its last prompt, failed on a non-zero exit, else working", () => {
    const note = (at: number): SourceNote => ({ hops: 0, summary: { text: "done", at } });
    expect(stepStatus(session("a", { planned: { worktree: false } }), false, undefined)).toBe("not-started");
    expect(stepStatus(session("a", { promptAt: 5 }), true, note(9))).toBe("done");
    expect(stepStatus(session("a", { promptAt: 10 }), true, note(9))).toBe("working");
    expect(stepStatus(session("a", { status: "dead", exitCode: 1 }), true, undefined)).toBe("failed");
    expect(stepStatus(session("a", { exitCode: 1 }), false, undefined)).toBe("failed");
    expect(stepStatus(session("a", { status: "dead", exitCode: 1 }), true, note(9))).toBe("done");
    expect(stepStatus(session("a", { status: "dead", exitCode: 0 }), true, undefined)).toBe("working");
    expect(stepStatus(session("a", { status: "working", exitCode: 1 }), true, undefined)).toBe("working");
  });
});

describe("PipelineRuns", () => {
  function store(t: ReturnType<typeof scene>, o: { file?: string } = {}) {
    const dir = tempDir("pipeline-runs");
    const file = o.file ?? path.join(dir, "pipeline-runs.json");
    const logged: string[] = [];
    let clock = 1_000;
    let changes = 0;
    const runs = new PipelineRuns({
      file,
      world: () => t.world(),
      log: (context, err) => void logged.push(`${context}: ${err instanceof Error ? err.message : String(err)}`),
      onChanged: () => void changes++,
      now: () => clock,
    });
    const onDisk = () => JSON.parse(fs.readFileSync(file, "utf8"));
    const tick = (ms = 1_000) => (clock += ms);
    return { runs, file, dir, logged, onDisk, tick, changes: () => changes };
  }
  const event = (wire: string, from: string, to: string, state: DeliveryEvent["state"], more: Partial<DeliveryEvent> = {}): DeliveryEvent => ({ wire, from, to, pending: "p1", state, body: "the summary", automatic: false, at: 2_000, ...more });

  it("writes nothing until something must be kept; a handoff's body is kept as its delivery moves on", () => {
    const t = scene();
    t.add("a", { ticketTitle: "Shape donor export" });
    t.add("b");
    const w = t.link("a", "b");
    const k = store(t);
    const [p] = k.runs.list().pipelines;
    expect(p).toMatchObject({ id: "pipe-a", name: "Shape donor export", named: false, recorded: false, steps: 2, areas: ["A"] });
    expect(fs.existsSync(k.file)).toBe(false);
    k.runs.delivered(event(w, "a", "b", "queued"));
    k.runs.delivered(event(w, "a", "b", "sent", { at: 3_000 }));
    const v = k.runs.get("pipe-a");
    expect(v.handoffs).toEqual([expect.objectContaining({ id: "p1", kind: "handoff", wire: w, body: "the summary", state: "sent", at: 3_000, fromTitle: "Shape donor export", toTitle: "b" })]);
    expect(v.activity).toEqual([expect.objectContaining({ kind: "handoff", state: "sent", handoff: "p1" })]);
    expect(v.summary).toMatchObject({ recorded: true, lastAt: 3_000 });
    expect(k.onDisk().pipelines["pipe-a"]).toMatchObject({ anchor: "a", members: ["a", "b"], handoffs: [{ id: "p1", state: "sent" }] });
    expect(k.changes()).toBe(2);
  });

  it("keeps nothing for a session no pipeline holds", () => {
    const t = scene();
    t.add("a");
    const k = store(t);
    k.runs.statusChanged({ ...t.s.sessions[0], status: "dead", exitCode: 1 }, "idle");
    expect(fs.existsSync(k.file)).toBe(false);
    expect(k.runs.list()).toEqual({ pipelines: [], problems: [] });
  });

  it("keeps a step's start prompt, a start that failed, and an exit with its code", () => {
    const t = scene();
    t.add("o");
    t.add("c", { title: "Coder", planned: { worktree: false, prompt: "Build #5152" } });
    t.link("o", "c");
    const k = store(t);
    k.runs.startFailed("c", "Its repo is gone");
    t.s.sessions = t.s.sessions.map((s) => (s.id === "c" ? { ...s, planned: undefined } : s));
    t.s.open.add("c");
    k.tick();
    k.runs.stepStarted("c", "Build #5152");
    k.tick();
    const dead = { ...t.s.sessions.find((s) => s.id === "c")!, status: "dead" as const, exitCode: 1 };
    t.s.sessions = t.s.sessions.map((s) => (s.id === "c" ? dead : s));
    k.runs.statusChanged(dead, "working");
    k.runs.statusChanged(dead, "dead"); // already dead: not a new exit
    const v = k.runs.get("pipe-o");
    expect(v.activity.map((a) => a.kind)).toEqual(["exited", "started", "startFailed"]);
    expect(v.activity[0]).toMatchObject({ step: "c", title: "Coder", code: 1, at: 3_000 });
    expect(v.handoffs).toEqual([expect.objectContaining({ kind: "prompt", to: "c", body: "Build #5152", state: "started", at: 2_000 })]);
    expect(v.steps.find((s) => s.id === "c")).toMatchObject({ status: "failed", live: "exited", startedAt: 2_000, exitedAt: 3_000 });
    expect(v.summary).toMatchObject({ failed: 1, origin: "wired" });
  });

  it("counts what needs you: a handoff ready at a gate that asks, and a step asking something", () => {
    const t = scene();
    t.add("a");
    t.add("b", { status: "waiting", waitingReason: "permission: Bash" });
    t.add("c");
    const w = t.link("a", "b");
    t.link("b", "c");
    t.s.links[w] = { ...t.s.links[w], pending: { id: "p9", body: "your turn", at: 5, flags: [] } };
    t.s.notes.a = { hops: 0, summary: { text: "done", at: 5 } };
    const k = store(t);
    const v = k.runs.get("pipe-a");
    expect(v.summary).toMatchObject({ steps: 3, done: 1, waits: 1, asks: 1, needsYou: 2 });
    expect(v.wires.find((x) => x.id === w)).toMatchObject({ gate: { state: "ready", gate: "ask" }, pending: { body: "your turn" } });
  });

  it("names a pipeline, puts its own name back on an empty one, and refuses one too long, on two lines, or for none there", () => {
    const t = scene();
    t.add("a");
    t.add("b");
    t.link("a", "b");
    const k = store(t);
    expect(k.runs.rename("pipe-a", "  Backoffice onto VMs ")).toMatchObject({ summary: { name: "Backoffice onto VMs", named: true }, unsaved: null });
    expect(k.onDisk().pipelines["pipe-a"].name).toBe("Backoffice onto VMs");
    expect(k.runs.rename("pipe-a", "")).toMatchObject({ summary: { name: "a", named: false } });
    expect(k.onDisk().pipelines["pipe-a"].name).toBeUndefined();
    expect(k.runs.get("pipe-a").activity.map((a) => a.kind === "renamed" && [a.name, a.was])).toEqual([[null, "Backoffice onto VMs"], ["Backoffice onto VMs", "a"]]);
    expect(() => k.runs.rename("pipe-a", "x".repeat(PIPELINE_NAME_MAX + 1))).toThrow(/the most is/);
    expect(() => k.runs.rename("pipe-a", "one\ntwo")).toThrow(/one line/);
    expect(() => k.runs.rename("pipe-zz", "x")).toThrow(/isn't on the landscape any more/);
    expect(() => k.runs.rename("pipe-a", 5)).toThrow(/is text/);
  });

  it("joins two areas' chains into one pipeline by a wire, and the record follows its anchor when that wire is forgotten", () => {
    const t = scene();
    t.add("a1");
    t.add("a2");
    t.add("b1", { taskGroup: "B" });
    t.add("b2", { taskGroup: "B" });
    t.link("a1", "a2");
    t.link("b1", "b2");
    const across = t.link("a2", "b1");
    const k = store(t);
    k.runs.rename("pipe-a1", "Across");
    expect(k.runs.list().pipelines.map((p) => [p.id, p.name, p.areas, p.steps])).toEqual([["pipe-a1", "Across", ["A", "B"], 4]]);
    delete t.s.links[across];
    expect(k.runs.list().pipelines.map((p) => [p.id, p.name, p.areas])).toEqual([
      ["pipe-a1", "Across", ["A"]],
      ["pipe-b1", "b1", ["B"]],
    ]);
  });

  it("answers a merged pipeline's id with the one it was merged into", () => {
    const t = scene();
    t.add("a");
    t.add("b");
    t.add("c");
    t.add("d");
    t.link("a", "b");
    t.link("c", "d");
    const k = store(t);
    k.runs.rename("pipe-a", "First");
    k.tick();
    k.runs.rename("pipe-c", "Second");
    t.link("b", "c");
    expect(k.runs.list().pipelines.map((p) => p.name)).toEqual(["First"]);
    expect(k.runs.get("pipe-c").summary).toMatchObject({ id: "pipe-a", name: "First" });
  });

  it("drops what refers to sessions and wires that are gone, never acting on it", () => {
    const t = scene();
    t.add("a");
    t.add("b");
    t.link("a", "b");
    const dir = tempDir("pipeline-runs-stale");
    const file = path.join(dir, "pipeline-runs.json");
    const stale = record({
      name: "Kept",
      anchor: "forgotten",
      members: ["forgotten", "a", "b"],
      run: { state: "stalled", budget: 5, used: 1, startNotStarted: false, stops: ["fails"], stalled: { step: "forgotten", wire: "w-gone", why: "it failed" } },
    });
    fs.writeFileSync(file, JSON.stringify({ v: 1, pipelines: { old: stale } }));
    const k = store(t, { file });
    // why it stopped still holds; the step and wire it named are let go
    expect(k.runs.list().pipelines).toEqual([expect.objectContaining({ id: "old", name: "Kept", recorded: true, run: { state: "stalled", budget: 5, used: 1, startNotStarted: false, stops: ["fails"], stalled: { why: "it failed" } } })]);
    k.runs.rename("old", "Kept still");
    expect(k.onDisk().pipelines.old).toMatchObject({ anchor: "a", members: ["a", "b"] });
    expect(k.onDisk().pipelines.old.run.stalled).toEqual({ why: "it failed" });
  });

  it("moves a file that isn't JSON aside, says so, and starts its history again", () => {
    const t = scene();
    t.add("a");
    t.add("b");
    const w = t.link("a", "b");
    const dir = tempDir("pipeline-runs-corrupt");
    const file = path.join(dir, "pipeline-runs.json");
    fs.writeFileSync(file, "{ not json");
    vi.spyOn(console, "error").mockImplementation(() => {});
    const k = store(t, { file });
    expect(fs.readdirSync(dir).filter((f) => f.startsWith("pipeline-runs.json.corrupt-"))).toHaveLength(1);
    expect(k.runs.list().problems).toEqual([expect.stringMatching(/wasn't valid JSON, so it was moved aside/)]);
    k.runs.delivered(event(w, "a", "b", "sent"));
    expect(k.onDisk().pipelines["pipe-a"].handoffs).toHaveLength(1);
  });

  it("moves JSON that isn't this file aside too, and says so", () => {
    const t = scene();
    const dir = tempDir("pipeline-runs-bad");
    const file = path.join(dir, "pipeline-runs.json");
    fs.writeFileSync(file, JSON.stringify({ hello: "world" }));
    const k = store(t, { file });
    expect(fs.existsSync(file)).toBe(false);
    expect(k.runs.list().problems).toEqual([expect.stringMatching(/isn't a pipeline history this Mockingbird reads.*moved aside/)]);
  });

  it("never writes over a file from a newer Mockingbird, and says what's new isn't kept", () => {
    const t = scene();
    t.add("a");
    t.add("b");
    t.link("a", "b");
    const dir = tempDir("pipeline-runs-newer");
    const file = path.join(dir, "pipeline-runs.json");
    const newer = JSON.stringify({ v: PIPELINE_RUNS_VERSION + 1, pipelines: { x: { whatever: true } } });
    fs.writeFileSync(file, newer);
    const k = store(t, { file });
    expect(k.runs.rename("pipe-a", "Named")).toMatchObject({ summary: { name: "Named" }, unsaved: expect.stringMatching(/newer Mockingbird/) });
    expect(fs.readFileSync(file, "utf8")).toBe(newer);
    expect(k.runs.list().problems).toEqual([expect.stringMatching(/newer Mockingbird/)]);
  });

  it("says in problems when a save fails, and stops saying it once one works", () => {
    const t = scene();
    t.add("a");
    t.add("b");
    const w = t.link("a", "b");
    const k = store(t);
    fs.mkdirSync(k.file); // a folder where the file goes: the save's rename over it fails
    k.runs.delivered(event(w, "a", "b", "sent"));
    expect(k.runs.list().problems).toEqual([expect.stringMatching(/couldn't be saved to .*what's new lasts only until Mockingbird quits/)]);
    expect(k.logged).toEqual([expect.stringMatching(/^pipelines: saving pipeline-runs.json/)]);
    // what couldn't be saved is still shown
    expect(k.runs.get("pipe-a").handoffs).toHaveLength(1);
    fs.rmdirSync(k.file);
    k.runs.delivered(event(w, "a", "b", "sent", { pending: "p2" }));
    expect(k.runs.list().problems).toEqual([]);
    expect(k.onDisk().pipelines["pipe-a"].handoffs).toHaveLength(2);
  });

  it("says when pipelines can't be worked out, so no pipelines then isn't read as none; what happened meanwhile is said too", () => {
    const t = scene();
    t.add("a");
    t.add("b");
    const w = t.link("a", "b");
    const k = store(t);
    t.s.refused = "The wires can't be read";
    expect(k.runs.list()).toEqual({ pipelines: [], problems: ["The wires can't be read"] });
    expect(() => k.runs.get("pipe-a")).toThrow("The wires can't be read");
    k.runs.delivered(event(w, "a", "b", "sent"));
    t.s.refused = null;
    expect(k.runs.list().problems).toEqual([expect.stringMatching(/A handoff along .* wasn't kept in its pipeline's history: The wires can't be read/)]);
  });
});

describe("the UI preview's stand-in", () => {
  it("lists the mock's four pipelines, opens one, renames it and says so; empty and broken lists answer as main's do", async () => {
    const emitted: string[] = [];
    const api = pipelinesApi((name) => void emitted.push(name), new URLSearchParams());
    const list: PipelineList = await api.pipelinesList();
    expect(list.problems).toEqual([]);
    expect(list.pipelines.map((p) => [p.name, `${p.done} of ${p.steps}`, p.needsYou])).toEqual([
      ["Backoffice onto VMs", "2 of 7", 1],
      ["Shape donor export", "3 of 5", 0],
      ["Org dropdowns", "1 of 3", 0],
      ["Pathways quick view", "2 of 2", 0],
    ]);
    const view: PipelineView = await api.pipelinesGet(list.pipelines[0].id);
    expect(view.wires.find((w) => w.pending)?.pending?.body).toMatch(/Your turn: move CST/);
    expect(await api.pipelinesRename(list.pipelines[0].id, "Backoffice")).toMatchObject({ summary: { name: "Backoffice", named: true }, unsaved: null });
    expect(emitted).toEqual(["onPipelinesChanged"]);
    expect(await api.pipelinesGet("nope")).toEqual({ error: expect.stringMatching(/isn't on the landscape/) });
    expect(await pipelinesApi(() => {}, new URLSearchParams("pipes=empty")).pipelinesList()).toEqual({ pipelines: [], problems: [] });
    expect(await pipelinesApi(() => {}, new URLSearchParams("pipes=broken")).pipelinesList()).toEqual({ pipelines: [], problems: [expect.stringMatching(/can't be read/)] });
  });

  it("answers each recovery with what became of the run, as main's runner does", async () => {
    const stalled = pipelinesApi(() => {}, new URLSearchParams("pipeRun=stalled"));
    const id = (await stalled.pipelinesList()).pipelines[0].id;
    // stopped for UAT host: skipping another step leaves it stopped, said in Activity; retrying UAT host carries it on
    expect(await stalled.pipelinesSkip(id, "pv-prod", "Done by hand.")).toMatchObject({ run: { resumed: false, why: expect.stringMatching(/stopped for “UAT host”, which still needs you/) } });
    expect((await stalled.pipelinesGet(id)).activity[0]).toMatchObject({ kind: "run", did: "notResumed", step: "pv-prod" });
    expect(await stalled.pipelinesRetry(id, "pv-uat", "retry")).toMatchObject({ run: { resumed: true } });
    expect((await stalled.pipelinesGet(id)).summary.run).toMatchObject({ state: "running" });
    expect(await stalled.pipelinesReplace(id, "pv-uat", { model: "opus" })).toMatchObject({ run: null });
    const paused = pipelinesApi(() => {}, new URLSearchParams("pipeRun=paused"));
    expect(await paused.pipelinesReplace(id, "pv-uat", { model: "opus" })).toMatchObject({ run: { resumed: false, why: "Its unattended run is paused: it goes on once you resume it" } });
    expect(await pipelinesApi(() => {}, new URLSearchParams()).pipelinesSkip(id, "pv-uat", "Done by hand.")).toEqual({ steps: [], redacted: 0, run: null });
  });
});

describe("registerPipelineIpc", () => {
  afterEach(() => void vi.useRealTimers());

  it("registers every pipelines call once, and tells a burst of changes to the window once", () => {
    vi.useFakeTimers();
    const handlers = new Map<string, (...a: unknown[]) => unknown>();
    const sent: string[] = [];
    const runs = { list: vi.fn(() => "list"), get: vi.fn((id) => `get ${id}`), rename: vi.fn((id, name) => `rename ${id} ${name}`) };
    const echo = (name: string) => (...a: unknown[]) => `${name} ${a.join(" ")}`;
    const runner = Object.fromEntries(["sendReady", "run", "pause", "resume", "stop", "retry", "skip", "replace", "runAgain"].map((k) => [k, echo(k)]));
    const edits = { check: echo("check"), applyDraft: echo("apply"), undoApply: echo("undoApply"), historyOf: echo("history") };
    const ipc = registerPipelineIpc({ handle: (c, fn) => void handlers.set(c, fn), toWindow: (c) => void sent.push(c), runs: runs as never, runner: runner as never, edits: edits as never });
    expect([...handlers.keys()].sort()).toEqual(Object.values(PIPELINES_IPC).filter((c) => c !== PIPELINES_IPC.changed).sort());
    expect(handlers.get(PIPELINES_IPC.get)!("p")).toBe("get p");
    expect(handlers.get(PIPELINES_IPC.rename)!("p", "n")).toBe("rename p n");
    expect(handlers.get(PIPELINES_IPC.retry)!("p", "s", "rerun")).toBe("retry p s rerun");
    expect(handlers.get(PIPELINES_IPC.apply)!("p", "ops", "seen")).toBe("apply p ops seen");
    expect(handlers.get(PIPELINES_IPC.undoApply)!("p", "t")).toBe("undoApply p t");
    ipc.changed();
    ipc.changed();
    vi.advanceTimersByTime(PIPELINES_CHANGED_MS);
    ipc.changed();
    vi.advanceTimersByTime(PIPELINES_CHANGED_MS);
    expect(sent).toEqual([PIPELINES_IPC.changed, PIPELINES_IPC.changed]);
  });
});
