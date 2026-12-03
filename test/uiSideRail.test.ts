import * as fs from "fs";
import * as path from "path";
import { describe, expect, it } from "vitest";
import { D, REDUCED_MS } from "../src/renderer/motion";
import { tempDir } from "./helpers";

// The landscape's side bar folding its panel to a rail and back, played in the UI preview in real headless Chrome:
// local only (CI runners have no desktop); the script passes a mock keychain. ?sideRailAudit (src/preview/stub.ts)
// folds it and shows it again each way there is (the corner capsule's button, a tool's icon on the rail, ⌘\), lists
// the animations the first fold and show started, finishes every animation instead of waiting on real time, and reports
// the end states: the checks read those, never frames caught in flight.
const chrome = process.env.CHROME ?? "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
const local = !process.env.CI && fs.existsSync(chrome);

type Box = { x: number; y: number; w: number; h: number };
type State = {
  capsule: Box;
  toggle: Box & { label: string; title: string; expanded: string; reached: boolean };
  brand: { opacity: string; visibility: string; version: boolean; fit: { oneLine: boolean; whole: boolean; clear: boolean | null } | null };
  panel: Box;
  collapsed: boolean;
  icons: Box[];
  iconsReached: boolean;
  tree: { display: string; opacity: string };
  main: { x: number; y: number };
  status: number;
  bar: { x: number; w: number };
  viewsCentre: number;
  barCentre: number;
  viewsFromCapsule: number;
  viewsToRight: number;
  saved: string | null;
  files: boolean;
};
type Moved = { what: string; prop: string; ms: number; delay: number };
type Audit = {
  before: State;
  folding: Moved[];
  folded: State;
  showing: Moved[];
  shown: State;
  foldedByKey: State;
  shownByIcon: State;
  foldedAgain: State;
  shownByKey: State;
  viewsCentreBy: Record<string, number>;
  mode: string;
  error?: string;
};

async function audit(motion: "full" | "reduce"): Promise<Audit> {
  // @ts-expect-error — a plain .mjs build script, no type declarations
  const { pageResult } = await import("../scripts/ui-preview.mjs");
  const json: string | null = await pageResult({
    size: "1440x987",
    query: `motion=${motion}&sideRailAudit`,
    outDir: path.join(tempDir("side-rail"), "out"),
    read: `document.getElementById("mb-side-rail-audit")?.textContent ?? null`,
  });
  if (!json) throw new Error("the preview didn't finish its side bar audit");
  return JSON.parse(json);
}

const SHOWN_W = 264;
const RAIL_W = 56;
const ICONS = ["sessions", "pipelines", "explorer", "scm", "search", "run", "room", "artifacts", "assistant"];

/** The corner capsule, in every state: where it was, its brand and version showing, its button reachable. */
function expectCapsule(s: State, shown: boolean) {
  expect(s.capsule).toEqual({ x: 10, y: 10, w: SHOWN_W, h: 48 });
  expect(s.brand).toEqual({ opacity: "1", visibility: "visible", version: true, fit: { oneLine: true, whole: true, clear: true } });
  expect(s.toggle).toEqual({
    // 9 px inside its 1 px edge
    x: 10 + SHOWN_W - 1 - 9 - 28,
    y: 20,
    w: 28,
    h: 28,
    label: shown ? "Fold the side bar" : "Show the side bar",
    title: shown ? "Fold the side bar (⌘\\)" : "Show the side bar (⌘\\)",
    expanded: String(shown),
    reached: true,
  });
}

/**
 * The views' control centred on the toolbar, clear of the corner and right capsules. The toolbar starts where the
 * content does with the panel folded, shown or not, so the control stays put.
 */
function expectCentred(s: State) {
  expect(s.bar.x).toBe(10 + RAIL_W + 10);
  expect(Math.abs(s.viewsCentre - s.barCentre)).toBeLessThanOrEqual(1);
  expect(s.viewsFromCapsule).toBeGreaterThanOrEqual(10);
  expect(s.viewsToRight).toBeGreaterThanOrEqual(10);
}

/** Shown: the panel under the capsule, the tree in it, the icons in a row at its top. */
function expectShown(s: State) {
  expectCapsule(s, true);
  expectCentred(s);
  expect(s.collapsed).toBe(false);
  expect(s.panel).toEqual({ x: 10, y: 66, w: SHOWN_W, h: s.panel.h });
  expect(s.tree).toEqual({ display: "flex", opacity: "1" });
  expect(s.icons).toHaveLength(ICONS.length);
  expect(s.iconsReached).toBe(true);
  expect(new Set(s.icons.map((i) => i.y))).toEqual(new Set([s.panel.y + 12]));
  for (let i = 1; i < s.icons.length; i++) expect(s.icons[i].x).toBeGreaterThan(s.icons[i - 1].x + s.icons[i - 1].w);
  expect(s.icons[s.icons.length - 1].x + s.icons[s.icons.length - 1].w).toBeLessThanOrEqual(s.panel.x + s.panel.w - 10);
  // the content top-aligned with the panel, starting past it, as the toolbar and the status pill do
  expect(s.main).toEqual({ x: 10 + SHOWN_W + 10, y: s.panel.y });
  expect(s.status).toBe(s.main.x + 8);
  expect(s.saved).toBe("false");
}

/** Folded: the panel a slim rail of the icons in a column; the tree gone. */
function expectFolded(s: State) {
  expectCapsule(s, false);
  expectCentred(s);
  expect(s.collapsed).toBe(true);
  expect(s.panel).toEqual({ x: 10, y: 66, w: RAIL_W, h: s.panel.h });
  expect(s.tree.display).toBe("none");
  expect(s.iconsReached).toBe(true);
  expect(new Set(s.icons.map((i) => i.x + i.w / 2))).toEqual(new Set([s.panel.x + RAIL_W / 2]));
  expect(s.icons[0].y).toBe(s.panel.y + 12);
  for (let i = 1; i < s.icons.length; i++) expect(s.icons[i].y - s.icons[i - 1].y).toBe(40);
  expect(s.main).toEqual({ x: 10 + RAIL_W + 10, y: s.panel.y });
  expect(s.status).toBe(s.main.x + 8);
  expect(s.saved).toBe("true");
}

describe.skipIf(!local)("the side bar's rail", () => {
  it("folds and shows again by the corner capsule's button, by a tool's icon on the rail and by ⌘\\", async () => {
    const a = await audit("full");
    expect(a.error).toBeUndefined();
    expect(a.mode).toBe("full");
    expectShown(a.before);
    expectFolded(a.folded);
    // by the button
    expectShown(a.shown);
    expectFolded(a.foldedByKey);
    // by Explorer on the rail: the side bar shows, and the tool's window opens
    expectShown(a.shownByIcon);
    expect(a.shownByIcon.files).toBe(true);
    expectFolded(a.foldedAgain);
    // by ⌘\
    expectShown(a.shownByKey);
    // the views' control where it was, the side bar shown or folded, and in every other view
    const centre = a.before.viewsCentre;
    for (const s of [a.folded, a.shown, a.foldedByKey, a.shownByIcon, a.foldedAgain, a.shownByKey]) expect(s.viewsCentre).toBe(centre);
    expect(a.viewsCentreBy).toEqual({ dashboard: centre, collaborate: centre, settings: centre, sessions: centre });
  }, 120_000);

  it("glides its icons a little apart while the panel narrows and the content slides beside it, the capsule still", async () => {
    const a = await audit("full");
    expect(a.error).toBeUndefined();
    const of = (list: Moved[], what: string, prop: string) => list.filter((m) => m.what === what && m.prop === prop);
    for (const [list, back] of [
      [a.folding, false],
      [a.showing, true],
    ] as const) {
      // the panel's clip (its box keeps its width: nothing is laid out again)
      expect(of(list, "panel", "clip-path")).toEqual([{ what: "panel", prop: "clip-path", ms: D.m, delay: 0 }]);
      // each icon by transform, 18 ms after the one before it in the order it travels (the row's far end first, back)
      const delays = ICONS.map((id) => ({ id, ms: of(list, `icon:${id}`, "transform")[0]?.ms, delay: Math.round(of(list, `icon:${id}`, "transform")[0]?.delay ?? -1) }));
      expect(delays).toEqual(ICONS.map((id, i) => ({ id, ms: D.m, delay: (back ? ICONS.length - 1 - i : i) * 18 })));
      expect(of(list, "tree", "opacity")).toHaveLength(1);
      // the content, the views' control over it and the status pill slide to their new places in the same time
      for (const what of ["main", "views", "status"]) expect(of(list, what, "transform")).toEqual([{ what, prop: "transform", ms: D.m, delay: 0 }]);
      expect(list.filter((m) => m.what === "capsule")).toEqual([]);
      // the rail's own edge fades in as the fold ends, and out as showing starts
      expect(of(list, "frame", "opacity")).toHaveLength(1);
      expect(list.filter((m) => !["transform", "clip-path", "opacity", "display", "color", "background-color"].includes(m.prop))).toEqual([]);
    }
  }, 120_000);

  it("under reduce only fades, of 120 ms or less, and ends where full motion does", async () => {
    const a = await audit("reduce");
    expect(a.error).toBeUndefined();
    expect(a.mode).toBe("reduce");
    for (const list of [a.folding, a.showing]) {
      expect(list.filter((m) => m.prop === "transform" || m.prop === "clip-path")).toEqual([]);
      expect(Math.max(0, ...list.map((m) => m.ms + m.delay))).toBeLessThanOrEqual(REDUCED_MS);
    }
    expectShown(a.before);
    expectFolded(a.folded);
    expectShown(a.shown);
    expectShown(a.shownByKey);
  }, 120_000);

  it("starts folded after a restart folded, its button there to show it again", async () => {
    // @ts-expect-error — a plain .mjs build script, no type declarations
    const { pageResult } = await import("../scripts/ui-preview.mjs");
    const json: string | null = await pageResult({
      size: "1440x987",
      query: "side=closed",
      outDir: path.join(tempDir("side-rail-start"), "out"),
      read: `(() => {
        const t = document.querySelector(".side-chrome .side-toggle");
        const p = document.querySelector(".sidebar");
        if (!t || !p) return null;
        const r = t.getBoundingClientRect();
        // the panel as it shows: its box less what its clip takes off its right
        const clip = (getComputedStyle(p).clipPath.match(/inset\\(([^)]*)\\)/)?.[1] ?? "0").split(" round")[0].trim().split(/\\s+/).map(parseFloat);
        return JSON.stringify({
          collapsed: p.classList.contains("collapsed"),
          width: Math.round(p.getBoundingClientRect().width - Math.max(0, clip[clip.length === 1 ? 0 : 1] ?? 0)),
          label: t.getAttribute("aria-label"),
          reached: document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2)?.closest(".side-toggle") === t,
        });
      })()`,
    });
    expect(JSON.parse(json!)).toEqual({ collapsed: true, width: RAIL_W, label: "Show the side bar", reached: true });
  }, 120_000);
});
