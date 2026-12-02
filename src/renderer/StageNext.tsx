import { clearsGates, gateTicks, type PrTarget, type TicketPipeline, type TicketStage } from "../shared/types";
import { plural } from "../shared/format";
import { nextSteps, type NextStep } from "./ticketPipelineModel";
import { useAction } from "./useAction";
import { useArrivalGuard } from "./answerGuard";

/** The Stages dialog opened on one of its forms: a pull request's, or feedback's; or on its own, for Approve. */
export type StageForm = { pr: PrTarget } | { feedback: true } | null;

export interface StageNextProps {
  ticketId: string;
  title: string;
  /** Its tracked stage; undefined while it isn't tracked yet. */
  p: TicketPipeline | undefined;
  /** Only the step a ticket's next move is (the primary one): the Pipelines list's group header. */
  primaryOnly?: boolean;
  /** Create PR…: the dialog's PR form for `target`. */
  onPr: (target: PrTarget) => void;
  /** Record feedback…: the dialog's feedback form. */
  onFeedback: () => void;
  /** Approve: main's pipeline:approve where the dialog is open; the dialog elsewhere, where what it tells shows. */
  onApprove: () => void;
  /** Approve is running. */
  approving?: boolean;
}

/** The step to show alone: the first primary one, else the first. */
const primaryOf = (steps: readonly NextStep[]): NextStep | undefined => steps.find((n) => n.kind !== "stage" || n.primary) ?? steps[0];

/**
 * A ticket's next steps (ticketPipelineModel's nextSteps) as buttons: a plain stage move happens here (pipeline:stage),
 * taking only a click aimed at it from when the ticket reached the stage it's at; a pull request, feedback or Approve go
 * to the Stages dialog's form for them. Its own failure shows beside it.
 */
export function StageNext({ ticketId, title, p, primaryOnly, onPr, onFeedback, onApprove, approving }: StageNextProps) {
  const { run, doing, error } = useAction();
  const guard = useArrivalGuard(p?.stage);
  const ticks = p ? gateTicks(p) : 0;
  const clearing = (to: TicketStage) => (p && ticks && clearsGates(p.stage, to) ? `Clears the gates' ${plural(ticks, "tick")}` : null);
  const all = nextSteps(p?.stage ?? null);
  const shown = primaryOnly ? [primaryOf(all)].filter((n): n is NextStep => !!n) : all;
  const go = (to: TicketStage) => run("stage", () => window.mb.pipelineStage(ticketId, to, title));
  return (
    <>
      {shown.map((n) =>
        n.kind === "stage" ? (
          <button key={n.label} type="button" className={n.primary ? "primary" : "outline"} data-next="stage" data-to={n.to} data-tip={clearing(n.to) ?? undefined} disabled={doing("stage")} onClick={guard(() => void go(n.to))}>
            {n.label}
          </button>
        ) : n.kind === "pr" ? (
          <button key={n.label} type="button" className="primary" data-next="pr" onClick={guard(() => onPr(n.target))}>
            {n.label}
          </button>
        ) : n.kind === "approve" ? (
          <button key={n.label} type="button" className="primary" data-next="approve" data-tip="Approved in stakeholder testing: the agent that asked for the PR to dev is told to prepare the one to main" disabled={approving} onClick={guard(onApprove)}>
            {n.label}
          </button>
        ) : (
          <button key={n.label} type="button" className="outline" data-next="feedback" onClick={guard(onFeedback)}>
            {n.label}
          </button>
        )
      )}
      {error && <span className="fp-note err sn-err">Couldn't move #{ticketId}: {error}</span>}
    </>
  );
}
