import { describe, expect, it } from "vitest";
import { fitToolbar, type ToolbarRoom } from "../src/renderer/toolbarFit";

// The toolbar's views centred on it: 4 tabs of 100 px (the first open, so it never folds) in 8 px of their own padding,
// a right capsule of 180 px that never goes (gap included) plus ? (36) and Settings (36), its words 60 and 30 px, » 90.
const room = (avail: number, lead = 0): ToolbarRoom => ({
  avail,
  lead,
  viewsFixed: 8,
  views: [
    { key: "a", w: 100, rank: 0 },
    { key: "b", w: 100, rank: 2 },
    { key: "c", w: 100, rank: 2 },
    { key: "d", w: 100, rank: 2 },
  ],
  rightFixed: 180,
  right: [
    { key: "keys", w: 36, rank: 3 },
    { key: "settings", w: 36, rank: 1 },
  ],
  words: [
    { key: "needs", w: 60 },
    { key: "new", w: 30 },
  ],
  moreW: 90,
});

describe("the toolbar's views, centred", () => {
  it("shows everything when each half holds half the views and what's beside them", () => {
    // 408 + 2 × 252
    expect(fitToolbar(room(912))).toEqual({ folded: [], short: [], shift: 0 });
  });

  it("drops the right capsule's words first, Needs you's before + New's, each counted on both halves", () => {
    expect(fitToolbar(room(911))).toEqual({ folded: [], short: ["needs"], shift: 0 });
    // without Needs you's words the right half is 192: 408 + 384
    expect(fitToolbar(room(792))).toEqual({ folded: [], short: ["needs"], shift: 0 });
    expect(fitToolbar(room(791))).toEqual({ folded: [], short: ["needs", "new"], shift: 0 });
  });

  it("then folds behind »: the shortcuts button, tabs from the right, then Settings, never the open tab", () => {
    // words gone, 408 + 2 × 162 is a pixel over: ? alone gives back less than » takes, so the last tab folds too
    expect(fitToolbar(room(731))).toEqual({ folded: ["d", "keys"], short: ["needs", "new"], shift: 0 });
    expect(fitToolbar(room(600)).folded).toEqual(["c", "d", "keys"]);
    expect(fitToolbar(room(100)).folded).toEqual(["b", "c", "d", "keys", "settings"]);
  });

  it("keeps the right capsule whole while the corner capsule is what crowds the views, folding only views", () => {
    // the corner capsule covers 300 px of the bar's left end: the right half's 252 never binds
    const fit = fitToolbar(room(900, 300));
    expect(fit.short).toEqual([]);
    expect(fit.folded).toEqual(["c", "d"]);
    expect(fit.shift).toBe(0);
  });

  it("moves the views right of the centre when even all folded they can't be centred clear of the corner capsule", () => {
    // the open tab and » (198 px) centred in 554 px would start at 178, inside the 208 the corner capsule covers; moved
    // to 208, the right capsule gives way until they end before it: its words, then ?
    expect(fitToolbar(room(554, 208))).toEqual({ folded: ["b", "c", "d", "keys"], short: ["needs", "new"], shift: 30 });
    expect(208 + 198 + (252 - 90 - 36)).toBeLessThanOrEqual(554);
  });

  it("moves the views left of the centre when, with nothing beside them on the left, centred they'd reach the right capsule", () => {
    // all folded: the open tab and » (198 px), and the right capsule without its words, ? and Settings (90 px with its
    // gap) in 340 px; centred, the views would start at 71 and end at 269, inside the 90 the capsule takes
    expect(fitToolbar(room(340))).toEqual({ folded: ["b", "c", "d", "keys", "settings"], short: ["needs", "new"], shift: -19 });
  });
});
