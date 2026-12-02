/**
 * The UI preview's stand-in for main's pipeline records (main/pipelineRuns.ts, pipelineIpc.ts): the list, a pipeline's
 * view and Rename, answered from fixtures shaped like the Pipelines mock (four pipelines; "Backoffice onto VMs" laid
 * out from an Orchestrator's plan, two of its seven steps done, one handoff waiting for you). Nothing runs. stub.ts
 * spreads `pipelinesApi` into `window.mb`, which records every call in window.__mbCalls as it does for the rest.
 *
 * The query picks what it shows:
 * - ?pipes=empty: no pipelines yet. ?pipes=broken: none can be worked out, and the list says why (problems).
 * - otherwise the four pipelines.
 * - ?pipeRun=running|stalled|paused: the first one runs unattended (6 of 20 sends), stopped for you at a failed step,
 *   or paused. Send all ready, the run's controls, the recoveries and an edit draft's Apply and History answer as main's
 *   would, changing the fixtures in memory.
 * - ?pipeEdit=draft|conflict|failed|history|canvas|blocking|stale (with ?lsWires&lsPlan=lanes&lsLaid): Edit mode's draft staged and checked
 *   over the preview's own world (draftEditApi, stageEditFixture).
 */
import {
  PIPELINE_NAME_MAX,
  type AppliedSummary,
  type DraftApplyReply,
  type DraftCheck,
  type DraftOp,
  type LayOutReply,
  type PipelineList,
  type PipelineRenamed,
  type PipelineSummary,
  type PipelineView,
  type RunCarriedOn,
  type RunOptions,
  type RunReply,
  type SendReadyItem,
  type SendReadyReply,
  type StepRecovered,
  type StepReplacement,
  type StepSkipped,
  type StepView,
  type UndoApplyReply,
  type WireView,
} from "../shared/pipelineApi";
import { RUN_BUDGET_MAX, STOP_RULES, type Activity, type Handoff, type PipelineOrigin, type PipelineRun } from "../shared/pipelineRuns";
import { checkDraft, readDraft, type DraftWorld } from "../shared/pipelineDraft";
import { DRAFTS_PREF } from "../renderer/pipelineEditModel";
import type { AgentKind } from "../shared/types";
import type { Gate, WireType, WireWhen } from "../shared/wires";

type Emit = (name: string, ...args: unknown[]) => void;

const min = 60_000;
const clone = <T,>(v: T): T => JSON.parse(JSON.stringify(v));
const err = (error: string) => ({ error });

type StepSpec = [id: string, title: string, ticket: string, agent: AgentKind, status: StepView["status"], live: StepView["live"], stage: number, word: string];
type WireSpec = [id: string, from: string, to: string, type: WireType, when: WireWhen, gate: Gate, more?: Partial<WireView>];

/** A pipeline's view from its steps, wires and history, its summary counted from them as main counts it. */
function view(o: { id: string; name: string; area: string; origin: PipelineOrigin; ticket: string; steps: StepSpec[]; wires: WireSpec[]; handoffs?: Handoff[]; activity?: Activity[]; now: number; ago: (m: number) => number }): PipelineView {
  const steps: StepView[] = o.steps.map(([id, title, ticket, agent, status, live, stage, word]) => ({
    id,
    title,
    ticket,
    agent,
    model: null,
    area: o.area,
    stage,
    stageWord: word,
    status,
    live,
    exitCode: status === "failed" ? 1 : null,
    startedAt: live === "not started" ? null : o.ago(60),
    finishedAt: status === "done" ? o.ago(20) : null,
    exitedAt: null,
    promptAt: live === "working" ? o.ago(38) : null,
    waitingSince: null,
    waitingReason: null,
  }));
  const wires: WireView[] = o.wires.map(([id, from, to, type, when, gate, more]) => ({ id, from, to, type, when, gate, pending: null, delivery: null, rounds: null, ...more }));
  const waits = wires.filter((w) => w.gate.state === "ready" && w.gate.gate === "ask").length;
  const asks = steps.filter((s) => s.live === "waiting").length;
  const handoffs = o.handoffs ?? [];
  const activity = o.activity ?? [];
  const summary: PipelineSummary = {
    id: o.id,
    name: o.name,
    named: o.origin === "plan",
    areas: [o.area],
    origin: o.origin,
    ticket: o.ticket,
    tickets: [...new Set(steps.map((s) => s.ticket!))],
    steps: steps.length,
    stepIds: steps.map((s) => s.id),
    done: steps.filter((s) => s.status === "done").length,
    failed: steps.filter((s) => s.status === "failed").length,
    working: steps.filter((s) => s.live === "working").map((s) => ({ step: s.id, title: s.title, since: s.promptAt })),
    waits,
    asks,
    needsYou: waits + asks,
    rounds: wires.find((w) => w.rounds)?.rounds ?? null,
    run: null,
    recorded: handoffs.length + activity.length > 0,
    lastAt: activity[0]?.at ?? null,
  };
  return { summary, steps, wires, handoffs, activity };
}

const ask = (state: Gate["state"], more: Partial<Gate> = {}): Gate => ({ state, gate: "ask", ...more });

/** The four pipelines of the mock, `now` their clock. */
export function pipelineFixtures(now: number): PipelineView[] {
  const ago = (m: number) => now - m * min;
  const pathlightDone =
    "#5160 is done: Pathlight talks to the VM's Postgres through the host socket (compose + env updated, deploy notes in docs/vm.md). Your turn: move CST to the Pathlight VMs. Diff attached (+184 −61).";
  const backoffice = view({
    id: "pipe-pv-orch",
    name: "Backoffice onto VMs",
    area: "backoffice",
    origin: "plan",
    ticket: "5162",
    now,
    ago,
    steps: [
      ["pv-orch", "Orchestrator", "5162", "claude", "done", "idle", 0, "Orchestrator"],
      ["pv-pathlight", "Pathlight socket", "5160", "codex", "done", "idle", 1, "Stage 2"],
      ["pv-writers", "Writers stop", "5163", "claude", "working", "working", 1, "Stage 2"],
      ["pv-cst", "CST on VMs", "5159", "codex", "not-started", "not started", 2, "Stage 3"],
      ["pv-uat", "UAT host", "5161", "claude", "not-started", "not started", 3, "Stage 4"],
      ["pv-prod", "Production host", "5162", "claude", "not-started", "not started", 4, "Stage 5"],
      ["pv-data", "Data move", "5158", "codex", "not-started", "not started", 5, "Stage 6"],
    ],
    wires: [
      ["pvw1", "pv-orch", "pv-pathlight", "handoff", "finished", ask("sent"), { delivery: { id: "laid-1", state: "sent", at: ago(78), why: "approved with the plan" } }],
      ["pvw2", "pv-orch", "pv-writers", "handoff", "finished", ask("sent"), { delivery: { id: "laid-2", state: "sent", at: ago(78), why: "approved with the plan" } }],
      ["pvw3", "pv-pathlight", "pv-cst", "handoff", "finished", ask("ready", { pendingId: "pvp3" }), { pending: { id: "pvp3", body: pathlightDone, at: ago(0), flags: [] } }],
      ["pvw4", "pv-writers", "pv-uat", "context", "finished", ask("idle")],
      ["pvw5", "pv-cst", "pv-uat", "handoff", "finished", ask("idle")],
      ["pvw6", "pv-uat", "pv-prod", "handoff", "pr-merged", ask("idle", { why: "Waits for its pull request to merge" })],
      ["pvw7", "pv-prod", "pv-data", "handoff", "finished", ask("idle")],
    ],
    handoffs: [
      { id: "prompt-pv-writers", kind: "prompt", to: "pv-writers", toTitle: "Writers stop", body: "Stop the legacy writers on pquestus1psql0 before the data move. (#5163)", chars: 72, at: ago(78), state: "started" },
      { id: "prompt-pv-pathlight", kind: "prompt", to: "pv-pathlight", toTitle: "Pathlight socket", body: "Make Pathlight reach the VM's Postgres through the host socket. (#5160)", chars: 70, at: ago(78), state: "started" },
    ],
    activity: [
      { kind: "handoff", at: ago(0), handoff: "pvp3", wire: "pvw3", from: "pv-pathlight", to: "pv-cst", fromTitle: "Pathlight socket", toTitle: "CST on VMs", state: "held", why: "It waits for you to send it." },
      { kind: "started", at: ago(22), step: "pv-writers", title: "Writers stop", handoff: "prompt-pv-writers" },
      { kind: "started", at: ago(78), step: "pv-pathlight", title: "Pathlight socket", handoff: "prompt-pv-pathlight" },
      { kind: "renamed", at: ago(84), name: "Backoffice onto VMs", was: "Orchestrator" },
    ],
  });
  const donor = view({
    id: "pipe-pv-shape",
    name: "Shape donor export",
    area: "5120",
    origin: "template",
    ticket: "5120",
    now,
    ago,
    steps: [
      ["pv-shape", "Shape donor export", "5120", "claude", "done", "idle", 0, "Stage 1"],
      ["pv-build", "Build export", "5120", "codex", "done", "idle", 1, "Stage 2"],
      ["pv-review", "Review export", "5120", "claude", "done", "idle", 2, "Stage 3"],
      ["pv-fix", "Fix export", "5120", "codex", "working", "working", 3, "Stage 4"],
      ["pv-verify", "Verify export", "5120", "claude", "not-started", "not started", 4, "Stage 5"],
    ],
    wires: [
      ["pvw10", "pv-shape", "pv-build", "handoff", "finished", ask("sent")],
      ["pvw11", "pv-build", "pv-review", "handoff", "finished", ask("sent")],
      ["pvw12", "pv-review", "pv-fix", "feedback", "finished", ask("sent"), { rounds: { limit: 3, used: 1 } }],
      ["pvw13", "pv-fix", "pv-verify", "handoff", "finished", ask("idle")],
    ],
    activity: [{ kind: "handoff", at: ago(12), handoff: "pvp12", wire: "pvw12", from: "pv-review", to: "pv-fix", fromTitle: "Review export", toTitle: "Fix export", state: "sent" }],
  });
  const dropdowns = view({
    id: "pipe-pv-org",
    name: "Org dropdowns",
    area: "5101",
    origin: "wired",
    ticket: "5101",
    now,
    ago,
    steps: [
      ["pv-org-api", "API: last org per user", "5101", "claude", "done", "idle", 0, "Stage 1"],
      ["pv-org-ui", "UI: org dropdowns", "5101", "codex", "working", "working", 1, "Stage 2"],
      ["pv-org-test", "Test dropdowns", "5101", "claude", "not-started", "not started", 2, "Stage 3"],
    ],
    wires: [
      ["pvw20", "pv-org-api", "pv-org-ui", "handoff", "finished", ask("sent")],
      ["pvw21", "pv-org-ui", "pv-org-test", "handoff", "finished", { state: "idle", gate: "automatic" }],
    ],
  });
  const quickView = view({
    id: "pipe-pv-paths",
    name: "Pathways quick view",
    area: "5102",
    origin: "wired",
    ticket: "5102",
    now,
    ago,
    steps: [
      ["pv-paths-build", "Pathways quick view", "5102", "claude", "done", "idle", 0, "Stage 1"],
      ["pv-paths-review", "Review quick view", "5102", "codex", "done", "closed", 1, "Stage 2"],
    ],
    wires: [["pvw30", "pv-paths-build", "pv-paths-review", "handoff", "finished", ask("sent")]],
  });
  return [backoffice, donor, dropdowns, quickView];
}

/** The run `?pipeRun=` shows on the first pipeline: going (6 of 20 sends), stalled at a failed step, or paused. */
function runFixture(mode: string | null): PipelineRun | null {
  const base = { budget: 20, used: 6, startNotStarted: true, stops: [...STOP_RULES] };
  if (mode === "running") return { ...base, state: "running" };
  if (mode === "stalled") return { ...base, state: "stalled", stalled: { step: "pv-uat", why: "“UAT host” exited with code 1 before it finished its step", rule: "fails" } };
  if (mode === "paused") return { ...base, state: "paused" };
  return null;
}

export function pipelinesApi(emit: Emit, params: URLSearchParams): Record<string, (...a: any[]) => any> {
  const mode = params.get("pipes");
  const views = mode === "empty" || mode === "broken" ? [] : pipelineFixtures(Date.now());
  const problems = mode === "broken" ? ["The wires can't be read, so pipelines can't be worked out: landscape.json's wires were written by a newer Mockingbird (wire format 2)."] : [];
  const find = (id: string) => views.find((v) => v.summary.id === id);
  const run0 = runFixture(params.get("pipeRun"));
  if (run0 && views[0]) views[0].summary.run = run0;
  const gone = () => err("That pipeline isn't on the landscape any more: the wires that made it were removed or changed.");
  const changed = (v: PipelineView, a: Activity): RunReply => {
    v.activity.unshift(a);
    emit("onPipelinesChanged");
    return { summary: clone(v.summary), unsaved: null };
  };
  /** A run state change as main's PipelineRuns makes it, refused as it refuses one. */
  const runChange = (id: string, change: (v: PipelineView, run: PipelineRun | null) => { run: PipelineRun; a: Activity } | string) => {
    const v = find(id);
    if (!v) return gone();
    const r = change(v, v.summary.run);
    if (typeof r === "string") return err(r);
    v.summary.run = r.run;
    return changed(v, r.a);
  };
  const stepOf = (id: string, step: string) => find(id)?.steps.find((s) => s.id === step);
  /**
   * As main's PipelineRunner.carryOnAfter: after step `step` is recovered, a run stopped for you there (or at no step)
   * goes on within its budget; one paused, stopped for another step, or out of budget stays so, kept in its Activity.
   */
  const carryOnAfter = (v: PipelineView, step: string): RunCarriedOn | null => {
    const run = v.summary.run;
    if (!run || run.state === "stopped" || run.state === "running") return null;
    const other = run.state === "stalled" && run.stalled?.step && run.stalled.step !== step ? stepOf(v.summary.id, run.stalled.step) : undefined;
    let why: string;
    if (run.state === "paused") why = "Its unattended run is paused: it goes on once you resume it";
    else if (other) why = `Its unattended run stopped for “${other.title}”, which still needs you: it goes on once that's dealt with, or once you resume it`;
    else if (run.used >= run.budget) why = `Its unattended run didn't go on: Its budget of ${run.budget} sends is spent: turn Run unattended on again with a new budget`;
    else {
      const { stalled: _was, ...rest } = run;
      v.summary.run = { ...rest, state: "running" };
      changed(v, { kind: "run", at: Date.now(), did: "resumed" });
      return { resumed: true };
    }
    changed(v, { kind: "run", at: Date.now(), did: "notResumed", why, step });
    return { resumed: false, why };
  };
  // the edit draft's History, by pipeline, as main's PipelineEdits keeps it (the Apply itself changes nothing here)
  const history = new Map<string, AppliedSummary[]>();
  let token = 0;
  return {
    pipelinesSendReady: async (id: string, items: SendReadyItem[]): Promise<SendReadyReply | { error: string }> => {
      const v = find(id);
      if (!v) return gone();
      const sent = items.map((it) => {
        const w = v.wires.find((x) => x.id === it.wire);
        if (!w) return { ...it, reply: { refused: "That wire isn't in this pipeline any more." } };
        if (w.pending?.id !== it.pending) return { ...it, reply: { refused: w.pending ? "What was waiting there has been replaced by something newer: send that instead." : "There's nothing waiting on this wire to send." } };
        w.delivery = { id: it.pending, state: "sent", at: Date.now() };
        w.pending = null;
        w.gate = { state: "sent", gate: w.gate.gate };
        return { ...it, reply: { state: { book: null, refused: null, wiresRev: 0, problems: [] } } };
      });
      v.summary.waits = v.wires.filter((w) => w.gate.state === "ready").length;
      v.summary.needsYou = v.summary.waits + v.summary.asks;
      emit("onPipelinesChanged");
      return { sent };
    },
    pipelinesRun: async (id: string, opts: RunOptions) =>
      runChange(id, (v) => {
        if (!Number.isInteger(opts?.budget) || opts.budget < 1 || opts.budget > RUN_BUDGET_MAX) return `A run's budget is a whole number of sends from 1 to ${RUN_BUDGET_MAX}`;
        return { run: { state: "running", budget: opts.budget, used: 0, startNotStarted: !!opts.startNotStarted, stops: [...STOP_RULES] }, a: { kind: "run", at: Date.now(), did: "started", budget: opts.budget } };
      }),
    pipelinesPause: async (id: string) =>
      runChange(id, (_v, run) => (!run || run.state === "stopped" ? "It isn't running unattended." : { run: { ...run, state: "paused" }, a: { kind: "run", at: Date.now(), did: "paused" } })),
    pipelinesResume: async (id: string) =>
      runChange(id, (_v, run) => {
        if (!run || run.state === "stopped") return "It isn't running unattended: turn Run unattended on.";
        if (run.used >= run.budget) return `Its budget of ${run.budget} sends is spent: turn Run unattended on again with a new budget.`;
        const { stalled: _was, ...rest } = run;
        return { run: { ...rest, state: "running" }, a: { kind: "run", at: Date.now(), did: "resumed" } };
      }),
    pipelinesStop: async (id: string) =>
      runChange(id, (_v, run) => {
        if (!run) return "It isn't running unattended.";
        const { stalled: _was, ...rest } = run;
        return { run: { ...rest, state: "stopped" }, a: { kind: "run", at: Date.now(), did: "stopped" } };
      }),
    pipelinesRetry: async (id: string, step: string, mode: "retry" | "rerun"): Promise<StepRecovered | { error: string }> => {
      const s = stepOf(id, step);
      if (!s) return err(`“${step}” isn't a step of this pipeline.`);
      if (s.live === "working") return err(`“${s.title}” is running: retry it once it has stopped.`);
      s.status = "working";
      s.live = "working";
      s.exitCode = null;
      const v = find(id)!;
      changed(v, { kind: "recovered", at: Date.now(), step, title: s.title, did: mode === "rerun" ? "reran" : "retried" });
      return { step: { id: step, title: s.title } as never, did: "fresh", said: `“${s.title}” started again as a fresh conversation in its folder, told what it was told before, with its wires.`, run: carryOnAfter(v, step) };
    },
    pipelinesSkip: async (id: string, step: string, summary: string): Promise<StepSkipped | { error: string }> => {
      const s = stepOf(id, step);
      if (!s) return err(`“${step}” isn't a step of this pipeline.`);
      if (!String(summary ?? "").trim()) return err("Say what the next steps should be told in its place.");
      s.status = "done";
      const v = find(id)!;
      changed(v, { kind: "recovered", at: Date.now(), step, title: s.title, did: "skipped" });
      return { steps: [], redacted: 0, run: carryOnAfter(v, step) };
    },
    pipelinesReplace: async (id: string, step: string, change: StepReplacement): Promise<StepRecovered | { error: string }> => {
      const s = stepOf(id, step);
      if (!s) return err(`“${step}” isn't a step of this pipeline.`);
      if (change?.agent) s.agent = change.agent;
      if (change?.model !== undefined) s.model = change.model;
      const v = find(id)!;
      changed(v, { kind: "recovered", at: Date.now(), step, title: s.title, did: "replaced" });
      return { step: { id: step, title: s.title } as never, did: change?.agent ? "fresh" : "restarted", said: `“${s.title}” goes on with its wires.`, run: carryOnAfter(v, step) };
    },
    pipelinesRunAgain: async (id: string, ticket: string | { id: string }): Promise<LayOutReply | { error: string }> => {
      const v = find(id);
      if (!v) return gone();
      const t = typeof ticket === "string" ? ticket : ticket?.id;
      if (!t) return err("Say the ticket to run it again on.");
      changed(v, { kind: "recovered", at: Date.now(), step: v.steps[0].id, title: v.steps[0].title, did: "ranAgain", ticket: t });
      return { steps: [], wires: [], started: null, notes: [`Laid out “${v.summary.name}” again on #${t}.`] };
    },
    pipelinesCheck: async (ops: DraftOp[]): Promise<DraftCheck> => ({
      diff: (ops ?? []).map((o, i) => ({ sign: o.kind === "removeWire" ? "−" : o.kind === "insertStep" || o.kind === "addWire" ? "+" : "~", text: o.kind, op: i })),
      health: { problems: [], passed: ["Every change can be made as the rules stand", "Every wire reaches a step", "No message waiting on a wire is lost", "Every step that hasn't started has a repo"] },
      seen: `preview-${(ops ?? []).length}`,
    }),
    pipelinesApply: async (id: string, ops: DraftOp[], seen: string): Promise<DraftApplyReply | { error: string }> => {
      if (!find(id)) return gone();
      if (seen !== `preview-${(ops ?? []).length}`) return { refused: "The pipeline changed since you started editing: review again.", changed: true };
      const applied: AppliedSummary = { token: `applied-${++token}`, at: Date.now(), lines: ops.map((o) => ({ sign: "~" as const, text: o.kind })), undoRefused: null };
      history.set(id, [applied, ...(history.get(id) ?? [])]);
      emit("onPipelinesChanged");
      return { applied, note: null };
    },
    pipelinesUndoApply: async (id: string, t: string): Promise<UndoApplyReply> => {
      const list = history.get(id) ?? [];
      if (!list.some((e) => e.token === t)) return { refused: "That Apply can't be undone any more." };
      history.set(id, list.filter((e) => e.token !== t));
      emit("onPipelinesChanged");
      return { undone: t, left: [] };
    },
    pipelinesHistory: async (id: string) => (find(id) ? clone(history.get(id) ?? []) : gone()),
    pipelinesList: async (): Promise<PipelineList> => ({ pipelines: views.map((v) => clone(v.summary)), problems: [...problems] }),
    pipelinesGet: async (id: string) => {
      const v = find(id);
      return v ? clone(v) : err("That pipeline isn't on the landscape any more: the wires that made it were removed or changed.");
    },
    pipelinesRename: async (id: string, raw: string) => {
      const v = find(id);
      if (!v) return err("That pipeline isn't on the landscape any more: the wires that made it were removed or changed.");
      const name = String(raw ?? "").trim();
      if (name.length > PIPELINE_NAME_MAX) return err(`That name is ${name.length} characters; the most is ${PIPELINE_NAME_MAX}.`);
      const was = v.summary.name;
      v.summary.name = name || v.steps[0]?.title || "Pipeline";
      v.summary.named = !!name;
      v.activity.unshift({ kind: "renamed", at: Date.now(), name: name || null, was });
      emit("onPipelinesChanged");
      return { summary: clone(v.summary), unsaved: null } satisfies PipelineRenamed;
    },
  };
}

// ---- Edit mode over the preview's own world (PipelineEditMode.tsx) ----------------------------------------------

/** The laid-out lanes' pipeline (?lsWires&lsPlan=lanes&lsLaid, livePipelines.ts), which Edit mode's fixtures edit. */
export const LANES_PIPE = "pipe-ln-orch";

/**
 * The mock's draft on the laid-out lanes (PipeEdit.dc.html): "Security review" put between Production host and Data
 * move with no repo of its own (its health asks for one: Use backoffice), and CST on VMs moved to Claude on Opus.
 */
export const MOCK_DRAFT: DraftOp[] = [
  { kind: "insertStep", key: "new:step1", after: "ln-prod", before: "ln-data", title: "Security review", repoPath: null },
  { kind: "editStep", step: "ln-cst", edit: { agent: "claude", model: "opus", effort: null } },
];

/**
 * ?pipeEdit=draft|conflict|failed|history|canvas|blocking|stale: the mock's draft staged in the window's prefs (DRAFTS_PREF) before the window
 * reads them. Called once the preview's localStorage is set up (a first visit clears it).
 */
export function stageEditFixture(params: URLSearchParams, set: (key: string, value: unknown) => void): void {
  const mode = params.get("pipeEdit");
  if (mode === "draft" || mode === "conflict" || mode === "failed" || mode === "history" || mode === "canvas") set(DRAFTS_PREF, { [LANES_PIPE]: MOCK_DRAFT });
  // =blocking: and Pathlight socket → CST on VMs taken away, losing the message waiting on it, which blocks Apply
  if (mode === "blocking") set(DRAFTS_PREF, { [LANES_PIPE]: [...MOCK_DRAFT, { kind: "removeWire", wire: "lw3" }] });
  // =stale: and a change to a step that isn't in the pipeline, which Edit mode drops and says so
  if (mode === "stale") set(DRAFTS_PREF, { [LANES_PIPE]: [...MOCK_DRAFT, { kind: "editStep", step: "ln-gone", edit: { prompt: "Check the old hosts." } }] });
}

const sentenceOf = (s: string) => (/[.!?:]$/.test(s.trim()) ? s.trim() : `${s.trim()}.`);

/**
 * Edit mode's calls answered over `world` (the preview's landscape, sessions and wires, as main's PipelineEdits reads
 * them): pipelines:check by the shared checks main makes (checkDraft), Apply refused as main refuses it (a changed
 * fingerprint, a blocking problem) and otherwise kept in History, Undo and History as main answers them. An Apply here
 * changes nothing in the world. ?pipeEdit picks what happens:
 * - =conflict: the first Apply finds the pipeline changed underneath (its fingerprint moves on, so it's checked again);
 * - =failed: the Apply fails at its last change, those before it taken back;
 * - =history: History holds two earlier Applies, the newest undoable, the older not ("“Security review” has started").
 */
export function draftEditApi(emit: Emit, params: URLSearchParams, world: () => DraftWorld): Record<string, (...a: any[]) => any> {
  const mode = params.get("pipeEdit");
  let rev = 0;
  let conflicted = false;
  let n = 0;
  const now = Date.now();
  const seeded: AppliedSummary[] = [
    { token: "applied-h2", at: now - 12 * min, lines: [{ sign: "~", text: "“UAT host” starts in Accept edits instead of Ask as usual" }], undoRefused: null },
    {
      token: "applied-h1",
      at: now - 50 * min,
      lines: [
        { sign: "+", text: "Added “Security review” after Production host" },
        { sign: "+", text: "Handoff Production host → Security review" },
      ],
      undoRefused: "“Security review” has started or gone since",
    },
  ];
  const history = new Map<string, AppliedSummary[]>(mode === "history" ? [[LANES_PIPE, seeded]] : []);
  const check = (ops: DraftOp[]): DraftCheck => {
    const c = checkDraft(readDraft(ops ?? []), world());
    return { ...c, seen: `${c.seen}-r${rev}` };
  };
  const fails = (e: unknown) => err(e instanceof Error ? e.message : String(e));
  return {
    pipelinesCheck: async (ops: DraftOp[]): Promise<DraftCheck | { error: string }> => {
      try {
        return check(ops);
      } catch (e) {
        return fails(e);
      }
    },
    pipelinesApply: async (id: string, ops: DraftOp[], seen: string): Promise<DraftApplyReply | { error: string }> => {
      let c: DraftCheck;
      try {
        c = check(ops);
      } catch (e) {
        return fails(e);
      }
      if (mode === "conflict" && !conflicted) {
        conflicted = true;
        rev++;
        return { refused: "The pipeline changed since you started editing: review again.", changed: true };
      }
      if (c.seen !== seen) return { refused: "The pipeline changed since you started editing: review again.", changed: true };
      const blocking = c.health.problems.filter((p) => p.blocks);
      if (blocking.length) return { refused: `${blocking.length === 1 ? "One thing" : `${blocking.length} things`} to fix before Apply: ${blocking[0].text}`, health: c.health };
      if (mode === "failed") {
        const i = ops.length - 1;
        const why = "Claude on this Mac doesn't offer “opus”: pick one it lists, or leave the model out for its default";
        const line = c.diff.find((l) => l.op === i)?.text;
        const after = i > 0 ? " The changes before it were taken back, so nothing was applied." : " Nothing was applied.";
        return { refused: `Change ${i + 1} of ${ops.length}${line ? ` (${line})` : ""} couldn't be made: ${sentenceOf(why)}${after}`, failed: { op: i, why } };
      }
      const applied: AppliedSummary = { token: `applied-${++n}`, at: Date.now(), lines: c.diff.map(({ sign, text }) => ({ sign, text })), undoRefused: null };
      history.set(id, [applied, ...(history.get(id) ?? [])]);
      emit("onPipelinesChanged");
      return { applied, note: null };
    },
    pipelinesUndoApply: async (id: string, token: string): Promise<UndoApplyReply> => {
      const list = history.get(id) ?? [];
      const e = list.find((x) => x.token === token);
      if (!e) return { refused: "That Apply can't be undone any more." };
      if (e.undoRefused) return { refused: `It can't be undone: ${sentenceOf(e.undoRefused)}` };
      history.set(
        id,
        list.filter((x) => x.token !== token)
      );
      emit("onPipelinesChanged");
      return { undone: token, left: [] };
    },
    pipelinesHistory: async (id: string) => clone(history.get(id) ?? []),
  };
}
