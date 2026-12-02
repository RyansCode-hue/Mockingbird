import * as fs from "fs";
import * as path from "path";
import { describe, expect, it } from "vitest";
import { tempDir } from "./helpers";

// A pipeline's Edit mode (PipelineEditMode.tsx) in the UI preview in real headless Chrome: local only (CI runners have
// no desktop); the script passes a mock keychain. ?pipeEditAudit (src/preview/pipeEditAudit.ts) works it on the laid-out
// lanes (Backoffice onto VMs) with the page's own events, its draft checked by the shared checks main makes, and
// reports what it saw and what main was asked.
const chrome = process.env.CHROME ?? "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
const local = !process.env.CI && fs.existsSync(chrome);

async function audit(part: string, edit = ""): Promise<Record<string, any>> {
  // @ts-expect-error — a plain .mjs build script, no type declarations
  const { pageResult } = await import("../scripts/ui-preview.mjs");
  const json: string | null = await pageResult({
    size: "1600x1000",
    query: `motion=off&lsWires&lsPlan=lanes&lsLaid&pipeView=pipe-ln-orch${edit ? `&pipeEdit=${edit}` : ""}&pipeEditAudit=${part}`,
    outDir: path.join(tempDir("pipe-edit"), "out"),
    read: `document.getElementById("mb-pipe-edit-audit")?.textContent ?? null`,
    limitMs: 90_000,
  });
  if (!json) throw new Error("the preview didn't finish its Edit mode audit");
  const out = JSON.parse(json);
  expect(out.error).toBeUndefined();
  return out;
}

describe.skipIf(!local)("a pipeline's Edit mode", () => {
  it("stages a step put in between, shows its lines and health, fixes its repo, applies with the check's fingerprint, and undoes it", async () => {
    const o = await audit("stage");
    expect(o.empty).toMatch(/^Nothing staged/);
    expect(o.applyOffEmpty).toEqual({ off: true, tip: "Nothing is staged to apply" });
    expect(o.heading).toBe("A step between Production host and Data move");
    expect(o.saveLabel).toBe("Stage");
    // the permission mode is a real control, and the repo is its neighbour's to start with
    expect(o.fields).toEqual({ mode: "Ask as usual", repo: "backoffice" });
    // staging asks main to check it, and makes nothing
    expect(o.calls.check).toBeGreaterThan(0);
    expect(o.calls.insert).toBe(0);
    expect(o.staged).toEqual([{ kind: "insertStep", key: "new:step1", title: "Security review", after: "ln-prod", before: "ln-data", repoPath: null, worktree: false }]);
    expect(o.lines).toEqual(["+ Added “Security review” between Production host and Data move, in your home folder", "− Wire Production host → Data move, replaced by the two through Security review"]);
    expect(o.count).toBe("2 changes, not applied");
    expect(o.newRow).toBe("+ new step, between Production host and Data move");
    expect(o.problems).toEqual([{ check: "repo", blocks: false, text: "“Security review” has no repo, so it would start in your home folder.", fix: "Use backoffice" }]);
    // a warning doesn't block
    expect(o.applyOn).toBe(true);
    // its Fix sets the repo on the staged step, as its neighbour works
    expect(o.fixed).toEqual([{ kind: "insertStep", key: "new:step1", title: "Security review", after: "ln-prod", before: "ln-data", repoPath: "/Users/you/Code/backoffice", worktree: true }]);
    expect(o.linesFixed[0]).toBe("+ Added “Security review” between Production host and Data move, in a worktree of backoffice");
    expect(o.problemsFixed).toEqual([]);
    expect(o.passed).toEqual(expect.arrayContaining(["Every step that hasn't started has a repo", "No message waiting on a wire is lost"]));
    expect(o.apply).toEqual([{ id: "pipe-ln-orch", ops: 1, seenMatches: true }]);
    expect(o.appliedNotice).toBe("Applied 2 changes. Undo puts it all back.");
    expect(o.stagedAfter).toEqual([]);
    expect(o.linesAfter).toEqual([]);
    expect(o.undo).toEqual([["pipe-ln-orch", true]]);
    expect(o.undoneNotice).toBe("Undone: everything that Apply changed is back as it was.");
  }, 120_000);

  it("blocks Apply, in red and saying why, while a change would lose the message waiting on a wire", async () => {
    const o = await audit("blocking");
    expect(o.row).toBe("removed");
    expect(o.lines).toEqual(["− Handoff Pathlight socket → CST on VMs, and the message waiting on it"]);
    expect(o.problems).toEqual([{ check: "lost", blocks: true, text: "The message waiting on Pathlight socket → CST on VMs would be lost: it goes with its wire.", fix: "Send it first" }]);
    expect(o.healthLine).toBe("1 thing to fix before Apply");
    expect(o.apply).toEqual({ off: true, tip: "One thing to fix first: The message waiting on Pathlight socket → CST on VMs would be lost: it goes with its wire." });
    // red, never amber
    expect(o.blockColour).not.toMatch(/224, 163, 74/);
    expect(o.afterPutBack).toEqual({ staged: 0, apply: true });
  }, 120_000);

  it("says the pipeline changed underneath, checks it again, and applies what was reviewed again", async () => {
    const o = await audit("conflict", "conflict");
    expect(o.notice).toBe("The pipeline changed since you started editing: review again. Changes and Health are checked again below.");
    expect(o.rechecked).toBeGreaterThan(0);
    expect(o.stagedKept).toBe(2);
    expect(o.applies).toBe(2);
    expect(o.seenMoved).toBe(true);
    expect(o.appliedNotice).toBe("Applied 3 changes. Undo puts it all back.");
  }, 120_000);

  it("says which change failed as Apply made it, and that the ones before it were taken back", async () => {
    const o = await audit("failed", "failed");
    expect(o.calls).toBe(1);
    expect(o.notice).toBe(
      "Change 2 of 2 (“CST on VMs” runs on Opus instead of Codex) couldn't be made: Claude on this Mac doesn't offer “opus”: pick one it lists, or leave the model out for its default. The changes before it were taken back, so nothing was applied."
    );
    expect(o.tone).toContain("t-failed");
    expect(o.failedLine).toEqual({ op: "1", text: "“CST on VMs” runs on Opus instead of Codex", says: "failed, all rolled back" });
    expect(o.stagedKept).toBe(2);
  }, 120_000);

  it("lists applied edits in History, undoes one that can be, and says why one can't", async () => {
    const o = await audit("history", "history");
    expect(o.entries).toEqual([
      { token: "applied-h2", undo: true, why: null, lines: ["~ “UAT host” starts in Accept edits instead of Ask as usual"] },
      { token: "applied-h1", undo: false, why: "Can't be undone: “Security review” has started or gone since", lines: ["+ Added “Security review” after Production host", "+ Handoff Production host → Security review"] },
    ]);
    expect(o.toolbarUndo).toEqual({ shown: true, off: false });
    expect(o.refused).toEqual({ refused: "It can't be undone: “Security review” has started or gone since." });
    expect(o.undo).toEqual([["pipe-ln-orch", "applied-h2"]]);
    expect(o.entriesAfter.map((e: { token: string }) => e.token)).toEqual(["applied-h1"]);
    // the toolbar's Undo is for the newest Apply: off now, saying why
    expect(o.toolbarUndoAfter).toEqual({ shown: true, off: true, tip: "It can't be undone: “Security review” has started or gone since" });
  }, 120_000);

  it("on the canvas, lights the steps a dragged wire end can go to, dims the rest, and stages the drop rather than making it", async () => {
    const o = await audit("repoint", "canvas");
    expect(o.float).toEqual({ toolbar: true, changes: true, health: true, runSheet: true });
    expect(o.repointing).toBe(true);
    expect(o.lit.length).toBeGreaterThan(0);
    expect(o.dimmed.length).toBeGreaterThan(0);
    // the end that stays and the one it's at now are neither
    expect([...o.lit, ...o.dimmed]).not.toContain("ln-uat");
    expect([...o.lit, ...o.dimmed]).not.toContain("ln-prod");
    expect(Number(o.dimOpacity)).toBeLessThan(0.5);
    expect(o.cleared).toBe(true);
    expect(o.wiresRepoint).toBe(0);
    expect(o.staged).toEqual([{ kind: "repoint", wire: "lw6", to: o.target }]);
    expect(o.lines.some((l: string) => l.startsWith("~ UAT host's handoff goes to "))).toBe(true);
    expect(o.row).toBe("moved");
  }, 120_000);

  it("drops a staged change that no longer applies, says so, and keeps the rest across a view switch and the view closed", async () => {
    const o = await audit("persist", "stale");
    expect(o.notice).toBe("Dropped 1 staged change that no longer applies: the change to “ln-gone”: it isn't in this pipeline any more.");
    expect(o.staged).toBe(2);
    expect(o.lines).toBe(3);
    expect(o.afterSwitch).toEqual({ editing: true, lines: 3, staged: 2 });
    expect(o.reopened).toEqual({ editing: false, staged: 2 });
    expect(o.afterReopen).toBe(3);
  }, 120_000);
});
