/**
 * The landscape (docs/landscape.md): the surface workspaces sit on, kept in
 * ~/.mockingbird/landscape.json by the main process. This file holds its data
 * model, the pure geometry the renderer and migration share, and the patches
 * windows send to change it.
 *
 * Coordinates are landscape pixels at 100% zoom, absolute (not relative to an
 * area). Membership is never stored here: a workspace is in an area, or a
 * stack, because its session's group says so; an area's key is that group.
 *
 * Records are keyed by session ids and groups, which can be any string,
 * "constructor" and "__proto__" included: read an entry with own() and set
 * one with put(), never with `r[k]`.
 */
import { areaShelf } from "./areaArtifacts";
import type { AgentKind, SessionInfo } from "./types";
import { splitGroupKey } from "./types";

export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}
export interface Size {
  w: number;
  h: number;
}

/**
 * Where one workspace sits. A hint: a session without one is placed by
 * placeNew. Which area it's in is its session's group's to say, never where
 * the rectangle lies.
 */
export type Placement = Rect;

export interface AreaRepo {
  path: string;
  /** The branch new worktrees in the area start from; null until one is chosen (the repo's own default applies). */
  base: string | null;
}

/** A group's rectangle, keyed by its group (the sessions' top-level `taskGroup`). */
export interface Area extends Rect {
  repos: AreaRepo[];
  collapsed?: boolean;
  locked?: boolean;
  /** Phase 2: agents' proposals for workspaces are created without asking. */
  autoCreate?: boolean;
  /** The colour chosen for it, 0 to ACCENT_COUNT - 1; without one it takes an automatic colour (accentsOf). */
  accent?: number;
}

/** How many colours an area can be given (Area.accent): styles.css draws colour n as `.a<n>`. */
export const ACCENT_COUNT = 10;

/**
 * A sub-group ("top/sub") shown as one card with a tab per member. Its members
 * share this one placement, so moving the stack is one write and a session
 * joining the sub-group lands in it without one.
 */
export interface Stack {
  /** The session whose tab is in front. */
  active: string;
  placement: Placement;
}

/** A closed workspace, left as a faded card where it was. */
export interface Ghost {
  title: string;
  agent: AgentKind | "terminal";
  cwd: string;
  repoPath: string | null;
  branch?: string;
  ticketId?: string;
  /** What Reopen resumes, as SessionInfo.conversation names it. */
  conversation?: { agent: AgentKind; id: string };
  summary?: string;
  /** Its worktree has been removed since: Reopen offers to start fresh. */
  worktreeRemoved?: boolean;
  placement: Placement;
  group: string;
  closedAt: string;
}

/**
 * A tool window (docs/landscape.md, Tools; design O). The first four work on a workspace: its folder (Files, Search)
 * or its worktree (Changes, Run). Artifacts, Chat and Pipeline work on an area (Chat only a room's; Pipeline on one of
 * its pipelines, the one its `session` is in when it names one).
 */
export type ToolKind = "files" | "changes" | "search" | "run" | "artifacts" | "chat" | "pipeline";
export const TOOL_KINDS: readonly ToolKind[] = ["files", "changes", "search", "run", "artifacts", "chat", "pipeline"];
/** The kinds landscape.json's written format holds (1.8's): a window of any other kind is kept in landscape-additions.json. */
export const WRITTEN_TOOL_KINDS: readonly ToolKind[] = ["files", "changes", "search", "run", "artifacts", "chat"];
/** The tools scoped to a workspace; the others are scoped to an area. */
export const WORKSPACE_TOOLS: readonly ToolKind[] = ["files", "changes", "search", "run"];
export const isWorkspaceTool = (t: ToolKind): boolean => WORKSPACE_TOOLS.includes(t);
/** What each tool window is called, in the window and by the Assistant. */
export const TOOL_NAME: Record<ToolKind, string> = { files: "Files", changes: "Changes", search: "Search", run: "Run & debug", artifacts: "Artifacts", chat: "Chat", pipeline: "Pipeline" };

/**
 * One tool window. Docked, it sits at the window's edge and follows the selected workspace, so it has no scope or
 * place of its own. Placed, it sits in `area` (null: loose, beside a loose workspace) and moves with it, scoped to
 * `session`'s workspace (the workspace tools) or to `area` itself (Artifacts, Chat, Pipeline: a Pipeline window's
 * `session`, when it has one, is the member whose pipeline it shows, of the area's several). A placed one without a
 * `placement` is placed anew in its area, as a new workspace is (an area merged into another by a rename).
 */
export interface ToolWindow {
  tool: ToolKind;
  docked: boolean;
  session?: string;
  area?: string | null;
  placement?: Placement;
}

/**
 * An artifact placed on the landscape (Place, in the Artifacts window): a card in `area` that opens or mentions
 * `artifact` of `shelf`, where it was placed from: a room's id (the room's artifacts), or `area:<area>` (the area's on
 * this Mac). The shelf is kept with the card, since an area's shelf changes when it's shared as a room or the room is
 * left. Without a `placement` it's placed anew in its area, as a tool window is.
 */
export interface ArtifactCard {
  area: string;
  shelf: string;
  artifact: string;
  placement?: Placement;
}

export interface Landscape {
  v: 4;
  /** Set once the grid's layout has been read in. */
  migratedAt?: string;
  tourDone?: boolean;
  /** By session id. A stack's members have none: the stack's placement is theirs. */
  workspaces: Record<string, Placement>;
  /** By top-level group key. */
  areas: Record<string, Area>;
  /** By "top/sub" group key. */
  stacks: Record<string, Stack>;
  /** By the closed session's id. */
  ghosts: Record<string, Ghost>;
  /** By window id, docked ones in the order they were docked. */
  tools: Record<string, ToolWindow>;
  /** By card id. */
  cards: Record<string, ArtifactCard>;
}

/**
 * The newest landscape.json format this version reads. A field a version doesn't know makes a file unreadable there,
 * so a format that adds one gets a new number: an older Mockingbird then leaves the newer file alone (read-only)
 * instead of dropping the field on its next save.
 *
 * 2 added tool windows and artifact cards (`tools`, `cards`); a version 1 file is read as one with none.
 * 3 added the wire book (`wires`), kept beside the layout rather than in it (shared/wires.ts); a version 1 or 2 file
 * is read as one with none.
 * 4 added an area's chosen colour (`accent`) and the Pipeline window inline. Only 1.9.0's first build wrote it: this
 * version reads it and writes 3 (LANDSCAPE_WRITTEN_VERSION), with what 3 can't hold in landscape-additions.json. 4 is
 * spent, so a later landscape.json format is 5.
 *
 * The in-memory Landscape is this version's whole model whatever file it came from, so its `v` is this.
 */
export const LANDSCAPE_VERSION = 4;

/**
 * The format this version writes landscape.json in: 1.8's, so an older Mockingbird opens a file this one saved and can
 * change it. What it can't hold (LandscapeAdditions) goes beside it, in a file an older one never reads or writes.
 * Something new on the landscape goes there too, raising ADDITIONS_VERSION, not this.
 */
export const LANDSCAPE_WRITTEN_VERSION = 3;

export const emptyLandscape = (): Landscape => ({ v: LANDSCAPE_VERSION, workspaces: {}, areas: {}, stacks: {}, ghosts: {}, tools: {}, cards: {} });

// ---- what a session is on the landscape ---------------------------------------------

/** Workspaces outside every area: today's "ungrouped" bucket. */
export const LOOSE_GROUP = "ungrouped";

/** A session's top-level group: its area's key, or LOOSE_GROUP. */
export const areaKeyOf = (s: Pick<SessionInfo, "taskGroup">): string => splitGroupKey(s.taskGroup ?? LOOSE_GROUP).top;

/** The stack a session is a tab of ("top/sub"), or null when it stands alone. */
export function stackKeyOf(s: Pick<SessionInfo, "taskGroup">): string | null {
  const { top, sub } = splitGroupKey(s.taskGroup ?? LOOSE_GROUP);
  return sub ? `${top}/${sub}` : null;
}

export type WorkspaceKind = "agent" | "terminal";
export const kindOf = (s: Pick<SessionInfo, "shell">): WorkspaceKind => (s.shell ? "terminal" : "agent");

// ---- the grid ----------------------------------------------------------------------------

export const GRID = 8;
/** Between neighbouring workspaces. */
export const GAP = 16;
/** Between areas. */
export const AREA_GAP = 64;
/** An area's inside edge, left, right and bottom. */
export const AREA_PAD = 24;
/** An area's top edge, which holds its header. */
export const AREA_HEADER = 48;

// `+ 0` turns -0 into 0, which JSON and Object.is tell apart; NaN stays NaN, so a bad input still shows
/** `v` on the 8 px grid. */
export const snap = (v: number, step = GRID): number => Math.round(v / step) * step + 0;
/** `v` rounded up to the grid; float error a hair past a grid line stays on it. */
export const snapUp = (v: number): number => Math.ceil(v / GRID - 1e-9) * GRID + 0;
const snapDown = (v: number): number => Math.floor(v / GRID + 1e-9) * GRID + 0;

// ---- sizes ----------------------------------------------------------------------------

export interface TermSize {
  cols: number;
  rows: number;
}
export interface Cell {
  w: number;
  h: number;
}

export type SizePreset = "S" | "M" | "L";
export const SIZE_PRESETS: SizePreset[] = ["S", "M", "L"];
export const DEFAULT_PRESET: SizePreset = "M";

/** Workspace sizes in the terminal's own units: big enough to read a session at 100%. */
export const WORKSPACE_SIZES: Record<WorkspaceKind, Record<SizePreset, TermSize>> = {
  agent: { S: { cols: 110, rows: 32 }, M: { cols: 140, rows: 42 }, L: { cols: 180, rows: 52 } },
  terminal: { S: { cols: 90, rows: 16 }, M: { cols: 120, rows: 24 }, L: { cols: 160, rows: 36 } },
};

/**
 * A terminal cell at the landscape's 12.5 px mono and the terminals' 1.4
 * line height, for sizing before a terminal exists to measure (migration, a
 * new workspace's first placement). xterm measures it at 7.525–7.529 × 21
 * on 1× and 2× screens; the width here is a hair over that, so a preset sized
 * by it holds exactly its cols × rows at the cell the terminal really has.
 * Once a workspace has a live terminal, that cell decides cols and rows.
 */
export const CELL_ESTIMATE: Cell = { w: 7.53, h: 21 };

/** The landscape's terminal font, in px: a workspace's terminal keeps it at every zoom, which only scales it. */
export const LANDSCAPE_FONT = 12.5;

/** A workspace's header bar (design N's chips) and its footer (the rail's cells), in px at 100%. */
export const WORKSPACE_HEAD = 32;
export const WORKSPACE_FOOT = 24;
/** What a workspace's frame takes around its terminal: side padding (w), and the header bar and the footer (h). */
export const WORKSPACE_CHROME: Size = { w: 16, h: WORKSPACE_HEAD + WORKSPACE_FOOT };

/**
 * A workspace in focus is a rounded pane in the landscape's view, FOCUS_GUTTER clear of its right edge: a header
 * (title and a meta line) FOCUS_HEAD tall, a footer FOCUS_FOOT, and its terminal FOCUS_PAD in from either side.
 */
export const FOCUS_GUTTER = 10;
export const FOCUS_HEAD = 52;
export const FOCUS_FOOT = 32;
export const FOCUS_PAD = 14;

/**
 * The size that holds, in colsRows's terms (WORKSPACE_CHROME around it), exactly the terminal a workspace in focus has
 * room for in a view of `view`, under a pipeline strip `strip` px tall.
 */
export function focusRoom(view: Size, strip: number): Size {
  return { w: view.w - FOCUS_GUTTER - 2 * FOCUS_PAD + WORKSPACE_CHROME.w, h: view.h - strip - FOCUS_HEAD - FOCUS_FOOT + WORKSPACE_CHROME.h };
}

/** The terminal size a workspace of `w` × `h` holds. */
export function colsRows(w: number, h: number, cellW: number, cellH: number, chrome: Size = WORKSPACE_CHROME): TermSize {
  // a hair of slack, so a size computed by sizeFor never loses a column to float error
  const fit = (px: number, cell: number) => Math.max(1, Math.floor(px / cell + 1e-6));
  return { cols: fit(w - chrome.w, cellW), rows: fit(h - chrome.h, cellH) };
}

/** The smallest workspace that holds `cols` × `rows`: colsRows's inverse. */
export function sizeFor(cols: number, rows: number, cellW: number, cellH: number, chrome: Size = WORKSPACE_CHROME): Size {
  return { w: Math.ceil(cols * cellW + chrome.w), h: Math.ceil(rows * cellH + chrome.h) };
}

/** A preset's workspace size at `cell`, rounded up to the grid: it holds at least the preset's cols × rows, and exactly that at the estimated cell. */
export function presetSize(kind: WorkspaceKind, preset: SizePreset = DEFAULT_PRESET, cell: Cell = CELL_ESTIMATE): Size {
  const t = WORKSPACE_SIZES[kind][preset];
  const s = sizeFor(t.cols, t.rows, cell.w, cell.h);
  return { w: snapUp(s.w), h: snapUp(s.h) };
}

// ---- geometry ----------------------------------------------------------------------------

/** Whether two rectangles come closer than `gap` (touching counts at gap 0 as apart). */
export function overlaps(a: Rect, b: Rect, gap = 0): boolean {
  return a.x < b.x + b.w + gap && b.x < a.x + a.w + gap && a.y < b.y + b.h + gap && b.y < a.y + a.h + gap;
}

/** Whether `r` lies wholly inside `a`: a place inside an area is that area's, since areas never overlap. */
export const within = (r: Rect, a: Rect): boolean => r.x >= a.x && r.y >= a.y && r.x + r.w <= a.x + a.w && r.y + r.h <= a.y + a.h;

/** The smallest rectangle around all of `rects`; null for none. */
export function boundsOf(rects: readonly Rect[]): Rect | null {
  if (!rects.length) return null;
  const x = Math.min(...rects.map((r) => r.x));
  const y = Math.min(...rects.map((r) => r.y));
  return { x, y, w: Math.max(...rects.map((r) => r.x + r.w)) - x, h: Math.max(...rects.map((r) => r.y + r.h)) - y };
}

/**
 * Where a new workspace of `size` goes when nothing says where (New session here…, Move to area…, a window or a card).
 *
 * In an area: the first free spot in reading order, top-left first, inside the area's padding and below its header,
 * the area as it is. Spots are tried at the area's corner and just right of or below each rectangle placed. With none,
 * the area grows as it does for a right-click with no room nearby (growSpot), from where its next row would start:
 * just below what reaches into it, at its left edge. Neither looks at what's in other areas, which never reaches into
 * this one (those areas are pushed aside whole should it grow into them). The caller grows the area to take each spot
 * (fitAreaTo) before placing the next.
 *
 * Loose (no area): a column just left of `near` (the first area), going down
 * past whatever is there; at the origin when there's no area at all.
 *
 * `occupied` is everything already placed, other areas' frames included for a
 * loose workspace.
 */
export function placeNew(size: Size, occupied: readonly Rect[], area: Rect | null, near: Rect | null = null): Placement {
  if (!area) {
    const free = (p: Rect) => !occupied.some((o) => overlaps(p, o, GAP - 1e-6));
    const x = near ? snapDown(near.x - AREA_GAP - size.w) : 0;
    const top = near ? snap(near.y) : 0;
    // edges after a rectangle round up, so the spot past the last one is always clear of it
    const ys = [top, ...occupied.map((o) => snapUp(o.y + o.h + GAP))].filter((y) => y >= top).sort((a, b) => a - b);
    const at = ys.find((y) => free({ x, y, ...size }));
    // the spot below everything is always among them and always free, so this is a bug, not a full landscape
    if (at === undefined) throw new Error(`placeNew found no free spot for ${size.w}×${size.h} among ${occupied.length} placements`);
    return { x, y: at, ...size };
  }
  const free = (p: Rect) => !occupied.some((o) => overlaps(p, o, GAP - 1e-6));
  const left = snapUp(area.x + AREA_PAD);
  const top = snapUp(area.y + AREA_HEADER);
  const right = area.x + area.w - AREA_PAD;
  const bottom = area.y + area.h - AREA_PAD;
  // each distinct edge once, tried in reading order, stopping at the first free spot: placements in rows share their
  // edges, so trying every pair of them against all of them made filling an area of n cost about n⁴
  const ascending = (vs: number[]) => [...new Set(vs)].sort((a, b) => a - b);
  const xs = ascending([left, ...occupied.map((o) => snapUp(o.x + o.w + GAP))].filter((x) => x >= left && x + size.w <= right));
  const ys = ascending([top, ...occupied.map((o) => snapUp(o.y + o.h + GAP))].filter((y) => y >= top && y + size.h <= bottom));
  for (const y of ys) for (const x of xs) if (free({ x, y, ...size })) return { x, y, ...size };
  // from its bottom-left corner: a new row, at the left
  return growSpot(size, { x: left, y: area.y + area.h }, occupied, area);
}

/**
 * Where `size` goes in `area` when it has no room nearby: the area grows towards its edge nearer point `at`. At the
 * bottom, a new row just below what's in it (anything of `occupied` reaching into it), at the point's x kept inside
 * its padding; at the right, a new column just right of what's in it, at the point's y kept inside. The area never
 * moves: what's in its way, other areas (a locked one too, as a whole) and what's in no area, the caller pushes aside
 * (resolveLayout, growArea). A right-click's last resort (placeAt), and every other new workspace's from the area's
 * bottom-left corner (placeNew).
 */
export function growSpot(size: Size, at: { x: number; y: number }, occupied: readonly Rect[], area: Rect): Placement {
  const left = snapUp(area.x + AREA_PAD);
  const top = snapUp(area.y + AREA_HEADER);
  const right = area.x + area.w - AREA_PAD;
  const bottom = area.y + area.h - AREA_PAD;
  const mine = occupied.filter((o) => overlaps(o, area, 0));
  if (area.y + area.h - at.y <= area.x + area.w - at.x) {
    const x = Math.min(Math.max(snap(at.x), left), Math.max(left, snapDown(right - size.w)));
    return { x, y: mine.length ? snapUp(Math.max(...mine.map((o) => o.y + o.h)) + GAP) : top, ...size };
  }
  const y = Math.min(Math.max(snap(at.y), top), Math.max(top, snapDown(bottom - size.h)));
  return { x: mine.length ? snapUp(Math.max(...mine.map((o) => o.x + o.w)) + GAP) : left, y, ...size };
}

/**
 * A new workspace `size` big placed as near point `at` as there's room: what a right-click's New workspace makes.
 * Its corner is the point, snapped, when that's free; otherwise the free spot nearest it among those along the edges
 * of what's there. In `area` it keeps inside the padding and under the header, as a drop does. Then, in turn:
 * 1. a spot inside the area within its own size of the point (one moved in from an edge it would cross);
 * 2. the nearest spot the area can grow to hold while keeping the gap from every other area (`others`);
 * 3. the area grows towards its edge nearer the point (growSpot).
 * The area never moves: resolveLayout pushes what's in its way aside, other areas (a locked one too, as a whole) and
 * workspaces in no area. A spot the area holds without growing needs nothing of the others. With no area, failing 1
 * and 2 it's placeNew's. `occupied` is as placeNew's.
 */
export function placeAt(size: Size, at: { x: number; y: number }, occupied: readonly Rect[], area: Rect | null, near: Rect | null = null, others: readonly Rect[] = []): Placement {
  const apart = AREA_PAD + AREA_GAP;
  const free = (p: Rect) => !occupied.some((o) => overlaps(p, o, GAP - 1e-6));
  // the area as it would grow to hold `p` keeps the gap from each of `among`; one it holds already needs nothing more
  const keepsGap = (p: Rect, among: readonly Rect[]) => {
    if (!area) return !among.some((o) => overlaps(p, o, apart - 1e-6));
    const grown = fitAreaTo(area, [p]);
    return grown === area || !among.some((o) => overlaps(grown, o, AREA_GAP - 1e-6));
  };
  const left = area ? snapUp(area.x + AREA_PAD) : -Infinity;
  const top = area ? snapUp(area.y + AREA_HEADER) : -Infinity;
  const right = area ? area.x + area.w - AREA_PAD : Infinity;
  const bottom = area ? area.y + area.h - AREA_PAD : Infinity;
  const x = Math.max(snap(at.x), left);
  const y = Math.max(snap(at.y), top);
  // the spots along the edges of what's there: beside each workspace by the gap, beside each other area by `apart`
  const edges = (lo: (o: Rect) => number, len: (o: Rect) => number, own: number) => [
    ...occupied.flatMap((o) => [snapUp(lo(o) + len(o) + GAP), snapDown(lo(o) - GAP - own)]),
    ...others.flatMap((o) => [snapUp(lo(o) + len(o) + apart), snapDown(lo(o) - apart - own)]),
  ];
  const xs = [...new Set([x, snapDown(right - size.w), ...edges((o) => o.x, (o) => o.w, size.w)].filter((v) => Number.isFinite(v) && v >= left))];
  const ys = [...new Set([y, snapDown(bottom - size.h), ...edges((o) => o.y, (o) => o.h, size.h)].filter((v) => Number.isFinite(v) && v >= top))];
  const spots = xs.flatMap((sx) => ys.map((sy) => ({ x: sx, y: sy, ...size }))).filter(free);
  const nearest = (fits: (p: Placement) => boolean): Placement | null => {
    let best: Placement | null = null;
    let bestD = Infinity;
    for (const p of spots) {
      const d = Math.hypot(p.x - x, p.y - y);
      if (d < bestD && fits(p)) {
        best = p;
        bestD = d;
      }
    }
    return best;
  };
  const close = (p: Rect) => Math.abs(p.x - x) <= size.w && Math.abs(p.y - y) <= size.h;
  const found = nearest((p) => p.x + p.w <= right && p.y + p.h <= bottom && close(p)) ?? nearest((p) => keepsGap(p, others));
  if (found) return found;
  if (!area) return placeNew(size, [...occupied, ...others], area, near);
  return growSpot(size, at, occupied, area);
}

/** `area` grown rightward and downward, never shrunk, to hold `rects` inside its padding (they lie right of and below its corner, as placeNew puts them). */
export function fitAreaTo<T extends Rect>(area: T, rects: readonly Rect[]): T {
  const b = boundsOf(rects);
  if (!b) return area;
  const w = Math.max(area.w, snapUp(b.x + b.w + AREA_PAD - area.x));
  const h = Math.max(area.h, snapUp(b.y + b.h + AREA_PAD - area.y));
  return w === area.w && h === area.h ? area : { ...area, w, h };
}

// ---- areas apart ---------------------------------------------------------------------------

/** `r` moved by `dx`, `dy`. */
export const shifted = <T extends Rect>(r: T, dx: number, dy: number): T => ({ ...r, x: r.x + dx, y: r.y + dy });

/** The area that holds `rects` (workspaces): its padding around them, and its header's band above, on the grid. */
export function areaAround(rects: readonly Rect[]): Rect | null {
  const b = boundsOf(rects);
  if (!b) return null;
  const x = snapDown(b.x - AREA_PAD);
  const y = snapDown(b.y - AREA_HEADER);
  return { x, y, w: snapUp(b.x + b.w + AREA_PAD) - x, h: snapUp(b.y + b.h + AREA_PAD) - y };
}

/** The most moves clearOf tries before it gives up on a near spot and goes below everything. */
const CLEAR_TRIES = 400;

/**
 * The smallest move, on the grid, that leaves `r` at least `gap` clear of every one of `others`; { 0, 0 } when it's
 * clear already. From each spot it tries each way out of every rectangle it still comes too close to, nearest
 * first (a way out of one can land on another); past CLEAR_TRIES spots, straight down below all of them, which is
 * always clear. Areas use it so that one made or moved never overlaps another.
 */
export function clearOf(r: Rect, others: readonly Rect[], gap = AREA_GAP): { dx: number; dy: number } {
  const near = (dx: number, dy: number) => others.filter((o) => overlaps(shifted(r, dx, dy), o, gap - 1e-6));
  const seen = new Set<string>();
  const queue: { dx: number; dy: number; d: number }[] = [{ dx: 0, dy: 0, d: 0 }];
  for (let tries = 0; queue.length && tries < CLEAR_TRIES; tries++) {
    queue.sort((a, b) => a.d - b.d);
    const at = queue.shift()!;
    const hit = near(at.dx, at.dy);
    if (!hit.length) return { dx: at.dx + 0, dy: at.dy + 0 };
    for (const o of hit) {
      for (const [dx, dy] of [
        [snapUp(o.x + o.w + gap) - r.x, at.dy],
        [snapDown(o.x - gap - r.w) - r.x, at.dy],
        [at.dx, snapUp(o.y + o.h + gap) - r.y],
        [at.dx, snapDown(o.y - gap - r.h) - r.y],
      ]) {
        const k = `${dx},${dy}`;
        if (seen.has(k)) continue;
        seen.add(k);
        queue.push({ dx, dy, d: Math.hypot(dx, dy) });
      }
    }
  }
  const bottom = Math.max(...others.map((o) => o.y + o.h));
  return { dx: 0, dy: snapUp(bottom + gap) - r.y };
}

/**
 * Rectangles moved out of the way of those in `still`, which stay where they are (areas that grew): each that comes
 * closer than `gap` to one already moved goes right or down, whichever is the shorter way, and pushes on in turn; one
 * pushed back into one that stays goes on past it. Should two in `still` come too close, the later goes past the
 * earlier (the one right-clicked comes first). Every other rectangle can be pushed, a locked area's too: lock keeps
 * what's inside an area where it is, and the area moves as a whole. One in `passive` (what nobody sees) is pushed but
 * pushes nothing: it goes on past whatever it's pushed into. `gap` can differ by pair (two areas keep further apart
 * than a workspace and an area). Only rightward and downward, so it always ends. The moves made, by key; none when
 * nothing was in the way.
 */
export function pushAside(
  rects: Readonly<Record<string, Rect>>,
  still: string | readonly string[],
  gap: number | ((a: string, b: string) => number) = AREA_GAP,
  passive: ReadonlySet<string> = new Set()
): Record<string, { dx: number; dy: number }> {
  const at: Record<string, Rect> = {};
  for (const [k, r] of Object.entries(rects)) put(at, k, r);
  const keep = typeof still === "string" ? [still] : [...still];
  /** Which of two goes past the other: the one that stays, or of two that stay the earlier. */
  const rank = (k: string) => (keep.includes(k) ? keep.indexOf(k) : Infinity);
  const apart = typeof gap === "number" ? () => gap : gap;
  const moves: Record<string, { dx: number; dy: number }> = {};
  const push = (j: string, dx: number, dy: number) => {
    put(at, j, shifted(own(at, j)!, dx, dy));
    const m = own(moves, j) ?? { dx: 0, dy: 0 };
    put(moves, j, { dx: m.dx + dx, dy: m.dy + dy });
  };
  /** The shorter way, right or down, that takes `b` `g` clear of `a`. */
  const away = (a: Rect, b: Rect, g: number): [number, number] => {
    const right = snapUp(a.x + a.w + g) - b.x;
    const down = snapUp(a.y + a.h + g) - b.y;
    return right <= down ? [right, 0] : [0, down];
  };
  const queue = [...keep];
  for (let n = 0; queue.length; n++) {
    // every push moves a rectangle right or down past another, so this ends; a loop that doesn't is a bug here
    if (n > 100 * (Object.keys(at).length + 1)) throw new Error(`pushAside didn't settle pushing ${Object.keys(at).length} rectangles away from ${keep.join(", ")}`);
    const k = queue.shift()!;
    const a = own(at, k)!;
    for (const j of Object.keys(at)) {
      if (j === k) continue;
      const b = own(at, j)!;
      const g = apart(k, j);
      if (!overlaps(a, b, g - 1e-6)) continue;
      if (passive.has(k) || rank(j) < rank(k)) {
        // pushed back into one that stays, or pushing nothing: on past it, and on from there
        push(k, ...away(b, a, g));
        queue.push(k);
        break;
      }
      push(j, ...away(a, b, g));
      queue.push(j);
    }
  }
  return moves;
}



/** The view: the landscape point at the viewport's top-left, and the zoom (1 = 100%). */
export interface Camera {
  x: number;
  y: number;
  zoom: number;
}

/**
 * The camera that shows all of `rects` in a `viewport`, centred, with
 * `padding` screen pixels around them, never zoomed in past `maxZoom` or out
 * past `minZoom`.
 */
export function fitView(rects: readonly Rect[], viewport: Size, opts: { padding?: number; maxZoom?: number; minZoom?: number } = {}): Camera {
  const { padding = 48, maxZoom = 1, minZoom = 0.05 } = opts;
  const b = boundsOf(rects);
  if (!b) return { x: 0, y: 0, zoom: 1 };
  const fitZoom = Math.min((viewport.w - 2 * padding) / Math.max(b.w, 1), (viewport.h - 2 * padding) / Math.max(b.h, 1));
  const zoom = Math.min(maxZoom, Math.max(minZoom, fitZoom));
  return { x: b.x + b.w / 2 - viewport.w / (2 * zoom), y: b.y + b.h / 2 - viewport.h / (2 * zoom), zoom };
}

// ---- records keyed by ids and groups ------------------------------------------------------

/**
 * An entry of a record keyed by a session id or a group, or undefined. Any
 * string can be one, "constructor" or "__proto__" included, and `r[k]` on a
 * plain object finds what Object.prototype has under those names.
 */
export const own = <T>(r: Readonly<Record<string, T>>, k: string): T | undefined => (Object.hasOwn(r, k) ? r[k] : undefined);

/** Set `r[k]` as an entry of its own: `r[k] = v` with k "__proto__" would replace the record's prototype instead. */
export function put<T>(r: Record<string, T>, k: string, v: T): void {
  Object.defineProperty(r, k, { value: v, writable: true, enumerable: true, configurable: true });
}

// ---- checking what comes from disk or another process ----------------------------------

/** A landscape, or a patch for one, that isn't one: the message names the field. */
export class LandscapeShapeError extends Error {
  constructor(where: string, what: string) {
    super(`${where} ${what}`);
    this.name = "LandscapeShapeError";
  }
}

/** Furthest a position goes from the origin, and the largest size: well past any real layout, short of what breaks the arithmetic. */
export const MAX_COORD = 1e7;
export const MAX_EXTENT = 1e5;

export type Check<T> = (v: unknown, where: string) => T;
/** The fields one part of the stored format has, how each is checked, and which it must have. */
export interface Part {
  checks: Record<string, Check<unknown>>;
  required: readonly string[];
}

export const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
export const fail = (where: string, what: string): never => {
  throw new LandscapeShapeError(where, what);
};
export const num: Check<number> = (v, where) => (typeof v === "number" && Number.isFinite(v) ? v : fail(where, "is not a number"));
const coord: Check<number> = (v, where) => (Math.abs(num(v, where)) <= MAX_COORD ? (v as number) : fail(where, `is beyond ±${MAX_COORD}`));
const extent: Check<number> = (v, where) => {
  const n = num(v, where);
  return n <= 0 ? fail(where, "is not above 0") : n > MAX_EXTENT ? fail(where, `is over ${MAX_EXTENT}`) : n;
};
export const str: Check<string> = (v, where) => (typeof v === "string" ? v : fail(where, "is not a string"));
export const name: Check<string> = (v, where) => (str(v, where) ? (v as string) : fail(where, "is empty"));
const bool: Check<boolean> = (v, where) => (typeof v === "boolean" ? v : fail(where, "is not true or false"));
const agentKind: Check<AgentKind> = (v, where) => (v === "claude" || v === "codex" ? v : fail(where, "is not claude or codex"));
const orNull =
  <T>(each: Check<T>): Check<T | null> =>
  (v, where) =>
    v === null ? null : each(v, where);

/** An object to read entries from: an empty key is never a session or a group. */
function record(v: unknown, where: string): Record<string, unknown> {
  if (!isObj(v)) fail(where, "is not an object");
  for (const k of Object.keys(v as object)) if (!k) fail(where, `has a key that can't be used (${JSON.stringify(k)})`);
  return v as Record<string, unknown>;
}

/**
 * An object with exactly the part's fields: each one there is checked, the
 * required ones must be, and one this version doesn't know is refused rather
 * than dropped. An undefined field counts as absent. `where` is its path for
 * its fields' errors ("" at the top), `self` its name in its own.
 */
export function fields<T>(v: unknown, where: string, part: Part, partial = false, self = where): T {
  const at = (k: string) => (where ? `${where}.${k}` : k);
  const o = record(v, self);
  const out: Record<string, unknown> = {};
  for (const [k, x] of Object.entries(o)) {
    if (!Object.hasOwn(part.checks, k)) fail(self, `has a field this version doesn't know (${k})`);
    if (x !== undefined) out[k] = part.checks[k](x, at(k));
  }
  if (!partial) for (const k of part.required) if (out[k] === undefined) fail(at(k), "is missing");
  return out as T;
}

export const list =
  <T>(each: Check<T>): Check<T[]> =>
  (v, where) =>
    Array.isArray(v) ? v.map((x, i) => each(x, `${where}[${i}]`)) : fail(where, "is not a list");

/** A record's keys: what they must be, as `check` says; any non-empty string when there's none. */
type KeyCheck = (k: string) => string | null;
/** An area's key is a top-level group: no sub-group in it, and not the loose bucket. */
const areaKey: KeyCheck = (k) => (k.includes("/") ? "has a sub-group in it" : k === LOOSE_GROUP ? `is ${LOOSE_GROUP}, which is loose, not an area` : null);
/** A stack's key is a "top/sub" group, as stackKeyOf writes it. */
const stackKey: KeyCheck = (k) => (stackKeyOf({ taskGroup: k }) === k ? null : 'isn\'t a "group/sub-group"');

/**
 * A record of entries, each checked, keyed as the error names them. An
 * undefined entry counts as absent, as an undefined field does.
 */
function entries<T>(v: unknown, where: string, each: Check<T>, key?: KeyCheck): Record<string, T> {
  const out: Record<string, T> = {};
  for (const [k, x] of Object.entries(record(v, where))) {
    const bad = key?.(k);
    if (bad) fail(where, `has a key that ${bad} (${JSON.stringify(k)})`);
    if (x !== undefined) put(out, k, each(x, `${where}[${JSON.stringify(k)}]`));
  }
  return out;
}

const RECT_CHECKS = { x: coord, y: coord, w: extent, h: extent } satisfies Record<keyof Rect, Check<unknown>>;
const PLACEMENT: Part = { checks: RECT_CHECKS, required: ["x", "y", "w", "h"] };
const rect: Check<Rect> = (v, where) => fields(v, where, PLACEMENT);

const REPO: Part = { checks: { path: name, base: orNull(name) } satisfies Record<keyof AreaRepo, Check<unknown>>, required: ["path", "base"] };
const repos: Check<AreaRepo[]> = (v, where) => {
  const out = list<AreaRepo>((x, w) => fields(x, w, REPO))(v, where);
  const seen = new Set<string>();
  for (const r of out) {
    if (seen.has(r.path)) fail(where, `lists ${r.path} twice`);
    seen.add(r.path);
  }
  return out;
};
const accent: Check<number> = (v, where) => (Number.isInteger(v) && (v as number) >= 0 && (v as number) < ACCENT_COUNT ? (v as number) : fail(where, `is not a whole number from 0 to ${ACCENT_COUNT - 1}`));
/** An area as versions 1 to 3 stored it: no chosen colour. */
const AREA_V3_CHECKS = { ...RECT_CHECKS, repos, collapsed: bool, locked: bool, autoCreate: bool } satisfies Record<Exclude<keyof Area, "accent">, Check<unknown>>;
const AREA_V3: Part = { checks: AREA_V3_CHECKS, required: [...PLACEMENT.required, "repos"] };
const areaV3: Check<Area> = (v, where) => fields(v, where, AREA_V3);
const AREA: Part = { checks: { ...AREA_V3_CHECKS, accent } satisfies Record<keyof Area, Check<unknown>>, required: AREA_V3.required };
const area: Check<Area> = (v, where) => fields(v, where, AREA);
/** A change to an area: as an area's fields, with `accent: null` taking its chosen colour away (AreaPatch). */
const AREA_PATCH: Part = { checks: { ...AREA.checks, accent: orNull(accent) }, required: [] };

/**
 * `v` with each area's colour that isn't one dropped, each said to `warn` as `file`'s: a hand-edited or newer file's
 * colour is no reason to set the whole layout aside, and the area takes its automatic colour instead. Anything else
 * about an area is left for the whole check to refuse.
 */
function withoutBadAccents(v: unknown, warn: (message: string) => void, file = "landscape.json"): unknown {
  if (!isObj(v) || !isObj(v.areas)) return v;
  let areas: Record<string, unknown> | null = null;
  for (const [k, a] of Object.entries(v.areas)) {
    if (!isObj(a) || a.accent === undefined) continue;
    const where = `areas[${JSON.stringify(k)}].accent`;
    try {
      accent(a.accent, where);
    } catch (err) {
      if (!(err instanceof LandscapeShapeError)) throw err;
      warn(`${file}'s ${err.message} (${JSON.stringify(a.accent)}): it's dropped, and the area takes its automatic colour`);
      const { accent: _bad, ...rest } = a;
      areas ??= { ...v.areas };
      put(areas, k, rest);
    }
  }
  return areas ? { ...v, areas } : v;
}

const STACK: Part = { checks: { active: name, placement: rect } satisfies Record<keyof Stack, Check<unknown>>, required: ["active", "placement"] };
const stack: Check<Stack> = (v, where) => fields(v, where, STACK);

const CONVERSATION: Part = { checks: { agent: agentKind, id: name } satisfies Record<keyof NonNullable<Ghost["conversation"]>, Check<unknown>>, required: ["agent", "id"] };
const ghostAgent: Check<Ghost["agent"]> = (v, where) => (v === "terminal" ? v : v === "claude" || v === "codex" ? v : fail(where, "is not claude, codex or terminal"));
const GHOST: Part = {
  checks: {
    title: str,
    agent: ghostAgent,
    cwd: str,
    repoPath: orNull(str),
    branch: str,
    ticketId: str,
    conversation: (v, where) => fields(v, where, CONVERSATION),
    summary: str,
    worktreeRemoved: bool,
    placement: rect,
    group: name,
    closedAt: str,
  } satisfies Record<keyof Ghost, Check<unknown>>,
  required: ["title", "agent", "cwd", "repoPath", "placement", "group", "closedAt"],
};
const ghost: Check<Ghost> = (v, where) => fields(v, where, GHOST);

const toolKindIn =
  (kinds: readonly ToolKind[]): Check<ToolKind> =>
  (v, where) =>
    kinds.includes(v as ToolKind) ? (v as ToolKind) : fail(where, `is not one of ${kinds.join(", ")}`);
/** An area's key where one is named: a top-level group, never the loose bucket. */
const areaName: Check<string> = (v, where) => {
  const k = name(v, where);
  const bad = areaKey(k);
  return bad ? fail(where, bad) : k;
};
const TOOL: Part = {
  checks: { tool: toolKindIn(TOOL_KINDS), docked: bool, session: name, area: orNull(areaName), placement: rect } satisfies Record<keyof ToolWindow, Check<unknown>>,
  required: ["tool", "docked"],
};
/** A tool window as landscape.json's format holds it, versions 2 to 3: no Pipeline window. */
const TOOL_V3: Part = { checks: { ...TOOL.checks, tool: toolKindIn(WRITTEN_TOOL_KINDS) }, required: TOOL.required };
/**
 * A tool window, its fields and what they say together: a docked one has no scope or place (it follows the
 * selection), and a placed one has its scope, a workspace tool its session and an area tool its area (a Pipeline window
 * the member it shows too, when it names one).
 */
const windowOf =
  (part: Part): Check<ToolWindow> =>
  (v, where) => {
    const t = fields<ToolWindow>(v, where, part);
    if (t.docked) {
      if (t.session !== undefined || t.area !== undefined || t.placement !== undefined) fail(where, "is docked, so it has no session, area or placement");
    } else if (isWorkspaceTool(t.tool)) {
      if (t.session === undefined) fail(`${where}.session`, "is missing");
      if (t.area === undefined) fail(`${where}.area`, "is missing");
    } else if (typeof t.area !== "string") fail(`${where}.area`, t.area === null ? `is null, but ${t.tool} is an area's` : "is missing");
    else if (t.session !== undefined && t.tool !== "pipeline") fail(where, `is an area's ${t.tool}, so it has no session`);
    return t;
  };
const toolWindow = windowOf(TOOL);
const toolWindowV3 = windowOf(TOOL_V3);
const CARD: Part = {
  checks: { area: areaName, shelf: name, artifact: name, placement: rect } satisfies Record<keyof ArtifactCard, Check<unknown>>,
  required: ["area", "shelf", "artifact"],
};
/** A room's id: 22 base64url characters. */
const ROOM_SHELF = /^[A-Za-z0-9_-]{22}$/;
const card: Check<ArtifactCard> = (v, where) => {
  const c = fields<ArtifactCard>(v, where, CARD);
  if (c.shelf !== areaShelf(c.area) && !ROOM_SHELF.test(c.shelf)) fail(`${where}.shelf`, `is neither a room's nor area:${c.area}`);
  return c;
};

/** The version a stored landscape says it is, when it says: a newer one can't be read here, and isn't corrupt. */
export function versionOf(v: unknown): number | null {
  return isObj(v) && typeof v.v === "number" ? v.v : null;
}

const version =
  (want: number): Check<number> =>
  (v, where) =>
    v === want ? want : fail(where, `is ${JSON.stringify(v)}, not ${want}`);
const V1_CHECKS = {
  v: version(1),
  migratedAt: str,
  tourDone: bool,
  workspaces: (v: unknown, where: string) => entries(v, where, rect),
  areas: (v: unknown, where: string) => entries(v, where, areaV3, areaKey),
  stacks: (v: unknown, where: string) => entries(v, where, stack, stackKey),
  ghosts: (v: unknown, where: string) => entries(v, where, ghost),
};
/** Version 1's landscape: what a file written before tool windows holds, and nothing more. */
const LANDSCAPE_V1: Part = { checks: V1_CHECKS, required: ["v", "workspaces", "areas", "stacks", "ghosts"] };
const V2_CHECKS = {
  ...V1_CHECKS,
  v: version(2),
  tools: (v: unknown, where: string) => entries(v, where, toolWindowV3),
  cards: (v: unknown, where: string) => entries(v, where, card),
};
/** Version 2's landscape: what a file written before wires holds, and nothing more. */
const LANDSCAPE_V2: Part = { checks: V2_CHECKS, required: [...LANDSCAPE_V1.required, "tools", "cards"] };
/**
 * `wires` is one field here, whatever it holds: its inside is shared/wires.ts's to read, entry by entry, so nothing in
 * it can get the layout moved aside as a file that isn't a landscape. It isn't required for the same reason.
 */
const V3_CHECKS = { ...V2_CHECKS, v: version(3), wires: (v: unknown) => v };
/** Version 3's landscape: what a file written before areas' chosen colours holds, and nothing more. What this version writes. */
const LANDSCAPE_V3: Part = { checks: V3_CHECKS, required: LANDSCAPE_V2.required };
/** Version 4's landscape, as 1.9.0's first build wrote it: areas' chosen colours and Pipeline windows inline. Read only. */
const LANDSCAPE: Part = {
  checks: {
    ...V3_CHECKS,
    v: version(LANDSCAPE_VERSION),
    areas: (v: unknown, where: string) => entries(v, where, area, areaKey),
    tools: (v: unknown, where: string) => entries(v, where, toolWindow),
  } satisfies Record<keyof Landscape | "wires", Check<unknown>>,
  required: LANDSCAPE_V3.required,
};

/** A stored format: each part's fields and the ones it requires. */
export type StoredFormat = Record<string, { fields: string[]; required: string[] }>;
const formatOf = (parts: Record<string, Part>): StoredFormat =>
  Object.fromEntries(Object.entries(parts).map(([k, p]) => [k, { fields: Object.keys(p.checks).sort(), required: [...p.required].sort() }]));
const EVERY_VERSION = { placement: PLACEMENT, repo: REPO, stack: STACK, ghost: GHOST, conversation: CONVERSATION };

/**
 * Each landscape.json format this version reads, by version. A test pins every one, so none can change without a new
 * version: a file of an older one is still read as it was written.
 */
export const LANDSCAPE_FORMATS: Readonly<Record<number, StoredFormat>> = {
  1: formatOf({ landscape: LANDSCAPE_V1, area: AREA_V3, ...EVERY_VERSION }),
  2: formatOf({ landscape: LANDSCAPE_V2, area: AREA_V3, tool: TOOL_V3, card: CARD, ...EVERY_VERSION }),
  3: formatOf({ landscape: LANDSCAPE_V3, area: AREA_V3, tool: TOOL_V3, card: CARD, ...EVERY_VERSION }),
  4: formatOf({ landscape: LANDSCAPE, area: AREA, tool: TOOL, card: CARD, ...EVERY_VERSION }),
};
/** The format this version writes landscape.json in (LANDSCAPE_WRITTEN_VERSION's). */
export const LANDSCAPE_FORMAT: StoredFormat = LANDSCAPE_FORMATS[LANDSCAPE_WRITTEN_VERSION];

/**
 * A landscape read from disk, checked whole: throws LandscapeShapeError naming the first field that's wrong. A file of
 * an earlier version is checked as that version (a field only a later one has makes it wrong) and read as this
 * version's with what that version didn't have empty: every placement it holds is kept as it is. The wire book stays
 * out of what this returns: the store reads it apart (parseWireBook), since a wire isn't layout and a change to one
 * mustn't look like a change to the layout.
 *
 * An area's colour that isn't one is the exception: it's dropped, said to `warn`, and the rest is read (withoutBadAccents).
 */
export function parseLandscape(v: unknown, warn: (message: string) => void = (m) => console.warn(`[mockingbird] ${m}`)): Landscape {
  const stored = versionOf(v);
  if (stored === 1) {
    const old = fields<Omit<Landscape, "v" | "tools" | "cards">>(v, "", LANDSCAPE_V1, false, "the landscape");
    return { ...old, v: LANDSCAPE_VERSION, tools: {}, cards: {} };
  }
  if (stored === 2) return { ...fields<Omit<Landscape, "v">>(v, "", LANDSCAPE_V2, false, "the landscape"), v: LANDSCAPE_VERSION };
  if (stored === 3) {
    const { wires: _book, ...layout } = fields<Omit<Landscape, "v"> & { wires?: unknown }>(v, "", LANDSCAPE_V3, false, "the landscape");
    return { ...layout, v: LANDSCAPE_VERSION };
  }
  const { wires: _book, ...layout } = fields<Landscape & { wires?: unknown }>(withoutBadAccents(v, warn), "", LANDSCAPE, false, "the landscape");
  return layout;
}

// ---- what landscape.json's written format can't hold --------------------------------------

/** The file beside landscape.json that holds what its written format can't (LandscapeAdditions). */
export const ADDITIONS_FILE = "landscape-additions.json";

/**
 * landscape-additions.json's format, numbered as landscape.json's is (LANDSCAPE_VERSION): a field a version doesn't
 * know makes the file unreadable there, so one that adds a field raises this, and an older one leaves the newer file
 * alone. 1: areas' chosen colours and Pipeline windows.
 */
export const ADDITIONS_VERSION = 1;

/**
 * What the landscape holds that landscape.json, written in 1.8's format (LANDSCAPE_WRITTEN_VERSION), can't. It's kept
 * beside it in landscape-additions.json, a file an older Mockingbird never reads or writes, so that one opens
 * landscape.json as its own and can change it. Each entry is keyed to what it's about in landscape.json (an area, a
 * window's id), and checked against it as it's read back (withAdditions).
 */
export interface LandscapeAdditions {
  v: typeof ADDITIONS_VERSION;
  /** By area key: the area's fields landscape.json's format lacks. */
  areas: Record<string, AreaAddition>;
  /** By window id, in the order of the landscape's `tools`: the windows of a kind its format lacks (WRITTEN_TOOL_KINDS). */
  tools: Record<string, ToolAddition>;
}

export interface AreaAddition {
  accent?: number;
}

export interface ToolAddition {
  window: ToolWindow;
  /** The window landscape.json holds that this one came before in `tools`, whose order is a dock's; absent: after them all. */
  before?: string;
  /** Its area's rectangle when it was written, for a placed window with a place: the area moved since takes it along. */
  areaAt?: Rect;
}

export const emptyAdditions = (): LandscapeAdditions => ({ v: ADDITIONS_VERSION, areas: {}, tools: {} });
export const noAdditions = (a: LandscapeAdditions): boolean => Object.keys(a.areas).length === 0 && Object.keys(a.tools).length === 0;

const ADDED_AREA: Part = { checks: { accent } satisfies Record<keyof AreaAddition, Check<unknown>>, required: [] };
const ADDED_TOOL: Part = { checks: { window: toolWindow, before: name, areaAt: rect } satisfies Record<keyof ToolAddition, Check<unknown>>, required: ["window"] };
const addedTool: Check<ToolAddition> = (v, where) => {
  const t = fields<ToolAddition>(v, where, ADDED_TOOL);
  if (WRITTEN_TOOL_KINDS.includes(t.window.tool)) fail(`${where}.window.tool`, `is ${t.window.tool}, which landscape.json holds`);
  if (t.areaAt !== undefined && (t.window.docked || t.window.placement === undefined)) fail(`${where}.areaAt`, "is only for a placed window with a place");
  return t;
};
const ADDITIONS: Part = {
  checks: {
    v: version(ADDITIONS_VERSION),
    areas: (v, where) => entries(v, where, (x, w) => fields<AreaAddition>(x, w, ADDED_AREA), areaKey),
    tools: (v, where) => entries(v, where, addedTool),
  } satisfies Record<keyof LandscapeAdditions, Check<unknown>>,
  required: ["v", "areas", "tools"],
};

/** landscape-additions.json's format, pinned by a test under ADDITIONS_VERSION as landscape.json's are. */
export const ADDITIONS_FORMAT: StoredFormat = formatOf({ additions: ADDITIONS, area: ADDED_AREA, tool: ADDED_TOOL, window: TOOL, placement: PLACEMENT });

/**
 * landscape-additions.json read from disk, checked whole as parseLandscape checks landscape.json: throws
 * LandscapeShapeError naming the first thing that's wrong, a field this version doesn't know included. An area's colour
 * that isn't one is the same exception: dropped, said to `warn`. A newer version's file is the store's to leave alone
 * before this is asked.
 */
export function parseAdditions(v: unknown, warn: (message: string) => void): LandscapeAdditions {
  return fields(withoutBadAccents(v, warn, ADDITIONS_FILE), "", ADDITIONS, false, "the file");
}

/** A landscape as landscape.json holds it, in the written format (LANDSCAPE_WRITTEN_VERSION); the wire book goes beside it. */
export type StoredLandscape = Omit<Landscape, "v"> & { v: typeof LANDSCAPE_WRITTEN_VERSION };

/**
 * Landscape `l` as it's saved: what landscape.json's written format holds, and the rest as additions. The first is
 * checked as that format before it's handed back, so nothing an older Mockingbird would set aside is ever written: a
 * field added to the model and not moved into the additions throws here.
 */
export function storedLandscape(l: Landscape): { landscape: StoredLandscape; additions: LandscapeAdditions } {
  const additions = emptyAdditions();
  const areas: Record<string, Area> = {};
  for (const [k, a] of Object.entries(l.areas)) {
    const { accent: chosen, ...rest } = a;
    put(areas, k, rest);
    if (chosen !== undefined) put(additions.areas, k, { accent: chosen });
  }
  const tools: Record<string, ToolWindow> = {};
  let waiting: ToolAddition[] = [];
  for (const [id, w] of Object.entries(l.tools)) {
    if (WRITTEN_TOOL_KINDS.includes(w.tool)) {
      put(tools, id, w);
      for (const t of waiting) t.before = id;
      waiting = [];
      continue;
    }
    const at = !w.docked && w.placement && typeof w.area === "string" ? own(l.areas, w.area) : undefined;
    const t: ToolAddition = { window: w, ...(at ? { areaAt: { x: at.x, y: at.y, w: at.w, h: at.h } } : {}) };
    put(additions.tools, id, t);
    waiting.push(t);
  }
  const landscape = fields<StoredLandscape>({ ...l, v: LANDSCAPE_WRITTEN_VERSION, areas, tools }, "", LANDSCAPE_V3, false, "the landscape as saved");
  return { landscape, additions };
}

/** What withAdditions is told by and tells. */
export interface AdditionsContext {
  /** Said for each addition dropped or changed to fit landscape.json as it is. */
  warn: (message: string) => void;
  /** Whether session `id` is still this Mac's or a teammate's. Without it, a Pipeline window's member is kept as it is. */
  sessionKnown?: (id: string) => boolean;
}

/**
 * Landscape `l`, read from landscape.json, with additions `a` merged in. landscape.json may have changed since `a` was
 * written (an older Mockingbird changes it alone, and a crash between the store's two writes leaves `a` a save ahead
 * of it), so each entry is checked against `l` as it is, and one that doesn't fit is dropped or changed, said to `warn`:
 * - an area's colour goes when there's no such area now (renamed or removed); a version 4 file's own colour for an
 *   area is kept over it;
 * - a window goes when its id is landscape.json's now (a window or card made under it) or, placed, when its area is
 *   gone. Its area moved or resized, it moves with the area's corner, and is placed anew in it when it doesn't fit
 *   there then. A Pipeline window lets go of a member that's gone (sessionKnown), showing another of its pipelines.
 * - a window goes back among landscape.json's where it was in `tools` (a dock's order): before the one it came before,
 *   or after them all when that one's gone.
 */
export function withAdditions(l: Landscape, a: LandscapeAdditions, o: AdditionsContext): Landscape {
  const say = (what: string) => o.warn(`${ADDITIONS_FILE}: ${what}`);
  const gone = (key: string) => `landscape.json has no area ${JSON.stringify(key)} now (it was renamed or removed since)`;
  const areas = { ...l.areas };
  for (const [k, add] of Object.entries(a.areas)) {
    const cur = own(l.areas, k);
    if (!cur) {
      say(`the colour of area ${JSON.stringify(k)} is dropped: ${gone(k)}`);
      continue;
    }
    if (add.accent === undefined) continue;
    if (cur.accent === undefined) put(areas, k, { ...cur, accent: add.accent });
    else if (cur.accent !== add.accent) say(`area ${JSON.stringify(k)}'s colour ${add.accent} is dropped for the one landscape.json holds itself (${cur.accent})`);
  }
  const order = Object.keys(l.tools);
  const tools: Record<string, ToolWindow> = { ...l.tools };
  for (const [id, add] of Object.entries(a.tools)) {
    let w = add.window;
    const what = `the ${TOOL_NAME[w.tool]} window ${JSON.stringify(id)}`;
    if (Object.hasOwn(l.tools, id) || Object.hasOwn(l.cards, id)) {
      if (!same(own(l.tools, id), w)) say(`${what} is dropped: landscape.json has a window or card under its id now`);
      continue;
    }
    if (!w.docked && typeof w.area === "string") {
      const area = own(l.areas, w.area);
      if (!area) {
        say(`${what} is dropped: ${gone(w.area)}`);
        continue;
      }
      if (w.placement && add.areaAt && !same(add.areaAt, { x: area.x, y: area.y, w: area.w, h: area.h })) {
        const moved = { ...w.placement, x: w.placement.x + area.x - add.areaAt.x, y: w.placement.y + area.y - add.areaAt.y };
        if (within(moved, area)) w = { ...w, placement: moved };
        else {
          const { placement: _old, ...placedAnew } = w;
          w = placedAnew;
          say(`${what} is placed anew in area ${JSON.stringify(w.area)}: the area changed since, and its place doesn't fit in it now`);
        }
      }
      if (w.session !== undefined && !isWorkspaceTool(w.tool) && o.sessionKnown && !o.sessionKnown(w.session)) {
        const { session: member, ...without } = w;
        w = without;
        say(`${what} lets go of session ${JSON.stringify(member)}, which is gone: it shows another of its area's pipelines`);
      }
    }
    const before = add.before === undefined ? -1 : order.indexOf(add.before);
    order.splice(before < 0 ? order.length : before, 0, id);
    put(tools, id, w);
  }
  const ordered: Record<string, ToolWindow> = {};
  for (const id of order) put(ordered, id, own(tools, id)!);
  return { ...l, areas, tools: ordered };
}

// ---- patches ----------------------------------------------------------------------------

/**
 * One change to the landscape, as a window sends it: only what changed.
 * A null entry removes it (one that isn't there is left as it is), and an
 * undefined entry or field changes nothing. Areas and stacks merge field by
 * field (collapsing an area leaves its repos alone), so a new one has to come
 * whole; a placement, a ghost, a tool window or a card is replaced whole.
 * `migratedAt: null` clears it, so the grid's layout is read in again, and
 * an area's `accent: null` takes its chosen colour away.
 */
export interface LandscapePatch {
  workspaces?: Record<string, Placement | null>;
  areas?: Record<string, AreaPatch | null>;
  stacks?: Record<string, Partial<Stack> | null>;
  ghosts?: Record<string, Ghost | null>;
  tools?: Record<string, ToolWindow | null>;
  cards?: Record<string, ArtifactCard | null>;
  migratedAt?: string | null;
  tourDone?: boolean;
}

/** A change to one area: the fields it sets, and `accent: null` to go back to its automatic colour. */
export type AreaPatch = Partial<Omit<Area, "accent">> & { accent?: number | null };

/** The records a patch changes entry by entry, in the order a patch is applied. */
export const PATCH_RECORDS = ["workspaces", "areas", "stacks", "ghosts", "tools", "cards"] as const;

const PATCH: Part = {
  checks: {
    workspaces: (v, where) => entries(v, where, orNull(rect)),
    areas: (v, where) => entries(v, where, orNull((x, w) => fields<AreaPatch>(x, w, AREA_PATCH, true)), areaKey),
    stacks: (v, where) => entries(v, where, orNull((x, w) => fields<Partial<Stack>>(x, w, STACK, true)), stackKey),
    ghosts: (v, where) => entries(v, where, orNull(ghost)),
    tools: (v, where) => entries(v, where, orNull(toolWindow)),
    cards: (v, where) => entries(v, where, orNull(card)),
    migratedAt: orNull(str),
    tourDone: bool,
  } satisfies Record<keyof LandscapePatch, Check<unknown>>,
  required: [],
};

/** A patch from another process, checked: throws LandscapeShapeError naming what's wrong. Whether a new area or stack is whole is applyPatch's to check. */
export function parsePatch(v: unknown): LandscapePatch {
  return fields(v, "", PATCH, true, "the patch");
}

const defined = (o: object): Record<string, unknown> => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined));
/** A merged entry's fields: a null one (an area's `accent: null`) is taken away. No stored field holds null itself. */
const unset = (o: object): Record<string, unknown> => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== null));

function merged<T>(cur: Record<string, T>, changes: Record<string, unknown> | undefined, where: string, check: Check<T>, partial: boolean, key?: KeyCheck): Record<string, T> {
  if (!changes) return cur;
  const out = { ...cur };
  for (const [k, change] of Object.entries(record(changes, where))) {
    const at = `${where}[${JSON.stringify(k)}]`;
    const bad = key?.(k);
    if (bad) fail(where, `has a key that ${bad} (${JSON.stringify(k)})`);
    if (change === undefined) continue;
    if (change === null) delete out[k];
    else if (!partial) put(out, k, check(change, at));
    else if (Object.hasOwn(out, k)) put(out, k, check(unset({ ...out[k], ...defined(record(change, at)) }), at));
    else {
      try {
        put(out, k, check(unset(defined(record(change, at))), at));
      } catch (err) {
        if (!(err instanceof LandscapeShapeError)) throw err;
        throw new LandscapeShapeError(at, `isn't on the landscape, so the patch has to give all of it (${err.message})`);
      }
    }
  }
  return out;
}

/**
 * The landscape after `patch`, as a new object (the old one is untouched).
 * Every entry it makes or changes is checked whole; throws
 * LandscapeShapeError, changing nothing, when one isn't: a new area needs its
 * rectangle and repos, a new stack its tab and placement. Undefined entries
 * and fields change nothing, as they do once parsePatch has read them.
 */
export function applyPatch(l: Landscape, patch: LandscapePatch): Landscape {
  const out: Landscape = {
    ...l,
    workspaces: merged(l.workspaces, patch.workspaces, "workspaces", rect, false),
    areas: merged(l.areas, patch.areas, "areas", area, true, areaKey),
    stacks: merged(l.stacks, patch.stacks, "stacks", stack, true, stackKey),
    ghosts: merged(l.ghosts, patch.ghosts, "ghosts", ghost, false),
    tools: merged(l.tools, patch.tools, "tools", toolWindow, false),
    cards: merged(l.cards, patch.cards, "cards", card, false),
  };
  if (patch.migratedAt === null) delete out.migratedAt;
  else if (patch.migratedAt !== undefined) out.migratedAt = str(patch.migratedAt, "migratedAt");
  if (patch.tourDone !== undefined) out.tourDone = bool(patch.tourDone, "tourDone");
  return out;
}

/**
 * What renaming group `from` to `to` does to the landscape, as renameGroup renames (prefix-aware: "from/sub" becomes
 * "to/sub"): its area and stacks are keyed by the new name where they sit, and its ghosts' groups follow. Renaming
 * onto a group that has an area already merges into it: `from`'s area goes, and the places of its workspaces and
 * stacks are dropped, so each is placed in the area it joined as a new one is. Those are `members` (the sessions that
 * were in it, wherever they sit) and every place inside its area: teammates' sessions, which `members` can't name,
 * included. A name that can't key an area (loose, or a sub-group) drops the area and leaves the places. Null when the
 * landscape holds nothing of `from`'s.
 *
 * `closed` are this Mac's closed sessions, of any group (a ghost lying inside an area is in it): in a merge their places
 * inside its area, and the stacks their tabs are in, are kept, moved into the area joined (mergeClosedInto), so they
 * stay ghosts there rather than going to the Closed sessions list.
 *
 * Its placed tool windows and artifact cards go with it: their area is the new name, and in a merge they're placed
 * anew in the area they joined. Where the new name can't key an area, its cards and its Artifacts and Chat windows
 * go (they're the area's), and its other windows stay where they are, loose.
 */
export function renameAreaPatch(l: Landscape, from: string, to: string, members: readonly string[], closed: readonly Pick<SessionInfo, "id" | "taskGroup">[] = []): LandscapePatch | null {
  const remap = (g: string) => (g === from ? to : g.startsWith(`${from}/`) ? to + g.slice(from.length) : g);
  const patch = emptyPatch();
  const area = own(l.areas, from);
  const allAreas = new Map(Object.entries(l.areas));
  const inFrom = (r: Rect) => holdingArea(allAreas, r) === from;
  const merge = !!area && Object.hasOwn(l.areas, to);
  const closedIds = new Set(closed.map((s) => s.id));
  const closedStacks = new Set(closed.map(stackKeyOf).filter((k): k is string => !!k));
  /** Closed sessions' places, and their stacks', moving into the area joined in a merge: each with how it's put there. */
  const moving: { r: Rect; to: (r: Rect) => void }[] = [];
  if (area && from !== to) {
    put(patch.areas, from, null);
    if (!merge && areaKey(to) === null) put(patch.areas, to, area);
    if (merge) {
      for (const [id, r] of Object.entries(l.workspaces)) {
        if (!members.includes(id) && !inFrom(r)) continue;
        if (closedIds.has(id) && inFrom(r)) moving.push({ r, to: (at) => put(patch.workspaces, id, at) });
        else put(patch.workspaces, id, null);
      }
    }
  }
  for (const [k, s] of Object.entries(l.stacks)) {
    const nk = remap(k);
    if (nk === k) {
      // another group's stack lying inside the area goes as a place there does: moved along if it's closed, else let go
      if (merge && from !== to && inFrom(s.placement)) {
        if (closedStacks.has(k)) moving.push({ r: s.placement, to: (at) => put(patch.stacks, k, { ...s, placement: at }) });
        else put(patch.stacks, k, null);
      }
      continue;
    }
    put(patch.stacks, k, null);
    const keyed = stackKeyOf({ taskGroup: nk }) === nk && !Object.hasOwn(l.stacks, nk);
    if (!merge && keyed) put(patch.stacks, nk, s);
    else if (merge && keyed && area && closedStacks.has(k) && inFrom(s.placement)) moving.push({ r: s.placement, to: (at) => put(patch.stacks, nk, { ...s, placement: at }) });
  }
  if (merge && moving.length) mergeClosedInto(l, patch, from, to, moving);
  for (const [id, g] of Object.entries(l.ghosts)) {
    const ng = remap(g.group);
    if (ng !== g.group) put(patch.ghosts, id, { ...g, group: ng });
  }
  if (from !== to) {
    const keyable = areaKey(to) === null;
    const rehome = <T extends { placement?: Placement }>(x: T): T => {
      if (!merge) return x;
      const { placement: _, ...rest } = x;
      return rest as T;
    };
    for (const [id, t] of Object.entries(l.tools)) {
      if (t.docked || t.area !== from) continue;
      if (keyable) put(patch.tools, id, rehome({ ...t, area: to }));
      else put(patch.tools, id, isWorkspaceTool(t.tool) ? { ...t, area: null } : null);
    }
    for (const [id, c] of Object.entries(l.cards)) {
      if (c.area !== from) continue;
      // an area's own artifacts move with its rename (areaArtifacts.ts), so its cards' shelf does too
      put(patch.cards, id, keyable ? rehome({ ...c, area: to, shelf: c.shelf === areaShelf(from) ? areaShelf(to) : c.shelf }) : null);
    }
  }
  return finishPatch(patch);
}

// ---- what's kept where, and pushing it aside ------------------------------------------------------------------

/** Every record of a patch, there to be written into. */
export type FullPatch = Required<Pick<LandscapePatch, (typeof PATCH_RECORDS)[number]>>;
export const emptyPatch = (): FullPatch => ({ workspaces: {}, areas: {}, stacks: {}, ghosts: {}, tools: {}, cards: {} });
/** The patch written, with only the records it touched; null when it touched none. */
export const finishPatch = (p: FullPatch): LandscapePatch | null => {
  const out: LandscapePatch = {};
  for (const k of PATCH_RECORDS) if (Object.keys(p[k]).length) Object.assign(out, { [k]: p[k] });
  return Object.keys(out).length ? out : null;
};

/** The area of `areas` that holds place `r`, LOOSE_GROUP for none: what a place's area means wherever it's asked (keptIn, a ghost's, a merge's). */
export const holdingArea = (areas: ReadonlyMap<string, Rect>, r: Rect): string => [...areas].find(([, a]) => within(r, a))?.[0] ?? LOOSE_GROUP;

/** `read()`, unless `inPatch` says the patch dropped it. */
const unlessDropped = <T>(inPatch: T | null | undefined, read: () => Rect | null): Rect | null => (inPatch === null ? null : read());

/**
 * Something kept on the landscape besides an area and the workspaces shown: the place of a session or stack not shown,
 * a ghost, a tool window or an artifact card. `area` is the area it's in as stored (LOOSE_GROUP for none), judged once
 * for a layout pass or a gesture, so no move is judged from where another has already put it. `at` is where `p` has it
 * now, else where it's laid out (`laid`) or stored, and null once `p` has dropped it, so a move never brings it back; `to` puts it at a place in `p`. Places of sessions not shown and
 * ghosts are `passive`: nothing draws them, so they're pushed aside but push nothing.
 */
export type Kept = { key: string; area: string; passive: boolean; at: (p: FullPatch) => Rect | null; to: (p: FullPatch, r: Rect) => void };

/**
 * What's kept on `l` besides the workspaces `shown`, each with the area it's in, read now from `l` as stored and
 * `areas`, a layout's areas by key: resolveLayout's once it has formed those its groups need and before it moves any
 * (keptOf: a gesture's, the ones that layout ended with). A place is in the area holding it; a ghost in its group's, a
 * window or a card in the one it names, and in none when that area isn't one of `areas`, as each is drawn. Gestures,
 * resolveLayout and making room beside a workspace all go by this one reading. `laid`: where the layout put windows
 * and cards the file has no place for ("tool:<id>", "card:<id>").
 */
export function keptIn(l: Landscape, areas: ReadonlyMap<string, Rect>, shown: { ids: ReadonlySet<string>; stacks: ReadonlySet<string> }, laid: ReadonlyMap<string, Rect> = new Map()): Kept[] {
  const named = (key: string | null) => (key !== null && areas.has(key) ? key : LOOSE_GROUP);
  const out: Kept[] = [];
  for (const [id, r] of Object.entries(l.workspaces)) {
    if (!shown.ids.has(id)) out.push({ key: `place:${id}`, area: holdingArea(areas, r), passive: true, at: (p) => unlessDropped(own(p.workspaces, id), () => own(p.workspaces, id) ?? r), to: (p, to) => put(p.workspaces, id, to) });
  }
  for (const [sk, st] of Object.entries(l.stacks)) {
    if (!shown.stacks.has(sk)) out.push({ key: `stack:${sk}`, area: holdingArea(areas, st.placement), passive: true, at: (p) => unlessDropped(own(p.stacks, sk), () => own(p.stacks, sk)?.placement ?? st.placement), to: (p, to) => put(p.stacks, sk, { ...st, placement: to }) });
  }
  for (const [id, g] of Object.entries(l.ghosts)) {
    out.push({ key: `ghost:${id}`, area: named(areaKeyOf({ taskGroup: g.group })), passive: true, at: (p) => unlessDropped(own(p.ghosts, id), () => own(p.ghosts, id)?.placement ?? g.placement), to: (p, to) => put(p.ghosts, id, { ...g, placement: to }) });
  }
  for (const [id, t] of Object.entries(l.tools)) {
    if (t.docked) continue;
    const now = (p: FullPatch) => own(p.tools, id) ?? t;
    out.push({ key: `tool:${id}`, area: named(t.area ?? null), passive: false, at: (p) => unlessDropped(own(p.tools, id), () => now(p).placement ?? laid.get(`tool:${id}`) ?? null), to: (p, to) => put(p.tools, id, { ...now(p), placement: to }) });
  }
  for (const [id, c] of Object.entries(l.cards)) {
    const now = (p: FullPatch) => own(p.cards, id) ?? c;
    out.push({ key: `card:${id}`, area: named(c.area), passive: false, at: (p) => unlessDropped(own(p.cards, id), () => now(p).placement ?? laid.get(`card:${id}`) ?? null), to: (p, to) => put(p.cards, id, { ...now(p), placement: to }) });
  }
  return out;
}

export const NONE_LEAVING: ReadonlySet<string> = new Set();

/** What's kept in area `key` (`kept`), but what's in `leaving`, moved by `dx`, `dy` in `p`, from where `p` has it already. */
export function shiftKept(p: FullPatch, kept: readonly Kept[], key: string, dx: number, dy: number, leaving: ReadonlySet<string>): void {
  if (!dx && !dy) return;
  for (const k of kept) {
    if (k.area !== key || leaving.has(k.key)) continue;
    const r = k.at(p);
    if (r) k.to(p, shifted(r, dx, dy));
  }
}

/** What's kept in no area (`kept`), but what's in `leaving`, as pushAside pushes it, moving in `p`. */
export function looseOf(p: FullPatch, kept: readonly Kept[], leaving: ReadonlySet<string>): Pushed[] {
  const out: Pushed[] = [];
  for (const k of kept) {
    const r = k.area === LOOSE_GROUP && !leaving.has(k.key) ? k.at(p) : null;
    if (r) out.push({ rect: r, passive: k.passive, move: (dx, dy) => k.to(p, shifted(k.at(p)!, dx, dy)) });
  }
  return out;
}
/** Something pushAside can push that isn't an area, whether it's `passive` (pushed, pushing nothing), and how it moves. */
export type Pushed = { rect: Rect; passive: boolean; move: (dx: number, dy: number) => void };
export const AREA_KEY = "area\n";
export const LOOSE_KEY = "loose\n";
/** pushAside's gap between two of its keys: areas keep AREA_GAP apart, what's in no area GAP from anything. */
export const apartOf = (a: string, b: string) => (a.startsWith(AREA_KEY) && b.startsWith(AREA_KEY) ? AREA_GAP : GAP);
/** The areas and the loose things as pushAside takes them, keyed apart so a name can't collide. */
export function pushRects(areas: Iterable<[string, Rect]>, loose: readonly Pushed[]): Record<string, Rect> {
  const rects: Record<string, Rect> = {};
  for (const [k, a] of areas) put(rects, AREA_KEY + k, a);
  loose.forEach((x, i) => put(rects, LOOSE_KEY + i, x.rect));
  return rects;
}

/**
 * Push from areas `still` (which stay where they are, the first first): other `areas`, each moved by `moveArea` with
 * everything in it, and the `loose` things, each moving itself (a passive one pushes nothing).
 */
export function pushAll(areas: Iterable<[string, Rect]>, loose: readonly Pushed[], still: readonly string[], moveArea: (key: string, dx: number, dy: number) => void): void {
  const passive = new Set(loose.flatMap((x, i) => (x.passive ? [LOOSE_KEY + i] : [])));
  for (const [k, m] of Object.entries(pushAside(pushRects(areas, loose), still.map((s) => AREA_KEY + s), apartOf, passive))) {
    if (k.startsWith(AREA_KEY)) moveArea(k.slice(AREA_KEY.length), m.dx, m.dy);
    else loose[Number(k.slice(LOOSE_KEY.length))].move(m.dx, m.dy);
  }
}

/**
 * A merge's closed sessions' places (`moving`, inside area `from`) moved into area `to`, written into `patch`: each
 * where it sat in `from` as measured from its corner, when that's inside `to`'s padding and clear of what's there;
 * otherwise where a new workspace goes (placeNew), `to` growing to hold it. Grown, `to` stays where it is and what's in
 * its way is pushed aside: other areas with everything in them, and what's in no area (pushAll), as resolveLayout does
 * for an area that grows. What the merge has dropped stays dropped (keptIn's `at`).
 */
function mergeClosedInto(l: Landscape, patch: FullPatch, from: string, to: string, moving: readonly { r: Rect; to: (r: Rect) => void }[]): void {
  const src = l.areas[from];
  const target = l.areas[to];
  const placed = (r: Rect | undefined): r is Rect => !!r;
  const occupied: Rect[] = [
    ...Object.values(l.workspaces),
    ...Object.values(l.stacks).map((s) => s.placement),
    ...Object.values(l.tools).map((t) => (t.docked ? undefined : t.placement)).filter(placed),
    ...Object.values(l.cards).map((c) => c.placement).filter(placed),
  ].filter((r) => overlaps(r, target, 0));
  let grown: Area = target;
  for (const m of [...moving].sort((a, b) => a.r.y - b.r.y || a.r.x - b.r.x)) {
    const same = shifted(m.r, target.x - src.x, target.y - src.y);
    const insideTo = same.x >= target.x + AREA_PAD && same.y >= target.y + AREA_HEADER && same.x + same.w <= target.x + target.w - AREA_PAD && same.y + same.h <= target.y + target.h - AREA_PAD;
    const at = insideTo && !occupied.some((o) => overlaps(same, o, GAP - 1e-6)) ? same : placeNew({ w: m.r.w, h: m.r.h }, occupied, grown);
    m.to(at);
    occupied.push(at);
    grown = fitAreaTo(grown, [at]);
  }
  if (grown === target) return;
  put(patch.areas, to, { w: grown.w, h: grown.h });
  // what's in the way of `to` grown: other areas, each with what's in it, and what's in no area, read as everywhere else
  // (keptIn). Main has no layout to say what's drawn, so every place counts as not shown: pushed aside, pushing nothing
  const kept = keptIn(l, new Map(Object.entries(l.areas)), { ids: new Set(), stacks: new Set() });
  const areas = Object.entries(l.areas).filter(([k]) => k !== from).map(([k, a]): [string, Rect] => [k, k === to ? grown : a]);
  pushAll(areas, looseOf(patch, kept, NONE_LEAVING), [to], (k, dx, dy) => {
    put(patch.areas, k, { ...(own(patch.areas, k) ?? {}), x: l.areas[k].x + dx, y: l.areas[k].y + dy });
    shiftKept(patch, kept, k, dx, dy, NONE_LEAVING);
  });
}

/**
 * What reopening closed session `s` lets go of: its place (or its stack's) when that lies outside its own area, as a
 * merge or its area moving on can leave it. Running, it's in its group's area wherever it is, so dragging that area would
 * leave it behind; with no place it's placed anew there. With no area of its own a place stays if it's free, and the
 * area forms round it; loose, one inside an area goes. Null when there's nothing to let go.
 */
export function reopenPatch(l: Landscape, s: Pick<SessionInfo, "id" | "taskGroup">): LandscapePatch | null {
  const sk = stackKeyOf(s);
  const stack = sk ? own(l.stacks, sk) : undefined;
  const place = stack?.placement ?? own(l.workspaces, s.id);
  if (!place) return null;
  const mine = own(l.areas, areaKeyOf(s));
  if (mine ? within(place, mine) : holdingArea(new Map(Object.entries(l.areas)), place) === LOOSE_GROUP) return null;
  return stack ? { stacks: { [sk!]: null } } : { workspaces: { [s.id]: null } };
}

/** The same value: objects by their entries in any order, arrays in order. */
function same(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (Array.isArray(a) || Array.isArray(b)) return Array.isArray(a) && Array.isArray(b) && a.length === b.length && a.every((x, i) => same(x, b[i]));
  if (!isObj(a) || !isObj(b)) return false;
  const ka = Object.keys(a);
  return ka.length === Object.keys(b).length && ka.every((k) => Object.hasOwn(b, k) && same(a[k], b[k]));
}

/** Whether two landscapes hold the same: a patch that leaves one so changes nothing. */
export const sameLandscape = (a: Landscape, b: Landscape): boolean => same(a, b);

// ---- what crosses IPC ---------------------------------------------------------------------

/**
 * Something wrong with landscape.json that the window shows as a banner:
 * - corrupt: it wasn't a landscape; it was moved to `movedTo` and the layout starts over;
 * - unreadable: reading it failed (the disk, or too many open files): it's left as it is, read again with the
 *   next change, and the layout shown meanwhile is a stand-in, empty, whose changes aren't saved; nothing should
 *   be migrated into it;
 * - dropped: it could be read again, and the changes made to the stand-in were dropped for the file's layout;
 * - newer: a newer Mockingbird wrote it; it's left as it is;
 * - save: the latest changes couldn't be written; they're kept and tried again with the next change and on quit;
 * - additions: landscape-additions.json, beside it, couldn't be used (ADDITIONS_FILE): moved to `movedTo` when it
 *   wasn't additions, else left as it is (a newer one, or one that couldn't be read or moved) and not written this run.
 *   The layout is read and saved either way, without what that file holds.
 * With `readOnly`, the file is left as it is: changes this run are kept in memory and never written.
 */
export interface LandscapeProblem {
  kind: "corrupt" | "unreadable" | "dropped" | "newer" | "save" | "additions";
  message: string;
  file: string;
  movedTo?: string;
  readOnly?: boolean;
}

/**
 * `landscape:get`'s answer, and `landscape:update`'s. `rev` counts the
 * changes made since the app started. `problems` holds at most one problem
 * from reading the file, one from dropping a stand-in's changes, and one
 * from the latest save.
 */
export interface LandscapeState {
  landscape: Landscape;
  rev: number;
  problems: LandscapeProblem[];
}

/**
 * `landscape:changed`, sent to every window. Revision `rev` was made by
 * `patch` (applied with applyPatch, in order), or by replacing the landscape
 * whole with `landscape` (the file read again); with neither, only `problems`
 * changed. A window that sees a gap in `rev` has missed one and gets the
 * landscape again.
 */
export interface LandscapeChange {
  rev: number;
  patch: LandscapePatch | null;
  landscape?: Landscape;
  problems: LandscapeProblem[];
}
