import { isErr } from "../shared/types";
import type { PipelineView } from "../shared/pipelineApi";
import { createIpcStore } from "./ipcStore";

/**
 * Every pipeline's view (pipelines:list, then pipelines:get of each), read again on pipelines:changed: its steps and
 * wires, which Needs you groups its items by. `error` says why the last read failed (what was read before is kept);
 * `problems` are the list's own and any pipeline that couldn't be got, so an empty list that's broken never reads as none.
 */
export interface PipelineViewsRead {
  views: PipelineView[];
  problems: string[];
  error: string | null;
}

/** Counts reads: an answer to an older one, landing after a newer began, is let go. */
let reads = 0;
const store = createIpcStore<PipelineViewsRead>({ views: [], problems: [], error: null }, ({ get, set }) => {
  const read = async () => {
    const mine = ++reads;
    try {
      const list = await window.mb.pipelinesList();
      if (isErr(list)) throw new Error(list.error);
      const got = await Promise.all(list.pipelines.map(async (p) => ({ p, v: await window.mb.pipelinesGet(p.id) })));
      if (mine !== reads) return;
      const views: PipelineView[] = [];
      const problems = [...list.problems];
      // one gone between the list and its get (its wires removed) is said, not taken as an empty pipeline
      for (const { p, v } of got) {
        if (isErr(v)) problems.push(`“${p.name}”: ${v.error}`);
        else views.push(v);
      }
      set({ views, problems, error: null });
    } catch (err) {
      if (mine !== reads) return;
      const error = err instanceof Error ? err.message : String(err);
      console.error(`[mockingbird] Couldn't read the pipelines: ${error}`);
      set({ ...get(), error });
    }
  };
  window.mb.onPipelinesChanged(() => void read());
  void read();
});

/** The pipelines' views, kept current. */
export const usePipelineViews = (): PipelineViewsRead => store.use();
