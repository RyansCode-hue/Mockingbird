import * as fs from "fs";
import * as path from "path";
import { describe, expect, it, vi } from "vitest";
import { PipelineRunner, type PipelineRunnerDeps } from "../src/main/pipelineRunner";
import { PipelineRuns, type PipelineWorld } from "../src/main/pipelineRuns";
import { AREA_HEADER, AREA_PAD, emptyLandscape, presetSize, snapUp, type Area } from "../src/shared/landscape";
import { STOP_RULES, type DeliveryEvent, type PipelineRecord } from "../src/shared/pipelineRuns";
import type { LayOutRequest } from "../src/shared/pipelineTemplates";
import type { SessionInfo, SessionStatus } from "../src/shared/types";
import { newWire, wireEndOf, WIRE_VERSION, type GateContext, type SendReply, type SourceNote, type Wire } from "../src/shared/wires";
import { tempDir } from "./helpers";

// Unattended runs and a pipeline's recovery (pipelineRunner.ts) over the real PipelineRuns store: what stops a run, what
// carries it on, its budget counted in pipeline-runs.json, a restart, and Retry, Re-run, Skip, Replace and Run again.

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
const area = (x: number): Area => ({ x, y: 0, w: 5000, h: 4000, repos: [] });

/** Sessions a → b → c (each handing off to the next), the world PipelineRuns reads, and the runner over it with fakes for what it reaches. */
function setup(o: { file?: string; rooms?: Record<string, string> } = {}) {
  const sessions: SessionInfo[] = [];
  const open = new Set<string>();
  const links: Record<string, Wire> = {};
  const notes: Record<string, SourceNote> = {};
  let at = 100;
  const add = (id: string, over: Partial<SessionInfo> & { closed?: boolean } = {}) => {
    const { closed, ...rest } = over;
    sessions.push(session(id, { createdAt: ++at, ...rest }));
    if (!closed && !rest.planned) open.add(id);
    return sessions.at(-1)!;
  };
  const link = (from: string, to: string) => {
    const id = `w-${from}-${to}`;
    links[id] = newWire(from, to, "handoff", ++at);
    return id;
  };
  const context = (): GateContext => ({
    end: (id) => {
      const x = sessions.find((y) => y.id === id);
      return x ? wireEndOf(x, { room: o.rooms?.[id] ?? null, takenOver: null, placed: true, folder: x.cwd, running: open.has(id) }) : null;
    },
    links,
    notes,
    fileRefusal: null,
  });
  const world = (): PipelineWorld => {
    const l = emptyLandscape();
    l.areas.A = area(0);
    sessions.forEach((x, i) => (l.workspaces[x.id] = { x: AREA_PAD + (i % 5) * snapUp(M.w + 40), y: AREA_HEADER + Math.floor(i / 5) * snapUp(M.h + 40), ...M }));
    return { landscape: l, shown: sessions.filter((x) => open.has(x.id)), closed: sessions.filter((x) => !open.has(x.id)), known: sessions, book: { wv: WIRE_VERSION, links, notes }, context: context() };
  };
  const a = add("a", { title: "Builder" });
  const b = add("b", { title: "Reviewer" });
  const c = add("c", { title: "Deployer" });
  const ab = link("a", "b");
  const bc = link("b", "c");

  const dir = tempDir("pipeline-runner");
  const file = o.file ?? path.join(dir, "pipeline-runs.json");
  const logged: string[] = [];
  const log = (context: string, err: unknown) => void logged.push(`${context}: ${err instanceof Error ? err.message : String(err)}`);
  const runs = new PipelineRuns({ file, world, log, onChanged: () => {} });

  const calls: string[] = [];
  const carried: string[][] = [];
  const sent: { wire: string; pending: string; body: string }[] = [];
  const freshly: { from: string; agent: string; model: string | null; prompt: string }[] = [];
  const laidOut: LayOutRequest[] = [];
  let made = 0;
  const deps: PipelineRunnerDeps = {
    runs,
    delivery: {
      send: async (wire, pending, body) => {
        sent.push({ wire: String(wire), pending: String(pending), body: String(body) });
        return { state: { book: null, refused: null, wiresRev: 0, problems: [] } } as SendReply;
      },
      carryOn: (ids) => void carried.push([...ids]),
    },
    sessions: { list: () => sessions.filter((s) => open.has(s.id)), resumable: () => sessions.filter((s) => !open.has(s.id) && !s.planned), planned: () => sessions.filter((s) => s.planned && !open.has(s.id)) },
    book: () => ({ wv: WIRE_VERSION, links, notes }),
    finish: async (s, summary) => {
      calls.push(`finish ${s.id} ${summary}`);
      return { steps: [], redacted: 0 };
    },
    start: async (id) => {
      calls.push(`start ${id}`);
      const s = sessions.find((x) => x.id === id)!;
      delete s.planned;
      open.add(id);
      return { info: s, stageWhy: null };
    },
    fresh: async (s, f) => {
      freshly.push({ from: s.id, agent: f.agent, model: f.model, prompt: f.prompt });
      const next = add(`fresh${++made}`, { title: f.title, agent: f.agent });
      // its wires move to it, as Start fresh moves them
      for (const w of Object.values(links)) {
        if (w.from === s.id) w.from = next.id;
        if (w.to === s.id) w.to = next.id;
      }
      return next;
    },
    setModel: async (id, change) => {
      calls.push(`setModel ${id} ${JSON.stringify(change)}`);
      return { info: sessions.find((s) => s.id === id)!, did: "restarted" };
    },
    editStep: async (id, edit) => {
      calls.push(`editStep ${id} ${JSON.stringify(edit)}`);
      return { ...sessions.find((s) => s.id === id)!, ...(edit.agent ? { agent: edit.agent } : {}) };
    },
    frame: (wire, body) => (links[wire] ? { text: `[from the wire ${wire}] ${body}` } : { refused: "There's no such wire." }),
    draft: (ids, shape) => {
      calls.push(`draft ${ids.join(",")} ${JSON.stringify(shape)}`);
      return { name: "x", body: { steps: [], wires: [] } as never, notes: ["A note from the draft."] };
    },
    layOut: async (req) => {
      laidOut.push(req);
      return { steps: [{ key: "s", id: "n1", title: "Builder" }], wires: [], started: null, notes: ["Laid out."] };
    },
    newArea: (key) => (key === "A" ? null : area(9000)),
    ticketTitleOf: (id) => (id === "5200" ? "Another ticket" : null),
    log,
  };
  const runner = new PipelineRunner(deps);
  const status = (s: SessionInfo, next: SessionStatus, over: Partial<SessionInfo> = {}) => {
    const before = s.status;
    Object.assign(s, { status: next, ...over });
    runner.statusChanged(s, before);
  };
  const onDisk = () => JSON.parse(fs.readFileSync(file, "utf8"));
  const record = (): PipelineRecord => (runs as unknown as { records: Record<string, PipelineRecord> }).records["pipe-a"];
  const run = () => runs.get("pipe-a").summary.run;
  const event = (state: DeliveryEvent["state"], more: Partial<DeliveryEvent> = {}): DeliveryEvent => ({ wire: bc, from: "b", to: "c", pending: "p1", state, body: "the summary", automatic: true, at: 2_000, ...more });
  return { sessions, open, links, notes, add, link, a, b, c, ab, bc, dir, file, logged, runs, runner, calls, carried, sent, freshly, laidOut, status, onDisk, record, run, event };
}

const ON = { budget: 3, startNotStarted: false };

describe("Run unattended", () => {
  it("turns on with its budget and every stop rule, saved before it counts, and carries on with what waits", () => {
    const t = setup();
    const r = t.runner.run("pipe-a", ON);
    expect(r.unsaved).toBeNull();
    expect(r.summary.run).toEqual({ state: "running", budget: 3, used: 0, startNotStarted: false, stops: [...STOP_RULES] });
    expect(t.onDisk().pipelines["pipe-a"].run.state).toBe("running");
    expect(t.carried).toEqual([[t.ab, t.bc]]);
    expect(t.runs.grant({ from: "b", to: "c" })).toEqual({ pipeline: "pipe-a", holds: null, startNotStarted: false });
    expect(t.runs.get("pipe-a").activity[0]).toMatchObject({ kind: "run", did: "started", budget: 3 });
    // the budget is always one of its rules; a rule left out is off
    expect(t.runner.run("pipe-a", { ...ON, stops: ["asks"] }).summary.run!.stops).toEqual(["asks", "budget"]);
    expect(() => t.runner.run("pipe-a", { budget: 0, startNotStarted: false })).toThrow(/budget is a whole number of sends from 1 to 500/);
    expect(() => t.runner.run("pipe-a", { ...ON, stops: ["never"] })).toThrow(/stop rules are some of/);
  });

  it("is refused in a team room's area, where automatic gates are off and wires aren't shared", () => {
    const t = setup({ rooms: { b: "R1" } });
    expect(() => t.runner.run("pipe-a", ON)).toThrow(/team room's area, where automatic gates are off and its wires aren't shared with your teammates/);
    expect(fs.existsSync(t.file)).toBe(false);
  });

  it("counts each send in pipeline-runs.json first, stops at its budget, and refuses a count it can't save", () => {
    const t = setup();
    t.runner.run("pipe-a", { budget: 2, startNotStarted: false });
    expect(t.runs.spend("pipe-a")).toBeNull();
    expect(t.onDisk().pipelines["pipe-a"].run.used).toBe(1);
    expect(t.runs.spend("pipe-a")).toBeNull();
    expect(t.runs.spend("pipe-a")).toEqual({ refused: "Its unattended run has used its budget of 2 sends", rule: "budget" });
    // resuming a spent run is refused: it's turned on again with a new budget
    t.runs.stall("pipe-a", { why: "spent", rule: "budget" });
    expect(() => t.runner.resume("pipe-a")).toThrow(/budget of 2 sends is spent/);
    t.runner.run("pipe-a", { budget: 5, startNotStarted: false });
    // the file can't be written: nothing is counted, and the send waits saying why
    fs.rmSync(t.file);
    fs.mkdirSync(t.file);
    const r = t.runs.spend("pipe-a");
    expect(r).toMatchObject({ rule: "sends", refused: expect.stringMatching(/^Its unattended run couldn't count this send \(Pipeline history couldn't be saved/) });
    expect(t.run()!.used).toBe(0);
  });

  it("pause holds it, resume carries on, stop turns it off; a person's pause isn't undone by a stop rule", () => {
    const t = setup();
    t.runner.run("pipe-a", ON);
    expect(t.runner.pause("pipe-a").summary.run!.state).toBe("paused");
    expect(t.runs.grant({ from: "a", to: "b" })!.holds).toBe("Its pipeline's unattended run is paused");
    expect(t.runs.stall("pipe-a", { why: "x", rule: "asks" })).toBe(false);
    expect(t.runs.spend("pipe-a")).toEqual({ refused: "Its pipeline's unattended run is paused" });
    t.carried.length = 0;
    expect(t.runner.resume("pipe-a").summary.run!.state).toBe("running");
    expect(t.carried).toEqual([[t.ab, t.bc]]);
    expect(t.runner.stop("pipe-a").summary.run).toMatchObject({ state: "stopped" });
    expect(t.runs.grant({ from: "a", to: "b" })).toBeNull();
    expect(t.runs.get("pipe-a").activity.map((x) => (x.kind === "run" ? x.did : x.kind))).toEqual(["stopped", "resumed", "paused", "started"]);
  });

  it("comes back paused after a restart, saying it stopped for you, and never resumes by itself", () => {
    const t = setup();
    t.runner.run("pipe-a", ON);
    const again = new PipelineRuns({ file: t.file, world: () => (t.runs as unknown as { o: { world: () => PipelineWorld } }).o.world(), log: () => {}, onChanged: () => {} });
    const run = again.get("pipe-a").summary.run!;
    expect(run).toMatchObject({ state: "paused", stalled: { why: "Mockingbird quit while it ran, so it's paused: it carries on once you resume it" } });
    expect(again.grant({ from: "a", to: "b" })!.holds).toBe("Its pipeline's unattended run is paused");
    expect(JSON.parse(fs.readFileSync(t.file, "utf8")).pipelines["pipe-a"].run.state).toBe("paused");
    expect(again.get("pipe-a").activity[0]).toMatchObject({ kind: "run", did: "restarted" });
  });
});

describe("its stop rules", () => {
  it("a step asking something stops it; once you answer that step it carries on by itself, within its budget", () => {
    const t = setup();
    t.runner.run("pipe-a", ON);
    t.carried.length = 0;
    t.status(t.b, "waiting", { waitingReason: "Claude needs your permission to use Bash" });
    expect(t.run()).toMatchObject({ state: "stalled", stalled: { rule: "asks", step: "b", why: "“Reviewer” asks you something: Claude needs your permission to use Bash" } });
    expect(t.runs.grant({ from: "b", to: "c" })!.holds).toBe("Its pipeline's unattended run has stopped for you");
    // another step answering doesn't carry it on; this one does
    t.status(t.c, "waiting");
    t.status(t.c, "working");
    expect(t.run()!.state).toBe("stalled");
    t.status(t.b, "working");
    expect(t.run()).toEqual({ state: "running", budget: 3, used: 0, startNotStarted: false, stops: [...STOP_RULES] });
    expect(t.carried).toEqual([[t.ab, t.bc]]);
    expect(t.runs.get("pipe-a").activity[0]).toMatchObject({ kind: "run", did: "carried", step: "b" });
  });

  it("a step failing or exiting before it finished stops it; one that finished its step and then exits doesn't", () => {
    const t = setup();
    t.runner.run("pipe-a", ON);
    t.notes.a = { summary: { text: "done", at: 50 }, hops: 0 };
    t.status(t.a, "dead", { exitCode: 0, promptAt: 40 });
    expect(t.run()!.state).toBe("running");
    t.status(t.b, "dead", { exitCode: 1 });
    expect(t.run()).toMatchObject({ state: "stalled", stalled: { rule: "fails", step: "b", why: "“Reviewer” exited with code 1 before it finished its step" } });
    // the first stop stands until it's resumed
    t.status(t.c, "waiting");
    expect(t.run()!.stalled!.step).toBe("b");
  });

  it("a step that doesn't start stops it", () => {
    const t = setup();
    t.runner.run("pipe-a", ON);
    t.runner.startFailed("c", "origin/dev isn't there");
    expect(t.run()).toMatchObject({ state: "stalled", stalled: { rule: "fails", step: "c", why: "“Deployer” didn't start: origin/dev isn't there" } });
  });

  it.each([
    ["the budget running out", { state: "held", rule: "budget", why: "Its unattended run has used its budget of 3 sends, so this waits for you." }, "budget", "The handoff to “Deployer” waits for you: Its unattended run has used its budget of 3 sends, so this waits for you"],
    ["a feedback wire at its round limit", { state: "held", rule: "rounds", why: "It came while this wire was blocked (At the limit: 3 of 3 rounds.), so it waits for you." }, "rounds", undefined],
    ["a send that fails", { state: "failed", why: "“Deployer” stopped running before this reached it." }, "sends", "The handoff to “Deployer” wasn't sent: “Deployer” stopped running before this reached it"],
    ["a send left in its prompt", { state: "placed", why: "There was unsent text in its prompt." }, "sends", undefined],
    ["a flagged message, whatever its rules", { state: "held", why: "It was flagged (secret-looking): an unattended run sends only what isn't, so it waits for you." }, undefined, undefined],
  ] as [string, Partial<DeliveryEvent>, string | undefined, string | undefined][])("%s stops it", (_what, e, rule, why) => {
    const t = setup();
    t.runner.run("pipe-a", ON);
    t.runner.delivered(t.event(e.state!, e));
    const run = t.run()!;
    expect(run.state).toBe("stalled");
    expect(run.stalled).toMatchObject({ step: "c", wire: t.bc, ...(why ? { why } : {}) });
    expect(run.stalled!.rule).toBe(rule);
  });

  it("what a person sent, a run's stop rule turned off, or a pipeline with no run, stops nothing", () => {
    const t = setup();
    t.runner.delivered(t.event("failed", { why: "x" }));
    expect(t.run()).toBeNull();
    t.runner.run("pipe-a", { ...ON, stops: ["fails"] });
    t.runner.delivered(t.event("failed", { automatic: false, why: "x" }));
    t.status(t.b, "waiting");
    t.runner.delivered(t.event("held", { rule: "rounds", why: "at its limit" }));
    expect(t.run()!.state).toBe("running");
    t.runner.delivered(t.event("held", { rule: "budget", why: "spent" }));
    expect(t.run()!.state).toBe("stalled");
  });
});

describe("Send all ready", () => {
  it("sends exactly the messages shown, each as your Send with its body unedited, each answered; one not in the pipeline is refused", async () => {
    const t = setup();
    t.links[t.ab].pending = { id: "p1", body: "from the builder", at: 1, flags: [] };
    t.links[t.bc].pending = { id: "p2", body: "from the reviewer", at: 1, flags: [] };
    const r = await t.runner.sendReady("pipe-a", [
      { wire: t.ab, pending: "p1" },
      { wire: t.bc, pending: "old" },
      { wire: "elsewhere", pending: "p9" },
    ]);
    expect(t.sent).toEqual([
      { wire: t.ab, pending: "p1", body: "from the builder" },
      // replaced since: its send says so (an empty body never goes)
      { wire: t.bc, pending: "old", body: "" },
    ]);
    expect(r.sent.map((x) => [x.wire, "refused" in x.reply ? x.reply.refused : "sent"])).toEqual([
      [t.ab, "sent"],
      [t.bc, "sent"],
      ["elsewhere", "That wire isn't in this pipeline any more."],
    ]);
    await expect(t.runner.sendReady("pipe-a", [])).rejects.toThrow(/Say which messages to send/);
    await expect(t.runner.sendReady("pipe-a", [{ wire: t.ab, pending: "p1" }, { wire: t.ab, pending: "p1" }])).rejects.toThrow(/named twice/);
  });
});

describe("recovering a step", () => {
  /** b exited with code 1, having been told its start prompt and the handoff from a, as its history keeps them. */
  function failed() {
    const t = setup();
    t.runs.stepStarted("b", "Review the parser.");
    t.runs.delivered({ wire: t.ab, from: "a", to: "b", pending: "p1", state: "sent", body: "The parser is done.", automatic: false, at: 2_000 });
    t.runner.run("pipe-a", ON);
    t.status(t.b, "dead", { exitCode: 1 });
    return t;
  }

  it("Retry: a fresh conversation in its folder, told its start prompt and handoff again, with its wires; the run it stopped goes on", async () => {
    const t = failed();
    t.carried.length = 0;
    const r = await t.runner.retry("pipe-a", "b", "retry");
    expect(t.freshly).toEqual([{ from: "b", agent: "claude", model: null, prompt: `Review the parser.\n\n[from the wire ${t.ab}] The parser is done.` }]);
    expect(r).toMatchObject({ did: "fresh", step: { id: "fresh1" }, run: { resumed: true } });
    expect(t.links[t.ab].to).toBe("fresh1");
    expect(t.run()!.state).toBe("running");
    expect(t.carried).toEqual([[t.ab, t.bc]]);
    expect(t.runs.get("pipe-a").activity.slice(0, 2)).toEqual([
      expect.objectContaining({ kind: "run", did: "resumed" }),
      expect.objectContaining({ kind: "recovered", did: "retried", step: "b", as: "fresh1" }),
    ]);
  });

  it("Re-run from here: retried, then the run goes on; it differs from Retry only in how its Activity names it", async () => {
    const t = failed();
    const r = await t.runner.retry("pipe-a", "b", "rerun");
    expect(r.run).toEqual({ resumed: true });
    expect(r.said).not.toMatch(/unattended run/);
    expect(t.run()!.state).toBe("running");
    expect(t.runs.get("pipe-a").activity[1]).toMatchObject({ kind: "recovered", did: "reran" });
  });

  it("Retry starts a step that didn't start with its own prompt, and refuses one that's running or one with nothing kept to tell it", async () => {
    const t = setup();
    const d = t.add("d", { title: "Verifier", planned: { worktree: false, prompt: "Verify it." } });
    t.link("c", "d");
    expect(await t.runner.retry("pipe-a", "d", "retry")).toMatchObject({ did: "started", step: { id: "d" } });
    expect(t.calls).toEqual(["start d"]);
    await expect(t.runner.retry("pipe-a", "c", "retry")).rejects.toThrow(/“Deployer” is running: retry it once it has stopped/);
    t.status(t.c, "dead", { exitCode: 1 });
    await expect(t.runner.retry("pipe-a", "c", "retry")).rejects.toThrow(/Nothing “Deployer” was told is kept in its pipeline's history/);
    await expect(t.runner.retry("pipe-a", "c", "again")).rejects.toThrow(/"retry" or "rerun"/);
    await expect(t.runner.retry("pipe-a", "elsewhere", "retry")).rejects.toThrow(/isn't a step of this pipeline/);
  });

  it("Skip and continue: finished with your summary as your Finish step does, and the run goes on", async () => {
    const t = failed();
    expect(await t.runner.skip("pipe-a", "b", "Skip the review: it was reviewed by hand.")).toEqual({ steps: [], redacted: 0, run: { resumed: true } });
    expect(t.calls).toEqual(["finish b Skip the review: it was reviewed by hand."]);
    expect(t.run()!.state).toBe("running");
    expect(t.runs.get("pipe-a").activity.find((x) => x.kind === "recovered")).toMatchObject({ did: "skipped", step: "b" });
    await expect(t.runner.skip("pipe-a", "b", " ")).rejects.toThrow(/Say what the next steps should be told/);
  });

  it("Replace step with…: the same agent on another model in place, another agent as a fresh session told what it was told; the run it stopped goes on", async () => {
    const t = failed();
    expect(await t.runner.replace("pipe-a", "b", { model: "opus" })).toMatchObject({ did: "restarted", run: { resumed: true } });
    expect(t.run()!.state).toBe("running");
    expect(t.calls).toEqual(['setModel b {"model":"opus"}']);
    const r = await t.runner.replace("pipe-a", "b", { agent: "codex", model: "gpt-5.5" });
    // the run is going already: there was nothing to carry on
    expect(r).toMatchObject({ did: "fresh", step: { id: "fresh1", agent: "codex" }, run: null });
    expect(t.freshly).toEqual([{ from: "b", agent: "codex", model: "gpt-5.5", prompt: `Review the parser.\n\n[from the wire ${t.ab}] The parser is done.` }]);
    await expect(t.runner.replace("pipe-a", "fresh1", {})).rejects.toThrow(/Say the agent, model or effort/);
    // a step not started has its spec edited
    t.add("d", { title: "Verifier", planned: { worktree: false } });
    t.link("c", "d");
    expect(await t.runner.replace("pipe-a", "d", { agent: "codex" })).toMatchObject({ did: "edited" });
    expect(t.calls.at(-1)).toBe('editStep d {"agent":"codex"}');
  });

  it("a recovery leaves a run you paused paused, and says so in its reply and its Activity", async () => {
    const t = failed();
    t.runner.pause("pipe-a");
    t.carried.length = 0;
    const why = "Its unattended run is paused: it goes on once you resume it";
    expect((await t.runner.retry("pipe-a", "b", "retry")).run).toEqual({ resumed: false, why });
    expect(t.run()!.state).toBe("paused");
    expect(t.carried).toEqual([]);
    expect(t.runs.get("pipe-a").activity[0]).toMatchObject({ kind: "run", did: "notResumed", why, step: "b" });
    expect(t.onDisk().pipelines["pipe-a"].log.some((a: { did?: string }) => a.did === "notResumed")).toBe(true);
  });

  it("a recovery of another step leaves a run stopped for a step that still needs you; one at either end of the wire it stopped at carries it on", async () => {
    const t = failed();
    // stopped for Reviewer: skipping Deployer leaves it stopped
    const other = await t.runner.skip("pipe-a", "c", "Deployed by hand.");
    expect(other).toMatchObject({ run: { resumed: false, why: "Its unattended run stopped for “Reviewer”, which still needs you: it goes on once that's dealt with, or once you resume it" } });
    expect(t.run()!.state).toBe("stalled");
    expect(t.runs.get("pipe-a").activity[0]).toMatchObject({ kind: "run", did: "notResumed", step: "c" });
    // stopped at the wire Reviewer → Deployer: Deployer is one of its ends
    const u = setup();
    u.runner.run("pipe-a", ON);
    u.runner.delivered(u.event("failed", { why: "The paste didn't take." }));
    expect(u.run()).toMatchObject({ state: "stalled", stalled: { step: "c", wire: u.bc } });
    expect(await u.runner.skip("pipe-a", "b", "Reviewed by hand.")).toMatchObject({ run: { resumed: true } });
    expect(u.run()!.state).toBe("running");
  });

  it("a resume refused, or one that couldn't be saved, is answered with why and kept in its Activity, never only logged", async () => {
    const t = setup();
    t.runner.run("pipe-a", ON);
    for (let i = 0; i < ON.budget; i++) expect(t.runs.spend("pipe-a")).toBeNull();
    t.runs.stepStarted("b", "Review the parser.");
    t.status(t.b, "dead", { exitCode: 1 });
    const spent = await t.runner.skip("pipe-a", "b", "Reviewed by hand.");
    expect(spent).toMatchObject({ run: { resumed: false, why: "Its unattended run didn't go on: Its budget of 3 sends is spent: turn Run unattended on again with a new budget" } });
    expect(t.run()!.state).toBe("stalled");
    expect(t.runs.get("pipe-a").activity[0]).toMatchObject({ kind: "run", did: "notResumed", step: "b", why: expect.stringMatching(/budget of 3 sends is spent/) });

    // pipeline-runs.json can't be written: the resume is refused (it must be saved to count), said and kept in memory
    const u = setup();
    u.runner.run("pipe-a", ON);
    u.runs.stepStarted("b", "Review the parser.");
    u.status(u.b, "dead", { exitCode: 1 });
    fs.rmSync(u.file);
    fs.mkdirSync(u.file);
    const r = await u.runner.skip("pipe-a", "b", "Reviewed by hand.");
    expect(r).toMatchObject({ run: { resumed: false, why: expect.stringMatching(/^Its unattended run didn't go on: Its unattended run wasn't resumed: Pipeline history couldn't be saved/) } });
    expect(u.run()!.state).toBe("stalled");
    expect(u.runs.get("pipe-a").activity[0]).toMatchObject({ kind: "run", did: "notResumed", step: "b" });
    expect(u.logged.some((l) => l.includes("is in its Activity only until Mockingbird quits"))).toBe(true);
  });

  it("a recovery with no run, or a run turned off, answers no run", async () => {
    const t = setup();
    t.runs.stepStarted("b", "Review the parser.");
    t.status(t.b, "dead", { exitCode: 1 });
    expect(await t.runner.skip("pipe-a", "b", "Reviewed by hand.")).toEqual({ steps: [], redacted: 0, run: null });
    t.runner.run("pipe-a", ON);
    t.runner.stop("pipe-a");
    expect((await t.runner.replace("pipe-a", "b", { model: "opus" })).run).toBeNull();
    expect(t.runs.get("pipe-a").activity.some((a) => a.kind === "run" && a.did === "notResumed")).toBe(false);
  });

  it("Run again on another ticket: the pipeline as a template, laid out in that ticket's area, made for it", async () => {
    const t = setup();
    const r = await t.runner.runAgain("pipe-a", "#5200");
    expect(t.calls).toEqual(['draft a,b,c {"perTicket":[],"others":[],"orchestrator":false}']);
    expect(t.laidOut).toEqual([expect.objectContaining({ ticketId: "5200", ticketTitle: "Another ticket", area: "5200", repoPath: "/r", newArea: area(9000) })]);
    expect(r.notes).toEqual(["A note from the draft.", "Laid out."]);
    expect(t.runs.get("pipe-a").activity[0]).toMatchObject({ kind: "recovered", did: "ranAgain", ticket: "5200" });
    await expect(t.runner.runAgain("pipe-a", "")).rejects.toThrow(/Say the ticket/);
  });
});

describe("a missing pipeline", () => {
  it("every call says it isn't on the landscape any more", async () => {
    const t = setup();
    expect(() => t.runner.run("nope", ON)).toThrow(/isn't on the landscape any more/);
    await expect(t.runner.retry("nope", "b", "retry")).rejects.toThrow(/isn't on the landscape any more/);
    vi.restoreAllMocks();
  });
});
