import { randomUUID } from "crypto";
import { readRelaunchChange } from "./agents";
import type { SessionManager } from "./sessions";
import type { WireService } from "./wires";
import { isObj, own } from "../shared/landscape";
import {
  backEdit,
  checkDraft,
  DRAFT_MAX,
  isDraftKey,
  placedBackOf,
  specOfStep,
  type AppliedEdit,
  type AppliedHistory,
  type AppliedSummary,
  type AppliedUndo,
  type DraftApplyReply,
  type DraftCheck,
  type DraftOp,
  type DraftWorld,
  type UndoApplyReply,
  type WireEnds,
} from "../shared/pipelineDraft";
import { insertDefaults, insertSpec, insertWiring, readModelChange, readStepEdit, worksInWorktree } from "../shared/pipelineEdit";
import { AGENT_KINDS, AGENT_NAME, topOfKey, type AgentKind, type InsertStepRequest, type ModelCatalog, type ModelSet, type SessionInfo, type StepInserted } from "../shared/types";
import { isSending, parseWireSettings, WIRE_TYPES, type Wire, type WireType } from "../shared/wires";

export { readModelChange, readStepEdit } from "../shared/pipelineEdit";

export interface PipelineEditDeps {
  sessions: Pick<SessionManager, "list" | "resumable" | "planned" | "editPlanned" | "setClosedModel" | "relaunchWith" | "planStep">;
  wires: Pick<WireService, "get" | "add" | "repoint" | "remove" | "unmake" | "revert" | "context">;
  /** Let a step this made go again, with its wires (sessions:kill with forget): an insert whose wires were refused. */
  forget(id: string): void;
  /** The models and efforts this Mac's agents offer (models:catalog); null when they can't be read. */
  catalog(): Promise<ModelCatalog | null>;
  log(context: string, err: unknown): void;
  /**
   * Where each pipeline's applied edits are kept for History and their Undo (applied[] in pipeline-runs.json); left out,
   * in memory until the app quits (memoryHistory).
   */
  history?: AppliedHistory;
}

const errText = (err: unknown): string => (err instanceof Error ? err.message : String(err));
const quoted = (s: SessionInfo) => `“${s.ticketTitle ?? s.title}”`;
/** `s` ending as a sentence does, so what's said after it reads on. */
const sentence = (s: string) => (/[.!?:]$/.test(s.trim()) ? s.trim() : `${s.trim()}.`);

/** Why Apply refuses a draft whose pipeline changed since its check: what was reviewed isn't what it would act on. */
export const CHANGED_SINCE = "The pipeline changed since you started editing: review again.";

/** The most applied edits a pipeline's History holds; older ones can't be undone. */
export const APPLIED_MAX = 20;

/** Applied edits held in memory, the newest `max` of each pipeline's: a test's, and Mockingbird's until pipeline-runs.json keeps them. */
export function memoryHistory(max = APPLIED_MAX): AppliedHistory {
  const by = new Map<string, AppliedEdit[]>();
  return {
    append(pipeline, entry) {
      const kept = (by.get(pipeline) ?? []).filter((e) => e.token !== entry.token);
      kept.push(entry);
      by.set(pipeline, kept.slice(-max));
    },
    list: (pipeline) => [...(by.get(pipeline) ?? [])].reverse(),
    take(pipeline, token) {
      const kept = by.get(pipeline) ?? [];
      const at = kept.findIndex((e) => e.token === token);
      return at < 0 ? undefined : kept.splice(at, 1)[0];
    },
  };
}

/**
 * Why `agent` can't run `model` and `effort` (each left out when it isn't being set), or null: the shape a launch takes
 * (readRelaunchChange, as start_session and a restart with changes check it), then what this Mac's agent offers, as a
 * plan's steps are checked. A model or effort named while the catalog can't be read is refused, never guessed at.
 */
export function modelRefusal(agent: AgentKind, model: string | null | undefined, effort: string | null | undefined, catalog: ModelCatalog | null): string | null {
  try {
    readRelaunchChange({ ...(model !== undefined ? { model } : {}), ...(effort !== undefined ? { effort } : {}) }, agent);
  } catch (err) {
    return errText(err);
  }
  const name = AGENT_NAME[agent];
  const offered = catalog?.[agent];
  if (model) {
    if (!offered) return `The models this Mac's ${name} offers can't be read now: leave the model out for its default.`;
    if (!offered.models.some((m) => m.id === model)) return `${name} on this Mac doesn't offer “${model}”: pick one it lists, or leave the model out for its default.`;
  }
  if (effort) {
    if (!offered) return `The efforts this Mac's ${name} takes can't be read now: leave the effort out for its default.`;
    if (!offered.efforts.includes(effort)) return `${name} takes no “${effort}” effort: ${offered.efforts.join(", ")}.`;
  }
  return null;
}

const INSERT_KEYS = ["kind", "key", "after", "before", "title", "agent", "model", "effort", "prompt", "repoPath", "worktree"];
const OP_KEYS: Record<DraftOp["kind"], readonly string[]> = {
  insertStep: INSERT_KEYS,
  editStep: ["kind", "step", "edit"],
  setModel: ["kind", "step", "change"],
  repoint: ["kind", "wire", "from", "to"],
  addWire: ["kind", "key", "from", "to", "type", "settings"],
  removeWire: ["kind", "wire"],
};

/** A step or wire a change names: a session's or wire's id, or a new one's draft key. */
function ref(v: unknown, what: string): string {
  if (typeof v !== "string" || !v || v.length > 80) throw new Error(`its ${what} is a session's or wire's id, or a new one's key`);
  return v;
}
const optionalRef = (v: unknown, what: string): string | undefined => (v === undefined || v === null ? undefined : ref(v, what));
const textOrNull = (v: unknown, what: string): string | null | undefined => {
  if (v !== undefined && v !== null && typeof v !== "string") throw new Error(`its ${what} is text, or null`);
  return v as string | null | undefined;
};

/** One change of a draft from another process, checked for its shape: what it names is checked against the book next. */
function readOp(raw: unknown): DraftOp {
  if (!isObj(raw) || typeof raw.kind !== "string" || !Object.hasOwn(OP_KEYS, raw.kind)) throw new Error(`it isn't a change: a change is one of ${Object.keys(OP_KEYS).join(", ")}`);
  const kind = raw.kind as DraftOp["kind"];
  const extra = Object.keys(raw).find((k) => !OP_KEYS[kind].includes(k));
  if (extra) throw new Error(`${kind} has no ${JSON.stringify(extra)}`);
  switch (kind) {
    case "insertStep": {
      if (!isDraftKey(raw.key)) throw new Error('a new step\'s key is "new:" and a name');
      if (typeof raw.title !== "string") throw new Error("a new step's title is text");
      if (raw.agent !== undefined && !AGENT_KINDS.includes(raw.agent as AgentKind)) throw new Error(`there's no agent ${JSON.stringify(raw.agent)}: a step runs Claude or Codex`);
      if (raw.worktree !== undefined && typeof raw.worktree !== "boolean") throw new Error("whether a step works in a worktree of its own is true or false");
      const op: DraftOp = { kind, key: raw.key, title: raw.title };
      const after = optionalRef(raw.after, "after");
      const before = optionalRef(raw.before, "before");
      if (after) op.after = after;
      if (before) op.before = before;
      if (raw.agent !== undefined) op.agent = raw.agent as AgentKind;
      for (const k of ["model", "effort", "prompt", "repoPath"] as const) {
        const v = textOrNull(raw[k], k);
        if (v !== undefined) op[k] = v;
      }
      if (raw.worktree !== undefined) op.worktree = raw.worktree as boolean;
      return op;
    }
    case "editStep":
      return { kind, step: ref(raw.step, "step"), edit: readStepEdit(raw.edit) };
    case "setModel":
      return { kind, step: ref(raw.step, "step"), change: readModelChange(raw.change) };
    case "repoint": {
      const from = optionalRef(raw.from, "from");
      const to = optionalRef(raw.to, "to");
      return { kind, wire: ref(raw.wire, "wire"), ...(from ? { from } : {}), ...(to ? { to } : {}) };
    }
    case "addWire": {
      if (raw.key !== undefined && !isDraftKey(raw.key)) throw new Error('a new wire\'s key is "new:" and a name');
      if (!WIRE_TYPES.includes(raw.type as WireType)) throw new Error(`there's no wire type ${JSON.stringify(raw.type)}`);
      const settings = raw.settings === undefined ? undefined : parseWireSettings(raw.settings);
      return { kind, ...(raw.key ? { key: raw.key as string } : {}), from: ref(raw.from, "from"), to: ref(raw.to, "to"), type: raw.type as WireType, ...(settings ? { settings } : {}) };
    }
    case "removeWire":
      return { kind, wire: ref(raw.wire, "wire") };
  }
}

/** A draft from another process (pipelines:check, pipelines:apply), checked for its shape, or throws naming the change that isn't one. */
export function readDraft(raw: unknown): DraftOp[] {
  if (!Array.isArray(raw)) throw new Error("A draft is a list of changes");
  if (raw.length > DRAFT_MAX) throw new Error(`A draft holds at most ${DRAFT_MAX} changes: apply some of them first`);
  return raw.map((o, i) => {
    try {
      return readOp(o);
    } catch (err) {
      throw new Error(`Change ${i + 1}: ${errText(err)}`, { cause: err });
    }
  });
}

/** A pipeline's id as History keys it, or throws. */
function readPipeline(raw: unknown): string {
  if (typeof raw !== "string" || !raw.trim() || raw.length > 200) throw new Error("Say which pipeline");
  return raw;
}

/** A step inserted, and the handoff it took from the step before (its record then), for that to be moved back. */
type Inserted = StepInserted & { moved: { wire: string; before: Wire; after: WireEnds } | null };

/**
 * Editing a pipeline once it's laid out (docs/landscape-wires.md): a not-started step's spec, any session's model, a
 * step put in between two, and a draft of such changes applied at once with one Undo. Main's logic, which a window's
 * dialogs and the Assistant's tools both call, each change checked here and again by SessionManager and WireService as
 * they make it.
 */
export class PipelineEdits {
  private readonly history: AppliedHistory;
  /** An Apply or an Undo running now: a second one meanwhile is refused, as each acts on what the first changes. */
  private busy = false;

  constructor(private readonly d: PipelineEditDeps) {
    this.history = d.history ?? memoryHistory();
  }

  private all(): SessionInfo[] {
    return [...this.d.sessions.list(), ...this.d.sessions.resumable(), ...this.d.sessions.planned()];
  }

  private titleOf(id: string): string {
    const s = this.all().find((x) => x.id === id);
    return s ? quoted(s) : `“${id}”`;
  }

  /**
   * Change not-started step `idRaw`'s title, agent, model, effort, permission mode, prompt, repo or worktree (`raw`, a
   * StepEdit), checked as a session's start checks them, then saved in its record (SessionManager.editPlanned). A model
   * or effort is checked against what its agent (the new one, when that changes) offers on this Mac; an agent changed
   * with a model that agent doesn't offer is refused, rather than its model dropped unasked.
   */
  async editStep(idRaw: unknown, raw: unknown): Promise<SessionInfo> {
    const id = String(idRaw ?? "");
    const edit = readStepEdit(raw);
    const rec = this.d.sessions.planned().find((s) => s.id === id);
    if (!rec) return this.d.sessions.editPlanned(id, edit); // says why: started, starting, a teammate's, or none
    const agent = edit.agent ?? rec.agent ?? "claude";
    const newAgent = agent !== (rec.agent ?? "claude");
    const model = edit.model !== undefined ? edit.model : newAgent ? (rec.model ?? null) : undefined;
    const effort = edit.effort !== undefined ? edit.effort : newAgent ? (rec.effort ?? null) : undefined;
    if (model !== undefined || effort !== undefined) {
      const why = modelRefusal(agent, model, effort, await this.d.catalog());
      if (why) throw new Error(newAgent && edit.model === undefined && model ? `${why} (it ran ${rec.model} on ${AGENT_NAME[rec.agent ?? "claude"]}: say its model for ${AGENT_NAME[agent]}, or null)` : why);
    }
    return this.d.sessions.editPlanned(id, edit);
  }

  /**
   * Session `idRaw`'s model and effort (`raw`, a ModelChange), wherever it is:
   * - open: restarted in place with them (relaunchWith), its conversation resumed and its id, wires, place and area kept;
   *   the window asks before this for a working one;
   * - not started: its step's spec edited (editStep);
   * - closed: kept on its record, for its Reopen, Resume or Start fresh to run.
   * Each checked against what its agent offers on this Mac (modelRefusal) before anything changes. `restart: false`
   * refuses an open one instead, decided as it acts, so a session reopened while the check ran isn't restarted.
   */
  async setModel(idRaw: unknown, raw: unknown, o: { restart?: boolean } = {}): Promise<ModelSet> {
    const id = String(idRaw ?? "");
    const change = readModelChange(raw);
    const planned = this.d.sessions.planned().find((s) => s.id === id);
    if (planned) return { info: await this.editStep(id, change), did: "edited" };
    const open = this.d.sessions.list().find((s) => s.id === id);
    const closed = open ? undefined : this.d.sessions.resumable().find((s) => s.id === id);
    const s = open ?? closed;
    if (!s) throw new Error(`This Mac has no session "${id}"`);
    if (s.shell) throw new Error(`${quoted(s)} is a terminal: it has no agent to run a model`);
    const why = modelRefusal(s.agent ?? "claude", change.model, change.effort, await this.d.catalog());
    if (why) throw new Error(why);
    // read again after the catalog's await: a closed session may have been reopened meanwhile
    if (this.d.sessions.list().some((x) => x.id === id)) {
      if (o.restart === false) throw new Error(`${quoted(s)} is running: changing its model restarts it`);
      return { info: await this.d.sessions.relaunchWith(id, change), did: "restarted" };
    }
    return { info: this.d.sessions.setClosedModel(id, change), did: "stored" };
  }

  /**
   * Insert a not-started step (InsertStepRequest): between `after` and `before` their handoff A→B becomes A→new→B, the
   * wire into B keeping its id and settings (WireService.repoint) and A→new a plain handoff; after `after` alone it
   * follows it (A→new); ahead of `before` alone it leads into it (new→B). What the spec leaves out its neighbours give
   * (insertDefaults): its agent, model and effort, and its repo, in a worktree of its own when that one works in one. It
   * goes in its neighbour's area and on its ticket. Checked whole before it's made; should a wire then be refused, the
   * step goes again and the wire into B moves back, and the refusal is thrown.
   */
  async insertStep(raw: unknown): Promise<StepInserted> {
    const { info, wires } = await this.insertNow(raw);
    return { info, wires, note: null };
  }

  /**
   * insertStep, answering the handoff it took too. Refused when that handoff has a message waiting, which its new from
   * end would let go (repointedWire), as a draft's health check refuses it: send it first.
   */
  private async insertNow(raw: unknown): Promise<Inserted> {
    if (!isObj(raw)) throw new Error("Say the step to insert, and after or ahead of which session");
    const req = raw as Partial<InsertStepRequest>;
    if (req.repoPath !== undefined && req.repoPath !== null && typeof req.repoPath !== "string") throw new Error("A step's repo is a folder's path, or null for none");
    if (req.worktree !== undefined && typeof req.worktree !== "boolean") throw new Error("Whether a step works in a worktree of its own is true or false");
    const all = this.all();
    const find = (v: unknown, what: string): SessionInfo | null => {
      if (v === undefined || v === null || v === "") return null;
      const s = all.find((x) => x.id === v);
      if (!s) throw new Error(`This Mac has no session "${String(v)}" to put a step ${what}`);
      if (s.shell) throw new Error(`${quoted(s)} is a terminal: a step goes ${what} an agent`);
      return s;
    };
    const a = find(req.after, "after");
    const b = find(req.before, "ahead of");
    if (!a && !b) throw new Error("Say where the step goes: after a session, ahead of one, or between two");
    if (a && b && a.id === b.id) throw new Error("A step goes between two sessions, not one");
    const state = this.d.wires.get();
    if (!state.book) throw new Error(state.refused ?? "Wires can't be read right now.");
    const noHandoff = () => `There's no handoff from ${quoted(a!)} to ${quoted(b!)} to put a step in`;
    const waitingOn = () => `A message is waiting on the handoff from ${quoted(a!)} to ${quoted(b!)} now, and putting a step in between would let it go: send it first`;
    const first = insertWiring(a?.id ?? null, b?.id ?? null, "", state.book.links);
    if (!first) throw new Error(noHandoff());
    if (first.moved && own(state.book.links, first.moved)?.pending) throw new Error(waitingOn());

    const spec = insertSpec(req, insertDefaults(a, b));
    const edit = readStepEdit({ title: req.title, agent: spec.agent, model: spec.model, effort: spec.effort, ...(req.prompt !== undefined ? { prompt: req.prompt } : {}) });
    const agent = edit.agent!;
    // what it takes from its neighbour runs there already; what the spec names is checked as any start's is
    const named = { model: req.model !== undefined ? edit.model : undefined, effort: req.effort !== undefined ? edit.effort : undefined };
    if (named.model || named.effort) {
      const why = modelRefusal(agent, named.model || undefined, named.effort || undefined, await this.d.catalog());
      if (why) throw new Error(why);
    }
    const next = (a ?? b)!;
    const repoPath = req.repoPath !== undefined ? req.repoPath?.trim() || null : next.repoPath;
    const worktree = req.worktree !== undefined ? req.worktree : !!repoPath && worksInWorktree(next);
    const group = next.taskGroup ? topOfKey(next.taskGroup) : null;
    const info = this.d.sessions.planStep({
      title: edit.title ?? "",
      agent,
      ...(edit.model ? { model: edit.model } : {}),
      ...(edit.effort ? { effort: edit.effort } : {}),
      repoPath,
      worktree,
      // a branch to cut from is its neighbour's repo's
      ...(next.planned?.base && repoPath === next.repoPath ? { base: next.planned.base } : {}),
      taskGroup: group,
      ...(next.ticketId ? { ticketId: next.ticketId } : {}),
      ...(edit.prompt?.trim() ? { prompt: edit.prompt } : {}),
    });
    let moved: Inserted["moved"] = null;
    const takeBack = (refused: string): never => {
      const back = moved ? this.d.wires.revert(moved.wire, moved.before, moved.after) : null;
      if (back && "refused" in back) {
        // forgetting it now would take the handoff into B with it
        this.d.log(`pipeline: inserted step ${info.id} took handoff ${moved!.wire}, which couldn't be moved back`, new Error(back.refused));
        throw new Error(`${sentence(refused)} And the handoff into ${quoted(b!)} couldn't be moved back from ${quoted(info)} (${back.refused}), so ${quoted(info)} stays: move that wire back from its Settings, then forget it.`);
      }
      try {
        this.d.forget(info.id);
      } catch (err) {
        this.d.log(`pipeline: inserted step ${info.id} wasn't wired, and couldn't be forgotten`, err);
        throw new Error(`${sentence(refused)} And ${quoted(info)} stays with no wires (${errText(err)}): forget it from its menu.`, { cause: err });
      }
      throw new Error(refused);
    };
    // the book as it is now, after the catalog's await
    const now = this.d.wires.get().book;
    if (!now) return takeBack(this.d.wires.get().refused ?? "Wires can't be read right now.");
    const wiring = insertWiring(a?.id ?? null, b?.id ?? null, info.id, now.links);
    if (!wiring) return takeBack(`${noHandoff()} any more`);
    const made: string[] = [];
    if (wiring.moved) {
      const before = own(now.links, wiring.moved)!;
      if (before.pending) return takeBack(`${waitingOn()}.`);
      const r = this.d.wires.repoint(wiring.moved, { from: info.id });
      if ("refused" in r) return takeBack(`${quoted(info)} couldn't hand off to ${quoted(b!)}: ${r.refused}`);
      moved = { wire: wiring.moved, before, after: { from: info.id, to: before.to } };
      made.push(wiring.moved);
    }
    const r = this.d.wires.add(wiring.add.from, wiring.add.to, "handoff");
    if ("refused" in r) return takeBack(a ? `${quoted(a)} couldn't hand off to ${quoted(info)}: ${r.refused}` : `${quoted(info)} couldn't hand off to ${quoted(b!)}: ${r.refused}`);
    if (a) made.unshift(r.id!);
    else made.push(r.id!);
    return { info, wires: made, moved, note: null };
  }

  // ---- a draft: checked, applied at once, undone at once -----------------------------------

  /** What a draft is checked against now: this Mac's models read first, then the book and the sessions at once. */
  private async world(): Promise<DraftWorld> {
    const catalog = await this.d.catalog();
    const state = this.d.wires.get();
    if (!state.book) throw new Error(state.refused ?? "Wires can't be read right now.");
    const ctx = this.d.wires.context(state.book);
    return {
      book: state.book,
      sessions: this.all(),
      end: ctx.end,
      ...(ctx.kept ? { kept: ctx.kept } : {}),
      ...(ctx.roomsUnknown ? { roomsUnknown: ctx.roomsUnknown } : {}),
      modelRefusal: (agent, model, effort) => modelRefusal(agent, model, effort, catalog),
    };
  }

  /** pipelines:check: draft `opsRaw`'s lines and health against the pipeline now, and the fingerprint its Apply takes. */
  async check(opsRaw: unknown): Promise<DraftCheck> {
    const ops = readDraft(opsRaw);
    return checkDraft(ops, await this.world());
  }

  private async alone<T>(run: () => Promise<T>): Promise<T | { refused: string }> {
    if (this.busy) return { refused: "Another Apply or Undo is under way: try again once it's done." };
    this.busy = true;
    try {
      return await run();
    } finally {
      this.busy = false;
    }
  }

  /**
   * pipelines:apply: draft `opsRaw` on pipeline `pipelineRaw`, all of it or none. Refused, nothing changed, when the
   * pipeline has changed since the check that gave `seenRaw` (CHANGED_SINCE), or when its health has a problem that
   * blocks. Then each change is made in turn, through the paths a single edit takes (insertStep, editStep, setModel
   * without a restart, WireService), checked again as it's made; when one fails, those made before it are taken back,
   * newest first, and the answer says which failed and why, and anything that couldn't be taken back. Once all are
   * made, one History entry keeps them, its Undo putting back the lot (undoApply).
   */
  async applyDraft(pipelineRaw: unknown, opsRaw: unknown, seenRaw: unknown): Promise<DraftApplyReply> {
    const pipeline = readPipeline(pipelineRaw);
    const ops = readDraft(opsRaw);
    if (!ops.length) return { refused: "There's nothing to apply." };
    if (typeof seenRaw !== "string" || !seenRaw) return { refused: "Check the draft first: Apply takes the fingerprint its check gave." };
    return this.alone(async (): Promise<DraftApplyReply> => {
      const checked = checkDraft(ops, await this.world());
      if (checked.seen !== seenRaw) return { refused: CHANGED_SINCE, changed: true };
      const blocking = checked.health.problems.filter((p) => p.blocks);
      if (blocking.length) return { refused: `${blocking.length === 1 ? "One thing" : `${blocking.length} things`} to fix before Apply: ${blocking[0].text}`, health: checked.health };
      const keys = new Map<string, string>();
      const done: AppliedUndo[] = [];
      for (const [i, o] of ops.entries()) {
        try {
          done.push(await this.applyOne(o, keys));
        } catch (err) {
          const why = errText(err);
          const { left } = this.putBack(done);
          this.d.log(`pipeline: change ${i + 1} of ${ops.length} of an Apply on ${pipeline} failed, and the ${done.length} before it were taken back${left.length ? `, all but: ${left.join("; ")}` : ""}`, err);
          const line = checked.diff.find((l) => l.op === i)?.text;
          const after = left.length ? ` The changes before it couldn't all be taken back: ${left.join("; ")}.` : done.length ? " The changes before it were taken back, so nothing was applied." : " Nothing was applied.";
          return { refused: `Change ${i + 1} of ${ops.length}${line ? ` (${line})` : ""} couldn't be made: ${sentence(why)}${after}`, failed: { op: i, why }, ...(left.length ? { left } : {}) };
        }
      }
      const entry: AppliedEdit = { token: `applied-${randomUUID().slice(0, 8)}`, at: Date.now(), lines: checked.diff.map(({ sign, text }) => ({ sign, text })), undo: done };
      let note: string | null = null;
      try {
        this.history.append(pipeline, entry);
      } catch (err) {
        this.d.log(`pipeline: an Apply on ${pipeline} was made, and its Undo couldn't be kept`, err);
        note = `Applied, but its Undo couldn't be kept (${errText(err)}): put each change back by hand if you need to.`;
      }
      return { applied: this.summary(entry), note };
    });
  }

  /** Make change `o`, its draft keys read through `keys` (and a step or wire it adds put there); answers how to put it back, or throws why it couldn't be made. */
  private async applyOne(o: DraftOp, keys: Map<string, string>): Promise<AppliedUndo> {
    const id = (ref: string): string => {
      if (!isDraftKey(ref)) return ref;
      const real = keys.get(ref);
      if (!real) throw new Error(`${ref} hasn't been added by then`);
      return real;
    };
    const links = () => this.d.wires.get().book?.links ?? {};
    switch (o.kind) {
      case "insertStep": {
        const { kind: _kind, key: _key, ...req } = o;
        const r = await this.insertNow({ ...req, after: req.after ? id(req.after) : null, before: req.before ? id(req.before) : null });
        keys.set(o.key, r.info.id);
        return { kind: "inserted", step: r.info.id, title: r.info.title, moved: r.moved, wires: r.wires };
      }
      case "editStep": {
        const step = id(o.step);
        const rec = this.d.sessions.planned().find((s) => s.id === step);
        if (!rec) throw new Error(`${this.titleOf(step)} has started, or isn't a step of this Mac's: only a step that hasn't started yet is edited`);
        const back = backEdit(o.edit, specOfStep(rec));
        // a repo or worktree changed lets go of its base and ticket branch: its Undo puts them back with them
        const place = o.edit.repoPath !== undefined || o.edit.worktree !== undefined ? { place: placedBackOf(rec) } : {};
        const info = await this.editStep(step, o.edit);
        return { kind: "edited", step, back, after: specOfStep(info), ...place };
      }
      case "setModel": {
        const step = id(o.step);
        // read before it changes: a closed session's record is changed in place
        const rec = this.all().find((s) => s.id === step);
        const back = { model: rec?.model ?? null, effort: rec?.effort ?? null };
        const r = await this.setModel(step, o.change, { restart: false });
        if (r.did === "restarted") throw new Error(`${this.titleOf(step)} was restarted, which Apply never does`);
        return { kind: "model", step, did: r.did, back, after: { model: r.info.model ?? null, effort: r.info.effort ?? null } };
      }
      case "repoint": {
        const wire = id(o.wire);
        const before = own(links(), wire);
        if (!before) throw new Error(`There's no wire ${JSON.stringify(wire)}.`);
        const ends = { from: o.from ? id(o.from) : before.from, to: o.to ? id(o.to) : before.to };
        if (ends.from !== before.from && before.pending) throw new Error("A message is waiting on it now, and moving its from end would let it go: send it first.");
        const r = this.d.wires.repoint(wire, { ...(o.from ? { from: ends.from } : {}), ...(o.to ? { to: ends.to } : {}) });
        if ("refused" in r) throw new Error(r.refused);
        return { kind: "repointed", wire, before, after: ends };
      }
      case "addWire": {
        const from = id(o.from);
        const to = id(o.to);
        const r = this.d.wires.add(from, to, o.type, o.settings ?? {});
        if ("refused" in r) throw new Error(r.refused);
        if (o.key) keys.set(o.key, r.id!);
        return { kind: "added", wire: r.id!, made: { from, to, type: o.type } };
      }
      case "removeWire": {
        const wire = id(o.wire);
        const before = own(links(), wire);
        if (!before) throw new Error(`There's no wire ${JSON.stringify(wire)}.`);
        if (isSending(before)) throw new Error("It's sending right now: remove it once that's gone.");
        if (before.pending) throw new Error("A message is waiting on it now, and removing it would let that go: send it first.");
        const r = this.d.wires.remove(wire);
        if ("refused" in r) throw new Error(r.refused);
        return { kind: "removed", wire, before };
      }
    }
  }

  /** Put back one applied change; null once it's back, else what stays as the change left it, and why. */
  private putBackOne(u: AppliedUndo): string | null {
    const wireName = (w: Pick<Wire, "from" | "to">) => `the wire ${this.titleOf(w.from)} → ${this.titleOf(w.to)}`;
    const tried = (what: string, act: () => unknown): string | null => {
      try {
        act();
        return null;
      } catch (err) {
        return `${what} (${errText(err)})`;
      }
    };
    switch (u.kind) {
      case "inserted": {
        if (u.moved) {
          const r = this.d.wires.revert(u.moved.wire, u.moved.before, u.moved.after);
          // forgetting the step now would take the handoff it holds with it
          if ("refused" in r) return `“${u.title}” stays, holding the handoff into ${this.titleOf(u.moved.before.to)} (${r.refused})`;
        }
        return tried(`“${u.title}” stays: forget it from its menu`, () => this.d.forget(u.step));
      }
      case "edited":
        return tried(`${this.titleOf(u.step)} stays as it was edited`, () => this.d.sessions.editPlanned(u.step, u.back, u.place));
      case "model":
        return tried(`${this.titleOf(u.step)} keeps its new model`, () => (u.did === "edited" ? this.d.sessions.editPlanned(u.step, u.back) : this.d.sessions.setClosedModel(u.step, u.back)));
      case "repointed": {
        const r = this.d.wires.revert(u.wire, u.before, u.after);
        return "refused" in r ? `${wireName(u.before)} stays moved to ${this.titleOf(u.after.from)} → ${this.titleOf(u.after.to)} (${r.refused})` : null;
      }
      case "added": {
        // taken back with no Undo of its own: restoring it would only make again what this takes back
        const r = this.d.wires.unmake(u.wire, u.made);
        return "refused" in r ? `${wireName(u.made)} stays (${r.refused})` : null;
      }
      case "removed": {
        const r = this.d.wires.revert(u.wire, u.before, null);
        return "refused" in r ? `${wireName(u.before)} stays removed (${r.refused})` : null;
      }
    }
  }

  /** Put back `done`, newest first, each logged when it can't be: what stays (said) and those changes (to try again). */
  private putBack(done: readonly AppliedUndo[]): { left: string[]; failed: AppliedUndo[] } {
    const left: string[] = [];
    const failed: AppliedUndo[] = [];
    for (const u of [...done].reverse()) {
      const stays = this.putBackOne(u);
      if (stays === null) continue;
      this.d.log("pipeline: an applied change couldn't be put back", new Error(stays));
      left.push(stays);
      failed.unshift(u);
    }
    return { left, failed };
  }

  /**
   * Why applied change `u` (of `entry`) can't be put back now, or null: each must still be as the Apply left it, so its
   * Undo puts back only what the Apply changed. A step it inserted mustn't have started, nor have wires made since
   * beyond the entry's own.
   */
  private undoRefusal(u: AppliedUndo, entry: AppliedEdit, links: Readonly<Record<string, Wire>>): string | null {
    const planned = (id: string) => this.d.sessions.planned().find((s) => s.id === id);
    const runs = (id: string, ends: WireEnds) => {
      const w = own(links, id);
      return !!w && w.from === ends.from && w.to === ends.to && !isSending(w);
    };
    switch (u.kind) {
      case "inserted": {
        if (!planned(u.step)) return `“${u.title}” has started or gone since`;
        if (u.moved && !runs(u.moved.wire, u.moved.after)) return `the handoff “${u.title}” took has been moved, removed or is sending`;
        const ours = new Set([...u.wires, ...entry.undo.flatMap((x) => (x.kind === "added" || x.kind === "repointed" ? [x.wire] : []))]);
        const since = Object.keys(links).filter((id) => (links[id].from === u.step || links[id].to === u.step) && !ours.has(id));
        return since.length ? `“${u.title}” has wires made since: take them away first, or forget it from its menu` : null;
      }
      case "edited": {
        const s = planned(u.step);
        return s && JSON.stringify(specOfStep(s)) === JSON.stringify(u.after) ? null : `${this.titleOf(u.step)} has started or been edited since`;
      }
      case "model": {
        const s = u.did === "edited" ? planned(u.step) : this.d.sessions.list().some((x) => x.id === u.step) ? undefined : this.d.sessions.resumable().find((x) => x.id === u.step);
        return s && (s.model ?? null) === u.after.model && (s.effort ?? null) === u.after.effort ? null : `${this.titleOf(u.step)} has started, been reopened or changed model since`;
      }
      case "repointed":
        return runs(u.wire, u.after) ? null : `the wire it moved has been moved again, removed or is sending`;
      case "added": {
        const w = own(links, u.wire);
        return w && w.from === u.made.from && w.to === u.made.to && w.type === u.made.type ? null : "a wire it made has been removed or moved since";
      }
      case "removed":
        return own(links, u.wire) ? "a wire it removed is back already" : null;
    }
  }

  private entryRefusal(entry: AppliedEdit): string | null {
    const state = this.d.wires.get();
    if (!state.book) return state.refused ?? "wires can't be read right now";
    for (const u of entry.undo) {
      const why = this.undoRefusal(u, entry, state.book.links);
      if (why) return why;
    }
    return null;
  }

  private summary(entry: AppliedEdit): AppliedSummary {
    return { token: entry.token, at: entry.at, lines: entry.lines, undoRefused: this.entryRefusal(entry) };
  }

  /** pipelines:history: pipeline `pipelineRaw`'s applied edits, newest first, each saying whether its Undo can run now. */
  historyOf(pipelineRaw: unknown): AppliedSummary[] {
    return this.history.list(readPipeline(pipelineRaw)).map((e) => this.summary(e));
  }

  /**
   * pipelines:undoApply: put back everything Apply `tokenRaw` on pipeline `pipelineRaw` changed, newest first. Refused,
   * nothing changed, unless every change is still as it left it (undoRefusal). A change that then can't be put back
   * stays, said in `left` and logged, and stays in History for its Undo to be tried again.
   */
  async undoApply(pipelineRaw: unknown, tokenRaw: unknown): Promise<UndoApplyReply> {
    const pipeline = readPipeline(pipelineRaw);
    const token = String(tokenRaw ?? "");
    return this.alone(async (): Promise<UndoApplyReply> => {
      const entry = this.history.list(pipeline).find((e) => e.token === token);
      if (!entry) return { refused: "That Apply can't be undone any more." };
      const why = this.entryRefusal(entry);
      if (why) return { refused: `It can't be undone: ${sentence(why)}` };
      this.history.take(pipeline, token);
      const { left, failed } = this.putBack(entry.undo);
      if (failed.length) {
        try {
          this.history.append(pipeline, { ...entry, undo: failed });
        } catch (err) {
          this.d.log(`pipeline: what Apply ${token}'s Undo couldn't put back can't be kept to try again`, err);
          left.push(`what's left of it can't be kept to try again (${errText(err)})`);
        }
      }
      return { undone: token, left };
    });
  }
}
