import { isErr, type IpcResult, type PrTarget, type TicketPipeline } from "../shared/types";
import type { PipelineList, PipelineSummary } from "../shared/pipelineApi";
import { createIpcStore } from "./ipcStore";
import { StageChip } from "./TicketPipeline";
import { StageNext, type StageForm } from "./StageNext";
import { CloseIcon } from "./Icons";
import { alsoIn, groupPipelines, listLine, percentOf, runPill, type ListArea } from "./pipelineViewModel";
import { plural } from "../shared/format";

/** The pipelines as main lists them (pipelines:list), and why the last read failed; `list` null until one has come. */
export interface PipelinesRead {
  list: PipelineList | null;
  error: string | null;
}

/** Every pipeline, read again whenever main says they may have changed: one subscription, any number of readers. */
const store = createIpcStore<PipelinesRead>({ list: null, error: null }, ({ get, set }) => {
  let asked = 0;
  const read = () => {
    const n = ++asked;
    const failed = (error: string) => {
      console.error(`[mockingbird] Couldn't read the pipelines: ${error}`);
      if (n === asked) set({ ...get(), error });
    };
    Promise.resolve<IpcResult<PipelineList>>(window.mb.pipelinesList()).then(
      (r) => (isErr(r) ? failed(r.error) : n === asked && set({ list: r, error: null })),
      (err: unknown) => failed(err instanceof Error ? err.message : String(err))
    );
  };
  read();
  window.mb.onPipelinesChanged(read);
});

/** The pipelines list, kept current. */
export const usePipelineList = (): PipelinesRead => store.use();
/** The list as the store has it now, for an act checking what's there. */
export const pipelineListNow = (): PipelinesRead => store.get();

/** Why the list can't be trusted to be whole, or null: its read failed, or main said what it couldn't read or save. */
export function brokenWhy(r: PipelinesRead): string | null {
  if (r.error) return `Pipelines couldn't be read: ${r.error}`;
  return r.list?.problems.length ? r.list.problems.join(" ") : null;
}

export interface PipelinesPanelProps {
  read: PipelinesRead;
  /** The landscape's areas, in its order: each ticket area's group shows its stage and next step. */
  areas: readonly ListArea[];
  /** Every ticket's stage (usePipelines). */
  stages: Record<string, TicketPipeline>;
  /** The pipeline whose view is open. */
  open: string | null;
  /** An area's accent colour (AreaColour's), or null. */
  accent: (area: string) => number | null;
  areaTitle: (area: string) => string;
  onOpen: (id: string) => void;
  /** Double-clicked: the canvas moved to frame it. */
  onFrame: (p: PipelineSummary) => void;
  /** A ticket's Stages dialog, on one of its forms. */
  onStages: (ticket: { id: string; title: string }, form: StageForm) => void;
  onClose: () => void;
}

/**
 * The Pipelines tool, in the side bar's slot (docs/landscape-wires.md): every pipeline once, grouped under the area its
 * first step is in, a pipeline across areas naming the others; each with what waits on you and how far it's got. A
 * click opens its view, a double-click frames it on the canvas. Each ticket area's group leads with the ticket's stage
 * and its next step, pipelines or not, so a ticket's Stages are always a rail click away. A list main couldn't work out
 * (or only partly) says so above it, so broken never reads as empty.
 */
export function PipelinesPanel(p: PipelinesPanelProps) {
  const list = p.read.list?.pipelines ?? [];
  const broken = brokenWhy(p.read);
  const groups = groupPipelines(list, p.areas);
  const needs = list.reduce((n, x) => n + x.needsYou, 0);
  return (
    <div className="pipes" role="region" aria-label="Pipelines">
      <div className="pipes-head">
        <span className="pipes-title">Pipelines</span>
        <span className="pipes-count" data-count={list.length}>
          {p.read.list ? `${list.length}${needs ? ` · ${needs} need${needs === 1 ? "s" : ""} you` : ""}` : ""}
        </span>
        <button type="button" className="pipes-x" aria-label="Close Pipelines" data-tip="Close Pipelines" onClick={p.onClose}>
          <CloseIcon />
        </button>
      </div>
      {broken && (
        <div className="pipes-broken" role="alert" data-broken="">
          <b>{p.read.list?.pipelines.length ? "Some pipelines may be missing." : "Pipelines can't be shown."}</b> {broken}
        </div>
      )}
      <div className="pipes-list">
        {!p.read.list && !p.read.error && <div className="pipes-note">Reading the pipelines…</div>}
        {p.read.list && !broken && !list.length && (
          <div className="pipes-note pipes-empty" data-empty="">
            No pipelines yet. Wire one workspace to another, or lay out an Orchestrator's plan, and it shows here.
          </div>
        )}
        {groups.map((g) => (
          <section key={g.area.key} className="pipes-group" data-area={g.area.key} aria-label={g.area.title}>
            <div className="pipes-gh">
              <span className="pipes-gt" title={g.area.title}>
                {g.area.title}
              </span>
              {g.area.ticket &&
                (p.stages[g.area.ticket.id] ? (
                  <StageChip p={p.stages[g.area.ticket.id]} onClick={() => p.onStages(g.area.ticket!, null)} />
                ) : (
                  <button type="button" className="pipes-stages" data-tip="Stages — track this ticket from coding to done" onClick={() => p.onStages(g.area.ticket!, null)}>
                    Stages
                  </button>
                ))}
            </div>
            {g.area.ticket && (
              <div className="pipes-next" data-ticket={g.area.ticket.id}>
                <StageNext
                  ticketId={g.area.ticket.id}
                  title={g.area.ticket.title}
                  p={p.stages[g.area.ticket.id]}
                  primaryOnly
                  onPr={(target: PrTarget) => p.onStages(g.area.ticket!, { pr: target })}
                  onFeedback={() => p.onStages(g.area.ticket!, { feedback: true })}
                  onApprove={() => p.onStages(g.area.ticket!, null)}
                />
              </div>
            )}
            {g.pipelines.map((x) => {
              const also = alsoIn(x, p.areaTitle);
              const accent = p.accent(x.areas[0] ?? "");
              const run = runPill(x.run);
              return (
                <button
                  key={x.id}
                  type="button"
                  className={`pipes-row ${accent === null ? "" : `a${accent}`}`}
                  data-pipe={x.id}
                  aria-current={p.open === x.id ? "true" : undefined}
                  data-tip="Open its view — double-click to frame it on the canvas"
                  onClick={(e) => e.detail < 2 && p.onOpen(x.id)}
                  onDoubleClick={() => p.onFrame(x)}
                >
                  <span className="pipes-r1">
                    <span className="pipes-ink" aria-hidden="true" />
                    <span className="pipes-name">{x.name}</span>
                    {run && (
                      <span className={`pipes-run t-${run.tone}`} data-run-state={x.run?.state}>
                        {run.short}
                      </span>
                    )}
                    {x.needsYou > 0 && (
                      <span className="pipes-needs" title={[x.waits ? `${plural(x.waits, "handoff")} ready for you` : null, x.asks ? `${plural(x.asks, "step")} asking you something` : null].filter(Boolean).join(" · ")}>
                        {x.needsYou}
                      </span>
                    )}
                  </span>
                  <span className="pipes-r2">
                    <span className="pipes-bar" aria-hidden="true">
                      <span style={{ width: `${percentOf(x)}%` }} />
                    </span>
                    <span className="pipes-sub">{listLine(x)}</span>
                  </span>
                  {also && <span className="pipes-also">{also}</span>}
                </button>
              );
            })}
          </section>
        ))}
      </div>
      {list.length > 0 && <div className="pipes-hint">Double-click a pipeline to frame it on the canvas.</div>}
    </div>
  );
}
