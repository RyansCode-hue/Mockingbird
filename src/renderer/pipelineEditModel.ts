import { isDraftKey, readDraft, withoutOp, type DraftApplyReply, type DraftHealth, type DraftOp, type HealthProblem, type UndoApplyReply } from "../shared/pipelineDraft";
import type { PipelineView } from "../shared/pipelineApi";
import { insertDefaults, worksInWorktree } from "../shared/pipelineEdit";
import type { PermissionMode } from "../shared/permissionModes";
import type { AgentKind, ModelChange, SessionInfo, StepEdit } from "../shared/types";
import type { WireType } from "../shared/wires";
import { plural } from "../shared/format";
import type { SheetRow, StepRow, WireRow } from "./pipelineViewModel";

/**
 * A pipeline's Edit mode's plain logic (PipelineEditMode.tsx, PipeEdit.dc.html): staged edits kept by pipeline in the
 * window's prefs and read back as main reads a draft, staged changes that no longer apply dropped and said, what the
 * toolbar, Changes and Health say, and how the run sheet shows what's staged. Main checks and applies a draft
 * (pipelines:check, :apply); nothing here decides whether a change can be made.
 */

/** Where staged edits are kept between launches and view switches: by pipeline id. */
export const DRAFTS_PREF = "mb.pipeline.drafts";

export type Drafts = Readonly<Record<string, readonly DraftOp[]>>;

/** Stored drafts read back, each checked as main checks one (readDraft): one that can't be read is dropped, and said. */
export function readStoredDrafts(raw: unknown): { drafts: Record<string, DraftOp[]>; dropped: string[] } {
  if (raw === null || raw === undefined) return { drafts: {}, dropped: [] };
  if (typeof raw !== "object" || Array.isArray(raw)) return { drafts: {}, dropped: ["The staged pipeline edits couldn't be read, so they were dropped."] };
  const drafts: Record<string, DraftOp[]> = {};
  const dropped: string[] = [];
  for (const [id, ops] of Object.entries(raw as Record<string, unknown>)) {
    try {
      const read = readDraft(ops);
      if (read.length) drafts[id] = read;
    } catch (err) {
      dropped.push(`One pipeline's staged edits couldn't be read, so they were dropped (${err instanceof Error ? err.message : String(err)}).`);
    }
  }
  return { drafts, dropped };
}

/** Pipeline `id`'s staged edits set: none takes it out, so a pipeline with nothing staged keeps nothing. */
export function withDraft(drafts: Drafts, id: string, ops: readonly DraftOp[]): Record<string, DraftOp[]> {
  const { [id]: _was, ...rest } = drafts as Record<string, DraftOp[]>;
  return ops.length ? { ...rest, [id]: [...ops] } : rest;
}

/** A key no change of `ops` uses yet, for a step or wire a new change adds: "new:step1", "new:step2", … */
export function freshKey(ops: readonly DraftOp[], kind: "step" | "wire"): string {
  const used = new Set(ops.flatMap((o) => ((o.kind === "insertStep" || o.kind === "addWire") && o.key ? [o.key] : [])));
  for (let n = 1; ; n++) if (!used.has(`new:${kind}${n}`)) return `new:${kind}${n}`;
}

/** What a draft's changes name must still be there: a step of the pipeline, a wire of it, a session on this Mac. */
export interface DraftScope {
  step: (id: string) => boolean;
  wire: (id: string) => boolean;
  session: (id: string) => boolean;
  /** A step's or session's name, for what's said. */
  name: (id: string) => string;
}

/** The scope of pipeline view `v`: its steps and wires, and `session` for any other end a wire can be given. */
export const scopeOf = (v: Pick<PipelineView, "steps" | "wires">, session: (id: string) => boolean): DraftScope => {
  const steps = new Map(v.steps.map((s) => [s.id, s.title]));
  const wires = new Set(v.wires.map((w) => w.id));
  return { step: (id) => steps.has(id), wire: (id) => wires.has(id), session: (id) => steps.has(id) || session(id), name: (id) => steps.get(id) ?? id };
};

/** Why change `o` no longer applies in `scope`, or null: a step, wire or session it names (by id) is gone from it. */
export function staleWhy(o: DraftOp, scope: DraftScope): string | null {
  const real = (id: string | null | undefined): id is string => !!id && !isDraftKey(id);
  const quoted = (id: string) => `“${scope.name(id)}”`;
  switch (o.kind) {
    case "insertStep": {
      const gone = [o.after, o.before].find((id) => real(id) && !scope.step(id));
      return gone ? `the new step “${o.title}”: ${quoted(gone)} isn't in this pipeline any more` : null;
    }
    case "editStep":
    case "setModel":
      return real(o.step) && !scope.step(o.step) ? `the change to ${quoted(o.step)}: it isn't in this pipeline any more` : null;
    case "removeWire":
      return real(o.wire) && !scope.wire(o.wire) ? "taking away a wire: it isn't in this pipeline any more" : null;
    case "repoint": {
      if (real(o.wire) && !scope.wire(o.wire)) return "moving a wire: it isn't in this pipeline any more";
      const gone = [o.from, o.to].find((id) => real(id) && !scope.session(id));
      return gone ? `moving a wire to ${quoted(gone)}: it isn't on this Mac any more` : null;
    }
    case "addWire": {
      const gone = [o.from, o.to].find((id) => real(id) && !scope.session(id));
      return gone ? `a new wire with ${quoted(gone)}: it isn't on this Mac any more` : null;
    }
  }
}

/**
 * Draft `ops` without the changes that no longer apply in `scope`, each with the later changes that build on what it
 * would have added (withoutOp), and what each dropped was, to be said: never dropped silently.
 */
export function dropStale(ops: readonly DraftOp[], scope: DraftScope): { ops: DraftOp[]; dropped: string[] } {
  let now = [...ops];
  const dropped: string[] = [];
  for (let i = 0; i < now.length; ) {
    const why = staleWhy(now[i], scope);
    if (!why) {
      i++;
      continue;
    }
    const after = withoutOp(now, i);
    const also = now.length - after.length - 1;
    dropped.push(also > 0 ? `${why} (and ${plural(also, "change")} built on it)` : why);
    now = after;
  }
  return { ops: now, dropped };
}

/** What a stale drop says: "Dropped 1 staged change that no longer applies: …". */
export function staleLine(dropped: readonly string[]): string {
  return `Dropped ${plural(dropped.length, "staged change")} that no longer ${dropped.length === 1 ? "applies" : "apply"}: ${dropped.join("; ")}.`;
}

// ---- what the toolbar, Changes and Health say ------------------------------------------------------------------

/** The toolbar's count: "3 changes, not applied", or that nothing is staged. */
export const changesLine = (n: number): string => (n ? `${plural(n, "change")}, not applied` : "Nothing staged");

export const blockingOf = (h: DraftHealth | null | undefined): HealthProblem[] => h?.problems.filter((p) => p.blocks) ?? [];

/** Health's line beside its title: what blocks Apply, else the warnings, else that it's clear. */
export function healthLine(h: DraftHealth): string {
  const blocking = blockingOf(h).length;
  const warnings = h.problems.length - blocking;
  if (blocking) return `${blocking === 1 ? "1 thing" : `${blocking} things`} to fix before Apply${warnings ? `, and ${plural(warnings, "warning")}` : ""}`;
  if (warnings) return `${plural(warnings, "warning")}: nothing blocks Apply`;
  return "Nothing to fix";
}

/** Why Apply is off, or null when it can go: nothing staged, a check under way or failed, or a problem that blocks. */
export function applyOff(o: { ops: number; checked: boolean; checkError: string | null; health: DraftHealth | null; busy: boolean }): string | null {
  if (!o.ops) return "Nothing is staged to apply";
  if (o.busy) return "Another Apply or Undo is under way";
  if (o.checkError) return `It couldn't be checked, so it can't be applied: ${o.checkError}`;
  if (!o.checked || !o.health) return "Checking the changes…";
  const blocking = blockingOf(o.health);
  if (blocking.length) return `${blocking.length === 1 ? "One thing" : `${blocking.length} things`} to fix first: ${blocking[0].text}`;
  return null;
}

/** An answer said in Edit mode: red only where something didn't go, never amber (nothing here waits on you). */
export interface EditSaid {
  text: string;
  tone: "plain" | "failed";
  /** The change that failed as Apply made it, marked in Changes, and whether every change before it was taken back. */
  failedOp?: number;
  rolledBack?: boolean;
  /** The pipeline changed underneath: Changes and Health are checked again. */
  changed?: boolean;
}

/** pipelines:apply's answer, said. `count` is how many changes it was given, as Changes listed them. */
export function applySaid(r: DraftApplyReply | { error: string }, count: number): EditSaid {
  if ("error" in r) return { text: `Nothing was applied: ${r.error}`, tone: "failed" };
  if ("applied" in r) return { text: `Applied ${plural(count, "change")}.${r.note ? ` ${r.note}` : " Undo puts it all back."}`, tone: r.note ? "failed" : "plain" };
  if (r.changed) return { text: `${r.refused} Changes and Health are checked again below.`, tone: "plain", changed: true };
  // main's refusal names the change that failed and says whether the ones before it were all taken back
  if (r.failed) return { text: r.refused, tone: "failed", failedOp: r.failed.op, rolledBack: !r.left?.length };
  return { text: r.refused, tone: "failed" };
}

/** pipelines:undoApply's answer, said. */
export function undoSaid(r: UndoApplyReply | { error: string }): EditSaid {
  if ("error" in r) return { text: `Nothing was undone: ${r.error}`, tone: "failed" };
  if ("refused" in r) return { text: r.refused, tone: "failed" };
  if (r.left.length) return { text: `Undone, except: ${r.left.join("; ")}. What's left stays in History to try again.`, tone: "failed" };
  return { text: "Undone: everything that Apply changed is back as it was.", tone: "plain" };
}

// ---- the run sheet with what's staged ------------------------------------------------------------------------

/** What's staged, as the run sheet marks it on its rows. */
export interface DraftMarks {
  /** Steps a change edits: their spec, or their model. */
  changed: ReadonlySet<string>;
  /** Wires a change takes away. */
  removed: ReadonlySet<string>;
  /** Wires a change moves, with the ends it gives them. */
  moved: ReadonlyMap<string, { from?: string; to?: string }>;
  /** Steps a change adds, keyed by draft key. */
  added: readonly { key: string; title: string; after: string | null; before: string | null; op: number }[];
  /** Wires a change adds. */
  wires: readonly { from: string; to: string; type: WireType; op: number }[];
}

export function draftMarks(ops: readonly DraftOp[]): DraftMarks {
  const changed = new Set<string>();
  const removed = new Set<string>();
  const moved = new Map<string, { from?: string; to?: string }>();
  const added: { key: string; title: string; after: string | null; before: string | null; op: number }[] = [];
  const wires: { from: string; to: string; type: WireType; op: number }[] = [];
  ops.forEach((o, op) => {
    if (o.kind === "insertStep") added.push({ key: o.key, title: o.title, after: o.after ?? null, before: o.before ?? null, op });
    else if (o.kind === "editStep" || o.kind === "setModel") changed.add(o.step);
    else if (o.kind === "removeWire") removed.add(o.wire);
    else if (o.kind === "repoint") moved.set(o.wire, { ...moved.get(o.wire), ...(o.from ? { from: o.from } : {}), ...(o.to ? { to: o.to } : {}) });
    else wires.push({ from: o.from, to: o.to, type: o.type, op });
  });
  return { changed, removed, moved, added, wires };
}

/** A run sheet row in Edit mode: as it is, or marked; and the steps and wires a change adds, where they'd go. */
export type EditRow =
  | (StepRow & { mark: "changed" | null })
  | (WireRow & { mark: "removed" | "moved" | null; movedTo: string | null })
  | { kind: "newStep"; key: string; title: string; where: string; op: number }
  | { kind: "newWire"; key: string; from: string; to: string; type: WireType; op: number };

/**
 * The run sheet's rows with draft `ops` marked: a step a change edits, a wire it takes away or moves (with where to); a
 * step it adds after the rows of the step it follows (ahead of the one it leads into when it follows none), and a wire
 * it adds after the rows of the step it leaves (or of that new step). `name` names a step, a new one by its title.
 */
export function editRows(rows: readonly SheetRow[], ops: readonly DraftOp[], name: (id: string) => string): EditRow[] {
  const m = draftMarks(ops);
  const titled = new Map(m.added.map((a) => [a.key, a.title]));
  const called = (id: string) => titled.get(id) ?? name(id);
  const out: EditRow[] = [];
  const placedSteps = new Set<string>();
  const placedWires = new Set<number>();
  const pushWire = (w: DraftMarks["wires"][number]) => {
    placedWires.add(w.op);
    out.push({ kind: "newWire", key: `new-wire:${w.op}`, from: w.from, to: called(w.to), type: w.type, op: w.op });
  };
  // a step's own rows end with the wires a change adds from it, then the steps added after it (and after those)
  const close = (id: string) => {
    for (const w of m.wires) if (w.from === id && !placedWires.has(w.op)) pushWire(w);
    for (const a of m.added) if (a.after === id && !placedSteps.has(a.key)) pushStep(a);
  };
  const pushStep = (a: DraftMarks["added"][number]) => {
    placedSteps.add(a.key);
    const where = a.after && a.before ? `between ${called(a.after)} and ${called(a.before)}` : a.after ? `after ${called(a.after)}` : `ahead of ${called(a.before!)}`;
    out.push({ kind: "newStep", key: a.key, title: a.title, where, op: a.op });
    close(a.key);
  };
  let open: string | null = null;
  for (const r of rows) {
    if (r.kind === "step") {
      if (open) close(open);
      for (const a of m.added) if (!a.after && a.before === r.id && !placedSteps.has(a.key)) pushStep(a);
      out.push({ ...r, mark: m.changed.has(r.id) ? "changed" : null });
      open = r.id;
      continue;
    }
    const to = r.wires.length === 1 ? m.moved.get(r.key) : undefined;
    const movedTo = to ? [to.from && `from ${called(to.from)}`, to.to && `to ${called(to.to)}`].filter(Boolean).join(", ") : null;
    out.push({ ...r, mark: r.wires.some((id) => m.removed.has(id)) ? "removed" : to ? "moved" : null, movedTo });
  }
  if (open) close(open);
  // what has no neighbour among the sheet's rows goes last, not lost
  for (const a of m.added) if (!placedSteps.has(a.key)) pushStep(a);
  for (const w of m.wires) if (!placedWires.has(w.op)) pushWire(w);
  return out;
}

// ---- staging a change from a gesture --------------------------------------------------------------------------

/** What a step's dialog holds (PipelineEdit.tsx's StepSpec, every field given): "" for a default model, effort, prompt or no repo. */
export interface DialogSpec {
  title: string;
  agent: AgentKind;
  model: string;
  effort: string;
  prompt: string;
  permissionMode: PermissionMode;
  repoPath: string;
  worktree: boolean;
}

export const specOfSession = (s: SessionInfo): DialogSpec => ({
  title: s.title,
  agent: s.agent ?? "claude",
  model: s.model ?? "",
  effort: s.effort ?? "",
  prompt: s.planned?.prompt ?? "",
  permissionMode: s.permissionMode ?? "default",
  repoPath: s.repoPath ?? "",
  worktree: worksInWorktree(s),
});

/** What a step put between `a` and `b` (either may be missing) takes from them, as its dialog opens on it. */
export function insertDefaultsSpec(a: SessionInfo | null | undefined, b: SessionInfo | null | undefined): DialogSpec {
  const d = insertDefaults(a, b);
  const next = a ?? b;
  return { title: "", agent: d.agent, model: d.model ?? "", effort: d.effort ?? "", prompt: "", permissionMode: "default", repoPath: next?.repoPath ?? "", worktree: !!next?.repoPath && !!next && worksInWorktree(next) };
}

/** What changed from `was` to `now`, as a spec edit; empty when nothing did. Another agent takes its model and effort along. */
export function stepEditOf(was: DialogSpec, now: DialogSpec): StepEdit {
  const e: StepEdit = {};
  if (now.title.trim() !== was.title) e.title = now.title.trim();
  if (now.agent !== was.agent) Object.assign(e, { agent: now.agent, model: now.model || null, effort: now.effort || null });
  if (now.model !== was.model) e.model = now.model || null;
  if (now.effort !== was.effort) e.effort = now.effort || null;
  if (now.permissionMode !== was.permissionMode) e.permissionMode = now.permissionMode === "default" ? null : now.permissionMode;
  if (now.prompt !== was.prompt) e.prompt = now.prompt.trim() ? now.prompt : null;
  if (now.repoPath !== was.repoPath || now.worktree !== was.worktree) Object.assign(e, { repoPath: now.repoPath || null, worktree: !!now.repoPath && now.worktree });
  return e;
}

/** `spec` with `edit` made on it: a step's dialog opening on a step the draft edits already. */
export function specWith(spec: DialogSpec, edit: StepEdit): DialogSpec {
  const s = { ...spec };
  if (edit.title !== undefined) s.title = edit.title;
  if (edit.agent !== undefined) s.agent = edit.agent;
  if (edit.model !== undefined) s.model = edit.model ?? "";
  if (edit.effort !== undefined) s.effort = edit.effort ?? "";
  if (edit.permissionMode !== undefined) s.permissionMode = edit.permissionMode ?? "default";
  if (edit.prompt !== undefined) s.prompt = edit.prompt ?? "";
  if (edit.repoPath !== undefined) s.repoPath = edit.repoPath ?? "";
  if (edit.worktree !== undefined) s.worktree = edit.worktree;
  return s;
}

/** The latest staged spec edit of step `step`, else none. */
export const stagedEdit = (ops: readonly DraftOp[], step: string): StepEdit | null => {
  for (let i = ops.length - 1; i >= 0; i--) {
    const o = ops[i];
    if (o.kind === "editStep" && o.step === step) return o.edit;
  }
  return null;
};

/** Draft `ops` with step `step`'s staged spec edit set to `edit`: its latest editStep replaced (taken out when `edit` is empty), else one added. */
export function withStepEdit(ops: readonly DraftOp[], step: string, edit: StepEdit): DraftOp[] {
  const empty = !Object.keys(edit).length;
  let at = -1;
  ops.forEach((o, i) => {
    if (o.kind === "editStep" && o.step === step) at = i;
  });
  if (at < 0) return empty ? [...ops] : [...ops, { kind: "editStep", step, edit }];
  return empty ? ops.filter((_, i) => i !== at) : ops.map((o, i) => (i === at ? { kind: "editStep", step, edit } : o));
}

/** Draft `ops` with step `step`'s staged model change set to `change`: its setModel replaced, else one added. */
export function withModelChange(ops: readonly DraftOp[], step: string, change: ModelChange): DraftOp[] {
  const at = ops.findIndex((o) => o.kind === "setModel" && o.step === step);
  const op: DraftOp = { kind: "setModel", step, change };
  return at < 0 ? [...ops, op] : ops.map((o, i) => (i === at ? op : o));
}

/** Draft `ops` with wire `wire` moved to `ends`: a staged move of it takes the new ends too, else one is added. */
export function withRepoint(ops: readonly DraftOp[], wire: string, ends: { from?: string; to?: string }): DraftOp[] {
  const at = ops.findIndex((o) => o.kind === "repoint" && o.wire === wire);
  if (at < 0) return [...ops, { kind: "repoint", wire, ...ends }];
  return ops.map((o, i) => (i === at && o.kind === "repoint" ? { ...o, ...ends } : o));
}

/**
 * The changes that add step `key` from its dialog: its insertStep, naming only what differs from what it takes from
 * its neighbours (`defaults`), and its permission mode, when not the default, as an edit of it (an insert takes none).
 */
export function insertOpsOf(key: string, where: { after?: string | null; before?: string | null }, defaults: DialogSpec, now: DialogSpec): DraftOp[] {
  const ins: DraftOp = { kind: "insertStep", key, title: now.title.trim(), ...(where.after ? { after: where.after } : {}), ...(where.before ? { before: where.before } : {}) };
  if (now.agent !== defaults.agent) Object.assign(ins, { agent: now.agent });
  if (now.agent !== defaults.agent || now.model !== defaults.model) Object.assign(ins, { model: now.model || null });
  if (now.agent !== defaults.agent || now.effort !== defaults.effort) Object.assign(ins, { effort: now.effort || null });
  if (now.prompt.trim()) Object.assign(ins, { prompt: now.prompt });
  if (now.repoPath !== defaults.repoPath || now.worktree !== defaults.worktree) Object.assign(ins, { repoPath: now.repoPath || null, worktree: !!now.repoPath && now.worktree });
  return now.permissionMode === "default" ? [ins] : [ins, { kind: "editStep", step: key, edit: { permissionMode: now.permissionMode } }];
}

/** Staged step `key`'s spec as its dialog opens on it again: what its insert names over `defaults`, with its staged edit. */
export function specOfInsert(ops: readonly DraftOp[], key: string, defaults: DialogSpec): DialogSpec | null {
  const o = ops.find((x): x is Extract<DraftOp, { kind: "insertStep" }> => x.kind === "insertStep" && x.key === key);
  if (!o) return null;
  const s: DialogSpec = {
    ...defaults,
    title: o.title,
    agent: o.agent ?? defaults.agent,
    model: o.model !== undefined ? (o.model ?? "") : defaults.model,
    effort: o.effort !== undefined ? (o.effort ?? "") : defaults.effort,
    prompt: o.prompt ?? "",
    repoPath: o.repoPath !== undefined ? (o.repoPath ?? "") : defaults.repoPath,
    worktree: o.worktree !== undefined ? o.worktree : defaults.worktree,
  };
  const e = stagedEdit(ops, key);
  return e ? specWith(s, e) : s;
}

/** Draft `ops` with staged step `key` made again from `next` (insertOpsOf): its insert replaced in place, its permission mode's edit set. */
export function withInsert(ops: readonly DraftOp[], key: string, next: readonly DraftOp[]): DraftOp[] {
  const ins = next.find((o) => o.kind === "insertStep");
  const mode = next.find((o): o is Extract<DraftOp, { kind: "editStep" }> => o.kind === "editStep");
  const placed = ops.map((o) => (o.kind === "insertStep" && o.key === key && ins ? ins : o));
  const was = stagedEdit(placed, key) ?? {};
  const { permissionMode: _mode, ...rest } = was;
  return withStepEdit(placed, key, mode ? { ...rest, permissionMode: mode.edit.permissionMode } : rest);
}
