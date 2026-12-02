/**
 * What the landscape draws of its wires (docs/landscape-wires.md, W4a), as pure functions: where each wire's ends are
 * (the tile holding the session, a ghost's card, or a collapsed area's pill), what state it shows, and its curve
 * (Main.dc.html's). WireLayer.tsx draws them and keeps them on their ends as workspaces move.
 */
import { AUTOMATIC_HOPS, DEFAULT_ROUNDS, ROOM_LINE, countedFor, finishPlan, gateInForce, gateOf, isSending, wireEndOf, wireRefusal, wiresInOrder, type Gate, type DroppedWire, type FinishedStep, type GateContext, type MergeView, type Wire, type WireContext, type WireEnd, type WireState, type WireType, type WireVerdict } from "../shared/wires";
import { outsideRoomSandbox } from "../shared/team/livePanes";
import { topOfKey, type PipelinePr, type SessionInfo, type TicketPipeline } from "../shared/types";
import { LOOSE_GROUP, type Rect } from "../shared/landscape";
import { areaShown, type Point, type ResolvedLayout } from "./landscapeModel";
import { titleOf } from "./appModel";

/** Where one end of a wire is drawn. `tab`: the session is a stack's tab that isn't in front, named on the wire. */
export interface WireAnchor {
  kind: "tile" | "ghost" | "pill";
  /** The tile's key, the ghost's, or the area's. */
  key: string;
  rect: Rect;
  tab: string | null;
}

/** How a wire is drawn: its look (styles.css .ls-wire.lk-*), the gate dot, and what's written on it. */
export type WireLook = "idle" | "ready" | "sending" | "sent" | "blocked" | "context" | "tree";
export interface WireLabel {
  text: string;
  tone: "ready" | "blocked" | "plain" | "quiet";
}
export interface WireView {
  id: string;
  type: WireType;
  from: WireAnchor;
  to: WireAnchor;
  look: WireLook;
  arrow: boolean;
  dot: "ready" | "blocked" | null;
  label: WireLabel | null;
  /** Why it's blocked, whole: the label says it short. */
  why: string | null;
  /** The message waiting at its gate for a person's Send (readyPending): what its pill's Send sends, or null. */
  send: string | null;
}

/**
 * Where session `id` is drawn on `layout`: the tile it's a member of (a stack's closed tab included), its ghost, or, in
 * a collapsed area, that area's pill (areaShown). Null when it isn't on the landscape: closed with no place, or unknown.
 */
export function anchorOf(layout: Pick<ResolvedLayout, "tiles" | "ghosts" | "areas">, id: string): WireAnchor | null {
  const pill = (area: string): WireAnchor | null => {
    const a = layout.areas.find((x) => x.key === area && x.rect.collapsed);
    return a ? { kind: "pill", key: a.key, rect: areaShown(a), tab: null } : null;
  };
  for (const [kind, list] of [["tile", layout.tiles], ["ghost", layout.ghosts]] as const) {
    for (const t of list) {
      const s = t.members.find((m) => m.id === id) ?? t.closed?.find((m) => m.id === id);
      if (!s) continue;
      if (t.hidden) return pill(t.area);
      const tabs = t.members.length + (t.closed?.length ?? 0);
      return { kind, key: t.key, rect: t.rect, tab: tabs > 1 && t.front.id !== id ? titleOf(s) : null };
    }
  }
  return null;
}

/** A team room as the window knows it: the area (top-level group) it's shared as. */
export interface WireRoom {
  id: string;
  groupKey: string;
}

/**
 * A session on the landscape as the rules see it (shared/wires.ts' wireEndOf, as main's WireService.context has it), with
 * where it is as this window knows it. Its room is its area's, as main's livePanes has it (groupRoomOf): a closed
 * session has no room tag of its own; without `rooms`, its tag's. Its folder is main's, with symlinks resolved, for a
 * shared worktree wire's ends (WireState.folders), else its own.
 */
function endOf(s: SessionInfo, running: boolean, state: Pick<WireState, "folders">, rooms: readonly WireRoom[] | undefined, placed: boolean): WireEnd {
  const taken = s.room?.takenOver;
  const area = topOfKey(s.taskGroup ?? LOOSE_GROUP);
  return wireEndOf(s, {
    room: !rooms ? (s.room?.roomId ?? null) : s.debrief || taken ? null : (rooms.find((r) => r.groupKey === area)?.id ?? null),
    takenOver: taken ? (taken.back ? `“${titleOf(s)}” was taken back into another session.` : `${taken.byName} continues “${titleOf(s)}” on their laptop.`) : null,
    outsideSandbox: running && !!s.room && !s.room.remote && outsideRoomSandbox(s.shell ? null : (s.agent ?? "claude"), s.room.guards),
    running,
    placed,
    folder: (state.folders && Object.hasOwn(state.folders, s.id) ? state.folders[s.id] : null) ?? s.cwd,
  });
}

/**
 * The rules' view of what's drawn, for gateOf: running sessions are tiles' members, closed ones a stack's closed tabs
 * and ghosts', each named by a wire (or in `also`, the ends of one being made) made into an end. A pr-merged wire's
 * merge view is main's (WireState.merges): the merge watch is main's. Main's view also knows its file's write access
 * and whether team rooms have started; a wire that's blocked only for those draws as its state otherwise is, and main
 * refuses what's tried on it, saying why. A session's take-over is read from its room tag, which a closed one doesn't
 * have. `closed`: closed sessions with no place (the Closed sessions list), which the pipeline strip names and nothing
 * draws; a wire to one is blocked till it's reopened.
 */
export function gateContextOf(
  layout: Pick<ResolvedLayout, "tiles" | "ghosts">,
  state: Pick<WireState, "book" | "merges" | "folders">,
  rooms?: readonly WireRoom[],
  closed: readonly SessionInfo[] = [],
  also: readonly string[] = []
): GateContext | null {
  const book = state.book;
  if (!book) return null;
  const named = new Set([...Object.values(book.links).flatMap((w) => [w.from, w.to]), ...also]);
  const ends = new Map<string, WireEnd>();
  const add = (s: SessionInfo, running: boolean, placed = true) => named.has(s.id) && !ends.has(s.id) && ends.set(s.id, endOf(s, running, state, rooms, placed));
  if (named.size) {
    for (const t of layout.tiles) {
      for (const s of t.members) add(s, true);
      for (const s of t.closed ?? []) add(s, false);
    }
    for (const g of layout.ghosts) for (const s of g.members) add(s, false);
    for (const s of closed) add(s, false, false);
  }
  const ids = new Map(Object.entries(book.links).map(([id, w]) => [w, id]));
  const merges = state.merges ?? {};
  return {
    end: (id) => ends.get(id) ?? null,
    links: book.links,
    notes: book.notes,
    fileRefusal: null,
    mergeView: (w) => {
      const id = ids.get(w);
      return id !== undefined && Object.hasOwn(merges, id) ? merges[id] : null;
    },
  };
}

/** A blocked wire's reason, short enough to sit on it; the whole of it is `why`. */
export function shortWhy(gate: Gate, w: Pick<Wire, "rounds">): string {
  const why = gate.why ?? "blocked";
  if (gate.atLimit && w.rounds) return `at the limit · ${w.rounds.used} of ${w.rounds.limit}`;
  if (gate.unconfirmed) return "may have arrived";
  if (gate.stalled || /hooks aren't reporting/.test(why)) return "hooks not reporting";
  if (/is closed and not on the landscape/.test(why)) return "closed";
  if (why === ROOM_LINE) return "across a room's line";
  if (/team room's sandbox/.test(why)) return "outside its room's sandbox";
  if (/continues “|was taken back/.test(why)) return "taken over";
  // its first clause, a quoted title kept whole: “Spike: streaming” is a terminal: … → “Spike: streaming” is a terminal
  return why.replace(/^((?:“[^”]*”|[^.:“])*)[.:].*$/s, "$1");
}

/**
 * The message wire `w` holds for a person to send, by its gate (gateOf): the pending waiting at a ready gate, or null.
 * Every one-click Send of a waiting message (the waiting card's, the wire's pill, Needs you's, the focus banner's) is
 * offered for this, and sends exactly it (sendPending.ts).
 */
export const readyPending = (w: Pick<Wire, "pending">, gate: Gate): string | null =>
  gate.state === "ready" && gate.pendingId && w.pending?.id === gate.pendingId ? gate.pendingId : null;

/** A message waiting at a wire's gate for a person's Send: the wire, the pending, and its ends (session ids). */
export interface ReadyMessage {
  wire: string;
  pending: string;
  type: WireType;
  from: string;
  to: string;
}

/**
 * The messages waiting for a person's Send on session `id`'s wires (`links`, the book's), each wire's by `sendOf` (its
 * gate's readyPending): those going out of it (its finish readied them), then those coming in for it, each in the order
 * the wires were made. From the book, not from what's drawn: a wire between two tabs of one stack has nowhere to run on
 * the landscape, and what waits on it still waits for you.
 */
export function readyAround(id: string, links: Readonly<Record<string, Wire>>, sendOf: (wire: string, w: Wire) => string | null): { out: ReadyMessage[]; in: ReadyMessage[] } {
  const out: ReadyMessage[] = [];
  const into: ReadyMessage[] = [];
  for (const [wire, w] of wiresInOrder(links)) {
    if (w.from !== id && w.to !== id) continue;
    const pending = sendOf(wire, w);
    if (!pending) continue;
    const m = { wire, pending, type: w.type, from: w.from, to: w.to };
    if (w.from === id) out.push(m);
    else into.push(m);
  }
  return { out, in: into };
}

/** How wire `w`, showing `gate`, is drawn (Inbox.dc.html's states and labels). */
export function lookOf(w: Wire, gate: Gate): Pick<WireView, "look" | "arrow" | "dot" | "label" | "why" | "send"> {
  const arrow = w.type !== "context" && w.type !== "worktree";
  if (gate.state === "blocked") return { look: "blocked", arrow, dot: "blocked", label: { text: shortWhy(gate, w), tone: "blocked" }, why: gate.why ?? null, send: null };
  if (w.type === "context") return { look: "context", arrow, dot: null, label: null, why: null, send: null };
  if (w.type === "worktree") return { look: "tree", arrow, dot: null, label: null, why: null, send: null };
  const round = (n: number) => (w.rounds ? ` · round ${n} of ${w.rounds.limit}` : "");
  const loop = w.rounds && w.rounds.used > 0 ? ({ text: `loop ${w.rounds.used} of ${w.rounds.limit}`, tone: "plain" } as const) : null;
  switch (gate.state) {
    case "ready":
      return { look: "ready", arrow, dot: "ready", label: { text: `Ready${round((w.rounds?.used ?? 0) + 1)}`, tone: "ready" }, why: null, send: readyPending(w, gate) };
    case "sending":
      return { look: "sending", arrow, dot: null, label: { text: "sending…", tone: "quiet" }, why: null, send: null };
    case "sent":
      return { look: "sent", arrow, dot: null, label: gate.placed ? { text: "in its prompt", tone: "quiet" } : loop, why: null, send: null };
    default:
      return { look: "idle", arrow, dot: null, label: loop, why: null, send: null };
  }
}

/**
 * The wires to draw: each whose ends are both on the landscape, in the order they were made. None while the book
 * can't be read (the banner says why). A wire whose ends are drawn as one thing (two tabs of a stack, two workspaces
 * in one collapsed area) has nowhere to run, and isn't drawn.
 */
export function wireViews(state: WireState | null, layout: Pick<ResolvedLayout, "tiles" | "ghosts" | "areas">, rooms?: readonly WireRoom[]): WireView[] {
  if (!state?.book || !Object.keys(state.book.links).length) return [];
  const ctx = gateContextOf(layout, state, rooms);
  if (!ctx) return [];
  return wiresInOrder(state.book.links).flatMap(([id, w]): WireView[] => {
    const from = anchorOf(layout, w.from);
    const to = anchorOf(layout, w.to);
    if (!from || !to || (from.kind === to.kind && from.key === to.key)) return [];
    return [{ id, type: w.type, from, to, ...lookOf(w, gateOf(id, w, ctx)) }];
  });
}

// ---- curves -------------------------------------------------------------------------------

export type Side = "left" | "right" | "top" | "bottom";
/** h: side to side; v: top to bottom; u: under both, for a wire running back to the left (a feedback loop). */
export type Bend = "h" | "v" | "u";
export interface WireCurve {
  d: string;
  from: Point;
  to: Point;
  fromSide: Side;
  toSide: Side;
  /** Halfway along it: the gate dot and the label's place. */
  mid: Point;
  bend: Bend;
  /** Its control points: `d` is from, c1, c2, to. */
  c1: Point;
  c2: Point;
  /** Drawn side by side with others (wireCurves): which set, its place in it from the first, and how many there are. */
  lane?: { set: string; i: number; n: number };
}

const r1 = (n: number) => Math.round(n * 10) / 10;
/** The middle of where two ranges overlap, or null when they don't. */
const shared = (lo1: number, hi1: number, lo2: number, hi2: number): number | null => {
  const lo = Math.max(lo1, lo2);
  const hi = Math.min(hi1, hi2);
  return lo <= hi ? (lo + hi) / 2 : null;
};

/** How far apart, in screen px, wires that would run on one line are drawn: their gate dots (7 px round) side by side. */
export const LANE_PX = 16;
const within = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

/**
 * The curve from box `a` to box `b` (Main.dc.html:67–73): side to side when `b` is beside `a` to the right, top to
 * bottom when it's above or below, and a loop under both when it's to the left, so a wire back doesn't lie on the one
 * forward. Ends face each other where the boxes overlap across the wire, and are each side's middle otherwise. `px`
 * is a screen pixel in landscape px: the end stops 2 of them short of `b`, under its arrow, and a loop drops at least
 * 32 below. `lane` moves it across its run by that many LANE_PX, its ends kept on their boxes, so wires that would lie
 * on one another run side by side (wireCurves). Null when the boxes overlap: there's nowhere to draw it.
 */
export function wireCurve(a: Rect, b: Rect, px = 1, lane = 0): WireCurve | null {
  const ar = a.x + a.w;
  const ab = a.y + a.h;
  const br = b.x + b.w;
  const bb = b.y + b.h;
  const gx = b.x >= ar ? b.x - ar : a.x >= br ? a.x - br : -1;
  const gy = b.y >= ab ? b.y - ab : a.y >= bb ? a.y - bb : -1;
  if (gx < 0 && gy < 0) return null;
  const gap = 2 * px;
  const off = lane * LANE_PX * px;
  let p0: Point, c1: Point, c2: Point, p3: Point;
  let fromSide: Side, toSide: Side, bend: Bend;
  if (gx >= 0 && gx >= gy && b.x >= ar) {
    const y = shared(a.y, ab, b.y, bb);
    const k = gx / 2;
    p0 = { x: ar, y: within((y ?? a.y + a.h / 2) + off, a.y, ab) };
    p3 = { x: b.x - gap, y: within((y ?? b.y + b.h / 2) + off, b.y, bb) };
    c1 = { x: ar + k, y: p0.y };
    c2 = { x: b.x - k, y: p3.y };
    [fromSide, toSide, bend] = ["right", "left", "h"];
  } else if (gx >= 0 && gx >= gy) {
    const low = Math.max(ab, bb) + Math.max(gx / 2, 32 * px) + off;
    // left of the middle, so it leaves apart from a wire down from the middle (Inbox.dc.html: Reviewer's two)
    p0 = { x: within(a.x + (a.w * 2) / 5 + off, a.x, ar), y: ab };
    p3 = { x: within(b.x + (b.w * 3) / 4 + off, b.x, br), y: bb + gap };
    c1 = { x: p0.x, y: low };
    c2 = { x: p3.x, y: low };
    [fromSide, toSide, bend] = ["bottom", "bottom", "u"];
  } else {
    const x = shared(a.x, ar, b.x, br);
    const down = b.y >= ab;
    const k = gy / 2;
    p0 = { x: within((x ?? a.x + a.w / 2) + off, a.x, ar), y: down ? ab : a.y };
    p3 = { x: within((x ?? b.x + b.w / 2) + off, b.x, br), y: down ? b.y - gap : bb + gap };
    c1 = { x: p0.x, y: down ? ab + k : a.y - k };
    c2 = { x: p3.x, y: down ? b.y - k : bb + k };
    [fromSide, toSide, bend] = down ? ["bottom", "top", "v"] : ["top", "bottom", "v"];
  }
  const mid = { x: (p0.x + 3 * c1.x + 3 * c2.x + p3.x) / 8, y: (p0.y + 3 * c1.y + 3 * c2.y + p3.y) / 8 };
  const d = `M${r1(p0.x)} ${r1(p0.y)} C${r1(c1.x)} ${r1(c1.y)}, ${r1(c2.x)} ${r1(c2.y)}, ${r1(p3.x)} ${r1(p3.y)}`;
  return { d, from: p0, to: p3, fromSide, toSide, mid, bend, c1, c2 };
}

/** One wire to draw: what its ends are drawn as (an anchor's kind and key, `endKey`) and their boxes. */
export interface WireRun {
  id: string;
  from: string;
  to: string;
  a: Rect;
  b: Rect;
}
/** What a wire's end is drawn as, for telling which wires run between the same two things. */
export const endKey = (a: Pick<WireAnchor, "kind" | "key">): string => `${a.kind}:${a.key}`;

/**
 * Each wire's curve (wireCurve), wires that would lie on one another drawn side by side: those between the same two
 * things one way (side to side, or a loop back), or either way top to bottom, where a wire down and one back up take
 * one line. Each such set is spread about that line, a LANE_PX apart, in the order given.
 */
export function wireCurves(runs: readonly WireRun[], px = 1): Map<string, WireCurve | null> {
  const out = new Map<string, WireCurve | null>();
  const sets = new Map<string, WireRun[]>();
  for (const r of runs) {
    const c = wireCurve(r.a, r.b, px);
    out.set(r.id, c);
    if (!c) continue;
    const k = c.bend === "v" ? [r.from, r.to].sort().join("\n") : `${r.from}\n${r.to}`;
    sets.set(k, [...(sets.get(k) ?? []), r]);
  }
  for (const [k, set] of sets)
    if (set.length > 1)
      set.forEach((r, i) => {
        const c = wireCurve(r.a, r.b, px, i - (set.length - 1) / 2);
        out.set(r.id, c && { ...c, lane: { set: k, i, n: set.length } });
      });
  return out;
}

/** The point `t` of the way along curve `c` by its parameter: `from` at 0, `mid` at ½, `to` at 1. */
export function curveAt(c: Pick<WireCurve, "from" | "c1" | "c2" | "to">, t: number): Point {
  const u = 1 - t;
  return {
    x: u * u * u * c.from.x + 3 * u * u * t * c.c1.x + 3 * u * t * t * c.c2.x + t * t * t * c.to.x,
    y: u * u * u * c.from.y + 3 * u * u * t * c.c1.y + 3 * u * t * t * c.c2.y + t * t * t * c.to.y,
  };
}

/**
 * Where a wire's gate dot goes (W4a review): the point of its curve nearest its middle, searched outward along it,
 * clear of every box in `keepOff` (areas' headers, names and pills, ghosts, workspaces), whose controls a dot over them
 * would take the click from. `clear` when the whole dot, `r` round, misses them; `tight` when only its centre does (a
 * narrow gap zoomed out), where it doesn't take the pointer, so what it overlaps still does; `under` when no point of
 * the curve's middle 90% is clear, as for a wire running wholly beneath them, where it's drawn under them too (hidden).
 */
export function dotPlace(c: Pick<WireCurve, "from" | "c1" | "c2" | "to" | "mid">, r: number, keepOff: readonly Rect[]): { at: Point; fit: "clear" | "tight" | "under" } {
  const misses = (p: Point, m: number) => keepOff.every((k) => p.x + m <= k.x || p.x - m >= k.x + k.w || p.y + m <= k.y || p.y - m >= k.y + k.h);
  const along = [0.5, ...Array.from({ length: 36 }, (_, i) => [0.5 + (i + 1) / 80, 0.5 - (i + 1) / 80]).flat()];
  const at = (t: number) => (t === 0.5 ? c.mid : curveAt(c, t));
  for (const m of [r, 0]) {
    const t = along.find((x) => misses(at(x), m));
    if (t !== undefined) return { at: at(t), fit: m ? "clear" : "tight" };
  }
  return { at: c.mid, fit: "under" };
}

/** Which way a wire's label hangs from its dot. */
export type Hang = "above" | "below" | "left" | "right";
/** A label alone hangs above a side-to-side run, right of a top-to-bottom one, and under a loop. */
const HANG: Record<Bend, Hang> = { h: "above", v: "right", u: "below" };
/** In a lane set, the first half hang to the first side and the rest to the second: each to its own outer side. */
const OUTER: Record<Bend, [Hang, Hang]> = { h: ["above", "below"], v: ["left", "right"], u: ["above", "below"] };
/** A wire's mid label to place: its dot (where it hangs from), its curve's bend and lane, and its size in screen px. */
export interface LabelPlace {
  id: string;
  at: Point;
  bend: Bend;
  lane?: { set: string; i: number; n: number };
  w: number;
  h: number;
}
/** The label's box, in landscape px, hung `hang` from `at` (styles.css' .ls-wire-label[data-hang]): `px` a screen px. */
function labelBox(at: Point, hang: Hang, w: number, h: number, px: number): Rect {
  const dx = hang === "right" ? 12 : hang === "left" ? -12 - w : -w / 2;
  const dy = hang === "above" ? -10 - h : hang === "below" ? 12 : -h / 2;
  return { x: at.x + dx * px, y: at.y + dy * px, w: w * px, h: h * px };
}
const overlaps = (a: Rect, b: Rect, gap: number) => a.x < b.x + b.w + gap && b.x < a.x + a.w + gap && a.y < b.y + b.h + gap && b.y < a.y + a.h + gap;

/**
 * Where each mid label goes (W4a review): which way it hangs from its dot, and how far it's moved on from there
 * (landscape px). Alone it hangs by its bend. Wires drawn side by side (a lane set, LANE_PX apart) would put their labels
 * on one another and over each other's dots: the set's first half hang to one outer side and the rest to the other,
 * and any still on a label or a dot of their set (three or more) move on, away from their dots, until they're clear.
 */
export function labelHangs(items: readonly LabelPlace[], px: number): Map<string, { hang: Hang; shift: Point }> {
  const out = new Map<string, { hang: Hang; shift: Point }>();
  const sets = new Map<string, LabelPlace[]>();
  for (const l of items) {
    if (!l.lane || l.lane.n < 2) out.set(l.id, { hang: HANG[l.bend], shift: { x: 0, y: 0 } });
    else sets.set(l.lane.set, [...(sets.get(l.lane.set) ?? []), l]);
  }
  const DOT = 7;
  const GAP = 3 * px;
  for (const set of sets.values()) {
    const placed: Rect[] = [];
    const dots = set.map((l) => ({ x: l.at.x - DOT * px, y: l.at.y - DOT * px, w: 2 * DOT * px, h: 2 * DOT * px }));
    for (const l of [...set].sort((a, b) => a.lane!.i - b.lane!.i)) {
      const { i, n } = l.lane!;
      const hang = n % 2 && i === (n - 1) / 2 ? HANG[l.bend] : OUTER[l.bend][i < n / 2 ? 0 : 1];
      const dir = hang === "above" ? -1 : 1;
      let dy = 0;
      for (let k = 0; k < 2 * set.length + 2; k++) {
        const b = labelBox({ x: l.at.x, y: l.at.y + dy }, hang, l.w, l.h, px);
        const hit = [...placed, ...dots.filter((_, j) => set[j] !== l)].find((o) => overlaps(b, o, GAP));
        if (!hit) break;
        dy += dir < 0 ? hit.y - GAP - (b.y + b.h) : hit.y + hit.h + GAP - b.y;
      }
      placed.push(labelBox({ x: l.at.x, y: l.at.y + dy }, hang, l.w, l.h, px));
      out.set(l.id, { hang, shift: { x: 0, y: dy } });
    }
  }
  return out;
}

/** How far from point `p` curve `c` passes, found along it in steps: near enough for a right-click on a thin line. */
export function curveDistance(c: Pick<WireCurve, "from" | "c1" | "c2" | "to">, p: Point): number {
  let best = Infinity;
  for (let i = 0; i <= 48; i++) {
    const q = curveAt(c, i / 48);
    best = Math.min(best, Math.hypot(q.x - p.x, q.y - p.y));
  }
  return best;
}

/** The wire whose curve passes nearest `p`, within `within` (landscape px), or null: what a right-click there is on. */
export function wireNear(curves: ReadonlyMap<string, WireCurve>, p: Point, within: number): string | null {
  let best: { id: string; d: number } | null = null;
  for (const [id, c] of curves) {
    const d = curveDistance(c, p);
    if (d <= within && (!best || d < best.d)) best = { id, d };
  }
  return best?.id ?? null;
}

/** Box `r` moved by `by` and drawn `inset` in from its edges (a card's, zoomed out to cards). */
export const shiftedBox = (r: Rect, by: Point | undefined, inset: number): Rect => ({
  x: r.x + (by?.x ?? 0) + inset,
  y: r.y + (by?.y ?? 0) + inset,
  w: Math.max(0, r.w - 2 * inset),
  h: Math.max(0, r.h - 2 * inset),
});

/**
 * A collapsed area's pill as drawn at a zoom, from its place `at` (areaShown): its size on screen held (--ls-hs, never
 * below 1), `size` before that. Without its size (it isn't drawn yet), `at` as it is.
 */
export const pillBox = (at: Rect, size: { w: number; h: number } | null, zoom: number): Rect => {
  const hs = Math.max(1, 1 / zoom);
  return size ? { x: at.x, y: at.y, w: size.w * hs, h: size.h * hs } : at;
};

/** An element's `translate` as a drag sets it ("12px 30px"), or none. */
export function translateOf(v: string): Point | undefined {
  const m = /^(-?[\d.e+-]+)px(?:\s+(-?[\d.e+-]+)px)?$/.exec(v.trim());
  return m ? { x: Number(m[1]), y: Number(m[2] ?? 0) } : undefined;
}

/**
 * What's wrong with the wire book, for the landscape's banners: why none of it can be used, what of it couldn't be
 * read (kept as it is, doing nothing), or the read itself failing, so no wires drawn is never taken for none made.
 */
export function wireBanners(r: { state: Pick<WireState, "refused" | "problems"> | null; error: string | null }): string[] {
  const out = new Set<string>();
  if (r.error && !r.state) out.add(`The wires couldn't be read (${r.error}), so none are drawn.`);
  if (r.state?.refused) out.add(r.state.refused);
  for (const p of r.state?.problems ?? []) out.add(p.message);
  return [...out];
}

// ---- making a wire ------------------------------------------------------------------------

/** Each type's name, as the type picker and a wire's settings say it. */
export const WIRE_TYPE_NAME: Record<WireType, string> = { handoff: "Handoff", context: "Context link", feedback: "Feedback loop", worktree: "Shared worktree" };

/** One row of the type picker (WireTypePicker.dc.html A): the wire it makes, what it does in a line, or why it can't be made. */
export interface WireChoice {
  type: WireType;
  name: string;
  line: string;
  /** The ends it makes the wire between: a shared worktree runs from the agent to the terminal, whichever was dragged from. */
  from: string;
  to: string;
  refused: string | null;
  /** A wire of this type is there already (a feedback wire either way round). */
  exists: boolean;
}

/** What a wire's template can name, as the chips under it add or take out (wirePrompt.ts fills them in as it goes). */
export const TEMPLATE_PARTS = ["summary", "ticket", "diff", "files"] as const;
export const hasPart = (t: string, p: string): boolean => t.includes(`{${p}}`);
/** Template `t` with placeholder `p` put at its end on a line of its own, or taken out with the blank line it leaves. */
export function togglePart(t: string, p: string): string {
  if (!hasPart(t, p)) return t.trim() ? `${t.replace(/\s+$/, "")}\n{${p}}` : `{${p}}`;
  return t
    .split(` {${p}}`)
    .join("")
    .split(`{${p}}`)
    .join("")
    .replace(/[ \t]+$/gm, "")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

/** `name`'s, as a possessive reads: Builder's, Fixtures'. */
export const whose = (name: string): string => (/s$/i.test(name) ? `${name}'` : `${name}'s`);
/** What a shared worktree wire does, said the same in the picker and the wire's settings. */
export const worktreeLine = (agent: string, terminal: string): string => `${terminal} runs in ${whose(agent)} worktree, and ${agent} reads its output.`;

/** A session as the picker names it. */
export interface ChoiceEnd {
  id: string;
  title: string;
}

/**
 * The four types a wire dragged from `a` to `b` can be, each with why it can't be made between them now (wireRefusal,
 * which main checks again as it makes it). A shared worktree dragged from a terminal to an agent runs from the agent.
 */
export function wireChoices(a: ChoiceEnd, b: ChoiceEnd, ctx: WireContext): WireChoice[] {
  const back = ctx.end(a.id)?.kind === "terminal" && ctx.end(b.id)?.kind === "agent";
  const [agent, term] = back ? [b, a] : [a, b];
  const there = (type: WireType, from: string, to: string) =>
    Object.values(ctx.links).some((w) => w.type === type && ((w.from === from && w.to === to) || (type === "feedback" && w.from === to && w.to === from)));
  const row = (type: WireType, line: string, from = a, to = b): WireChoice => ({
    type,
    name: WIRE_TYPE_NAME[type],
    line,
    from: from.id,
    to: to.id,
    refused: wireRefusal(from.id, to.id, type, ctx),
    exists: there(type, from.id, to.id),
  });
  return [
    row("handoff", `${whose(a.title)} result becomes ${whose(b.title)} next prompt.`),
    row("context", `${b.title} can read ${a.title}. Nothing is pushed.`),
    row("feedback", `${whose(a.title)} notes go back to ${b.title}, ${DEFAULT_ROUNDS} rounds at most.`),
    row("worktree", worktreeLine(agent.title, term.title), agent, term),
  ];
}

/** The row ↵ takes: Handoff, or the first that can be made; null when none can. */
export const defaultChoice = (choices: readonly WireChoice[]): WireChoice | null => choices.find((c) => c.type === "handoff" && !c.refused) ?? choices.find((c) => !c.refused) ?? null;

/** When every one of `reasons` is a refusal, the one given most (the first of those tied); null when any is null. */
export function commonReason(reasons: readonly (string | null)[]): string | null {
  if (!reasons.length || reasons.some((r) => r === null)) return null;
  const count = new Map<string, number>();
  for (const r of reasons as string[]) count.set(r, (count.get(r) ?? 0) + 1);
  return [...count].reduce((best, c) => (c[1] > best[1] ? c : best))[0];
}

/**
 * Why no wire at all can be made between two workspaces (every row refused): that one is there already when one is (the
 * only wire they can have, most likely), else the reason most rows give. Null when one can be made.
 */
export function noChoice(choices: readonly WireChoice[]): string | null {
  const common = commonReason(choices.map((c) => c.refused));
  return common && (choices.find((c) => c.exists)?.refused ?? common);
}

/**
 * A not-started step's line on its card (W8): what starts it, the source of the earliest handoff into it (`titleOf`
 * names it, null when it isn't drawn), which approves first when that handoff waits for an approve (`needsApprove`,
 * its gate's "needs approve"), or that nothing does yet.
 */
export function plannedLine(id: string, links: Readonly<Record<string, Wire>>, titleOf: (id: string) => string | null, needsApprove: (wire: string) => boolean = () => false): string {
  const into = handoffInto(id, links);
  if (!into) return "Not started. Nothing hands off to it yet: wire a step to it, or start it now.";
  return `Not started. Starts when ${titleOf(into[1].from) ?? "the step before it"} ${needsApprove(into[0]) ? "approves" : "hands off"}.`;
}

/** The same, short enough to stay one line on its card zoomed out (Zoomed.dc.html's Tester), its foot still under it. */
export function plannedShort(id: string, links: Readonly<Record<string, Wire>>, needsApprove: (wire: string) => boolean = () => false): string {
  const into = handoffInto(id, links);
  if (!into) return "Nothing hands off to it";
  return needsApprove(into[0]) ? "Waits for approve" : "Waits for its handoff";
}

const handoffInto = (id: string, links: Readonly<Record<string, Wire>>) => wiresInOrder(links).find(([, w]) => w.to === id && w.type === "handoff");

/**
 * A session a wire can be made to from the landscape: a workspace's (each tab of a stack, a closed one's too), or a
 * ghost's. `mate`: a tab of `from`'s own stack, where a wire has nowhere to run and isn't drawn (wireViews).
 */
export interface WireTarget {
  s: SessionInfo;
  area: string;
  closed: boolean;
  mate: boolean;
}

/**
 * Every session on the landscape but `from` itself, as the rules take them (wireRefusal knows no stacks): each
 * workspace's tabs, a stack's closed tabs and ghosts', `from`'s own stack-mates included (an agent stacked with its
 * terminal shares its worktree), what's in a collapsed area left out. What Connect… lists, area by area: `from`'s own
 * area first, its stack-mates at its head; then each area's running tabs, closed tabs and ghosts, in layout order.
 */
export function wireTargets(layout: Pick<ResolvedLayout, "tiles" | "ghosts">, from: string): WireTarget[] {
  const own = layout.tiles.find((t) => t.members.some((m) => m.id === from) || t.closed?.some((m) => m.id === from));
  const others = layout.tiles.filter((t) => t !== own && !t.hidden);
  const of = (list: readonly SessionInfo[], area: string, closed: boolean, mate: boolean): WireTarget[] => list.filter((s) => s.id !== from).map((s) => ({ s, area, closed, mate }));
  const all = [
    ...(own && !own.hidden ? [...of(own.members, own.area, false, true), ...of(own.closed ?? [], own.area, true, true)] : []),
    ...others.flatMap((t) => of(t.members, t.area, false, false)),
    ...others.flatMap((t) => of(t.closed ?? [], t.area, true, false)),
    ...layout.ghosts.filter((g) => !g.hidden).flatMap((g) => of(g.members, g.area, true, false)),
  ];
  const order = [...new Set([...(own ? [own.area] : []), ...all.map((t) => t.area)])];
  return order.flatMap((a) => all.filter((t) => t.area === a));
}

/** What the note says once a wire between two tabs of one stack is made: it isn't drawn, and where it shows. */
export const mateWireNote = (from: string, to: string, type: WireType): string =>
  `${from} → ${to} (${WIRE_TYPE_NAME[type].toLowerCase()}) is made. They're tabs of one stack, so it isn't drawn on the landscape: the pipeline strip shows it in focus`;

// ---- wires that went with a session ----

/**
 * The note for the wires main dropped with forgotten session `gone` (WireChange.dropped; null when this window didn't
 * forget it): each wire by its ends and type, with whether something was waiting at its gate. `name` is a session's
 * title, null once it isn't known. `unmoved`: why they didn't move to a Start fresh's session first (`wiresRekey`).
 */
export function droppedNote(dropped: readonly DroppedWire[], gone: string | null, name: (id: string) => string | null, unmoved?: string | null): string {
  const goneName = gone ? name(gone) : null;
  const called = (id: string) => name(id) ?? (id === gone ? "the forgotten session" : "a session not here any more");
  const list = dropped.map(({ wire: w }) => `${called(w.from)} → ${called(w.to)} (${WIRE_TYPE_NAME[w.type].toLowerCase()}${w.pending ? ", with what was waiting" : ""})`).join("; ");
  const what = dropped.length === 1 ? "wire" : `${dropped.length} wires`;
  if (unmoved) return `${unmovedNote(goneName ?? "the old session", unmoved)}. Its ${what} went with it: ${list}.`;
  return goneName ? `“${goneName}” was forgotten, and its ${what} went with it: ${list}.` : `A forgotten session's ${what} went with it: ${list}.`;
}

/** Why a Start fresh's session didn't take session `title`'s wires (`wiresRekey` refused), as a note says it. */
export function unmovedNote(title: string, why: string): string {
  return `“${title}”'s wires couldn't move to the fresh session: ${why.replace(/\.$/, "")}`;
}

// ---- the send popover (W4c) ----

/**
 * Which of the send popover's faces a wire shows (Cards.dc.html:162–170, WireSettings.dc.html A): `ready`, what waits at
 * its gate, with Send and Not yet (its other end closed or exited: Send reopens or resumes it); `limit`, a feedback wire
 * at its round limit, with One more round; `unconfirmed`, what may have reached its other end, with Send again and Mark
 * sent; anything else, its settings, with why it's blocked or what it waits for.
 */
export type GateFace = "ready" | "limit" | "unconfirmed" | "settings";
export interface GateView {
  face: GateFace;
  /** The title's right: its type and where it stands ("feedback loop · round 2 of 3"). */
  kind: string;
  /** The gate's why, whole: why it's blocked, what went wrong the last time it was sent, or what an idle one waits for. */
  why: string | null;
  /** What's waiting: what Send, Send again and Not yet act on. */
  pendingId: string | null;
  /**
   * Its other end isn't running: sending reopens it (closed, with its place), resumes it (exited), or starts it (a step
   * not started yet, W8: main starts it as it sends, with no cost to ask, as there's no conversation to reread).
   */
  starts: "reopen" | "resume" | "start" | null;
  /** Blocked by its pull requests, as the merge watch has them: Check now applies, and Mark merged… to each of `prs` (urls). */
  merge: { prs: readonly string[] } | null;
  /**
   * On the settings face of a blocked wire, what waits at its gate (its pending, which a block such as "needs approve"
   * leaves without a `pendingId` to act on): shown read-only, as what will go once it's unblocked.
   */
  waiting?: { body: string; flags: readonly string[] };
}

/**
 * The round pending `id` on feedback wire `w` is: one counted when it went (sent again after it failed) is that round,
 * not the next. Null on a wire that counts no rounds.
 */
export const pendingRound = (w: Pick<Wire, "rounds" | "delivery">, id: string): number | null =>
  w.rounds ? Math.min(countedFor(w, id) ? w.rounds.used : w.rounds.used + 1, w.rounds.limit) : null;

/** The face wire `w` shows in the send popover, from its gate (gateOf), its other end, and main's merge view of it. */
export function gateView(w: Wire, gate: Gate, to: WireEnd | null, merge: MergeView | null): GateView {
  const name = WIRE_TYPE_NAME[w.type].toLowerCase();
  const pendingId = gate.pendingId ?? null;
  const starts: GateView["starts"] = to?.where === "closed" ? "reopen" : to?.where === "dead" ? "resume" : to?.where === "planned" ? "start" : null;
  const base = { why: gate.why ?? null, pendingId, starts, merge: null };
  if (gate.state === "ready" && pendingId) return { ...base, face: "ready", kind: `${name} · ${w.rounds ? `round ${pendingRound(w, pendingId)} of ${w.rounds.limit}` : "ready"}` };
  // blocked by the limit itself, as gateOf blocks it: a pending at the limit not yet counted, nothing in flight and
  // nothing unconfirmed. A wire at the limit blocked for another reason (an end's silent hooks) says that reason, with
  // no One more round, which wouldn't clear it.
  if (gate.state === "blocked" && gate.atLimit && w.rounds && pendingId && !gate.unconfirmed && !isSending(w) && !countedFor(w, pendingId))
    return { ...base, face: "limit", kind: `${name} · at the limit · ${w.rounds.used} of ${w.rounds.limit}` };
  if (gate.unconfirmed && pendingId) return { ...base, face: "unconfirmed", kind: `${name} · may have arrived` };
  const byMerge = gate.state === "blocked" && !!merge && "blocked" in merge && merge.blocked === gate.why;
  const waiting = gate.state === "blocked" && w.pending ? { waiting: { body: w.pending.body, flags: w.pending.flags } } : {};
  return { ...base, face: "settings", kind: `${name} · ${gate.state}`, pendingId: null, starts: null, merge: byMerge ? { prs: merge.prs ?? [] } : null, ...waiting };
}

/**
 * The pull requests a blocked pr-merged wire waits on, from its source's ticket record (pipeline.json), as main's merge
 * view names them (`urls`): main alone tells which are its source's (repository and branch, the latest to each target,
 * none it has fired for), so Mark merged… names and marks exactly those.
 */
export const mergePrsOf = (p: TicketPipeline | undefined, urls: readonly string[]): PipelinePr[] =>
  urls.flatMap((url) => p?.prs.find((x) => x.url === url) ?? []);

// ---- Finish step (W5) ----

/** One row of the Finish step popover: a wire out of the step, where it goes, and what finishing does along it. */
export interface FinishLine {
  wire: string;
  /** The other end's title. */
  to: string;
  /** Its dot: amber where something will wait at the gate or go, dashed red where it's held, grey where nothing moves, red where it's refused. */
  tone: "ready" | "held" | "quiet" | "refused";
  text: string;
  /**
   * What finishing does to what's already there along it, when it does something: "replaces what waits", "takes back
   * what's on its way", "already sent at 14:32: this sends again". Null when there's nothing there it changes.
   */
  over: string | null;
}

/** A time of day as the popover says it: 14:32. */
const timeOfDay = (at: number) => {
  const d = new Date(at);
  return `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
};

/**
 * What finishing does to what wire `w` already has, by the plan's step for it (main's offer): an unsent pending is
 * replaced (readies) or taken back (holds, passes); one still queued at the other end is taken back on holds and passes,
 * one being pasted is past that; one already sent goes again.
 */
function overOf(does: FinishedStep["does"], w: Wire): string | null {
  const going = isSending(w) ? w.delivery! : null;
  const waits = !!w.pending && !(going && going.id === w.pending.id);
  if (does === "holds" || does === "passes") {
    if (going && going.id === w.pending?.id) return going.state === "queued" ? "takes back what's on its way" : "what's being pasted can't be taken back";
    if (waits) return "takes back what waits";
    return null;
  }
  if (does !== "readies") return null;
  if (waits) return "replaces what waits";
  const d = w.delivery;
  if (going || w.pending || !d) return null;
  if (d.state === "sent" || d.state === "placed") return `already sent at ${timeOfDay(d.at)}: this sends again`;
  if (d.state === "unconfirmed") return "what was sent may have arrived: this sends again";
  return null;
}

/**
 * What finishing session `id`'s step with `verdict` does along each of its handoff and feedback wires out, as the Finish
 * step popover says it before the click (WireFinishStep.dc.html A): "its gate opens · round 2 of 3", "sends itself",
 * "blocked till approve, then sends itself", and what that does to what's there now (`over`). It's finishPlan, which
 * main works out again as it finishes, by the rules as the window has them. What a readied wire's gate does is its gate
 * with the new pending in place and the source's note as the finish leaves it: blocked (the other end's hooks silent,
 * a closed end not on the landscape), behind what's on its way, or, automatic, asking where main's would hold (an end
 * not running, AUTOMATIC_HOPS in a row). A flag only main can find (a secret redacted) can still make it ask.
 */
export function finishLines(id: string, verdict: WireVerdict | undefined, ctx: GateContext): FinishLine[] {
  const was = Object.hasOwn(ctx.notes, id) ? ctx.notes[id] : { hops: 0 };
  const { verdict: _was, ...kept } = was;
  const notes = { ...ctx.notes, [id]: verdict ? { ...kept, verdict } : kept };
  const hopsOf = (s: string) => (Object.hasOwn(notes, s) ? notes[s].hops : 0);
  return finishPlan(id, verdict, ctx).map((step): FinishLine => {
    const w = ctx.links[step.wire];
    const b = ctx.end(step.to);
    const to = b?.title ?? step.to;
    const auto = gateInForce(w, ctx) === "automatic";
    const line = (tone: FinishLine["tone"], text: string): FinishLine => ({ wire: step.wire, to, tone, text, over: overOf(step.does, w) });
    switch (step.does) {
      case "readies": {
        const r = w.rounds;
        if (r && r.used >= r.limit) return line("held", `waits at its limit · ${r.used} of ${r.limit} rounds`);
        const round = r ? ` · round ${r.used + 1} of ${r.limit}` : "";
        const next: Wire = { ...w, pending: { id: "finish-step", body: "", at: 0, flags: [] } };
        const gate = gateOf(step.wire, next, { ...ctx, notes, links: { ...ctx.links, [step.wire]: next } });
        if (gate.state === "sending") return line("held", `waits behind what's on its way${round}`);
        if (gate.state === "blocked") return line("held", `waits, blocked: ${shortWhy(gate, w)}${round}`);
        if (!auto) return line("ready", `its gate opens${round}`);
        if (b && b.where !== "running") return line("ready", `its gate opens${round}: an automatic gate never ${b.where === "planned" ? "starts" : "reopens"} it`);
        if (hopsOf(w.from) >= AUTOMATIC_HOPS || hopsOf(w.to) >= AUTOMATIC_HOPS) return line("ready", `its gate opens${round}: after ${AUTOMATIC_HOPS} automatic sends in a row, it asks`);
        return line("ready", `sends itself${round}`);
      }
      case "holds":
        return line("held", auto ? "blocked till approve, then sends itself" : "blocked till approve, then its gate opens");
      case "passes":
        return line("quiet", "nothing goes back on approve");
      case "keeps":
        return line("quiet", step.why ? `doesn't light: ${step.why}` : "doesn't light: a manual wire goes only when a person sends it");
      default:
        return line("refused", step.why ?? "The rules refuse this wire now.");
    }
  });
}

/** What a finish did along each wire, as the note says it once the popover has closed (main's answer, FinishedStep's `went`). */
export function finishedLine(fromTitle: string, steps: readonly FinishedStep[]): string {
  const each = steps.map((s) => {
    if (s.does === "readies") {
      const went = s.went;
      if (went?.state === "sent") return `${s.toTitle}: ${went.placed ? "in its prompt" : "sent"}`;
      if (went?.state === "sending") return `${s.toTitle}: on its way`;
      if (went?.state === "blocked") return `${s.toTitle}: blocked (${went.why ?? "blocked"})`;
      return `${s.toTitle}: waits at its gate${went?.why ? ` (${went.why})` : ""}`;
    }
    if (s.does === "holds") return `${s.toTitle}: blocked till approve`;
    if (s.does === "passes") return `${s.toTitle}: nothing goes back`;
    if (s.does === "keeps") return `${s.toTitle}: doesn't light`;
    return `${s.toTitle}: refused (${s.why ?? "refused"})`;
  });
  return `Finished ${whose(fromTitle)} step${each.length ? `: ${each.join("; ")}` : ""}.`;
}
