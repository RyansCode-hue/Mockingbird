import type { Activity, Handoff, PipelineOrigin, PipelineRun, RunOptions } from "./pipelineRuns";
import type { AppliedSummary, DraftApplyReply, DraftCheck, DraftOp, UndoApplyReply } from "./pipelineDraft";
import type { LayOutReply } from "./pipelineTemplates";
import type { AgentKind, SessionInfo } from "./types";
import type { FinishOutcome, Gate, SendReply, WireDelivery, WirePending, WireRounds, WireType, WireWhen } from "./wires";

export type { AppliedSummary, DraftApplyReply, DraftCheck, DraftOp, FinishOutcome, LayOutReply, RunOptions, SendReply, UndoApplyReply };

/**
 * The `pipelines:*` calls' names and what they answer (main/pipelineIpc.ts, preload.ts, the window). Names and types
 * only, so the preload bundles nothing of shared/pipelineRuns.ts, where the records are read and matched.
 */

/** IPC channel names. Every invoke answers IpcResult<…>: `{ error }` on failure. */
export const PIPELINES_IPC = {
  /** () → PipelineList */
  list: "pipelines:list",
  /** (id) → PipelineView: a merged record's id answers the pipeline it was merged into */
  get: "pipelines:get",
  /** (id, name) → PipelineRenamed: "" puts back the name worked out from its steps */
  rename: "pipelines:rename",
  /** main → window: the pipelines (their wires, sessions or history) may have changed; list and get say how */
  changed: "pipelines:changed",
  /** (id, SendReadyItem[]) → SendReadyReply: Send all ready, exactly the messages the window showed, a reply for each */
  sendReady: "pipelines:sendReady",
  /** (id, RunOptions) → RunReply: Run unattended turned on (a run going already starts again with these) */
  run: "pipelines:run",
  /** (id) → RunReply: nothing sends by itself until Resume; a person's own Send still works */
  pause: "pipelines:pause",
  /** (id) → RunReply: a paused or stalled run goes on, sending what's ready within its budget */
  resume: "pipelines:resume",
  /** (id) → RunReply: Run unattended turned off */
  stop: "pipelines:stop",
  /** (id, step, "retry" | "rerun") → StepRecovered: a fresh conversation in its folder, told its start prompt and handoff again; its run carried on */
  retry: "pipelines:retry",
  /** (id, step, summary) → StepSkipped: the step finished as a person's Finish step does, its handoffs readied; its run carried on */
  skip: "pipelines:skip",
  /** (id, step, StepReplacement) → StepRecovered: another model in place, or another agent as a fresh session taking its wires; its run carried on */
  replace: "pipelines:replace",
  /** (id, ticket) → LayOutReply: the pipeline as a template, laid out again on another ticket */
  runAgain: "pipelines:runAgain",
  /** (ops) → DraftCheck: an edit draft's lines and health, and the fingerprint its Apply takes */
  check: "pipelines:check",
  /** (id, ops, seen) → DraftApplyReply */
  apply: "pipelines:apply",
  /** (id, token) → UndoApplyReply */
  undoApply: "pipelines:undoApply",
  /** (id) → AppliedSummary[]: its applied edits, newest first */
  history: "pipelines:history",
} as const;

/** One message Send all ready sends: the wire and the pending the window showed on it. */
export interface SendReadyItem {
  wire: string;
  pending: string;
}
/** `pipelines:sendReady`: each message's own answer, in the order asked. One refused leaves the rest to go. */
export interface SendReadyReply {
  sent: { wire: string; pending: string; reply: SendReply }[];
}
/** `pipelines:run`, `:pause`, `:resume`, `:stop`: the pipeline as it is now, and why its run lasts only until Mockingbird quits, when it couldn't be saved. */
export interface RunReply {
  summary: PipelineSummary;
  unsaved: string | null;
}
/** Replace step with…: another agent, model or effort (left out: as it is; null: the agent's default). */
export interface StepReplacement {
  agent?: AgentKind;
  model?: string | null;
  effort?: string | null;
}
/**
 * What a recovery (Retry, Re-run, Skip, Replace) did to its pipeline's unattended run: carried it on within its budget,
 * or why not (kept in its Activity too). Null when no run had stopped: none, one turned off, or one still going.
 */
export type RunCarriedOn = { resumed: true } | { resumed: false; why: string };
/** `pipelines:retry` and `:replace`: the session that carries the step on now, how, what to say, and what became of its run. */
export interface StepRecovered {
  step: SessionInfo;
  did: "started" | "fresh" | "restarted" | "edited" | "stored";
  said: string;
  run: RunCarriedOn | null;
}
/** `pipelines:skip`: Finish step's answer, and once the step finished, what became of its run. */
export type StepSkipped = Extract<FinishOutcome, { refused: string }> | (Exclude<FinishOutcome, { refused: string }> & { run: RunCarriedOn | null });

/** The longest a person's name for a pipeline may be. */
export const PIPELINE_NAME_MAX = 120;

/** How far a step has got: from its record (not started), its wire note (a summary since its last prompt) and its exit. */
export type StepStatus = "done" | "working" | "failed" | "not-started";
/** Where a step's session is now. */
export type StepLive = "working" | "waiting" | "idle" | "exited" | "closed" | "not started";

export interface StepView {
  id: string;
  title: string;
  ticket: string | null;
  agent: AgentKind | "terminal";
  model: string | null;
  /** The area it's drawn in: a pipeline's steps may be in several. */
  area: string;
  /** Its stage column, 0 first, and that stage's word ("Stage n" when its names share none). */
  stage: number;
  stageWord: string;
  status: StepStatus;
  live: StepLive;
  exitCode: number | null;
  /** When it started: its history's latest start, else when its session was made; null while it hasn't. */
  startedAt: number | null;
  /** Its latest summary's time (finish_step, or a person's Finish step). */
  finishedAt: number | null;
  /** Its history's latest exit. */
  exitedAt: number | null;
  /** When it last took a prompt this launch (working since). */
  promptAt: number | null;
  waitingSince: number | null;
  waitingReason: string | null;
}

export interface WireView {
  id: string;
  from: string;
  to: string;
  type: WireType;
  when: WireWhen;
  gate: Gate;
  /** The message waiting at its gate, whole. */
  pending: WirePending | null;
  delivery: WireDelivery | null;
  rounds: WireRounds | null;
}

export interface PipelineSummary {
  id: string;
  name: string;
  /** A person named it; otherwise `name` is worked out from its steps. */
  named: boolean;
  /** Every area it touches, its first step's first: a wire across areas joins their steps into one pipeline, framed in each. */
  areas: string[];
  origin: PipelineOrigin;
  /** The ticket it was made for, else its first step's. */
  ticket: string | null;
  /** Every ticket its steps work on, in step order. */
  tickets: string[];
  steps: number;
  /** Its steps' session ids, in stage order: what the canvas frames and a member's Open find it by. */
  stepIds: string[];
  done: number;
  failed: number;
  /** Its steps working now, each since it took its prompt. */
  working: { step: string; title: string; since: number | null }[];
  /** Handoffs waiting for a person: ready at a gate that asks, held or failed at an automatic one, or maybe sent already. */
  waits: number;
  /** Steps asking a person something (a permission prompt). */
  asks: number;
  /** waits + asks. */
  needsYou: number;
  /** The feedback wire furthest through its rounds. */
  rounds: WireRounds | null;
  run: PipelineRun | null;
  /** Whether anything about it is stored yet. */
  recorded: boolean;
  /** Its newest stored history's time. */
  lastAt: number | null;
}

/** `pipelines:get`: a pipeline's steps in order, its wires (createdAt order), and its history, newest first. */
export interface PipelineView {
  summary: PipelineSummary;
  steps: StepView[];
  wires: WireView[];
  handoffs: Handoff[];
  activity: Activity[];
}

/** `pipelines:list`. `problems`: what couldn't be read or saved, so an empty list that's broken never reads as none. */
export interface PipelineList {
  pipelines: PipelineSummary[];
  problems: string[];
}

/** `pipelines:rename`: the pipeline as it is now, and why the name lasts only until Mockingbird quits, when it couldn't be saved. */
export interface PipelineRenamed {
  summary: PipelineSummary;
  unsaved: string | null;
}
