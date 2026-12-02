import { LandscapeShapeError, fail, fields, isObj, list, name as filled, num, own, put, str, type Check, type Landscape, type Part } from "./landscape";
import { resolveLayout, stageWord, withoutGone, type ResolvedLayout, type TidyWire, type Tile } from "./landscapeModel";
import type { PipelineSummary, PipelineView, StepLive, StepStatus, StepView, WireView } from "./pipelineApi";
import { gateOf, wiresInOrder, WIRE_BODY_MAX, type GateContext, type SourceNote, type WireBook } from "./wires";
import { ticketOfSession, type SessionInfo } from "./types";

/**
 * Pipelines as records (docs/landscape-wires.md; the pipeline overhaul's data model). Which steps a pipeline has stays
 * derived from the wires (derivePipelines): the wire book is the one source of membership, and every edit to a
 * pipeline is an edit to it. What the wires can't hold is kept in ~/.mockingbird/pipeline-runs.json, a file of its own
 * that older versions never read: a pipeline's name, where it came from, its history (every handoff's body, each step's
 * start prompt, exits and failures), and room for an unattended run (`run`) and applied edits' undo (`applied`).
 *
 * A record is matched to a derived pipeline by its anchor (its first step), else by the most members in common
 * (matchPipelines). A wired chain with no record gets an id from its first step and is written only once something
 * about it has to be kept.
 */

/** The file's own format. A change an older build would misread raises this; an older build leaves a newer file alone. */
export const PIPELINE_RUNS_VERSION = 1;

/** Where a pipeline came from: an Orchestrator's plan, a saved template, or wires drawn by hand. */
export const PIPELINE_ORIGINS = ["plan", "template", "wired"] as const;
export type PipelineOrigin = (typeof PIPELINE_ORIGINS)[number];

/**
 * An unattended run's state: going, held (paused by a person, or as Mockingbird started with it going), stopped for a
 * person (`stalled` says why), or turned off.
 */
export const RUN_STATES = ["running", "paused", "stalled", "stopped"] as const;
export type RunState = (typeof RUN_STATES)[number];
/**
 * What stops an unattended run: a step asks something (a question, a permission prompt), a feedback wire reaches its
 * round limit, a step fails or exits, the budget runs out, or a send fails or can't go by itself.
 */
export const STOP_RULES = ["asks", "rounds", "fails", "budget", "sends"] as const;
export type StopRule = (typeof STOP_RULES)[number];
/** Sends a run may be given; budget is always one of its stop rules, as a run never sends past it. */
export const RUN_BUDGET_MAX = 500;
export const RUN_BUDGET_DEFAULT = 20;

/** Why a run stopped for a person: the rule (none for what always stops it), and the step and wire it's about. */
export interface RunStall {
  step?: string;
  wire?: string;
  why: string;
  rule?: StopRule;
}

/** An unattended run (main/pipelineRunner.ts works it; main/pipelineRuns.ts keeps it). */
export interface PipelineRun {
  state: RunState;
  /** Sends it may make by itself, and how many it has: each counted in this file before the send is written to the wire book. */
  budget: number;
  used: number;
  startNotStarted: boolean;
  stops: StopRule[];
  /** Why it's paused or stalled, while it is. */
  stalled?: RunStall;
}

/** An applied edit's undo entry (the edit slice's to define): only its token and time are read here; the rest is kept as written. */
export interface AppliedEdit {
  token: string;
  at: number;
  [field: string]: unknown;
}

/**
 * The delivery states a handoff's history records (wireDelivery's onDelivery), and "ready": readied at a gate that asks,
 * waiting for a person, as no automatic gate or unattended run sends it. Pasting and unconfirmed are passed over.
 */
export const DELIVERY_EVENTS = ["ready", "queued", "sent", "placed", "failed", "held"] as const;
export type DeliveryEventState = (typeof DELIVERY_EVENTS)[number];

/** What wireDelivery tells as a pending's delivery reaches one of DELIVERY_EVENTS, with the body it carries then. */
export interface DeliveryEvent {
  wire: string;
  from: string;
  to: string;
  /** The pending's id: every event of one send carries it. */
  pending: string;
  state: DeliveryEventState;
  body: string;
  /** Sent, or held, by an automatic gate or an unattended run rather than a person. */
  automatic: boolean;
  why?: string;
  /** Held or failed by itself: the stop rule it falls under, for a run covering it (none: it always stops one). Not kept. */
  rule?: StopRule;
  at: number;
}

/** A handoff's state in its history: a delivery's, or a step's start prompt (started). */
export const HANDOFF_STATES = [...DELIVERY_EVENTS, "started"] as const;
export type HandoffState = (typeof HANDOFF_STATES)[number];

/**
 * A body that went to a step: a handoff along a wire (by its pending's id, updated as its delivery moves), or a step's
 * start prompt. `body` is null once the history's caps dropped it; `chars` still says how long it was. Titles are as
 * they were then, so it reads the same once its sessions are gone.
 */
export interface Handoff {
  id: string;
  kind: "prompt" | "handoff";
  wire?: string;
  from?: string;
  fromTitle?: string;
  to: string;
  toTitle: string;
  body: string | null;
  chars: number;
  at: number;
  state: HandoffState;
  automatic?: true;
  why?: string;
}

/** One line of a pipeline's Activity, newest last as stored. The window words it. */
export type Activity =
  | { kind: "started"; at: number; step: string; title: string; /** Its start prompt's Handoff. */ handoff?: string }
  | { kind: "startFailed"; at: number; step: string; title: string; why: string }
  | { kind: "exited"; at: number; step: string; title: string; code: number | null }
  | { kind: "handoff"; at: number; handoff: string; wire: string; from: string; to: string; fromTitle: string; toTitle: string; state: DeliveryEventState; automatic?: true; why?: string }
  | { kind: "renamed"; at: number; /** Null: back to the name worked out from its steps. */ name: string | null; was: string }
  | { kind: "run"; at: number; did: RunActivity; why?: string; step?: string; budget?: number }
  | { kind: "recovered"; at: number; step: string; title: string; did: Recovery; /** The session that carries the step on, when it's a new one. */ as?: string; ticket?: string };
export type ActivityKind = Activity["kind"];
/**
 * What happened to a pipeline's unattended run: turned on (`budget`), paused, resumed by a person, turned off, stopped
 * for a person (`why`, at `step`), carried on by itself once the step it stopped at was answered, paused as
 * Mockingbird started with it going, or left stopped after a person recovered `step` (`why`).
 */
export const RUN_ACTIVITIES = ["started", "paused", "resumed", "stopped", "stalled", "carried", "restarted", "notResumed"] as const;
export type RunActivity = (typeof RUN_ACTIVITIES)[number];
/** A person's recovery of a step: Retry, Re-run from here, Skip and continue, Replace step with…, Run again on another ticket. */
export const RECOVERIES = ["retried", "reran", "skipped", "replaced", "ranAgain"] as const;
export type Recovery = (typeof RECOVERIES)[number];

/** A pipeline's stored record, by its id. */
export interface PipelineRecord {
  /** A person's name for it; absent, it's worked out from its steps (defaultName). */
  name?: string;
  /** The areas it touched when it was last seen, its first step's first: wires join steps across areas into one pipeline. */
  areas: string[];
  /** Its first step when it was last seen, which it follows through a split; null once that session is gone. */
  anchor: string | null;
  /** Its steps when it was last seen, for matching it by overlap. */
  members: string[];
  origin: PipelineOrigin;
  /** The ticket it was made for (a plan's or a template's). */
  ticket?: string;
  createdAt: number;
  /** Another record took its pipeline over when the two joined: the older one. */
  mergedInto?: string;
  run?: PipelineRun;
  log: Activity[];
  handoffs: Handoff[];
  applied: AppliedEdit[];
}

export interface PipelineRunsFile {
  v: typeof PIPELINE_RUNS_VERSION;
  pipelines: Record<string, PipelineRecord>;
}

// ---- reading the file ----------------------------------------------------------------------------

const oneOf =
  <T extends string>(allowed: readonly T[]): Check<T> =>
  (v, where) =>
    allowed.includes(v as T) ? (v as T) : fail(where, `is not one of ${allowed.join(", ")}`);
const whole: Check<number> = (v, where) => (Number.isInteger(v) && (v as number) >= 0 ? (v as number) : fail(where, "is not a whole number"));
const int: Check<number> = (v, where) => (Number.isInteger(v) ? (v as number) : fail(where, "is not a whole number"));
const yes: Check<true> = (v, where) => (v === true ? true : fail(where, "is not true"));
const bool: Check<boolean> = (v, where) => (typeof v === "boolean" ? v : fail(where, "is not true or false"));
const orNull =
  <T>(each: Check<T>): Check<T | null> =>
  (v, where) =>
    v === null ? null : each(v, where);

type Checks<T> = Record<keyof T, Check<unknown>>;
type ActivityOf<K extends ActivityKind> = Extract<Activity, { kind: K }>;
const kindIs =
  (k: string): Check<string> =>
  (v, where) =>
    v === k ? k : fail(where, `is not ${k}`);

const STALLED: Part = { checks: { step: filled, wire: filled, why: str, rule: oneOf(STOP_RULES) } satisfies Checks<RunStall>, required: ["why"] };
const RUN: Part = {
  checks: {
    state: oneOf(RUN_STATES),
    budget: whole,
    used: whole,
    startNotStarted: bool,
    stops: list(oneOf(STOP_RULES)),
    stalled: (v, where) => fields(v, where, STALLED),
  } satisfies Checks<PipelineRun>,
  required: ["state", "budget", "used", "startNotStarted", "stops"],
};
const HANDOFF: Part = {
  checks: {
    id: filled,
    kind: oneOf(["prompt", "handoff"] as const),
    wire: filled,
    from: filled,
    fromTitle: str,
    to: filled,
    toTitle: str,
    body: orNull(str),
    chars: whole,
    at: num,
    state: oneOf(HANDOFF_STATES),
    automatic: yes,
    why: str,
  } satisfies Checks<Handoff>,
  required: ["id", "kind", "to", "toTitle", "body", "chars", "at", "state"],
};
const ACTIVITY: { [K in ActivityKind]: Part } = {
  started: { checks: { kind: kindIs("started"), at: num, step: filled, title: str, handoff: filled } satisfies Checks<ActivityOf<"started">>, required: ["kind", "at", "step", "title"] },
  startFailed: { checks: { kind: kindIs("startFailed"), at: num, step: filled, title: str, why: str } satisfies Checks<ActivityOf<"startFailed">>, required: ["kind", "at", "step", "title", "why"] },
  exited: { checks: { kind: kindIs("exited"), at: num, step: filled, title: str, code: orNull(int) } satisfies Checks<ActivityOf<"exited">>, required: ["kind", "at", "step", "title", "code"] },
  handoff: {
    checks: {
      kind: kindIs("handoff"),
      at: num,
      handoff: filled,
      wire: filled,
      from: filled,
      to: filled,
      fromTitle: str,
      toTitle: str,
      state: oneOf(DELIVERY_EVENTS),
      automatic: yes,
      why: str,
    } satisfies Checks<ActivityOf<"handoff">>,
    required: ["kind", "at", "handoff", "wire", "from", "to", "fromTitle", "toTitle", "state"],
  },
  renamed: { checks: { kind: kindIs("renamed"), at: num, name: orNull(filled), was: str } satisfies Checks<ActivityOf<"renamed">>, required: ["kind", "at", "name", "was"] },
  run: { checks: { kind: kindIs("run"), at: num, did: oneOf(RUN_ACTIVITIES), why: str, step: filled, budget: whole } satisfies Checks<ActivityOf<"run">>, required: ["kind", "at", "did"] },
  recovered: {
    checks: { kind: kindIs("recovered"), at: num, step: filled, title: str, did: oneOf(RECOVERIES), as: filled, ticket: filled } satisfies Checks<ActivityOf<"recovered">>,
    required: ["kind", "at", "step", "title", "did"],
  },
};
const activity: Check<Activity> = (v, where) => {
  const kind = isObj(v) ? v.kind : undefined;
  if (typeof kind !== "string" || !Object.hasOwn(ACTIVITY, kind)) fail(`${where}.kind`, `is not one of ${Object.keys(ACTIVITY).join(", ")}`);
  return fields<Activity>(v, where, ACTIVITY[kind as ActivityKind]);
};
/** An applied edit's fields as this version reads them; whatever else it has is kept as written. */
const APPLIED: Part = { checks: { token: filled, at: num }, required: ["token", "at"] };
const applied: Check<AppliedEdit> = (v, where) => {
  if (!isObj(v)) fail(where, "is not an object");
  const o = v as Record<string, unknown>;
  for (const k of APPLIED.required) APPLIED.checks[k](o[k], `${where}.${k}`);
  return o as AppliedEdit;
};
const RECORD: Part = {
  checks: {
    name: filled,
    areas: list(filled),
    anchor: orNull(filled),
    members: list(filled),
    origin: oneOf(PIPELINE_ORIGINS),
    ticket: filled,
    createdAt: num,
    mergedInto: filled,
    run: (v, where) => fields(v, where, RUN),
    log: list(activity),
    handoffs: list((v, where) => fields<Handoff>(v, where, HANDOFF)),
    applied: list(applied),
  } satisfies Checks<PipelineRecord>,
  required: ["areas", "anchor", "members", "origin", "createdAt", "log", "handoffs", "applied"],
};
/** The file's own fields. Its pipelines are read record by record, so one bad record costs only itself. */
const FILE: Part = { checks: { v: whole, pipelines: (v) => v } satisfies Checks<PipelineRunsFile>, required: ["v", "pipelines"] };

/**
 * The stored file as this version checks it. A test pins it under PIPELINE_RUNS_VERSION, so the format can't change
 * without the version being raised, or the change being one an older build keeps as a record it can't parse.
 */
export const PIPELINE_RUNS_FORMAT: Record<string, { fields: string[]; required: string[] }> = Object.fromEntries(
  Object.entries({
    file: FILE,
    record: RECORD,
    run: RUN,
    stalled: STALLED,
    handoff: HANDOFF,
    applied: APPLIED,
    ...Object.fromEntries(Object.entries(ACTIVITY).map(([k, p]) => [`activity.${k}`, p])),
  }).map(([k, p]) => [k, { fields: Object.keys(p.checks).sort(), required: [...p.required].sort() }])
);

/**
 * The file as read:
 * - ok: its records, and the ones this version can't read kept verbatim (written back as they were, never used), each
 *   with a problem saying so;
 * - newer: written by a newer Mockingbird; nothing of it is used, and it must not be written over;
 * - bad: it's JSON, but not this file; the store sets it aside.
 */
export type PipelineRunsRead =
  | { status: "ok"; pipelines: Record<string, PipelineRecord>; kept: Record<string, unknown>; problems: string[] }
  | { status: "newer" | "bad"; problems: string[] };

export const PIPELINE_RUNS_FILE = "pipeline-runs.json";

/** The stored file, tolerantly: nothing it holds can throw. Null is no file yet. */
export function parsePipelineRuns(raw: unknown): PipelineRunsRead {
  if (raw === null) return { status: "ok", pipelines: {}, kept: {}, problems: [] };
  const bad = (why: string): PipelineRunsRead => ({ status: "bad", problems: [`${PIPELINE_RUNS_FILE} isn't a pipeline history this Mockingbird reads (${why})`] });
  if (!isObj(raw)) return bad("it isn't an object");
  const v = raw.v;
  if (typeof v !== "number" || !Number.isInteger(v) || v < 1) return bad(`its version is ${JSON.stringify(v)}`);
  if (v > PIPELINE_RUNS_VERSION) {
    return { status: "newer", problems: [`${PIPELINE_RUNS_FILE} was written by a newer Mockingbird (format ${v}). It's left as it is, and pipeline history isn't kept until this Mockingbird is updated.`] };
  }
  if (!isObj(raw.pipelines)) return bad("its pipelines aren't an object");
  const pipelines: Record<string, PipelineRecord> = {};
  const kept: Record<string, unknown> = {};
  const problems: string[] = [];
  for (const [id, entry] of Object.entries(raw.pipelines)) {
    try {
      if (!id) fail("pipelines", "has an empty key");
      put(pipelines, id, fields<PipelineRecord>(entry, `pipelines[${JSON.stringify(id)}]`, RECORD));
    } catch (err) {
      if (!(err instanceof LandscapeShapeError)) throw err;
      put(kept, id, entry);
      problems.push(`Pipeline ${JSON.stringify(id)}'s record in ${PIPELINE_RUNS_FILE} can't be read by this Mockingbird (${err.message}). It's kept as it is, and does nothing.`);
    }
  }
  return { status: "ok", pipelines, kept, problems };
}

/** The file as it's written: the records this version reads, and the ones it couldn't, exactly as they were read. */
export function storedPipelineRuns(pipelines: Readonly<Record<string, PipelineRecord>>, kept: Readonly<Record<string, unknown>>): unknown {
  const all: Record<string, unknown> = {};
  for (const [id, r] of Object.entries(kept)) put(all, id, r);
  for (const [id, r] of Object.entries(pipelines)) put(all, id, r);
  return { v: PIPELINE_RUNS_VERSION, pipelines: all };
}

// ---- an unattended run's settings ------------------------------------------------------------------

/** What Run unattended is turned on with (pipelines:run): its budget, whether it starts steps not started, and its stop rules. */
export interface RunOptions {
  budget: number;
  startNotStarted: boolean;
  /** Left out, every rule. "budget" is always among them: a run never sends past its budget. */
  stops?: StopRule[];
}

/** Run options from another process, checked, or throws saying what's wrong. */
export function readRunOptions(raw: unknown): Required<RunOptions> {
  if (!isObj(raw)) throw new Error("Say the run's budget and whether it starts steps that haven't started");
  const extra = Object.keys(raw).find((k) => !["budget", "startNotStarted", "stops"].includes(k));
  if (extra) throw new Error(`A run has no ${JSON.stringify(extra)}: its budget, startNotStarted and stops are its settings`);
  const budget = raw.budget;
  if (typeof budget !== "number" || !Number.isInteger(budget) || budget < 1 || budget > RUN_BUDGET_MAX) throw new Error(`A run's budget is a whole number of sends from 1 to ${RUN_BUDGET_MAX}`);
  if (typeof raw.startNotStarted !== "boolean") throw new Error("Whether a run starts steps that haven't started is true or false");
  let stops: StopRule[] = [...STOP_RULES];
  if (raw.stops !== undefined) {
    if (!Array.isArray(raw.stops) || !raw.stops.every((s) => STOP_RULES.includes(s as StopRule))) throw new Error(`A run's stop rules are some of ${STOP_RULES.join(", ")}`);
    stops = STOP_RULES.filter((s) => s === "budget" || (raw.stops as unknown[]).includes(s));
  }
  return { budget, startNotStarted: raw.startNotStarted, stops };
}

// ---- history, and its caps ------------------------------------------------------------------------

/**
 * What one file keeps: a pipeline's newest `handoffs` and `log` entries; of its bodies, the newest up to `bodyChars`
 * (a handoff's is up to WIRE_BODY_MAX, so the oldest bodies go first, their entries kept); across the file, bodies
 * up to `fileBodyChars`; and up to `records` records, those no pipeline holds now going first, least recently touched
 * first.
 */
export const PIPELINE_CAPS = { handoffs: 100, log: 200, bodyChars: 400_000, fileBodyChars: 2_000_000, records: 100 };
export type PipelineCaps = typeof PIPELINE_CAPS;

/** A body as history keeps it: no longer than a handoff can be. */
export const keptBody = (text: string): string => text.slice(0, WIRE_BODY_MAX);

/** `r` with handoff `h`: the entry of the same id and kind updated where it is (a delivery moving on), else added last. */
export function withHandoff(r: PipelineRecord, h: Handoff): PipelineRecord {
  const at = r.handoffs.findIndex((x) => x.id === h.id && x.kind === h.kind);
  if (at < 0) return { ...r, handoffs: [...r.handoffs, h] };
  const handoffs = [...r.handoffs];
  handoffs[at] = h;
  return { ...r, handoffs };
}

export const withActivity = (r: PipelineRecord, a: Activity): PipelineRecord => ({ ...r, log: [...r.log, a] });

/** Handoff entries with the bodies past `max` characters dropped, oldest first. */
function bodiesWithin(handoffs: readonly Handoff[], max: number): Handoff[] {
  let total = 0;
  const out = [...handoffs];
  for (let i = out.length - 1; i >= 0; i--) {
    const b = out[i].body;
    if (b === null) continue;
    total += b.length;
    if (total > max) out[i] = { ...out[i], body: null };
  }
  return out;
}

/** Record `r` within its own caps. */
export function cappedRecord(r: PipelineRecord, caps: PipelineCaps = PIPELINE_CAPS): PipelineRecord {
  const handoffs = bodiesWithin(r.handoffs.slice(-caps.handoffs), caps.bodyChars);
  const log = r.log.slice(-caps.log);
  if (handoffs.length === r.handoffs.length && handoffs.every((h, i) => h === r.handoffs[i]) && log.length === r.log.length) return r;
  return { ...r, handoffs, log };
}

/** When record `r` last changed: its newest entry, else when it was made. */
export const touchedAt = (r: PipelineRecord): number => Math.max(r.createdAt, r.log.at(-1)?.at ?? 0, ...r.handoffs.map((h) => h.at));

/** Every record within the file's caps (PIPELINE_CAPS); `live` are the ids a pipeline holds now. */
export function cappedRecords(records: Readonly<Record<string, PipelineRecord>>, live: ReadonlySet<string>, caps: PipelineCaps = PIPELINE_CAPS): Record<string, PipelineRecord> {
  const out: Record<string, PipelineRecord> = {};
  for (const [id, r] of Object.entries(records)) put(out, id, cappedRecord(r, caps));
  // bodies across the file, newest first
  const bodies = Object.entries(out).flatMap(([id, r]) => r.handoffs.flatMap((h, i) => (h.body === null ? [] : [{ id, i, at: h.at, len: h.body.length }])));
  bodies.sort((a, b) => b.at - a.at);
  let total = 0;
  const drop = new Map<string, Set<number>>();
  for (const b of bodies) {
    total += b.len;
    if (total > caps.fileBodyChars) drop.set(b.id, (drop.get(b.id) ?? new Set()).add(b.i));
  }
  for (const [id, is] of drop) {
    const r = out[id];
    put(out, id, { ...r, handoffs: r.handoffs.map((h, i) => (is.has(i) ? { ...h, body: null } : h)) });
  }
  const ids = Object.keys(out);
  if (ids.length > caps.records) {
    const gone = ids.filter((id) => !live.has(id)).sort((a, b) => touchedAt(out[a]) - touchedAt(out[b]));
    for (const id of gone.slice(0, ids.length - caps.records)) delete out[id];
  }
  return out;
}

/** The Handoff entry for delivery event `e`, its ends' titles as they are now. */
export function handoffOf(e: DeliveryEvent, title: (id: string) => string): Handoff {
  return {
    id: e.pending,
    kind: "handoff",
    wire: e.wire,
    from: e.from,
    fromTitle: title(e.from),
    to: e.to,
    toTitle: title(e.to),
    body: keptBody(e.body),
    chars: e.body.length,
    at: e.at,
    state: e.state,
    ...(e.automatic ? { automatic: true as const } : {}),
    ...(e.why ? { why: e.why } : {}),
  };
}

// ---- which pipelines there are --------------------------------------------------------------------

/** A step of a derived pipeline: a session, the area it's drawn in, its stage column (0 first) and that stage's word. */
export interface DerivedStep {
  id: string;
  area: string;
  stage: number;
  word: string;
}

/** A pipeline as the wires make it (derivePipelines). */
export interface DerivedPipeline {
  /** Every area it has a workspace or ghost in, its first step's first. */
  areas: string[];
  /** Its steps in stage order. */
  steps: DerivedStep[];
  /** Every session drawn in it, terminals and unwired tabs included: the wires between two of them are its own. */
  sessions: string[];
}

/**
 * The landscape as the window lays it out, with collapsed areas opened (as the Assistant's pipeline tools read it): a
 * pipeline in a collapsed area is still one. `known` lets go of the places of sessions that are gone.
 */
export function drawnLayout(landscape: Landscape, s: { shown: readonly SessionInfo[]; closed: readonly SessionInfo[]; known: readonly SessionInfo[] }): Pick<ResolvedLayout, "tiles" | "ghosts"> {
  const layout = resolveLayout(withoutGone(landscape, s.known), s.shown, undefined, [], null, s.closed);
  const open = (t: Tile): Tile => ({ ...t, hidden: false });
  return { tiles: layout.tiles.map(open), ghosts: layout.ghosts.map(open) };
}

/**
 * Which pipelines there are and what each spans: the one place that decides it. A pipeline is the workspaces and
 * ghosts that wires join, whatever their type, through one another, across areas: a wire from a step in one area to a
 * step in another makes them one pipeline, drawn in each area it touches. `layout` is drawnLayout's, so collapsed
 * areas count.
 *
 * Its stages are columns by the longest path of handoffs into each, as Tidy lays a chain out (a feedback or context
 * wire joins but never orders, and a handoff that would close a loop is passed over), named by the first word their
 * names share (stageWord), else "Stage n". pipelineStages does the same within one area; this runs across them. A
 * tile's steps are its agents a wire reaches (a stack's wired tabs; a card no wire reaches by a tab of its own, its
 * front), terminals left out, in the order they were made.
 */
export function derivePipelines(layout: Pick<ResolvedLayout, "tiles" | "ghosts">, wires: readonly TidyWire[]): DerivedPipeline[] {
  const sessionsOf = (t: Tile) => [...t.members, ...(t.closed ?? [])];
  const madeAt = (t: Tile) => Math.min(...sessionsOf(t).map((s) => s.createdAt));
  const tiles = [...layout.tiles, ...layout.ghosts].sort((a, b) => madeAt(a) - madeAt(b) || a.rect.y - b.rect.y || a.rect.x - b.rect.x);
  const tileOf = new Map<string, Tile>();
  for (const t of tiles) for (const s of sessionsOf(t)) tileOf.set(s.id, t);
  const inside = wires.flatMap((w) => {
    const a = tileOf.get(w.from);
    const b = tileOf.get(w.to);
    return a && b && a !== b ? [{ a, b, type: w.type }] : [];
  });
  // which tiles wires join, each chain by one of its tiles
  const joined = new Map<Tile, Tile>();
  const chainOf = (t: Tile): Tile => {
    const j = joined.get(t);
    return j ? chainOf(j) : t;
  };
  for (const { a, b } of inside) if (chainOf(a) !== chainOf(b)) joined.set(chainOf(b), chainOf(a));
  // the handoffs that order them, earliest first, none closing a loop
  const into = new Map<Tile, Tile[]>();
  const outOf = new Map<Tile, Tile[]>();
  const reaches = (from: Tile, to: Tile, seen = new Set<Tile>()): boolean => {
    if (from === to) return true;
    if (seen.has(from)) return false;
    seen.add(from);
    return (outOf.get(from) ?? []).some((n) => reaches(n, to, seen));
  };
  for (const { a, b, type } of inside) {
    if (type !== "handoff" || reaches(b, a)) continue;
    outOf.set(a, [...(outOf.get(a) ?? []), b]);
    into.set(b, [...(into.get(b) ?? []), a]);
  }
  const layer = new Map<Tile, number>();
  const layerOf = (t: Tile): number => {
    const known = layer.get(t);
    if (known !== undefined) return known;
    const n = Math.max(0, ...(into.get(t) ?? []).map((u) => layerOf(u) + 1));
    layer.set(t, n);
    return n;
  };
  const ends = new Set(wires.flatMap((w) => [w.from, w.to]));
  const stepsOf = (t: Tile): SessionInfo[] => {
    const agents = sessionsOf(t).filter((s) => !s.shell);
    const wired = agents.filter((s) => ends.has(s.id));
    return (wired.length ? wired : agents.slice(0, 1)).sort((a, b) => a.createdAt - b.createdAt);
  };
  const chains = new Map<Tile, Tile[]>();
  for (const t of tiles) if (inside.some((e) => e.a === t || e.b === t)) chains.set(chainOf(t), [...(chains.get(chainOf(t)) ?? []), t]);
  return [...chains.values()].flatMap((chain): DerivedPipeline[] => {
    const columns: Tile[][] = [];
    for (const t of chain) (columns[layerOf(t)] ??= []).push(t);
    const steps = columns
      .filter((c) => c?.length)
      .flatMap((c, stage) => {
        const word = stageWord(c) ?? `Stage ${stage + 1}`;
        return c.flatMap((t) => stepsOf(t).map((s) => ({ id: s.id, area: t.area, stage, word })));
      });
    if (!steps.length) return [];
    return [{ areas: [...new Set([...steps.map((s) => s.area), ...chain.map((t) => t.area)])], steps, sessions: chain.flatMap((t) => sessionsOf(t).map((s) => s.id)) }];
  });
}

/** A derived pipeline and its record's id: a stored record's, or one made from its first step while it has none. */
export interface PipelineMatch {
  id: string;
  derived: DerivedPipeline;
  record: PipelineRecord | null;
}

/** The id a pipeline with no record goes by: from its first step, clear of every id in `used`. */
function freshId(first: string, used: ReadonlySet<string>): string {
  const base = `pipe-${first}`;
  if (!used.has(base)) return base;
  for (let n = 2; ; n++) if (!used.has(`${base}-${n}`)) return `${base}-${n}`;
}

/**
 * Each derived pipeline matched to its record:
 * - the record whose anchor it holds; holding several (two pipelines joined), the oldest, the others getting
 *   `mergedInto` it. A split follows the anchor: the part holding it keeps the record;
 * - else the record not matched otherwise, and not merged, with the most of its members (a forgotten anchor);
 * - else none: an id from its first step (freshId), clear of the records' and `taken` (records kept unread).
 * A matched record takes the pipeline's areas, and its steps as its members, and its first step as its anchor when its own
 * is no longer one of them; a merged record that holds its own anchor alone again is matched by it, and isn't merged
 * any more. Answers the records with those changes; none is written here.
 */
export function matchPipelines(
  derived: readonly DerivedPipeline[],
  records: Readonly<Record<string, PipelineRecord>>,
  taken: ReadonlySet<string> = new Set()
): { matches: PipelineMatch[]; records: Record<string, PipelineRecord> } {
  const out: Record<string, PipelineRecord> = {};
  for (const [id, r] of Object.entries(records)) put(out, id, r);
  const older = (a: string, b: string) => records[a].createdAt - records[b].createdAt || (a < b ? -1 : a > b ? 1 : 0);
  const stepSets = derived.map((d) => new Set(d.steps.map((s) => s.id)));
  const ids: (string | null)[] = derived.map(() => null);
  const claimed = new Set<string>();
  const all = Object.keys(records);
  stepSets.forEach((steps, i) => {
    const [winner, ...merged] = all.filter((id) => records[id].anchor !== null && steps.has(records[id].anchor!)).sort(older);
    if (!winner) return;
    ids[i] = winner;
    claimed.add(winner);
    for (const id of merged) {
      claimed.add(id);
      if (records[id].mergedInto !== winner) put(out, id, { ...records[id], mergedInto: winner });
    }
  });
  const pairs: { i: number; id: string; n: number }[] = [];
  stepSets.forEach((steps, i) => {
    if (ids[i]) return;
    for (const id of all) {
      const r = records[id];
      if (claimed.has(id) || r.mergedInto) continue;
      const n = r.members.filter((m) => steps.has(m)).length;
      if (n) pairs.push({ i, id, n });
    }
  });
  pairs.sort((a, b) => b.n - a.n || older(a.id, b.id) || a.i - b.i);
  for (const p of pairs) {
    if (ids[p.i] || claimed.has(p.id)) continue;
    ids[p.i] = p.id;
    claimed.add(p.id);
  }
  const used = new Set([...all, ...taken]);
  const matches = derived.map((d, i): PipelineMatch => {
    const id = ids[i];
    if (!id) {
      const fresh = freshId(d.steps[0].id, used);
      used.add(fresh);
      return { id: fresh, derived: d, record: null };
    }
    const { mergedInto: _merged, ...r } = records[id];
    const record: PipelineRecord = { ...r, areas: d.areas, anchor: r.anchor !== null && stepSets[i].has(r.anchor) ? r.anchor : d.steps[0].id, members: d.steps.map((s) => s.id) };
    put(out, id, record);
    return { id, derived: d, record };
  });
  return { matches, records: out };
}

/**
 * Record `r` without what refers to sessions or wires gone from its pipeline: a run's stall at a step that's no
 * longer one of `steps`, or at a wire that's no longer in the book (`wires`). The same object when there's nothing to drop.
 */
export function withLiveRefs(r: PipelineRecord, steps: ReadonlySet<string>, wires: ReadonlySet<string>): PipelineRecord {
  const s = r.run?.stalled;
  const stepGone = !!s?.step && !steps.has(s.step);
  const wireGone = !!s?.wire && !wires.has(s.wire);
  if (!s || (!stepGone && !wireGone)) return r;
  // why it stopped still holds: only what it named that's gone is let go
  const { step, wire, ...rest } = s;
  const stalled: RunStall = { ...rest, ...(step && !stepGone ? { step } : {}), ...(wire && !wireGone ? { wire } : {}) };
  return { ...r, run: { ...r.run!, stalled } };
}

/** A new record for match `m`: wired by hand, or from a plan when its first step is an Orchestrator. */
export function newRecord(m: PipelineMatch, firstStep: SessionInfo | undefined, at: number): PipelineRecord {
  const ticket = firstStep ? ticketOfSession(firstStep) : null;
  return {
    areas: m.derived.areas,
    anchor: m.derived.steps[0].id,
    members: m.derived.steps.map((s) => s.id),
    origin: firstStep?.role === "orchestrator" ? "plan" : "wired",
    ...(ticket ? { ticket } : {}),
    createdAt: at,
    log: [],
    handoffs: [],
    applied: [],
  };
}

// ---- what a window is shown (shared/pipelineApi.ts) -----------------------------------------------

/** Its pane is open (running or exited), rather than closed or not started. */
type Seen = { info: SessionInfo; open: boolean };

/**
 * A step's status: not started while its record is one; done once a summary is newer than its last prompt (a finish
 * that a later prompt hasn't reopened), whatever became of its process after; failed when its process ended with a
 * code other than 0 and it isn't running again; otherwise working, running now or not.
 */
export function stepStatus(s: Pick<SessionInfo, "planned" | "status" | "exitCode" | "promptAt">, open: boolean, note: SourceNote | undefined): StepStatus {
  if (s.planned && !open) return "not-started";
  const summary = note?.summary;
  if (summary && summary.at >= (s.promptAt ?? 0)) return "done";
  const ended = !open || s.status === "dead";
  if (ended && typeof s.exitCode === "number" && s.exitCode !== 0) return "failed";
  return "working";
}

export const stepLive = (s: Pick<SessionInfo, "planned" | "status">, open: boolean): StepLive =>
  !open ? (s.planned ? "not started" : "closed") : s.status === "dead" ? "exited" : s.status;

/** What a pipeline's view is worked out against. */
export interface PipelineWorldView {
  session: (id: string) => Seen | null;
  book: WireBook;
  context: GateContext;
}

/** The name of a pipeline no one has named: its first step's ticket title, in step order, else its first step's title. */
export const defaultName = (steps: readonly Pick<SessionInfo, "title" | "ticketTitle">[]): string => steps.find((s) => s.ticketTitle)?.ticketTitle ?? steps[0]?.title ?? "Pipeline";

/** Whether wire `w`'s gate waits for a person (PipelineSummary.waits). */
const waitsForYou = (w: WireView): boolean =>
  !!w.gate.unconfirmed || (w.gate.state === "ready" && (w.gate.gate === "ask" || w.delivery?.state === "held" || w.delivery?.state === "failed"));

/** Pipeline `m` as a window shows it, against `w`. */
export function pipelineView(m: PipelineMatch, w: PipelineWorldView): PipelineView {
  const r = m.record;
  const latest = (kind: "started" | "exited", step: string): number | null => {
    for (let i = (r?.log.length ?? 0) - 1; i >= 0; i--) {
      const a = r!.log[i];
      if ((a.kind === "started" || a.kind === "exited") && a.kind === kind && a.step === step) return a.at;
    }
    return null;
  };
  const infos: SessionInfo[] = [];
  const steps = m.derived.steps.flatMap((d): StepView[] => {
    const seen = w.session(d.id);
    if (!seen) return [];
    const s = seen.info;
    infos.push(s);
    const note = own(w.book.notes, d.id);
    const live = stepLive(s, seen.open);
    return [
      {
        id: s.id,
        title: s.ticketTitle ?? s.title,
        ticket: ticketOfSession(s),
        agent: s.shell ? "terminal" : (s.agent ?? "claude"),
        model: s.model ?? null,
        area: d.area,
        stage: d.stage,
        stageWord: d.word,
        status: stepStatus(s, seen.open, note),
        live,
        exitCode: s.exitCode ?? null,
        startedAt: latest("started", s.id) ?? (live === "not started" ? null : s.createdAt),
        finishedAt: note?.summary?.at ?? null,
        exitedAt: latest("exited", s.id),
        promptAt: s.promptAt ?? null,
        waitingSince: s.waitingSince ?? null,
        waitingReason: s.waitingReason ?? null,
      },
    ];
  });
  const inside = new Set(m.derived.sessions);
  const wires = wiresInOrder(w.book.links)
    .filter(([, x]) => inside.has(x.from) && inside.has(x.to))
    .map(([id, x]): WireView => ({ id, from: x.from, to: x.to, type: x.type, when: x.when, gate: gateOf(id, x, w.context), pending: x.pending ?? null, delivery: x.delivery ?? null, rounds: x.rounds ?? null }));
  const first = infos[0];
  const tickets = [...new Set(steps.flatMap((s) => (s.ticket ? [s.ticket] : [])))];
  const waits = wires.filter(waitsForYou).length;
  const asks = steps.filter((s) => s.live === "waiting").length;
  const rounds = wires.flatMap((x) => (x.rounds ? [x.rounds] : [])).sort((a, b) => b.used / b.limit - a.used / a.limit)[0] ?? null;
  const summary: PipelineSummary = {
    id: m.id,
    name: r?.name ?? defaultName(infos),
    named: !!r?.name,
    areas: m.derived.areas,
    origin: r?.origin ?? (first?.role === "orchestrator" ? "plan" : "wired"),
    ticket: r?.ticket ?? tickets[0] ?? null,
    tickets,
    steps: steps.length,
    stepIds: steps.map((s) => s.id),
    done: steps.filter((s) => s.status === "done").length,
    failed: steps.filter((s) => s.status === "failed").length,
    working: steps.filter((s) => s.live === "working").map((s) => ({ step: s.id, title: s.title, since: s.promptAt })),
    waits,
    asks,
    needsYou: waits + asks,
    rounds,
    run: r?.run ?? null,
    recorded: !!r,
    lastAt: r ? Math.max(r.log.at(-1)?.at ?? 0, ...r.handoffs.map((h) => h.at)) || null : null,
  };
  return { summary, steps, wires, handoffs: [...(r?.handoffs ?? [])].reverse(), activity: [...(r?.log ?? [])].reverse() };
}
