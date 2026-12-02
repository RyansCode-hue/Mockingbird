import { describe, expect, it } from "vitest";
import { checkDraft, draftDiff, draftSeen, healthCheck, readAppliedEdit, withFix, withoutOp, type AppliedEdit, type DraftFix, type DraftOp, type DraftWorld } from "../src/shared/pipelineDraft";
import type { SessionInfo } from "../src/shared/types";
import { emptyWireBook, newWire, wireEndOf, type Wire, type WireType } from "../src/shared/wires";

// A draft of pipeline changes read back as lines and checked whole against the wire book as it would be after it,
// over a fixture drawn from the safe-editing mock: an Orchestrator, UAT and Production hosts, a data move, a CST step.

const AT = 1_760_000_000_000;
const BACKOFFICE = "/Users/r/Code/backoffice";

const session = (id: string, title: string, o: Partial<SessionInfo> = {}): SessionInfo => ({
  id,
  title,
  repoPath: BACKOFFICE,
  cwd: BACKOFFICE,
  branch: null,
  ticketId: null,
  ticketTitle: null,
  taskGroup: "5200",
  status: "idle",
  createdAt: AT,
  kind: "work",
  extraDirs: [],
  waitingReason: null,
  waitingSince: null,
  agent: "claude",
  ...o,
});
const planned = (id: string, title: string, o: Partial<SessionInfo> = {}) => session(id, title, { planned: { worktree: true }, ...o });

let made = 0;
const wire = (from: string, to: string, type: WireType = "handoff", o: Partial<Wire> = {}): Wire => ({ ...newWire(from, to, type, AT + ++made), ...o });
const pending = { id: "p1", body: "UAT is up: deploy next", at: AT, flags: [] };

/** The world a draft is checked against: `open` sessions run, the rest of those not planned are closed. */
function world(sessions: SessionInfo[], links: Record<string, Wire>, o: { open?: string[]; rooms?: Record<string, string>; modelRefusal?: DraftWorld["modelRefusal"] } = {}): DraftWorld {
  const byId = new Map(sessions.map((s) => [s.id, s]));
  const open = new Set(o.open ?? sessions.filter((s) => !s.planned).map((s) => s.id));
  return {
    book: { ...emptyWireBook(), links },
    sessions,
    end: (id) => {
      const s = byId.get(id);
      return s ? wireEndOf(s, { room: o.rooms?.[id] ?? null, takenOver: null, outsideSandbox: false, running: open.has(id), placed: true, folder: s.cwd }) : null;
    },
    modelRefusal: o.modelRefusal ?? ((agent, model) => (model === "gpt-9" ? `${agent === "claude" ? "Claude" : "Codex"} on this Mac doesn't offer “gpt-9”.` : null)),
  };
}

/** The mock's pipeline: Production host runs in the home folder, with no repo; the rest work in backoffice. */
function fixture(o: { links?: Record<string, Wire>; sessions?: SessionInfo[] } = {}) {
  const sessions = o.sessions ?? [
    session("orch", "Orchestrator", { role: "orchestrator" }),
    session("uat", "UAT host", { cwd: "/Users/r/Code/.worktrees/uat" }),
    session("prod", "Production host", { repoPath: null, cwd: "/Users/r", kind: "assistant" }),
    planned("data", "Data move"),
    planned("cst", "CST on VMs", { agent: "codex" }),
  ];
  const links: Record<string, Wire> = o.links ?? {
    w1: wire("orch", "uat"),
    w2: wire("uat", "prod"),
    w3: wire("prod", "data"),
    w4: wire("orch", "cst"),
  };
  return { sessions, links, world: world(sessions, links) };
}

const MOCK_DRAFT: DraftOp[] = [
  { kind: "insertStep", key: "new:sec", after: "prod", before: "data", title: "Security review" },
  { kind: "editStep", step: "cst", edit: { agent: "claude", model: "opus" } },
];

describe("a draft's changes, as lines", () => {
  it("reads the mock's draft as its lines: a step put in, the wire it replaces, a step on another model", () => {
    expect(draftDiff(MOCK_DRAFT, fixture().world)).toEqual([
      { sign: "+", text: "Added “Security review” between Production host and Data move", op: 0 },
      { sign: "−", text: "Wire Production host → Data move, replaced by the two through Security review", op: 0 },
      { sign: "~", text: "“CST on VMs” runs on Opus instead of Codex", op: 1 },
    ]);
  });

  it("says each kind of change plainly", () => {
    const { links, sessions } = fixture();
    const w = world([...sessions, session("old", "Old reviewer", { model: "opus" })], { ...links, w2: { ...links.w2, pending } }, { open: ["orch", "uat", "prod"] });
    const lines = draftDiff(
      [
        { kind: "insertStep", key: "new:a", after: "data", title: "Smoke test", agent: "codex", model: "gpt-5.1-codex" },
        { kind: "insertStep", key: "new:b", before: "orch", title: "Read the ticket", repoPath: BACKOFFICE, worktree: false },
        { kind: "editStep", step: "data", edit: { title: "Move the data", permissionMode: "plan", prompt: "copy it over", effort: "high" } },
        { kind: "editStep", step: "new:a", edit: { repoPath: null } },
        { kind: "setModel", step: "old", change: { model: "sonnet" } },
        { kind: "repoint", wire: "w2", to: "cst" },
        { kind: "repoint", wire: "w4", from: "uat" },
        { kind: "repoint", wire: "w1", from: "uat", to: "data" },
        { kind: "addWire", from: "cst", to: "data", type: "feedback", settings: { limit: 5 } },
        { kind: "removeWire", wire: "w3" },
      ],
      w
    );
    expect(lines.map((l) => `${l.sign} ${l.text}`)).toEqual([
      "+ Added “Smoke test” after Data move, on gpt-5.1-codex",
      "+ Added “Read the ticket” ahead of Orchestrator, in backoffice's checkout",
      "~ “Data move” is called “Move the data”",
      "~ “Move the data” runs at high effort instead of its default effort",
      "~ “Move the data” starts in Plan mode instead of Ask as usual",
      "~ “Move the data” starts with a prompt of its own",
      "~ “Smoke test” works in your home folder instead of a worktree of backoffice",
      "~ “Old reviewer” runs on Sonnet instead of Opus when it's reopened",
      "~ UAT host's handoff goes to CST on VMs instead of Production host, with the message waiting on it",
      "~ The handoff into CST on VMs comes from UAT host instead of Orchestrator",
      "~ The handoff Orchestrator → UAT host runs UAT host → Move the data instead",
      "+ Feedback wire CST on VMs → Move the data, 5 rounds",
      "− Handoff Production host → Move the data",
    ]);
    expect(lines.map((l) => l.op)).toEqual([0, 1, 2, 2, 2, 2, 3, 4, 5, 6, 7, 8, 9]);
  });
});

describe("a draft's health", () => {
  it("passes the mock's draft but for the new step's repo, and offers the nearest step's: Use backoffice", () => {
    const { world: w } = fixture();
    const health = healthCheck(MOCK_DRAFT, w);
    expect(health.problems).toEqual([
      {
        check: "repo",
        op: 0,
        text: "“Security review” has no repo, so it would start in your home folder.",
        blocks: false,
        fix: { kind: "setRepo", step: "new:sec", repo: BACKOFFICE, worktree: true, label: "Use backoffice" },
      },
    ]);
    expect(health.passed).toEqual(["Every change can be made as the rules stand", "Every wire reaches a step", "No message waiting on a wire is lost"]);
    // the fix goes on the insert itself, and the draft is then healthy
    const fixed = withFix(MOCK_DRAFT, health.problems[0].fix as DraftFix);
    expect(fixed[0]).toMatchObject({ kind: "insertStep", key: "new:sec", repoPath: BACKOFFICE, worktree: true });
    const again = checkDraft(fixed, w);
    expect(again.health.problems).toEqual([]);
    expect(again.health.passed).toHaveLength(4);
    expect(again.diff[0].text).toBe("Added “Security review” between Production host and Data move, in a worktree of backoffice");
  });

  it("sets a repo on a step the pipeline has with an edit, and flags only not-started steps", () => {
    const { links } = fixture();
    const sessions = [...fixture().sessions.filter((s) => s.id !== "data"), planned("data", "Data move", { repoPath: null, cwd: "/Users/r", planned: { worktree: false } })];
    const w = world(sessions, links);
    const draft: DraftOp[] = [{ kind: "editStep", step: "data", edit: { prompt: "move it" } }];
    const [problem, ...rest] = healthCheck(draft, w).problems;
    expect(rest).toEqual([]);
    // the running Production host has none either, and isn't flagged: it's started where it is
    expect(problem).toMatchObject({ check: "repo", text: "“Data move” has no repo, so it would start in your home folder.", blocks: false });
    expect(problem.op).toBeUndefined();
    // nothing upstream has one (Production host), so it's two steps away: UAT host's checkout is a worktree
    expect(problem.fix).toEqual({ kind: "setRepo", step: "data", repo: BACKOFFICE, worktree: true, label: "Use backoffice" });
    const fixed = withFix(draft, problem.fix as DraftFix);
    expect(fixed).toEqual([{ kind: "editStep", step: "data", edit: { prompt: "move it", repoPath: BACKOFFICE, worktree: true } }]);
    expect(healthCheck(fixed, w).problems).toEqual([]);
    // with no edit of it to join, the fix adds one
    expect(withFix([], problem.fix as DraftFix)).toEqual([{ kind: "editStep", step: "data", edit: { repoPath: BACKOFFICE, worktree: true } }]);
  });

  it("blocks a from-end repoint that would lose the message waiting on a wire, offering to send it first; a to-end one carries it", () => {
    const { sessions, links } = fixture();
    const w = world(sessions, { ...links, w2: { ...links.w2, pending } });
    const lost = healthCheck([{ kind: "repoint", wire: "w2", from: "orch" }], w);
    expect(lost.problems).toEqual([
      { check: "lost", op: 0, text: "The message waiting on UAT host → Production host would be lost: moving its from end lets go of what UAT host readied.", blocks: true, fix: { kind: "sendFirst", wire: "w2", label: "Send it first" } },
    ]);
    expect(lost.passed).not.toContain("No message waiting on a wire is lost");
    expect(healthCheck([{ kind: "repoint", wire: "w2", to: "cst" }], w).problems).toEqual([]);
    // a step put in between takes the from end too, and removing the wire takes the message with it
    expect(healthCheck([{ kind: "insertStep", key: "new:x", after: "uat", before: "prod", title: "Check" }], w).problems).toMatchObject([
      { check: "lost", text: "The message waiting on UAT host → Production host would be lost: the step put in between takes its from end.", blocks: true },
    ]);
    expect(healthCheck([{ kind: "removeWire", wire: "w2" }], w).problems).toMatchObject([{ check: "lost", text: expect.stringContaining("it goes with its wire"), blocks: true }]);
  });

  it("finds a wire whose end is gone in the pipeline a draft touches, and offers to remove it", () => {
    const { sessions, links } = fixture();
    const w = world(sessions, { ...links, w5: wire("data", "gone1"), far: wire("elsewhere", "gone2") });
    const health = healthCheck([{ kind: "editStep", step: "data", edit: { title: "Data move to VMs" } }], w);
    expect(health.problems).toEqual([{ check: "reach", text: "The handoff Data move to VMs → gone1 reaches no step: gone1 is gone.", blocks: false, fix: { kind: "removeWire", wire: "w5", label: "Remove it" } }]);
    expect(health.passed).not.toContain("Every wire reaches a step");
    const fixed = withFix([{ kind: "editStep", step: "data", edit: { title: "Data move to VMs" } }], health.problems[0].fix as DraftFix);
    expect(fixed.at(-1)).toEqual({ kind: "removeWire", wire: "w5" });
    expect(healthCheck(fixed, w).problems).toEqual([]);
  });

  it("refuses what the wire rules and a step's own checks refuse, each with Revert", () => {
    const { sessions, links } = fixture();
    const w = world(sessions, links, { rooms: { cst: "room-1" } });
    const draft: DraftOp[] = [
      { kind: "addWire", from: "data", to: "uat", type: "handoff" }, // uat → prod → data → uat
      { kind: "addWire", from: "uat", to: "data", type: "handoff", settings: { limit: 5 } },
      { kind: "editStep", step: "uat", edit: { prompt: "again" } },
      { kind: "setModel", step: "uat", change: { model: "sonnet" } },
      { kind: "setModel", step: "data", change: { model: "gpt-9" } },
      { kind: "editStep", step: "data", edit: { repoPath: null, worktree: true } },
      { kind: "repoint", wire: "w3", to: "cst" }, // across a room's line
      { kind: "editStep", step: "new:later", edit: { title: "x" } },
      { kind: "removeWire", wire: "nope" },
    ];
    const health = healthCheck(draft, w);
    expect(health.problems.map((p) => [p.op, p.check, p.blocks, p.text])).toEqual([
      [0, "rules", true, "That would make a cycle of handoffs: a loop needs a feedback wire, so its rounds can stop it."],
      [1, "rules", true, "Only a feedback wire counts rounds."],
      [2, "rules", true, "“UAT host” has started, so its spec can't change."],
      [3, "rules", true, "“UAT host” is running, and changing its model restarts it: Apply never restarts a session, so set it from its own menu."],
      [4, "rules", true, "Claude on this Mac doesn't offer “gpt-9”."],
      [5, "rules", true, "A worktree needs a repo."],
      [6, "rules", true, expect.stringContaining("Both ends have to be in the same team room")],
      [7, "rules", true, "new:later isn't a step this draft has added by then to edit."],
      [8, "rules", true, 'There\'s no wire "nope".'],
    ]);
    expect(health.problems.every((p) => p.fix?.kind === "revert" && p.fix.op === p.op)).toBe(true);
    expect(health.passed).not.toContain("Every change can be made as the rules stand");
    // a change left out takes its problem with it
    expect(healthCheck(withFix(draft, { kind: "revert", op: 0, label: "Revert" }), w).problems.map((p) => p.op)).toEqual([0, 1, 2, 3, 4, 5, 6, 7]);
  });

  it("checks a later change against the book as the earlier ones leave it, and names a step this draft adds", () => {
    const { world: w } = fixture();
    const draft: DraftOp[] = [
      { kind: "insertStep", key: "new:sec", after: "prod", before: "data", title: "Security review", repoPath: BACKOFFICE, worktree: true },
      { kind: "editStep", step: "new:sec", edit: { permissionMode: "plan" } },
      { kind: "addWire", key: "new:fb", from: "new:sec", to: "prod", type: "feedback" },
      // the replaced wire runs from the new step now: a second insert between the same two finds no handoff
      { kind: "insertStep", key: "new:dup", after: "prod", before: "data", title: "Again" },
    ];
    const r = checkDraft(draft, w);
    expect(r.diff.find((l) => l.op === 1)?.text).toBe("“Security review” starts in Plan mode instead of Ask as usual");
    expect(r.health.problems).toEqual([{ check: "rules", op: 3, text: "There's no handoff from “Production host” to “Data move” to put a step in.", blocks: true, fix: { kind: "revert", op: 3, label: "Revert" } }]);
    // a step this draft adds can't be named before it's added, nor its key used twice
    expect(healthCheck([{ kind: "editStep", step: "new:sec", edit: { title: "x" } }, ...draft.slice(0, 1)], w).problems.map((p) => p.op)).toEqual([0]);
    expect(healthCheck([draft[0], { ...draft[0] }], w).problems).toMatchObject([{ op: 1, text: expect.stringContaining("no other change in this draft uses") }]);
  });

  it("leaves out a change with every later one that names what it would have added", () => {
    const draft: DraftOp[] = [
      { kind: "insertStep", key: "new:sec", after: "prod", title: "Security review" },
      { kind: "addWire", key: "new:fb", from: "new:sec", to: "prod", type: "feedback" },
      { kind: "repoint", wire: "new:fb", to: "uat" },
      { kind: "editStep", step: "cst", edit: { title: "CST" } },
    ];
    expect(withoutOp(draft, 0)).toEqual([draft[3]]);
    expect(withoutOp(draft, 1)).toEqual([draft[0], draft[3]]);
    expect(withoutOp(draft, 3)).toEqual(draft.slice(0, 3));
  });
});

describe("what a draft is made against", () => {
  it("changes when the pipeline does, and not when a wire elsewhere does", () => {
    const { sessions, links } = fixture();
    const base: Record<string, Wire> = { ...links, far: wire("x", "y") };
    const seen = draftSeen(MOCK_DRAFT, world(sessions, base));
    expect(draftSeen(MOCK_DRAFT, world(sessions, { ...base }))).toBe(seen);
    // a message now waiting on one of its wires, a wire added into it, a step of it starting
    expect(draftSeen(MOCK_DRAFT, world(sessions, { ...base, w2: { ...base.w2, pending } }))).not.toBe(seen);
    expect(draftSeen(MOCK_DRAFT, world(sessions, { ...base, w9: wire("cst", "data", "context") }))).not.toBe(seen);
    expect(draftSeen(MOCK_DRAFT, world(sessions.map((s) => (s.id === "data" ? { ...s, planned: undefined } : s)), base, { open: ["orch", "uat", "prod", "data"] }))).not.toBe(seen);
    // what isn't in it
    expect(draftSeen(MOCK_DRAFT, world(sessions, { ...base, far: { ...base.far, pending } }))).toBe(seen);
    expect(checkDraft(MOCK_DRAFT, world(sessions, base)).seen).toBe(seen);
  });
});

describe("a stored applied edit", () => {
  const entry: AppliedEdit = {
    token: "applied-1",
    at: AT,
    lines: [{ sign: "+", text: "Added “Security review” between Production host and Data move" }],
    undo: [
      { kind: "inserted", step: "s1", title: "Security review", wires: ["w3", "n1"], moved: { wire: "w3", before: wire("prod", "data"), after: { from: "s1", to: "data" } } },
      { kind: "edited", step: "cst", back: { agent: "codex", model: null, effort: null }, after: { title: "CST on VMs", agent: "claude", model: "opus", effort: null, permissionMode: null, prompt: null, repoPath: BACKOFFICE, worktree: true } },
      { kind: "model", step: "old", did: "stored", back: { model: "opus", effort: null }, after: { model: "sonnet", effort: null } },
      { kind: "repointed", wire: "w2", before: wire("uat", "prod", "handoff", { pending }), after: { from: "orch", to: "prod" } },
      { kind: "added", wire: "n2", made: { from: "cst", to: "data", type: "feedback" } },
      { kind: "removed", wire: "w4", before: wire("orch", "cst") },
    ],
  };

  it("reads back as it was written", () => {
    expect(readAppliedEdit(JSON.parse(JSON.stringify(entry)))).toEqual(entry);
  });

  it("is refused whole when any part of its Undo can't be read", () => {
    const bad = (undo: unknown) => readAppliedEdit({ ...JSON.parse(JSON.stringify(entry)), undo: [undo] });
    expect(bad({ kind: "removed", wire: "w4", before: { from: "a", to: "b", type: "telepathy", when: "finished", gate: "ask", createdAt: 1 } })).toEqual(expect.stringContaining("type"));
    expect(bad({ kind: "edited", step: "cst", back: { colour: "red" }, after: entry.undo[1] && (entry.undo[1] as { after: unknown }).after })).toMatch(/has no "colour" to edit/);
    expect(bad({ kind: "forgot", step: "x" })).toMatch(/no change of kind "forgot"/);
    expect(readAppliedEdit({ ...entry, lines: [{ sign: "*", text: "x" }] })).toMatch(/lines can't be read/);
    expect(readAppliedEdit(null)).toBe("it isn't an applied edit");
  });
});
