import { describe, expect, it } from "vitest";
import {
  AREA_GAP,
  AREA_HEADER,
  AREA_PAD,
  CELL_ESTIMATE,
  GAP,
  ACCENT_COUNT,
  ADDITIONS_FORMAT,
  ADDITIONS_VERSION,
  LANDSCAPE_FORMAT,
  LANDSCAPE_FORMATS,
  LANDSCAPE_VERSION,
  LANDSCAPE_WRITTEN_VERSION,
  LandscapeShapeError,
  MAX_COORD,
  MAX_EXTENT,
  SIZE_PRESETS,
  WORKSPACE_SIZES,
  applyPatch,
  areaKeyOf,
  colsRows,
  emptyLandscape,
  FOCUS_FOOT,
  FOCUS_GUTTER,
  FOCUS_HEAD,
  FOCUS_PAD,
  focusRoom,
  fitAreaTo,
  fitView,
  growSpot,
  overlaps,
  own,
  parseAdditions,
  parseLandscape,
  parsePatch,
  placeAt,
  placeNew,
  presetSize,
  put,
  sameLandscape,
  sizeFor,
  snap,
  snapUp,
  stackKeyOf,
  storedLandscape,
  type Area,
  type Ghost,
  type Landscape,
  type Rect,
  type Size,
} from "../src/shared/landscape";
import { cellKeyFor } from "../src/shared/legacyLayout";

const area = (over: Partial<Area> = {}): Area => ({ x: 0, y: 0, w: 2 * AREA_PAD + 2 * 400 + GAP, h: 600, repos: [], ...over });
const inside = (r: Rect, a: Rect) => r.x >= a.x + AREA_PAD && r.y >= a.y + AREA_HEADER && r.x + r.w <= a.x + a.w - AREA_PAD;
/** placeAt's answer as a place: a test that expects one fails on a refusal. */
const noneOverlap = (rs: Rect[]) => rs.every((a, i) => rs.every((b, j) => i === j || !overlaps(a, b, GAP - 1e-6)));

describe("snap", () => {
  it("rounds to the 8 px grid, up with snapUp", () => {
    expect([0, 3, 4, 13, 1000.4, 1003.9, -3, -5].map((v) => snap(v))).toEqual([0, 0, 8, 16, 1000, 1000, 0, -8]);
    expect([0, 1, 8, 8.0000000001, 9, -1].map(snapUp)).toEqual([0, 8, 8, 8, 16, 0]);
  });

  it("never gives -0, which JSON and Object.is tell apart from 0", () => {
    expect(Object.is(snap(-3), 0)).toBe(true);
    expect(Object.is(snapUp(-1), 0)).toBe(true);
  });

  it("keeps NaN NaN, so a bad input shows instead of landing at 0", () => {
    expect(snap(NaN)).toBeNaN();
    expect(snapUp(NaN)).toBeNaN();
  });
});

describe("colsRows and sizeFor", () => {
  const cells = [CELL_ESTIMATE, { w: 6.6, h: 15 }, { w: 7.2, h: 17.25 }, { w: 8.4, h: 19 }, { w: 6.02, h: 13.5 }];

  it("round-trip: the size made for cols × rows holds exactly that, for every preset and cell", () => {
    for (const cell of cells)
      for (const kind of ["agent", "terminal"] as const)
        for (const p of SIZE_PRESETS) {
          const t = WORKSPACE_SIZES[kind][p];
          const s = sizeFor(t.cols, t.rows, cell.w, cell.h);
          expect(colsRows(s.w, s.h, cell.w, cell.h)).toEqual(t);
        }
  });

  it("round-trip the other way: the size for a workspace's cols × rows fits inside it, and one more of each wouldn't", () => {
    for (const cell of cells)
      for (const [w, h] of [[800, 600], [1066, 796], [333, 211], [1999, 1201]]) {
        const t = colsRows(w, h, cell.w, cell.h);
        const back = sizeFor(t.cols, t.rows, cell.w, cell.h);
        expect(back.w).toBeLessThanOrEqual(w);
        expect(back.h).toBeLessThanOrEqual(h);
        expect(sizeFor(t.cols + 1, t.rows + 1, cell.w, cell.h).w).toBeGreaterThan(w);
        expect(sizeFor(t.cols + 1, t.rows + 1, cell.w, cell.h).h).toBeGreaterThan(h);
      }
  });

  it("never sizes a terminal below one cell", () => {
    expect(colsRows(4, 4, 7.5, 18)).toEqual({ cols: 1, rows: 1 });
  });

  it("sizes a focused workspace's terminal to the room its pane leaves: the gutter, its padding, header, strip and footer", () => {
    const cell = { w: 7.53, h: 21 };
    for (const [view, strip] of [[{ w: 1306, h: 791 }, 0], [{ w: 1306, h: 878 }, 38], [{ w: 890, h: 678 }, 28]] as const) {
      const room = { w: view.w - FOCUS_GUTTER - 2 * FOCUS_PAD, h: view.h - strip - FOCUS_HEAD - FOCUS_FOOT };
      const r = focusRoom(view, strip);
      expect(colsRows(r.w, r.h, cell.w, cell.h)).toEqual({ cols: Math.floor(room.w / cell.w), rows: Math.floor(room.h / cell.h) });
    }
  });
});

describe("size presets", () => {
  it("are on the grid and hold exactly their cols × rows at the estimated cell", () => {
    for (const kind of ["agent", "terminal"] as const)
      for (const p of SIZE_PRESETS) {
        const s = presetSize(kind, p);
        expect([s.w % 8, s.h % 8]).toEqual([0, 0]);
        expect(colsRows(s.w, s.h, CELL_ESTIMATE.w, CELL_ESTIMATE.h)).toEqual(WORKSPACE_SIZES[kind][p]);
      }
  });

  it("hold at least their cols × rows at any cell", () => {
    for (const cell of [{ w: 6.02, h: 13.5 }, { w: 9.1, h: 21 }])
      for (const p of SIZE_PRESETS) {
        const s = presetSize("agent", p, cell);
        const t = colsRows(s.w, s.h, cell.w, cell.h);
        expect(t.cols).toBeGreaterThanOrEqual(WORKSPACE_SIZES.agent[p].cols);
        expect(t.rows).toBeGreaterThanOrEqual(WORKSPACE_SIZES.agent[p].rows);
      }
  });

  // What xterm measures for a cell at LANDSCAPE_FONT and line height 1.4, on 1× and 2× screens.
  const MEASURED = [{ w: 7.528169014084507, h: 21 }, { w: 7.5286, h: 21 }, { w: 7.525, h: 21 }];

  it("hold exactly their cols × rows at the cell xterm really measures", () => {
    for (const cell of MEASURED)
      for (const kind of ["agent", "terminal"] as const)
        for (const p of SIZE_PRESETS) {
          const s = presetSize(kind, p);
          expect(colsRows(s.w, s.h, cell.w, cell.h), `${kind} ${p} at ${cell.w}`).toEqual(WORKSPACE_SIZES[kind][p]);
        }
  });

  it("default to M: an agent of 140 × 42 at 1072 × 944 px, its header and footer around the terminal", () => {
    expect(presetSize("agent")).toEqual(presetSize("agent", "M"));
    expect(presetSize("agent")).toEqual({ w: 1072, h: 944 });
    expect(WORKSPACE_SIZES.terminal.M).toEqual({ cols: 120, rows: 24 });
    expect(presetSize("terminal")).toEqual({ w: 920, h: 560 });
  });
});

describe("placeNew", () => {
  const size = { w: 400, h: 304 };

  it("puts the first workspace in an empty area at its top-left, inside the padding and below the header", () => {
    expect(placeNew(size, [], area({ x: 64, y: 128 }))).toEqual({ x: 64 + AREA_PAD, y: 128 + AREA_HEADER, ...size });
  });

  it("fills an area in reading order: across first, then the next row, the area grown for each as its callers do", () => {
    let a = area();
    const placed: Rect[] = [];
    for (let i = 0; i < 4; i++) {
      placed.push(placeNew(size, placed, a));
      a = fitAreaTo(a, placed);
    }
    expect(placed.map((p) => [p.x, p.y])).toEqual([
      [AREA_PAD, AREA_HEADER],
      [AREA_PAD + 400 + GAP, AREA_HEADER],
      [AREA_PAD, AREA_HEADER + 304 + GAP],
      [AREA_PAD + 400 + GAP, AREA_HEADER + 304 + GAP],
    ]);
  });

  it("takes the first free spot around what's already there, never overlapping it", () => {
    const a = area();
    const right = { x: AREA_PAD + 400 + GAP, y: AREA_HEADER, w: 400, h: 304 };
    expect(placeNew(size, [right], a)).toEqual({ x: AREA_PAD, y: AREA_HEADER, ...size });
    const corner = { x: AREA_PAD, y: AREA_HEADER, w: 200, h: 100 };
    const p = placeNew(size, [corner], a);
    expect(overlaps(p, corner, GAP - 1e-6)).toBe(false);
    expect(p.y).toBe(AREA_HEADER);
  });

  it("keeps the gap from rectangles off the grid, and stays on it", () => {
    const odd = { x: AREA_PAD + 3, y: AREA_HEADER + 5, w: 397, h: 301 };
    const p = placeNew(size, [odd], area());
    expect(overlaps(p, odd, GAP - 1e-6)).toBe(false);
    expect([p.x % 8, p.y % 8]).toEqual([0, 0]);
  });

  it("never overlaps anything, whatever is placed and in whatever sizes", () => {
    let seed = 7;
    const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
    let a = area({ w: 1600 });
    const placed: Rect[] = [];
    for (let i = 0; i < 40; i++) {
      const p = placeNew({ w: 8 * Math.ceil(10 + rnd() * 80), h: 8 * Math.ceil(10 + rnd() * 50) }, placed, a);
      expect(inside(p, a)).toBe(true);
      placed.push(p);
      a = fitAreaTo(a, [p]);
    }
    expect(noneOverlap(placed)).toBe(true);
  });

  it("takes the free spot first in reading order of every spot beside what's there, among rectangles repeated, overlapping, off the grid or outside the area", () => {
    // every spot tried, the free ones sorted: what placeNew answers, by brute force
    const firstFree = (s: Size, occupied: Rect[], a: Rect): Rect => {
      const left = snapUp(a.x + AREA_PAD);
      const xs = [left, ...occupied.map((o) => snapUp(o.x + o.w + GAP))].filter((x) => x >= left && x + s.w <= a.x + a.w - AREA_PAD);
      const ys = [snapUp(a.y + AREA_HEADER), ...occupied.map((o) => snapUp(o.y + o.h + GAP))].filter((y) => y >= snapUp(a.y + AREA_HEADER) && y + s.h <= a.y + a.h - AREA_PAD);
      const spots = xs.flatMap((x) => ys.map((y) => ({ x, y, ...s }))).filter((p) => !occupied.some((o) => overlaps(p, o, GAP - 1e-6)));
      return spots.sort((p, q) => p.y - q.y || p.x - q.x)[0] ?? growSpot(s, { x: left, y: a.y + a.h }, occupied, a);
    };
    let seed = 11;
    const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
    const int = (lo: number, hi: number) => lo + Math.floor(rnd() * (hi - lo + 1));
    let held = 0;
    for (let round = 0; round < 300; round++) {
      const a = area({ x: 8 * int(-50, 50), y: 8 * int(-50, 50), w: 8 * int(40, 400), h: 8 * int(30, 300) });
      const occupied: Rect[] = [];
      for (let i = int(0, 30); i > 0; i--) {
        const r = { x: a.x + int(-200, a.w), y: a.y + int(-200, a.h), w: int(16, 900), h: int(16, 700) };
        occupied.push(r);
        if (rnd() < 0.2) occupied.push({ ...r });
      }
      const s = rnd() < 0.5 ? size : { w: 8 * int(10, 120), h: 8 * int(10, 90) };
      const p = placeNew(s, occupied, a);
      expect(p, `round ${round}`).toEqual(firstFree(s, occupied, a));
      if (p.y + p.h <= a.y + a.h - AREA_PAD) held++;
    }
    // both answers are exercised: a spot inside, and the area grown
    expect(held).toBeGreaterThan(50);
    expect(held).toBeLessThan(250);

    // filling an area as migration does, M agents grown into rows
    const m = presetSize("agent", "M");
    let a: Rect = area({ w: 2 * AREA_PAD + 8 * (m.w + GAP) - GAP, h: AREA_HEADER + AREA_PAD });
    const placed: Rect[] = [];
    for (let i = 0; i < 70; i++) {
      const p = placeNew(m, placed, a);
      expect(p, `placement ${i}`).toEqual(firstFree(m, placed, a));
      placed.push(p);
      a = fitAreaTo(a, [p]);
    }
    expect(new Set(placed.map((p) => p.x)).size).toBe(8);
  });

  it("goes below everything when the area is full, for the caller to grow it", () => {
    const a = area({ h: AREA_HEADER + 304 + AREA_PAD });
    const placed = [placeNew(size, [], a)];
    placed.push(placeNew(size, placed, a));
    const third = placeNew(size, placed, a);
    expect(third).toEqual({ x: AREA_PAD, y: AREA_HEADER + 304 + GAP, ...size });
    expect(fitAreaTo(a, [...placed, third]).h).toBe(AREA_HEADER + 2 * 304 + GAP + AREA_PAD);
  });

  it("puts a workspace wider than the area at its left edge, below everything", () => {
    const a = area();
    const first = placeNew(size, [], a);
    const wide = placeNew({ w: 2000, h: 100 }, [first], a);
    expect(wide.x).toBe(AREA_PAD);
    expect(wide.y).toBeGreaterThanOrEqual(first.y + first.h + GAP);
  });

  it("full, with other areas below and to the right holding workspaces: a new row just below its own, at its left, whatever the others hold", () => {
    // D full along one row; A just below it and B just right of it, each with a workspace of its own
    const d = area({ x: 0, y: 0, w: 2400, h: 600 });
    const own = [{ x: AREA_PAD, y: AREA_HEADER, w: 1160, h: 520 }, { x: AREA_PAD + 1160 + GAP, y: AREA_HEADER, w: 1160, h: 520 }];
    // what's in A (just below) and in B (just right) never reaches into D, so it changes nothing
    const theirs = [{ x: 24, y: 712, w: 1000, h: 1900 }, { x: 2488, y: 48, w: 1000, h: 2900 }];
    const p = placeNew(size, [...own, ...theirs], d);
    // just below D's own row, never below what's in A
    expect(p).toEqual({ x: AREA_PAD, y: AREA_HEADER + 520 + GAP, ...size });
    expect(fitAreaTo(d, [p]).h).toBe(AREA_HEADER + 520 + GAP + size.h + AREA_PAD);
    expect(placeNew(size, own, d)).toEqual(p);
  });

  it("stays clear of what's in the area from elsewhere: another area's workspace, a loose one", () => {
    const a = area({ x: 0, y: 0, w: 2000, h: 2000 });
    const visitor = { x: 0, y: 0, w: 900, h: 500 };
    const p = placeNew(size, [visitor], a);
    expect(overlaps(p, visitor, GAP - 1e-6)).toBe(false);
    expect(p.y).toBe(AREA_HEADER);
  });

  it("puts a loose workspace in a column just left of the first area, going down past what's there", () => {
    const a = area({ x: 0, y: 0 });
    const one = placeNew(size, [a], null, a);
    expect(one.x + one.w).toBeLessThanOrEqual(a.x - AREA_GAP);
    expect(one.y).toBe(0);
    const two = placeNew(size, [a, one], null, a);
    expect(two.x).toBe(one.x);
    expect(two.y).toBe(one.y + one.h + GAP);
  });

  it("puts a loose workspace at the origin when there's no area, and below the others", () => {
    const one = placeNew(size, [], null, null);
    expect(one).toEqual({ x: 0, y: 0, ...size });
    expect(placeNew(size, [one], null, null).y).toBe(304 + GAP);
  });
});

describe("placeAt", () => {
  const size = { w: 400, h: 304 };

  it("puts a workspace where a right-click was, on the grid, when that's free", () => {
    expect(placeAt(size, { x: 603, y: 397 }, [], area({ w: 2000, h: 2000 }))).toEqual({ x: 600, y: 400, ...size });
    expect(placeAt(size, { x: -1203, y: 51 }, [], null)).toEqual({ x: -1200, y: 48, ...size });
  });

  it("keeps it inside the area's padding and under its header, never over its top-left corner", () => {
    const a = area({ x: 64, y: 128, w: 2000, h: 2000 });
    expect(placeAt(size, { x: 66, y: 130 }, [], a)).toEqual({ x: 64 + AREA_PAD, y: 128 + AREA_HEADER, ...size });
  });

  it("takes the nearest free spot beside what's there when the click is on it, never overlapping", () => {
    const a = area({ w: 4000, h: 4000 });
    const there = { x: 600, y: 400, w: 400, h: 304 };
    const p = placeAt(size, { x: 640, y: 420 }, [there], a);
    expect(overlaps(p, there, GAP - 1e-6)).toBe(false);
    expect([p.x % 8, p.y % 8]).toEqual([0, 0]);
    // just under it, where the click is nearest an edge it can go past
    expect(p).toEqual({ x: 640, y: 400 + 304 + GAP, ...size });
    // a crowd of them: still clear of every one
    let seed = 11;
    const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
    const crowd: Rect[] = [];
    for (let i = 0; i < 30; i++) crowd.push(placeAt({ w: 8 * Math.ceil(10 + rnd() * 60), h: 8 * Math.ceil(10 + rnd() * 40) }, { x: 400 + rnd() * 400, y: 400 + rnd() * 400 }, crowd, a));
    expect(noneOverlap(crowd)).toBe(true);
    for (const c of crowd) expect(c.x >= a.x + AREA_PAD && c.y >= a.y + AREA_HEADER).toBe(true);
  });

  it("keeps it inside the area, over the click, when there's room there, and clear of the areas around it when there isn't", () => {
    const a = area({ w: 2400, h: 2000 });
    const beside = { x: a.w + AREA_GAP, y: 0, w: 1200, h: 2000 };
    const big = { w: 1072, h: 944 };
    // a click near the right edge: its corner there would reach past the edge into the area beside; it moves in instead
    const p = placeAt(big, { x: 2000, y: 900 }, [], a, null, [beside]);
    expect(p).toEqual({ x: 2400 - AREA_PAD - big.w, y: 904, ...big });
    // near the foot: up into the area rather than growing it
    expect(placeAt(big, { x: 200, y: 1900 }, [], a, null, [beside])).toEqual({ x: 200, y: 2000 - AREA_PAD - big.h, ...big });
    // no room inside: the nearest spot the area can grow to hold while keeping the gap from every other area — here
    // under it, growing down, rather than past its right edge into the area beside
    const full = [{ x: AREA_PAD, y: AREA_HEADER, w: a.w - 2 * AREA_PAD, h: a.h - AREA_HEADER - AREA_PAD }];
    const short = { x: a.w + AREA_GAP, y: 0, w: 1200, h: 600 };
    for (const [b, click] of [[beside, { x: 2000, y: 900 }], [short, { x: 2000, y: 100 }]] as const) {
      const q = placeAt(big, click, full, a, null, [b]);
      expect(q).toEqual({ x: 2400 - AREA_PAD - big.w, y: 1992, ...big });
      expect(overlaps(fitAreaTo(a, [q]), b, AREA_GAP - 1e-6)).toBe(false);
      expect(overlaps(q, full[0], GAP - 1e-6)).toBe(false);
    }
    // an area too small to hold it anywhere: at the click, the area growing, as before
    const small = area({ w: 1200, h: 600 });
    expect(placeAt(big, { x: 1000, y: 500 }, [], small, null, [{ ...beside, x: small.w + 2000 }])).toEqual({ x: 1000, y: 504, ...big });
  });

  it("honours the click in an area already closer than the gap to another: a spot it holds without growing needs no gap", () => {
    const a = area({ w: 2400, h: 2000 });
    const tight = { x: a.w + 40, y: 0, w: 1200, h: 2000 };
    expect(placeAt(size, { x: 603, y: 397 }, [], a, null, [tight])).toEqual({ x: 600, y: 400, ...size });
    // the click on a workspace there, the free spot inside farther than its own size from it: taken, rather than one
    // the area grows for, for a gap it never had
    const left = [{ x: AREA_PAD, y: AREA_HEADER, w: 1600, h: a.h - AREA_HEADER - AREA_PAD }];
    expect(placeAt(size, { x: 603, y: 397 }, left, a, null, [tight])).toEqual({ x: 1640, y: 400, ...size });
  });

  it("with no way out that keeps the gap, grows towards the edge nearer the click, by it, past nothing but its own; locks don't change where", () => {
    const a = area({ w: 2400, h: 2000 });
    const full = [{ x: AREA_PAD, y: AREA_HEADER, w: a.w - 2 * AREA_PAD, h: a.h - AREA_HEADER - AREA_PAD }];
    const big = { w: 1072, h: 944 };
    const b = { x: a.w + AREA_GAP, y: 0, w: 1200, h: 2000, locked: false };
    const c = { x: 0, y: a.h + AREA_GAP, w: 2400, h: 1200, locked: false };
    // B and C each hold a workspace: layout pushes them aside with their areas, so they're no reason to go further
    const occupied = [...full, { x: b.x + AREA_PAD, y: AREA_HEADER, w: 1000, h: 800 }, { x: AREA_PAD, y: c.y + AREA_HEADER, w: 1000, h: 600 }];
    for (const [bLocked, cLocked] of [[false, false], [true, false], [false, true], [true, true]]) {
      const what = `B ${bLocked ? "locked" : "unlocked"}, C ${cLocked ? "locked" : "unlocked"}`;
      const others = [{ ...b, locked: bLocked }, { ...c, locked: cLocked }];
      // nearer the right edge: a new column right of what's in it, at the click's y
      const right = placeAt(big, { x: 2000, y: 900 }, occupied, a, null, others);
      expect(right, what).toEqual({ x: 2400 - AREA_PAD + GAP, y: 904, ...big });
      expect(Math.abs(right.y - 900), what).toBeLessThanOrEqual(big.h);
      // nearer the bottom: a new row below what's in it, at the click's x (kept inside the padding)
      const down = placeAt(big, { x: 1000, y: 1800 }, occupied, a, null, others);
      expect(down, what).toEqual({ x: 1000, y: 1992, ...big });
      const corner = placeAt(big, { x: 2300, y: 1950 }, occupied, a, null, others);
      expect(corner, what).toEqual({ x: 2400 - AREA_PAD - big.w, y: 1992, ...big });
      expect(Math.abs(corner.x - 2300), what).toBeLessThanOrEqual(big.w);
      // the area grows from where it stands
      for (const p of [right, down, corner]) expect(fitAreaTo(a, [p]), what).toMatchObject({ x: a.x, y: a.y });
    }
  });

  it("with no other area to keep the gap from, takes the nearest free spot beside a loose workspace rather than on it", () => {
    const a = area({ w: 2400, h: 2000 });
    const full = [{ x: AREA_PAD, y: AREA_HEADER, w: a.w - 2 * AREA_PAD, h: a.h - AREA_HEADER - AREA_PAD }];
    const big = { w: 1072, h: 944 };
    const loose = { x: 900, y: 2100, w: 400, h: 300 };
    expect(placeAt(big, { x: 1000, y: 1800 }, [...full, loose], a, null, [])).toEqual({ x: 1320, y: 1992, ...big });
  });
});

describe("fitAreaTo", () => {
  it("grows an area to hold its workspaces inside the padding, and never shrinks it", () => {
    const a = area({ h: 100 });
    const p = { x: AREA_PAD, y: AREA_HEADER, w: 400, h: 304 };
    const grown = fitAreaTo(a, [p]);
    expect(grown.h).toBe(AREA_HEADER + 304 + AREA_PAD);
    expect(grown.w).toBe(a.w);
    expect(fitAreaTo(grown, [{ ...p, h: 10 }])).toBe(grown);
  });
});

describe("fitView", () => {
  it("shows every rectangle, centred, inside the padding", () => {
    const rects = [
      { x: 0, y: 0, w: 1000, h: 800 },
      { x: 3000, y: 2000, w: 1000, h: 800 },
    ];
    const cam = fitView(rects, { w: 1600, h: 1000 }, { padding: 40 });
    const screen = (x: number, y: number) => [(x - cam.x) * cam.zoom, (y - cam.y) * cam.zoom];
    const [x0, y0] = screen(0, 0);
    const [x1, y1] = screen(4000, 2800);
    expect(Math.min(x0, y0)).toBeGreaterThanOrEqual(40 - 1e-6);
    expect(x1).toBeLessThanOrEqual(1600 - 40 + 1e-6);
    expect(y1).toBeLessThanOrEqual(1000 - 40 + 1e-6);
    // centred: the same margin either side of the axis that doesn't decide the zoom
    expect(x0).toBeCloseTo(1600 - x1);
  });

  it("doesn't zoom past 100% for something small, nor out past the floor for something huge", () => {
    expect(fitView([{ x: 0, y: 0, w: 100, h: 100 }], { w: 1600, h: 1000 }).zoom).toBe(1);
    expect(fitView([{ x: 0, y: 0, w: 1e7, h: 100 }], { w: 1600, h: 1000 }, { minZoom: 0.1 }).zoom).toBe(0.1);
  });

  it("starts at the origin, at 100%, with nothing to show", () => {
    expect(fitView([], { w: 1600, h: 1000 })).toEqual({ x: 0, y: 0, zoom: 1 });
  });
});

describe("a session's place", () => {
  it("names stacks the way the grid named its workspace cells", () => {
    for (const g of [null, "5101", "5101/api", "ungrouped/x", "/x", "5101/", "5101/ api "]) {
      const stack = stackKeyOf({ taskGroup: g });
      expect(stack ? `ws:${stack}` : "s").toBe(cellKeyFor("s", g));
    }
    expect(areaKeyOf({ taskGroup: "5101/api" })).toBe("5101");
    expect(areaKeyOf({ taskGroup: null })).toBe("ungrouped");
  });
});

// ---- patches ---------------------------------------------------------------------------

const ghost = (over: Partial<Ghost> = {}): Ghost => ({
  title: "closed",
  agent: "claude",
  cwd: "/r",
  repoPath: "/r",
  placement: { x: 0, y: 0, w: 100, h: 100 },
  group: "5101",
  closedAt: "2026-11-01T00:00:00.000Z",
  ...over,
});
const base = (): Landscape => ({
  ...emptyLandscape(),
  workspaces: { a: { x: 0, y: 0, w: 100, h: 100 } },
  areas: { "5101": { x: 0, y: 0, w: 500, h: 400, repos: [{ path: "/r", base: "dev" }] } },
  stacks: { "5101/api": { active: "b", placement: { x: 200, y: 0, w: 100, h: 100 } } },
});
const patched = (l: Landscape, p: unknown) => applyPatch(l, parsePatch(p));

describe("patches", () => {
  it("replace a placement whole, add one, and remove one with null", () => {
    const l = patched(base(), { workspaces: { a: { x: 8, y: 16, w: 200, h: 120 }, c: { x: 400, y: 0, w: 100, h: 100 } } });
    expect(l.workspaces).toEqual({ a: { x: 8, y: 16, w: 200, h: 120 }, c: { x: 400, y: 0, w: 100, h: 100 } });
    expect(patched(l, { workspaces: { a: null } }).workspaces).toEqual({ c: { x: 400, y: 0, w: 100, h: 100 } });
  });

  it("merge an area field by field: collapsing it keeps its rectangle and repos", () => {
    const l = patched(base(), { areas: { "5101": { collapsed: true } } });
    expect(l.areas["5101"]).toEqual({ x: 0, y: 0, w: 500, h: 400, repos: [{ path: "/r", base: "dev" }], collapsed: true });
    const moved = patched(l, { areas: { "5101": { x: 64 } } });
    expect(moved.areas["5101"]).toMatchObject({ x: 64, collapsed: true, repos: [{ path: "/r", base: "dev" }] });
  });

  it("merge a stack: switching its front tab keeps its placement", () => {
    expect(patched(base(), { stacks: { "5101/api": { active: "c" } } }).stacks["5101/api"]).toEqual({ active: "c", placement: { x: 200, y: 0, w: 100, h: 100 } });
  });

  it("add a whole new area or stack", () => {
    const l = patched(base(), { areas: { "5102": { x: 600, y: 0, w: 400, h: 300, repos: [] } }, stacks: { "5102/x": { active: "z", placement: { x: 640, y: 48, w: 100, h: 100 } } } });
    expect(Object.keys(l.areas)).toEqual(["5101", "5102"]);
    expect(l.stacks["5102/x"].active).toBe("z");
  });

  it("take ids the landscape doesn't have: a placement for a session it hasn't seen, and removing what isn't there", () => {
    const l = patched(base(), { workspaces: { "r~0f1e2d3c4b5a~n7": { x: 0, y: 200, w: 100, h: 100 }, gone: null }, areas: { nope: null }, stacks: { "x/y": null }, ghosts: { g: null } });
    expect(Object.keys(l.workspaces)).toEqual(["a", "r~0f1e2d3c4b5a~n7"]);
    expect(Object.keys(l.areas)).toEqual(["5101"]);
  });

  it("refuse a change to an area or stack that isn't there unless it comes whole, saying so", () => {
    const l = base();
    expect(() => patched(l, { areas: { "5102": { collapsed: true } } })).toThrow(/areas\["5102"\] isn't on the landscape, so the patch has to give all of it \(areas\["5102"\]\.x is missing\)/);
    expect(() => patched(l, { stacks: { "5102/x": { active: "z" } } })).toThrow(/placement is missing/);
    expect(l).toEqual(base());
  });

  it("refuse a change that leaves an entry wrong, changing nothing", () => {
    const l = base();
    expect(() => patched(l, { areas: { "5101": { w: 0 } } })).toThrow(/areas\["5101"\]\.w is not above 0/);
    expect(() => patched(l, { areas: { "5101": { repos: [{ path: "/r", base: null }, { path: "/r", base: "main" }] } } })).toThrow(/lists \/r twice/);
    expect(() => patched(l, { stacks: { "5101/api": { active: "" } } })).toThrow(/active is empty/);
    expect(l).toEqual(base());
  });

  it("never change the landscape they're applied to", () => {
    const l = base();
    const copy = JSON.parse(JSON.stringify(l));
    patched(l, { workspaces: { a: null }, areas: { "5101": { locked: true } }, ghosts: { g: ghost() }, tourDone: true });
    expect(l).toEqual(copy);
  });

  it("add and remove ghosts, and set or clear the migration and tour marks", () => {
    let l = patched(base(), { ghosts: { g: ghost({ conversation: { agent: "codex", id: "c1" }, worktreeRemoved: true }) }, migratedAt: "2026-11-02T00:00:00.000Z", tourDone: true });
    expect(l.ghosts.g.conversation).toEqual({ agent: "codex", id: "c1" });
    expect(l).toMatchObject({ migratedAt: "2026-11-02T00:00:00.000Z", tourDone: true });
    l = patched(l, { ghosts: { g: null }, migratedAt: null });
    expect(l.ghosts).toEqual({});
    expect("migratedAt" in l).toBe(false);
  });

  it("apply in order, so later ones win and earlier ones to other entries stay", () => {
    let l = base();
    for (const p of [{ workspaces: { a: { x: 8, y: 0, w: 100, h: 100 } } }, { areas: { "5101": { locked: true } } }, { workspaces: { a: { x: 16, y: 0, w: 100, h: 100 } } }]) l = patched(l, p);
    expect(l.workspaces.a.x).toBe(16);
    expect(l.areas["5101"].locked).toBe(true);
  });

  it("refuse what isn't a patch, naming the field and why", () => {
    const refused: [unknown, RegExp][] = [
      [null, /the patch is not an object/],
      [[], /the patch is not an object/],
      [{ wires: {} }, /the patch has a field this version doesn't know \(wires\)/],
      [{ workspaces: [] }, /workspaces is not an object/],
      [{ workspaces: { a: { x: "1", y: 0, w: 1, h: 1 } } }, /workspaces\["a"\]\.x is not a number/],
      [{ workspaces: { a: { x: NaN, y: 0, w: 1, h: 1 } } }, /x is not a number/],
      [{ workspaces: { a: { x: Infinity, y: 0, w: 1, h: 1 } } }, /x is not a number/],
      [{ workspaces: { a: { x: 0, y: 0, w: 0, h: 1 } } }, /w is not above 0/],
      [{ workspaces: { a: { x: 0, y: 0, w: 1 } } }, /workspaces\["a"\]\.h is missing/],
      [{ workspaces: { a: { x: 0, y: 0, w: 1, h: 1, z: 3 } } }, /workspaces\["a"\] has a field this version doesn't know \(z\)/],
      [{ workspaces: { "": { x: 0, y: 0, w: 1, h: 1 } } }, /key that can't be used/],
      [{ areas: { "5101": { collapsed: "yes" } } }, /areas\["5101"\]\.collapsed is not true or false/],
      [{ areas: { "5101": { colour: "red" } } }, /areas\["5101"\] has a field this version doesn't know \(colour\)/],
      [{ areas: { "5101": { repos: "/r" } } }, /repos is not a list/],
      [{ areas: { "5101": { repos: [{ path: "/r" }] } } }, /repos\[0\]\.base is missing/],
      [{ stacks: { "5101/api": { placement: { x: 0 } } } }, /stacks\["5101\/api"\]\.placement\.y is missing/],
      [{ ghosts: { g: { ...ghost(), agent: "gpt" } } }, /ghosts\["g"\]\.agent is not claude, codex or terminal/],
      [{ ghosts: { g: { ...ghost(), conversation: { agent: "claude" } } } }, /conversation\.id is missing/],
      [{ tourDone: "yes" }, /tourDone is not true or false/],
      [{ migratedAt: 5 }, /migratedAt is not a string/],
    ];
    for (const [p, why] of refused) {
      expect(() => parsePatch(p), JSON.stringify(p)).toThrow(LandscapeShapeError);
      expect(() => parsePatch(p), JSON.stringify(p)).toThrow(why);
    }
  });

  it("check what a typed caller hands applyPatch too, not only what came over IPC", () => {
    expect(() => applyPatch(base(), { workspaces: { a: { x: 0, y: 0, w: -1, h: 1 } } })).toThrow(/w is not above 0/);
    expect(() => applyPatch(base(), { areas: { "5101/api": { collapsed: true } } })).toThrow(/sub-group/);
  });

  it("read an undefined entry or field as no change, whether parsed first (main) or applied directly (a window)", () => {
    const l = patched(base(), { areas: { "5101": { collapsed: true } } });
    const p = { workspaces: { a: undefined }, areas: { "5101": { collapsed: undefined, x: undefined } }, stacks: { "5101/api": { active: undefined } } } as never;
    expect(applyPatch(l, p)).toEqual(l);
    expect(applyPatch(l, parsePatch(p))).toEqual(l);
    expect(parsePatch(p)).toEqual({ workspaces: {}, areas: { "5101": {} }, stacks: { "5101/api": {} } });
    // a new area's undefined fields are left out of it
    expect(applyPatch(l, { areas: { "5102": { x: 0, y: 0, w: 1, h: 1, repos: [], locked: undefined } } }).areas["5102"]).toEqual({ x: 0, y: 0, w: 1, h: 1, repos: [] });
  });

  it("refuse positions and sizes no layout has: beyond ±1e7, or over 1e5", () => {
    const at = (r: object) => () => parsePatch({ workspaces: { a: { x: 0, y: 0, w: 1, h: 1, ...r } } });
    expect(at({ x: MAX_COORD, y: -MAX_COORD, w: MAX_EXTENT, h: MAX_EXTENT })).not.toThrow();
    expect(at({ x: MAX_COORD + 1 })).toThrow(/x is beyond ±10000000/);
    expect(at({ y: -1e308 })).toThrow(/y is beyond/);
    expect(at({ w: MAX_EXTENT + 1 })).toThrow(/w is over 100000/);
    expect(at({ h: 1e308 })).toThrow(/h is over/);
    expect(() => parsePatch({ areas: { "5101": { w: 2e5 } } })).toThrow(/areas\["5101"\]\.w is over/);
  });

  it("refuse an area key that isn't a top-level group, a stack key that isn't top/sub, and an empty base", () => {
    expect(() => parsePatch({ areas: { "5101/api": null } })).toThrow(/areas has a key that has a sub-group in it \("5101\/api"\)/);
    expect(() => parsePatch({ areas: { ungrouped: null } })).toThrow(/is ungrouped, which is loose, not an area/);
    for (const k of ["5101", "/api", "5101/", "5101/ api", "ungrouped"]) expect(() => parsePatch({ stacks: { [k]: null } }), k).toThrow(/stacks has a key that isn't a "group\/sub-group"/);
    for (const k of ["5101/api", "ungrouped/x", "5101/api/v2"]) expect(() => parsePatch({ stacks: { [k]: null } }), k).not.toThrow();
    expect(() => parsePatch({ areas: { "5101": { repos: [{ path: "/r", base: "" }] } } })).toThrow(/repos\[0\]\.base is empty/);
    expect(parsePatch({ areas: { "5101": { repos: [{ path: "/r", base: null }] } } }).areas!["5101"]!.repos).toEqual([{ path: "/r", base: null }]);
  });

  it("set an area's chosen colour, any of the ACCENT_COUNT, keeping the rest of it, and take it away with null", () => {
    for (let n = 0; n < ACCENT_COUNT; n++) expect(patched(base(), { areas: { "5101": { accent: n } } }).areas["5101"]).toEqual({ ...base().areas["5101"], accent: n });
    const red = patched(base(), { areas: { "5101": { accent: 6, collapsed: true } } });
    const back = patched(red, { areas: { "5101": { accent: null } } });
    expect(back.areas["5101"]).toEqual({ ...base().areas["5101"], collapsed: true });
    expect(back.areas["5101"]).not.toHaveProperty("accent");
    // as a window applies it straight, and on an area with none chosen, where it changes nothing
    expect(applyPatch(red, { areas: { "5101": { accent: null } } })).toEqual(back);
    expect(patched(base(), { areas: { "5101": { accent: null } } })).toEqual(base());
    // a new area comes whole, its colour with it or not
    expect(patched(base(), { areas: { "5102": { x: 600, y: 0, w: 400, h: 300, repos: [], accent: 9 } } }).areas["5102"].accent).toBe(9);
    expect(patched(base(), { areas: { "5102": { x: 600, y: 0, w: 400, h: 300, repos: [], accent: null } } }).areas["5102"]).toEqual({ x: 600, y: 0, w: 400, h: 300, repos: [] });
  });

  it("refuse a colour that isn't one of the ACCENT_COUNT, from another process or a window alike", () => {
    for (const bad of [-1, ACCENT_COUNT, 2.5, NaN, "3", true]) {
      expect(() => parsePatch({ areas: { "5101": { accent: bad } } }), String(bad)).toThrow(/areas\["5101"\]\.accent is not a whole number from 0 to 9/);
      expect(() => applyPatch(base(), { areas: { "5101": { accent: bad as number } } }), String(bad)).toThrow(LandscapeShapeError);
    }
  });

  it("take nulls away only where they mean that: a stack's front tab can't be cleared to nothing", () => {
    expect(() => parsePatch({ stacks: { "5101/api": { active: null } } })).toThrow(/active is not a string/);
    expect(() => applyPatch(base(), { stacks: { "5101/api": { active: null as unknown as string } } })).toThrow(/active is missing/);
  });
});

describe("records keyed by ids and groups", () => {
  const NAMES = ["constructor", "toString", "valueOf", "hasOwnProperty", "__proto__"];

  it("take a group or session named like an Object.prototype member as an entry of its own, never its prototype's", () => {
    for (const k of NAMES) {
      const raw = JSON.parse(`{"workspaces":{${JSON.stringify(k)}:{"x":0,"y":0,"w":8,"h":8}},"areas":{${JSON.stringify(k)}:{"x":0,"y":0,"w":8,"h":8,"repos":[]}},"stacks":{${JSON.stringify(`${k}/${k}`)}:{"active":${JSON.stringify(k)},"placement":{"x":0,"y":0,"w":8,"h":8}}},"ghosts":{${JSON.stringify(k)}:${JSON.stringify(ghost({ group: k }))}}}`);
      const l = applyPatch(emptyLandscape(), parsePatch(raw));
      for (const r of [l.workspaces, l.areas, l.stacks, l.ghosts]) {
        expect(Object.getPrototypeOf(r), k).toBe(Object.prototype);
        expect(Object.keys(r), k).toHaveLength(1);
      }
      expect(own(l.workspaces, k), k).toEqual({ x: 0, y: 0, w: 8, h: 8 });
      expect(own(l.areas, k)?.repos, k).toEqual([]);
      expect(own(l.stacks, `${k}/${k}`)?.active, k).toBe(k);
      // stored and read back, over IPC and from disk alike
      expect(parseLandscape(JSON.parse(JSON.stringify(l))), k).toEqual(l);
      expect(parseLandscape(structuredClone(l)), k).toEqual(l);
      // a partial change merges into its entry; one to a missing entry of that name has to come whole
      expect(own(applyPatch(l, { areas: JSON.parse(`{${JSON.stringify(k)}:{"locked":true}}`) }).areas, k)?.locked, k).toBe(true);
      expect(() => applyPatch(emptyLandscape(), { areas: JSON.parse(`{${JSON.stringify(k)}:{"locked":true}}`) }), k).toThrow(/isn't on the landscape/);
      expect(Object.keys(applyPatch(l, { workspaces: JSON.parse(`{${JSON.stringify(k)}:null}`) }).workspaces), k).toEqual([]);
    }
  });

  it("read nothing for a name the record doesn't hold, whatever Object.prototype has under it", () => {
    const l = emptyLandscape();
    for (const k of NAMES) {
      expect(own(l.workspaces, k), k).toBeUndefined();
      expect(own(l.areas, k), k).toBeUndefined();
    }
  });

  it("set an entry named __proto__ without touching the record's prototype", () => {
    const r: Record<string, number> = {};
    put(r, "__proto__", 1);
    expect([Object.getPrototypeOf(r), Object.keys(r), JSON.stringify(r)]).toEqual([Object.prototype, ["__proto__"], '{"__proto__":1}']);
  });
});

describe("sameLandscape", () => {
  it("compares what landscapes hold, not the order their entries were made in", () => {
    const a = base();
    const b = { ...base(), stacks: base().stacks, areas: { "5101": { repos: [{ base: "dev", path: "/r" }], h: 400, w: 500, y: 0, x: 0 } }, workspaces: base().workspaces };
    expect(sameLandscape(a, b)).toBe(true);
    expect(sameLandscape(a, patched(a, { areas: { "5101": { collapsed: false } } }))).toBe(false);
    expect(sameLandscape(a, patched(a, { areas: { "5101": { repos: [{ path: "/r", base: "main" }] } } }))).toBe(false);
    expect(sameLandscape(a, patched(a, { workspaces: { gone: null }, areas: { "5101": { x: 0 } } }))).toBe(true);
  });
});

describe("a stored landscape", () => {
  it("reads back what was written", () => {
    const l = patched(base(), { ghosts: { g: ghost({ branch: "b", summary: "s" }) }, migratedAt: "2026-11-02T00:00:00.000Z", tourDone: false });
    expect(parseLandscape(JSON.parse(JSON.stringify(l)))).toEqual(l);
  });

  it("is refused whole, naming the first field that's wrong", () => {
    expect(() => parseLandscape(null)).toThrow(/the landscape is not an object/);
    expect(() => parseLandscape({ ...base(), v: 5 })).toThrow(/^v is 5, not 4$/);
    expect(() => parseLandscape({ ...base(), areas: { "5101": { x: 0, y: 0, w: 1, h: 1 } } })).toThrow(/areas\["5101"\]\.repos is missing/);
    expect(() => parseLandscape({ v: 1, workspaces: {}, areas: {}, stacks: {} })).toThrow(/ghosts is missing/);
    expect(() => parseLandscape({ v: 2, workspaces: {}, areas: {}, stacks: {}, ghosts: {} })).toThrow(/tools is missing/);
  });

  it("is refused with a field this version doesn't know, rather than losing it on the next save", () => {
    expect(() => parseLandscape({ ...base(), v: 2, wires: {} })).toThrow(/the landscape has a field this version doesn't know \(wires\)/);
    expect(() => parseLandscape({ ...base(), areas: { "5101": { ...base().areas["5101"], budget: 5 } } })).toThrow(/budget/);
  });

  it("is refused with keys a window couldn't have written", () => {
    expect(() => parseLandscape({ ...base(), areas: { ungrouped: base().areas["5101"] } })).toThrow(/ungrouped/);
    expect(() => parseLandscape({ ...base(), stacks: { api: base().stacks["5101/api"] } })).toThrow(/group\/sub-group/);
  });

  it("keeps an area's chosen colour", () => {
    const l = patched(base(), { areas: { "5101": { accent: 7 } } });
    expect(parseLandscape(JSON.parse(JSON.stringify(l)))).toEqual(l);
  });

  it("drops an area's colour that isn't one, saying so, and reads the rest: the area takes its automatic colour", () => {
    for (const bad of [10, -1, 1.5, "2", null, true]) {
      const said: string[] = [];
      const stored = { ...base(), areas: { "5101": { ...base().areas["5101"], accent: bad, collapsed: true }, "5102": { x: 600, y: 0, w: 400, h: 300, repos: [], accent: 3 } } };
      const l = parseLandscape(JSON.parse(JSON.stringify(stored)), (m) => said.push(m));
      expect(l.areas["5101"], String(bad)).toEqual({ ...base().areas["5101"], collapsed: true });
      expect(l.areas["5102"].accent).toBe(3);
      expect(said, String(bad)).toEqual([`landscape.json's areas["5101"].accent is not a whole number from 0 to 9 (${JSON.stringify(bad)}): it's dropped, and the area takes its automatic colour`]);
    }
  });

  it("drops a bad colour from an area named like an Object.prototype member as its own entry", () => {
    const said: string[] = [];
    const l = parseLandscape(JSON.parse(`{"v":${LANDSCAPE_VERSION},"workspaces":{},"areas":{"__proto__":{"x":0,"y":0,"w":10,"h":10,"repos":[],"accent":99}},"stacks":{},"ghosts":{},"tools":{},"cards":{}}`), (m) => said.push(m));
    expect(Object.getPrototypeOf(l.areas)).toBe(Object.prototype);
    expect(own(l.areas, "__proto__")).toEqual({ x: 0, y: 0, w: 10, h: 10, repos: [] });
    expect(said).toHaveLength(1);
  });

  it("is still refused whole for anything else wrong with an area that has a bad colour", () => {
    expect(() => parseLandscape({ ...base(), areas: { "5101": { x: 0, y: 0, w: 1, h: 1, accent: 99 } } }, () => {})).toThrow(/areas\["5101"\]\.repos is missing/);
  });

  it("reads a version 3 file as one with no colour chosen, and refuses one holding a colour, which version 3 never had", () => {
    const v3 = { ...base(), v: 3, wires: { wv: 1, links: {}, notes: {} } };
    expect(parseLandscape(JSON.parse(JSON.stringify(v3)))).toEqual(base());
    expect(() => parseLandscape({ ...v3, areas: { "5101": { ...base().areas["5101"], accent: 2 } } })).toThrow(/areas\["5101"\] has a field this version doesn't know \(accent\)/);
  });

  it("refuses a version 2 or 3 file holding a Pipeline window, which neither version had", () => {
    for (const v of [2, 3]) {
      const old = { ...base(), v, tools: { w: { tool: "pipeline", docked: true } } };
      expect(() => parseLandscape(old), String(v)).toThrow(/tools\["w"\]\.tool is not one of files, changes, search, run, artifacts, chat/);
    }
    expect(parseLandscape({ ...base(), tools: { w: { tool: "pipeline", docked: true } } }).tools.w).toEqual({ tool: "pipeline", docked: true });
  });
});

describe("what landscape.json's written format can't hold", () => {
  const placed = { tool: "pipeline" as const, docked: false, area: "5101", placement: { x: 10, y: 60, w: 400, h: 300 } };
  const additions = (tools: unknown) => ({ v: ADDITIONS_VERSION, areas: {}, tools });

  it("is split off as it's saved, and what's left is checked as the written format, so a field added to the model and not split off throws", () => {
    const l: Landscape = { ...base(), areas: { "5101": { ...base().areas["5101"], accent: 4 } }, tools: { d: { tool: "files", docked: true }, p: placed } };
    const { landscape, additions: a } = storedLandscape(l);
    expect(landscape).toEqual({ ...base(), v: LANDSCAPE_WRITTEN_VERSION, tools: { d: { tool: "files", docked: true } } });
    expect(a).toEqual({ v: 1, areas: { "5101": { accent: 4 } }, tools: { p: { window: placed, areaAt: { x: 0, y: 0, w: 500, h: 400 } } } });
    expect(() => storedLandscape({ ...l, areas: { "5101": { ...l.areas["5101"], pattern: "dots" } as Area } })).toThrow(/has a field this version doesn't know \(pattern\)/);
  });

  it("is read strictly: a window landscape.json holds, a corner for a window with no place, or a field it doesn't know is refused", () => {
    const warn = () => {};
    expect(parseAdditions(additions({ p: { window: placed, before: "d", areaAt: { x: 0, y: 0, w: 2000, h: 1000 } } }), warn).tools.p.window).toEqual(placed);
    expect(() => parseAdditions(additions({ p: { window: { tool: "chat", docked: true } } }), warn)).toThrow(/tools\["p"\]\.window\.tool is chat, which landscape\.json holds/);
    expect(() => parseAdditions(additions({ p: { window: { tool: "pipeline", docked: true }, areaAt: { x: 0, y: 0, w: 1, h: 1 } } }), warn)).toThrow(/areaAt is only for a placed window with a place/);
    expect(() => parseAdditions(additions({ p: { window: placed, colour: 1 } }), warn)).toThrow(/doesn't know \(colour\)/);
    expect(() => parseAdditions({ v: 1, areas: {} }, warn)).toThrow(/tools is missing/);
    expect(() => parseAdditions({ v: 1, areas: { "a/b": {} }, tools: {} }, warn)).toThrow(/has a sub-group in it/);
  });
});

/**
 * The stored format, version by version. A field added, removed or made
 * required changes what an older Mockingbird can read, so it needs a new
 * version and its format pinned here; the old ones stay as they were, each still read.
 */
const FORMATS: Record<number, typeof LANDSCAPE_FORMAT> = {
  1: {
    landscape: { fields: ["areas", "ghosts", "migratedAt", "stacks", "tourDone", "v", "workspaces"], required: ["areas", "ghosts", "stacks", "v", "workspaces"] },
    placement: { fields: ["h", "w", "x", "y"], required: ["h", "w", "x", "y"] },
    area: { fields: ["autoCreate", "collapsed", "h", "locked", "repos", "w", "x", "y"], required: ["h", "repos", "w", "x", "y"] },
    repo: { fields: ["base", "path"], required: ["base", "path"] },
    stack: { fields: ["active", "placement"], required: ["active", "placement"] },
    ghost: {
      fields: ["agent", "branch", "closedAt", "conversation", "cwd", "group", "placement", "repoPath", "summary", "ticketId", "title", "worktreeRemoved"],
      required: ["agent", "closedAt", "cwd", "group", "placement", "repoPath", "title"],
    },
    conversation: { fields: ["agent", "id"], required: ["agent", "id"] },
  },
  2: {
    landscape: { fields: ["areas", "cards", "ghosts", "migratedAt", "stacks", "tools", "tourDone", "v", "workspaces"], required: ["areas", "cards", "ghosts", "stacks", "tools", "v", "workspaces"] },
    placement: { fields: ["h", "w", "x", "y"], required: ["h", "w", "x", "y"] },
    area: { fields: ["autoCreate", "collapsed", "h", "locked", "repos", "w", "x", "y"], required: ["h", "repos", "w", "x", "y"] },
    repo: { fields: ["base", "path"], required: ["base", "path"] },
    stack: { fields: ["active", "placement"], required: ["active", "placement"] },
    ghost: {
      fields: ["agent", "branch", "closedAt", "conversation", "cwd", "group", "placement", "repoPath", "summary", "ticketId", "title", "worktreeRemoved"],
      required: ["agent", "closedAt", "cwd", "group", "placement", "repoPath", "title"],
    },
    conversation: { fields: ["agent", "id"], required: ["agent", "id"] },
    tool: { fields: ["area", "docked", "placement", "session", "tool"], required: ["docked", "tool"] },
    card: { fields: ["area", "artifact", "placement", "shelf"], required: ["area", "artifact", "shelf"] },
  },
  // `wires` is one field here: its inside is WIRE_FORMAT's, pinned under `wv` (test/wires.test.ts)
  3: {
    landscape: { fields: ["areas", "cards", "ghosts", "migratedAt", "stacks", "tools", "tourDone", "v", "wires", "workspaces"], required: ["areas", "cards", "ghosts", "stacks", "tools", "v", "workspaces"] },
    placement: { fields: ["h", "w", "x", "y"], required: ["h", "w", "x", "y"] },
    area: { fields: ["autoCreate", "collapsed", "h", "locked", "repos", "w", "x", "y"], required: ["h", "repos", "w", "x", "y"] },
    repo: { fields: ["base", "path"], required: ["base", "path"] },
    stack: { fields: ["active", "placement"], required: ["active", "placement"] },
    ghost: {
      fields: ["agent", "branch", "closedAt", "conversation", "cwd", "group", "placement", "repoPath", "summary", "ticketId", "title", "worktreeRemoved"],
      required: ["agent", "closedAt", "cwd", "group", "placement", "repoPath", "title"],
    },
    conversation: { fields: ["agent", "id"], required: ["agent", "id"] },
    tool: { fields: ["area", "docked", "placement", "session", "tool"], required: ["docked", "tool"] },
    card: { fields: ["area", "artifact", "placement", "shelf"], required: ["area", "artifact", "shelf"] },
  },
  // an area's chosen colour (`accent`), written by 1.9.0's first build only: read, never written
  4: {
    landscape: { fields: ["areas", "cards", "ghosts", "migratedAt", "stacks", "tools", "tourDone", "v", "wires", "workspaces"], required: ["areas", "cards", "ghosts", "stacks", "tools", "v", "workspaces"] },
    placement: { fields: ["h", "w", "x", "y"], required: ["h", "w", "x", "y"] },
    area: { fields: ["accent", "autoCreate", "collapsed", "h", "locked", "repos", "w", "x", "y"], required: ["h", "repos", "w", "x", "y"] },
    repo: { fields: ["base", "path"], required: ["base", "path"] },
    stack: { fields: ["active", "placement"], required: ["active", "placement"] },
    ghost: {
      fields: ["agent", "branch", "closedAt", "conversation", "cwd", "group", "placement", "repoPath", "summary", "ticketId", "title", "worktreeRemoved"],
      required: ["agent", "closedAt", "cwd", "group", "placement", "repoPath", "title"],
    },
    conversation: { fields: ["agent", "id"], required: ["agent", "id"] },
    tool: { fields: ["area", "docked", "placement", "session", "tool"], required: ["docked", "tool"] },
    card: { fields: ["area", "artifact", "placement", "shelf"], required: ["area", "artifact", "shelf"] },
  },
};

/**
 * landscape-additions.json's format, version by version, as FORMATS pins landscape.json's: what landscape.json's
 * written format can't hold. Its `window` is a tool window, whose fields are FORMATS' `tool`.
 */
const ADDITIONS_FORMATS: Record<number, typeof ADDITIONS_FORMAT> = {
  1: {
    additions: { fields: ["areas", "tools", "v"], required: ["areas", "tools", "v"] },
    area: { fields: ["accent"], required: [] },
    tool: { fields: ["areaAt", "before", "window"], required: ["window"] },
    window: { fields: ["area", "docked", "placement", "session", "tool"], required: ["docked", "tool"] },
    placement: { fields: ["h", "w", "x", "y"], required: ["h", "w", "x", "y"] },
  },
};

describe("the stored format", () => {
  it("writes landscape.json in the format pinned for LANDSCAPE_WRITTEN_VERSION, 1.8's", () => {
    expect(LANDSCAPE_WRITTEN_VERSION).toBe(3);
    expect(
      LANDSCAPE_FORMAT,
      `landscape.json's written format isn't the one pinned for LANDSCAPE_WRITTEN_VERSION ${LANDSCAPE_WRITTEN_VERSION}. Something new goes in landscape-additions.json (ADDITIONS_VERSION raised), so an older Mockingbird still opens landscape.json as its own`
    ).toEqual(FORMATS[LANDSCAPE_WRITTEN_VERSION]);
  });

  it("reads every version up to LANDSCAPE_VERSION in the format pinned for it", () => {
    expect(Object.keys(LANDSCAPE_FORMATS).map(Number)).toEqual(Array.from({ length: LANDSCAPE_VERSION }, (_, i) => i + 1));
    for (const v of Object.keys(FORMATS).map(Number)) {
      expect(LANDSCAPE_FORMATS[v], `landscape.json's version ${v} format isn't the one pinned for it in FORMATS (test/landscape.test.ts): a changed format needs a new version`).toEqual(FORMATS[v]);
    }
  });

  it("keeps landscape-additions.json in the format pinned for ADDITIONS_VERSION", () => {
    expect(
      ADDITIONS_FORMAT,
      `landscape-additions.json's format isn't the one pinned for ADDITIONS_VERSION ${ADDITIONS_VERSION}. A changed format needs ADDITIONS_VERSION raised, so an older Mockingbird leaves the new file alone instead of moving it aside, and the new format pinned under it in ADDITIONS_FORMATS (test/landscape.test.ts)`
    ).toEqual(ADDITIONS_FORMATS[ADDITIONS_VERSION]);
  });
});
