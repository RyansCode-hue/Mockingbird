import type { PipelineRuns } from "./pipelineRuns";
import { PIPELINES_IPC } from "../shared/pipelineApi";

/**
 * Every `pipelines:*` IPC call, registered in one place: index.ts calls registerPipelineIpc once, and each pipeline
 * slice adds its calls here (and one block in preload.ts), not in index.ts.
 */

export interface PipelineIpcDeps {
  /** index.ts's handle: an IPC call that answers `{ error }`, logged, rather than rejecting. */
  handle: (channel: string, fn: (...args: any[]) => unknown) => void;
  toWindow: (channel: string, ...args: unknown[]) => void;
  runs: PipelineRuns;
}

/** How long `pipelines:changed` waits after the first change it's asked to tell, so a burst is told once. */
export const PIPELINES_CHANGED_MS = 250;

export interface PipelineIpc {
  /** Tell the window the pipelines changed: once per PIPELINES_CHANGED_MS however often it's asked. */
  changed: () => void;
}

export function registerPipelineIpc(d: PipelineIpcDeps): PipelineIpc {
  d.handle(PIPELINES_IPC.list, () => d.runs.list());
  d.handle(PIPELINES_IPC.get, (id) => d.runs.get(id));
  d.handle(PIPELINES_IPC.rename, (id, name) => d.runs.rename(id, name));
  let timer: ReturnType<typeof setTimeout> | null = null;
  return {
    changed: () => {
      if (timer) return;
      timer = setTimeout(() => {
        timer = null;
        d.toWindow(PIPELINES_IPC.changed);
      }, PIPELINES_CHANGED_MS);
    },
  };
}
