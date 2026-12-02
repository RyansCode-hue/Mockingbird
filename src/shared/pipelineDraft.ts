import { isObj, own, put } from "./landscape";
import { insertDefaults, insertSpec, insertWiring, modelChipText, readModelChange, readStepEdit, worksInWorktree } from "./pipelineEdit";
import { isPermissionMode, PERMISSION_MODE_LABEL, type PermissionMode } from "./permissionModes";
import { AGENT_KINDS, AGENT_NAME, type AgentKind, type InsertStepRequest, type ModelChange, type SessionInfo, type StepEdit } from "./types";
import {
  createdAtAfter,
  isSending,
  newWire,
  parseWireSettings,
  readStoredWire,
  repointedWire,
  settingsOf,
  settingsRefusal,
  WIRE_TYPES,
  wireRefusal,
  wiresInOrder,
  withSettings,
  type KeptWire,
  type Wire,
  type WireBook,
  type WireContext,
  type WireEnd,
  type WireSettings,
  type WireType,
} from "./wires";

/**
 * Safe editing of a laid-out pipeline: changes are staged as a draft of ops that change nothing until Apply, read back
 * as plain lines (draftDiff) and checked whole against the wire book as it would be after them (healthCheck), with the
 * rules every change is made under (wireRefusal, settingsRefusal). Main applies a draft at once (PipelineEdits.applyDraft):
 * one change at a time, all taken back if one fails, and one Undo for the lot. Pure: main gives the world each check
 * runs against (DraftWorld).
 */

/** A step or wire a draft adds, named until Apply makes it: "new:" and a name the draft picks. */
export const DRAFT_KEY = /^new:[A-Za-z0-9_-]{1,40}$/;
export const isDraftKey = (v: unknown): v is string => typeof v === "string" && DRAFT_KEY.test(v);

/** The most changes one draft holds. */
export const DRAFT_MAX = 50;

/** A step a draft inserts (PipelineEdits.insertStep), under `key`; with no agent named, its neighbour's. */
export type DraftInsert = { kind: "insertStep"; key: string } & Omit<InsertStepRequest, "agent"> & { agent?: AgentKind };

/**
 * One staged change. A step is named by its session's id, or by the key of a step an earlier insertStep adds; a wire by
 * its id, or by the key of a wire an earlier addWire adds.
 * - insertStep: a not-started step after a session, ahead of one, or between two joined by a handoff;
 * - editStep: a not-started step's spec (StepEdit);
 * - setModel: a not-started step's or a closed session's model and effort (a running one's restarts it: never in a draft);
 * - repoint: a wire's ends moved, its type and settings kept;
 * - addWire, removeWire: a wire made, or taken away.
 */
export type DraftOp =
  | DraftInsert
  | { kind: "editStep"; step: string; edit: StepEdit }
  | { kind: "setModel"; step: string; change: ModelChange }
  | { kind: "repoint"; wire: string; from?: string; to?: string }
  | { kind: "addWire"; key?: string; from: string; to: string; type: WireType; settings?: WireSettings }
  | { kind: "removeWire"; wire: string };

/** One line of a draft's changes: added, changed or taken away, and the op (its index) it's from, for its Revert. */
export interface DiffLine {
  sign: "+" | "~" | "−";
  text: string;
  op: number;
}

/**
 * What a health problem's Fix does: set a not-started step's repo (and worktree, as the neighbour it's taken from
 * works), send what's waiting on a wire before Apply, take away a wire that reaches no step, or leave a change out.
 */
export type HealthFix =
  | { kind: "setRepo"; step: string; repo: string; worktree: boolean; label: string }
  | { kind: "sendFirst"; wire: string; label: string }
  | { kind: "removeWire"; wire: string; label: string }
  | { kind: "revert"; op: number; label: string };

/** A fix that changes the draft (withFix); "sendFirst" is a send outside it, after which the draft is checked again. */
export type DraftFix = Exclude<HealthFix, { kind: "sendFirst" }>;

/**
 * Which check found a problem: a change the rules refuse (rules), a wire with an end that's gone (reach), a message
 * waiting on a wire that Apply would let go (lost), a not-started step with no repo (repo).
 */
export type HealthCheckName = "rules" | "reach" | "lost" | "repo";

export interface HealthProblem {
  check: HealthCheckName;
  /** The change it's about (its index in the draft), when it's one change's. */
  op?: number;
  text: string;
  /** Apply is refused while it holds: the change couldn't be made, or what waits on a wire would be lost. */
  blocks: boolean;
  fix?: HealthFix;
}

export interface DraftHealth {
  problems: HealthProblem[];
  /** What each check that found nothing says, for the panel's ticks. */
  passed: string[];
}

/** A draft checked (pipelines:check): its lines, its health, and the fingerprint Apply takes back (draftSeen). */
export interface DraftCheck {
  diff: DiffLine[];
  health: DraftHealth;
  seen: string;
}

/** What a draft is checked against: main's view now. */
export interface DraftWorld {
  book: WireBook;
  /** This Mac's sessions, running, closed and not started: their specs, repos and names. */
  sessions: readonly SessionInfo[];
  /** The rules' view of a session (WireService.context): what wireRefusal and settingsRefusal go by. */
  end(id: string): WireEnd | null;
  kept?: Readonly<Record<string, KeptWire>>;
  roomsUnknown?: string | null;
  /**
   * Why `agent` can't run `model` and `effort` (each undefined when it isn't being set) on this Mac: main's modelRefusal
   * over its catalog. Left out, models are checked only as Apply makes each change.
   */
  modelRefusal?(agent: AgentKind, model: string | null | undefined, effort: string | null | undefined): string | null;
}

const TYPE_WORD: Record<WireType, string> = { handoff: "handoff", context: "context link", feedback: "feedback wire", worktree: "shared worktree wire" };
const PASSED: Record<HealthCheckName, string> = {
  rules: "Every change can be made as the rules stand",
  reach: "Every wire reaches a step",
  lost: "No message waiting on a wire is lost",
  repo: "Every step that hasn't started has a repo",
};
const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
/** A repo by its folder's name: "/Users/me/Code/backoffice" as "backoffice". */
export const repoName = (repo: string): string => repo.replace(/\/+$/, "").split("/").pop() || repo;
const placeWords = (repo: string | null, worktree: boolean): string => (!repo ? "your home folder" : worktree ? `a worktree of ${repoName(repo)}` : `${repoName(repo)}'s checkout`);
const modeWords = (m: PermissionMode | null): string => PERMISSION_MODE_LABEL[m ?? "default"];

type StepState = "planned" | "open" | "closed";

/** A session as a draft sees it. `agent` null: a terminal. */
interface Step {
  id: string;
  title: string;
  agent: AgentKind | null;
  model: string | null;
  effort: string | null;
  permissionMode: PermissionMode | null;
  prompt: string | null;
  repoPath: string | null;
  worktree: boolean;
  sharesWith: string | null;
  state: StepState;
}

function stepOf(s: SessionInfo, end: WireEnd | null): Step {
  return {
    id: s.id,
    title: s.title,
    agent: s.shell ? null : (s.agent ?? "claude"),
    model: s.model ?? null,
    effort: s.effort ?? null,
    permissionMode: s.permissionMode && s.permissionMode !== "default" ? s.permissionMode : null,
    prompt: s.planned?.prompt ?? null,
    repoPath: s.repoPath,
    worktree: worksInWorktree(s),
    sharesWith: s.planned?.sharesWith ?? null,
    state: s.planned ? "planned" : !end || end.where === "closed" || end.where === "planned" ? "closed" : "open",
  };
}

const asNeighbour = (s: Step | null) => s && { agent: s.agent ?? undefined, model: s.model ?? undefined, effort: s.effort ?? undefined, shell: !s.agent };

/** Every session that wires lead to from `seeds`, either way, wire type aside: the pipeline they're in, as pipelineOf finds one. */
function reached(seeds: Iterable<string>, links: Readonly<Record<string, Wire>>): Set<string> {
  const seen = new Set(seeds);
  const queue = [...seen];
  const ws = Object.values(links);
  while (queue.length) {
    const at = queue.shift()!;
    for (const w of ws) {
      const other = w.from === at ? w.to : w.to === at ? w.from : null;
      if (other !== null && !seen.has(other)) {
        seen.add(other);
        queue.push(other);
      }
    }
  }
  return seen;
}

/** A draft played against the world, change by change, as Apply would make them. */
class Sim {
  readonly links: Record<string, Wire>;
  readonly diff: DiffLine[] = [];
  readonly problems: HealthProblem[] = [];
  private readonly steps = new Map<string, Step>();
  private readonly ends = new Map<string, WireEnd>();
  /** Steps a change names or wires, which the pipeline-wide checks start from. */
  private readonly touched = new Set<string>();
  /** Wires a change made or moved. */
  private readonly wired = new Set<string>();
  private readonly keys = new Set<string>();
  /** The change that added each new step. */
  private readonly addedBy = new Map<string, number>();
  private made = 0;
  private readonly now = Date.now();
  private op = 0;

  constructor(private readonly w: DraftWorld) {
    this.links = { ...w.book.links };
    for (const s of w.sessions) this.steps.set(s.id, stepOf(s, w.end(s.id)));
  }

  run(ops: readonly DraftOp[]): this {
    ops.forEach((o, i) => {
      this.op = i;
      if (o.kind === "insertStep") this.insert(o);
      else if (o.kind === "editStep") this.edit(o.step, o.edit);
      else if (o.kind === "setModel") this.setModel(o.step, o.change);
      else if (o.kind === "repoint") this.repoint(o);
      else if (o.kind === "addWire") this.addWire(o);
      else this.removeWire(o.wire);
    });
    return this;
  }

  private step(id: string): Step | null {
    return this.steps.get(id) ?? null;
  }
  private end(id: string): WireEnd | null {
    return this.ends.get(id) ?? this.w.end(id);
  }
  private ctx(self?: string): WireContext {
    return { end: (id) => this.end(id), links: this.links, ...(this.w.kept ? { kept: this.w.kept } : {}), ...(this.w.roomsUnknown ? { roomsUnknown: this.w.roomsUnknown } : {}), ...(self ? { self } : {}) };
  }
  private name(id: string): string {
    return this.step(id)?.title ?? id;
  }
  private quoted(id: string): string {
    return `“${this.name(id)}”`;
  }
  private between(w: Pick<Wire, "from" | "to">): string {
    return `${this.name(w.from)} → ${this.name(w.to)}`;
  }
  private line(sign: DiffLine["sign"], text: string): void {
    this.diff.push({ sign, text, op: this.op });
  }
  /** This change can't be made: Apply would stop at it, so it blocks, and leaving it out fixes it. */
  private refuse(text: string): void {
    this.problems.push({ check: "rules", op: this.op, text, blocks: true, fix: { kind: "revert", op: this.op, label: "Revert" } });
  }
  private noStep(ref: string): string {
    return isDraftKey(ref) ? `${ref} isn't a step this draft has added by then` : `This Mac has no session "${ref}"`;
  }
  private lost(id: string, w: Wire, how: string): void {
    const real = !!own(this.w.book.links, id);
    this.problems.push({ check: "lost", op: this.op, text: `The message waiting on ${this.between(w)} would be lost: ${how}.`, blocks: true, ...(real ? { fix: { kind: "sendFirst", wire: id, label: "Send it first" } } : {}) });
  }

  /** Wire `id` with its ends moved, checked and made as WireService.repoint makes it; false, said, when it's refused. */
  private move(id: string, from: string, to: string, prefix = "", lostHow?: string): boolean {
    const w = own(this.links, id)!;
    if (isSending(w)) {
      this.refuse(`${prefix}The ${TYPE_WORD[w.type]} ${this.between(w)} is sending right now: apply once that's gone.`);
      return false;
    }
    const ctx = this.ctx(id);
    const why = wireRefusal(from, to, w.type, ctx) ?? settingsRefusal({ from, to, type: w.type }, settingsOf(w), ctx);
    if (why) {
      this.refuse(`${prefix}${why}`);
      return false;
    }
    if (from !== w.from && w.pending) this.lost(id, w, lostHow ?? `moving its from end lets go of what ${this.name(w.from)} readied`);
    put(this.links, id, repointedWire(w, from, to, this.now));
    this.wired.add(id);
    this.touched.add(from).add(to);
    return true;
  }

  /** A new wire, checked and made as WireService.add makes one; its id, or null, said, when it's refused. */
  private add(from: string, to: string, type: WireType, settings: WireSettings, key?: string, prefix = ""): string | null {
    const ctx = this.ctx();
    const why = wireRefusal(from, to, type, ctx) ?? settingsRefusal({ from, to, type }, settings, ctx);
    if (why) {
      this.refuse(`${prefix}${why}`);
      return null;
    }
    const id = key ?? `\0new${++this.made}`;
    const at = createdAtAfter(this.links, this.now);
    put(this.links, id, withSettings(newWire(from, to, type, at), settings, at));
    this.wired.add(id);
    this.touched.add(from).add(to);
    return id;
  }

  private freeKey(key: string): boolean {
    return isDraftKey(key) && !this.keys.has(key) && !this.steps.has(key) && !own(this.links, key);
  }

  private insert(o: DraftInsert): void {
    const title = (o.title ?? "").trim().replace(/\s+/g, " ");
    const a = o.after ? this.step(o.after) : null;
    const b = o.before ? this.step(o.before) : null;
    const where = a && b ? `between ${a.title} and ${b.title}` : a ? `after ${a.title}` : b ? `ahead of ${b.title}` : "";
    const next = a ?? b;
    const spec = insertSpec(o, insertDefaults(asNeighbour(a), asNeighbour(b)));
    const model = spec.model?.trim() || null;
    const effort = spec.effort?.trim() || null;
    const repoPath = o.repoPath !== undefined ? o.repoPath?.trim() || null : (next?.repoPath ?? null);
    const worktree = o.worktree !== undefined ? o.worktree : !!repoPath && !!next?.worktree;
    const extras = [o.agent !== undefined || o.model !== undefined ? `on ${model ? modelChipText(model) : AGENT_NAME[spec.agent]}` : "", o.repoPath !== undefined || o.worktree !== undefined ? `in ${placeWords(repoPath, worktree)}` : ""].filter(Boolean);
    this.line("+", `Added “${title || o.key}”${where ? ` ${where}` : ""}${extras.length ? `, ${extras.join(", ")}` : ""}`);

    if (!this.freeKey(o.key)) return this.refuse(`A new step's key is "new:" and a name no other change in this draft uses, not ${JSON.stringify(o.key)}.`);
    if (o.after && !a) return this.refuse(`${this.noStep(o.after)} to put a step after.`);
    if (o.before && !b) return this.refuse(`${this.noStep(o.before)} to put a step ahead of.`);
    if (!next) return this.refuse("Say where the step goes: after a session, ahead of one, or between two.");
    if (a && b && a.id === b.id) return this.refuse("A step goes between two sessions, not one.");
    for (const s of [a, b]) if (s && !s.agent) return this.refuse(`${this.quoted(s.id)} is a terminal: a step goes next to an agent.`);
    if (!title) return this.refuse("Name the step.");
    if (title.length > 120) return this.refuse("A step's name is at most 120 characters.");
    const named = { model: o.model !== undefined ? model : undefined, effort: o.effort !== undefined ? effort : undefined };
    const modelWhy = named.model || named.effort ? this.w.modelRefusal?.(spec.agent, named.model || undefined, named.effort || undefined) : null;
    if (modelWhy) return this.refuse(modelWhy);
    if (worktree && !repoPath) return this.refuse("A worktree needs a repo.");
    const wiring = insertWiring(a?.id ?? null, b?.id ?? null, o.key, this.links);
    if (!wiring) return this.refuse(`There's no handoff from ${this.quoted(a!.id)} to ${this.quoted(b!.id)} to put a step in.`);

    this.steps.set(o.key, { id: o.key, title, agent: spec.agent, model, effort, permissionMode: null, prompt: o.prompt?.trim() || null, repoPath, worktree, sharesWith: null, state: "planned" });
    this.keys.add(o.key);
    this.addedBy.set(o.key, this.op);
    this.touched.add(o.key);
    const nextEnd = this.end(next.id);
    if (nextEnd) this.ends.set(o.key, { ...nextEnd, id: o.key, title, kind: "agent", debrief: false, tasks: false, takenOver: null, outsideSandbox: false, where: "planned", placed: true, hooksSilent: false, branch: null });
    if (wiring.moved) {
      this.line("−", `Wire ${a!.title} → ${b!.title}, replaced by the two through ${title}`);
      if (!this.move(wiring.moved, o.key, b!.id, `“${title}” couldn't hand off to ${this.quoted(b!.id)}: `, "the step put in between takes its from end")) return;
    }
    this.add(wiring.add.from, wiring.add.to, "handoff", {}, undefined, `${this.quoted(wiring.add.from)} couldn't hand off to ${this.quoted(wiring.add.to)}: `);
  }

  /** The lines a step's spec changing from `was` to `now` reads as. */
  private specLines(was: Step, now: Step, when = ""): void {
    const q = `“${now.title}”`;
    if (now.title !== was.title) this.line("~", `“${was.title}” is called “${now.title}”`);
    const agentMoved = now.agent !== was.agent;
    if (agentMoved || now.model !== was.model || now.effort !== was.effort) {
      const on = (s: Step) => (s.model ? modelChipText(s.model) : agentMoved && s.agent ? AGENT_NAME[s.agent] : "its default model");
      const at = (s: Step) => (s.effort ? `${s.effort} effort` : "its default effort");
      const effortMoved = now.effort !== was.effort;
      const says = (s: Step) => (agentMoved || now.model !== was.model ? `on ${on(s)}${effortMoved ? ` at ${at(s)}` : ""}` : `at ${at(s)}`);
      this.line("~", `${q} runs ${says(now)} instead of ${says(was).replace(/^(on|at) /, "")}${when}`);
    }
    if (now.permissionMode !== was.permissionMode) this.line("~", `${q} starts in ${modeWords(now.permissionMode)} instead of ${modeWords(was.permissionMode)}`);
    if (now.prompt !== was.prompt) this.line("~", now.prompt ? (was.prompt ? `${q} starts with a new prompt` : `${q} starts with a prompt of its own`) : `${q} starts with no prompt of its own`);
    if (now.repoPath !== was.repoPath || now.worktree !== was.worktree) this.line("~", `${q} works in ${placeWords(now.repoPath, now.worktree)} instead of ${placeWords(was.repoPath, was.worktree)}`);
  }

  private edit(ref: string, e: StepEdit): void {
    const s = this.step(ref);
    if (!s) {
      this.line("~", `${ref} is edited`);
      return this.refuse(`${this.noStep(ref)} to edit.`);
    }
    const now: Step = { ...s };
    if (e.title !== undefined) now.title = e.title.trim().replace(/\s+/g, " ");
    if (e.agent !== undefined) now.agent = e.agent;
    if (e.model !== undefined) now.model = e.model?.trim() || null;
    if (e.effort !== undefined) now.effort = e.effort?.trim() || null;
    if (e.permissionMode !== undefined) now.permissionMode = e.permissionMode && e.permissionMode !== "default" ? e.permissionMode : null;
    if (e.prompt !== undefined) now.prompt = e.prompt?.trim() || null;
    const moved = e.repoPath !== undefined || e.worktree !== undefined;
    if (e.repoPath !== undefined) now.repoPath = e.repoPath?.trim() || null;
    if (moved) now.worktree = e.worktree !== undefined ? e.worktree : !!now.repoPath && s.worktree;
    this.specLines(s, now);

    if (s.state !== "planned") return this.refuse(`${this.quoted(s.id)} has started, so its spec can't change.`);
    if (!now.title) return this.refuse("Name the step.");
    if (now.title.length > 120) return this.refuse("A step's name is at most 120 characters.");
    // as PipelineEdits.editStep checks: another agent takes its model and effort along, and must offer them
    const newAgent = now.agent !== s.agent;
    const model = e.model !== undefined ? now.model : newAgent ? s.model : undefined;
    const effort = e.effort !== undefined ? now.effort : newAgent ? s.effort : undefined;
    const modelWhy = now.agent && (model !== undefined || effort !== undefined) ? this.w.modelRefusal?.(now.agent, model, effort) : null;
    if (modelWhy) return this.refuse(modelWhy);
    if (moved && s.sharesWith) return this.refuse(`${this.quoted(s.id)} works in another session's folder, so its repo is that one's: it can't be given one of its own.`);
    if (now.worktree && !now.repoPath) return this.refuse("A worktree needs a repo.");
    this.steps.set(s.id, now);
    this.touched.add(s.id);
  }

  private setModel(ref: string, change: ModelChange): void {
    const s = this.step(ref);
    if (!s) {
      this.line("~", `${ref} runs another model`);
      return this.refuse(`${this.noStep(ref)} to set the model of.`);
    }
    const now: Step = { ...s };
    if (change.model !== undefined) now.model = change.model?.trim() || null;
    if (change.effort !== undefined) now.effort = change.effort?.trim() || null;
    this.specLines(s, now, s.state === "closed" ? " when it's reopened" : "");
    if (!s.agent) return this.refuse(`${this.quoted(s.id)} is a terminal: it has no agent to run a model.`);
    if (s.state === "open") return this.refuse(`${this.quoted(s.id)} is running, and changing its model restarts it: Apply never restarts a session, so set it from its own menu.`);
    const why = this.w.modelRefusal?.(s.agent, change.model === undefined ? undefined : now.model, change.effort === undefined ? undefined : now.effort);
    if (why) return this.refuse(why);
    this.steps.set(s.id, now);
    this.touched.add(s.id);
  }

  private repoint(o: Extract<DraftOp, { kind: "repoint" }>): void {
    const w = own(this.links, o.wire);
    if (!w) {
      this.line("~", `Wire ${o.wire} is moved`);
      return this.refuse(isDraftKey(o.wire) ? `${o.wire} isn't a wire this draft has added by then.` : `There's no wire ${JSON.stringify(o.wire)}.`);
    }
    const from = o.from ?? w.from;
    const to = o.to ?? w.to;
    const type = TYPE_WORD[w.type];
    if (from !== w.from && to !== w.to) this.line("~", `The ${type} ${this.between(w)} runs ${this.between({ from, to })} instead`);
    else if (from !== w.from) this.line("~", `The ${type} into ${this.name(w.to)} comes from ${this.name(from)} instead of ${this.name(w.from)}`);
    else this.line("~", `${this.name(w.from)}'s ${type} goes to ${this.name(to)} instead of ${this.name(w.to)}${w.pending && to !== w.to ? ", with the message waiting on it" : ""}`);
    if (o.from === undefined && o.to === undefined) return this.refuse("Say which end moves: its from, its to, or both.");
    if (from === w.from && to === w.to) return this.refuse("It runs between those two already.");
    this.move(o.wire, from, to);
  }

  private addWire(o: Extract<DraftOp, { kind: "addWire" }>): void {
    const s = o.settings ?? {};
    const says = [s.when === "manual" ? "only when you send" : s.when === "pr-merged" ? "when its pull request merges" : "", s.gate === "automatic" ? "automatic" : "", s.limit !== undefined ? `${s.limit} rounds` : ""].filter(Boolean);
    this.line("+", `${cap(TYPE_WORD[o.type])} ${this.between(o)}${says.length ? `, ${says.join(", ")}` : ""}`);
    if (o.key !== undefined && !this.freeKey(o.key)) return this.refuse(`A new wire's key is "new:" and a name no other change in this draft uses, not ${JSON.stringify(o.key)}.`);
    if (this.add(o.from, o.to, o.type, s, o.key) && o.key) this.keys.add(o.key);
  }

  private removeWire(id: string): void {
    const w = own(this.links, id);
    if (!w) {
      this.line("−", `Wire ${id}`);
      return this.refuse(isDraftKey(id) ? `${id} isn't a wire this draft has added by then.` : `There's no wire ${JSON.stringify(id)}.`);
    }
    this.line("−", `${cap(TYPE_WORD[w.type])} ${this.between(w)}${w.pending ? ", and the message waiting on it" : ""}`);
    if (isSending(w)) return this.refuse(`The ${TYPE_WORD[w.type]} ${this.between(w)} is sending right now: remove it once that's gone, or what it's sending is taken back.`);
    if (w.pending) this.lost(id, w, "it goes with its wire");
    delete this.links[id];
    this.touched.add(w.from).add(w.to);
  }

  /** The nearest step along the wires from `id` that has a repo, the steps it takes its work from first. */
  private nearestRepo(id: string): Step | null {
    const seen = new Set([id]);
    const queue = [id];
    const ordered = wiresInOrder(this.links).map(([, w]) => w);
    while (queue.length) {
      const at = queue.shift()!;
      for (const next of [...ordered.filter((w) => w.to === at).map((w) => w.from), ...ordered.filter((w) => w.from === at).map((w) => w.to)]) {
        if (seen.has(next)) continue;
        seen.add(next);
        const s = this.step(next);
        if (s?.repoPath) return s;
        queue.push(next);
      }
    }
    return null;
  }

  /** The checks across the pipeline as it would be: its wires' rules again, their ends, what waits on them, its steps' repos. */
  health(): DraftHealth {
    const problems = [...this.problems];
    const said = new Set(problems.map((p) => p.text));
    for (const id of this.wired) {
      const w = own(this.links, id);
      if (!w) continue;
      const ctx = this.ctx(id);
      const why = wireRefusal(w.from, w.to, w.type, ctx) ?? settingsRefusal(w, settingsOf(w), ctx);
      if (why && !said.has(why)) problems.push({ check: "rules", text: why, blocks: true });
    }
    const scope = reached(this.touched, this.links);
    for (const [id, w] of wiresInOrder(this.links)) {
      if (!scope.has(w.from) && !scope.has(w.to)) continue;
      const gone = [w.from, w.to].filter((e) => !this.end(e));
      if (!gone.length) continue;
      const real = !!own(this.w.book.links, id);
      problems.push({
        check: "reach",
        text: `The ${TYPE_WORD[w.type]} ${this.between(w)} reaches no step: ${gone.map((g) => this.name(g)).join(" and ")} ${gone.length > 1 ? "are" : "is"} gone.`,
        blocks: false,
        ...(real ? { fix: { kind: "removeWire", wire: id, label: "Remove it" } } : {}),
      });
    }
    for (const id of scope) {
      const s = this.step(id);
      if (!s || s.state !== "planned" || !s.agent || s.repoPath || s.sharesWith) continue;
      const near = this.nearestRepo(id);
      const op = this.addedBy.get(id);
      problems.push({
        check: "repo",
        ...(op !== undefined ? { op } : {}),
        text: `“${s.title}” has no repo, so it would start in your home folder.`,
        blocks: false,
        ...(near?.repoPath ? { fix: { kind: "setRepo", step: id, repo: near.repoPath, worktree: near.worktree, label: `Use ${repoName(near.repoPath)}` } } : {}),
      });
    }
    const found = new Set(problems.map((p) => p.check));
    return { problems, passed: (Object.keys(PASSED) as HealthCheckName[]).filter((c) => !found.has(c)).map((c) => PASSED[c]) };
  }
}

/** A draft's changes as plain lines, in order: what Apply would do. */
export function draftDiff(ops: readonly DraftOp[], world: DraftWorld): DiffLine[] {
  return new Sim(world).run(ops).diff;
}

/**
 * A draft checked against the wire book as it would be after it: each change as Apply makes it (wireRefusal,
 * settingsRefusal and the checks main makes on a step's spec), then across the pipeline those changes reach: every
 * wire's ends still there, no message waiting on a wire let go (a from end moved, a wire removed, a step put in), and
 * every not-started step with a repo. Each problem says whether it blocks Apply and, where one exists, its fix.
 */
export function healthCheck(ops: readonly DraftOp[], world: DraftWorld): DraftHealth {
  return new Sim(world).run(ops).health();
}

/** pipelines:check's answer: a draft's lines, its health and the fingerprint its Apply takes (draftSeen). */
export function checkDraft(ops: readonly DraftOp[], world: DraftWorld): DraftCheck {
  const sim = new Sim(world).run(ops);
  return { diff: sim.diff, health: sim.health(), seen: draftSeen(ops, world) };
}

/** JSON with each object's keys in order, so the same record reads the same however it was built. */
function stable(v: unknown): string {
  if (Array.isArray(v)) return `[${v.map(stable).join(",")}]`;
  if (isObj(v))
    return `{${Object.keys(v)
      .filter((k) => v[k] !== undefined)
      .sort()
      .map((k) => `${JSON.stringify(k)}:${stable(v[k])}`)
      .join(",")}}`;
  return JSON.stringify(v) ?? "null";
}

/** A 53-bit hash of `s` (cyrb53), in base 36: a change check, never a secret. */
function hash53(s: string): string {
  let h1 = 0xdeadbeef;
  let h2 = 0x41c6ce57;
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    h1 = Math.imul(h1 ^ c, 2654435761);
    h2 = Math.imul(h2 ^ c, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return (4294967296 * (2097151 & h2) + (h1 >>> 0)).toString(36);
}

/**
 * The fingerprint of what draft `ops` is made against: every wire of the pipeline its changes reach (records whole, what
 * waits on them included) and each of that pipeline's sessions as the rules and its spec have it. Apply refuses a draft
 * whose fingerprint has changed since its check: what was reviewed isn't what it would act on.
 */
export function draftSeen(ops: readonly DraftOp[], world: DraftWorld): string {
  const links = world.book.links;
  const seeds = new Set<string>();
  const named: string[] = [];
  const step = (ref: string | null | undefined) => {
    if (ref && !isDraftKey(ref)) seeds.add(ref);
  };
  for (const o of ops) {
    if (o.kind === "insertStep") [o.after, o.before].forEach(step);
    else if (o.kind === "editStep" || o.kind === "setModel") step(o.step);
    else if (o.kind === "addWire") [o.from, o.to].forEach(step);
    else {
      named.push(o.wire);
      if (o.kind === "repoint") [o.from, o.to].forEach(step);
      const w = own(links, o.wire);
      if (w) [w.from, w.to].forEach(step);
    }
  }
  const members = reached(seeds, links);
  const byId = new Map(world.sessions.map((s) => [s.id, s]));
  const sessions = [...members].sort().map((id) => {
    const s = byId.get(id);
    const e = world.end(id);
    return [
      id,
      s ? { title: s.title, agent: s.agent, shell: s.shell, model: s.model, effort: s.effort, permissionMode: s.permissionMode, repoPath: s.repoPath, cwd: s.cwd, planned: s.planned } : null,
      e ? { where: e.where === "dead" ? "running" : e.where, kind: e.kind, room: e.room, takenOver: e.takenOver, outsideSandbox: e.outsideSandbox, debrief: e.debrief, tasks: e.tasks, ticket: e.ticket, branch: e.branch } : null,
    ];
  });
  const wires = Object.keys(links)
    .filter((id) => members.has(links[id].from) || members.has(links[id].to))
    .sort()
    .map((id) => [id, links[id]]);
  const missing = named.filter((id) => !own(links, id)).sort();
  const text = stable({ sessions, wires, missing });
  return `v1-${text.length.toString(36)}-${hash53(text)}`;
}

/** The keys of new steps and wires op `o` names: what it needs an earlier change to have added. */
function keysNamed(o: DraftOp): string[] {
  const refs = o.kind === "insertStep" ? [o.after, o.before] : o.kind === "editStep" || o.kind === "setModel" ? [o.step] : o.kind === "addWire" ? [o.from, o.to] : o.kind === "repoint" ? [o.wire, o.from, o.to] : [o.wire];
  return refs.filter(isDraftKey);
}

/** Draft `ops` without change `i`, and without every later change that names a step or wire it would have added. */
export function withoutOp(ops: readonly DraftOp[], i: number): DraftOp[] {
  const gone = new Set<string>();
  return ops.filter((o, k) => {
    const drop = k === i || keysNamed(o).some((key) => gone.has(key));
    if (drop && (o.kind === "insertStep" || o.kind === "addWire") && o.key) gone.add(o.key);
    return !drop;
  });
}

/**
 * Draft `ops` with health fix `fix` made: a repo set on the step a draft adds (its insertStep), or on a step it has
 * (its latest editStep, else a new one); a wire's removal added; a change left out (withoutOp).
 */
export function withFix(ops: readonly DraftOp[], fix: DraftFix): DraftOp[] {
  if (fix.kind === "revert") return withoutOp(ops, fix.op);
  if (fix.kind === "removeWire") return [...ops, { kind: "removeWire", wire: fix.wire }];
  const place = { repoPath: fix.repo, worktree: fix.worktree };
  const at = ops.findIndex((o) => o.kind === "insertStep" && o.key === fix.step);
  if (at >= 0) return ops.map((o, k) => (k === at ? { ...o, ...place } : o)) as DraftOp[];
  let edit = -1;
  ops.forEach((o, k) => {
    if (o.kind === "editStep" && o.step === fix.step) edit = k;
  });
  if (edit >= 0) return ops.map((o, k) => (k === edit && o.kind === "editStep" ? { ...o, edit: { ...o.edit, ...place } } : o));
  return [...ops, { kind: "editStep", step: fix.step, edit: place }];
}

// ---- a draft from another process, or stored -------------------------------------------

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
      throw new Error(`Change ${i + 1}: ${err instanceof Error ? err.message : String(err)}`, { cause: err });
    }
  });
}

// ---- what an Apply keeps for its Undo ----------------------------------------------------

/** A not-started step's spec, as an edit's Undo checks it's unchanged and sets it back. */
export interface StepSpec {
  title: string;
  agent: AgentKind;
  model: string | null;
  effort: string | null;
  permissionMode: PermissionMode | null;
  prompt: string | null;
  repoPath: string | null;
  worktree: boolean;
}

export const specOfStep = (s: SessionInfo): StepSpec => ({
  title: s.title,
  agent: s.agent ?? "claude",
  model: s.model ?? null,
  effort: s.effort ?? null,
  permissionMode: s.permissionMode && s.permissionMode !== "default" ? s.permissionMode : null,
  prompt: s.planned?.prompt ?? null,
  repoPath: s.repoPath,
  worktree: !!s.planned?.worktree,
});

/** The edit that sets back what `edit` changed on a step that was `before`: another agent takes its model and effort back with it, another repo its worktree. */
export function backEdit(edit: StepEdit, before: StepSpec): StepEdit {
  return {
    ...(edit.title !== undefined ? { title: before.title } : {}),
    ...(edit.agent !== undefined ? { agent: before.agent, model: before.model, effort: before.effort } : {}),
    ...(edit.model !== undefined ? { model: before.model } : {}),
    ...(edit.effort !== undefined ? { effort: before.effort } : {}),
    ...(edit.permissionMode !== undefined ? { permissionMode: before.permissionMode } : {}),
    ...(edit.prompt !== undefined ? { prompt: before.prompt } : {}),
    ...(edit.repoPath !== undefined || edit.worktree !== undefined ? { repoPath: before.repoPath, worktree: before.worktree } : {}),
  };
}

export interface WireEnds {
  from: string;
  to: string;
}

/**
 * A not-started step's branch settings as its record held them before an edit moved its repo or worktree (editPlanned
 * lets them go then): the branch it's cut from, and whether its branch leads with its ticket. Its Undo puts them back.
 */
export interface PlacedBack {
  base: string | null;
  ticketBranch: boolean;
}

/** What `s`'s record holds of where it starts that an edit of its repo or worktree lets go. */
export const placedBackOf = (s: Pick<SessionInfo, "planned">): PlacedBack => ({ base: s.planned?.base ?? null, ticketBranch: !!s.planned?.ticketBranch });

/**
 * How one applied change is put back, from what main held as it made it (never what a window sends):
 * - inserted: the handoff it took moved back (`moved`, its record before), then the step forgotten with the wires it
 *   was made with (`wires`);
 * - edited, model: the spec or model set back (`back`) while it's still as the change left it (`after`);
 * - repointed: the wire's record before, while it still runs between the ends the change gave it;
 * - added: the wire taken away; removed: its record put back.
 */
export type AppliedUndo =
  | { kind: "inserted"; step: string; title: string; wires: string[]; moved: { wire: string; before: Wire; after: WireEnds } | null }
  | { kind: "edited"; step: string; back: StepEdit; after: StepSpec; /** What its record held of where it starts, when the edit moved its repo or worktree: its base and ticket branch go back with them. */ place?: PlacedBack }
  | { kind: "model"; step: string; did: "edited" | "stored"; back: ModelChange; after: { model: string | null; effort: string | null } }
  | { kind: "repointed"; wire: string; before: Wire; after: WireEnds }
  | { kind: "added"; wire: string; made: KeptWire }
  | { kind: "removed"; wire: string; before: Wire };

/** One Apply, kept for "History ▾" and its one Undo: its lines as its check said them, and each change's Undo, oldest first. */
export interface AppliedEdit {
  token: string;
  at: number;
  lines: Pick<DiffLine, "sign" | "text">[];
  undo: AppliedUndo[];
}

/** An Apply as History lists it (pipelines:history): why its Undo can't run now, or null when it can. */
export interface AppliedSummary {
  token: string;
  at: number;
  lines: Pick<DiffLine, "sign" | "text">[];
  undoRefused: string | null;
}

/**
 * Where a pipeline's applied edits are kept (applied[] in pipeline-runs.json; memoryHistory until that store is wired
 * in). Each keeps its own cap, dropping the oldest.
 */
export interface AppliedHistory {
  /** Keep `entry` as pipeline `pipeline`'s newest. Throws when it can't be kept. */
  append(pipeline: string, entry: AppliedEdit): void;
  /** Pipeline `pipeline`'s applied edits, newest first. */
  list(pipeline: string): AppliedEdit[];
  /** Take entry `token` out of pipeline `pipeline`'s history and answer it; undefined when it isn't there. */
  take(pipeline: string, token: string): AppliedEdit | undefined;
}

/** pipelines:apply's answer: what was applied (a `note` when its Undo couldn't be kept), or why nothing was. */
export type DraftApplyReply =
  | { applied: AppliedSummary; note: string | null }
  | {
      refused: string;
      /** The pipeline changed since the draft's check: check it again. */
      changed?: true;
      /** What blocks it: the check that refused it. */
      health?: DraftHealth;
      /** The change that failed as it was made (its index), and why; every change before it was taken back. */
      failed?: { op: number; why: string };
      /** What couldn't be taken back, when anything couldn't: said, never left silently. */
      left?: string[];
    };

/** pipelines:undoApply's answer: undone, with what couldn't be put back (`left`, kept in its History to try again), or refused with nothing changed. */
export type UndoApplyReply = { undone: string; left: string[] } | { refused: string };

const SIGNS = ["+", "~", "−"] as const;

/** A stored step id or wire id: text, not empty. */
const isId = (v: unknown): v is string => typeof v === "string" && !!v && v.length <= 200;
const isEnds = (v: unknown): v is WireEnds => isObj(v) && isId(v.from) && isId(v.to);
const orNull = (v: unknown): v is string | null => v === null || typeof v === "string";

function readSpec(raw: unknown): StepSpec | string {
  if (!isObj(raw) || typeof raw.title !== "string" || !AGENT_KINDS.includes(raw.agent as AgentKind) || typeof raw.worktree !== "boolean") return "its step's spec can't be read";
  const { model, effort, prompt, repoPath, permissionMode } = raw;
  if (!orNull(model) || !orNull(effort) || !orNull(prompt) || !orNull(repoPath) || !(permissionMode === null || isPermissionMode(permissionMode))) return "its step's spec can't be read";
  return { title: raw.title, agent: raw.agent as AgentKind, model, effort, permissionMode, prompt, repoPath, worktree: raw.worktree };
}

function readUndo(raw: unknown): AppliedUndo | string {
  if (!isObj(raw)) return "a change's Undo isn't one";
  const wire = (v: unknown): Wire | string => readStoredWire(v);
  try {
    switch (raw.kind) {
      case "inserted": {
        if (!isId(raw.step) || typeof raw.title !== "string" || !Array.isArray(raw.wires) || !raw.wires.every(isId)) return "its inserted step can't be read";
        const base = { kind: "inserted" as const, step: raw.step, title: raw.title, wires: raw.wires as string[] };
        if (raw.moved === null) return { ...base, moved: null };
        const m = raw.moved;
        if (!isObj(m) || !isId(m.wire) || !isEnds(m.after)) return "the wire it moved can't be read";
        const before = wire(m.before);
        return typeof before === "string" ? before : { ...base, moved: { wire: m.wire, before, after: { from: m.after.from, to: m.after.to } } };
      }
      case "edited": {
        if (!isId(raw.step)) return "its edited step can't be read";
        const after = readSpec(raw.after);
        if (typeof after === "string") return after;
        const p = raw.place;
        if (p !== undefined && (!isObj(p) || !orNull(p.base) || typeof p.ticketBranch !== "boolean")) return "where its step started from can't be read";
        return { kind: "edited", step: raw.step, back: readStepEdit(raw.back), after, ...(p !== undefined ? { place: { base: p.base as string | null, ticketBranch: p.ticketBranch as boolean } } : {}) };
      }
      case "model": {
        if (!isId(raw.step) || (raw.did !== "edited" && raw.did !== "stored") || !isObj(raw.after) || !orNull(raw.after.model) || !orNull(raw.after.effort)) return "its model change can't be read";
        return { kind: "model", step: raw.step, did: raw.did, back: readModelChange(raw.back), after: { model: raw.after.model, effort: raw.after.effort } };
      }
      case "repointed": {
        if (!isId(raw.wire) || !isEnds(raw.after)) return "its moved wire can't be read";
        const before = wire(raw.before);
        return typeof before === "string" ? before : { kind: "repointed", wire: raw.wire, before, after: { from: raw.after.from, to: raw.after.to } };
      }
      case "added": {
        const m = raw.made;
        if (!isId(raw.wire) || !isObj(m) || !isId(m.from) || !isId(m.to) || !WIRE_TYPES.includes(m.type as WireType)) return "its new wire can't be read";
        return { kind: "added", wire: raw.wire, made: { from: m.from, to: m.to, type: m.type as WireType } };
      }
      case "removed": {
        if (!isId(raw.wire)) return "its removed wire can't be read";
        const before = wire(raw.before);
        return typeof before === "string" ? before : { kind: "removed", wire: raw.wire, before };
      }
      default:
        return `there's no change of kind ${JSON.stringify(raw.kind)} to undo`;
    }
  } catch (err) {
    // readStepEdit and readModelChange throw what's wrong with an edit's shape
    return err instanceof Error ? err.message : String(err);
  }
}

/** A stored applied edit (applied[] in pipeline-runs.json), checked whole, or why it can't be used: one bad part and its Undo would be wrong. */
export function readAppliedEdit(raw: unknown): AppliedEdit | string {
  if (!isObj(raw) || !isId(raw.token) || typeof raw.at !== "number" || !Array.isArray(raw.lines) || !Array.isArray(raw.undo)) return "it isn't an applied edit";
  const lines: AppliedEdit["lines"] = [];
  for (const l of raw.lines) {
    if (!isObj(l) || !SIGNS.includes(l.sign as DiffLine["sign"]) || typeof l.text !== "string") return "one of its lines can't be read";
    lines.push({ sign: l.sign as DiffLine["sign"], text: l.text });
  }
  const undo: AppliedUndo[] = [];
  for (const u of raw.undo) {
    const read = readUndo(u);
    if (typeof read === "string") return read;
    undo.push(read);
  }
  return { token: raw.token, at: raw.at, lines, undo };
}
