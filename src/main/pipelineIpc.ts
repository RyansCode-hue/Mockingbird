import type { PipelineEdits } from "./pipelineEdit";
import type { PipelineRunner } from "./pipelineRunner";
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
  /** Send all ready, unattended runs and a step's recovery. */
  runner: PipelineRunner;
  /** A draft of edits checked, applied at once and undone at once, with its History. */
  edits: PipelineEdits;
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
  d.handle(PIPELINES_IPC.sendReady, (id, items) => d.runner.sendReady(id, items));
  d.handle(PIPELINES_IPC.run, (id, opts) => d.runner.run(id, opts));
  d.handle(PIPELINES_IPC.pause, (id) => d.runner.pause(id));
  d.handle(PIPELINES_IPC.resume, (id) => d.runner.resume(id));
  d.handle(PIPELINES_IPC.stop, (id) => d.runner.stop(id));
  d.handle(PIPELINES_IPC.retry, (id, step, mode) => d.runner.retry(id, step, mode));
  d.handle(PIPELINES_IPC.skip, (id, step, summary) => d.runner.skip(id, step, summary));
  d.handle(PIPELINES_IPC.replace, (id, step, change) => d.runner.replace(id, step, change));
  d.handle(PIPELINES_IPC.runAgain, (id, ticket) => d.runner.runAgain(id, ticket));
  d.handle(PIPELINES_IPC.check, (ops) => d.edits.check(ops));
  d.handle(PIPELINES_IPC.apply, (id, ops, seen) => d.edits.applyDraft(id, ops, seen));
  d.handle(PIPELINES_IPC.undoApply, (id, token) => d.edits.undoApply(id, token));
  d.handle(PIPELINES_IPC.history, (id) => d.edits.historyOf(id));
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
