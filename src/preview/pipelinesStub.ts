/**
 * The UI preview's stand-in for main's pipeline records (main/pipelineRuns.ts, pipelineIpc.ts): the list, a pipeline's
 * view and Rename, answered from fixtures shaped like the Pipelines mock (four pipelines; "Backoffice onto VMs" laid
 * out from an Orchestrator's plan, two of its seven steps done, one handoff waiting for you). Nothing runs. stub.ts
 * spreads `pipelinesApi` into `window.mb`, which records every call in window.__mbCalls as it does for the rest.
 *
 * The query picks what it shows:
 * - ?pipes=empty: no pipelines yet. ?pipes=broken: none can be worked out, and the list says why (problems).
 * - otherwise the four pipelines.
 */
import { PIPELINE_NAME_MAX, type PipelineList, type PipelineRenamed, type PipelineSummary, type PipelineView, type StepView, type WireView } from "../shared/pipelineApi";
import type { Activity, Handoff, PipelineOrigin } from "../shared/pipelineRuns";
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

export function pipelinesApi(emit: Emit, params: URLSearchParams): Record<string, (...a: any[]) => any> {
  const mode = params.get("pipes");
  const views = mode === "empty" || mode === "broken" ? [] : pipelineFixtures(Date.now());
  const problems = mode === "broken" ? ["The wires can't be read, so pipelines can't be worked out: landscape.json's wires were written by a newer Mockingbird (wire format 2)."] : [];
  const find = (id: string) => views.find((v) => v.summary.id === id);
  return {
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
