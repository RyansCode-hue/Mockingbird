import type { PipelineSummary } from "../shared/pipelineApi";
import type { ResolvedLayout } from "../shared/landscapeModel";
import { frameLabel, frameRects } from "./pipelineViewModel";

export interface PipelineFramesProps {
  pipelines: readonly PipelineSummary[];
  layout: Pick<ResolvedLayout, "tiles" | "ghosts">;
  /** An area's accent colour, or null. */
  accent: (area: string) => number | null;
  /** 1 / zoom: the labels keep their size on screen. */
  inv: number;
  onOpen: (id: string) => void;
}

/**
 * A frame on the canvas around each pipeline, in every area it's drawn in (a pipeline whose wires cross areas has one
 * in each), dashed in its first area's colour, its label on its top edge: its name, how far it's got, what waits on you
 * there ("1 to send", amber), and Open, its view. Behind the cards, taking no pointer but its label's.
 */
export function PipelineFrames({ pipelines, layout, accent, inv, onOpen }: PipelineFramesProps) {
  return (
    <>
      {pipelines.flatMap((p) => {
        const label = frameLabel(p);
        const a = accent(p.areas[0] ?? "");
        return frameRects(layout, p.stepIds).map(({ area, rect }) => (
          <section
            key={`${p.id}:${area}`}
            className={`pf-frame ${a === null ? "" : `a${a}`}`}
            data-pipe={p.id}
            data-area={area}
            aria-label={`${p.name} pipeline`}
            style={{ left: rect.x, top: rect.y, width: rect.w, height: rect.h, ["--ls-inv" as string]: inv }}
          >
            <div className="pf-label">
              <span className="pf-name">{p.name}</span>
              <span className="pf-progress">{label.progress}</span>
              {label.you && (
                <span className="pf-you">
                  <span className="pf-you-dot" aria-hidden="true" />
                  {label.you}
                </span>
              )}
              <button
                type="button"
                className="pf-open"
                data-tip="Its view: the run sheet, its handoffs and what happened"
                onPointerDown={(e) => e.stopPropagation()}
                onClick={(e) => {
                  e.stopPropagation();
                  onOpen(p.id);
                }}
              >
                Open
              </button>
            </div>
          </section>
        ));
      })}
    </>
  );
}
