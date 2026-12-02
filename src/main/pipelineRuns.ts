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
  type PipelineRecord,
  type PipelineWorldView,
} from "../shared/pipelineRuns";
import { PIPELINE_NAME_MAX, type PipelineList, type PipelineRenamed, type PipelineView } from "../shared/pipelineApi";
import type { SessionInfo, SessionStatus } from "../shared/types";
import type { GateContext, WireBook } from "../shared/wires";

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
}
