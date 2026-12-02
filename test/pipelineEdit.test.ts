import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { tempDir } from "./helpers";
import { readLaunchModels, type ChosenModel, type LaunchModels, type ModelReport } from "../src/main/agentModels";
import { LandscapeStore } from "../src/main/landscape";
import { WireService } from "../src/main/wires";
import { APPLIED_MAX, CHANGED_SINCE, PipelineEdits, modelRefusal } from "../src/main/pipelineEdit";
import { registerPipelineIpc } from "../src/main/pipelineIpc";
import { PipelineRuns, type PipelineWorld } from "../src/main/pipelineRuns";
import { sameModelLine } from "../src/main/sessions";
import { AREA_HEADER, AREA_PAD, emptyLandscape, presetSize, snapUp } from "../src/shared/landscape";
import { PIPELINES_IPC, type AppliedSummary, type DraftApplyReply, type DraftCheck } from "../src/shared/pipelineApi";
import { specOfStep, withFix, type AppliedHistory, type DraftFix, type DraftOp } from "../src/shared/pipelineDraft";
import { placedStep, stepPlaceOf } from "../src/shared/pipelineEdit";
import type { ModelCatalog, NewSessionRequest, SessionInfo } from "../src/shared/types";
import type { WireReply } from "../src/shared/wires";

// Editing a pipeline once it's laid out: a not-started step's spec, any session's model (and one typed with /model
// sticking), and a step inserted between two — with the real SessionManager over fake ptys, and the real wire book.

type FakePty = { args: string[]; killed: boolean; exit(code: number): void };
const ptys: FakePty[] = [];
vi.mock("node-pty", () => ({
  spawn: (_file: string, args: string[]) => {
    let onExit: (e: { exitCode: number }) => void = () => {};
    const p: FakePty = { args, killed: false, exit: (exitCode) => onExit({ exitCode }) };
    ptys.push(p);
    return {
      onData: () => ({ dispose() {} }),
      onExit: (cb: any) => ((onExit = cb), { dispose() {} }),
      write: () => {},
      resize() {},
      kill: () => void (p.killed = true),
      pid: 1,
    };
  },
}));
vi.mock("../src/main/shell", async (original) => ({
  ...(await original<typeof import("../src/main/shell")>()),
  which: (bin: string) => Promise.resolve(`/found/${bin}`),
  whichSync: (bin: string) => `/found/${bin}`,
}));

const CATALOG: ModelCatalog = {
  claude: { models: [{ id: "opus", label: "Opus (latest)" }, { id: "sonnet", label: "Sonnet (latest)" }, { id: "claude-opus-4-7[1m]", label: "Opus 4.7 · 1M context" }], efforts: ["low", "medium", "high", "xhigh", "max"] },
  codex: { models: [{ id: "gpt-5.1-codex", label: "GPT-5.1 Codex" }], efforts: ["low", "medium", "high", "xhigh"] },
};

async function setup(opts: { catalog?: ModelCatalog | null; whileReadingCatalog?: () => Promise<void> } = {}) {
  const { SessionManager } = await import("../src/main/sessions");
  const saved: SessionInfo[] = [];
  const store = {
    settings: { claudeBin: "/bin/echo", codexBin: "/bin/echo", workTrackerPath: tempDir("worktracker") },
    state: { sessions: saved },
    upsertSession(i: SessionInfo) {
      const k = saved.findIndex((x) => x.id === i.id);
      if (k >= 0) saved[k] = i;
      else saved.push(i);
    },
    removeSession(id: string) {
      const k = saved.findIndex((x) => x.id === id);
      if (k >= 0) saved.splice(k, 1);
    },
    save() {},
  };
  const m = new SessionManager(store as any);
  m.scrollbackDir = path.join(tempDir("sb"), "scrollback");
  m.readVersionAt = async () => null;
  m.readClaudeHelp = async () => "Usage: claude [options]\n";
  const logged: string[] = [];
  const log = (context: string, err: unknown) => void logged.push(`${context}: ${err instanceof Error ? err.message : String(err)}`);
  const file = path.join(tempDir("ls"), "landscape.json");
  const landscape = new LandscapeStore({ file, emit: () => {}, log });
  const wires = new WireService({ store: landscape, sessions: m, roomOf: () => null, takenOver: () => null, log });
  const forgot: string[] = [];
  /** PipelineEdits over this harness, its History in memory, or `history` (a PipelineRuns' applied[]) when given. */
  const editsWith = (history?: AppliedHistory) =>
    new PipelineEdits({
      sessions: m,
      wires,
      forget: (id) => {
        forgot.push(id);
        m.kill(id, true);
        wires.sessionForgotten(id);
      },
      catalog: async () => {
        await opts.whileReadingCatalog?.();
        return opts.catalog === undefined ? CATALOG : opts.catalog;
      },
      log,
      ...(history ? { history } : {}),
    });
  const edits = editsWith();
  /** The world PipelineRuns reads: every session laid out in its task group's area, and the wire book as it is. */
  const world = (): PipelineWorld => {
    const st = wires.get();
    if (!st.book) throw new Error(st.refused ?? "the wire book is unreadable");
    const shown = m.list();
    const closed = [...m.resumable(), ...m.planned()];
    const known = [...shown, ...closed];
    const l = emptyLandscape();
    const size = presetSize("agent", "M");
    for (const [i, s] of known.entries()) {
      const group = s.taskGroup ?? "none";
      l.areas[group] ??= { x: 0, y: 0, w: 6000, h: 4000, repos: [] };
      l.workspaces[s.id] = { x: AREA_PAD + (i % 5) * snapUp(size.w + 40), y: AREA_HEADER + Math.floor(i / 5) * snapUp(size.h + 40), ...size };
    }
    return { landscape: l, shown, closed, known, book: st.book, context: wires.context(st.book) };
  };
  /** A PipelineRuns kept in `runsFile` over this harness's world: a second one on the same file is Mockingbird restarted. */
  const runsAt = (runsFile: string) => new PipelineRuns({ file: runsFile, world, log, onChanged: () => {} });
  return { m, store, wires, edits, editsWith, runsAt, logged, forgot, file, landscape };
}
const pane = (o: Partial<NewSessionRequest> = {}): NewSessionRequest => ({ repoPath: null, useWorktree: false, agent: "claude", title: "a", ...o });
const step = (m: Awaited<ReturnType<typeof setup>>["m"], title: string, o: Record<string, unknown> = {}) => m.planStep({ title, agent: "claude", repoPath: null, worktree: false, taskGroup: "5200", ...o });
const last = () => ptys.at(-1)!.args.join(" ");
/** What an agent reported running in a launch: its latest report at `at`, its first when known, and the earliest read. */
const reported = (latest: ModelReport, at: number, first: ModelReport | null = null, earliest: ModelReport = first ?? latest): LaunchModels => ({ first, earliest, last: latest, at });
/** What a Claude /model set: `named` when its output said what. */
const chose = (model: string, named = true): ChosenModel => ({ model, named });
const made = (r: WireReply) => {
  if ("refused" in r) throw new Error(`refused: ${r.refused}`);
  return r.id!;
};

afterEach(() => {
  vi.restoreAllMocks();
});

describe("editing a not-started step", () => {
  it("changes its title, agent, model, effort, permission mode and prompt, saved in its record, which its start runs", async () => {
    const { m, store, edits } = await setup();
    const s = step(m, "Coder", { prompt: "build it" });
    const info = await edits.editStep(s.id, { title: "  Coder   two ", model: "sonnet", effort: "high", permissionMode: "plan", prompt: "build the other thing" });
    expect(info).toMatchObject({ title: "Coder two", model: "sonnet", effort: "high", permissionMode: "plan", planned: { prompt: "build the other thing" } });
    expect(store.state.sessions.find((x) => x.id === s.id)).toMatchObject({ title: "Coder two", model: "sonnet", planned: { prompt: "build the other thing" } });
    // null and empty go back to the defaults
    const back = await edits.editStep(s.id, { model: null, effort: "", permissionMode: null, prompt: "" });
    expect(back.model).toBeUndefined();
    expect(back.effort).toBeUndefined();
    expect(back.permissionMode).toBeUndefined();
    expect(back.planned!.prompt).toBeUndefined();
    await edits.editStep(s.id, { agent: "codex", model: "gpt-5.1-codex", effort: "xhigh" });
    await m.startPlanned(s.id);
    expect(last()).toContain("'--model' 'gpt-5.1-codex'");
    expect(last()).toContain(`model_reasoning_effort="xhigh"`);
  });

  it("refuses an unknown model, agent or effort, and a model the new agent doesn't offer, changing nothing", async () => {
    const { m, store, edits } = await setup();
    const s = step(m, "Coder", { model: "opus" });
    const before = JSON.stringify(store.state.sessions);
    await expect(edits.editStep(s.id, { model: "gpt-9" })).rejects.toThrow("Claude on this Mac doesn't offer “gpt-9”");
    await expect(edits.editStep(s.id, { model: "opus --yolo" })).rejects.toThrow(/A model is a name/);
    await expect(edits.editStep(s.id, { agent: "gemini" })).rejects.toThrow(/There's no agent "gemini"/);
    await expect(edits.editStep(s.id, { effort: "extreme" })).rejects.toThrow(/An effort is one of/);
    await expect(edits.editStep(s.id, { agent: "codex" })).rejects.toThrow(/doesn't offer “opus”.*say its model for Codex, or null/);
    await expect(edits.editStep(s.id, { colour: "red" })).rejects.toThrow(/has no "colour" to edit/);
    await expect(edits.editStep(s.id, { title: "  " })).rejects.toThrow("Name the step");
    expect(JSON.stringify(store.state.sessions)).toBe(before);
    // a model named while the catalog can't be read is refused, not guessed at
    const blind = await setup({ catalog: null });
    const t = step(blind.m, "Coder");
    await expect(blind.edits.editStep(t.id, { model: "opus" })).rejects.toThrow(/can't be read now/);
    expect(await blind.edits.editStep(t.id, { title: "Renamed" })).toMatchObject({ title: "Renamed" });
  });

  it("refuses one that has started, and a mode its room's sandbox wouldn't take", async () => {
    const { m, edits } = await setup();
    const s = await m.create(pane());
    await expect(edits.editStep(s.id, { title: "x" })).rejects.toThrow(/It has started/);
    const t = step(m, "In a room");
    m.roomSandboxOff = (g) => (g === "5200" ? false : null);
    await expect(edits.editStep(t.id, { permissionMode: "bypass" })).rejects.toThrow(/loosen the team room's sandbox/);
  });
});

describe("a session's model (setModel)", () => {
  it("restarts an open pane in place with it, its id kept", async () => {
    const { m, edits } = await setup();
    const s = await m.create(pane({ model: "opus" }));
    const was = ptys.at(-1)!;
    const r = await edits.setModel(s.id, { model: "sonnet", effort: "max" });
    expect(r.did).toBe("restarted");
    expect(r.info.id).toBe(s.id);
    expect(was.killed).toBe(true);
    expect(last()).toContain("'--model' 'sonnet'");
    expect(last()).toContain("'--effort' 'max'");
  });

  it("edits a not-started step's spec, and stores it on a closed one's record for its Reopen", async () => {
    const { m, edits } = await setup();
    const s = step(m, "Coder");
    const started = ptys.length;
    expect(await edits.setModel(s.id, { model: "opus" })).toMatchObject({ did: "edited", info: { model: "opus" } });
    expect(ptys.length).toBe(started);
    const c = await m.create(pane({ model: "opus" }));
    m.kill(c.id, false);
    expect(await edits.setModel(c.id, { model: "sonnet" })).toMatchObject({ did: "stored", info: { model: "sonnet" } });
    await m.relaunch(c.id);
    expect(last()).toContain("'--model' 'sonnet'");
  });

  it("refuses a model its agent doesn't offer, a terminal, and a session this Mac doesn't have, before anything stops", async () => {
    const { m, edits } = await setup();
    const s = await m.create(pane({ model: "opus" }));
    const t = await m.create(pane({ shell: true, agent: undefined }));
    await expect(edits.setModel(s.id, { model: "gpt-5.1-codex" })).rejects.toThrow(/doesn't offer/);
    await expect(edits.setModel(t.id, { model: "opus" })).rejects.toThrow(/is a terminal/);
    await expect(edits.setModel("nope", { model: "opus" })).rejects.toThrow(/no session "nope"/);
    await expect(edits.setModel(s.id, {})).rejects.toThrow(/Say the model, the effort or both/);
    expect(ptys.slice(-2).map((p) => p.killed)).toEqual([false, false]);
  });

  it("with restart off, refuses an open pane, one reopened while the catalog is read included, and stops nothing", async () => {
    const { m, edits } = await setup();
    const s = await m.create(pane({ model: "opus" }));
    await expect(edits.setModel(s.id, { model: "sonnet" }, { restart: false })).rejects.toThrow(/is running: changing its model restarts it/);
    expect(ptys.at(-1)!.killed).toBe(false);
    let reopen: (() => Promise<void>) | undefined;
    const late = await setup({ whileReadingCatalog: () => reopen?.() ?? Promise.resolve() });
    const c = await late.m.create(pane({ model: "opus" }));
    late.m.kill(c.id, false);
    reopen = async () => {
      reopen = undefined;
      await late.m.relaunch(c.id);
    };
    await expect(late.edits.setModel(c.id, { model: "sonnet" }, { restart: false })).rejects.toThrow(/is running/);
    expect(ptys.at(-1)!.killed).toBe(false);
    expect(late.m.list().find((x) => x.id === c.id)?.model ?? null).not.toBe("sonnet");
  });
});

describe("a model that sticks", () => {
  it("keeps a restart with changes' model for a plain restart, a Reopen and a Resume after it", async () => {
    const { m } = await setup();
    const s = await m.create(pane({ model: "opus" }));
    await m.relaunchWith(s.id, { model: "sonnet" });
    await m.restart(s.id);
    expect(last()).toContain("'--model' 'sonnet'");
    m.kill(s.id, false);
    await m.relaunch(s.id);
    expect(last()).toContain("'--model' 'sonnet'");
    ptys.at(-1)!.exit(1);
    await m.resume(s.id);
    expect(last()).toContain("'--model' 'sonnet'");
  });

  it("keeps the model a Claude /model set for the next launch, never one Claude changed to itself, against its record's or its launch's first", async () => {
    const { m, store } = await setup();
    const s = await m.create(pane({ model: "opus" }));
    const at = s.createdAt + 1;
    // a fallback from Opus to Sonnet at a plan limit: no /model, so nothing is kept
    expect(m.noteReportedModel(s.id, reported({ model: "claude-sonnet-4-5" }, at))).toBe(false);
    expect(store.state.sessions.find((x) => x.id === s.id)?.model).toBe("opus");
    // a /model to the alias's own model is no change, and an older run's report says nothing
    expect(m.noteReportedModel(s.id, { ...reported({ model: "claude-opus-4-7" }, at), chosen: chose("claude-opus-4-7") })).toBe(false);
    expect(m.noteReportedModel(s.id, { ...reported({ model: "claude-sonnet-4-5" }, s.createdAt - 1), chosen: chose("claude-sonnet-4-5") })).toBe(false);
    // a /model, then a reply on what it set: kept, even with a fallback since
    expect(m.noteReportedModel(s.id, { ...reported({ model: "claude-haiku-4-5" }, at), chosen: chose("claude-sonnet-4-5") })).toBe(true);
    expect(store.state.sessions.find((x) => x.id === s.id)?.model).toBe("claude-sonnet-4-5");
    await m.restart(s.id);
    expect(last()).toContain("'--model' 'claude-sonnet-4-5'");
    // with none of its own: a /model to its default's line keeps the default; one to another, or with its first not known, is kept
    const d = await m.create(pane());
    expect(m.noteReportedModel(d.id, { ...reported({ model: "claude-opus-4-7[1m]" }, d.createdAt + 1, { model: "claude-opus-4-7" }), chosen: chose("claude-opus-4-7[1m]") })).toBe(false);
    expect(m.noteReportedModel(d.id, reported({ model: "claude-haiku-4-5" }, d.createdAt + 5))).toBe(false);
    expect(m.list().find((x) => x.id === d.id)?.model).toBeUndefined();
    expect(m.noteReportedModel(d.id, { ...reported({ model: "claude-haiku-4-5" }, d.createdAt + 5), chosen: chose("claude-haiku-4-5") })).toBe(true);
    expect(m.list().find((x) => x.id === d.id)?.model).toBe("claude-haiku-4-5");
    const e = await m.create(pane());
    expect(m.noteReportedModel(e.id, { ...reported({ model: "claude-sonnet-4-5" }, e.createdAt + 5), chosen: chose("claude-sonnet-4-5") })).toBe(true);
  });

  it("leaves an opusplan record alone as it runs Opus and Sonnet, and keeps a /model that set another model or named it again", async () => {
    const { m, store } = await setup();
    const modelOf = (id: string) => store.state.sessions.find((x) => x.id === id)?.model;
    const s = await m.create(pane({ model: "opusplan" }));
    const at = s.createdAt + 1;
    expect(m.noteReportedModel(s.id, reported({ model: "claude-opus-4-7" }, at))).toBe(false);
    expect(m.noteReportedModel(s.id, reported({ model: "claude-sonnet-4-5" }, at))).toBe(false);
    // a /model naming opusplan again, and one whose output couldn't be read landing on a model it runs: no change
    expect(m.noteReportedModel(s.id, { ...reported({ model: "claude-opus-4-7" }, at), chosen: chose("opusplan") })).toBe(false);
    expect(m.noteReportedModel(s.id, { ...reported({ model: "claude-sonnet-4-5" }, at), chosen: chose("claude-sonnet-4-5", false) })).toBe(false);
    expect(modelOf(s.id)).toBe("opusplan");
    // `/model sonnet`: named, so exactly that
    expect(m.noteReportedModel(s.id, { ...reported({ model: "claude-sonnet-4-5" }, at), chosen: chose("claude-sonnet-4-5") })).toBe(true);
    expect(modelOf(s.id)).toBe("claude-sonnet-4-5");
    // and `/model opusplan` from another model is kept as the alias
    expect(m.noteReportedModel(s.id, { ...reported({ model: "claude-opus-4-7" }, at), chosen: chose("opusplan") })).toBe(true);
    expect(modelOf(s.id)).toBe("opusplan");
  });

  it("reads what a pane's agent runs at each turn's end and as its context meter shows another model, its launch's first report once, and takes the model a starting Claude names as that first", async () => {
    const { m } = await setup();
    const modelOf = (id: string) => m.list().find((x) => x.id === id)?.model;
    const asked: boolean[] = [];
    let report: LaunchModels | null = null;
    m.launchModels = (_s, o) => (asked.push(o.first), report);
    const d = await m.create(pane());
    const finish = (id: string, conv: string) => m.statusFromHook({ paneId: id, conversationId: conv, agent: "claude", status: "idle", finished: true });
    m.statusFromHook({ paneId: d.id, conversationId: "conv-d", agent: "claude", status: "idle", started: true });
    report = reported({ model: "claude-opus-4-7" }, d.createdAt + 1, { model: "claude-opus-4-7" });
    finish(d.id, "conv-d");
    report = { ...reported({ model: "claude-haiku-4-5" }, d.createdAt + 9), chosen: chose("claude-haiku-4-5") };
    expect(modelOf(d.id)).toBeUndefined();
    finish(d.id, "conv-d");
    expect(asked).toEqual([true, false]);
    expect(modelOf(d.id)).toBe("claude-haiku-4-5");
    // the meter: its files are read for a model it shows that's another line, once each
    asked.length = 0;
    m.noteMeterModel(d.id, "claude-haiku-4-5", d.createdAt + 10);
    expect(asked).toEqual([]);
    report = { ...reported({ model: "claude-sonnet-4-5" }, d.createdAt + 11), chosen: chose("claude-sonnet-4-5") };
    m.noteMeterModel(d.id, "claude-sonnet-4-5", d.createdAt + 11);
    m.noteMeterModel(d.id, "claude-sonnet-4-5", d.createdAt + 12);
    expect(asked).toEqual([false]);
    expect(modelOf(d.id)).toBe("claude-sonnet-4-5");
    // a /model typed before its first reply: its first reply is already the new model, its start named the default
    const s = await m.create(pane());
    m.statusFromHook({ paneId: s.id, conversationId: "conv-s", agent: "claude", status: "idle", started: true, model: "claude-opus-4-7", at: Math.floor(Date.now() / 1000) });
    asked.length = 0;
    report = { ...reported({ model: "claude-opus-4-7[1m]" }, s.createdAt + 5, { model: "claude-opus-4-7[1m]" }), chosen: chose("claude-opus-4-7[1m]") };
    finish(s.id, "conv-s");
    expect(asked).toEqual([false]);
    expect(modelOf(s.id)).toBeUndefined(); // its default's line
    report = { ...reported({ model: "claude-sonnet-4-5" }, s.createdAt + 5, { model: "claude-sonnet-4-5" }), chosen: chose("claude-sonnet-4-5") };
    finish(s.id, "conv-s");
    expect(modelOf(s.id)).toBe("claude-sonnet-4-5");
    // what fails to read is logged, and the record kept as it was
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    m.launchModels = () => {
      throw new Error("EACCES: the transcript");
    };
    finish(s.id, "conv-s");
    expect(String(warn.mock.calls[0][0])).toContain(`${s.id}: couldn't read which model its agent reports running`);
    expect(modelOf(s.id)).toBe("claude-sonnet-4-5");
  });

  it("reopens a closed session with what a /model in its last launch set, not what Claude fell back to by itself", async () => {
    const { m } = await setup();
    let report: LaunchModels | null = null;
    m.launchModels = () => report;
    const reopen = async (r: (createdAt: number) => LaunchModels) => {
      const x = await m.create(pane({ model: "opus" }));
      m.kill(x.id, false);
      report = r(x.createdAt);
      await m.relaunch(x.id);
      return last();
    };
    expect(await reopen((t) => ({ ...reported({ model: "claude-sonnet-4-5" }, t + 10, { model: "claude-opus-4-7" }), chosen: chose("claude-sonnet-4-5") }))).toContain("'--model' 'claude-sonnet-4-5'");
    // a fallback, a cancelled picker (no switch), and one from before its last launch: its record's
    expect(await reopen((t) => ({ ...reported({ model: "claude-sonnet-4-5" }, t + 10, { model: "claude-opus-4-7" }), chosen: null }))).toContain("'--model' 'opus'");
    expect(await reopen((t) => ({ ...reported({ model: "claude-sonnet-4-5" }, t - 10), chosen: chose("claude-sonnet-4-5") }))).toContain("'--model' 'opus'");
  });

  it("reopens a record with no model or effort of its own with what its agent ran last when that's not what its launch first ran", async () => {
    const { m } = await setup();
    let report: LaunchModels | null = null;
    m.launchModels = () => report;
    const reopen = async (o: Partial<NewSessionRequest>, r: (createdAt: number) => LaunchModels) => {
      const x = await m.create(pane(o));
      m.kill(x.id, false);
      report = r(x.createdAt);
      await m.relaunch(x.id);
      return last();
    };
    // Claude: a /model to another model, one to its default's own line, a change with no /model, and a /model with its
    // first report out of reach
    const switched = (model: string, first: string | null) => (t: number) => ({ ...reported({ model }, t + 9, first ? { model: first } : null), chosen: chose(model) });
    expect(await reopen({}, switched("claude-sonnet-4-5", "claude-opus-4-7"))).toContain("'--model' 'claude-sonnet-4-5'");
    expect(await reopen({}, switched("claude-opus-4-7[1m]", "claude-opus-4-7"))).not.toContain("--model");
    expect(await reopen({}, (t) => reported({ model: "claude-sonnet-4-5" }, t + 9, { model: "claude-opus-4-7" }))).not.toContain("--model");
    expect(await reopen({}, switched("claude-sonnet-4-5", null))).toContain("'--model' 'claude-sonnet-4-5'");
    // Codex: its reasoning effort alone, its model alone, and an effort a launch can't be given
    const codex = { agent: "codex" as const };
    const effort = await reopen(codex, (t) => reported({ model: "gpt-5.1-codex", effort: "high" }, t + 9, { model: "gpt-5.1-codex", effort: "medium" }));
    expect(effort).toContain('model_reasoning_effort="high"');
    expect(effort).not.toContain("--model");
    const model = await reopen(codex, (t) => reported({ model: "gpt-5.2-codex", effort: "medium" }, t + 9, { model: "gpt-5.1-codex", effort: "medium" }));
    expect(model).toContain("'--model' 'gpt-5.2-codex'");
    expect(model).not.toContain("model_reasoning_effort");
    expect(await reopen(codex, (t) => reported({ model: "gpt-5.1-codex", effort: "minimal" }, t + 9, { model: "gpt-5.1-codex", effort: "medium" }))).not.toContain("model_reasoning_effort");
  });

  it("reads a closed record's files further back (its launch's first report, Claude's /model) only when what's within reach shows a change", async () => {
    const { m } = await setup();
    const asked: boolean[] = [];
    let near: LaunchModels | null = null;
    let far: LaunchModels | null = null;
    m.launchModels = (_s, o) => (asked.push(o.first), o.first ? far : near);
    const closed = async (o: Partial<NewSessionRequest> = {}) => {
      const x = await m.create(pane(o));
      m.kill(x.id, false);
      asked.length = 0;
      return x;
    };
    // no change within reach: a /model from before it was followed by a turn's end, which kept it
    let x = await closed();
    near = reported({ model: "claude-opus-4-7" }, x.createdAt + 9, null, { model: "claude-opus-4-7" });
    await m.relaunch(x.id);
    expect(asked).toEqual([false]);
    expect(last()).not.toContain("--model");
    // a /model shown: its launch's first decides
    x = await closed();
    near = { ...reported({ model: "claude-sonnet-4-5" }, x.createdAt + 9, null, { model: "claude-opus-4-7" }), chosen: chose("claude-sonnet-4-5") };
    far = { ...reported({ model: "claude-sonnet-4-5" }, x.createdAt + 9, { model: "claude-opus-4-7" }), chosen: chose("claude-sonnet-4-5") };
    await m.relaunch(x.id);
    expect(asked).toEqual([false, true]);
    expect(last()).toContain("'--model' 'claude-sonnet-4-5'");
    // it started on that model, and switched away and back: no change
    x = await closed();
    far = { ...reported({ model: "claude-sonnet-4-5" }, x.createdAt + 9, { model: "claude-sonnet-4-5" }), chosen: chose("claude-sonnet-4-5") };
    await m.relaunch(x.id);
    expect(asked).toEqual([false, true]);
    expect(last()).not.toContain("--model");
    // a record's model, another shown with no /model within reach: further back finds the /model, or that there's none
    x = await closed({ model: "opus" });
    near = reported({ model: "claude-sonnet-4-5" }, x.createdAt + 9, null, { model: "claude-sonnet-4-5" });
    far = { ...reported({ model: "claude-sonnet-4-5" }, x.createdAt + 9, { model: "claude-opus-4-7" }), chosen: chose("claude-sonnet-4-5") };
    await m.relaunch(x.id);
    expect(asked).toEqual([false, true]);
    expect(last()).toContain("'--model' 'claude-sonnet-4-5'");
    x = await closed({ model: "opus" });
    near = reported({ model: "claude-sonnet-4-5" }, x.createdAt + 9, null, { model: "claude-sonnet-4-5" });
    far = { ...reported({ model: "claude-sonnet-4-5" }, x.createdAt + 9, { model: "claude-opus-4-7" }), chosen: null };
    await m.relaunch(x.id);
    expect(last()).toContain("'--model' 'opus'");
    // an opusplan record running Sonnet shows no change: nothing more is read
    x = await closed({ model: "opusplan" });
    near = reported({ model: "claude-sonnet-4-5" }, x.createdAt + 9, null, { model: "claude-sonnet-4-5" });
    await m.relaunch(x.id);
    expect(asked).toEqual([false]);
    expect(last()).toContain("'--model' 'opusplan'");
  });

  it("keeps a /model typed in a Claude pane, read from its transcript, and leaves a fallback with none alone", async () => {
    const { m, store } = await setup();
    m.launchModels = (s, o) => readLaunchModels(s, o);
    const s = await m.create(pane({ model: "opus" }));
    const conv = "7c1d2e3f-4a5b-4c6d-8e7f-9a0b1c2d3e4f";
    const file = path.join(tempDir("projects"), `${conv}.jsonl`);
    const iso = (ms: number) => new Date(ms).toISOString();
    const reply = (at: number, model: string) => JSON.stringify({ type: "assistant", isSidechain: false, message: { model, role: "assistant", content: [] }, timestamp: iso(at) });
    const lines = [reply(s.createdAt + 1_000, "claude-opus-4-7"), reply(s.createdAt + 2_000, "claude-sonnet-4-5")];
    fs.writeFileSync(file, lines.join("\n") + "\n");
    const finish = () => m.statusFromHook({ paneId: s.id, conversationId: conv, agent: "claude", status: "idle", finished: true, transcriptPath: file });
    finish();
    expect(store.state.sessions.find((x) => x.id === s.id)?.model).toBe("opus"); // Claude's own fallback
    // a cancelled picker sets nothing, whatever runs after it
    lines.push(
      JSON.stringify({ type: "system", subtype: "local_command", content: "<local-command-stdout>Kept model as `Sonnet 4.5`</local-command-stdout>", timestamp: iso(s.createdAt + 3_000) }),
      reply(s.createdAt + 3_500, "claude-haiku-4-5")
    );
    fs.writeFileSync(file, lines.join("\n") + "\n");
    finish();
    expect(store.state.sessions.find((x) => x.id === s.id)?.model).toBe("opus");
    lines.push(
      JSON.stringify({ type: "user", message: { role: "user", content: "<command-name>/model</command-name>\n<command-message>model</command-message>\n<command-args>sonnet</command-args>" }, timestamp: iso(s.createdAt + 4_000) }),
      JSON.stringify({ type: "user", message: { role: "user", content: "<local-command-stdout>Set model to `Sonnet 4.5` for this session only</local-command-stdout>" }, timestamp: iso(s.createdAt + 4_001) }),
      reply(s.createdAt + 5_000, "claude-sonnet-4-5")
    );
    fs.writeFileSync(file, lines.join("\n") + "\n");
    finish();
    expect(store.state.sessions.find((x) => x.id === s.id)?.model).toBe("claude-sonnet-4-5");
  });

  it("keeps a Codex session's /model and reasoning effort, read from its rollout, for its next launch: at a turn's end, or as it reopens", async () => {
    const { m, store } = await setup();
    m.launchModels = (s, o) => readLaunchModels(s, o);
    const turn = (at: number, model: string, effort: string) => JSON.stringify({ timestamp: new Date(at).toISOString(), type: "turn_context", payload: { cwd: "/w", model, effort } });
    const rollout = (id: string, lines: string[]) => {
      const dir = path.join(os.homedir(), ".codex", "sessions", "2026", "10", "12");
      fs.mkdirSync(dir, { recursive: true });
      const file = path.join(dir, `rollout-2026-10-12T09-00-00-${id}.jsonl`);
      fs.writeFileSync(file, lines.join("\n") + "\n");
      return file;
    };
    const s = await m.create(pane({ agent: "codex", model: "gpt-5.1-codex", effort: "medium" }));
    const sId = "0199a1b2-c3d4-7e5f-8a9b-0c1d2e3f4a5b";
    const file = rollout(sId, [turn(s.createdAt + 1_000, "gpt-5.1-codex", "medium"), turn(s.createdAt + 2_000, "gpt-5.1-codex-max", "xhigh")]);
    m.statusFromHook({ paneId: s.id, conversationId: sId, agent: "codex", status: "idle", started: true, transcriptPath: file });
    m.statusFromHook({ paneId: s.id, conversationId: sId, agent: "codex", status: "idle", finished: true, transcriptPath: file });
    expect(store.state.sessions.find((x) => x.id === s.id)).toMatchObject({ model: "gpt-5.1-codex-max", effort: "xhigh" });
    m.kill(s.id, false);
    await m.relaunch(s.id);
    expect(last()).toContain(`'resume' '${sId}'`);
    expect(last()).toContain("'--model' 'gpt-5.1-codex-max'");
    expect(last()).toContain('model_reasoning_effort="xhigh"');
    // one closed before a turn's end saw its /model: its Reopen reads its rollout
    const t = await m.create(pane({ agent: "codex", model: "gpt-5.1-codex", effort: "medium" }));
    const tId = "0199a1b2-c3d4-7e5f-8a9b-0c1d2e3f4a6c";
    m.statusFromHook({ paneId: t.id, conversationId: tId, agent: "codex", status: "idle", started: true });
    m.kill(t.id, false);
    rollout(tId, [turn(t.createdAt + 1_000, "gpt-5.1-codex", "medium"), turn(t.createdAt + 2_000, "gpt-5.1-codex", "high")]);
    await m.relaunch(t.id);
    expect(last()).toContain("'--model' 'gpt-5.1-codex'");
    expect(last()).toContain('model_reasoning_effort="high"');
  });

  it("tells a launch's alias from another line by its name", () => {
    expect(sameModelLine("opus", "claude-opus-4-7[1m]")).toBe(true);
    expect(sameModelLine("claude-opus-4-7", "claude-opus-4-7[1m]")).toBe(true);
    expect(sameModelLine("opus", "claude-sonnet-4-5")).toBe(false);
    expect(sameModelLine("claude-opus-4-7", "claude-opus-4-5")).toBe(false);
    expect(sameModelLine("gpt-5.1-codex", "gpt-5.1-codex")).toBe(true);
    // an alias covering several lines is each of them, unless a /model named exactly what it set
    expect(sameModelLine("opusplan", "claude-opus-4-7[1m]")).toBe(true);
    expect(sameModelLine("opusplan", "claude-sonnet-4-5")).toBe(true);
    expect(sameModelLine("opusplan", "claude-haiku-4-5")).toBe(false);
    expect(sameModelLine("opusplan", "claude-sonnet-4-5", false)).toBe(false);
    expect(sameModelLine("opus", "opusplan")).toBe(false);
  });
});

describe("inserting a step", () => {
  it("puts it between two: A→B becomes A→new→B, the wire into B keeping its id and settings, A→new a plain handoff", async () => {
    const { m, wires, edits } = await setup();
    const a = await m.create(pane({ title: "Builder", taskGroup: "5200", model: "opus", effort: "high" }));
    const b = step(m, "Verifier");
    const ab = made(wires.add(a.id, b.id, "handoff", { template: "Check: {summary}", gate: "ask" }));
    const r = await edits.insertStep({ after: a.id, before: b.id, title: "Coder" });
    expect(r.info).toMatchObject({ title: "Coder", agent: "claude", model: "opus", effort: "high", taskGroup: "5200", planned: { worktree: false } });
    const links = wires.get().book!.links;
    expect(links[ab]).toMatchObject({ from: r.info.id, to: b.id, template: "Check: {summary}" });
    const into = r.wires.find((w) => w !== ab)!;
    expect(links[into]).toMatchObject({ from: a.id, to: r.info.id, type: "handoff", when: "finished", gate: "ask" });
    expect(links[into].template).toBeUndefined();
    expect(r.wires).toEqual([into, ab]);
  });

  it("puts it after the last step and ahead of the first", async () => {
    const { m, wires, edits } = await setup();
    const a = step(m, "First", { agent: "codex", model: "gpt-5.1-codex" });
    const after = await edits.insertStep({ after: a.id, title: "Next" });
    expect(after.info).toMatchObject({ agent: "codex", model: "gpt-5.1-codex" });
    expect(wires.get().book!.links[after.wires[0]]).toMatchObject({ from: a.id, to: after.info.id });
    const before = await edits.insertStep({ before: a.id, title: "Earlier", agent: "claude", prompt: "read the ticket" });
    // another agent than its neighbour's starts at its own defaults
    expect(before.info.model).toBeUndefined();
    expect(before.info.planned!.prompt).toBe("read the ticket");
    expect(wires.get().book!.links[before.wires[0]]).toMatchObject({ from: before.info.id, to: a.id });
  });

  it("is refused before anything is made with no handoff between the two, or an unknown model", async () => {
    const { m, edits } = await setup();
    const a = step(m, "A");
    const b = step(m, "B");
    const count = m.planned().length;
    await expect(edits.insertStep({ after: a.id, before: b.id, title: "X" })).rejects.toThrow(/no handoff from “A” to “B”/);
    await expect(edits.insertStep({ after: a.id, title: "X", model: "gpt-9" })).rejects.toThrow(/doesn't offer/);
    await expect(edits.insertStep({ title: "X" })).rejects.toThrow(/Say where the step goes/);
    expect(m.planned().length).toBe(count);
  });

  it("is refused before anything is made while a message waits on the handoff it would take, which stays waiting", async () => {
    const { m, wires, edits, landscape, forgot } = await setup();
    const a = await m.create(pane({ title: "A", taskGroup: "5200" }));
    const b = step(m, "B");
    const ab = made(wires.add(a.id, b.id, "handoff"));
    const w = wires.get().book!.links[ab];
    landscape.editWires((book) => ({ book: { ...book, links: { ...book.links, [ab]: { ...w, pending: { id: "p1", body: "built it", at: Date.now(), flags: [] } } } } }));
    const planStep = vi.spyOn(m, "planStep");
    await expect(edits.insertStep({ after: a.id, before: b.id, title: "X" })).rejects.toThrow("A message is waiting on the handoff from “A” to “B” now, and putting a step in between would let it go: send it first");
    expect(planStep).not.toHaveBeenCalled();
    expect(forgot).toEqual([]);
    expect(m.planned().map((s) => s.title)).toEqual(["B"]);
    expect(wires.get().book!.links[ab]).toMatchObject({ from: a.id, to: b.id, pending: { id: "p1", body: "built it" } });
  });

  it("takes the step back, and the wire into B back to A, when a wire is refused once it's made", async () => {
    const { m, wires, edits, forgot } = await setup();
    const a = await m.create(pane({ title: "A", taskGroup: "5200" }));
    const b = step(m, "B");
    const ab = made(wires.add(a.id, b.id, "handoff"));
    const add = wires.add.bind(wires);
    vi.spyOn(wires, "add").mockImplementation((from, to, type, s) => (from === a.id ? { refused: "nope, not now." } : add(from, to, type, s)));
    await expect(edits.insertStep({ after: a.id, before: b.id, title: "X" })).rejects.toThrow("“A” couldn't hand off to “X”: nope, not now.");
    expect(wires.get().book!.links[ab]).toMatchObject({ from: a.id, to: b.id });
    expect(forgot).toHaveLength(1);
    expect(m.planned().map((s) => s.title)).toEqual(["B"]);
  });
});

describe("a not-started step's repo", () => {
  it("sets its repo and worktree in its record, where it starts from, and puts it back to none", async () => {
    const { m, edits } = await setup();
    const repo = tempDir("backoffice");
    const s = step(m, "Security review");
    expect(await edits.editStep(s.id, { repoPath: repo, worktree: true })).toMatchObject({ repoPath: repo, cwd: repo, kind: "work", planned: { worktree: true } });
    // another repo alone keeps how it works there
    const infra = tempDir("infra");
    expect(await edits.editStep(s.id, { repoPath: infra })).toMatchObject({ repoPath: infra, cwd: infra, planned: { worktree: true } });
    expect(await edits.editStep(s.id, { repoPath: null })).toMatchObject({ repoPath: null, cwd: os.homedir(), kind: "assistant", planned: { worktree: false } });
  });

  it("refuses a step that has started, a repo that isn't there, a worktree with no repo, and a step working in another's folder, changing nothing", async () => {
    const { m, edits, store } = await setup();
    const repo = tempDir("backoffice");
    const run = await m.create(pane());
    await expect(edits.editStep(run.id, { repoPath: repo })).rejects.toThrow("It has started: only a step that hasn't started yet is edited");
    const s = step(m, "Docs");
    const shares = m.planStep({ title: "Reviewer", agent: "claude", repoPath: null, worktree: false, taskGroup: "5200", sharesWith: s.id });
    const before = JSON.stringify(store.state.sessions);
    await expect(edits.editStep(s.id, { repoPath: path.join(repo, "nope") })).rejects.toThrow(/nope isn't there/);
    await expect(edits.editStep(s.id, { worktree: true })).rejects.toThrow("A worktree needs a repo");
    await expect(edits.editStep(s.id, { repoPath: 7 })).rejects.toThrow(/a folder's path/);
    await expect(edits.editStep(shares.id, { repoPath: repo })).rejects.toThrow(/works in another session's folder/);
    expect(JSON.stringify(store.state.sessions)).toBe(before);
  });
});

describe("a draft applied at once", () => {
  /** Builder (running) → Verifier (not started, in a backoffice worktree) → Docs (not started, no repo), Builder's context link to Docs, and a closed session. */
  async function pipeline() {
    const s = await setup();
    const repo = tempDir("backoffice");
    const a = await s.m.create(pane({ title: "Builder", taskGroup: "5200" }));
    const b = step(s.m, "Verifier", { repoPath: repo, worktree: true });
    const c = step(s.m, "Docs");
    const old = await s.m.create(pane({ title: "Old", taskGroup: "5200", model: "opus" }));
    s.m.kill(old.id, false);
    const ab = made(s.wires.add(a.id, b.id, "handoff", { template: "Check: {summary}" }));
    const bc = made(s.wires.add(b.id, c.id, "handoff"));
    const ac = made(s.wires.add(a.id, c.id, "context"));
    const specs = () => s.m.planned().map((x) => [x.id, specOfStep(x)]);
    const modelOf = (id: string) => s.m.resumable().find((x) => x.id === id)?.model;
    return { ...s, repo, a, b, c, old, ab, bc, ac, specs, modelOf, bytes: () => fs.readFileSync(s.file, "utf8") };
  }
  type P = Awaited<ReturnType<typeof pipeline>>;
  const draft = (p: P): DraftOp[] => [
    { kind: "insertStep", key: "new:sec", after: p.a.id, before: p.b.id, title: "Security review" },
    { kind: "editStep", step: "new:sec", edit: { prompt: "check the auth", permissionMode: "plan" } },
    { kind: "editStep", step: p.c.id, edit: { repoPath: p.repo, worktree: true } },
    { kind: "setModel", step: p.old.id, change: { model: "sonnet" } },
    { kind: "addWire", key: "new:fb", from: p.c.id, to: p.b.id, type: "feedback" },
    { kind: "repoint", wire: p.ac, to: "new:sec" },
    { kind: "removeWire", wire: p.bc },
  ];
  const apply = async (p: P, ops: DraftOp[]) => {
    const r = await p.edits.applyDraft("pipe-1", ops, (await p.edits.check(ops)).seen);
    if (!("applied" in r)) throw new Error(r.refused);
    return r;
  };

  it("makes every change as a single edit makes it, a new step's key read as the step it adds, with one History entry", async () => {
    const p = await pipeline();
    const ops = draft(p);
    const checked = await p.edits.check(ops);
    expect(checked.health.problems.filter((x) => x.blocks)).toEqual([]);
    const r = await p.edits.applyDraft("pipe-1", ops, checked.seen);
    if (!("applied" in r)) throw new Error(r.refused);
    expect(r.note).toBeNull();
    expect(r.applied.lines).toEqual(checked.diff.map(({ sign, text }) => ({ sign, text })));
    const sec = p.m.planned().find((s) => s.title === "Security review")!;
    // its permission mode and prompt through editPlanned
    expect(sec).toMatchObject({ permissionMode: "plan", planned: { prompt: "check the auth" } });
    const links = p.wires.get().book!.links;
    expect(links[p.ab]).toMatchObject({ from: sec.id, to: p.b.id, template: "Check: {summary}" });
    expect(Object.values(links).filter((w) => w.from === p.a.id && w.to === sec.id).map((w) => w.type).sort()).toEqual(["context", "handoff"]);
    expect(links[p.ac]).toMatchObject({ from: p.a.id, to: sec.id, type: "context" });
    expect(links[p.bc]).toBeUndefined();
    expect(Object.values(links).some((w) => w.type === "feedback" && w.from === p.c.id && w.to === p.b.id)).toBe(true);
    expect(p.m.planned().find((s) => s.id === p.c.id)).toMatchObject({ repoPath: p.repo, cwd: p.repo, planned: { worktree: true } });
    expect(p.modelOf(p.old.id)).toBe("sonnet");
    expect(p.edits.historyOf("pipe-1")).toEqual([{ token: r.applied.token, at: r.applied.at, lines: r.applied.lines, undoRefused: null }]);
    expect(p.edits.historyOf("pipe-2")).toEqual([]);
  });

  it("takes every change back when one fails midway, the wire book byte for byte as it was, and says which failed", async () => {
    const p = await pipeline();
    // a repo that isn't there passes the check (it reads no disk) and fails as it's made, last
    const ops: DraftOp[] = [...draft(p), { kind: "editStep", step: p.b.id, edit: { repoPath: "/nowhere/at-all" } }];
    const bytes = p.bytes();
    const specs = p.specs();
    const r = await p.edits.applyDraft("pipe-1", ops, (await p.edits.check(ops)).seen);
    expect(r).toMatchObject({ failed: { op: 7, why: "/nowhere/at-all isn't there" } });
    expect("refused" in r && r.refused).toMatch(/^Change 8 of 8 \(“Verifier” works in a worktree of at-all instead of a worktree of backoffice-\w+\) couldn't be made: \/nowhere\/at-all isn't there\. The changes before it were taken back, so nothing was applied\.$/);
    expect("left" in r && r.left).toBe(false);
    expect(p.bytes()).toBe(bytes);
    expect(p.specs()).toEqual(specs);
    expect(p.modelOf(p.old.id)).toBe("opus");
    expect(p.forgot).toHaveLength(1);
    expect(p.edits.historyOf("pipe-1")).toEqual([]);
    // the moves and the removal it took back leave nothing for the wires' own Undo to offer
    expect([p.wires.repointUndoable(p.ab), p.wires.repointUndoable(p.ac), p.wires.restorable(p.bc)]).toEqual([false, false, false]);
  });

  it("puts a whole Apply back with its one Undo, byte for byte, and only once", async () => {
    const p = await pipeline();
    const bytes = p.bytes();
    const specs = p.specs();
    const r = await apply(p, draft(p));
    expect(p.bytes()).not.toBe(bytes);
    expect(await p.edits.undoApply("pipe-1", r.applied.token)).toEqual({ undone: r.applied.token, left: [] });
    expect(p.bytes()).toBe(bytes);
    expect(p.specs()).toEqual(specs);
    expect(p.modelOf(p.old.id)).toBe("opus");
    expect(p.edits.historyOf("pipe-1")).toEqual([]);
    expect(await p.edits.undoApply("pipe-1", r.applied.token)).toEqual({ refused: "That Apply can't be undone any more." });
  });

  it("refuses an Undo, changing nothing, once what it would put back has changed since", async () => {
    const p = await pipeline();
    const { applied } = await apply(p, draft(p));
    const sec = p.m.planned().find((s) => s.title === "Security review")!;
    await p.edits.editStep(sec.id, { title: "Security review two" });
    let bytes = p.bytes();
    expect(await p.edits.undoApply("pipe-1", applied.token)).toEqual({ refused: "It can't be undone: “Security review two” has started or been edited since." });
    expect(p.edits.historyOf("pipe-1")[0].undoRefused).toBe("“Security review two” has started or been edited since");
    expect(p.bytes()).toBe(bytes);
    // a wire made to the step it inserted since: its Undo won't forget that wire with the step
    await p.edits.editStep(sec.id, { title: "Security review" });
    made(p.wires.add(sec.id, p.c.id, "context"));
    bytes = p.bytes();
    expect(await p.edits.undoApply("pipe-1", applied.token)).toEqual({ refused: "It can't be undone: “Security review” has wires made since: take them away first, or forget it from its menu." });
    expect(p.bytes()).toBe(bytes);
  });

  it("keeps what an Undo couldn't put back in History, said, for its Undo to finish later", async () => {
    const p = await pipeline();
    const { applied } = await apply(p, draft(p));
    // a handoff back from Docs to Verifier since: Verifier → Docs, which the Apply removed, would make a loop
    const loop = made(p.wires.add(p.c.id, p.b.id, "handoff"));
    const r = await p.edits.undoApply("pipe-1", applied.token);
    expect(r).toEqual({ undone: applied.token, left: ["the wire “Verifier” → “Docs” stays removed (That would make a cycle of handoffs: a loop needs a feedback wire, so its rounds can stop it.)"] });
    expect(p.m.planned().some((s) => s.title === "Security review")).toBe(false);
    expect(p.logged.some((l) => l.includes("an applied change couldn't be put back"))).toBe(true);
    expect(p.edits.historyOf("pipe-1")).toEqual([{ token: applied.token, at: applied.at, lines: applied.lines, undoRefused: null }]);
    p.wires.remove(loop);
    expect(await p.edits.undoApply("pipe-1", applied.token)).toEqual({ undone: applied.token, left: [] });
    expect(p.wires.get().book!.links[p.bc]).toMatchObject({ from: p.b.id, to: p.c.id });
    expect(p.edits.historyOf("pipe-1")).toEqual([]);
  });

  it("refuses a draft whose pipeline changed since its check, or that its check finds blocked, changing nothing", async () => {
    const p = await pipeline();
    const ops = draft(p);
    const checked = await p.edits.check(ops);
    made(p.wires.add(p.c.id, p.a.id, "context"));
    const bytes = p.bytes();
    const count = p.m.planned().length;
    expect(await p.edits.applyDraft("pipe-1", ops, checked.seen)).toEqual({ refused: CHANGED_SINCE, changed: true });
    // a message waiting on Builder → Verifier now: putting a step in between would let it go
    const w = p.wires.get().book!.links[p.ab];
    p.landscape.editWires((book) => ({ book: { ...book, links: { ...book.links, [p.ab]: { ...w, pending: { id: "p1", body: "built it", at: Date.now(), flags: [] } } } } }));
    const again = await p.edits.check(ops);
    expect(again.health.problems).toContainEqual(expect.objectContaining({ check: "lost", blocks: true, fix: { kind: "sendFirst", wire: p.ab, label: "Send it first" } }));
    const r = await p.edits.applyDraft("pipe-1", ops, again.seen);
    expect(r).toMatchObject({ refused: expect.stringMatching(/^One thing to fix before Apply: The message waiting on Builder → Verifier would be lost/), health: again.health });
    expect(p.m.planned()).toHaveLength(count);
    expect(p.wires.get().book!.links[p.ab].pending?.body).toBe("built it");
    expect(await p.edits.applyDraft("pipe-1", ops, undefined)).toEqual({ refused: "Check the draft first: Apply takes the fingerprint its check gave." });
    expect(await p.edits.applyDraft("pipe-1", [], again.seen)).toEqual({ refused: "There's nothing to apply." });
    await expect(p.edits.applyDraft("pipe-1", [{ kind: "explode" }], again.seen)).rejects.toThrow(/^Change 1: it isn't a change/);
    await expect(p.edits.check([{ kind: "editStep", step: p.c.id, edit: { colour: "red" } }])).rejects.toThrow(/Change 1: A step has no "colour" to edit/);
    await expect(p.edits.applyDraft("", ops, again.seen)).rejects.toThrow("Say which pipeline");
    expect(p.bytes()).not.toBe(bytes); // only the pending written above
  });

  it("refuses a started step's repo change in a draft, at its check and at Apply", async () => {
    const p = await pipeline();
    const ops: DraftOp[] = [{ kind: "editStep", step: p.a.id, edit: { repoPath: p.repo } }];
    const checked = await p.edits.check(ops);
    expect(checked.health.problems).toEqual([{ check: "rules", op: 0, text: "“Builder” has started, so its spec can't change.", blocks: true, fix: { kind: "revert", op: 0, label: "Revert" } }]);
    expect(await p.edits.applyDraft("pipe-1", ops, checked.seen)).toMatchObject({ refused: "One thing to fix before Apply: “Builder” has started, so its spec can't change." });
    expect(p.m.list().find((s) => s.id === p.a.id)?.repoPath).toBeNull();
  });

  it("applies a health fix: a step it inserts with no repo takes its nearest neighbour's, as Use backoffice offers", async () => {
    const p = await pipeline();
    const ops: DraftOp[] = [{ kind: "insertStep", key: "new:sec", after: p.a.id, before: p.b.id, title: "Security review" }];
    const first = await p.edits.check(ops);
    const fix = first.health.problems.find((x) => x.fix?.kind === "setRepo" && x.fix.step === "new:sec")!.fix as DraftFix;
    expect(fix).toEqual({ kind: "setRepo", step: "new:sec", repo: p.repo, worktree: true, label: `Use ${path.basename(p.repo)}` });
    const fixed = withFix(ops, fix);
    const checked = await p.edits.check(fixed);
    expect(checked.health.problems.map((x) => x.text)).toEqual(["“Docs” has no repo, so it would start in your home folder."]);
    await apply(p, fixed);
    expect(p.m.planned().find((s) => s.title === "Security review")).toMatchObject({ repoPath: p.repo, planned: { worktree: true } });
  });

  it("leaves the wires it added nothing for the wires' own Undo to restore, rolled back or undone", async () => {
    const p = await pipeline();
    const add = p.wires.add.bind(p.wires);
    const added: string[] = [];
    vi.spyOn(p.wires, "add").mockImplementation((...a) => {
      const r = add(...a);
      if (!("refused" in r)) added.push(r.id!);
      return r;
    });
    // rolled back: the repo that isn't there fails last, after the feedback wire is added
    const failing: DraftOp[] = [...draft(p), { kind: "editStep", step: p.b.id, edit: { repoPath: "/nowhere/at-all" } }];
    expect(await p.edits.applyDraft("pipe-1", failing, (await p.edits.check(failing)).seen)).toMatchObject({ failed: { op: 7 } });
    expect(added.length).toBeGreaterThan(0);
    expect(added.map((id) => p.wires.restorable(id))).toEqual(added.map(() => false));
    // undone
    added.length = 0;
    const { applied } = await apply(p, draft(p));
    expect(await p.edits.undoApply("pipe-1", applied.token)).toEqual({ undone: applied.token, left: [] });
    expect(added.length).toBeGreaterThan(0);
    expect(added.map((id) => p.wires.restorable(id))).toEqual(added.map(() => false));
  });

  it("puts a not-started step's base and ticket branch back when it undoes a change of its repo", async () => {
    const p = await pipeline();
    const infra = tempDir("infra");
    const t = step(p.m, "Ticket work", { repoPath: p.repo, worktree: true, base: "release/2", ticketId: "5200", ticketBranch: true });
    expect(t.planned).toMatchObject({ base: "release/2", ticketBranch: true });
    const { applied } = await apply(p, [{ kind: "editStep", step: t.id, edit: { repoPath: infra, worktree: false } }]);
    const moved = p.m.planned().find((s) => s.id === t.id)!;
    expect(moved).toMatchObject({ repoPath: infra, planned: { worktree: false } });
    expect(moved.planned!.base).toBeUndefined();
    expect(moved.planned!.ticketBranch).toBeUndefined();
    expect(await p.edits.undoApply("pipe-1", applied.token)).toEqual({ undone: applied.token, left: [] });
    expect(p.m.planned().find((s) => s.id === t.id)).toMatchObject({ repoPath: p.repo, cwd: p.repo, planned: { worktree: true, base: "release/2", ticketBranch: true } });
    // an edit that left its repo alone keeps no place, and its Undo leaves the branch settings as they are
    const titled = await apply(p, [{ kind: "editStep", step: t.id, edit: { title: "Ticket work two" } }]);
    expect(await p.edits.undoApply("pipe-1", titled.applied.token)).toEqual({ undone: titled.applied.token, left: [] });
    expect(p.m.planned().find((s) => s.id === t.id)).toMatchObject({ title: "Ticket work", planned: { base: "release/2", ticketBranch: true } });
  });

  it("runs one Apply or Undo at a time", async () => {
    const p = await pipeline();
    const ops = draft(p);
    const { seen } = await p.edits.check(ops);
    const first = p.edits.applyDraft("pipe-1", ops, seen);
    expect(await p.edits.applyDraft("pipe-1", ops, seen)).toEqual({ refused: "Another Apply or Undo is under way: try again once it's done." });
    expect(await first).toMatchObject({ applied: { undoRefused: null } });
  });
});

describe("a draft's History kept in pipeline-runs.json", () => {
  it("checks, applies, lists and undoes through the pipelines IPC calls, History read back after a restart", async () => {
    const s = await setup();
    const a = await s.m.create(pane({ title: "Builder", taskGroup: "5200" }));
    const b = step(s.m, "Verifier");
    made(s.wires.add(a.id, b.id, "handoff"));
    const runsFile = path.join(tempDir("runs"), "pipeline-runs.json");
    const runs = s.runsAt(runsFile);
    const handlers = new Map<string, (...a: unknown[]) => unknown>();
    registerPipelineIpc({ handle: (c, fn) => void handlers.set(c, fn), toWindow: () => {}, runs, runner: {} as never, edits: s.editsWith(runs.appliedHistory(APPLIED_MAX)) });
    const call = <T,>(channel: string, ...args: unknown[]) => Promise.resolve(handlers.get(channel)!(...args) as T);
    const [pipe] = runs.list().pipelines;
    expect(pipe).toBeDefined();

    const ops: DraftOp[] = [{ kind: "insertStep", key: "new:sec", after: a.id, before: b.id, title: "Security review" }];
    const checked = await call<DraftCheck>(PIPELINES_IPC.check, ops);
    const r = await call<DraftApplyReply>(PIPELINES_IPC.apply, pipe.id, ops, checked.seen);
    if (!("applied" in r)) throw new Error(r.refused);
    expect(r.note).toBeNull();
    expect(await call<AppliedSummary[]>(PIPELINES_IPC.history, pipe.id)).toEqual([r.applied]);
    const kept = JSON.parse(fs.readFileSync(runsFile, "utf8"));
    expect(kept.pipelines[pipe.id].applied.map((e: { token: string }) => e.token)).toEqual([r.applied.token]);

    // restarted: History is read back from the file, and its Undo puts the Apply back
    const again = s.editsWith(s.runsAt(runsFile).appliedHistory(APPLIED_MAX));
    expect(again.historyOf(pipe.id)).toEqual([r.applied]);
    expect(await again.undoApply(pipe.id, r.applied.token)).toEqual({ undone: r.applied.token, left: [] });
    expect(s.m.planned().map((x) => x.title)).toEqual(["Verifier"]);
    expect(again.historyOf(pipe.id)).toEqual([]);
    expect(s.editsWith(s.runsAt(runsFile).appliedHistory(APPLIED_MAX)).historyOf(pipe.id)).toEqual([]);
    expect(s.logged).toEqual([]);
  });

  it("keeps the newest APPLIED_MAX of a pipeline's Applies", async () => {
    const s = await setup();
    const a = await s.m.create(pane({ title: "Builder", taskGroup: "5200" }));
    const b = step(s.m, "Verifier");
    made(s.wires.add(a.id, b.id, "handoff"));
    const runsFile = path.join(tempDir("runs"), "pipeline-runs.json");
    const runs = s.runsAt(runsFile);
    const edits = s.editsWith(runs.appliedHistory(3));
    const [pipe] = runs.list().pipelines;
    const tokens: string[] = [];
    for (const title of ["one", "two", "three", "four"]) {
      const ops: DraftOp[] = [{ kind: "editStep", step: b.id, edit: { title } }];
      const r = await edits.applyDraft(pipe.id, ops, (await edits.check(ops)).seen);
      if (!("applied" in r)) throw new Error(r.refused);
      tokens.push(r.applied.token);
    }
    expect(edits.historyOf(pipe.id).map((e) => e.token)).toEqual(tokens.slice(1).reverse());
  });
});

describe("a not-started step's place (stepPlaceOf, placedStep), as main and the UI preview both make it", () => {
  const rec = (o: Partial<SessionInfo> = {}): SessionInfo =>
    ({ id: "s1", title: "Docs", ticketTitle: null, repoPath: "/code/backoffice", cwd: "/code/backoffice", kind: "work", planned: { worktree: true, base: "release/2", ticketBranch: true }, ...o }) as SessionInfo;

  it("moves its repo and worktree, its folder and kind with them; its base goes with its old repo and its ticket branch with its worktree", () => {
    expect(stepPlaceOf(rec(), { title: "x" } as never)).toBeNull();
    const infra = stepPlaceOf(rec(), { repoPath: " ~/infra " }, (p) => p.replace("~", "/home"));
    expect(infra).toEqual({ repoPath: "/home/infra", worktree: true });
    expect(placedStep(rec(), infra!, "/home")).toMatchObject({ repoPath: "/home/infra", cwd: "/home/infra", kind: "work", planned: { worktree: true, ticketBranch: true } });
    expect(placedStep(rec(), infra!, "/home").planned!.base).toBeUndefined();
    // the same repo with no worktree keeps its base, and lets its ticket branch go
    const here = placedStep(rec(), stepPlaceOf(rec(), { worktree: false })!, "/home");
    expect(here.planned).toEqual({ worktree: false, base: "release/2" });
    // none: its home folder, no worktree
    const none = placedStep(rec(), stepPlaceOf(rec(), { repoPath: null })!, "/home");
    expect(none).toMatchObject({ repoPath: null, cwd: "/home", kind: "assistant", planned: { worktree: false } });
    expect(rec().planned).toEqual({ worktree: true, base: "release/2", ticketBranch: true });
  });

  it("refuses a worktree with no repo, and a step working in another session's folder", () => {
    expect(() => stepPlaceOf(rec({ repoPath: null, planned: { worktree: false } }), { worktree: true })).toThrow("A worktree needs a repo");
    expect(() => stepPlaceOf(rec({ planned: { worktree: false, sharesWith: "s0" } }), { repoPath: "/code/infra" })).toThrow("“Docs” works in another session's folder, so its repo is that one's: it can't be given one of its own");
  });
});

describe("modelRefusal", () => {
  it("goes by the launch's shape, then what this Mac's agent offers", () => {
    expect(modelRefusal("claude", "opus", "max", CATALOG)).toBeNull();
    expect(modelRefusal("codex", undefined, "max", CATALOG)).toMatch(/Codex has no max reasoning effort/);
    expect(modelRefusal("claude", null, null, null)).toBeNull();
  });
});
