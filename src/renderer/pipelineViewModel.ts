import type { PipelineSummary, PipelineView, StepView, WireView } from "../shared/pipelineApi";
import type { Activity, Handoff } from "../shared/pipelineRuns";
import type { Rect } from "../shared/landscape";
import type { ResolvedLayout, Tile } from "../shared/landscapeModel";
import { fmtElapsed, plural } from "../shared/format";

/**
 * The Pipelines list's, the Pipeline view's and the canvas frames' plain logic (PipelinesPanel.tsx, PipelineView.tsx,
 * PipelineFrames.tsx): what each row says, in which colour, and where a frame goes. A step's or a wire's state is
 * worded from main's view of it (pipelines:get); a ticket's stage never is: it's the Stages chip's, not the run's.
 */

/**
 * What a state's colour says. `you` is the only one drawn amber, and only what waits on a person is `you`: a handoff
 * ready at a gate that asks, held or failed at one that sends by itself, maybe sent, or left unsent in a prompt; a step
 * asking something.
 */
export type Tone = "you" | "working" | "done" | "failed" | "quiet" | "plain";

/** Each tone's colour (styles.css tokens). */
export const TONE_COLOUR: Readonly<Record<Tone, string>> = {
  you: "var(--amber-text)",
  working: "var(--teal-text)",
  done: "var(--text-3)",
  failed: "var(--red)",
  quiet: "var(--text-3)",
  plain: "var(--text-2)",
};

/** A step's dot: its fill and ring. Amber only for a step asking you something. */
export const DOT_COLOUR: Readonly<Record<Tone, { fill: string; ring: string }>> = {
  you: { fill: "var(--amber)", ring: "transparent" },
  working: { fill: "var(--teal)", ring: "transparent" },
  done: { fill: "var(--idle)", ring: "transparent" },
  failed: { fill: "var(--red)", ring: "transparent" },
  quiet: { fill: "transparent", ring: "var(--idle)" },
  plain: { fill: "var(--idle)", ring: "transparent" },
};

/** "11:20" today, else "Mar 4 11:20". */
export function clock(at: number, now = Date.now()): string {
  const d = new Date(at);
  const time = d.toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit", hour12: false });
  return d.toDateString() === new Date(now).toDateString() ? time : `${d.toLocaleDateString(undefined, { month: "short", day: "numeric" })} ${time}`;
}

const AGENT_NAME: Record<StepView["agent"], string> = { claude: "Claude", codex: "Codex", terminal: "Terminal" };

// ---- the run sheet ------------------------------------------------------------------------------

export interface StepRow {
  kind: "step";
  id: string;
  title: string;
  ticket: string | null;
  agent: string;
  model: string | null;
  area: string;
  state: string;
  tone: Tone;
}

export interface WireRow {
  kind: "wire";
  /** Its first wire's id: a step's context links are one row. */
  key: string;
  wires: string[];
  from: string;
  /** The steps it goes to, by title. */
  to: string;
  glyph: string;
  type: WireView["type"];
  /** "handoff", "feedback · round 1 of 3", "context". */
  label: string;
  state: string;
  tone: Tone;
  /** What a person's Send would send: the message waiting at an asking gate, whole. */
  send: { wire: string; pending: string; body: string } | null;
}

export type SheetRow = StepRow | WireRow;

/** Whether a row waits on a person: the one thing amber says. */
export const blockedOnYou = (r: SheetRow): boolean => r.tone === "you";

/** What step `s` is doing, as its row says it; `into` are the wires to it. Never its ticket's stage. */
export function stepState(s: StepView, into: readonly WireView[], now = Date.now()): { state: string; tone: Tone } {
  if (s.live === "waiting") return { state: s.waitingReason ? `Asks you: ${s.waitingReason}` : "Waits on you", tone: "you" };
  if (s.status === "failed") return { state: `Failed${s.exitCode !== null ? ` · exit ${s.exitCode}` : ""}${s.exitedAt ? ` ${clock(s.exitedAt, now)}` : ""}`, tone: "failed" };
  if (s.status === "done") return { state: `Done${s.finishedAt ? ` · finished ${clock(s.finishedAt, now)}` : ""}${s.live === "closed" ? " · closed" : ""}`, tone: "done" };
  if (s.status === "not-started") return { state: into.some((w) => w.type === "handoff" || w.type === "feedback") ? "Not started · waits for its handoff" : "Not started", tone: "quiet" };
  if (s.live === "working") {
    const since = s.promptAt ?? s.startedAt;
    return { state: since ? `Working ${fmtElapsed(since, false, now)}` : "Working", tone: "working" };
  }
  if (s.live === "exited") return { state: "Exited · its step isn't finished", tone: "plain" };
  if (s.live === "closed") return { state: "Closed · its step isn't finished", tone: "quiet" };
  return { state: "Turn ended · its step isn't finished", tone: "plain" };
}

const WHEN: Record<WireView["when"], string> = { finished: "When it finishes", manual: "When you send it", "pr-merged": "When its PR merges" };

/** What wire `w` is doing, as its row says it, and what Send would send from there. */
export function wireState(w: WireView, now = Date.now()): { state: string; tone: Tone; send: WireRow["send"] } {
  if (w.type === "context") return { state: "Can read it", tone: "quiet", send: null };
  const g = w.gate;
  const why = (s: string | undefined) => (s ? ` · ${s}` : "");
  if (g.unconfirmed) return { state: `May have reached it · say whether${why(w.delivery?.why)}`, tone: "you", send: null };
  if (g.state === "ready") {
    const held = w.delivery?.state === "held";
    const failed = w.delivery?.state === "failed";
    const send = w.pending && (g.gate === "ask" || held || failed) ? { wire: w.id, pending: w.pending.id, body: w.pending.body } : null;
    if (held) return { state: `Held for you${why(w.delivery?.why)}`, tone: "you", send };
    if (failed) return { state: `Didn't send${why(w.delivery?.why)}`, tone: "you", send };
    if (g.gate === "ask") return { state: `Ready to send${g.why ? ` · ${g.why}` : ""}`, tone: "you", send };
    return { state: "Sends by itself", tone: "working", send: null };
  }
  if (g.state === "sending") return { state: "Sending…", tone: "working", send: null };
  if (g.state === "sent") {
    const at = w.delivery?.at;
    if (g.placed) return { state: `In its prompt, unsent${at ? ` · ${clock(at, now)}` : ""}`, tone: "you", send: null };
    return { state: `Sent${at ? ` ${clock(at, now)}` : ""}${w.delivery?.automatic ? " by itself" : ""}${why(w.delivery?.why)}`, tone: "quiet", send: null };
  }
  if (g.state === "blocked") return { state: `Blocked${why(g.why)}`, tone: "failed", send: null };
  if (g.atLimit) return { state: "No rounds left", tone: "quiet", send: null };
  return { state: `${WHEN[w.when]} · ${g.gate === "ask" ? "asks you" : "sends by itself"}`, tone: "quiet", send: null };
}

const GLYPH: Record<WireView["type"], string> = { handoff: "→", feedback: "↺", context: "⇢", worktree: "⧉" };

/**
 * A pipeline's run sheet: its steps in stage order, each followed by the wires out of it, its context links as one row.
 * A folder-sharing (worktree) wire joins a terminal, which isn't a step, and isn't listed.
 */
export function sheetRows(v: Pick<PipelineView, "steps" | "wires">, now = Date.now()): SheetRow[] {
  const title = new Map(v.steps.map((s) => [s.id, s.title]));
  const named = (id: string) => title.get(id) ?? "a workspace that's gone";
  const out: SheetRow[] = [];
  for (const s of v.steps) {
    const { state, tone } = stepState(
      s,
      v.wires.filter((w) => w.to === s.id),
      now
    );
    out.push({ kind: "step", id: s.id, title: s.title, ticket: s.ticket, agent: AGENT_NAME[s.agent], model: s.model, area: s.area, state, tone });
    const outs = v.wires.filter((w) => w.from === s.id && w.type !== "worktree");
    const context = outs.filter((w) => w.type === "context");
    for (const w of outs.filter((x) => x.type !== "context")) {
      const st = wireState(w, now);
      const label = w.type === "feedback" ? `feedback${w.rounds ? ` · round ${w.rounds.used} of ${w.rounds.limit}` : ""}` : w.type;
      out.push({ kind: "wire", key: w.id, wires: [w.id], from: s.id, to: named(w.to), glyph: GLYPH[w.type], type: w.type, label, ...st });
    }
    if (context.length)
      out.push({
        kind: "wire",
        key: context[0].id,
        wires: context.map((w) => w.id),
        from: s.id,
        to: context.map((w) => named(w.to)).join(", "),
        glyph: GLYPH.context,
        type: "context",
        label: "context",
        state: context.length > 1 ? "They can read it" : "Can read it",
        tone: "quiet",
        send: null,
      });
  }
  return out;
}

/** The handoff a pipeline's view selects first: the first message waiting for your Send, else none. */
export const firstToSend = (rows: readonly SheetRow[]): string | null => rows.find((r): r is WireRow => r.kind === "wire" && !!r.send)?.key ?? null;

/** What its progress line says: "2 of 7 done · now: Writers stop (working 38 min) · 1 handoff waits for you". */
export function progressLine(s: PipelineSummary, now = Date.now()): string {
  const parts = [s.done === s.steps && s.steps > 0 ? `All ${s.steps} done` : `${s.done} of ${s.steps} done`];
  if (s.working.length) parts.push(`now: ${s.working.map((w) => (w.since ? `${w.title} (working ${fmtElapsed(w.since, false, now)})` : w.title)).join(", ")}`);
  if (s.failed) parts.push(`${s.failed} failed`);
  if (s.waits) parts.push(`${plural(s.waits, "handoff")} ${s.waits === 1 ? "waits" : "wait"} for you`);
  if (s.asks) parts.push(`${plural(s.asks, "step")} ${s.asks === 1 ? "asks" : "ask"} you something`);
  return parts.join(" · ");
}

/** Where it came from, under its name: "6 tickets · 7 steps · laid out from the Orchestrator's plan in #5162". */
export function originLine(s: PipelineSummary): string {
  const where = s.origin === "plan" ? `laid out from the Orchestrator's plan${s.ticket ? ` in #${s.ticket}` : ""}` : s.origin === "template" ? "made from a template" : "wired by hand";
  return [s.tickets.length > 1 ? plural(s.tickets.length, "ticket") : null, plural(s.steps, "step"), where].filter(Boolean).join(" · ");
}

// ---- the selected handoff -----------------------------------------------------------------------

/** What the aside shows for a selected row: the message waiting there, else the last that went along it. */
export interface Shown {
  title: string;
  tone: Tone;
  fromTo: string;
  body: string | null;
  /** How long it was when its body was dropped by the history's caps. */
  chars: number;
  note: string | null;
  send: WireRow["send"];
}

/** The aside for row `key` (a wire row's, or a step's id: its start prompt). */
export function shownFor(key: string | null, v: Pick<PipelineView, "steps" | "wires" | "handoffs">, rows: readonly SheetRow[], now = Date.now()): Shown | null {
  if (!key) return null;
  const row = rows.find((r) => (r.kind === "wire" ? r.key === key : r.id === key));
  if (!row) return null;
  const step = (id: string) => v.steps.find((s) => s.id === id);
  if (row.kind === "step") {
    const prompt = v.handoffs.find((h) => h.kind === "prompt" && h.to === row.id);
    return prompt ? fromHistory(prompt, `${row.title}'s start prompt`, now) : { title: `${row.title}'s start prompt`, tone: "quiet", fromTo: "", body: null, chars: 0, note: "Its start prompt wasn't kept: it started before pipeline history was, or it hasn't started.", send: null };
  }
  const fromTo = `${step(row.from)?.title ?? "a workspace that's gone"} → ${row.to}`;
  if (row.type === "context") return { title: "Context link", tone: "quiet", fromTo, body: null, chars: 0, note: "It carries nothing: the other end reads this step's summary and changes when it wants them.", send: null };
  const w = v.wires.find((x) => x.id === row.key)!;
  if (w.pending) {
    const to = step(w.to);
    const note = row.send ? (to?.status === "not-started" ? `Sending starts ${to.title} with this as its prompt.` : `Sending gives it to ${to?.title ?? "the other end"} as its next prompt.`) : null;
    return { title: row.state, tone: row.tone, fromTo, body: w.pending.body, chars: w.pending.body.length, note, send: row.send };
  }
  const last = v.handoffs.find((h) => h.kind === "handoff" && h.wire === w.id);
  return last ? { ...fromHistory(last, row.state, now), fromTo, tone: row.tone } : { title: row.state, tone: row.tone, fromTo, body: null, chars: 0, note: "Nothing has gone along it yet.", send: null };
}

function fromHistory(h: Handoff, title: string, now: number): Shown {
  return {
    title,
    tone: "quiet",
    fromTo: h.fromTitle ? `${h.fromTitle} → ${h.toTitle}` : h.toTitle,
    body: h.body,
    chars: h.chars,
    note: h.body === null ? `Its ${plural(h.chars, "character")} weren't kept: the history keeps the newest bodies.` : `${h.kind === "prompt" ? "Started" : handoffWord(h.state)} ${clock(h.at, now)}${h.why ? ` · ${h.why}` : ""}`,
    send: null,
  };
}

const handoffWord = (s: Handoff["state"]): string => ({ queued: "Queued", sent: "Sent", placed: "Left in its prompt", failed: "Didn't send", held: "Held", started: "Started" })[s];

// ---- Activity -----------------------------------------------------------------------------------

/** One line of a pipeline's Activity, as a sentence. */
export function activityLine(a: Activity): string {
  switch (a.kind) {
    case "started":
      return `${a.title} started${a.handoff ? ", with its prompt" : ""}.`;
    case "startFailed":
      return `${a.title} didn't start: ${a.why}`;
    case "exited":
      return a.code === null || a.code === 0 ? `${a.title} exited.` : `${a.title} exited with code ${a.code}.`;
    case "renamed":
      return a.name ? `Renamed “${a.name}” (it was “${a.was}”).` : `Its name went back to the one from its steps (it was “${a.was}”).`;
    case "handoff": {
      const by = a.automatic ? " by itself" : "";
      const why = a.why ? ` ${a.why}` : "";
      if (a.state === "sent") return `${a.fromTitle}'s handoff to ${a.toTitle} was sent${by}.${why}`;
      if (a.state === "placed") return `${a.fromTitle}'s handoff was left in ${a.toTitle}'s prompt, unsent.${why}`;
      if (a.state === "held") return `${a.fromTitle}'s handoff to ${a.toTitle} is ready.${why || " It waits for you."}`;
      if (a.state === "failed") return `${a.fromTitle}'s handoff to ${a.toTitle} didn't send.${why}`;
      return `${a.fromTitle}'s handoff to ${a.toTitle} was queued${by}.${why}`;
    }
  }
}

// ---- the list -----------------------------------------------------------------------------------

/** "2 of 7", or "done" once every step is. */
export const progressOf = (s: Pick<PipelineSummary, "done" | "steps">): string => (s.steps > 0 && s.done === s.steps ? "done" : `${s.done} of ${s.steps}`);

/** Its share done, 0–100. */
export const percentOf = (s: Pick<PipelineSummary, "done" | "steps">): number => (s.steps ? Math.round((100 * s.done) / s.steps) : 0);

/** A list row's line under its name: "#5162 · 2 of 7 · round 1 of 3". */
export function listLine(s: PipelineSummary): string {
  return [s.ticket ? `#${s.ticket}` : null, progressOf(s), s.rounds ? `round ${s.rounds.used} of ${s.rounds.limit}` : null, s.failed ? `${s.failed} failed` : null].filter(Boolean).join(" · ");
}

export interface ListArea {
  key: string;
  title: string;
  /** The area's ticket, when it's a work item's: its group shows the ticket's stage and next step. */
  ticket: { id: string; title: string } | null;
}

export interface ListGroup {
  area: ListArea;
  pipelines: PipelineSummary[];
}

/**
 * The list grouped by area: a pipeline once, under its first step's area (`areas[0]`), however many it touches. Every
 * ticket area gets its group, with or without pipelines, so its stage is always here; an area that's neither a ticket's
 * nor any pipeline's first isn't listed. Areas in `areas`' order, then any a pipeline starts in that isn't among them.
 */
export function groupPipelines(list: readonly PipelineSummary[], areas: readonly ListArea[]): ListGroup[] {
  const by = new Map<string, PipelineSummary[]>();
  for (const p of list) {
    const k = p.areas[0] ?? "";
    by.set(k, [...(by.get(k) ?? []), p]);
  }
  const out: ListGroup[] = [];
  const seen = new Set<string>();
  for (const a of areas) {
    seen.add(a.key);
    const ps = by.get(a.key) ?? [];
    if (ps.length || a.ticket) out.push({ area: a, pipelines: ps });
  }
  for (const [k, ps] of by) if (!seen.has(k)) out.push({ area: { key: k, title: k, ticket: null }, pipelines: ps });
  return out;
}

/** The other areas a pipeline touches, as its row names them: "also in 5101, Helpdesk". */
export const alsoIn = (s: Pick<PipelineSummary, "areas">, title: (key: string) => string): string | null => (s.areas.length > 1 ? `also in ${s.areas.slice(1).map(title).join(", ")}` : null);

/** The pipeline holding session `id` (one of its steps), else null. */
export const pipelineHolding = (list: readonly PipelineSummary[], id: string): PipelineSummary | null => list.find((p) => p.stepIds.includes(id)) ?? null;

// ---- the canvas ---------------------------------------------------------------------------------

/** How far a frame stands off its pipeline's cards, landscape px; more at the top, over the stage captions. */
export const FRAME_PAD = { side: 20, top: 44, bottom: 20 };

/** A frame: one area's part of a pipeline. */
export interface FrameRect {
  area: string;
  rect: Rect;
}

/**
 * Where pipeline `stepIds`' frames go: in each area it's drawn in, around the cards (workspaces and ghosts) holding its
 * steps, padded. An area that's collapsed has none: its cards aren't drawn.
 */
export function frameRects(layout: Pick<ResolvedLayout, "tiles" | "ghosts">, stepIds: readonly string[]): FrameRect[] {
  const ids = new Set(stepIds);
  const holds = (t: Tile) => [...t.members, ...(t.closed ?? [])].some((s) => ids.has(s.id));
  const by = new Map<string, Rect[]>();
  for (const t of [...layout.tiles, ...layout.ghosts]) if (!t.hidden && holds(t)) by.set(t.area, [...(by.get(t.area) ?? []), t.rect]);
  return [...by].map(([area, rects]) => {
    const x = Math.min(...rects.map((r) => r.x)) - FRAME_PAD.side;
    const y = Math.min(...rects.map((r) => r.y)) - FRAME_PAD.top;
    const right = Math.max(...rects.map((r) => r.x + r.w)) + FRAME_PAD.side;
    const bottom = Math.max(...rects.map((r) => r.y + r.h)) + FRAME_PAD.bottom;
    return { area, rect: { x, y, w: right - x, h: bottom - y } };
  });
}

/** A frame's label after the pipeline's name: "2 of 7", and what waits on you there ("1 to send", "1 asking"). */
export function frameLabel(s: Pick<PipelineSummary, "done" | "steps" | "waits" | "asks">): { progress: string; you: string | null } {
  const you = [s.waits ? `${s.waits} to send` : null, s.asks ? `${s.asks} asking` : null].filter(Boolean).join(" · ");
  return { progress: progressOf(s), you: you || null };
}
