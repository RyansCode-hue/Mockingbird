import { randomBytes } from "crypto";
import type { LandscapeStore } from "./landscape";
import type { QueueOutcome, QueueReceipt, SessionManager } from "./sessions";
import { refuseTakenOver, type UntakenWireCall } from "./takenOverGuard";
import { redactedFlag } from "./wirePrompt";
import { filledFrom, titleAcross, usesSummary, type FinishFill, type MergeFill } from "./wireTools";
import { isObj, own, put } from "../shared/landscape";
import type { SessionInfo, StepStarted } from "../shared/types";
import { outsideRoomSandbox } from "../shared/team/livePanes";
import type { DeliveryEvent, DeliveryEventState, StopRule } from "../shared/pipelineRuns";
import {
  AUTOMATIC_HOPS,
  carriesWork,
  countedFor,
  finishPlan,
  gateOf,
  isSending,
  LAID_DELIVERY,
  mergePlan,
  queuedRefusal,
  restoredWire,
  runGrantOf,
  verdictRefusal,
  WIRE_BODY_MAX,
  wiresInOrder,
  type DeliveryState,
  type FinishedStep,
  type FinishOutcome,
  type Gate,
  type GateContext,
  type RunGrant,
  type SendReply,
  type SourceNote,
  type Wire,
  type WireBook,
  type WireDelivery as Delivery,
  type WirePending,
  type WireReply,
} from "../shared/wires";

/**
 * How a pending at a wire's gate reaches the session at its other end (docs/landscape-wires.md, section 3): the
 * ledger in the wire book, a person's Send and the automatic gate's guards, the round limit, starting the other end, and
 * settling what a run left mid-send. Everything goes through the other end's own queue (deliverAgentMessage), whose
 * receipt (QueueReceipt) is what the wire goes by.
 *
 * Nothing sends twice: the pending's id is the key, and each step is written to landscape.json before it's taken. A
 * Send is checked and written ahead (queued, its round and hops counted) before anything is awaited, so a second Send of
 * that pending finds it on its way; its paste is written down (pasting) just before it's made, and one that can't be
 * isn't made. Each send has an attempt of its own, which its receipt answers to, so a message from an earlier send of
 * the same pending is never pasted for a later one. What a run leaves queued never reached its end; what it leaves
 * pasting may have, and a person settles it. Nothing is sent as a run starts.
 */

// shared, so the Finish step popover says when an automatic gate will ask
export { AUTOMATIC_HOPS };

/** How long a Send waits for its stopped other end to start before it gives up, sending nothing. */
export const START_WAIT_MS = 60_000;
/** How often a send that started its other end asks whether its room sandbox has confirmed (sandboxSettled). */
const SANDBOX_POLL_MS = 200;

/**
 * The prompt the other end receives for `body`: Mockingbird's label, naming the source and saying whether a person sent
 * it, then the body fenced so it can't pass for anything else (W2's wirePrompt.ts; docs/landscape-wires.md, section 4).
 */
export type FrameWire = (o: { wireId: string; wire: Wire; from: SessionInfo; to: SessionInfo; body: string; automatic: boolean }) => string;

/**
 * Who finished a step: the source's agent (finish_step), a person (Finish step), or a PR merging (W16); or "run", an
 * unattended run going on with what waits (turned on, resumed, or carrying on once the step it stopped at was
 * answered). An automatic gate sends an agent's once per prompt the source took; the others as they come.
 */
export type OfferOrigin = "agent" | "person" | "merge" | "run";
export interface OfferHow {
  origin: OfferOrigin;
  /** Why an automatic gate mustn't send this one, and it waits for a person (a merge found as the app started). */
  hold?: string;
}

export interface WireDeliveryOptions {
  store: Pick<LandscapeStore, "wires" | "editWires" | "wiresWriteRefusal">;
  /** The rules' view of the sessions now (WireService.context). */
  context: (book: WireBook) => GateContext;
  sessions: Pick<SessionManager, "list" | "resumable" | "resume" | "deliverAgentMessage" | "promptCount" | "withdraw" | "holds" | "guardsOf">;
  /** Reopen closed session `id`, as the window's Reopen does (index.ts's reopenSession); null when it has no record. */
  reopen: (id: string) => Promise<SessionInfo | null>;
  /**
   * Start not-started step `id` from upstream session `from`'s commit as it is now (SessionManager.startPlanned, by
   * index.ts's startStep), with what couldn't be done to its ticket's stage; left out, a send to one is refused.
   */
  startPlanned?: (id: string, from: string) => Promise<StepStarted>;
  /** Whether a message to this session is submitted or left in its prompt: its area's message mode. A person's Send always submits. */
  submits: (target: SessionInfo) => boolean;
  /** What the other end is sent (WireTools.messageFor, in index.ts); a throw fails the send with its message. */
  frame: FrameWire;
  /** The take-over check (TakeoverService.takenOverRefusal); null when team rooms didn't start. */
  takenOver: () => ((id: string, doing: string) => string | null) | null;
  log: (context: string, err: unknown) => void;
  /** Tell the user about session `sessionId`'s wire, under the notification settings. */
  notify: (sessionId: string, title: string, body: string) => void;
  /**
   * A pending's delivery reached queued, sent, placed, failed or held, with the body it carries then: what a pipeline's
   * history keeps (PipelineRuns.delivered), as the book lets a sent body go. Told once the book says so, or, for what
   * the other end's queue settled, as it happened; one that throws is logged and changes nothing here.
   */
  onDelivery?: (e: DeliveryEvent) => void;
  /**
   * Unattended runs' count (PipelineRuns.spend): one send of pipeline `pipeline`'s run counted in pipeline-runs.json
   * before the send is written to the wire book, or why it waits instead and the stop rule that is. Left out, a run
   * covering a wire (GateContext.runGrant) sends nothing by itself.
   */
  runs?: { spend(pipeline: string): { refused: string; rule?: StopRule } | null };
  newId?: () => string;
}

/** A send checked and written ahead, ready to go to its other end. */
interface Go {
  wireId: string;
  /** The pending's id, which its delivery is under. */
  id: string;
  /** This send's own, which its delivery carries and its receipt answers to. */
  attempt: string;
  from: string;
  to: string;
  body: string;
  automatic: boolean;
  /** A person agreed to start the other end if it's stopped. */
  start: boolean;
  /** Its receipt has been heard from: the message reached the other end's queue. */
  heard?: boolean;
  /** A not-started step this send started, whose ticket's stage couldn't be moved or shown: said with the send's answer. */
  started?: string;
}

/** The send on its way on a wire, this run: from just before its write-ahead until its end is settled. */
interface Flight {
  id: string;
  attempt: string;
  to: string;
  /** Once it's in the other end's queue. */
  receipt?: QueueReceipt;
}

const withWire = (book: WireBook, id: string, w: Wire): WireBook => {
  const links = { ...book.links };
  put(links, id, w);
  return { ...book, links };
};
/** Whether `w`'s delivery is send `go`'s: its pending, and this attempt at it. */
const ours = (w: Wire | undefined, go: Go): w is Wire & { delivery: Delivery } => !!w && w.delivery?.id === go.id && w.delivery.attempt === go.attempt;
const deliveryOf = (go: Pick<Go, "id" | "attempt" | "automatic">, state: DeliveryState, why?: string): Delivery => ({
  id: go.id,
  state,
  at: Date.now(),
  attempt: go.attempt,
  ...(go.automatic ? { automatic: true as const } : {}),
  ...(why ? { why } : {}),
});
const message = (err: unknown): string => (err instanceof Error ? err.message : String(err));

/** Why a body can't be sent, or null. */
function bodyRefusal(body: unknown): string | null {
  if (typeof body !== "string") return "What's to be sent isn't text.";
  if (!body.trim()) return "There's nothing to send.";
  if (body.length > WIRE_BODY_MAX) return `It's ${body.length} characters; the limit is ${WIRE_BODY_MAX}.`;
  return null;
}

/**
 * Why pending `pendingId` on wire `id` can't be sent now, by a person (`again`: Send again, after it may have arrived),
 * or null. It has to be the one waiting, not on its way, not sent, and its gate has to be ready.
 */
function sendRefusal(id: string, w: Wire, pendingId: string, ctx: GateContext, again: boolean): string | null {
  const b = ctx.end(w.to);
  const to = b ? `“${b.title}”` : "the other end";
  if (ctx.fileRefusal) return ctx.fileRefusal;
  if (isSending(w)) return w.delivery!.id === pendingId ? `It's on its way to ${to} already.` : `Another message on this wire is still on its way to ${to}: send this once it has gone.`;
  if (!w.pending || w.pending.id !== pendingId) {
    if (w.delivery?.id === pendingId && (w.delivery.state === "sent" || w.delivery.state === "placed")) return `That was sent to ${to} already.`;
    return w.pending ? "What was waiting there has been replaced by something newer: send that instead." : "There's nothing waiting on this wire to send.";
  }
  const unconfirmed = w.delivery?.id === pendingId && w.delivery.state === "unconfirmed";
  if (!again && unconfirmed) return `It may have reached ${to} already: send it again, or mark it sent.`;
  if (again && !unconfirmed) return "Send again is for what may have reached the other end already: this one can simply be sent.";
  // sending again: the gate as it is with that settled, its round counted anew
  const gate: Gate = gateOf(id, again ? { ...w, delivery: undefined } : w, ctx);
  if (gate.state === "blocked") return gate.why ?? "This wire is blocked.";
  if (gate.state !== "ready") return "It isn't ready to send.";
  return null;
}

export class WireDelivery {
  /** The send on its way on each wire. The book saying queued or pasting with no flight here for that attempt is what a run that ended, or a write that failed, left behind. */
  private flights = new Map<string, Flight>();
  /** Attempts made this run. */
  private attempts = new Set<string>();
  /** The source's prompt (epoch:seq) each automatic wire last sent for, this run. */
  private fired = new Map<string, string>();
  /** Automatic pendings that came while an earlier one was on its way: tried once that's settled. */
  private waiting = new Map<string, { pendingId: string; how: OfferHow; prompt: string | null }>();
  /** Pendings made this run: the rest in the book are from before it, which an automatic gate never sends. */
  private mine = new Set<string>();
  /** What last stopped `reconcile`, so it's logged once while it lasts. */
  private reconcileProblem = "";

  constructor(private readonly o: WireDeliveryOptions) {}

  private newId(): string {
    const id = (this.o.newId ?? (() => randomBytes(6).toString("hex")))();
    this.mine.add(id);
    return id;
  }

  private newAttempt(): string {
    const a = randomBytes(6).toString("hex");
    this.attempts.add(a);
    return a;
  }

  /** Tell onDelivery that wire `wireId`'s pending `pending` reached `state` carrying `body`; `rule`, the stop rule a hold falls under. */
  private told(wireId: string, w: Pick<Wire, "from" | "to">, pending: string, state: DeliveryEventState, body: string, automatic: boolean, why?: string, rule?: StopRule): void {
    if (!this.o.onDelivery) return;
    try {
      this.o.onDelivery({ wire: wireId, from: w.from, to: w.to, pending, state, body, automatic, ...(why ? { why } : {}), ...(rule ? { rule } : {}), at: Date.now() });
    } catch (err) {
      this.o.log(`wires: ${wireId}'s ${pending} was ${state}, and its pipeline's history wasn't told`, err);
    }
  }

  /**
   * A step's finish (WireTools.planFinish's fill), written in one change: the source's note, the pendings its verdict
   * takes back (one on its way stays), and a new pending on each wire that readies, the plan worked out again inside
   * the write from the book as it is then. Each wire is answered alone: one the rules refuse now, one changed since it
   * was filled in, or one whose body is over the limit is refused, and the rest go on. Only the caller's own wires are
   * in the plan, and only those set to go when it finishes ready. Then each new pending's gate runs: an automatic one
   * sends it, or holds it saying why. `prompt` is the source's prompt as its finish began, for once per prompt.
   * Answers at once: a finish never waits on a gate.
   */
  offer(me: SessionInfo, f: FinishFill | MergeFill, how: OfferHow, prompt: string | null): FinishOutcome {
    if ("merge" in f) return this.offerMerge(me, f, how);
    const noted = (book: WireBook): WireBook => {
      const note: SourceNote = { ...(own(book.notes, me.id) ?? { hops: 0 }), summary: f.note.summary };
      if (f.note.verdict) note.verdict = f.note.verdict;
      else delete note.verdict;
      const notes = { ...book.notes };
      put(notes, me.id, note);
      return { ...book, notes };
    };
    if (f.noWireOut) {
      const r = this.o.store.editWires((book) => ({ book: noted(book) }));
      if ("refused" in r) return { refused: `This workspace has no handoff or feedback wire out, so finishing its step readies nothing, and its summary couldn't be kept either: ${r.refused}${f.noWireOut.unread}` };
      return { refused: `This workspace has no handoff or feedback wire out, so finishing its step readies nothing. Its summary is kept for any workspace that reads its context.${f.noWireOut.unread}`, kept: true };
    }
    const v = f.note.verdict;
    const filled = new Map(f.fills.map((x) => [x.wire, x]));
    let steps: FinishedStep[] = [];
    let verdictWhy = "";
    const recalled: { wire: string; w: Wire; pending: WirePending; why: string }[] = [];
    const r = this.o.store.editWires((book) => {
      // a feedback wire drawn or removed while the fill was made changes what the verdict has to be
      const due = verdictRefusal(me.id, v, book.links);
      if (due) return { refused: (verdictWhy = due) };
      // the book as it is now: a wire changed while its template was being filled in isn't readied with what was read
      const now = this.o.context(book);
      const links = { ...book.links };
      recalled.length = 0;
      steps = finishPlan(me.id, v, now).map((step): FinishedStep => {
        const w = book.links[step.wire];
        const done: FinishedStep = { ...step, toTitle: titleAcross(now, me.id, step.to) };
        // held or passed now, a message still queued at the other end is taken back out unpasted, as removing the wire
        // does; one being pasted is past taking back
        const queued = (step.does === "holds" || step.does === "passes") && !!w.pending && w.delivery?.id === w.pending.id && w.delivery.state === "queued";
        if (queued) {
          const { pending: taken, ...rest } = w;
          const why = `It was taken back before it was pasted: this step finished again with "${v}".`;
          put(links, step.wire, { ...rest, delivery: { ...w.delivery!, state: "failed", at: Date.now(), why } });
          recalled.push({ wire: step.wire, w, pending: taken!, why });
          return { ...done, withdraws: taken!.id };
        }
        if (step.withdraws) {
          const { pending: _taken, ...rest } = w;
          put(links, step.wire, rest);
        }
        if (step.does !== "readies") return done;
        const x = filled.get(step.wire);
        if (!x || x.from !== filledFrom(w)) return { ...done, does: "refused", why: "It was changed while this step was being finished: finish again to ready it." };
        const tooLong = bodyRefusal(x.body.text);
        if (tooLong) return { ...done, does: "refused", why: tooLong };
        const count = (usesSummary(w) ? f.redacted : 0) + x.body.redacted;
        const flags = [...(count ? [redactedFlag(count)] : []), ...x.body.flags];
        const pending: WirePending = { id: this.newId(), body: x.body.text, at: f.note.summary.at, ...(v ? { verdict: v } : {}), flags };
        const next: Wire = { ...w, pending };
        put(links, step.wire, next);
        return { ...done, pending: { id: pending.id, flags }, gate: gateOf(step.wire, next, { ...now, links }).gate };
      });
      return { book: noted({ ...book, links }) };
    });
    if ("refused" in r) return { refused: verdictWhy ? `This workspace's wires changed while its step was being finished, so nothing was: ${verdictWhy}` : `Nothing was finished: ${r.refused}` };
    for (const x of recalled) {
      this.takeBack(x.wire, `was taken back: ${me.id}'s step finished again with "${v}"`);
      this.told(x.wire, x.w, x.pending.id, "failed", x.pending.body, !!x.w.delivery?.automatic, x.why);
    }
    return { steps: this.gates(me, steps, how, prompt, "as this step finished"), redacted: f.redacted };
  }

  /**
   * A pull request merging (WireTools.planMerge's fill), written in one change: each of the source's handoffs set to go
   * when its PR merges, and not yet readied for that PR, gets a pending, the PR's id kept in its `fired` with it, so each
   * merge readies a wire once. The plan is worked out again inside the write (mergePlan): a wire the rules refuse now, or
   * one changed since it was filled in, is refused on its own and left to the next check. The source's note is left
   * alone: a merge has no summary or verdict. Then each gate runs, with `how.hold` when the merge wasn't seen as it happened.
   */
  private offerMerge(me: SessionInfo, f: MergeFill, how: OfferHow): FinishOutcome {
    const filled = new Map(f.fills.map((x) => [x.wire, x]));
    let steps: FinishedStep[] = [];
    const r = this.o.store.editWires((book) => {
      const now = this.o.context(book);
      const links = { ...book.links };
      steps = mergePlan(me.id, f.merge.pr, now).flatMap((step): FinishedStep[] => {
        const x = filled.get(step.wire);
        if (!x) return [];
        const w = book.links[step.wire];
        const done: FinishedStep = { ...step, toTitle: titleAcross(now, me.id, step.to) };
        if (step.does !== "readies") return [done];
        if (x.from !== filledFrom(w)) return [{ ...done, does: "refused", why: "It was changed while the merge was being filled in: it's filled in again at the next check." }];
        const tooLong = bodyRefusal(x.body.text);
        if (tooLong) return [{ ...done, does: "refused", why: tooLong }];
        const pending: WirePending = { id: this.newId(), body: x.body.text, at: Date.now(), flags: [...(x.body.redacted ? [redactedFlag(x.body.redacted)] : []), ...x.body.flags] };
        const { pending: _replaced, ...rest } = w;
        const next: Wire = { ...rest, pending, fired: [...(w.fired ?? []), f.merge.pr] };
        put(links, step.wire, next);
        return [{ ...done, pending: { id: pending.id, flags: pending.flags }, gate: gateOf(step.wire, next, { ...now, links }).gate }];
      });
      return { book: { ...book, links } };
    });
    if ("refused" in r) return { refused: `Nothing was readied for the merge: ${r.refused}` };
    return { steps: this.gates(me, steps, how, null, "as its pull request merged"), redacted: 0 };
  }

  /** Each new pending's gate, run on its own once its change is saved: one that fails holds its pending and leaves the rest to go. */
  private gates(me: SessionInfo, steps: FinishedStep[], how: OfferHow, prompt: string | null, as: string): FinishedStep[] {
    for (const step of steps) {
      if (!step.pending) continue;
      try {
        this.automatic(step.wire, step.pending.id, how, how.origin === "agent" ? prompt : null);
      } catch (err) {
        this.o.log(`wires: ${me.id}'s ${how.origin === "merge" ? "merge" : "finish"} readied ${step.pending.id} on ${step.wire}, and its gate failed`, err);
        this.hold(step.wire, step.pending.id, `Its gate failed ${as} (${message(err)}), so it waits for you.`);
      }
    }
    return this.went(steps);
  }

  /** `steps` with what each readied wire's gate shows now that it has run, for the finish's answer. */
  private went(steps: FinishedStep[]): FinishedStep[] {
    const book = this.o.store.wires().book;
    if (!book) return steps;
    const ctx = this.o.context(book);
    return steps.map((step) => {
      const w = step.pending ? own(book.links, step.wire) : undefined;
      if (!w) return step;
      const g = gateOf(step.wire, w, ctx);
      return { ...step, went: { state: g.state, ...(g.why ? { why: g.why } : {}), ...(g.placed ? { placed: true } : {}) } };
    });
  }

  /**
   * A person's Send of pending `pendingId` (the one their window shows), with `body` as they left it. Always submitted.
   * A stopped other end is started only with `{ start: true }`, once the window has asked about its cost.
   */
  async send(wireRaw: unknown, pendingRaw: unknown, body: unknown, opts?: unknown): Promise<SendReply> {
    const go = this.prepare(String(wireRaw ?? ""), String(pendingRaw ?? ""), body, { automatic: false, start: isObj(opts) && opts.start === true, call: "wires:send" });
    return "refused" in go ? this.refusedSend("wires:send", wireRaw, go) : this.deliver(go);
  }

  /** A person's Send again, after a message may have reached its end: a new pending, so a new round, sent as Send is. */
  async sendAgain(wireRaw: unknown, pendingRaw: unknown, body: unknown, opts?: unknown): Promise<SendReply> {
    const go = this.prepare(String(wireRaw ?? ""), String(pendingRaw ?? ""), body, { automatic: false, again: true, start: isObj(opts) && opts.start === true, call: "wires:sendAgain" });
    return "refused" in go ? this.refusedSend("wires:sendAgain", wireRaw, go) : this.deliver(go);
  }

  /** A person's send refused before anything was written or started, logged; a stopped other end's cost question isn't one. */
  private refusedSend<R extends { refused: string; start?: "resume" | "reopen" }>(call: UntakenWireCall, wireRaw: unknown, r: R): R {
    if (!r.start) this.o.log(`wires: ${call} along ${JSON.stringify(String(wireRaw ?? ""))} was refused`, new Error(r.refused));
    return r;
  }

  /** Why `call` can't be done to `w` while a teammate has one of its ends (refuseTakenOver), or null. */
  private takenOverRefusal(w: Pick<Wire, "from" | "to">, call: UntakenWireCall): string | null {
    try {
      for (const end of [w.from, w.to]) refuseTakenOver(end, call, this.o.takenOver());
      return null;
    } catch (err) {
      return (err as Error).message;
    }
  }

  /** A person says what may have reached its end did: it's sent. */
  markSent(wireRaw: unknown, pendingRaw: unknown): WireReply {
    const wireId = String(wireRaw ?? "");
    const pendingId = String(pendingRaw ?? "");
    let marked: { w: Wire; body: string } | null = null;
    const r = this.o.store.editWires((book) => {
      const w = own(book.links, wireId);
      if (!w) return { refused: `There's no wire ${JSON.stringify(wireId)}.` };
      const taken = this.takenOverRefusal(w, "wires:markSent");
      if (taken) return { refused: taken };
      if (w.delivery?.id !== pendingId || w.delivery.state !== "unconfirmed") return { refused: "Only what may have reached the other end can be marked sent." };
      const next: Wire = { ...w, delivery: { ...w.delivery, state: "sent", at: Date.now(), why: "Marked sent by you." } };
      if (next.pending?.id === pendingId) {
        marked = { w, body: next.pending.body };
        delete next.pending;
      }
      return { book: withWire(book, wireId, next) };
    });
    const m = marked as { w: Wire; body: string } | null;
    if (!("refused" in r) && m) this.told(wireId, m.w, pendingId, "sent", m.body, !!m.w.delivery?.automatic, "Marked sent by you.");
    return r;
  }

  /**
   * A handoff that Lay out sent as its step's own prompt (an Orchestrator's plan, W17): counted sent, so it reads as
   * sent and its source's next finish readies a new pending, never this one again. Only a wire with nothing on it yet.
   */
  countSent(wireRaw: unknown, why: string): WireReply {
    const wireId = String(wireRaw ?? "");
    return this.o.store.editWires((book) => {
      const w = own(book.links, wireId);
      if (!w) return { refused: `There's no wire ${JSON.stringify(wireId)}.` };
      if (w.type !== "handoff" || w.pending || w.delivery) return { refused: "Only a handoff with nothing on it yet is counted sent as it's laid out." };
      return { book: withWire(book, wireId, { ...w, delivery: { id: `${LAID_DELIVERY}${randomBytes(4).toString("hex")}`, state: "sent", at: Date.now(), why } }) };
    });
  }

  /** Allow one more round, at the limit: a person's, from the window. No tool reaches it. */
  moreRounds(wireRaw: unknown): WireReply {
    return this.rounds(wireRaw, "wires:moreRounds", (r) => (r.used < r.limit ? "It has rounds left." : { limit: r.used + 1, used: r.used }));
  }

  /** Reset rounds: a person's, from the window. No tool reaches it, and nothing else resets them. */
  resetRounds(wireRaw: unknown): WireReply {
    return this.rounds(wireRaw, "wires:resetRounds", (r) => ({ limit: r.limit, used: 0 }));
  }

  private rounds(wireRaw: unknown, call: UntakenWireCall, change: (r: NonNullable<Wire["rounds"]>) => NonNullable<Wire["rounds"]> | string): WireReply {
    const wireId = String(wireRaw ?? "");
    return this.o.store.editWires((book) => {
      const w = own(book.links, wireId);
      if (!w) return { refused: `There's no wire ${JSON.stringify(wireId)}.` };
      const taken = this.takenOverRefusal(w, call);
      if (taken) return { refused: taken };
      if (!w.rounds) return { refused: "Only a feedback wire counts rounds." };
      const next = change(w.rounds);
      if (typeof next === "string") return { refused: next };
      if (next.limit === w.rounds.limit && next.used === w.rounds.used) return { book };
      return { book: withWire(book, wireId, { ...w, rounds: next }) };
    });
  }

  /**
   * Wire `wireId` was removed as `w` (WireService.remove): its message still queued at the other end comes out of that
   * queue unpasted, so an Undo puts back nothing on its way. One being pasted is past taking back: its receipt settles it.
   */
  withdraw(wireId: string, w: Wire): void {
    if (w.delivery?.state !== "queued") return;
    this.takeBack(wireId, "was queued when its wire was removed");
    if (w.pending?.id === w.delivery.id) this.told(wireId, w, w.pending.id, "failed", w.pending.body, !!w.delivery.automatic, "Its wire was removed before it was pasted.");
  }

  /** Wire `w` as Undo puts it back (WireService.restore): never still on its way, and never sent again by itself. */
  restoring(w: Wire): Wire {
    return restoredWire(w);
  }

  /** Wire `wireId` is back: what came to its automatic gate while what it had on its way was there is tried now. */
  restored(wireId: string): void {
    this.next(wireId);
  }

  /** The send on its way on wire `wireId`, queued at its other end, comes out of that queue unpasted; `why` is logged. */
  private takeBack(wireId: string, why: string): void {
    const f = this.flights.get(wireId);
    if (!f) return;
    this.flights.delete(wireId);
    const out = !!f.receipt && this.o.sessions.withdraw(f.to, f.receipt);
    this.o.log("wires", `${wireId}'s ${f.id} ${why}: ${out ? `it was taken out of ${f.to}'s queue unpasted` : "it hadn't reached that queue, and won't"}`);
  }

  /**
   * Settle what's marked on its way with nothing taking it there: what a run that ended left, or one whose step
   * couldn't be written. Queued never reached its end (it's failed, and can be sent again without counting another
   * round); pasting may have (unconfirmed, for a person). A pending from before this run at an automatic gate waits for
   * a person, saying why. Nothing is sent. Run as the app starts, and every so often after (one that couldn't be written
   * is tried again then).
   */
  reconcile(): void {
    const state = this.o.store.wires();
    if (!state.book) return void this.reconcileFailed(state.refused ?? "the wires can't be read");
    const ctx = this.o.context(state.book);
    const plan = wiresInOrder(state.book.links).flatMap(([id, w]) => {
      const next = this.reconciled(id, w, ctx);
      return next === w ? [] : [{ id, w, next }];
    });
    if (!plan.length) return void (this.reconcileProblem = "");
    const r = this.o.store.editWires((book) => {
      const links = { ...book.links };
      for (const { id, w, next } of plan) if (own(book.links, id) === w) put(links, id, next);
      return { book: { ...book, links } };
    });
    if ("refused" in r) return void this.reconcileFailed(r.refused);
    this.reconcileProblem = "";
    for (const { id, w, next } of plan) {
      const d = next.delivery!;
      this.o.log("wires", `${id}'s delivery ${d.id} is ${d.state}: ${d.why}`);
      if ((d.state === "failed" || d.state === "held") && next.pending?.id === d.id) this.told(id, next, d.id, d.state, next.pending.body, !!d.automatic, d.why);
      const b = ctx.end(next.to);
      if (b && (d.state === "unconfirmed" || d.state === "failed")) this.o.notify(next.to, d.state === "failed" ? `Not sent to “${b.title}”` : `May have reached “${b.title}”`, d.why!);
      // what came to its automatic gate behind the one settled now
      if (isSending(w)) this.next(id);
    }
  }

  private reconcileFailed(why: string): void {
    if (why === this.reconcileProblem) return;
    this.reconcileProblem = why;
    this.o.log("wires: what was on its way couldn't be settled; it's tried again in a while", new Error(why));
  }

  /** Wire `id` as reconcile leaves it: the same object when there's nothing to do. */
  private reconciled(id: string, w: Wire, ctx: GateContext): Wire {
    const to = ctx.end(w.to);
    const b = to ? `“${to.title}”` : "the other end";
    let next = w;
    const d = w.delivery;
    const flight = this.flights.get(id);
    if (d && isSending(w) && (!flight || flight.attempt !== d.attempt)) {
      // an attempt of this run's was left by a write that failed; any other, by a run that ended
      const thisRun = !!d.attempt && this.attempts.has(d.attempt);
      next =
        d.state === "queued"
          ? { ...w, delivery: { ...d, state: "failed", why: thisRun ? `This couldn't be written down before its paste, so it was never pasted into ${b}.` : `Mockingbird stopped before this was pasted into ${b}, so it never reached it.` } }
          : { ...w, delivery: { ...d, state: "unconfirmed", why: thisRun ? `What became of this couldn't be written down after it was pasted into ${b}: it may have reached it. Send it again, or mark it sent.` : `Mockingbird stopped while this was being pasted into ${b}: it may have reached it. Send it again, or mark it sent.` } };
    }
    const p = next.pending;
    if (p && !this.mine.has(p.id) && !isSending(next) && next.delivery?.id !== p.id && gateOf(id, w, ctx).gate === "automatic") {
      next = { ...next, delivery: { id: p.id, state: "held", at: Date.now(), why: "It was waiting from before Mockingbird started: an automatic gate never sends what was waiting then, so it waits for you." } };
    }
    return next;
  }

  /** Which prompt session `id` is on, for once per prompt: null when it isn't running. Read as a finish begins. */
  promptOf(id: string): string | null {
    const p = this.o.sessions.promptCount(id);
    return p ? `${p.epoch}:${p.seq}` : null;
  }

  /**
   * Pending `pendingId` has come to wire `wireId`: sent now when its gate is automatic, or an unattended run going covers
   * it, and every guard holds; else held saying why. At a gate that asks with no run going, it's ready for a person.
   * A run's send is counted against its budget (runs.spend) before anything is written to the wire book.
   */
  private automatic(wireId: string, pendingId: string, how: OfferHow, prompt: string | null): void {
    const state = this.o.store.wires();
    if (!state.book) return; // the gate shows the book can't be read; a person sends it once it can
    const w = own(state.book.links, wireId);
    if (!w?.pending || w.pending.id !== pendingId) return;
    const ctx = this.o.context(state.book);
    const gate = gateOf(wireId, w, ctx);
    const run = runGrantOf(w, ctx);
    if (gate.gate !== "automatic" && !run) return this.readyForYou(wireId, w);
    if (run?.holds) return gate.gate === "automatic" ? this.hold(wireId, pendingId, `${run.holds}, so this waits for you.`) : this.readyForYou(wireId, w, `${run.holds}.`);
    // one at a time: an earlier one's record isn't written over while it's on its way, whatever its gate shows
    if (isSending(w)) return void this.waiting.set(wireId, { pendingId, how, prompt });
    const held = this.heldWhy(wireId, w, gate, ctx, how, prompt, run);
    if (held) return this.hold(wireId, pendingId, held.why, held.rule);
    if (run) {
      const spent = this.o.runs ? this.o.runs.spend(run.pipeline) : { refused: "Unattended runs can't be counted here", rule: "sends" as const };
      if (spent) return this.hold(wireId, pendingId, `${spent.refused}, so this waits for you.`, spent.rule);
    }
    const go = this.prepare(wireId, pendingId, w.pending.body, { automatic: true, run: !!run, startPlanned: !!run?.startNotStarted });
    if ("refused" in go) return this.hold(wireId, pendingId, go.refused, "sends");
    if (prompt) this.fired.set(wireId, prompt);
    void this.deliver(go);
  }

  /**
   * Why an automatic gate, or the run covering wire `wireId` (`run`), doesn't send what's waiting (docs/landscape-wires.md,
   * section 4), and the stop rule that is for a run (none: it always stops one); null when it may. A run sends past the
   * hop count (its budget and round limits bound it), and may start a step not started when it's set to; it never
   * reopens or resumes a workspace, and never sends what was flagged.
   */
  private heldWhy(wireId: string, w: Wire, gate: Gate, ctx: GateContext, how: OfferHow, prompt: string | null, run: RunGrant | null): { why: string; rule?: StopRule } | null {
    const a = ctx.end(w.from);
    const b = ctx.end(w.to);
    const by = run ? "an unattended run" : "an automatic gate";
    if (how.hold) return { why: how.hold, rule: "sends" };
    if (gate.state === "blocked") return { why: `It came while this wire was blocked (${gate.why ?? "blocked"}), so it waits for you.`, rule: gate.atLimit ? "rounds" : "sends" };
    if (gate.state !== "ready" || !a || !b) return { why: "It isn't ready to send, so it waits for you.", rule: "sends" };
    if (w.pending!.flags.length) return { why: `It was flagged (${w.pending!.flags.join("; ")}): ${by} sends only what isn't, so it waits for you.` };
    if (b.where === "planned" && !run?.startNotStarted)
      return { why: run ? `“${b.title}” hasn't started, and this unattended run is set not to start steps: this waits for you to send it.` : `“${b.title}” hasn't started: an automatic gate never starts a workspace, so this waits for you to send it.`, rule: "sends" };
    if (b.where !== "running" && b.where !== "planned") return { why: `“${b.title}” isn't running: ${by} never ${run ? "reopens or resumes" : "reopens"} a workspace, so this waits for you to send it.`, rule: "fails" };
    if (!run) {
      if ((own(ctx.notes, w.from)?.hops ?? 0) >= AUTOMATIC_HOPS) return { why: `${AUTOMATIC_HOPS} automatic sends in a row led to “${a.title}”: the next one waits for you.` };
      // counted where they arrive, so no source's prompts, real or not, keep one wire sending by itself
      if ((own(ctx.notes, w.to)?.hops ?? 0) >= AUTOMATIC_HOPS) return { why: `${AUTOMATIC_HOPS} automatic sends in a row reached “${b.title}”: the next one waits for you.` };
    }
    if (how.origin === "agent" && !prompt) return { why: `“${a.title}” isn't running, so which prompt this answers can't be told: it waits for you.`, rule: "sends" };
    if (how.origin === "agent" && this.fired.get(wireId) === prompt) return { why: `“${a.title}” finished again without a new prompt since this wire last sent by itself: ${by} sends once per prompt, so this waits for you.`, rule: "sends" };
    return null;
  }

  /** Pending on wire `wireId` (`w`) waits at a gate that asks for a person: told so, with `why` when something else holds it. */
  private readyForYou(wireId: string, w: Wire, why?: string): void {
    if (w.pending) this.told(wireId, w, w.pending.id, "ready", w.pending.body, false, why);
  }

  /**
   * What waits on wires `ids` goes by itself now, as each one's gate and the run covering it allow (automatic): a run
   * turned on, resumed, or carrying on once the step it stopped at was answered. What's on its way, or may have arrived
   * already, is left for its own end to settle. A wire whose gate fails holds what waits, saying why.
   */
  carryOn(ids: readonly string[]): void {
    const book = this.o.store.wires().book;
    if (!book) return void this.o.log("wires: a run couldn't carry on, as the wires can't be read", new Error(this.o.store.wires().refused ?? "unreadable"));
    for (const id of ids) {
      const w = own(book.links, id);
      if (!w?.pending || isSending(w) || !carriesWork(w.type)) continue;
      if (w.delivery?.id === w.pending.id && w.delivery.state === "unconfirmed") continue;
      try {
        this.automatic(id, w.pending.id, { origin: "run" }, null);
      } catch (err) {
        this.o.log(`wires: a run carrying on with ${w.pending.id} on ${id} failed`, err);
        this.hold(id, w.pending.id, `Its gate failed as its run carried on (${message(err)}), so it waits for you.`, "sends");
      }
    }
  }

  /** An automatic gate, or a run, didn't send pending `pendingId`: it waits for a person, and says why (`rule`: the stop rule that is). */
  private hold(wireId: string, pendingId: string, why: string, rule?: StopRule): void {
    let held: Wire | null = null;
    const r = this.o.store.editWires((book) => {
      const w = own(book.links, wireId);
      if (!w || w.pending?.id !== pendingId || isSending(w)) return { book };
      held = w;
      return { book: withWire(book, wireId, { ...w, delivery: { id: pendingId, state: "held", at: Date.now(), why } }) };
    });
    const h = held as Wire | null;
    if ("refused" in r) this.o.log(`wires: ${wireId}'s automatic gate didn't send ${pendingId} (${why}), and that couldn't be written down`, new Error(r.refused));
    else if (h?.pending) this.told(wireId, h, pendingId, "held", h.pending.body, true, why, rule);
  }

  /** How stopped session `id` would be started: an exited pane resumed in place, a closed one reopened, a not-started step started. Null when it's running. */
  private howToStart(id: string, ctx: GateContext): "resume" | "reopen" | "start" | null {
    if (this.running(id)) return null;
    if (ctx.end(id)?.where === "planned") return "start";
    return this.o.sessions.list().some((s) => s.id === id) ? "resume" : "reopen";
  }

  /**
   * Check a send and write it ahead, nothing awaited, so whatever comes next finds it on its way: the delivery queued
   * under the pending's id (a new one for Send again) with an attempt of its own, its round counted unless this
   * pending's already was, and the other end's hops (an automatic arrival counts one more than the most of either end's,
   * a person's sets none). Nothing is sent when that can't be written.
   */
  private prepare(
    wireId: string,
    pendingId: string,
    body: unknown,
    how: { automatic: boolean; run?: boolean; startPlanned?: boolean; again?: boolean; start?: boolean; call?: UntakenWireCall },
  ): Go | { refused: string; start?: "resume" | "reopen" } {
    const fileRefused = this.o.store.wiresWriteRefusal();
    if (fileRefused) return { refused: fileRefused };
    const state = this.o.store.wires();
    if (!state.book) return { refused: state.refused ?? "Wires can't be read right now." };
    const w = own(state.book.links, wireId);
    if (!w) return { refused: `There's no wire ${JSON.stringify(wireId)}.` };
    if (!carriesWork(w.type)) return { refused: `A ${w.type} wire carries nothing to send.` };
    const taken = how.call ? this.takenOverRefusal(w, how.call) : null;
    if (taken) return { refused: taken };
    const ctx = this.o.context(state.book);
    const refused = sendRefusal(wireId, w, pendingId, ctx, !!how.again) ?? bodyRefusal(body);
    if (refused) return { refused };
    // by itself, only a run set to start steps starts one; nothing by itself reopens or resumes a workspace
    const start = how.automatic ? (how.startPlanned && this.howToStart(w.to, ctx) === "start" ? "start" : null) : this.howToStart(w.to, ctx);
    // a person's Send starts a not-started step without asking: it has no conversation to reread, so nothing to cost
    if (start && start !== "start" && !how.start) {
      const b = ctx.end(w.to);
      return { refused: `${b ? `“${b.title}”` : "The other end"} isn't running: sending this ${start === "resume" ? "resumes" : "reopens"} it, which rereads its conversation.`, start };
    }
    const text = body as string;
    const id = how.again ? this.newId() : pendingId;
    const go: Go = { wireId, id, attempt: this.newAttempt(), from: w.from, to: w.to, body: text, automatic: how.automatic, start: !!how.start || start === "start" };
    const at = Date.now();
    this.flights.set(wireId, { id, attempt: go.attempt, to: w.to });
    const r = this.o.store.editWires((book) => {
      const cur = own(book.links, wireId);
      if (!cur?.pending || cur.pending.id !== pendingId) return { refused: "What was waiting changed meanwhile." };
      const counted = !how.again && countedFor(cur, pendingId);
      const rounds = cur.rounds && !counted ? { ...cur.rounds, used: cur.rounds.used + 1 } : cur.rounds;
      const notes = { ...book.notes };
      // a run's send starts the count again: its budget and round limits bound it, not the hop count
      const hops = how.automatic && !how.run ? Math.max(own(book.notes, cur.to)?.hops ?? 0, own(book.notes, cur.from)?.hops ?? 0) + 1 : 0;
      put(notes, cur.to, { ...own(book.notes, cur.to), hops });
      const pending: WirePending = { ...cur.pending, id, body: text, ...(how.again ? { at } : {}) };
      return { book: { ...withWire(book, wireId, { ...cur, pending, delivery: deliveryOf(go, "queued"), ...(rounds ? { rounds } : {}) }), notes } };
    });
    if ("refused" in r) {
      this.landed(go);
      this.o.log(`wires: ${wireId} wasn't sent, as it couldn't be written ahead`, new Error(r.refused));
      return { refused: `Nothing was sent: ${r.refused}` };
    }
    this.told(wireId, go, id, "queued", text, how.automatic);
    return go;
  }

  /** Take a send written ahead to its other end: started first if it's stopped (a person's, agreed to), then into its queue. */
  private async deliver(go: Go): Promise<SendReply> {
    const until = Date.now() + START_WAIT_MS;
    let target = this.running(go.to);
    if (!target) {
      if (!go.start) return this.fail(go, "It isn't running, and starting it wasn't agreed to, so nothing was sent.");
      try {
        const started = await this.startWithin(go);
        target = started.info;
        // only a person's Send starts a step, so its window says this
        if (started.stageWhy) go.started = `“${target.ticketTitle ?? target.title}” started, but ${started.stageWhy}.`;
      } catch (err) {
        return this.fail(go, message(err));
      }
      const unsure = await this.sandboxSettled(target, until);
      if (unsure) return this.fail(go, unsure);
    }
    let text: string;
    let submit: boolean;
    try {
      // what may have changed while it started: the wire, what's on its way, a take-over, a room
      const state = this.o.store.wires();
      if (!state.book) return this.fail(go, `Wires can't be read right now, so nothing was sent: ${state.refused}`);
      const w = own(state.book.links, go.wireId);
      if (!w) return this.fail(go, "Its wire was removed meanwhile, so nothing was sent.");
      if (!ours(w, go) || w.delivery.state !== "queued") return this.fail(go, "It was settled meanwhile, so nothing was sent.");
      const refused = queuedRefusal(go.wireId, w, this.o.context(state.book));
      if (refused) return this.fail(go, refused);
      const to = this.running(go.to);
      if (!to) return this.fail(go, `“${target.ticketTitle ?? target.title}” stopped running before this reached it.`);
      const from = [...this.o.sessions.list(), ...this.o.sessions.resumable()].find((s) => s.id === go.from);
      if (!from) return this.fail(go, "Its source isn't one of this Mac's sessions any more.");
      text = this.o.frame({ wireId: go.wireId, wire: w, from, to, body: go.body, automatic: go.automatic });
      submit = go.automatic ? this.o.submits(to) : true;
    } catch (err) {
      return this.fail(go, message(err));
    }
    const receipt = this.receipt(go);
    const flight = this.flights.get(go.wireId);
    if (flight?.attempt === go.attempt) flight.receipt = receipt;
    try {
      this.o.sessions.deliverAgentMessage(go.to, text, submit, undefined, receipt);
    } catch (err) {
      if (!go.heard && !this.o.sessions.holds(go.to, receipt)) return this.fail(go, message(err));
      // it's in the other end's queue, or was pasted: its receipt tells what became of it
      this.o.log(`wires: ${go.wireId}'s ${go.id} reached ${go.to}'s queue, which failed after; its receipt says what became of it`, err);
    }
    return { state: this.o.store.wires(), ...(go.started ? { note: go.started } : {}) };
  }

  private running(id: string): SessionInfo | undefined {
    return this.o.sessions.list().find((s) => s.id === id && s.status !== "dead");
  }

  /**
   * Session `s`, just started by a send, once its team room's sandbox has said whether it's on (RoomSandboxWatch: a
   * room Claude launch is `starting` for a moment after its pane is up, and nothing crosses the room's line meanwhile).
   * Null when it may be sent to, as one that isn't a room launch may at once; else why not, waiting no later than
   * `until`. The rules are asked again just before the paste.
   */
  private async sandboxSettled(s: SessionInfo, until: number): Promise<string | null> {
    const guards = () => this.o.sessions.guardsOf(s.id);
    while (guards()?.starting && Date.now() < until) await new Promise((r) => setTimeout(r, SANDBOX_POLL_MS));
    const g = guards();
    const name = `“${s.ticketTitle ?? s.title}”`;
    if (g?.starting) return `${name} started, but its team room's sandbox hadn't confirmed within ${START_WAIT_MS / 1000} s, so nothing was sent: send it again once it has.`;
    if (g && outsideRoomSandbox(s.agent, g)) return `${name} started, but its sandbox didn't confirm, so nothing crosses its team room's line to it and nothing was sent: restart it in the room, then send this again.`;
    return null;
  }

  /** The other end started (startEnd), or a refusal once START_WAIT_MS has gone by; a start that ends after that is logged. */
  private startWithin(go: Go): Promise<StepStarted> {
    return new Promise((resolve, reject) => {
      let over = false;
      const timer = setTimeout(() => {
        over = true;
        reject(new Error(`It didn't start within ${START_WAIT_MS / 1000} s, so nothing was sent: send it again once it's running.`));
      }, START_WAIT_MS);
      this.startEnd(go.to, go.from).then(
        (s) => {
          if (over) return this.o.log("wires", `${go.to} started after ${go.wireId}'s send of ${go.id} gave up waiting for it`);
          clearTimeout(timer);
          resolve(s);
        },
        (err) => {
          if (over) return this.o.log(`wires: ${go.to} didn't start, after ${go.wireId}'s send of ${go.id} gave up waiting for it`, err);
          clearTimeout(timer);
          reject(err);
        },
      );
    });
  }

  /**
   * Start the other end, stopped: an exited pane is resumed in place, a closed one reopened, as the window does, and a
   * not-started step started from `from`'s commit as it is at this Send (decision 1), with what couldn't be done to its
   * ticket's stage (`stageWhy`, null for the others).
   */
  private async startEnd(id: string, from: string): Promise<StepStarted> {
    const state = this.o.store.wires();
    const end = state.book ? this.o.context(state.book).end(id) : null;
    if (end?.where === "planned") {
      if (!this.o.startPlanned) throw new Error(`Couldn't start “${end.title}”: not-started steps can't be started here.`);
      return this.o.startPlanned(id, from).catch((err: Error) => {
        throw new Error(`Couldn't start “${end.title}”: ${err.message}`);
      });
    }
    const pane = this.o.sessions.list().find((s) => s.id === id);
    if (pane) {
      const r = await this.o.sessions.resume(id).catch((err: Error) => {
        throw new Error(`Couldn't resume “${pane.ticketTitle ?? pane.title}”: ${err.message}`);
      });
      if ("refused" in r) throw new Error(`Couldn't resume “${pane.ticketTitle ?? pane.title}”: ${r.refused}`);
      return { info: r, stageWhy: null };
    }
    const r = await this.o.reopen(id).catch((err: Error) => {
      throw new Error(`Couldn't reopen it: ${err.message}`);
    });
    if (!r) throw new Error("Couldn't reopen it: its saved record is gone.");
    return { info: r, stageWhy: null };
  }

  /**
   * What the other end's queue tells this send: its paste written down first, unless the rules on the wire refuse it by
   * now (it's failed then, in the same write, and nothing is pasted); then how it ended.
   */
  private receipt(go: Go): QueueReceipt {
    return {
      pasting: () => {
        go.heard = true;
        let why = "";
        let ruled = "";
        const r = this.o.store.editWires((book) => {
          const w = own(book.links, go.wireId);
          if (!w) return { refused: (why = "its wire was removed") };
          if (!ours(w, go) || w.delivery.state !== "queued") return { refused: (why = "it was settled meanwhile") };
          ruled = queuedRefusal(go.wireId, w, this.o.context(book)) ?? "";
          const delivery = ruled ? deliveryOf(go, "failed", `It wasn't pasted, as the rules changed while it waited: ${ruled}`) : { ...w.delivery, state: "pasting" as const, at: Date.now() };
          return { book: withWire(book, go.wireId, { ...w, delivery }) };
        });
        if (!("refused" in r)) {
          if (!ruled) return true;
          this.told(go.wireId, go, go.id, "failed", go.body, go.automatic, `It wasn't pasted, as the rules changed while it waited: ${ruled}`);
          this.o.log("wires", `${go.wireId}'s ${go.id} wasn't pasted into ${go.to}: ${ruled}`);
          this.o.notify(go.to, "Not sent along a wire", `It wasn't pasted, as the rules changed while it waited: ${ruled}`);
        } else if (why) this.o.log("wires", `${go.wireId}'s ${go.id} wasn't pasted into ${go.to}: ${why}`);
        else {
          // the book still says queued: reconcile settles it as never pasted once it can be written
          this.o.log(`wires: ${go.wireId}'s ${go.id} wasn't pasted into ${go.to}, as that couldn't be written down first`, new Error(r.refused));
          this.o.notify(go.to, "Not sent along a wire", `It couldn't be written down before its paste, so nothing was pasted: ${r.refused}`);
        }
        this.landed(go);
        this.next(go.wireId);
        return false;
      },
      settled: (outcome, why) => this.settled(go, outcome, why),
    };
  }

  /** Its end said how it went: written down, the pending gone once it's sent or placed, the user told when it needs them. */
  private settled(go: Go, outcome: QueueOutcome, why?: string): void {
    go.heard = true;
    this.landed(go);
    let gone = false;
    const r = this.o.store.editWires((book) => {
      const w = own(book.links, go.wireId);
      if (!ours(w, go)) {
        gone = true;
        return { book };
      }
      const next: Wire = { ...w, delivery: deliveryOf(go, outcome, why) };
      if (outcome !== "failed" && next.pending?.id === go.id) delete next.pending;
      return { book: withWire(book, go.wireId, next) };
    });
    if (gone) this.o.log("wires", `${go.wireId}'s ${go.id} was ${outcome} after its wire was removed or settled`);
    else if ("refused" in r) this.o.log(`wires: ${go.wireId}'s ${go.id} was ${outcome}, and that couldn't be written down`, new Error(r.refused));
    // what its end's queue did happened, whatever the book could keep of it
    this.told(go.wireId, go, go.id, outcome, go.body, go.automatic, why);
    if (outcome !== "sent") {
      const b = this.o.sessions.list().find((s) => s.id === go.to);
      const name = b ? `“${b.ticketTitle ?? b.title}”` : "the other end";
      this.o.notify(go.to, outcome === "placed" ? `Waiting in ${name}'s prompt` : `Not sent to ${name}`, why ?? "");
    }
    this.next(go.wireId);
  }

  /** Send `go` left its wire's queue: nothing more of it is on its way there. */
  private landed(go: Go): void {
    if (this.flights.get(go.wireId)?.attempt === go.attempt) this.flights.delete(go.wireId);
  }

  /** What came to an automatic gate while an earlier one was on its way, tried now; never from inside the queue. */
  private next(wireId: string): void {
    const w = this.waiting.get(wireId);
    if (!w) return;
    this.waiting.delete(wireId);
    queueMicrotask(() => this.automatic(wireId, w.pendingId, w.how, w.prompt));
  }

  /** A send written ahead that never reached its end's queue: failed, saying why, so it's ready to send again. */
  private fail(go: Go, why: string): SendReply {
    this.landed(go);
    let ended = false;
    const r = this.o.store.editWires((book) => {
      const w = own(book.links, go.wireId);
      if (!ours(w, go) || w.delivery.state !== "queued") return { book };
      ended = true;
      return { book: withWire(book, go.wireId, { ...w, delivery: deliveryOf(go, "failed", why) }) };
    });
    if ("refused" in r) this.o.log(`wires: ${go.wireId}'s ${go.id} failed (${why}), and that couldn't be written down`, new Error(r.refused));
    else this.o.log("wires", `${go.wireId}'s ${go.id} wasn't sent: ${why}`);
    // nothing was sent; one settled meanwhile was told as it was settled
    if (ended || "refused" in r) this.told(go.wireId, go, go.id, "failed", go.body, go.automatic, why);
    this.o.notify(go.to, "Not sent along a wire", why);
    this.next(go.wireId);
    // what this send started stays started, its stage's trouble said with the refusal
    return { refused: go.started ? `${why} ${go.started}` : why };
  }
}
