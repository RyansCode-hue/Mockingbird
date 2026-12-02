import type { PipelineRuns } from "./pipelineRuns";
import type { WireDelivery } from "./wireDelivery";
import { isObj, own } from "../shared/landscape";
import { pipelineTemplateOf } from "../shared/pipelineEdit";
import { readRunOptions, stepStatus, type DeliveryEvent, type RunStall } from "../shared/pipelineRuns";
import type { LayOutReply, LayOutRequest, DraftShape, TemplateDraft } from "../shared/pipelineTemplates";
import type { RunCarriedOn, RunReply, SendReadyItem, SendReadyReply, StepRecovered, StepReplacement, StepSkipped } from "../shared/pipelineApi";
import { AGENT_KINDS, AGENT_NAME, ticketIdOf, type AgentKind, type ModelChange, type ModelSet, type SessionInfo, type SessionStatus, type StepEdit, type StepStarted } from "../shared/types";
import type { Area } from "../shared/landscape";
import type { FinishOutcome, WireBook } from "../shared/wires";

/**
 * Unattended runs and a pipeline's recovery (the pipeline overhaul's S2): Send all ready, Run unattended with its
 * budget and stop rules, and Retry, Re-run from here, Skip and continue, Replace step with… and Run again on another
 * ticket. What a run may send is decided where every send is (wireDelivery's automatic, through GateContext.runGrant);
 * here are what stops a run, what carries it on, and the window's calls, each through the paths a person's own act takes.
 *
 * Every stop rule is on (STOP_RULES): a step asking something (a question, a permission prompt), a step failing or
 * exiting before it finished, the budget spent, a feedback wire at its round limit, a send that fails or can't go by
 * itself. Once a person deals with what stopped it, the run carries on by itself, within its budget: answering the step
 * that asked, or recovering the step it stopped at (Retry, Re-run from here, Skip and continue, Replace). A run they
 * paused waits for Resume.
 */

export interface PipelineRunnerDeps {
  runs: Pick<PipelineRuns, "pipeline" | "startRun" | "pauseRun" | "resumeRun" | "stopRun" | "notResumed" | "stall" | "answered" | "runOf" | "grant" | "refresh" | "recovered">;
  delivery: Pick<WireDelivery, "send" | "carryOn">;
  sessions: { list(): SessionInfo[]; resumable(): SessionInfo[]; planned(): SessionInfo[] };
  /** The wire book now (its notes say which steps finished), or null when it can't be read. */
  book(): WireBook | null;
  /** Finish session `s`'s step as a person's Finish step does (WireTools.finish with "you"). */
  finish(s: SessionInfo, summary: string): Promise<FinishOutcome>;
  /** Start not-started step `id` with its own prompt (index.ts's startStep). */
  start(id: string): Promise<StepStarted>;
  /**
   * A fresh session in `s`'s folder, group and ticket (Start fresh), running `o`, told `o.prompt` as it starts, and
   * taking `s`'s wires and note (all or none); one whose wires couldn't move is let go again, and that throws why.
   */
  fresh(s: SessionInfo, o: { agent: AgentKind; model: string | null; effort: string | null; title: string; prompt: string }): Promise<SessionInfo>;
  /** PipelineEdits.setModel and editStep: checked against what this Mac's agents offer. */
  setModel(id: string, change: ModelChange): Promise<ModelSet>;
  editStep(id: string, edit: StepEdit): Promise<SessionInfo>;
  /** What wire `wire` sends with `body` (WireTools.messageFor): Mockingbird's label and fence around it. */
  frame(wire: string, body: string): { text: string } | { refused: string };
  /** templates:draft and templates:layOut, as the window's Save as template and Lay out reach them. */
  draft(ids: string[], shape: DraftShape): TemplateDraft;
  layOut(req: LayOutRequest): Promise<LayOutReply>;
  /** Where to make area `area` for a lay-out when the landscape has none (newAreaPatch), or null when it's there. */
  newArea(area: string, repo: string | null): Area | null;
  ticketTitleOf(id: string): string | null;
  log(context: string, err: unknown): void;
}

/** The most messages one Send all ready sends. */
export const SEND_READY_MAX = 50;

const errText = (err: unknown): string => (err instanceof Error ? err.message : String(err));
const quoted = (s: Pick<SessionInfo, "title" | "ticketTitle">) => `“${s.ticketTitle ?? s.title}”`;

export class PipelineRunner {
  constructor(private readonly d: PipelineRunnerDeps) {}

  private all(): SessionInfo[] {
    return [...this.d.sessions.list(), ...this.d.sessions.resumable(), ...this.d.sessions.planned()];
  }

  private session(id: string): SessionInfo | undefined {
    return this.all().find((s) => s.id === id);
  }

  private titleOf(id: string): string {
    const s = this.session(id);
    return s ? quoted(s) : `“${id}”`;
  }

  // ---- what stops a run, and what carries it on --------------------------------------------

  /** The run covering session `id`, its pipeline's steps brought up to date once when it isn't found by them as last seen. */
  private runOf(id: string): string | null {
    const found = this.d.runs.runOf(id);
    if (found) return found.pipeline;
    this.d.runs.refresh();
    return this.d.runs.runOf(id)?.pipeline ?? null;
  }

  /** Stop the run covering session `id` for a person, saying why, when one is going and `s.rule` is one it stops at. */
  private stopFor(id: string, s: RunStall): void {
    const pipeline = this.runOf(id);
    if (pipeline && this.d.runs.stall(pipeline, s)) this.d.log("pipelines", `${pipeline}'s unattended run stopped for you: ${s.why}`);
  }

  /** Pipeline `pipeline`'s run goes on with what waits on its wires, each as its gate and the run allow. */
  private carryOn(pipeline: string): void {
    try {
      this.d.delivery.carryOn(this.d.runs.pipeline(pipeline).view.wires.map((w) => w.id));
    } catch (err) {
      this.d.log(`pipelines: ${pipeline}'s run couldn't carry on with what waits`, err);
    }
  }

  /**
   * A session's status changed (SessionManager.onStatusChanged): asking something stops the run covering it; answered,
   * a run it stopped carries on by itself; its process ending before its step finished stops the run.
   */
  statusChanged(info: SessionInfo, before: SessionStatus): void {
    try {
      if (before === "waiting" && info.status !== "waiting" && info.status !== "dead") {
        const pipeline = this.d.runs.answered(info.id);
        if (pipeline) this.carryOn(pipeline);
        return;
      }
      if (info.status === "waiting" && before !== "waiting") {
        return this.stopFor(info.id, { rule: "asks", step: info.id, why: `${quoted(info)} asks you something${info.waitingReason ? `: ${info.waitingReason}` : ""}` });
      }
      if (info.status === "dead" && before !== "dead") {
        // one that finished its step and then stopped (closed, or its agent quit) has nothing left to do
        const note = this.d.book()?.notes ? own(this.d.book()!.notes, info.id) : undefined;
        if (stepStatus(info, false, note) === "done") return;
        const code = typeof info.exitCode === "number" ? ` with code ${info.exitCode}` : "";
        this.stopFor(info.id, { rule: "fails", step: info.id, why: `${quoted(info)} exited${code} before it finished its step` });
      }
    } catch (err) {
      this.d.log(`pipelines: ${info.id}'s status change couldn't be checked against its run`, err);
    }
  }

  /** Not-started step `id` didn't start (a run's send, or anyone's): the run covering it stops. */
  startFailed(id: string, why: string): void {
    try {
      this.stopFor(id, { rule: "fails", step: id, why: `${this.titleOf(id)} didn't start: ${why}` });
    } catch (err) {
      this.d.log(`pipelines: ${id}'s failed start couldn't be checked against its run`, err);
    }
  }

  /**
   * A delivery moved on (wireDelivery's onDelivery): what was sent by itself and then held, failed, or left in its
   * other end's prompt stops the run covering it, under the stop rule the hold says (a flagged message always stops it).
   */
  delivered(e: DeliveryEvent): void {
    if (!e.automatic || (e.state !== "held" && e.state !== "failed" && e.state !== "placed")) return;
    try {
      let grant = this.d.runs.grant(e);
      if (!grant) {
        this.d.runs.refresh();
        grant = this.d.runs.grant(e);
      }
      if (!grant) return;
      const rule = e.state === "held" ? e.rule : (e.rule ?? "sends");
      const what = e.state === "placed" ? "is in its prompt for you to send" : e.state === "failed" ? "wasn't sent" : "waits for you";
      const s: RunStall = { step: e.to, wire: e.wire, why: `The handoff to ${this.titleOf(e.to)} ${what}${e.why ? `: ${e.why.replace(/\.$/, "")}` : ""}`, ...(rule ? { rule } : {}) };
      if (this.d.runs.stall(grant.pipeline, s)) this.d.log("pipelines", `${grant.pipeline}'s unattended run stopped for you: ${s.why}`);
    } catch (err) {
      this.d.log(`pipelines: ${e.wire}'s ${e.state} delivery couldn't be checked against its run`, err);
    }
  }

  // ---- the window's calls -------------------------------------------------------------------

  /**
   * Send all ready: exactly the messages the window showed (`itemsRaw`, each a wire and its pending), each as a
   * person's Send of it unedited, answered on its own. One the pipeline no longer holds, replaced since, or refused is
   * answered so and the rest go. A stopped other end is started only when it's a step not started; one to resume or
   * reopen comes back refused with `start`, for the window to ask about its cost.
   */
  async sendReady(idRaw: unknown, itemsRaw: unknown): Promise<SendReadyReply> {
    const items = readItems(itemsRaw);
    const p = this.d.runs.pipeline(idRaw);
    const inside = new Set(p.view.wires.map((w) => w.id));
    const sent = await Promise.all(
      items.map(async (it) => {
        if (!inside.has(it.wire)) return { ...it, reply: { refused: "That wire isn't in this pipeline any more." } };
        const w = own(this.d.book()?.links ?? {}, it.wire);
        // a pending replaced since is refused by the send, saying so
        const body = w?.pending?.id === it.pending ? w.pending.body : "";
        try {
          return { ...it, reply: await this.d.delivery.send(it.wire, it.pending, body) };
        } catch (err) {
          this.d.log(`pipelines: Send all ready on ${p.id}, ${it.wire}'s ${it.pending}`, err);
          return { ...it, reply: { refused: `It wasn't sent: ${errText(err)}` } };
        }
      })
    );
    return { sent };
  }

  /** Run unattended on, with `optsRaw` (RunOptions): what waits goes at once, as the run allows. */
  run(idRaw: unknown, optsRaw: unknown): RunReply {
    const r = this.d.runs.startRun(idRaw, readRunOptions(optsRaw));
    this.carryOn(r.summary.id);
    return r;
  }

  pause(idRaw: unknown): RunReply {
    return this.d.runs.pauseRun(idRaw);
  }

  /** Resume a paused or stalled run: what waits goes at once, as the run allows. */
  resume(idRaw: unknown): RunReply {
    const r = this.d.runs.resumeRun(idRaw);
    this.carryOn(r.summary.id);
    return r;
  }

  stop(idRaw: unknown): RunReply {
    return this.d.runs.stopRun(idRaw);
  }

  /** Step `stepRaw` of pipeline `idRaw`, checked: one of its steps, an agent of this Mac's, not working now. */
  private stepOf(idRaw: unknown, stepRaw: unknown, doing: string): { p: ReturnType<PipelineRuns["pipeline"]>; s: SessionInfo } {
    const p = this.d.runs.pipeline(idRaw);
    const id = String(stepRaw ?? "");
    if (!p.steps.includes(id)) throw new Error(`${this.titleOf(id)} isn't a step of this pipeline.`);
    const s = this.session(id);
    if (!s) throw new Error(`This Mac has no session "${id}".`);
    if (s.shell) throw new Error(`${quoted(s)} is a terminal: it has no step to ${doing}.`);
    return { p, s };
  }

  /**
   * What step `step` was last told, as its pipeline's history keeps it: its start prompt and the latest handoff that
   * reached it, the handoff framed as its wire sends it. Throws when neither is kept whole.
   */
  private toldAgain(p: ReturnType<PipelineRuns["pipeline"]>, s: SessionInfo): string {
    const prompt = p.view.handoffs.find((h) => h.kind === "prompt" && h.to === s.id);
    const handoff = p.view.handoffs.find((h) => h.kind === "handoff" && h.to === s.id && (h.state === "sent" || h.state === "placed"));
    if (!prompt && !handoff) throw new Error(`Nothing ${quoted(s)} was told is kept in its pipeline's history, so it can't be told it again: start it fresh from its menu, or skip it.`);
    for (const h of [prompt, handoff]) if (h && h.body === null) throw new Error(`What ${quoted(s)} was told (${h.chars} characters) is too old to be kept whole, so it can't be told it again: start it fresh from its menu, or skip it.`);
    const parts = prompt ? [prompt.body!] : [];
    if (handoff) {
      const framed = handoff.wire ? this.d.frame(handoff.wire, handoff.body!) : { refused: "its wire isn't known" };
      if ("refused" in framed) throw new Error(`The handoff ${quoted(s)} was sent can't be sent again (${framed.refused.replace(/\.$/, "")}): start it fresh from its menu, or skip it.`);
      parts.push(framed.text);
    }
    return parts.join("\n\n");
  }

  /**
   * After a person recovered `steps[0]` (carried on by the rest, when a fresh session took it over): pipeline `id`'s run,
   * stopped for them there, goes on within its budget, as their dealing with what stopped it is all a run waits for. A
   * run they paused, or one stopped for another step that still needs them, stays as it is; that, or a resume refused,
   * is answered and kept in its Activity. Null when no run had stopped.
   */
  private carryOnAfter(id: string, steps: string[]): RunCarriedOn | null {
    let out: RunCarriedOn;
    try {
      const run = this.d.runs.pipeline(id).view.summary.run;
      if (!run || run.state === "stopped" || run.state === "running") return null;
      const elsewhere = run.state === "stalled" ? this.stoppedElsewhere(run.stalled, steps) : null;
      if (run.state === "paused") out = { resumed: false, why: "Its unattended run is paused: it goes on once you resume it" };
      else if (elsewhere) out = { resumed: false, why: `Its unattended run stopped for ${elsewhere}, which still needs you: it goes on once that's dealt with, or once you resume it` };
      else {
        this.resume(id);
        return { resumed: true };
      }
    } catch (err) {
      out = { resumed: false, why: `Its unattended run didn't go on: ${errText(err).replace(/\.$/, "")}` };
    }
    try {
      const kept = this.d.runs.notResumed(id, steps[0], out.why);
      if (kept.unsaved) this.d.log(`pipelines: ${id}'s run, left stopped after ${steps[0]} was recovered, is in its Activity only until Mockingbird quits`, new Error(kept.unsaved));
    } catch (err) {
      this.d.log(`pipelines: ${id}'s run, left stopped after ${steps[0]} was recovered (${out.why}), couldn't be kept in its Activity`, err);
    }
    return out;
  }

  /** The step stall `s` stopped for, when it's none of `steps` nor an end of the wire it names: what still needs a person. */
  private stoppedElsewhere(s: RunStall | undefined, steps: string[]): string | null {
    if (!s?.step) return null;
    const w = s.wire ? own(this.d.book()?.links ?? {}, s.wire) : undefined;
    const involved = [s.step, w?.from, w?.to];
    return steps.some((x) => involved.includes(x)) ? null : this.titleOf(s.step);
  }

  /**
   * Retry step `stepRaw`: one not started is started with its own prompt; one that ran starts again as a fresh
   * conversation in its folder (never its crashed one resumed), told its recorded start prompt and handoff again, and
   * taking its wires. Either way its pipeline's run then carries on (carryOnAfter), so what it finishes with goes on;
   * "rerun" (Re-run from here) differs only in how its Activity names it.
   */
  async retry(idRaw: unknown, stepRaw: unknown, modeRaw: unknown): Promise<StepRecovered> {
    if (modeRaw !== "retry" && modeRaw !== "rerun") throw new Error('Retry is "retry" or "rerun"');
    const { p, s } = this.stepOf(idRaw, stepRaw, "retry");
    if (this.d.sessions.list().some((x) => x.id === s.id && x.status !== "dead")) throw new Error(`${quoted(s)} is running: retry it once it has stopped.`);
    let out: Omit<StepRecovered, "run">;
    if (s.planned) {
      const r = await this.d.start(s.id);
      out = { step: r.info, did: "started", said: `${quoted(s)} started with its prompt.${r.stageWhy ? ` ${r.stageWhy}.` : ""}` };
    } else {
      const prompt = this.toldAgain(p, s);
      const next = await this.d.fresh(s, { agent: s.agent ?? "claude", model: s.model ?? null, effort: s.effort ?? null, title: s.title, prompt });
      out = { step: next, did: "fresh", said: `${quoted(s)} started again as a fresh conversation in its folder, told what it was told before, with its wires.` };
    }
    this.d.runs.recovered(s.id, modeRaw === "rerun" ? "reran" : "retried", out.step.id !== s.id ? { as: out.step.id } : {});
    return { ...out, run: this.carryOnAfter(p.id, [s.id, out.step.id]) };
  }

  /** Skip and continue: step `stepRaw` finished with `summaryRaw`, as a person's Finish step does; its pipeline's run carried on. */
  async skip(idRaw: unknown, stepRaw: unknown, summaryRaw: unknown): Promise<StepSkipped> {
    if (typeof summaryRaw !== "string" || !summaryRaw.trim()) throw new Error("Say what the next steps should be told in its place.");
    const { p, s } = this.stepOf(idRaw, stepRaw, "skip");
    const r = await this.d.finish(s, summaryRaw);
    if ("refused" in r) return r;
    this.d.runs.recovered(s.id, "skipped");
    return { ...r, run: this.carryOnAfter(p.id, [s.id]) };
  }

  /**
   * Replace step `stepRaw` with another agent, model or effort, its wires kept: a step not started has its spec edited;
   * the same agent restarts in place on the new model (or keeps it on its record, closed); another agent starts as a
   * fresh session in its folder, told what the step was told, taking its wires.
   */
  async replace(idRaw: unknown, stepRaw: unknown, raw: unknown): Promise<StepRecovered> {
    const change = readReplacement(raw);
    const { p, s } = this.stepOf(idRaw, stepRaw, "replace");
    const agent = change.agent ?? s.agent ?? "claude";
    const models: ModelChange = { ...(change.model !== undefined ? { model: change.model } : {}), ...(change.effort !== undefined ? { effort: change.effort } : {}) };
    let out: Omit<StepRecovered, "run">;
    if (s.planned) {
      const info = await this.d.editStep(s.id, { ...(change.agent ? { agent: change.agent } : {}), ...models });
      out = { step: info, did: "edited", said: `${quoted(s)} will start on ${AGENT_NAME[agent]}${info.model ? ` (${info.model})` : ""}.` };
    } else if (agent === (s.agent ?? "claude")) {
      if (!Object.keys(models).length) throw new Error(`${quoted(s)} runs ${AGENT_NAME[agent]} already: say another agent, model or effort.`);
      const r = await this.d.setModel(s.id, models);
      out = { step: r.info, did: r.did, said: r.did === "restarted" ? `${quoted(s)} restarted in place on its new model.` : `${quoted(s)} keeps its new model for when it's reopened.` };
    } else {
      if (this.d.sessions.list().some((x) => x.id === s.id && x.status !== "dead")) throw new Error(`${quoted(s)} is running: replace it with another agent once it has stopped.`);
      const prompt = this.toldAgain(p, s);
      const next = await this.d.fresh(s, { agent, model: change.model ?? null, effort: change.effort ?? null, title: s.title, prompt });
      out = { step: next, did: "fresh", said: `${quoted(s)} goes on in ${AGENT_NAME[agent]}, a fresh session in its folder told what it was told before, with its wires.` };
    }
    this.d.runs.recovered(s.id, "replaced", out.step.id !== s.id ? { as: out.step.id } : {});
    return { ...out, run: this.carryOnAfter(p.id, [s.id, out.step.id]) };
  }

  /**
   * Run again on another ticket: the pipeline as a template (pipelineTemplateOf, then templates:draft, as Save as
   * template keeps it), laid out on `ticketRaw` in that ticket's area, made when it has none, its steps' worktrees in
   * its first step's repo. What the template couldn't keep is said with the lay-out's notes.
   */
  async runAgain(idRaw: unknown, ticketRaw: unknown): Promise<LayOutReply> {
    const ticket = readTicket(ticketRaw);
    const p = this.d.runs.pipeline(idRaw);
    const byId = new Map(p.known.map((s) => [s.id, s]));
    const stages: { word: string; steps: SessionInfo[] }[] = [];
    for (const st of p.view.steps) {
      const s = byId.get(st.id);
      if (!s) continue;
      (stages[st.stage] ??= { word: st.stageWord, steps: [] }).steps.push(s);
    }
    const plan = pipelineTemplateOf(stages.filter(Boolean));
    if (!plan.ids.length) throw new Error("This pipeline has no steps to lay out again.");
    const draft = this.d.draft(plan.ids, { perTicket: plan.perTicket, others: plan.others, orchestrator: plan.orchestrator });
    const repo = plan.ids.map((id) => byId.get(id)?.repoPath).find((r): r is string => !!r) ?? null;
    const area = ticket.id;
    const newArea = this.d.newArea(area, repo);
    const r = await this.d.layOut({
      name: p.view.summary.name,
      template: draft.body,
      ticketId: ticket.id,
      ticketTitle: ticket.title ?? this.d.ticketTitleOf(ticket.id),
      ...(ticket.description ? { ticketDescription: ticket.description } : {}),
      repoPath: repo,
      area,
      ...(newArea ? { newArea } : {}),
    });
    this.d.runs.recovered(p.steps[0], "ranAgain", { ticket: ticket.id });
    return { ...r, notes: [...plan.simplified, ...draft.notes, ...r.notes] };
  }
}

/** Send all ready's messages from another process, checked, or throws. */
function readItems(raw: unknown): SendReadyItem[] {
  if (!Array.isArray(raw) || !raw.length) throw new Error("Say which messages to send: each a wire and its pending, as shown.");
  if (raw.length > SEND_READY_MAX) throw new Error(`Send all ready sends at most ${SEND_READY_MAX} messages at once.`);
  const seen = new Set<string>();
  return raw.map((x, i) => {
    if (!isObj(x) || typeof x.wire !== "string" || !x.wire || typeof x.pending !== "string" || !x.pending) throw new Error(`Message ${i + 1} isn't a wire and its pending.`);
    if (seen.has(x.wire)) throw new Error(`Message ${i + 1} is on a wire named twice: a wire sends one message at a time.`);
    seen.add(x.wire);
    return { wire: x.wire, pending: x.pending };
  });
}

/** Replace step with…'s change, checked: another agent, model or effort, at least one. */
function readReplacement(raw: unknown): StepReplacement {
  if (!isObj(raw)) throw new Error("Say the agent, model or effort to replace it with.");
  const extra = Object.keys(raw).find((k) => !["agent", "model", "effort"].includes(k));
  if (extra) throw new Error(`A step is replaced with an agent, a model or an effort, not ${JSON.stringify(extra)}.`);
  const out: StepReplacement = {};
  if (raw.agent !== undefined) {
    if (!AGENT_KINDS.includes(raw.agent as AgentKind)) throw new Error(`There's no agent ${JSON.stringify(raw.agent)}: a step runs Claude or Codex.`);
    out.agent = raw.agent as AgentKind;
  }
  for (const k of ["model", "effort"] as const) {
    const v = raw[k];
    if (v === undefined) continue;
    if (v !== null && typeof v !== "string") throw new Error(`A ${k} is a name, or null for its agent's default.`);
    out[k] = typeof v === "string" && v.trim() ? v.trim() : null;
  }
  if (out.agent === undefined && out.model === undefined && out.effort === undefined) throw new Error("Say the agent, model or effort to replace it with.");
  return out;
}

/** Run again's ticket: its id, or its id with the title and description the board has. */
function readTicket(raw: unknown): { id: string; title: string | null; description: string | null } {
  const v = isObj(raw) ? raw : { id: raw };
  const id = typeof v.id === "string" || typeof v.id === "number" ? ticketIdOf(String(v.id).trim()) : "";
  if (!id || id.includes("/")) throw new Error("Say the ticket to run it again on.");
  const text = (x: unknown) => (typeof x === "string" && x.trim() ? x.trim() : null);
  return { id, title: text(v.title), description: text(v.description) };
}
