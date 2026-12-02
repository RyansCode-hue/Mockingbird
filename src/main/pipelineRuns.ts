import * as fs from "fs";
import { readJsonOrSetAside, writeFileAtomic } from "./fileOps";
import { own, put, type Landscape } from "../shared/landscape";
import {
  cappedRecord,
  cappedRecords,
  derivePipelines,
  drawnLayout,
  handoffOf,
  keptBody,
  matchPipelines,
  newRecord,
  parsePipelineRuns,
  PIPELINE_RUNS_FILE,
  pipelineView,
  storedPipelineRuns,
  withActivity,
  withHandoff,
  withLiveRefs,
  type DeliveryEvent,
  type PipelineMatch,
  type PipelineOrigin,
  type PipelineRecord,
  type PipelineRun,
  type PipelineWorldView,
  type Recovery,
  type RunOptions,
  type RunStall,
} from "../shared/pipelineRuns";
import { readAppliedEdit, type AppliedEdit, type AppliedHistory } from "../shared/pipelineDraft";
import { PIPELINE_NAME_MAX, type PipelineList, type PipelineRenamed, type PipelineSummary, type PipelineView, type RunReply } from "../shared/pipelineApi";
import type { SessionInfo, SessionStatus } from "../shared/types";
import type { GateContext, RunGrant, Wire, WireBook } from "../shared/wires";

/**
 * What pipelines are worked out from, as main has it now: the landscape and every session as the window lays them out
 * (the Assistant's layoutSessions), and the wire book with the rules' view of it. Refused, saying why, when the
 * landscape or the wires can't be read: that's never "no pipelines".
 */
export interface PipelineWorld {
  landscape: Landscape;
  /** Open panes (running or exited), teammates' room sessions after them. */
  shown: readonly SessionInfo[];
  /** Closed sessions that can be reopened, and steps not started. */
  closed: readonly SessionInfo[];
  /** Every session there is. */
  known: readonly SessionInfo[];
  book: WireBook;
  context: GateContext;
}

export interface PipelineRunsOptions {
  /** ~/.mockingbird/pipeline-runs.json. */
  file: string;
  world: () => PipelineWorld | { refused: string };
  log: (context: string, err: unknown) => void;
  /** The records changed, saved or not. */
  onChanged: () => void;
  now?: () => number;
}

interface Read {
  world: PipelineWorld;
  matches: PipelineMatch[];
  view: PipelineWorldView;
}

const NO_FILE = Symbol("no file");
const message = (err: unknown): string => (err instanceof Error ? err.message : String(err)) || "it failed without saying why";

/**
 * Pipeline records and their history (shared/pipelineRuns.ts), kept in pipeline-runs.json as plans.json and
 * wire-undo.json are kept: each change written whole and at once (writeFileAtomic), a file that isn't JSON moved aside
 * (readJsonOrSetAside), a record this version can't read kept as it was. A record is written only once something
 * about its pipeline has to be kept: a name, a handoff, a start, an exit. Which pipelines there are is worked out on
 * each call from the world as it is then, so a record never acts on a session or wire that's gone.
 *
 * Nothing here throws into what called it but list, get and rename's refusals: a failure to keep history is logged and
 * said in list's problems, and what happened still happened.
 */
export class PipelineRuns {
  private records: Record<string, PipelineRecord> = {};
  /** Records this version can't read: written back exactly as they were. */
  private kept: Record<string, unknown> = {};
  /** What was wrong with the file as it was read: said for as long as Mockingbird runs. */
  private readProblems: string[] = [];
  /** Why the file mustn't be written: it couldn't be read, couldn't be set aside, or a newer Mockingbird wrote it. */
  private blocked: string | null = null;
  /** Why the last save failed; cleared by one that works. */
  private writeProblem: string | null = null;
  /** The last thing that happened which couldn't be filed under its pipeline. */
  private missed: string | null = null;

  constructor(private readonly o: PipelineRunsOptions) {
    this.load();
  }

  private now(): number {
    return (this.o.now ?? Date.now)();
  }

  // ---- the file ------------------------------------------------------------------------------

  private load(): void {
    const file = this.o.file;
    const existed = fs.existsSync(file);
    let raw: unknown;
    try {
      raw = readJsonOrSetAside(file, NO_FILE, PIPELINE_RUNS_FILE);
    } catch (err) {
      return this.block(`${PIPELINE_RUNS_FILE} couldn't be read (${message(err)}). It's left as it is, and pipeline history lasts only until Mockingbird quits.`, err);
    }
    if (raw === NO_FILE) {
      if (!existed) return;
      if (fs.existsSync(file)) return this.block(`${PIPELINE_RUNS_FILE} isn't valid JSON, and couldn't be moved aside. It's left as it is, and pipeline history lasts only until Mockingbird quits.`);
      return this.readProblem(`${PIPELINE_RUNS_FILE} wasn't valid JSON, so it was moved aside (${PIPELINE_RUNS_FILE}.corrupt-…) and pipeline history starts again from now.`);
    }
    const r = parsePipelineRuns(raw);
    if (r.status !== "ok") {
      if (r.status === "newer") return this.block(r.problems[0]);
      const aside = `${file}.corrupt-${this.now()}`;
      try {
        fs.renameSync(file, aside);
      } catch (err) {
        return this.block(`${r.problems[0]}, and it couldn't be moved aside (${message(err)}). It's left as it is, and pipeline history lasts only until Mockingbird quits.`, err);
      }
      return this.readProblem(`${r.problems[0]}, so it was moved aside (${aside}) and pipeline history starts again from now.`);
    }
    this.records = r.pipelines;
    this.kept = r.kept;
    for (const p of r.problems) this.readProblem(p);
    this.pauseAfterRestart();
  }

  /**
   * A run going when Mockingbird last quit comes back paused, saying it stopped for you, and never resumes by itself:
   * what it would send next is for a person to look at first. Written at once, before anything can ask for a grant.
   */
  private pauseAfterRestart(): void {
    const at = this.now();
    let paused = 0;
    for (const [id, r] of Object.entries(this.records)) {
      if (r.run?.state !== "running") continue;
      const why = "Mockingbird quit while it ran, so it's paused: it carries on once you resume it";
      put(this.records, id, withActivity({ ...r, run: { ...r.run, state: "paused", stalled: { why } } }, { kind: "run", at, did: "restarted", why }));
      paused++;
    }
    if (!paused || this.blocked) return;
    try {
      writeFileAtomic(this.o.file, JSON.stringify(storedPipelineRuns(this.records, this.kept)), 0o600);
    } catch (err) {
      // paused in memory all the same, so nothing it covers sends by itself this run
      this.writeProblem = `Unattended runs paused as Mockingbird started couldn't be saved to ${this.o.file} (${message(err)}).`;
      this.o.log("pipelines: saving runs paused at startup", err);
    }
  }

  private readProblem(why: string): void {
    this.readProblems.push(why);
    this.o.log("pipelines: reading pipeline-runs.json", new Error(why));
  }

  private block(why: string, err?: unknown): void {
    this.blocked = why;
    this.readProblems.push(why);
    this.o.log("pipelines: pipeline-runs.json won't be written", err ?? new Error(why));
  }

  /** Every record written, within the caps (`live`: the ids a pipeline holds now); why it couldn't be, or null. */
  private save(live: ReadonlySet<string>): string | null {
    this.records = cappedRecords(this.records, live);
    let why: string | null = null;
    if (this.blocked) why = this.blocked;
    else {
      try {
        writeFileAtomic(this.o.file, JSON.stringify(storedPipelineRuns(this.records, this.kept)), 0o600);
        this.writeProblem = null;
      } catch (err) {
        why = this.writeProblem = `Pipeline history couldn't be saved to ${this.o.file} (${message(err)}): what's new lasts only until Mockingbird quits.`;
        this.o.log("pipelines: saving pipeline-runs.json", err);
      }
    }
    try {
      this.o.onChanged();
    } catch (err) {
      this.o.log("pipelines: telling the window the pipelines changed", err);
    }
    return why;
  }

  private problems(): string[] {
    return [...this.readProblems, ...(this.writeProblem ? [this.writeProblem] : []), ...(this.missed ? [this.missed] : [])];
  }

  // ---- the pipelines as they are now ---------------------------------------------------------

  /** The world now, its pipelines matched to their records (whose identity and stale refs are brought up to date in memory). */
  private read(): Read | { refused: string } {
    let world: PipelineWorld | { refused: string };
    try {
      world = this.o.world();
    } catch (err) {
      return { refused: `Pipelines can't be worked out now: ${message(err)}` };
    }
    if ("refused" in world) return world;
    const w = world;
    const derived = derivePipelines(drawnLayout(w.landscape, w), Object.values(w.book.links));
    const matched = matchPipelines(derived, this.records, new Set(Object.keys(this.kept)));
    this.records = matched.records;
    const wireIds = new Set(Object.keys(w.book.links));
    const matches = matched.matches.map((m) => {
      if (!m.record) return m;
      const record = withLiveRefs(m.record, new Set(m.derived.steps.map((s) => s.id)), wireIds);
      if (record !== m.record) put(this.records, m.id, record);
      return { ...m, record };
    });
    const open = new Set(w.shown.map((s) => s.id));
    const byId = new Map(w.known.map((s) => [s.id, s]));
    const session = (id: string) => {
      const info = byId.get(id);
      return info ? { info, open: open.has(id) } : null;
    };
    return { world: w, matches, view: { session, book: w.book, context: w.context } };
  }

  private readOrThrow(): Read {
    const r = this.read();
    if ("refused" in r) throw new Error(r.refused);
    return r;
  }

  /** Pipeline `id` now; a merged record's id finds the pipeline it was merged into. */
  private find(r: Read, id: string): PipelineMatch {
    let at = id;
    for (let hop = 0; hop < 8; hop++) {
      const m = r.matches.find((x) => x.id === at);
      if (m) return m;
      const next = own(this.records, at)?.mergedInto;
      if (!next) break;
      at = next;
    }
    throw new Error("That pipeline isn't on the landscape any more: the wires that made it were removed or changed.");
  }

  private live(r: Read): Set<string> {
    return new Set(r.matches.map((m) => m.id));
  }

  /** Match `m`'s record, a new one made for it when it has none (not written here). */
  private recordFor(m: PipelineMatch, r: Read): PipelineRecord {
    return own(this.records, m.id) ?? newRecord(m, r.world.known.find((s) => s.id === m.derived.steps[0].id), this.now());
  }

  list(): PipelineList {
    const r = this.read();
    if ("refused" in r) return { pipelines: [], problems: [...this.problems(), r.refused] };
    return { pipelines: r.matches.map((m) => pipelineView(m, r.view).summary), problems: this.problems() };
  }

  get(id: unknown): PipelineView {
    const r = this.readOrThrow();
    return pipelineView(this.find(r, String(id ?? "")), r.view);
  }

  /** Name pipeline `id` `raw`, trimmed; "" puts back the name worked out from its steps. */
  rename(id: unknown, raw: unknown): PipelineRenamed {
    if (typeof raw !== "string") throw new Error("A pipeline's name is text.");
    const name = raw.trim();
    if (/[\r\n]/.test(name)) throw new Error("A pipeline's name is one line.");
    if (name.length > PIPELINE_NAME_MAX) throw new Error(`That name is ${name.length} characters; the most is ${PIPELINE_NAME_MAX}.`);
    const r = this.readOrThrow();
    const m = this.find(r, String(id ?? ""));
    const was = pipelineView(m, r.view).summary;
    if ((was.named ? was.name : "") === name) return { summary: was, unsaved: null };
    const { name: _old, ...record } = this.recordFor(m, r);
    const next: PipelineRecord = withActivity(name ? { ...record, name } : record, { kind: "renamed", at: this.now(), name: name || null, was: was.name });
    put(this.records, m.id, cappedRecord(next));
    const unsaved = this.save(this.live(r));
    return { summary: pipelineView({ ...m, record: own(this.records, m.id) ?? next }, r.view).summary, unsaved };
  }

  // ---- what happened, kept ------------------------------------------------------------------

  /**
   * Keep what happened to session `ids[0]` (else the next of `ids`) in its pipeline's history, `change` making the
   * record's new state. Nothing is kept for a session no pipeline holds; what can't be filed because the world can't be
   * read is logged and said in list's problems.
   */
  private note(ids: readonly string[], what: string, change: (record: PipelineRecord, title: (id: string) => string) => PipelineRecord): void {
    try {
      const r = this.read();
      if ("refused" in r) {
        this.missed = `${what} at ${new Date(this.now()).toLocaleTimeString()} wasn't kept in its pipeline's history: ${r.refused}`;
        this.o.log(`pipelines: ${what} wasn't kept in its pipeline's history`, new Error(r.refused));
        return;
      }
      const m = ids.map((id) => r.matches.find((x) => x.derived.sessions.includes(id))).find((x) => !!x);
      if (!m) return;
      const byId = new Map(r.world.known.map((s) => [s.id, s]));
      const title = (id: string) => {
        const s = byId.get(id);
        return s ? (s.ticketTitle ?? s.title) : id;
      };
      put(this.records, m.id, cappedRecord(change(this.recordFor(m, r), title)));
      this.save(this.live(r));
    } catch (err) {
      this.missed = `${what} wasn't kept in its pipeline's history: ${message(err)}`;
      this.o.log(`pipelines: keeping ${what} in its pipeline's history failed`, err);
    }
  }

  /** A handoff's delivery moved on (wireDelivery's onDelivery): its body and state kept, and a line in Activity once it's settled or held. */
  delivered(e: DeliveryEvent): void {
    this.note([e.to, e.from], `A handoff along ${e.wire}`, (record, title) => {
      const h = handoffOf(e, title);
      const next = withHandoff(record, h);
      if (e.state === "queued") return next;
      return withActivity(next, {
        kind: "handoff",
        at: e.at,
        handoff: e.pending,
        wire: e.wire,
        from: e.from,
        to: e.to,
        fromTitle: h.fromTitle!,
        toTitle: h.toTitle,
        state: e.state,
        ...(e.automatic ? { automatic: true as const } : {}),
        ...(e.why ? { why: e.why } : {}),
      });
    });
  }

  /** Not-started step `id` started, told `prompt` as it did (its record's, which is gone once it runs). */
  stepStarted(id: string, prompt: string | null): void {
    this.note([id], `Step ${id}'s start`, (record, title) => {
      const at = this.now();
      const said = prompt?.trim() ? prompt : null;
      const handoff = said ? `prompt-${id}-${at}` : null;
      const next = said ? withHandoff(record, { id: handoff!, kind: "prompt", to: id, toTitle: title(id), body: keptBody(said), chars: said.length, at, state: "started" }) : record;
      return withActivity(next, { kind: "started", at, step: id, title: title(id), ...(handoff ? { handoff } : {}) });
    });
  }

  /** Not-started step `id` didn't start, saying why. */
  startFailed(id: string, why: string): void {
    this.note([id], `Step ${id}'s failed start`, (record, title) => withActivity(record, { kind: "startFailed", at: this.now(), step: id, title: title(id), why }));
  }

  /** A session's status changed (SessionManager.onStatusChanged): its process ending is kept, with its exit code. */
  statusChanged(info: SessionInfo, before: SessionStatus): void {
    if (info.status !== "dead" || before === "dead") return;
    this.note([info.id], `${info.ticketTitle ?? info.title}'s exit`, (record, title) => withActivity(record, { kind: "exited", at: this.now(), step: info.id, title: title(info.id), code: info.exitCode ?? null }));
  }

  /** Where pipeline `ofSession`'s steps came from, said as they're laid out (a plan's, a template's), with its ticket. */
  recordOrigin(ofSession: string, origin: PipelineOrigin, ticket: string | null): void {
    this.note([ofSession], `Where ${ofSession}'s pipeline came from`, (record) => ({ ...record, origin, ...(ticket ? { ticket } : {}) }));
  }

  /** A person recovered step `step` (Retry, Re-run, Skip, Replace, Run again), kept in its pipeline's Activity. */
  recovered(step: string, did: Recovery, more: { as?: string; ticket?: string } = {}): void {
    this.note([more.as ?? step, step], `Step ${step}'s ${did}`, (record, title) => withActivity(record, { kind: "recovered", at: this.now(), step, title: title(step), did, ...more }));
  }

  // ---- unattended runs ------------------------------------------------------------------------

  /**
   * The run covering wire `w` (GateContext.runGrant): the one going, paused or stalled whose pipeline's steps, as last
   * seen, hold either end. Read from memory alone, as it's asked for every gate; `refresh` brings the steps up to date.
   */
  grant(w: Pick<Wire, "from" | "to">): RunGrant | null {
    for (const [id, r] of Object.entries(this.records)) {
      if (!r.run || r.run.state === "stopped" || r.mergedInto) continue;
      if (!r.members.includes(w.from) && !r.members.includes(w.to)) continue;
      return { pipeline: id, holds: holdsOf(r.run), startNotStarted: r.run.startNotStarted };
    }
    return null;
  }

  /** The pipeline whose run covers session `id`, with that run: going, paused or stalled. Null with none. */
  runOf(id: string): { pipeline: string; run: PipelineRun } | null {
    for (const [pid, r] of Object.entries(this.records)) if (r.run && r.run.state !== "stopped" && !r.mergedInto && r.members.includes(id)) return { pipeline: pid, run: r.run };
    return null;
  }

  /** Bring the records' steps up to date with the wires, while any run is going: grant goes by them. Nothing is written. */
  refresh(): void {
    if (!Object.values(this.records).some((r) => r.run && r.run.state !== "stopped")) return;
    const r = this.read();
    if ("refused" in r) this.o.log("pipelines: a run's steps couldn't be brought up to date", new Error(r.refused));
  }

  /** Pipeline `id`'s steps and wires now, for the runner: its match, and the world it was worked out against. */
  pipeline(idRaw: unknown): { id: string; view: PipelineView; steps: string[]; context: GateContext; book: WireBook; known: readonly SessionInfo[] } {
    const r = this.readOrThrow();
    const m = this.find(r, String(idRaw ?? ""));
    return { id: m.id, view: pipelineView(m, r.view), steps: m.derived.steps.map((s) => s.id), context: r.world.context, book: r.world.book, known: r.world.known };
  }

  /**
   * Turn Run unattended on for pipeline `idRaw` with `o`: a run going already starts afresh with these, its count from
   * none. Refused in a team room's area (automatic gates are off there, and the room's teammates don't get its wires),
   * and when it can't be saved, as every send it makes is counted in this file first.
   */
  startRun(idRaw: unknown, o: Required<RunOptions>): RunReply {
    return this.changeRun(idRaw, "turned on", (record, m, r) => {
      const room = m.derived.steps.map((s) => r.world.context.end(s.id)).find((e) => e?.room);
      if (room) throw new Error("This pipeline is in a team room's area, where automatic gates are off and its wires aren't shared with your teammates, so it can't run unattended.");
      const run: PipelineRun = { state: "running", budget: o.budget, used: 0, startNotStarted: o.startNotStarted, stops: o.stops };
      return withActivity({ ...record, run }, { kind: "run", at: this.now(), did: "started", budget: o.budget });
    }, true);
  }

  /** Pause pipeline `idRaw`'s run: nothing in it sends by itself until it's resumed; a person's Send still works. */
  pauseRun(idRaw: unknown): RunReply {
    return this.changeRun(idRaw, "paused", (record) => {
      const run = record.run;
      if (!run || run.state === "stopped") throw new Error("It isn't running unattended.");
      if (run.state === "paused") return record;
      return withActivity({ ...record, run: { ...run, state: "paused" } }, { kind: "run", at: this.now(), did: "paused" });
    });
  }

  /** Resume pipeline `idRaw`'s paused or stalled run. Refused once its budget is spent, or in a team room's area. */
  resumeRun(idRaw: unknown): RunReply {
    return this.changeRun(idRaw, "resumed", (record, m, r) => {
      const run = record.run;
      if (!run || run.state === "stopped") throw new Error("It isn't running unattended: turn Run unattended on.");
      if (run.state === "running") return record;
      if (run.used >= run.budget) throw new Error(`Its budget of ${run.budget} sends is spent: turn Run unattended on again with a new budget.`);
      if (m.derived.steps.some((s) => r.world.context.end(s.id)?.room)) throw new Error("This pipeline is in a team room's area now, where automatic gates are off, so its run can't go on.");
      const { stalled: _was, ...rest } = run;
      return withActivity({ ...record, run: { ...rest, state: "running" } }, { kind: "run", at: this.now(), did: "resumed" });
    }, true);
  }

  /** A person recovered step `step` and pipeline `idRaw`'s run stays stopped, for `why`: kept in its Activity for the view to say. */
  notResumed(idRaw: unknown, step: string, why: string): RunReply {
    return this.changeRun(idRaw, "kept", (record) => withActivity(record, { kind: "run", at: this.now(), did: "notResumed", why, step }));
  }

  /** Turn pipeline `idRaw`'s run off: its count stays to be read, and nothing sends by itself. */
  stopRun(idRaw: unknown): RunReply {
    return this.changeRun(idRaw, "turned off", (record) => {
      const run = record.run;
      if (!run || run.state === "stopped") return record;
      const { stalled: _was, ...rest } = run;
      return withActivity({ ...record, run: { ...rest, state: "stopped" } }, { kind: "run", at: this.now(), did: "stopped" });
    });
  }

  /**
   * Pipeline `idRaw`'s record as `change` makes it, saved. `mustSave`: a run that couldn't be saved isn't changed at all
   * (one turned on or resumed counts every send in this file first, so it couldn't send); otherwise the change holds
   * until Mockingbird quits, and the reply says so.
   */
  private changeRun(idRaw: unknown, what: string, change: (record: PipelineRecord, m: PipelineMatch, r: Read) => PipelineRecord, mustSave = false): RunReply {
    const r = this.readOrThrow();
    const m = this.find(r, String(idRaw ?? ""));
    const before = own(this.records, m.id);
    const record = this.recordFor(m, r);
    const next = change(record, m, r);
    if (next === record && before) return { summary: this.summaryOf(m, r), unsaved: null };
    put(this.records, m.id, cappedRecord(next));
    const unsaved = this.save(this.live(r));
    if (unsaved && mustSave) {
      if (before) put(this.records, m.id, before);
      else delete this.records[m.id];
      throw new Error(`Its unattended run wasn't ${what}: ${unsaved}`);
    }
    return { summary: this.summaryOf(m, r), unsaved };
  }

  private summaryOf(m: PipelineMatch, r: Read): PipelineSummary {
    return pipelineView({ ...m, record: own(this.records, m.id) ?? m.record }, r.view).summary;
  }

  /**
   * Count one send of pipeline `pipeline`'s run, written here before the send is written to the wire book: null when it
   * may go; else why it waits (the run isn't going, its budget is spent, or the count couldn't be saved), with the stop
   * rule that is. A crash between the two writes counts a send that never went, which only stops the run sooner.
   */
  spend(pipeline: string): { refused: string; rule?: "budget" | "sends" } | null {
    const r = own(this.records, pipeline);
    const run = r?.run;
    if (!r || !run) return { refused: "Its unattended run is gone", rule: "sends" };
    if (run.state !== "running") return { refused: holdsOf(run) ?? "Its unattended run isn't going" };
    if (run.used >= run.budget) return { refused: `Its unattended run has used its budget of ${run.budget} sends`, rule: "budget" };
    put(this.records, pipeline, { ...r, run: { ...run, used: run.used + 1 } });
    const why = this.save(new Set(Object.keys(this.records)));
    if (!why) return null;
    put(this.records, pipeline, r);
    return { refused: `Its unattended run couldn't count this send (${why.replace(/\.$/, "")})`, rule: "sends" };
  }

  /**
   * Stop pipeline `pipeline`'s run for a person, saying why: only one going, and only by a rule it stops at (none: what
   * always stops it; the budget always does). The first stop stands until it's resumed. Answers whether it stopped.
   */
  stall(pipeline: string, s: RunStall): boolean {
    const r = own(this.records, pipeline);
    const run = r?.run;
    if (!r || run?.state !== "running") return false;
    if (s.rule && s.rule !== "budget" && !run.stops.includes(s.rule)) return false;
    const next = withActivity({ ...r, run: { ...run, state: "stalled", stalled: s } }, { kind: "run", at: this.now(), did: "stalled", why: s.why, ...(s.step ? { step: s.step } : {}) });
    put(this.records, pipeline, cappedRecord(next));
    // stalled in memory whether or not it's saved: nothing sends by itself meanwhile, and a failed save is in list's problems
    this.save(new Set(Object.keys(this.records)));
    return true;
  }

  /**
   * Session `step` was answered: a run stalled because it asked something carries on by itself, within its budget.
   * Answers the pipeline that did, or null.
   */
  answered(step: string): string | null {
    const found = Object.entries(this.records).find(([, r]) => r.run?.state === "stalled" && r.run.stalled?.rule === "asks" && r.run.stalled.step === step && !r.mergedInto);
    if (!found) return null;
    const [pipeline, r] = found;
    const { stalled: _was, ...run } = r.run!;
    put(this.records, pipeline, cappedRecord(withActivity({ ...r, run: { ...run, state: "running" } }, { kind: "run", at: this.now(), did: "carried", step })));
    this.save(new Set(Object.keys(this.records)));
    return pipeline;
  }

  // ---- applied edits' History (S3's AppliedHistory, kept in applied[]) -----------------------

  /** Pipeline edits' History kept in each record's applied[], the newest `max` of each; each change saved as it's made. */
  appliedHistory(max: number): AppliedHistory {
    const located = (pipeline: string): { m: PipelineMatch; r: Read } => {
      const r = this.readOrThrow();
      return { m: this.find(r, pipeline), r };
    };
    const entries = (record: PipelineRecord | undefined, id: string): AppliedEdit[] =>
      (record?.applied ?? []).flatMap((raw) => {
        const e = readAppliedEdit(raw);
        if (typeof e !== "string") return [e];
        this.readProblem(`An applied edit kept for pipeline ${JSON.stringify(id)} can't be read (${e}), so it can't be undone from History.`);
        return [];
      });
    return {
      append: (pipeline, entry) => {
        const { m, r } = located(pipeline);
        const record = this.recordFor(m, r);
        const applied = [...record.applied.filter((e) => e.token !== entry.token), entry as unknown as PipelineRecord["applied"][number]].slice(-max);
        put(this.records, m.id, { ...record, applied });
        const why = this.save(this.live(r));
        if (why) throw new Error(why);
      },
      list: (pipeline) => {
        const { m } = located(pipeline);
        return entries(own(this.records, m.id), m.id).reverse();
      },
      take: (pipeline, token) => {
        const { m, r } = located(pipeline);
        const record = own(this.records, m.id);
        const at = record?.applied.findIndex((e) => e.token === token) ?? -1;
        if (!record || at < 0) return undefined;
        const taken = readAppliedEdit(record.applied[at]);
        put(this.records, m.id, { ...record, applied: record.applied.filter((_e, i) => i !== at) });
        this.save(this.live(r));
        return typeof taken === "string" ? undefined : taken;
      },
    };
  }
}

/** Why run `run` holds what would send by itself, or null while it's going. */
function holdsOf(run: PipelineRun): string | null {
  if (run.state === "running") return null;
  if (run.state === "paused") return "Its pipeline's unattended run is paused";
  if (run.state === "stalled") return "Its pipeline's unattended run has stopped for you";
  return null;
}
