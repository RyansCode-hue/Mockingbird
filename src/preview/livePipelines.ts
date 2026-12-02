/**
 * The UI preview's pipelines worked out from its own landscape and wires, as main's PipelineRuns works them out
 * (shared/pipelineRuns.ts: derivePipelines, matchPipelines, pipelineView), for the fixtures that draw wires (`?lsWires`):
 * the list, a pipeline's view and its frames then follow what's on the canvas, and a Send or a wire's change shows in
 * them. stub.ts spreads it over pipelinesStub's fixed pipelines when it's on. Records (a name, Activity, handoffs) are
 * kept in memory only; `seed` starts some (the laid-out lanes' history, as the Pipelines mock has it).
 */
import { derivePipelines, drawnLayout, matchPipelines, newRecord, pipelineView, withActivity, type PipelineRecord } from "../shared/pipelineRuns";
import { PIPELINE_NAME_MAX, type PipelineList, type PipelineRenamed, type PipelineView } from "../shared/pipelineApi";
import type { Landscape } from "../shared/landscape";
import type { SessionInfo } from "../shared/types";
import type { GateContext, WireBook } from "../shared/wires";
import { pipelineFixtures } from "./pipelinesStub";

type Emit = (name: string, ...args: unknown[]) => void;

/** What the preview's pipelines are worked out from: its landscape, its sessions as main lays them out, and its wires. */
export interface LiveWorld {
  landscape: Landscape;
  /** Open panes. */
  shown: readonly SessionInfo[];
  /** Closed sessions and steps not started. */
  closed: readonly SessionInfo[];
  known: readonly SessionInfo[];
  book: WireBook;
  context: GateContext;
}

const GONE = "That pipeline isn't on the landscape any more: the wires that made it were removed or changed.";

export function livePipelinesApi(emit: Emit, world: () => LiveWorld, seed: Record<string, PipelineRecord> = {}): Record<string, (...a: any[]) => any> {
  let records: Record<string, PipelineRecord> = { ...seed };
  const read = () => {
    const w = world();
    const derived = derivePipelines(drawnLayout(w.landscape, w), Object.values(w.book.links));
    const matched = matchPipelines(derived, records);
    records = matched.records;
    const open = new Set(w.shown.map((s) => s.id));
    const byId = new Map(w.known.map((s) => [s.id, s]));
    const session = (id: string) => {
      const info = byId.get(id);
      return info ? { info, open: open.has(id) } : null;
    };
    return { byId, views: matched.matches.map((m) => ({ m, v: pipelineView(m, { session, book: w.book, context: w.context }) })) };
  };
  return {
    pipelinesList: async (): Promise<PipelineList> => ({ pipelines: read().views.map((x) => x.v.summary), problems: [] }),
    pipelinesGet: async (id: string): Promise<PipelineView | { error: string }> => read().views.find((x) => x.v.summary.id === id)?.v ?? { error: GONE },
    pipelinesRename: async (id: string, raw: string): Promise<PipelineRenamed | { error: string }> => {
      const { byId, views } = read();
      const x = views.find((y) => y.v.summary.id === id);
      if (!x) return { error: GONE };
      const name = String(raw ?? "").trim();
      if (name.length > PIPELINE_NAME_MAX) return { error: `That name is ${name.length} characters; the most is ${PIPELINE_NAME_MAX}.` };
      const { name: _old, ...was } = records[id] ?? newRecord(x.m, byId.get(x.m.derived.steps[0].id), Date.now());
      records = { ...records, [id]: withActivity(name ? { ...was, name } : was, { kind: "renamed", at: Date.now(), name: name || null, was: x.v.summary.name }) };
      emit("onPipelinesChanged");
      return { summary: read().views.find((y) => y.v.summary.id === id)!.v.summary, unsaved: null };
    },
  };
}

/**
 * The laid-out lanes' record (`?lsWires&lsPlan=lanes&lsLaid`): named and from the Orchestrator's plan on #5162, with
 * pipelinesStub's "Backoffice onto VMs" history on its sessions (ln-…) and wires (lw…). Its handoff readied at a gate
 * that asks is "ready", as main records one now.
 */
export function lanesRecord(now: number): Record<string, PipelineRecord> {
  const v = JSON.parse(JSON.stringify(pipelineFixtures(now)[0]).replaceAll('"pv-', '"ln-').replaceAll('"pvw', '"lw')) as PipelineView;
  v.activity = v.activity.map((a) => (a.kind === "handoff" && a.state === "held" && !a.automatic ? { ...a, state: "ready" } : a));
  return {
    "pipe-ln-orch": {
      name: v.summary.name,
      areas: ["5162"],
      anchor: "ln-orch",
      members: v.steps.map((s) => s.id),
      origin: "plan",
      ticket: "5162",
      createdAt: now - 90 * 60_000,
      log: [...v.activity].reverse(),
      handoffs: [...v.handoffs].reverse(),
      applied: [],
    },
  };
}
