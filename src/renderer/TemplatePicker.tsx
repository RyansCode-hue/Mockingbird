import React, { Fragment, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { Modal } from "./Modal";
import { Pick, Select, type SelectOption } from "./Menu";
import { RepoPick } from "./RepoPick";
import { ticketsByColumn, useAdoTickets, useRepoBranches } from "./tickets";
import { ANSWER_SETTLE_MS, useHeldOff, useOpenSettle } from "./answerGuard";
import { baseName } from "../shared/paths";
import { isErr, AGENT_NAME, type AgentKind, type IpcResult, type ModelCatalog } from "../shared/types";
import { carriesWork, templateOf, WIRE_WHENS, type WireGate, type WireWhen } from "../shared/wires";
import {
  asShown,
  flowOf,
  automaticGates,
  BUILT_IN_TEMPLATE,
  LAY_OUT_MAX,
  layOutPlan,
  startsAtOrchestrator,
  templateRefusal,
  ticketLine,
  ticketsTaken,
  ROOM_ASKS,
  type LayOutPlan,
  type LayOutRequest,
  type TemplateBody,
  type TemplateDraft,
  type TemplateList,
  type TemplateStep,
  type TemplateWire,
} from "../shared/pipelineTemplates";
import { checkPlan, ME, ORCHESTRATOR_TICKETS_MAX, PLAN_MAX, planFlags, provenanceOf, type Plan, type PlanLayOut, type PlanShownAt, type PlanStep, type PlanView, type PlanWire } from "../shared/plans";
import { agoShort } from "../shared/format";
import { ticketLanes } from "./landscapeModel";
import type { TicketRow } from "../shared/pipelineEdit";

/**
 * The template picker (docs/landscape-wires.md, W9; section 5's WireTemplates.dc.html A) and Save as template's dialog,
 * which shows a chain the same way. Everything a template does is on screen before Lay out, and what's laid out or
 * saved is exactly that (asShown): each step's agent, model, effort and prompt whole (editable), its folder, what each
 * wire into it carries (its What flows whole and editable, and its files), an automatic gate called out with Make it
 * ask, a terminal's command flagged as one, and where it all goes in the foot.
 *
 * Lay out is one deliberate act: it takes no click for ANSWER_SETTLE_MS after the dialog opens or after the template
 * shown changes, never a double click's second, no key of a burst begun before the dialog opened, and no held ⌘↵ (the
 * dialog guard, useOpenSettle); it runs once until main answers. As the dialog closes, the keyboard never goes to a
 * terminal: the landscape (`home`) gets it.
 */

/** Never back to a terminal: what had the keyboard as a dialog here opened may have been one, and it's out of sight now. */
const notToTerminal =
  (home: () => HTMLElement | null) =>
  (to: HTMLElement): boolean => {
    if (!to.closest(".xterm")) return true;
    home()?.focus({ preventScroll: true });
    return false;
  };

// ---- the chain drawn small ---------------------------------------------------------------------

const BOX_H = 38;
const TERM_H = 24;
const COL_GAP = 24;
const ROW_GAP = 20;
/** Room for a loop drawn over the steps or under them, its chip at the curve's far point. */
const LOOP_ROOM = 34;

export interface SketchBox {
  key: string;
  name: string;
  sub: string;
  x: number;
  y: number;
  w: number;
  h: number;
  terminal: boolean;
  /** It runs once per ticket: drawn as a stack of them. */
  perTicket?: boolean;
}
export interface SketchPath {
  d: string;
  kind: "handoff" | "feedback" | "context" | "worktree";
  /** Its label: `x` is its centre, `y` its top. */
  chip: { x: number; y: number; text: string; tone: "amber" | "plain" } | null;
}
export interface Sketch {
  w: number;
  h: number;
  boxes: SketchBox[];
  paths: SketchPath[];
  /** A chain on several tickets, a ticket to a row: each lane's ticket (null: steps on none), its title, and its rows. */
  lanes?: SketchLane[];
}
export interface SketchLane {
  ticket: string | null;
  title: string | null;
  y: number;
  h: number;
}
/** What a plan's sketch knows of its tickets: each box's (by step key; null on none) and each ticket's title. */
export interface SketchTickets {
  of: ReadonlyMap<string, string | null>;
  titles: ReadonlyMap<string, string | null>;
}

/**
 * Template `b` drawn small, `width` wide (WireTemplates.dc.html A): agents in columns by the longest path of handoffs
 * into each, a column's steps one under another, each terminal under its agent; handoffs across, a feedback loop under
 * the steps with its rounds, a context link dashed, a shared worktree the thick stub. An automatic gate (`plan`'s gate
 * in force) is the amber chip on its wire.
 *
 * A loop's chip never sits on a step: with steps stacked in a column, one between two top-row steps goes over the
 * steps, and any other goes under all of them (under only its own two, it would run into the row below).
 *
 * Given `tickets` (a plan's), a chain whose agents are on two or more tickets is drawn a ticket to a row (laneSketch).
 */
export function chainSketch(b: TemplateBody, plan: LayOutPlan, width: number, tickets?: SketchTickets): Sketch {
  const agents = b.steps.filter((s) => s.agent !== "terminal");
  const col = new Map<string, number>();
  const colOf = (k: string, seen: Set<string> = new Set()): number => {
    if (col.has(k)) return col.get(k)!;
    if (seen.has(k)) return 0;
    seen.add(k);
    const ins = b.wires.filter((w) => w.type === "handoff" && w.to === k).map((w) => colOf(w.from, seen) + 1);
    const c = ins.length ? Math.max(...ins) : 0;
    col.set(k, c);
    return c;
  };
  for (const s of agents) colOf(s.key);
  if (tickets) {
    const made = new Map(b.steps.map((s, i) => [s.key, i]));
    const ordered = [...agents].sort((x, y) => col.get(x.key)! - col.get(y.key)! || made.get(x.key)! - made.get(y.key)!);
    const lanes = ticketLanes(ordered, (s) => tickets.of.get(s.key) ?? null, () => true);
    if (lanes) return laneSketch(b, plan, width, col, ordered, lanes, tickets.titles);
  }
  const cols = Math.max(1, ...agents.map((s) => col.get(s.key)! + 1));
  const bw = Math.max(64, Math.min(108, Math.floor((width - (cols - 1) * COL_GAP) / cols)));
  const rowIn = new Map<number, number>();
  const rowOf = new Map<string, number>();
  for (const s of agents) {
    const c = col.get(s.key)!;
    rowOf.set(s.key, rowIn.get(c) ?? 0);
    rowIn.set(c, (rowOf.get(s.key) ?? 0) + 1);
  }
  const rows = Math.max(1, ...rowIn.values());
  // a terminal stands in its agent's column
  const sameAs = (k: string) => (b.steps.find((s) => s.key === k)?.folder as { sameAs?: string } | undefined)?.sameAs;
  const colAt = (k: string) => col.get(k) ?? col.get(sameAs(k) ?? "") ?? 0;
  const isLoop = (w: TemplateWire) => w.type === "feedback" || (w.type === "handoff" && colAt(w.to) <= colAt(w.from));
  const over = (w: TemplateWire) => rows > 1 && isLoop(w) && rowOf.get(w.from) === 0 && rowOf.get(w.to) === 0;
  const top = 2 + (b.wires.some(over) ? LOOP_ROOM : 0);
  const under = b.wires.some((w) => isLoop(w) && !over(w));
  const boxes: SketchBox[] = [];
  const at = new Map<string, SketchBox>();
  for (const s of agents) {
    const box: SketchBox = { key: s.key, name: s.name, sub: s.perTicket ? `${s.agent} · per ticket` : s.agent, x: col.get(s.key)! * (bw + COL_GAP), y: top + rowOf.get(s.key)! * (BOX_H + ROW_GAP), w: bw, h: BOX_H, terminal: false, perTicket: !!s.perTicket };
    boxes.push(box);
    at.set(s.key, box);
  }
  const agentsBottom = top + rows * BOX_H + (rows - 1) * ROW_GAP;
  const termTop = agentsBottom + (under ? LOOP_ROOM + 2 : 22);
  for (const s of b.steps) {
    if (s.agent !== "terminal") continue;
    const agent = at.get(sameAs(s.key) ?? "");
    const box: SketchBox = { key: s.key, name: s.name, sub: "terminal", x: agent?.x ?? 0, y: termTop, w: Math.round(bw * 0.86), h: TERM_H, terminal: true, perTicket: !!s.perTicket };
    boxes.push(box);
    at.set(s.key, box);
  }
  const paths: SketchPath[] = [];
  b.wires.forEach((w, i) => {
    const a = at.get(w.from);
    const z = at.get(w.to);
    if (!a || !z) return;
    const p = plan.wires[i];
    const automatic = p?.gate === "automatic";
    if (w.type === "worktree") {
      paths.push({ d: `M${a.x + 18} ${a.y + a.h} V ${z.y}`, kind: "worktree", chip: null });
      return;
    }
    if (isLoop(w)) {
      const ax = a.x + a.w / 2;
      const zx = z.x + z.w / 2;
      const kind = w.type === "feedback" ? "feedback" : "handoff";
      const text = automatic ? "automatic" : w.type === "feedback" ? `↺ ${w.rounds ?? 3} rounds` : "";
      const tone = automatic ? "amber" : "plain";
      if (over(w)) {
        // over the steps, from the top edges: the curve's far point is 24 above them, the chip centred on it
        paths.push({ d: `M${ax} ${a.y} C ${ax} ${top - 32}, ${zx} ${top - 32}, ${zx} ${z.y - 2}`, kind, chip: { x: (ax + zx) / 2, y: top - 32, text, tone } });
        return;
      }
      const y = Math.max(a.y + a.h, z.y + z.h, agentsBottom);
      paths.push({ d: `M${ax} ${a.y + a.h} C ${ax} ${y + 32}, ${zx} ${y + 32}, ${zx} ${z.y + z.h + 2}`, kind, chip: { x: (ax + zx) / 2, y: y + 16, text, tone } });
      return;
    }
    const x1 = a.x + a.w;
    const y1 = a.y + a.h / 2;
    const x2 = z.x - 2;
    const y2 = z.y + z.h / 2;
    const mid = (x1 + x2) / 2;
    paths.push({
      d: `M${x1} ${y1} C ${mid} ${y1}, ${mid} ${y2}, ${x2} ${y2}`,
      kind: w.type === "context" ? "context" : "handoff",
      chip: automatic ? { x: mid, y: (y1 + y2) / 2 + 22, text: "automatic", tone: "amber" } : null,
    });
  });
  const right = Math.max(...boxes.map((x) => x.x + x.w));
  const bottom = Math.max(...boxes.map((x) => x.y + x.h), agentsBottom + (under ? LOOP_ROOM : 0));
  return { w: Math.max(right, 1), h: bottom + 2, boxes, paths: paths.map((p) => (p.chip && !p.chip.text ? { ...p, chip: null } : p)) };
}

/** How wide a plan on several tickets draws its sketch, whose lanes need the room: its dialog is wider for it. */
const LANES_SKETCH_W = 780;
/** A lanes sketch's label column at the left, its gap to the first column included. */
const LANE_LABEL_W = 96;
const LANE_COL_GAP = 22;
/** A step's box in lanes: room for its name on two lines over its agent. */
const LANE_BOX_H = 46;
const LANE_GAP = 12;
const STACK_GAP = 8;
const TERM_GAP = 6;
/** Where a context link meets a box's side, as a share of its height: clear of the handoffs, which meet it at the middle. */
const CONTEXT_AT = 0.74;

/** A chip's room as the sketch reckons it: about 6 px a character at 10.5 px, its padding, 16 high. */
const chipRoom = (x: number, y: number, text: string) => {
  const w = text.length * 6 + 14;
  return { l: x - w / 2, r: x + w / 2, t: y, b: y + 16 };
};

/**
 * A chain on several tickets drawn small (chainSketch with a plan's tickets), `width` wide: a lane a ticket, in
 * `lanes`' order (ticketLanes: by column, then as made, so its Orchestrator's ticket leads), its label at the left; each
 * step in its column (the longest path of handoffs into it) in its ticket's lane, so the columns line up across the
 * lanes and a handoff to the next ticket reads as a stair. Two of a lane in one column stack in it, each terminal right
 * under its agent. A step's name has two lines.
 *
 * A loop within a lane goes under it, in room it leaves; one between lanes under them all. A context link runs across
 * and then into its step's top or bottom, or down or up and then into its side under the middle, whichever crosses
 * fewer steps: never onto the point a handoff arrives at. A chip never sits on a step.
 */
function laneSketch(
  b: TemplateBody,
  plan: LayOutPlan,
  width: number,
  col: ReadonlyMap<string, number>,
  ordered: readonly TemplateStep[],
  lanes: { tickets: (string | null)[]; laneOf: Map<TemplateStep, number> },
  titles: ReadonlyMap<string, string | null>
): Sketch {
  const cols = Math.max(1, ...ordered.map((s) => col.get(s.key)! + 1));
  const bw = Math.max(72, Math.min(140, Math.floor((width - LANE_LABEL_W - (cols - 1) * LANE_COL_GAP) / cols)));
  const sameAs = (k: string) => (b.steps.find((s) => s.key === k)?.folder as { sameAs?: string } | undefined)?.sameAs;
  const laneOf = new Map(ordered.map((s) => [s.key, lanes.laneOf.get(s)!]));
  const colAt = (k: string) => col.get(k) ?? col.get(sameAs(k) ?? "") ?? 0;
  const isLoop = (w: TemplateWire) => w.type === "feedback" || (w.type === "handoff" && colAt(w.to) <= colAt(w.from));
  const laneAt = (k: string) => laneOf.get(k) ?? laneOf.get(sameAs(k) ?? "");
  const inLane = (w: TemplateWire) => laneAt(w.from) !== undefined && laneAt(w.from) === laneAt(w.to);
  const loopsIn = new Set(b.wires.filter((w) => isLoop(w) && inLane(w)).map((w) => laneAt(w.from)!));
  const loopsAcross = b.wires.some((w) => isLoop(w) && !inLane(w));
  const xOf = (c: number) => LANE_LABEL_W + c * (bw + LANE_COL_GAP);
  const boxes: SketchBox[] = [];
  const at = new Map<string, SketchBox>();
  const add = (box: SketchBox) => {
    boxes.push(box);
    at.set(box.key, box);
  };
  const terminal = (s: TemplateStep, x: number, y: number): SketchBox => ({ key: s.key, name: s.name, sub: "terminal", x, y, w: Math.round(bw * 0.86), h: TERM_H, terminal: true, perTicket: !!s.perTicket });
  const out: SketchLane[] = [];
  const bottomOf: number[] = [];
  let y = 2;
  lanes.tickets.forEach((ticket, i) => {
    let below = y;
    for (let c = 0; c < cols; c++) {
      let cy = y;
      for (const s of ordered.filter((x) => laneOf.get(x.key) === i && col.get(x.key) === c)) {
        add({ key: s.key, name: s.name, sub: s.perTicket ? `${s.agent} · per ticket` : s.agent, x: xOf(c), y: cy, w: bw, h: LANE_BOX_H, terminal: false, perTicket: !!s.perTicket });
        cy += LANE_BOX_H;
        for (const t of b.steps.filter((x) => x.agent === "terminal" && sameAs(x.key) === s.key)) {
          add(terminal(t, xOf(c), cy + TERM_GAP));
          cy += TERM_GAP + TERM_H;
        }
        below = Math.max(below, cy);
        cy += STACK_GAP;
      }
    }
    bottomOf[i] = below;
    out.push({ ticket, title: ticket ? (titles.get(ticket) ?? null) : null, y, h: below - y });
    y = below + (loopsIn.has(i) ? LOOP_ROOM : 0) + LANE_GAP;
  });
  // a terminal on no agent's tree in the plan: under them all, at the left
  let tx = LANE_LABEL_W;
  for (const t of b.steps.filter((x) => x.agent === "terminal" && !at.has(x.key))) {
    add(terminal(t, tx, y));
    tx += bw + LANE_COL_GAP;
  }
  const lanesBottom = Math.max(y - LANE_GAP, ...boxes.map((x) => x.y + x.h));
  const across = (p: { x1: number; y1: number; x2: number; y2: number }, skip: readonly SketchBox[]) =>
    boxes.filter((x) => !skip.includes(x) && Math.max(p.x1, p.x2) > x.x && Math.min(p.x1, p.x2) < x.x + x.w && Math.max(p.y1, p.y2) > x.y && Math.min(p.y1, p.y2) < x.y + x.h).length;
  const chips: NonNullable<SketchPath["chip"]>[] = [];
  /** An automatic chip on a handoff, at its gap's middle, as near `want` as it's clear of every step and chip placed. */
  const chipNear = (x: number, want: number, text: string): NonNullable<SketchPath["chip"]> => {
    const clear = (cy: number) => {
      const c = chipRoom(x, cy, text);
      const on = (r: { l: number; r: number; t: number; b: number }) => c.l < r.r && c.r > r.l && c.t < r.b && c.b > r.t;
      return cy >= 0 && !boxes.some((k) => on({ l: k.x, r: k.x + k.w, t: k.y, b: k.y + k.h })) && !chips.some((o) => on(chipRoom(o.x, o.y, o.text)));
    };
    for (let d = 0; d < 400; d += 2) for (const cy of [want - 8 + d, want - 8 - d]) if (clear(cy)) return { x, y: cy, text, tone: "amber" };
    return { x, y: lanesBottom + (loopsAcross ? LOOP_ROOM : 0) + 4, text, tone: "amber" };
  };
  const paths: SketchPath[] = [];
  /** Handoffs' automatic chips, placed once every loop's chip is: theirs have the room under the lanes. */
  const later: { path: SketchPath; x: number; want: number }[] = [];
  b.wires.forEach((w, i) => {
    const a = at.get(w.from);
    const z = at.get(w.to);
    if (!a || !z) return;
    const automatic = plan.wires[i]?.gate === "automatic";
    if (w.type === "worktree") {
      paths.push({ d: `M${a.x + 18} ${a.y + a.h} V ${z.y}`, kind: "worktree", chip: null });
      return;
    }
    if (isLoop(w)) {
      const ax = a.x + a.w / 2;
      const zx = z.x + z.w / 2;
      const text = automatic ? "automatic" : w.type === "feedback" ? `↺ ${w.rounds ?? 3} rounds` : "";
      const floor = inLane(w) ? bottomOf[laneAt(w.from)!] : lanesBottom;
      const chip = text ? { x: (ax + zx) / 2, y: floor + 16, text, tone: automatic ? ("amber" as const) : ("plain" as const) } : null;
      if (chip) chips.push(chip);
      paths.push({ d: `M${ax} ${a.y + a.h} C ${ax} ${floor + 32}, ${zx} ${floor + 32}, ${zx} ${z.y + z.h + 2}`, kind: w.type === "feedback" ? "feedback" : "handoff", chip });
      return;
    }
    if (w.type !== "context") {
      const x1 = a.x + a.w;
      const y1 = a.y + a.h / 2;
      const x2 = z.x - 2;
      const y2 = z.y + z.h / 2;
      const mid = (x1 + x2) / 2;
      const path: SketchPath = { d: `M${x1} ${y1} C ${mid} ${y1}, ${mid} ${y2}, ${x2} ${y2}`, kind: "handoff", chip: null };
      if (automatic) later.push({ path, x: mid, want: (y1 + y2) / 2 });
      paths.push(path);
      return;
    }
    paths.push({ d: contextRoute(a, z, (p) => across(p, [a, z])), kind: "context", chip: null });
  });
  for (const c of later) {
    c.path.chip = chipNear(c.x, c.want, "automatic");
    chips.push(c.path.chip);
  }
  const chipsBottom = Math.max(0, ...chips.map((c) => c.y + 16));
  const right = Math.max(...boxes.map((x) => x.x + x.w));
  return { w: Math.max(right, 1), h: Math.max(lanesBottom + (loopsAcross ? LOOP_ROOM : 0), chipsBottom) + 2, boxes, paths, lanes: out };
}

/**
 * A context link from box `a` to box `z` in a lanes sketch: from `a`'s right side under its middle, across to over (or
 * under) `z` and into its top (or bottom); or from `a`'s bottom (or top) down (or up) to level with `z`'s side under its
 * middle and into it; whichever runs across fewer other steps (`crossing` counts them for a straight run), the first
 * on a tie. On one row, side to side under the middle. Never onto the middle of `z`'s left side, where a handoff ends.
 */
function contextRoute(a: SketchBox, z: SketchBox, crossing: (p: { x1: number; y1: number; x2: number; y2: number }) => number): string {
  const r = 6;
  const ax = a.x + a.w / 2;
  const zx = z.x + z.w / 2;
  const sy = a.y + a.h * CONTEXT_AT;
  const ty = z.y + z.h * CONTEXT_AT;
  const dy = z.y + z.h / 2 - (a.y + a.h / 2);
  if (Math.abs(dy) < 1 && z.x > a.x + a.w) {
    const mid = (a.x + a.w + z.x) / 2;
    return `M${a.x + a.w} ${sy} C ${mid} ${sy}, ${mid} ${ty}, ${z.x - 2} ${ty}`;
  }
  const down = dy > 0;
  const edge = down ? z.y - 2 : z.y + z.h + 2;
  const turn = (v: number) => (down ? v + r : v - r);
  const ways: { d: string; cost: number }[] = [];
  if (zx > a.x + a.w + r) {
    ways.push({ d: `M${a.x + a.w} ${sy} H ${zx - r} Q ${zx} ${sy}, ${zx} ${turn(sy)} V ${edge}`, cost: crossing({ x1: a.x + a.w, y1: sy, x2: zx, y2: sy }) + crossing({ x1: zx, y1: sy, x2: zx, y2: edge }) });
  }
  const from = down ? a.y + a.h : a.y;
  if (z.x - 2 > ax + r) {
    const back = down ? ty - r : ty + r;
    ways.push({ d: `M${ax} ${from} V ${back} Q ${ax} ${ty}, ${ax + r} ${ty} H ${z.x - 2}`, cost: crossing({ x1: ax, y1: from, x2: ax, y2: ty }) + crossing({ x1: ax, y1: ty, x2: z.x, y2: ty }) });
  }
  const best = ways.reduce<{ d: string; cost: number } | null>((m, w) => (!m || w.cost < m.cost ? w : m), null);
  if (best) return best.d;
  // `z` is left of `a`: out of `a`'s side and round into `z`'s top (or bottom)
  return `M${a.x + a.w} ${sy} C ${a.x + a.w + 40} ${sy}, ${zx} ${down ? edge - 40 : edge + 40}, ${zx} ${edge}`;
}

function ChainSketch({ body, plan, width, tickets }: { body: TemplateBody; plan: LayOutPlan; width: number; tickets?: SketchTickets }) {
  const s = useMemo(() => chainSketch(body, plan, width, tickets), [body, plan, width, tickets]);
  return (
    <div className={`tp-sketch${s.lanes ? " lanes" : ""}`} style={{ height: s.h, width: s.w }} aria-label={s.lanes ? "The chain, drawn small, a ticket to a row" : "The chain, drawn small"} role="img">
      <svg width={s.w} height={s.h} aria-hidden="true">
        <defs>
          <marker id="tp-arrow" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">
            <path d="M2 1L8 5L2 9" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
          </marker>
          <marker id="tp-arrow-context" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
            <path className="tp-arrow-context" d="M2 1L8 5L2 9" fill="none" strokeWidth="1.5" strokeLinecap="round" />
          </marker>
        </defs>
        {s.lanes?.slice(1).map((l) => <line key={l.y} className="tp-lane-rule" x1={0} x2={s.w} y1={l.y - LANE_GAP / 2} y2={l.y - LANE_GAP / 2} />)}
        {s.paths.map((p, i) => (
          <path
            key={i}
            className={`tp-w tp-w-${p.kind}`}
            d={p.d}
            fill="none"
            // in lanes a context link can arrive from above or below, so it shows which way it reads
            markerEnd={p.kind === "worktree" ? undefined : p.kind === "context" ? (s.lanes ? "url(#tp-arrow-context)" : undefined) : "url(#tp-arrow)"}
          />
        ))}
      </svg>
      {s.lanes?.map((l) => {
        const said = l.ticket ? `#${l.ticket}${l.title ? ` · ${l.title}` : ""}` : "No ticket";
        return (
          <div key={l.y} className="tp-lane" data-lane={l.ticket ?? ""} title={said} style={{ top: l.y, height: l.h, width: LANE_LABEL_W - 12 }}>
            <b>{l.ticket ? `#${l.ticket}` : "No ticket"}</b>
            {l.title && <span>{l.title}</span>}
          </div>
        );
      })}
      {s.boxes.map((b) => (
        <div key={b.key} className={`tp-box${b.terminal ? " term" : ""}${b.perTicket ? " per" : ""}`} data-step={b.key} title={s.lanes ? b.name : undefined} style={{ left: b.x, top: b.y, width: b.w, height: b.h }}>
          <span className="t">{b.name}</span>
          {!b.terminal && <span className="s">{b.sub}</span>}
        </div>
      ))}
      {s.paths.map((p, i) => p.chip && <span key={i} className={`tp-chip ${p.chip.tone}`} style={{ left: p.chip.x, top: p.chip.y }}>{p.chip.text}</span>)}
    </div>
  );
}

// ---- each step, whole ---------------------------------------------------------------------------

/** A textarea as tall as what it holds: a step's prompt is shown whole, never cut or scrolled. */
export function WholeText({ value, onChange, label, placeholder, mono }: { value: string; onChange: (v: string) => void; label: string; placeholder: string; mono?: boolean }) {
  const el = useRef<HTMLTextAreaElement>(null);
  useLayoutEffect(() => {
    const t = el.current;
    if (!t) return;
    t.style.height = "auto";
    t.style.height = `${t.scrollHeight + 2}px`;
  }, [value]);
  return <textarea ref={el} className={`tp-prompt${mono ? " mono" : ""}`} rows={1} aria-label={label} placeholder={placeholder} value={value} onChange={(e) => onChange(e.target.value)} />;
}

/** What a wire into a step does, said under it: "Sends without asking once Reviewer approves." */
function sendsLine(b: TemplateBody, w: TemplateWire): string {
  const from = b.steps.find((s) => s.key === w.from)!.name;
  if (w.type === "feedback") return `Sends ${from}'s changes back without asking.`;
  if (w.when === "pr-merged") return `Sends without asking once ${from}'s pull request merges.`;
  const verdict = b.wires.some((x) => x.type === "feedback" && x.from === w.from);
  return `Sends without asking once ${from} ${verdict ? "approves" : "finishes"}.`;
}

interface StepsProps {
  body: TemplateBody;
  /** Each step's name editable (Save as template: a name made from a ticket or a branch is the chain's, not a step's). */
  editNames?: boolean;
  plan: LayOutPlan;
  catalog: ModelCatalog | null;
  onStep: (key: string, patch: Partial<TemplateStep>) => void;
  onWire: (index: number, patch: Partial<TemplateWire>) => void;
  onStartFirst: (starts: boolean) => void;
  /** Step `key` runs once per ticket, or once: its Once per ticket box (its terminals follow it, withPerTicket). */
  onPerTicket: (key: string, on: boolean) => void;
  /**
   * Steps folded to their one line (Pipeline from a ticket…): `open` holds those unfolded, whose prompt and what's sent
   * into them show. A warning (a problem, an automatic gate, one a room makes ask) and the first step's start show
   * either way.
   */
  folding?: { open: ReadonlySet<string>; toggle: (key: string) => void };
}

/** A plan step's repo choices: its area's, then (outside a team room) the others Mockingbird finds, grouped when both. */
export function planRepoOptions(view: Pick<PlanView, "repos" | "otherRepos">, area: string): SelectOption[] {
  const of = (rs: readonly string[], group?: string) => rs.map((r) => ({ value: r, label: baseName(r), description: r, ...(group ? { group } : {}) }));
  return view.otherRepos.length ? [...of(view.repos, `In ${area}`), ...of(view.otherRepos, "Other repos")] : of(view.repos);
}

/** The models `agent` offers on this Mac (`catalog`, none while it can't be read) as a step's model choices: its default first, and `current` kept when the catalog doesn't list it. */
export function modelOptionsFor(catalog: ModelCatalog | null, agent: AgentKind, current: string | null | undefined): SelectOption[] {
  const models = catalog ? catalog[agent].models : [];
  return [
    { value: "", label: "Default model" },
    ...(current && !models.some((m) => m.id === current) ? [{ value: current, label: current }] : []),
    ...models.map((m) => ({ value: m.id, label: m.label, description: m.description, group: m.group })),
  ];
}

/** The efforts `agent` takes as a step's effort choices, as modelOptionsFor gives its models. */
export function effortOptionsFor(catalog: ModelCatalog | null, agent: AgentKind, current: string | null | undefined): SelectOption[] {
  const efforts = catalog ? catalog[agent].efforts : [];
  return [{ value: "", label: "Default effort" }, ...(current && !efforts.includes(current) ? [{ value: current, label: current }] : []), ...efforts.map((e) => ({ value: e, label: e }))];
}

function StepRows({ body, plan, catalog, editNames, onStep, onWire, onStartFirst, onPerTicket, folding }: StepsProps) {
  // steps whose Once per ticket box was used: theirs stays in view folded once unticked
  const [touched, setTouched] = useState<ReadonlySet<string>>(new Set());
  return (
    <>
      {body.steps.map((s, i) => {
        const terminal = s.agent === "terminal";
        const p = plan.steps[i];
        const into = body.wires.map((w, j) => ({ w, p: plan.wires[j], j })).filter((x) => x.w.to === s.key && x.w.type !== "worktree");
        const effortOptions = terminal ? [] : effortOptionsFor(catalog, s.agent as AgentKind, s.effort);
        const nameOf = (k: string) => body.steps.find((x) => x.key === k)?.name ?? k;
        const modelOptions = terminal ? [] : modelOptionsFor(catalog, s.agent as AgentKind, s.model);
        const shut = !!folding && !folding.open.has(s.key);
        return (
          <div key={s.key} className={`tp-step${folding ? " folds" : ""}${shut ? " shut" : ""}`} data-step={s.key}>
            <div className="tp-step-head">
              <span className="tp-dot" />
              {editNames ? (
                <input type="text" className="tp-name tp-name-edit" aria-label={`Step ${i + 1}'s name`} value={s.name} maxLength={80} onChange={(e) => onStep(s.key, { name: e.target.value })} />
              ) : (
                <span className="tp-name">{s.name}</span>
              )}
              {terminal ? (
                <span className="tp-fixed" title="A terminal step stays a terminal">Terminal</span>
              ) : (
                <>
                  <Select
                    className="tp-agent"
                    value={s.agent}
                    title={`${s.name}'s agent`}
                    options={[
                      { value: "claude", label: AGENT_NAME.claude },
                      { value: "codex", label: AGENT_NAME.codex },
                    ]}
                    onChange={(v) => onStep(s.key, { agent: v as "claude" | "codex", model: undefined, effort: undefined })}
                  />
                  <Select className="tp-model" value={s.model ?? ""} placeholder="Default model" title={`${s.name}'s model`} options={modelOptions} onChange={(v) => onStep(s.key, { model: v || undefined })} />
                  <Select className="tp-effort" value={s.effort ?? ""} placeholder="Default effort" title={`${s.name}'s effort`} options={effortOptions} onChange={(v) => onStep(s.key, { effort: v || undefined })} />
                </>
              )}
              {folding && (
                <button type="button" className="link tp-fold" data-fold={s.key} aria-expanded={!shut} onClick={() => folding.toggle(s.key)} title={shut ? `Show ${s.name}'s ${terminal ? "command" : "prompt"}, and what's sent into it` : undefined}>
                  {shut ? (terminal ? "Command" : "Prompt") : "Hide"}
                </button>
              )}
            </div>
            {/* folded, a step that runs once shows none (its box is with its prompt), unless it was just unticked */}
            {!s.role && (!shut || s.perTicket || touched.has(s.key)) && (
              <div className="tp-line dim tp-per-line">
                <label
                  className="tp-check tp-per"
                  title={terminal ? "A terminal runs once per ticket just when the agent whose tree it's on does" : "Laid out once for each ticket a lay-out is for, each on its ticket; unticked, once"}
                >
                  <input
                    type="checkbox"
                    data-per={s.key}
                    checked={!!s.perTicket}
                    disabled={terminal}
                    onChange={(e) => {
                      setTouched((t) => new Set([...t, s.key, ...body.steps.filter((x) => x.agent === "terminal" && typeof x.folder === "object" && x.folder.sameAs === s.key).map((x) => x.key)]));
                      onPerTicket(s.key, e.target.checked);
                    }}
                  />
                  Once per ticket
                </label>
              </div>
            )}
            {!shut && (
              <>
                <WholeText
                  value={s.prompt}
                  mono
                  label={terminal ? `${s.name}'s command` : `${s.name}'s prompt`}
                  placeholder={terminal ? "The command it runs, e.g. npm run dev" : "What it's told as it starts"}
                  onChange={(v) => onStep(s.key, { prompt: v })}
                />
                {typeof s.folder === "object" && !terminal && (
                  <div className="tp-line dim">Works in {body.steps.find((x) => x.key === (s.folder as { sameAs: string }).sameAs)?.name}'s folder.</div>
                )}
                {into
                  .filter(({ w }) => carriesWork(w.type))
                  .map(({ w, j }) => (
                    <div key={`flow-${j}`} className="tp-flow" data-wire={j}>
                      <div className="tp-line dim">
                        What {nameOf(w.from)} sends {w.type === "feedback" ? "back" : "it"} ({w.type}):
                      </div>
                      <WholeText
                        value={templateOf({ template: w.template, when: w.when ?? "finished" })}
                        mono
                        label={`What ${nameOf(w.from)} → ${s.name} sends`}
                        placeholder="{summary}"
                        onChange={(v) => onWire(j, { template: v })}
                      />
                      {w.template !== undefined && !w.template.trim() && (
                        <div className="tp-line dim" data-flow-default>
                          Empty, so it sends the default: {flowOf(w).replace(/\s+/g, " ")}
                        </div>
                      )}
                      {w.files?.length ? (
                        <div className="tp-files">
                          <span className="dim">Its files:</span>
                          {w.files.map((f, x) => (
                            <span key={f} className="tp-file">
                              {f}
                              <button type="button" className="link" aria-label={`Leave out ${f}`} title="Leave it out" onClick={() => onWire(j, { files: w.files!.filter((_f, y) => y !== x) })}>
                                ×
                              </button>
                            </span>
                          ))}
                        </div>
                      ) : null}
                    </div>
                  ))}
                {terminal && (
                  <div className="tp-line dim" data-flag="terminal">
                    A terminal runs this as a command. {p.terminal!.why}
                  </div>
                )}
                {i === 0 && s.role === "orchestrator" && (
                  <div className="tp-line dim" data-flag="start">
                    An Orchestrator: it starts as it's laid out, in a worktree on the ticket's branch, reads the ticket and proposes the rest as its plan. It creates nothing and writes no code.
                  </div>
                )}
              </>
            )}
            {i === 0 && !s.role && (
              <div className="tp-line dim" data-flag="start">
                <span className="grow">{body.startFirst ? "Starts as it's laid out." : "Waits: nothing starts until you send or Start now."}</span>
                <button type="button" className="link" onClick={() => onStartFirst(!body.startFirst)}>
                  {body.startFirst ? "Let it wait" : "Start it as it's laid out"}
                </button>
              </div>
            )}
            {p.shape && !shut && (
              <div className="tp-line dim" data-flag="shape">
                {p.shape}
              </div>
            )}
            {!p.shape && into.map(({ w, p: pw, j }) =>
              pw.problem ? (
                <div key={j} className="tp-line red" data-flag="problem">
                  <span className="grow">{pw.problem}</span>
                  <button type="button" className="link" onClick={() => onWire(j, { when: "finished" })}>
                    Go when it finishes
                  </button>
                </div>
              ) : pw.forced ? (
                <div key={j} className="tp-line dim" data-flag="asks">
                  {body.steps.find((x) => x.key === w.from)?.name} → {s.name} asks, not automatic. {ROOM_ASKS}.
                </div>
              ) : w.gate === "automatic" ? (
                <div key={j} className="tp-line amber" data-flag="automatic">
                  <span className="grow">{sendsLine(body, w)}</span>
                  <button type="button" className="link" onClick={() => onWire(j, { gate: "ask" })}>
                    Make it ask
                  </button>
                </div>
              ) : null
            )}
          </div>
        );
      })}
    </>
  );
}

/**
 * The model catalog as read (models offered on this Mac): `catalog` none while it's read or when it can't be, `error`
 * why not, `reading` while a read is under way.
 */
export interface CatalogRead {
  catalog: ModelCatalog | null;
  error: string | null;
  reading: boolean;
  retry: () => void;
}

/**
 * The model catalog, read as the dialog opens and again on `retry`, one read at a time; a failure is logged and kept to
 * be said (CatalogNote).
 */
export function useCatalog(): CatalogRead {
  const [c, setC] = useState<ModelCatalog | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [n, setN] = useState(0);
  const [reading, setReading] = useState(true);
  const readingNow = useRef(true);
  useEffect(() => {
    let live = true;
    readingNow.current = true;
    setReading(true);
    const done = () => {
      readingNow.current = false;
      if (live) setReading(false);
    };
    const failed = (why: string) => {
      console.warn(`[mockingbird] the template picker's models: ${why}`);
      if (live) setError(why);
      done();
    };
    window.mb.modelCatalog().then(
      (r: ModelCatalog | { error: string }) => {
        if (isErr(r)) return failed(r.error);
        done();
        if (!live) return;
        setC(r);
        setError(null);
      },
      (err: unknown) => failed(err instanceof Error ? err.message : String(err))
    );
    return () => void (live = false);
  }, [n]);
  const retry = () => {
    // one read at a time: a second press while main answers asks nothing
    if (readingNow.current) return;
    readingNow.current = true;
    setN((x) => x + 1);
  };
  return { catalog: c, error, reading, retry };
}

/**
 * The models offered on this Mac couldn't be read: said beside the steps' model choices, which still offer the default
 * and each step's own model, so a template can be laid out or saved as it is.
 */
export function CatalogNote({ read }: { read: CatalogRead }) {
  if (!read.error) return null;
  return (
    <div className="tp-line amber" data-flag="models" role="status">
      <span className="grow">The models offered on this Mac couldn't be read ({read.error}): each step can keep its own model or take the default.</span>
      <button type="button" className="link" disabled={read.reading} aria-busy={read.reading} onClick={read.retry}>
        {read.reading ? "Reading…" : "Try again"}
      </button>
    </div>
  );
}

const plural = (n: number, one: string) => `${n} ${one}${n === 1 ? "" : "s"}`;
/** A row's ticket as Save as template says it (TicketRow): "#5115", or "no ticket" for steps on none. */
const rowLabel = (t: string) => (t ? `#${t}` : "no ticket");

/** Why the picker's Lay out is off for want of a repo, or of an area to lay out in: on its button, and said under what's missing. */
const NEEDS_REPO = "Its steps work in worktrees of their own: choose a repo";
const NEEDS_AREA = "Choose a ticket, so its steps have an area";

/** A body with step `key` changed. */
const withStep = (b: TemplateBody, key: string, patch: Partial<TemplateStep>): TemplateBody => ({
  ...b,
  steps: b.steps.map((s) => {
    if (s.key !== key) return s;
    const next: TemplateStep = { ...s, ...patch };
    for (const k of ["model", "effort", "perTicket"] as const) if (next[k] === undefined) delete next[k];
    return next;
  }),
});
/** A body with step `key` run once per ticket (`on`) or once, and each terminal on its tree with it (TemplateStep.perTicket). */
export const withPerTicket = (b: TemplateBody, key: string, on: boolean): TemplateBody =>
  b.steps
    .filter((s) => s.key === key || (s.agent === "terminal" && typeof s.folder === "object" && s.folder.sameAs === key))
    .reduce((x, s) => withStep(x, s.key, { perTicket: on ? true : undefined }), b);
const withWire = (b: TemplateBody, i: number, patch: Partial<TemplateWire>): TemplateBody => ({ ...b, wires: b.wires.map((w, j) => (j === i ? { ...w, ...patch } : w)) });

// ---- Pipeline from a ticket… --------------------------------------------------------------------

/** Where the picker lays a template out, as the landscape knows it. */
export interface PickerWhere {
  /** The area it was opened in (a right-click there), or null: its ticket's area, else one named after the template. */
  area: string | null;
  /** That area's first repo and the base it keeps for it. */
  seed: { repo?: string; base?: string | null };
  /** Whether a group has an area on the landscape already, and its title. */
  areaTitle: (key: string) => string | null;
  /** Whether a group is a team room's area: its gates all ask. */
  inRoom: (key: string) => boolean;
}

export interface TemplatePickerProps {
  where: PickerWhere;
  /** A template offered first, ahead of the saved ones (W17's plan, laid out here as a template is). */
  offered?: { name: string; body: TemplateBody; provenance: string };
  /** Lay out: settles with why nothing was laid out, or null once it was (and the dialog closes). */
  onLayOut: (req: LayOutRequest) => Promise<string | null>;
  /** Where the keyboard goes as it closes, rather than back to a terminal. */
  home: () => HTMLElement | null;
  onClose: () => void;
}

export function TemplatePicker({ where, offered, onLayOut, home, onClose }: TemplatePickerProps) {
  const head = useRef<HTMLDivElement>(null);
  const { heldOff } = useOpenSettle(() => head.current?.closest<HTMLElement>(".modal"));
  const shownHold = useHeldOff();
  const modelRead = useCatalog();
  const catalog = modelRead.catalog;
  const [list, setList] = useState<TemplateList | { error: string } | null>(null);
  const read = () =>
    window.mb.templatesList().then(
      (r: TemplateList | { error: string }) => setList(r),
      (err: unknown) => setList({ error: err instanceof Error ? err.message : String(err) })
    );
  useEffect(() => void read(), []);
  const OFFERED = "offered";
  const [chosen, setChosen] = useState<string | null>(offered ? OFFERED : null);
  const [body, setBody] = useState<TemplateBody | null>(offered?.body ?? null);
  const templates = list && !isErr(list) ? list.templates : [];
  const choose = (id: string) => {
    const t = id === OFFERED ? offered : id === BUILT_IN_TEMPLATE.id ? BUILT_IN_TEMPLATE : templates.find((x) => x.template.id === id)?.template;
    if (!t) return;
    setChosen(id);
    setBody(structuredClone("body" in t ? t.body : { startFirst: t.startFirst, steps: t.steps, wires: t.wires }));
    setError("");
    // what Lay out lays out just changed under the pointer
    shownHold.holdOff("layout", ANSWER_SETTLE_MS);
  };
  // once the saved templates are read, when nothing's offered: the first of them, else the built-in
  useEffect(() => {
    if (chosen === null && list) choose(templates[0]?.template.id ?? BUILT_IN_TEMPLATE.id);
  }, [list]);
  const name = chosen === OFFERED ? offered!.name : chosen === BUILT_IN_TEMPLATE.id ? BUILT_IN_TEMPLATE.name : (templates.find((x) => x.template.id === chosen)?.template.name ?? "");

  // the tickets, ticked on the board's list: yours first, then anyone's. The first ticked is the lead, whose branch
  // holds the Orchestrator's folder, or which the steps that run once are on; only a template that starts at an
  // Orchestrator, or has steps that run once per ticket, takes more than one
  const ado = useAdoTickets();
  const all = ado.items ?? [];
  const [whoPick, setWhoPick] = useState("");
  const who = whoPick || (ado.items ? ado.me || "*" : "");
  const people = useMemo(() => {
    const names = [...new Set(all.map((t) => t.assignedTo).filter(Boolean))].sort((a, b) => a.localeCompare(b));
    const mine = who && who !== "*" ? names.filter((n) => n === who) : [];
    return [...mine, ...names.filter((n) => !mine.includes(n))];
  }, [all, who]);
  const [picked, setPicked] = useState<string[]>([]);
  const [filter, setFilter] = useState("");
  const orchestrated = !!body && startsAtOrchestrator(body);
  // how many tickets it takes: an Orchestrator's, or as many as its steps that run once per ticket can be made for
  const most = !body ? 1 : orchestrated ? ORCHESTRATOR_TICKETS_MAX : ticketsTaken(body);
  const several = most > 1;
  const perCount = body && !orchestrated ? body.steps.filter((s) => s.perTicket).length : 0;
  const chosenIds = picked.filter((id) => all.some((t) => String(t.id) === id)).slice(0, most);
  const [ticket = null, ...more] = chosenIds.map((id) => all.find((t) => String(t.id) === id)!);
  const tLine = ticket ? ticketLine(String(ticket.id), ticket.title) : "";
  // what's ticked always shows, whoever's it is and whatever the filter says
  const columns = useMemo(() => {
    const q = filter.trim().toLowerCase().replace(/^#/, "");
    const shows = (t: (typeof all)[number]) =>
      picked.includes(String(t.id)) || ((!who || who === "*" || t.assignedTo === who) && (!q || String(t.id).startsWith(q) || t.title.toLowerCase().includes(q)));
    return ticketsByColumn(all.filter(shows), ado.stateOrder);
  }, [all, who, filter, picked, ado.stateOrder]);
  const [capped, setCapped] = useState(false);
  const tick = (id: string) => {
    setCapped(false);
    if (picked.includes(id)) return setPicked(picked.filter((x) => x !== id));
    if (!several) return setPicked([id]);
    if (picked.length >= most) return setCapped(true);
    setPicked([...picked, id]);
  };
  const makeLead = (id: string) => setPicked([id, ...picked.filter((x) => x !== id)]);
  const [open, setOpen] = useState<ReadonlySet<string>>(new Set());
  const folding = useMemo(() => ({ open, toggle: (k: string) => setOpen((o) => (o.has(k) ? new Set([...o].filter((x) => x !== k)) : new Set([...o, k]))) }), [open]);

  const [repo, setRepo] = useState(where.seed.repo ?? "");
  const { branches, base, setBase, error: branchError } = useRepoBranches(repo || null);
  const seeded = useRef(false);
  useEffect(() => {
    if (seeded.current || !branches || repo !== where.seed.repo || !where.seed.base) return;
    seeded.current = true;
    if (branches.branches.includes(where.seed.base)) setBase(where.seed.base);
  }, [branches]);

  // an area is a top-level group: a "/" in the template's name would make it a stack's
  const area = where.area ?? (ticket ? String(ticket.id) : name.replace(/\//g, "-"));
  const room = !!area && where.inRoom(area);
  const plan = useMemo(() => (body ? layOutPlan(body, { room, ticket: !!ticket }) : null), [body, room, ticket]);
  const needsRepo = !!body && body.steps.some((s) => s.folder === "new") && !repo;
  const needsArea = !!body && !area;
  // a step's Once per ticket box can break a template's rules (a step in the checkout, a terminal apart from its agent)
  const ruleWhy = useMemo(() => (body ? templateRefusal(asShown(body)) : null), [body]);
  const blocked = !body ? "Choose a template" : (ruleWhy ?? plan!.problems[0] ?? (needsRepo ? NEEDS_REPO : needsArea ? NEEDS_AREA : null));

  const [busy, setBusy] = useState(false);
  const busyNow = useRef(false);
  const [error, setError] = useState("");
  const layOut = async () => {
    if (busyNow.current || !body || blocked || heldOff("settle") || shownHold.heldOff("layout")) return;
    busyNow.current = true;
    setBusy(true);
    setError("");
    let why: string | null;
    try {
      why = await onLayOut({
        name: name || "The template",
        template: asShown(body),
        // an Orchestrator is told the ticket's description, fenced as text others wrote (main builds its kickoff)
        ...(ticket ? { ticketId: String(ticket.id), ticketTitle: ticket.title, ...(orchestrated ? { ticketDescription: ticket.description } : {}) } : {}),
        ...(more.length ? { moreTickets: more.map((t) => ({ ticketId: String(t.id), ticketTitle: t.title, ticketDescription: t.description })) } : {}),
        repoPath: repo || null,
        ...(repo && base ? { base } : {}),
        area,
      });
    } catch (err) {
      console.warn(`[mockingbird] laying out ${name}:`, err);
      why = `Couldn't lay it out: ${err instanceof Error ? err.message : String(err)}`;
    } finally {
      busyNow.current = false;
      setBusy(false);
    }
    if (why) setError(why);
  };
  // saved templates that aren't a list: a copy kept where main says, and the list started empty
  const [aside, setAsideNote] = useState("");
  const setAside = async () => {
    if (!window.confirm("Set the saved templates aside? A copy of them is kept as it is, and the list starts empty.")) return;
    let r: { file: string; list: TemplateList } | { error: string };
    try {
      r = await window.mb.templatesSetAside();
    } catch (err) {
      r = { error: err instanceof Error ? err.message : String(err) };
    }
    if (isErr(r)) return setError(`Couldn't set them aside: ${r.error}`);
    setList(r.list);
    setAsideNote(`Set aside: a copy is kept in ${r.file}, and the list starts empty.`);
  };
  const removeIt = async (id: string, label: string) => {
    if (!window.confirm(`Remove the template “${label}”? Laid-out steps made from it stay.`)) return;
    let r: TemplateList | { error: string };
    try {
      r = await window.mb.templatesRemove(id);
    } catch (err) {
      r = { error: err instanceof Error ? err.message : String(err) };
    }
    if (isErr(r)) return setError(`Couldn't remove “${label}”: ${r.error}`);
    setList(r);
    if (chosen === id) {
      setChosen(null);
      setBody(null);
    }
  };

  const templateOptions: SelectOption[] = [
    ...(offered ? [{ value: OFFERED, label: offered.name, description: offered.provenance }] : []),
    { value: BUILT_IN_TEMPLATE.id, label: BUILT_IN_TEMPLATE.name, description: `Built in · ${plural(BUILT_IN_TEMPLATE.steps.length, "step")}` },
    ...templates.map(({ template: t, unknown }) => {
      const auto = automaticGates(t);
      return { value: t.id, label: t.name, description: [plural(t.steps.length, "step"), ...(auto ? [`${auto} automatic`] : []), ...(unknown.length ? ["another version's"] : [])].join(" · ") };
    }),
  ];
  const existing = area ? where.areaTitle(area) : null;
  const usesWorktree = !!body?.steps.some((s) => s.folder === "new");
  const foot = [
    ...(more.length ? [orchestrated ? `${more.length + 1} tickets · Orchestrator on #${ticket!.id}'s branch` : `${more.length + 1} tickets · ${plural(perCount, "step")} on each`] : []),
    !area ? "no area yet" : existing ? `in ${existing}` : `new area ${ticket ? `#${ticket.id}` : area}`,
    !repo ? "no repo" : usesWorktree ? `worktree from ${base ? `origin/${base}` : `${baseName(repo)}'s HEAD`}` : `${baseName(repo)}'s checkout`,
    ...(room ? ["team room: gates ask"] : []),
  ].join(" · ");
  const held = heldOff("settle") || shownHold.heldOff("layout");

  return (
    <Modal
      className="modal tp"
      onClose={onClose}
      closeOnBackdrop={!heldOff("settle")}
      handsBack={notToTerminal(home)}
      onKeyDown={(e) => {
        if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) {
          e.preventDefault();
          if (!e.repeat) void layOut();
        }
      }}
    >
      <div className="tp-head" ref={head}>
        <h3>Pipeline from a ticket</h3>
        {chosen === OFFERED && offered && <span className="tp-prov">{offered.provenance}</span>}
      </div>
      <div className="tp-sec tp-tix">
        <div className="tp-k">{several ? "Tickets" : "Ticket"}</div>
        <div className="tp-line2">
          <input
            type="text"
            className="tp-filter"
            placeholder="Filter by number or title"
            aria-label="Filter the tickets"
            value={filter}
            onChange={(e) => setFilter(e.target.value)}
            disabled={!all.length}
          />
          <Pick className="tp-who" value={who} onChange={(e) => setWhoPick(e.target.value)} disabled={!all.length} title="Whose tickets to list: what's ticked stays">
            <option value="*">Anyone</option>
            {people.map((p) => (
              <option key={p} value={p}>
                {p}
              </option>
            ))}
          </Pick>
        </div>
        <div className="tp-tk-list" role="group" aria-label="Tickets">
          {ado.items === null ? (
            <div className="tp-empty">{ado.error ? "No tickets: the board can't be read" : "Reading the board…"}</div>
          ) : !columns.length ? (
            <div className="tp-empty">{all.length ? `No ticket matches “${filter.trim()}”` : "No tickets on the board"}</div>
          ) : (
            columns.map((c) => (
              <Fragment key={c.state}>
                <div className="tp-tk-state">{c.state}</div>
                {c.items.map((t) => {
                  const id = String(t.id);
                  const on = chosenIds.includes(id);
                  const lead = on && more.length > 0 && id === chosenIds[0];
                  return (
                    <div key={id} className={`tp-tk${on ? " on" : ""}`} data-ticket={id}>
                      <button
                        type="button"
                        role="checkbox"
                        aria-checked={on}
                        className="tp-tk-pick"
                        onClick={() => tick(id)}
                        title={
                          on
                            ? `Leave #${id} out`
                            : orchestrated
                              ? "Its Orchestrator plans for every ticket ticked, each workspace on one"
                              : several
                                ? "Its steps that run once per ticket are made for every ticket ticked, each on its ticket"
                                : "The ticket its steps are on: {ticket} in a prompt names it"
                        }
                      >
                        <span className="tp-cb" aria-hidden="true">
                          {on ? "✓" : ""}
                        </span>
                        <span className="tp-tk-id">#{id}</span>
                        <span className="tp-tk-t">{t.title}</span>
                      </button>
                      {lead && (
                        <span className="tp-lead" title={orchestrated ? "Its Orchestrator's own folder is on this ticket's branch" : "Its steps that run once are on this ticket"}>
                          lead
                        </span>
                      )}
                      {on && more.length > 0 && !lead && (
                        <button
                          type="button"
                          className="link tp-mklead"
                          data-ticket-act="lead"
                          onClick={() => makeLead(id)}
                          title={orchestrated ? `Put the Orchestrator's own folder on #${id}'s branch` : `Put its steps that run once on #${id}`}
                        >
                          Make lead
                        </button>
                      )}
                    </div>
                  );
                })}
              </Fragment>
            ))
          )}
        </div>
      </div>
      {capped && (
        <div className="tp-note amber" data-flag="capped">
          {orchestrated
            ? `An Orchestrator takes at most ${ORCHESTRATOR_TICKETS_MAX} tickets: leave one out first.`
            : `“${name}” makes ${perCount === 1 ? "its step that runs once per ticket" : `its ${perCount} steps that run once per ticket`} for each ticket, and one lay-out takes at most ${most} tickets (${LAY_OUT_MAX.steps} steps): leave one out first.`}
        </div>
      )}
      {!several && picked.length > 1 && ticket && (
        <div className="tp-note dim" data-flag="onlyone">
          “{name}” doesn&apos;t start at an Orchestrator or have steps that run once per ticket, so it takes one ticket: #{ticket.id}.
        </div>
      )}
      {several && picked.length > most && ticket && (
        <div className="tp-note dim" data-flag="onlyone">
          “{name}” takes at most {most} tickets: the first {most} ticked.
        </div>
      )}
      {ado.error && <div className="tp-note dim">Azure DevOps: {ado.error}</div>}
      {needsArea && (
        <div className="tp-note amber" data-flag="area">
          {NEEDS_AREA}. Lay out is off until then.
        </div>
      )}
      <div className="tp-sec">
        <div className="tp-k">Repo</div>
        <div className="tp-line2">
          <RepoPick className="tp-repo" value={repo} onChange={setRepo} none="No repo" title="The repo its steps' worktrees are made in" />
          <Pick className="tp-base" value={base} onChange={(e) => setBase(e.target.value)} disabled={!branches} title="A new worktree with nothing before it to start from is cut from origin's branch of this name">
            <option value="">{repo ? "base: its HEAD" : "no base"}</option>
            {(branches?.branches ?? []).map((b) => (
              <option key={b} value={b}>
                base: origin/{b}
              </option>
            ))}
          </Pick>
        </div>
      </div>
      {branchError && <div className="tp-note red">{branchError}</div>}
      {needsRepo && (
        <div className="tp-note amber" data-flag="repo">
          {NEEDS_REPO}. Lay out is off until then.
        </div>
      )}
      <div className="tp-sec">
        <div className="tp-k">Template</div>
        <div className="tp-line2">
          <Select
            className="tp-template"
            value={chosen ?? ""}
            placeholder={list === null ? "Reading the saved templates…" : "Choose a template"}
            title="The chain of steps and wires it lays out"
            options={templateOptions}
            onChange={(v) => choose(v)}
          />
          {chosen && chosen !== OFFERED && chosen !== BUILT_IN_TEMPLATE.id && (
            <button type="button" className="link tp-remove" onClick={() => void removeIt(chosen, name)}>
              Remove…
            </button>
          )}
        </div>
      </div>
      {(() => {
        const unknown = templates.find((x) => x.template.id === chosen)?.unknown ?? [];
        return unknown.length ? (
          <div className="tp-note dim" data-flag="unknown">
            Saved by another version of Mockingbird: this one doesn&apos;t read {unknown.join(", ")}, which {unknown.length === 1 ? "is" : "are"} kept as {unknown.length === 1 ? "it is" : "they are"}.
          </div>
        ) : null;
      })()}
      {list && isErr(list) && (
        <div className="tp-note red">
          The saved templates couldn&apos;t be read: {list.error}{" "}
          <button type="button" className="link" onClick={() => void read()}>
            Try again
          </button>
        </div>
      )}
      {list && !isErr(list) && list.broken && (
        <div className="tp-note red" data-broken>
          {list.broken}{" "}
          <button type="button" className="link" onClick={() => void setAside()}>
            Set them aside…
          </button>
        </div>
      )}
      {aside && (
        <div className="tp-note dim" data-aside>
          {aside}
        </div>
      )}
      {list && !isErr(list) &&
        list.refused.map((r) => (
          <div key={`refused-${r.index}`} className="tp-note red" data-refused={r.index}>
            “{r.name ?? `Template ${r.index + 1}`}” can&apos;t be used here: {r.why}{" "}
            {r.id && (
              <button type="button" className="link" onClick={() => void removeIt(r.id!, r.name ?? `template ${r.index + 1}`)}>
                Remove…
              </button>
            )}
          </div>
        ))}
      {list && !isErr(list) && !templates.length && !offered && (
        <div className="tp-note dim" data-empty="templates">
          No saved templates yet: Save as template… in a wired workspace&apos;s ⋯ saves its chain as one.
        </div>
      )}
      <div className="tp-main">
        <div className="tp-steps solo">
          {body && plan ? (
            <>
              <ChainSketch body={body} plan={plan} width={520} />
              <CatalogNote read={modelRead} />
              {open.size > 0 && body.steps.some((s) => s.agent !== "terminal" && s.prompt.includes("{ticket}")) && (
                <div className="tp-line dim" data-flag="ticket">
                  {!tLine ? "{ticket} in a prompt is empty: no ticket is chosen." : more.length && !orchestrated ? `{ticket} in a prompt is its own ticket's, in a step that runs once per ticket; in the others, every ticket's.` : `{ticket} in a prompt is “${tLine}”.`}
                </div>
              )}
              {ruleWhy && (
                <div className="tp-line red" data-flag="rules">
                  {ruleWhy}
                </div>
              )}
              <StepRows
                body={body}
                plan={plan}
                catalog={catalog}
                folding={folding}
                onStep={(k, p) => setBody((b) => b && withStep(b, k, p))}
                onWire={(j, p) => setBody((b) => b && withWire(b, j, p))}
                onStartFirst={(starts) => setBody((b) => b && { ...b, startFirst: starts })}
                onPerTicket={(k, on) => setBody((b) => b && withPerTicket(b, k, on))}
              />
              {orchestrated && body.steps.length > 1 && (
                <div className="tp-line dim" data-flag="shapes">
                  Only its Orchestrator starts now: the other steps are the shape it plans from, and nothing more is made until you lay its plan out.
                </div>
              )}
              {!orchestrated && more.length > 0 && (
                <div className="tp-line dim" data-flag="perticket">
                  Its steps that run once per ticket are made for each of the {more.length + 1} tickets, each on its ticket in a worktree of its own; the others once, on #{ticket!.id}. Their wires fan out and in.
                </div>
              )}
            </>
          ) : (
            <div className="tp-empty">Choose a template to see its steps.</div>
          )}
        </div>
      </div>
      {error && (
        <div className="tp-note red" role="alert">
          {error}
        </div>
      )}
      <div className="tp-foot">
        <span className="tp-where" title={foot}>
          {foot}
        </span>
        <button className="outline" onClick={onClose}>
          Cancel
        </button>
        <button className="primary" data-act="layout" disabled={busy || !!blocked || held} title={blocked ?? undefined} onClick={() => void layOut()}>
          {busy ? "Laying out…" : "Lay out"}
          {!busy && <span className="kbd"> ⌘↵</span>}
        </button>
      </div>
    </Modal>
  );
}

// ---- Save as template ---------------------------------------------------------------------------

/** Which ticket's row a pipeline's template keeps (pipelineTemplateOf), offered when its tickets' rows differ. */
export interface RowChoice {
  rows: readonly TicketRow[];
  /** The ticket whose row the draft shown keeps. */
  ticket: string;
  /** The draft again, keeping `ticket`'s row, and what's said of it; or why not. */
  choose: (ticket: string) => Promise<{ draft: TemplateDraft; simplified: string[] } | { error: string }>;
}

export interface SaveTemplateProps {
  draft: TemplateDraft;
  /** What the chain leaves out that main can't see: the other branches at its steps. */
  leftOut: string[];
  /** What the template can't hold as the pipeline has it (pipelineTemplateOf), said first. */
  simplified?: readonly string[];
  /** Its tickets' rows, when they differ: which one it keeps is chosen here. */
  rows?: RowChoice;
  /** Save it: settles with why it wasn't saved, or null once it was (and the dialog closes). */
  onSave: (name: string, body: TemplateBody) => Promise<string | null>;
  /** Replace saved template `id` with it (templates:update), offered while its name is that one's; settles as onSave does. */
  onReplace?: (id: string, name: string, body: TemplateBody) => Promise<string | null>;
  home: () => HTMLElement | null;
  onClose: () => void;
}

/** The saved templates' ids and names (templates:list), for Replace; why they couldn't be read, when they couldn't. */
function useSavedNames(on: boolean): { saved: { id: string; name: string }[]; error: string | null } {
  const [got, setGot] = useState<{ saved: { id: string; name: string }[]; error: string | null }>({ saved: [], error: null });
  useEffect(() => {
    if (!on) return;
    let alive = true;
    const failed = (why: string) => {
      console.warn(`[mockingbird] reading the saved templates for Replace: ${why}`);
      if (alive) setGot({ saved: [], error: why });
    };
    window.mb.templatesList().then(
      (r: IpcResult<TemplateList>) => (isErr(r) ? failed(r.error) : alive && setGot({ saved: r.templates.map((t) => ({ id: t.template.id, name: t.template.name })), error: r.broken ?? null })),
      (err: unknown) => failed(err instanceof Error ? err.message : String(err))
    );
    return () => void (alive = false);
  }, [on]);
  return got;
}

/**
 * Save as template: the chain as it'll be kept, every step's prompt whole, what was simplified, redacted or left out
 * said above it. What's saved is what's shown: main refuses text holding a secret-looking value or a home folder's path
 * rather than changing it. A name a saved template has offers Replace in Save's place (with `onReplace`), which writes
 * over that one. A pipeline whose tickets' rows differ (`rows`) offers which row it keeps: choosing another drafts it
 * again, what was edited below starting over. Kept on this Mac only, never sent to teammates.
 */
export function SaveTemplateDialog({ draft: firstDraft, leftOut, simplified: firstSaid = [], rows, onSave, onReplace, home, onClose }: SaveTemplateProps) {
  const head = useRef<HTMLDivElement>(null);
  const { heldOff } = useOpenSettle(() => head.current?.closest<HTMLElement>(".modal"));
  const modelRead = useCatalog();
  const catalog = modelRead.catalog;
  const [drafted, setDrafted] = useState<{ draft: TemplateDraft; simplified: readonly string[]; ticket: string | null }>({ draft: firstDraft, simplified: firstSaid, ticket: rows?.ticket ?? null });
  const { draft, simplified } = drafted;
  const [name, setName] = useState(firstDraft.name);
  const [body, setBody] = useState<TemplateBody>(() => structuredClone(firstDraft.body));
  const plan = useMemo(() => layOutPlan(body, { room: false, ticket: true }), [body]);
  // a step's Once per ticket box can break a template's rules (a step in the checkout, a terminal apart from its agent)
  const ruleWhy = useMemo(() => templateRefusal(asShown(body)), [body]);
  const [busy, setBusy] = useState(false);
  const busyNow = useRef(false);
  const [error, setError] = useState("");
  const [rowBusy, setRowBusy] = useState(false);
  const chooseRow = async (t: string) => {
    if (!rows || rowBusy || t === drafted.ticket) return;
    setRowBusy(true);
    setError("");
    let r: Awaited<ReturnType<RowChoice["choose"]>>;
    try {
      r = await rows.choose(t);
    } catch (err) {
      r = { error: err instanceof Error ? err.message : String(err) };
    }
    setRowBusy(false);
    if (isErr(r)) {
      console.warn(`[mockingbird] drafting the template from ${rowLabel(t)}'s row: ${r.error}`);
      return setError(`Couldn't keep ${rowLabel(t)}'s row: ${r.error}`);
    }
    const next = r;
    // a name not typed over follows the draft
    setName((n) => (n === draft.name ? next.draft.name : n));
    setBody(structuredClone(next.draft.body));
    setDrafted({ draft: next.draft, simplified: next.simplified, ticket: t });
  };
  const names = useSavedNames(!!onReplace);
  const clash = onReplace ? names.saved.find((t) => t.name.toLowerCase() === name.trim().toLowerCase()) : undefined;
  const save = async () => {
    if (busyNow.current || heldOff("settle") || !name.trim() || ruleWhy || rowBusy) return;
    busyNow.current = true;
    setBusy(true);
    setError("");
    let why: string | null;
    try {
      why = clash && onReplace ? await onReplace(clash.id, name.trim(), asShown(body)) : await onSave(name.trim(), asShown(body));
    } catch (err) {
      console.warn(`[mockingbird] saving the template ${name}:`, err);
      why = `Couldn't save it: ${err instanceof Error ? err.message : String(err)}`;
    } finally {
      busyNow.current = false;
      setBusy(false);
    }
    if (why) setError(why);
  };
  const notes = [...simplified, ...draft.notes, ...(leftOut.length ? [`Not in the chain, so not kept: ${leftOut.join(", ")} (other branches).`] : [])];
  return (
    <Modal
      className="modal tp tp-save"
      onClose={onClose}
      closeOnBackdrop={!heldOff("settle")}
      handsBack={notToTerminal(home)}
      onKeyDown={(e) => {
        if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) {
          e.preventDefault();
          if (!e.repeat) void save();
        }
      }}
    >
      <div className="tp-head" ref={head}>
        <h3>Save as template</h3>
        <span className="tp-prov">kept on this Mac, never sent to teammates</span>
      </div>
      <div className="tp-sec">
        <div className="tp-k">Name</div>
        <input type="text" className="tp-name-in" aria-label="The template's name" value={name} maxLength={60} onChange={(e) => setName(e.target.value)} autoFocus />
      </div>
      {clash && (
        <div className="tp-note amber" data-note="replace">
          There's a template called “{clash.name}” already: Replace writes over it, or name this one another way.
        </div>
      )}
      {names.error && (
        <div className="tp-note dim" data-note="unread">
          The saved templates couldn't be read ({names.error}), so a name one has can't be offered as Replace.
        </div>
      )}
      {notes.map((n) => (
        <div key={n} className="tp-note dim" data-note>
          {n}
        </div>
      ))}
      {rows && (
        <div className="tp-sec tp-rows" data-rows>
          <div className="tp-k">Keep</div>
          <div className="tp-line2">
            <Select
              className="tp-row"
              value={drafted.ticket ?? ""}
              disabled={rowBusy}
              title="Whose row of steps it keeps: another drafts it again, and what's edited below starts over"
              options={rows.rows.map((r) => ({ value: r.ticket, label: `${rowLabel(r.ticket)}'s row`, description: r.says }))}
              onChange={(v) => void chooseRow(v)}
            />
          </div>
        </div>
      )}
      <div className="tp-steps solo">
        <ChainSketch body={body} plan={plan} width={540} />
        <CatalogNote read={modelRead} />
        {ruleWhy && (
          <div className="tp-line red" data-flag="rules">
            {ruleWhy}
          </div>
        )}
        <StepRows
          body={body}
          plan={plan}
          catalog={catalog}
          editNames
          onStep={(k, p) => setBody((b) => withStep(b, k, p))}
          onWire={(j, p) => setBody((b) => withWire(b, j, p))}
          onStartFirst={(starts) => setBody((b) => ({ ...b, startFirst: starts }))}
          onPerTicket={(k, on) => setBody((b) => withPerTicket(b, k, on))}
        />
      </div>
      {error && (
        <div className="tp-note red" role="alert">
          {error}
        </div>
      )}
      <div className="tp-foot">
        <span className="tp-where">{plural(body.steps.length, "step")} · {plural(body.wires.length, "wire")} · {automaticGates(body)} automatic</span>
        <button className="outline" onClick={onClose}>
          Cancel
        </button>
        <button className="primary" data-act={clash ? "replace" : "save"} disabled={busy || rowBusy || !name.trim() || !!ruleWhy || heldOff("settle")} title={ruleWhy ?? undefined} onClick={() => void save()}>
          {busy ? "Saving…" : clash ? "Replace" : "Save template"}
          {!busy && <span className="kbd"> ⌘↵</span>}
        </button>
      </div>
    </Modal>
  );
}

// ---- the Orchestrator's plan (W17) --------------------------------------------------------------

/** A plan's sketch key for an end that isn't one of its steps: its Orchestrator, or a workspace there already. */
const ME_KEY = "me";
const existingKey = (i: number) => `x${i}`;

/**
 * Plan `p` as the chain sketch draws a template: its Orchestrator and the workspaces it wires to as boxes of their own
 * beside its steps, each wire's gate as it's laid out (`layout`, or as written while the plan can't be checked). Each
 * box's ticket, for its lanes: a step's own, else its Orchestrator's; a workspace there already its own.
 */
function planSketch(p: Plan, v: PlanView, layout: PlanLayOut | null): { body: TemplateBody; plan: LayOutPlan; tickets: SketchTickets } {
  const named = [...new Set(p.wires.flatMap((w) => [w.from, w.to]).filter((e) => Object.hasOwn(v.existing, e)))];
  const keyOf = (e: string) => (e === ME ? ME_KEY : named.includes(e) ? existingKey(named.indexOf(e)) : e);
  const steps: TemplateStep[] = [
    { key: ME_KEY, name: v.me.title, agent: v.me.agent ?? "claude", folder: "new", prompt: "" },
    ...named.map((e, i): TemplateStep => ({ key: existingKey(i), name: v.existing[e].title, agent: v.existing[e].agent ?? "claude", folder: "new", prompt: "" })),
    ...p.steps.map((s): TemplateStep => ({ key: s.key, name: s.name, agent: s.agent, folder: s.folder === "orchestrator" ? { sameAs: ME_KEY } : s.folder, prompt: s.prompt })),
  ];
  const wires: TemplateWire[] = p.wires.map((w) => ({ ...w, from: keyOf(w.from), to: keyOf(w.to) }));
  const mine = v.held.ticket ?? v.me.ticket;
  const of = new Map<string, string | null>([[ME_KEY, mine], ...named.map((e, i): [string, string | null] => [existingKey(i), v.existing[e].ticket]), ...p.steps.map((s): [string, string | null] => [s.key, s.ticket ?? mine])]);
  const titles = new Map<string, string | null>([...(mine ? [[mine, v.ticketTitle] as [string, string | null]] : []), ...v.tickets.map((t): [string, string | null] => [t.id, t.title])]);
  return {
    tickets: { of, titles },
    body: { startFirst: true, steps, wires },
    plan: {
      steps: steps.map((s) => ({ step: s, starts: false, terminal: s.agent === "terminal" ? { laid: true, why: "" } : null })),
      wires: p.wires.map((w, i) => ({ wire: wires[i], gate: layout?.wires[i]?.gate ?? w.gate ?? "ask", forced: !!layout?.wires[i]?.forced, afterStart: false, skipped: false, problem: null })),
      forced: layout?.forced ?? 0,
      problems: [],
    },
  };
}

const withPlanStep = (p: Plan, key: string, patch: Partial<PlanStep>): Plan => ({
  ...p,
  steps: p.steps.map((s) => {
    if (s.key !== key) return s;
    const next: PlanStep = { ...s, ...patch };
    for (const k of ["model", "effort", "repo", "ticket"] as const) if (next[k] === undefined) delete next[k];
    return next;
  }),
});
const withPlanWire = (p: Plan, j: number, patch: Partial<PlanWire>): Plan => ({
  ...p,
  wires: p.wires.map((w, i) => {
    if (i !== j) return w;
    const next: PlanWire = { ...w, ...patch };
    for (const k of ["when", "gate", "template", "rounds", "toolOutput"] as const) if (next[k] === undefined) delete next[k];
    return next;
  }),
});
/** Plan `p` as the dialog shows it: each gate as shown, a team room's forced ask sent as ask, so main makes what was read. */
const asShownPlan = (p: Plan, layout: PlanLayOut | null): Plan => ({ ...p, wires: p.wires.map((w, j) => (layout?.wires[j]?.forced ? { ...w, gate: "ask" as const } : w)) });

/** Plan `p` without step `key` and the wires that reach it: what's left is checked as any plan is. */
const withoutStep = (p: Plan, key: string): Plan => ({ ...p, steps: p.steps.filter((s) => s.key !== key), wires: p.wires.filter((w) => w.from !== key && w.to !== key) });

/** How long ago `at` was, as the dialog says it: "6m ago", or "just now". */
const ago = (at: number): string => {
  const a = agoShort(at);
  return a === "now" ? "just now" : `${a} ago`;
};

const WHEN_LABEL: Record<WireWhen, string> = { finished: "When it finishes", manual: "When you send it", "pr-merged": "When its PR merges" };

export interface PlanPickerProps {
  view: PlanView;
  /** The plan isn't held any more (replaced, laid out or dismissed): main would refuse its Lay out, and the dialog says so. */
  gone: boolean;
  /** Opened on the tray's Dismiss…: the note to its Orchestrator shown first. */
  dismissing?: boolean;
  /** A newer plan its Orchestrator proposed while this one is open, waiting for the dialog to close; null when none. */
  newer?: { at: number } | null;
  areaTitle: (key: string) => string | null;
  /**
   * Lay out: the plan as shown (each gate as shown, a team room's forced ask sent as ask) and the area and room it was
   * shown in; settles with why nothing was laid out, or null once it was (and the dialog closes).
   */
  onLayOut: (id: string, shown: Plan, at: PlanShownAt) => Promise<string | null>;
  /** Dismiss, with the note: settles with why it wasn't, or null once it was. */
  onDismiss: (id: string, note: string) => Promise<string | null>;
  home: () => HTMLElement | null;
  onClose: () => void;
}

/**
 * An Orchestrator's plan in the template picker (W17; section 4, "What the dialog shows"): who wrote it (its provenance
 * line: an agent that read a ticket others wrote), every step whole and editable (agent, model, effort, repo, where it
 * works, how it starts, its prompt never cut; a terminal's command flagged as one), every wire with its ends, type,
 * When, gate and rounds (an automatic gate in amber with Make it ask; a workspace there already marked so), what's
 * flagged (links, secret-looking values replaced, a team room's gates asking), and how old it is and whether it
 * replaced another. The same rules main holds it to run here on every edit, so Lay out is off saying why; main checks
 * it all again on what's sent, which is exactly what's shown. It takes Lay out as W9's picker does: no early click,
 * double click's second, burst's key or held ⌘↵, and the keyboard never handed to a terminal.
 */
export function PlanPicker({ view, gone, newer, dismissing, areaTitle, onLayOut, onDismiss, home, onClose }: PlanPickerProps) {
  const head = useRef<HTMLDivElement>(null);
  const { heldOff } = useOpenSettle(() => head.current?.closest<HTMLElement>(".modal"));
  const modelRead = useCatalog();
  const catalog = modelRead.catalog;
  // main holds a plan proposed while this one is open as waiting, so what the user is editing isn't replaced under them
  useEffect(() => {
    const say = (open: boolean) =>
      void window.mb.plansViewing(open ? view.id : null).then(
        (r) => isErr(r) && console.warn(`[mockingbird] the plan dialog ${open ? "opening on" : "closing on"} ${view.id}: ${r.error}`),
        (err: unknown) => console.warn(`[mockingbird] the plan dialog ${open ? "opening on" : "closing on"} ${view.id}:`, err)
      );
    say(true);
    return () => say(false);
  }, [view.id]);
  const [body, setBody] = useState<Plan>(() => structuredClone(view.held.plan));
  const ctx = useMemo(
    () => ({ me: view.me, existing: view.existing, installed: view.installed, catalog, repos: view.repos, otherRepos: view.otherRepos, room: !!view.room, ticket: view.held.ticket, tickets: view.tickets.map((t) => t.id) }),
    [view, catalog]
  );
  const several = view.tickets.length > 1;
  const checked = useMemo((): { layout: PlanLayOut } | { problem: string } => {
    try {
      return { layout: checkPlan(body, ctx) };
    } catch (err) {
      return { problem: err instanceof Error ? err.message : String(err) };
    }
  }, [body, ctx]);
  const layout = "layout" in checked ? checked.layout : null;
  const sketch = useMemo(() => planSketch(body, view, layout), [body, view, layout]);
  const flags = layout ? planFlags(body, layout, ctx, view.held.notes) : (view.held.notes ?? []);
  const nameOf = (e: string) => (e === ME ? view.me.title : (body.steps.find((s) => s.key === e)?.name ?? view.existing[e]?.title ?? e));
  const [busy, setBusy] = useState<"layout" | "dismiss" | null>(null);
  const busyNow = useRef(false);
  const [error, setError] = useState("");
  const [note, setNote] = useState<string | null>(dismissing ? "" : null);
  const blocked = gone ? "This plan isn't held any more: it was replaced, laid out or dismissed." : "problem" in checked ? checked.problem : null;
  const act = async (which: "layout" | "dismiss") => {
    if (busyNow.current || heldOff("settle") || (which === "layout" && blocked)) return;
    busyNow.current = true;
    setBusy(which);
    setError("");
    let why: string | null;
    try {
      why = which === "layout" ? await onLayOut(view.id, asShownPlan(body, layout), { area: view.area, room: view.room }) : await onDismiss(view.id, note ?? "");
    } catch (err) {
      console.warn(`[mockingbird] ${which === "layout" ? "laying out" : "dismissing"} plan ${view.id}:`, err);
      why = `Couldn't ${which === "layout" ? "lay it out" : "dismiss it"}: ${err instanceof Error ? err.message : String(err)}`;
    } finally {
      busyNow.current = false;
      setBusy(null);
    }
    if (why) setError(why);
  };
  const ticket = view.held.ticket ? `#${view.held.ticket}${view.ticketTitle ? ` · ${view.ticketTitle}` : ""}` : null;
  // what main fills {ticket} in with (plans.ts' lay-out, as a template's)
  const tLine = ticketLine(view.held.ticket, view.ticketTitle);
  const where = [`in ${areaTitle(view.area) ?? view.area}`, plural(body.steps.length, "step"), plural(body.wires.length, "wire"), ...(view.room ? ["team room: gates ask"] : [])].join(" · ");
  const held = heldOff("settle");
  return (
    <Modal
      className={`modal tp tp-plan${several ? " lanes" : ""}`}
      onClose={onClose}
      closeOnBackdrop={!held}
      handsBack={notToTerminal(home)}
      onKeyDown={(e) => {
        if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) {
          e.preventDefault();
          if (!e.repeat && note === null) void act("layout");
        }
      }}
    >
      <div className="tp-head" ref={head}>
        <h3>{view.me.title}'s plan</h3>
        <span className="tp-prov" data-provenance>
          {provenanceOf(view)}
        </span>
      </div>
      {several ? (
        <div className="tp-sec" data-tickets>
          <div className="tp-k">Tickets</div>
          <div className="tp-tickets">
            {view.tickets.map((t) => (
              <div key={t.id} className="tp-line2">
                #{t.id}
                {t.title ? ` · ${t.title}` : ""}
              </div>
            ))}
          </div>
        </div>
      ) : ticket ? (
        <div className="tp-sec">
          <div className="tp-k">Ticket</div>
          <div className="tp-line2">{ticket}</div>
        </div>
      ) : view.council ? (
        <div className="tp-sec" data-council>
          <div className="tp-k">Council</div>
          <div className="tp-line2">{view.council} · no ticket, so no stages, pull requests or PR-merged wires</div>
        </div>
      ) : null}
      <div className="tp-sec">
        <div className="tp-k">Summary</div>
        <div className="tp-summary" data-summary title="Its agent's words">
          {body.summary}
        </div>
      </div>
      <div className="tp-note dim" data-flag="age">
        Proposed {ago(view.held.at)}{view.held.replaces ? ", replacing its earlier plan" : ""}. Nothing of it exists until you lay it out, and any of it can be changed first.
      </div>
      {newer && (
        <div className="tp-note amber" data-flag="newer">
          {view.me.title} proposed a newer plan {ago(newer.at)}. It waits while this one is open, so your edits stay: closing this replaces it with that one; laying this one out or dismissing it keeps that one for later.
        </div>
      )}
      <div className="tp-note dim" data-flag="ticket">
        {several
          ? `{ticket} in a step's prompt names the ticket it's on, and its stages and pull request are that ticket's. Only a step on #${view.held.ticket} works in ${view.me.title}'s folder, which is on its branch.`
          : tLine
            ? `{ticket} in a prompt is “${tLine}”.`
            : "{ticket} in a prompt is empty: its Orchestrator is on no ticket."}
      </div>
      {view.room && (
        <div className="tp-note dim" data-flag="room">
          {areaTitle(view.area) ?? view.area} is a team room's area: its steps start as room sessions, under the room's guardrails, and your teammates will see them. Every gate asks.
        </div>
      )}
      {flags.map((f) => (
        <div key={f} className="tp-note amber" data-flag="plan">
          {f}
        </div>
      ))}
      <div className="tp-steps solo">
        <ChainSketch body={sketch.body} plan={sketch.plan} tickets={sketch.tickets} width={several ? LANES_SKETCH_W : 560} />
        <CatalogNote read={modelRead} />
        {body.steps.map((s, i) => {
          const p = layout?.steps[i] ?? null;
          const terminal = s.agent === "terminal";
          const into = body.wires.map((w, j) => ({ w, j })).filter((x) => x.w.to === s.key && carriesWork(x.w.type));
          const agent = terminal ? null : (s.agent as "claude" | "codex");
          const models = catalog && agent ? catalog[agent].models : [];
          const efforts = catalog && agent ? catalog[agent].efforts : [];
          return (
            <div key={s.key} className="tp-step" data-step={s.key}>
              <div className="tp-step-head">
                <span className="tp-dot" />
                <input type="text" className="tp-name tp-name-edit" aria-label={`Step ${i + 1}'s name`} value={s.name} maxLength={PLAN_MAX.name} onChange={(e) => setBody((b) => withPlanStep(b, s.key, { name: e.target.value }))} />
                {terminal ? (
                  <span className="tp-fixed" title="A terminal step stays a terminal">
                    Terminal
                  </span>
                ) : (
                  <>
                    <Select
                      className="tp-agent"
                      value={s.agent}
                      title={`${s.name}'s agent`}
                      options={(["claude", "codex"] as const).map((a) => ({ value: a, label: `${AGENT_NAME[a]}${view.installed.includes(a) ? "" : " (not installed)"}` }))}
                      onChange={(v) => setBody((b) => withPlanStep(b, s.key, { agent: v as "claude" | "codex", model: undefined, effort: undefined }))}
                    />
                    <Select
                      className="tp-model"
                      value={s.model ?? ""}
                      placeholder="Default model"
                      title={`${s.name}'s model`}
                      options={[{ value: "", label: "Default model" }, ...(s.model && !models.some((m) => m.id === s.model) ? [{ value: s.model, label: `${s.model} (not offered)` }] : []), ...models.map((m) => ({ value: m.id, label: m.label, description: m.description, group: m.group }))]}
                      onChange={(v) => setBody((b) => withPlanStep(b, s.key, { model: v || undefined }))}
                    />
                    <Select
                      className="tp-effort"
                      value={s.effort ?? ""}
                      placeholder="Default effort"
                      title={`${s.name}'s effort`}
                      options={[{ value: "", label: "Default effort" }, ...(s.effort && !efforts.includes(s.effort) ? [{ value: s.effort, label: `${s.effort} (not offered)` }] : []), ...efforts.map((e) => ({ value: e, label: e }))]}
                      onChange={(v) => setBody((b) => withPlanStep(b, s.key, { effort: v || undefined }))}
                    />
                  </>
                )}
                <button type="button" className="link tp-leave" title="Leave this step out, with its wires" onClick={() => setBody((b) => withoutStep(b, s.key))}>
                  Leave out
                </button>
              </div>
              <div className="tp-line dim" data-flag="where">
                <span className="grow">{p?.where ?? (s.folder === "orchestrator" ? `In ${view.me.title}'s folder.` : s.folder === "new" ? "A new worktree." : `In ${nameOf(s.folder.sameAs)}'s folder.`)}</span>
                {several && !terminal && (
                  <Select
                    className="tp-on"
                    value={s.ticket ?? ""}
                    placeholder="Which ticket?"
                    title={`The ticket ${s.name} works on: its {ticket}, stages and pull request`}
                    options={[...(s.ticket && !view.tickets.some((t) => t.id === s.ticket) ? [{ value: s.ticket, label: `#${s.ticket} (not one of its tickets)` }] : []), ...view.tickets.map((t) => ({ value: t.id, label: `On #${t.id}`, description: t.title ?? undefined }))]}
                    onChange={(v) => setBody((b) => withPlanStep(b, s.key, { ticket: v || undefined }))}
                  />
                )}
                {s.folder === "new" && view.repos.length + view.otherRepos.length > 1 && (
                  <Select
                    className="tp-repo"
                    value={s.repo ?? view.me.repo ?? ""}
                    title={`The repo ${s.name}'s worktree is made in: ${areaTitle(view.area) ?? view.area}'s${view.otherRepos.length ? ", or another under Mockingbird's repo folders" : ""}`}
                    options={planRepoOptions(view, areaTitle(view.area) ?? view.area)}
                    onChange={(v) => setBody((b) => withPlanStep(b, s.key, { repo: v === view.me.repo ? undefined : v }))}
                  />
                )}
              </div>
              {p && !terminal && (
                <div className={`tp-line ${p.starts ? "" : "dim"}`} data-flag="start">
                  {p.says}
                </div>
              )}
              <WholeText
                value={s.prompt}
                mono
                label={terminal ? `${s.name}'s command` : `${s.name}'s prompt`}
                placeholder={terminal ? "The command it runs, e.g. npm run dev" : "What it's told as it starts"}
                onChange={(v) => setBody((b) => withPlanStep(b, s.key, { prompt: v }))}
              />
              {terminal && (
                <div className="tp-line amber" data-flag="terminal">
                  Runs this as a command. {p?.terminal?.why ?? ""}
                </div>
              )}
              {into.map(({ w, j }) => (
                <div key={`flow-${j}`} className="tp-flow" data-wire={j}>
                  <div className="tp-line dim">
                    What {nameOf(w.from)} sends {w.type === "feedback" ? "back" : "it"} ({w.type}):
                  </div>
                  <WholeText
                    value={templateOf({ template: w.template, when: w.when ?? "finished" })}
                    mono
                    label={`What ${nameOf(w.from)} → ${s.name} sends`}
                    placeholder="{summary}"
                    onChange={(v) => setBody((b) => withPlanWire(b, j, { template: v }))}
                  />
                  {w.template !== undefined && !w.template.trim() && (
                    <div className="tp-line dim" data-flow-default>
                      Empty, so it sends the default: {flowOf(w).replace(/\s+/g, " ")}
                    </div>
                  )}
                </div>
              ))}
            </div>
          );
        })}
        <div className="tp-k pad">Wires</div>
        {body.wires.map((w, j) => {
          const lw = layout?.wires[j] ?? null;
          const gate: WireGate = lw?.gate ?? w.gate ?? "ask";
          const ends = [w.from, w.to].map((e) => (Object.hasOwn(view.existing, e) ? `${nameOf(e)} (there already)` : nameOf(e)));
          const carries = carriesWork(w.type);
          // a handoff Lay out sends still has its gate for whatever its source sends later
          const later = lw?.sentByLayOut ? "After that, it " : "";
          return (
            <div key={j} className="tp-wire" data-wire-row={j}>
              <div className="tp-step-head">
                <span className="tp-name">
                  {ends[0]} → {ends[1]}
                </span>
                <span className="tp-fixed">{w.type}</span>
                {carries && (
                  <Select
                    className="tp-when"
                    value={w.when ?? "finished"}
                    title="When it readies"
                    // a plan on no ticket has no pull request to wait for: offered only when it's set already, so its refusal shows
                    options={WIRE_WHENS.filter((x) => x !== "pr-merged" || view.held.ticket || w.when === x).map((x) => ({ value: x, label: WHEN_LABEL[x] }))}
                    onChange={(v) => setBody((b) => withPlanWire(b, j, { when: v === "finished" ? undefined : (v as WireWhen) }))}
                  />
                )}
                {w.type === "feedback" && (
                  <Select
                    className="tp-rounds"
                    value={String(w.rounds ?? 3)}
                    title="Its rounds: at the limit it stops and asks you"
                    options={Array.from({ length: PLAN_MAX.rounds }, (_x, i) => ({ value: String(i + 1), label: `↺ ${i + 1} ${i ? "rounds" : "round"}` }))}
                    onChange={(v) => setBody((b) => withPlanWire(b, j, { rounds: Number(v) }))}
                  />
                )}
                <button type="button" className="link tp-leave" title="Leave this wire out" onClick={() => setBody((b) => ({ ...b, wires: b.wires.filter((_x, i) => i !== j) }))}>
                  Leave out
                </button>
              </div>
              {lw?.sentByLayOut && (
                <div className="tp-line dim" data-flag="sent">
                  Lay out sends it: “{nameOf(w.to)}” starts with its prompt above, and this handoff counts as sent.
                </div>
              )}
              {carries && lw?.forced ? (
                <div className="tp-line dim" data-flag="asks">
                  {later ? `${later}asks` : "It asks"}, not automatic. {ROOM_ASKS}.
                </div>
              ) : carries && gate === "automatic" ? (
                <div className="tp-line amber" data-flag="automatic">
                  <span className="grow">{later ? `${later}sends` : "Sends"} without asking{w.when === "pr-merged" ? ` once ${nameOf(w.from)}'s pull request merges` : ` once ${nameOf(w.from)} finishes`}.</span>
                  <button type="button" className="link" onClick={() => setBody((b) => withPlanWire(b, j, { gate: "ask" }))}>
                    Make it ask
                  </button>
                </div>
              ) : carries ? (
                <div className="tp-line dim" data-flag="ask">
                  {later ? `${later}asks` : "Asks"}: you send it from its gate.
                </div>
              ) : null}
              {w.type === "context" && (
                <div className="tp-line dim" data-flag="context">
                  <span className="grow">
                    “{nameOf(w.to)}” can read “{nameOf(w.from)}”{w.toolOutput === false ? ", without its tool output" : ", its tool output included"}. Nothing is pushed.
                  </span>
                  <label className="tp-check">
                    <input type="checkbox" checked={w.toolOutput !== false} onChange={(e) => setBody((b) => withPlanWire(b, j, { toolOutput: e.target.checked ? undefined : false }))} />
                    Include tool output
                  </label>
                </div>
              )}
            </div>
          );
        })}
      </div>
      {blocked && (
        <div className="tp-note red" data-flag="blocked">
          {blocked}
        </div>
      )}
      {error && (
        <div className="tp-note red" role="alert">
          {error}
        </div>
      )}
      {note !== null && (
        <div className="tp-sec" data-dismiss>
          <div className="tp-k">Note to {view.me.title}</div>
          <textarea className="tp-prompt" rows={3} aria-label={`Your note to ${view.me.title}`} placeholder="Why, or what to propose instead (optional)" value={note} maxLength={2000} onChange={(e) => setNote(e.target.value)} />
        </div>
      )}
      <div className="tp-foot">
        <span className="tp-where" title={where}>
          {where}
        </span>
        {note === null ? (
          <>
            <button className="outline" data-act="dismiss-open" disabled={!!busy || gone} onClick={() => setNote("")}>
              Dismiss…
            </button>
            <button className="outline" onClick={onClose}>
              Cancel
            </button>
            <button className="primary" data-act="layout" disabled={!!busy || !!blocked || held} title={blocked ?? undefined} onClick={() => void act("layout")}>
              {busy === "layout" ? "Laying out…" : "Lay out"}
              {busy !== "layout" && <span className="kbd"> ⌘↵</span>}
            </button>
          </>
        ) : (
          <>
            <button className="outline" disabled={!!busy} onClick={() => setNote(null)}>
              Back
            </button>
            <button className="primary" data-act="dismiss" disabled={!!busy || gone || held} title={gone ? (blocked ?? undefined) : `Nothing is made; ${view.me.title} is told, with your note`} onClick={() => void act("dismiss")}>
              {busy === "dismiss" ? "Dismissing…" : "Dismiss plan"}
            </button>
          </>
        )}
      </div>
    </Modal>
  );
}
