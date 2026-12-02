import { describe, expect, it } from "vitest";
import {
  applyOff,
  applySaid,
  changesLine,
  draftMarks,
  dropStale,
  editRows,
  freshKey,
  healthLine,
  insertDefaultsSpec,
  insertOpsOf,
  readStoredDrafts,
  scopeOf,
  specOfInsert,
  specOfSession,
  specWith,
  staleLine,
  stepEditOf,
  undoSaid,
  withDraft,
  withInsert,
  withModelChange,
  withRepoint,
  withStepEdit,
  type DialogSpec,
} from "../src/renderer/pipelineEditModel";
import { sheetRows } from "../src/renderer/pipelineViewModel";
import { pipelineFixtures } from "../src/preview/pipelinesStub";
import { readDraft, type DraftHealth, type DraftOp } from "../src/shared/pipelineDraft";
import type { SessionInfo } from "../src/shared/types";

// Edit mode's plain logic: staged drafts read back from prefs as main reads one, changes that no longer apply dropped
// and said, what the toolbar, Changes and Health say, the run sheet with what's staged, and the changes a gesture
// stages. Main checks and applies; nothing here decides whether a change can be made.

const NOW = new Date(2026, 11, 1, 12, 0).getTime();
const [backoffice] = pipelineFixtures(NOW);
const session = (id: string, over: Partial<SessionInfo> = {}): SessionInfo => ({
  id,
  title: id,
  repoPath: "/code/backoffice",
  cwd: "/code/backoffice",
  branch: null,
  ticketId: null,
  ticketTitle: null,
  taskGroup: "5162",
  status: "idle",
  createdAt: 0,
  kind: "work",
  extraDirs: [],
  waitingReason: null,
  waitingSince: null,
  agent: "claude",
  ...over,
});
const insert: DraftOp = { kind: "insertStep", key: "new:step1", after: "pv-prod", before: "pv-data", title: "Security review" };
const health = (problems: DraftHealth["problems"]): DraftHealth => ({ problems, passed: [] });

describe("staged drafts in prefs", () => {
  it("are read back as main reads a draft, one that can't be read dropped and said, an empty one not kept", () => {
    const good: DraftOp[] = [insert, { kind: "removeWire", wire: "pvw4" }];
    const r = readStoredDrafts({ a: good, b: [{ kind: "explode" }], c: [] });
    expect(r.drafts).toEqual({ a: good });
    expect(r.dropped).toEqual([expect.stringMatching(/^One pipeline's staged edits couldn't be read, so they were dropped \(Change 1: it isn't a change/)]);
    expect(readStoredDrafts(null)).toEqual({ drafts: {}, dropped: [] });
    expect(readStoredDrafts([1, 2]).dropped).toEqual(["The staged pipeline edits couldn't be read, so they were dropped."]);
  });

  it("keep nothing for a pipeline with nothing staged", () => {
    expect(withDraft({ a: [insert] }, "a", [])).toEqual({});
    expect(withDraft({}, "b", [insert])).toEqual({ b: [insert] });
  });

  it("give each new step or wire a key no change uses yet, which main reads as a draft key", () => {
    expect(freshKey([], "step")).toBe("new:step1");
    expect(freshKey([insert, { kind: "addWire", key: "new:wire1", from: "a", to: "b", type: "handoff" }], "step")).toBe("new:step2");
    expect(freshKey([insert], "wire")).toBe("new:wire1");
    expect(() => readDraft([{ ...insert, key: freshKey([insert], "step") }])).not.toThrow();
  });
});

describe("staged changes that no longer apply", () => {
  const scope = scopeOf(backoffice, (id) => id === "elsewhere");
  it("are dropped with what built on them, each said: never silently", () => {
    const ops: DraftOp[] = [
      { kind: "insertStep", key: "new:a", after: "gone-step", title: "Docs" },
      { kind: "editStep", step: "new:a", edit: { prompt: "Write the docs." } },
      { kind: "removeWire", wire: "pvw4" },
      { kind: "editStep", step: "pv-cst", edit: { model: "opus" } },
      { kind: "repoint", wire: "pvw-gone", to: "pv-uat" },
      { kind: "addWire", from: "pv-uat", to: "ghost-session", type: "context" },
      { kind: "addWire", from: "pv-uat", to: "elsewhere", type: "context" },
    ];
    const r = dropStale(ops, scope);
    expect(r.ops).toEqual([ops[2], ops[3], ops[6]]);
    expect(r.dropped).toEqual([
      "the new step “Docs”: “gone-step” isn't in this pipeline any more (and 1 change built on it)",
      "moving a wire: it isn't in this pipeline any more",
      "a new wire with “ghost-session”: it isn't on this Mac any more",
    ]);
    expect(staleLine(r.dropped.slice(1, 2))).toBe("Dropped 1 staged change that no longer applies: moving a wire: it isn't in this pipeline any more.");
  });

  it("leave a draft whose steps and wires are all there as it is", () => {
    const ops: DraftOp[] = [insert, { kind: "setModel", step: "pv-writers", change: { model: "opus" } }];
    expect(dropStale(ops, scope)).toEqual({ ops, dropped: [] });
  });
});

describe("the toolbar, Changes and Health", () => {
  it("count what's staged", () => {
    expect(changesLine(3)).toBe("3 changes, not applied");
    expect(changesLine(1)).toBe("1 change, not applied");
    expect(changesLine(0)).toBe("Nothing staged");
  });

  it("say what blocks Apply, else the warnings, else that it's clear", () => {
    const blocks = { check: "lost" as const, text: "The message waiting would be lost.", blocks: true };
    const warns = { check: "repo" as const, text: "No repo.", blocks: false };
    expect(healthLine(health([blocks, warns]))).toBe("1 thing to fix before Apply, and 1 warning");
    expect(healthLine(health([warns]))).toBe("1 warning: nothing blocks Apply");
    expect(healthLine(health([]))).toBe("Nothing to fix");
  });

  it("turn Apply off saying why: nothing staged, a check under way or failed, or a problem that blocks; a warning doesn't", () => {
    const base = { ops: 2, checked: true, checkError: null, health: health([]), busy: false };
    expect(applyOff(base)).toBeNull();
    expect(applyOff({ ...base, ops: 0 })).toBe("Nothing is staged to apply");
    expect(applyOff({ ...base, checked: false })).toBe("Checking the changes…");
    expect(applyOff({ ...base, checkError: "Wires can't be read right now." })).toBe("It couldn't be checked, so it can't be applied: Wires can't be read right now.");
    expect(applyOff({ ...base, busy: true })).toBe("Another Apply or Undo is under way");
    expect(applyOff({ ...base, health: health([{ check: "rules", text: "It runs between those two already.", blocks: true }]) })).toBe("One thing to fix first: It runs between those two already.");
    expect(applyOff({ ...base, health: health([{ check: "repo", text: "No repo.", blocks: false }]) })).toBeNull();
  });

  it("say Apply's answer: applied, changed underneath (checked again), blocked, or which change failed; red only where it didn't go", () => {
    const applied = { token: "applied-1", at: NOW, lines: [], undoRefused: null };
    expect(applySaid({ applied, note: null }, 3)).toEqual({ text: "Applied 3 changes. Undo puts it all back.", tone: "plain" });
    expect(applySaid({ applied, note: "Applied, but its Undo couldn't be kept (disk full): put each change back by hand if you need to." }, 1).tone).toBe("failed");
    expect(applySaid({ refused: "The pipeline changed since you started editing: review again.", changed: true }, 2)).toEqual({
      text: "The pipeline changed since you started editing: review again. Changes and Health are checked again below.",
      tone: "plain",
      changed: true,
    });
    expect(applySaid({ refused: "Change 2 of 2 couldn't be made: no. The changes before it were taken back, so nothing was applied.", failed: { op: 1, why: "no" } }, 2)).toEqual({
      text: "Change 2 of 2 couldn't be made: no. The changes before it were taken back, so nothing was applied.",
      tone: "failed",
      failedOp: 1,
      rolledBack: true,
    });
    // what couldn't be taken back is in main's refusal, and the failed line says not all went back
    expect(applySaid({ refused: "Change 2 of 2 couldn't be made: no. The changes before it couldn't all be taken back: the wire A → B stays moved.", failed: { op: 1, why: "no" }, left: ["the wire A → B stays moved"] }, 2)).toMatchObject({ failedOp: 1, rolledBack: false });
    expect(applySaid({ error: "IPC down" }, 2)).toEqual({ text: "Nothing was applied: IPC down", tone: "failed" });
  });

  it("say Undo's answer: undone, what stayed, or why it was refused", () => {
    expect(undoSaid({ undone: "applied-1", left: [] })).toEqual({ text: "Undone: everything that Apply changed is back as it was.", tone: "plain" });
    expect(undoSaid({ undone: "applied-1", left: ["the wire A → B stays moved"] }).text).toBe("Undone, except: the wire A → B stays moved. What's left stays in History to try again.");
    expect(undoSaid({ refused: "It can't be undone: “Security review” has started." })).toEqual({ text: "It can't be undone: “Security review” has started.", tone: "failed" });
  });
});

describe("the run sheet with what's staged", () => {
  const rows = sheetRows(backoffice, NOW);
  const name = (id: string) => backoffice.steps.find((s) => s.id === id)?.title ?? id;

  it("marks what a change edits, takes away or moves", () => {
    const m = draftMarks([{ kind: "editStep", step: "pv-cst", edit: { model: "opus" } }, { kind: "removeWire", wire: "pvw7" }, { kind: "repoint", wire: "pvw5", to: "pv-prod" }, { kind: "repoint", wire: "pvw5", from: "pv-writers" }]);
    expect([...m.changed]).toEqual(["pv-cst"]);
    expect([...m.removed]).toEqual(["pvw7"]);
    expect(m.moved.get("pvw5")).toEqual({ to: "pv-prod", from: "pv-writers" });
    const out = editRows(rows, [{ kind: "editStep", step: "pv-cst", edit: { model: "opus" } }, { kind: "removeWire", wire: "pvw7" }, { kind: "repoint", wire: "pvw5", to: "pv-prod" }], name);
    expect(out.find((r) => r.kind === "step" && r.id === "pv-cst")).toMatchObject({ mark: "changed" });
    expect(out.find((r) => r.kind === "wire" && r.key === "pvw7")).toMatchObject({ mark: "removed" });
    expect(out.find((r) => r.kind === "wire" && r.key === "pvw5")).toMatchObject({ mark: "moved", movedTo: "to Production host" });
  });

  it("puts a step a change adds after its step's rows (ahead of the one it leads into when it follows none), with the wires added from it", () => {
    const ops: DraftOp[] = [insert, { kind: "addWire", key: "new:wire1", from: "new:step1", to: "pv-orch", type: "context" }, { kind: "insertStep", key: "new:step2", before: "pv-orch", title: "Kick-off" }];
    const out = editRows(rows, ops, name);
    const at = (pred: (r: (typeof out)[number]) => boolean) => out.findIndex(pred);
    const prodWire = at((r) => r.kind === "wire" && r.key === "pvw7");
    const added = at((r) => r.kind === "newStep" && r.key === "new:step1");
    expect(added).toBe(prodWire + 1);
    expect(out[added]).toMatchObject({ where: "between Production host and Data move", op: 0 });
    expect(out[added + 1]).toMatchObject({ kind: "newWire", to: "Orchestrator", type: "context", op: 1 });
    expect(out[added + 2]).toMatchObject({ kind: "step", id: "pv-data" });
    expect(out[0]).toMatchObject({ kind: "newStep", key: "new:step2", where: "ahead of Orchestrator" });
  });

  it("loses nothing: a step or wire whose neighbour isn't a row of the sheet goes last", () => {
    const out = editRows(rows, [{ kind: "insertStep", key: "new:x", after: "elsewhere", title: "Far" }, { kind: "addWire", from: "elsewhere", to: "pv-uat", type: "handoff" }], name);
    expect(out.slice(-2).map((r) => r.kind)).toEqual(["newStep", "newWire"]);
  });
});

describe("the changes a gesture stages", () => {
  const prod = session("pv-prod", { title: "Production host", model: "sonnet", planned: { worktree: true, prompt: "Ship it." } });
  const data = session("pv-data", { title: "Data move", agent: "codex", planned: { worktree: true } });

  it("read a not-started step as its dialog opens on it, and only what changed as its edit", () => {
    const was = specOfSession(prod);
    expect(was).toEqual({ title: "Production host", agent: "claude", model: "sonnet", effort: "", prompt: "Ship it.", permissionMode: "default", repoPath: "/code/backoffice", worktree: true });
    expect(stepEditOf(was, was)).toEqual({});
    expect(stepEditOf(was, { ...was, permissionMode: "acceptEdits", prompt: "" })).toEqual({ permissionMode: "acceptEdits", prompt: null });
    expect(stepEditOf(was, { ...was, agent: "codex", model: "" })).toEqual({ agent: "codex", model: null, effort: null });
    expect(stepEditOf(was, { ...was, repoPath: "" })).toEqual({ repoPath: null, worktree: false });
    expect(stepEditOf({ ...was, permissionMode: "plan" }, was)).toEqual({ permissionMode: null });
    expect(specWith(was, { permissionMode: "auto", repoPath: null, worktree: false })).toEqual({ ...was, permissionMode: "auto", repoPath: "", worktree: false });
    expect(() => readDraft([{ kind: "editStep", step: "pv-prod", edit: stepEditOf(was, { ...was, permissionMode: "bypass", repoPath: "" }) }])).not.toThrow();
  });

  it("keep one staged edit, model change and move for a step or wire, replaced as it's staged again", () => {
    let ops: DraftOp[] = withStepEdit([insert], "pv-prod", { prompt: "A" });
    ops = withStepEdit(ops, "pv-prod", { prompt: "B" });
    expect(ops).toEqual([insert, { kind: "editStep", step: "pv-prod", edit: { prompt: "B" } }]);
    expect(withStepEdit(ops, "pv-prod", {})).toEqual([insert]);
    ops = withModelChange(withModelChange([], "pv-writers", { model: "opus" }), "pv-writers", { effort: "high" });
    expect(ops).toEqual([{ kind: "setModel", step: "pv-writers", change: { effort: "high" } }]);
    ops = withRepoint(withRepoint([], "pvw5", { to: "pv-prod" }), "pvw5", { from: "pv-writers" });
    expect(ops).toEqual([{ kind: "repoint", wire: "pvw5", to: "pv-prod", from: "pv-writers" }]);
  });

  it("add a step from its dialog naming only what differs from its neighbours, its permission mode as an edit of it", () => {
    const defaults = insertDefaultsSpec(prod, data);
    expect(defaults).toEqual({ title: "", agent: "claude", model: "sonnet", effort: "", prompt: "", permissionMode: "default", repoPath: "/code/backoffice", worktree: true } satisfies DialogSpec);
    expect(insertOpsOf("new:step1", { after: "pv-prod", before: "pv-data" }, defaults, { ...defaults, title: " Security review " })).toEqual([{ kind: "insertStep", key: "new:step1", title: "Security review", after: "pv-prod", before: "pv-data" }]);
    const ops = insertOpsOf("new:step1", { after: "pv-prod" }, defaults, { ...defaults, title: "Security review", agent: "codex", model: "", repoPath: "", permissionMode: "acceptEdits", prompt: "Look for secrets." });
    expect(ops).toEqual([
      { kind: "insertStep", key: "new:step1", title: "Security review", after: "pv-prod", agent: "codex", model: null, effort: null, prompt: "Look for secrets.", repoPath: null, worktree: false },
      { kind: "editStep", step: "new:step1", edit: { permissionMode: "acceptEdits" } },
    ]);
    expect(() => readDraft(ops)).not.toThrow();
    // opened again, it reads as staged; saved again, its insert is replaced in place and its mode's edit set
    const spec = specOfInsert([...ops, { kind: "removeWire", wire: "pvw4" }], "new:step1", defaults)!;
    expect(spec).toMatchObject({ title: "Security review", agent: "codex", model: "", repoPath: "", worktree: false, permissionMode: "acceptEdits", prompt: "Look for secrets." });
    const again = withInsert([...ops, { kind: "removeWire", wire: "pvw4" }], "new:step1", insertOpsOf("new:step1", { after: "pv-prod" }, defaults, { ...spec, title: "Secrets review", permissionMode: "default" }));
    expect(again).toEqual([{ ...ops[0], title: "Secrets review" }, { kind: "removeWire", wire: "pvw4" }]);
  });
});
