/**
 * Wires in the UI preview (W4a, docs/landscape-wires.md). `?lsWires` lays out the wires board (Inbox.dc.html) as its
 * own area, 5120 — Shape donor export, Builder, Reviewer, its Dev server, Tester, a stack and a ghost — with a wire in
 * each state between them, and one out to 5102's Pathways (its pill with `?lsCollapsed=5102`). With
 * `?landscapeMany=<n>`, `?lsWires=<k>` puts k wires between those workspaces instead, for `?landscapePerf`.
 *
 * `?landscapeWiresAudit=<part>` (with `?lsWires`, `?motion=off`) works them as a person would and reports into
 * <script id="mb-landscape-wires-audit"> for test/uiLandscapeWires.test.ts:
 * - =near (with ?lsCamera on 5120 at 100%): each wire's look, label and stacked tab's name, its ends against the
 *   workspaces' boxes on screen, its stroke and label at screen size, and where the layer sits among the world's;
 * - =far (at 13%): the same at cards, with no labels or dots, ends at the cards as they're drawn;
 * - =drag: Builder dragged by its header, its wires following it while it moves and once it's let go, a pinch after,
 *   and every call to the main process meanwhile (no sessionResize);
 * - =area (zoomed out to cards): 5120 dragged by its name, the wires on its workspaces and still under the others;
 * - =pill (with ?lsCollapsed=5102): the wire to Pathways ending at 5102's pill;
 * - =tidy: 5120 tidied from its toolbar (W10), laid out along its wires, and what the note says;
 * - =under: where each wire runs under an area's header or name, a pill or a ghost, and whether the mask holds it out;
 * - =collapse (zoomed out): 5102 collapsed from its toolbar, the wire to Pathways read as the pill comes, before a frame;
 * - =dotover (at 100%): Dev server dragged and held with its ⋯ on Reviewer → Builder's dot: where the dot goes and what's
 *   on top at the ⋯; then Esc, and a click on the dot;
 * - =dotacross (at 100%, with ?lsAcross): Shape export → Reviewer straight under Builder: its dot, and real clicks at the
 *   wire's middle (on Builder's terminal) and on the dot.
 *
 * W4b's parts press the mouse and keys for real where the test's driver is there (needsYouAudit.ts' `drive`):
 * - =make (at the ?lsCamera's zoom): a wire dragged from Shape export's handle and dropped on Tester, the picker's ↵
 *   making a handoff; Esc while dragging; Esc in the picker; a refused drop (Dev server onto Builder at 100%, onto Nick's
 *   workspace when it is on screen), and drops onto the docs stack (its body, and at 100% its Docs tab);
 * - =keys (at 100%): Builder's terminal typed in, then keys typed while a wire is dragged and straight after its drop,
 *   a click on a row that came up under the pointer, and Enter straight after a row of Connect…'s menu picked with it;
 * - =menus (at 100%): Connect…'s rows, a wire's right-click, its settings changed, and its Remove and Undo;
 * - =pick and =settings: the picker, and Reviewer → Tester's settings, left open for a screenshot (synthetic events);
 * - =fresh (with ?lsSpikeGone): Start fresh from Spike's ghost, its handoff from Fixtures moved to the fresh session, or
 *   with `&freshAs=terminal` refused, gone with Spike and said; with `&freshAs=import`, the dialog's Import resuming a
 *   conversation instead: Spike keeps its wires and its place.
 * - =template (with ?lsTemplates, at 100%): W9's picker and Save as template (templateAudit); =tpick, =tpickroom and
 *   =tsave leave the picker (its ticket's area new, or a team room's) and Save as template open for a screenshot;
 *   =tplnotes (with &lsLayOutLeaves=1): what it says of unread models and No repo, and an area kept for a step left
 *   (templateNotesAudit);
 * - =step (with ?lsPlanned, at 100%): W8's not-started Tester and Add next step, from a handle clicked and from one
 *   dragged into empty space, the dialog's guards against a burst's key and an early click, its ⋯ with Enter held, and
 *   Start now…'s confirm (stepAudit).
 * - =steplist (with ?lsPlanned, the camera away from 5120): Tester in the area tree and ⌘K, shown and never started from
 *   there (stepListAudit).
 * - =palettekeys (with ?lsPlanned at ?lsCamera=0,0,1): ⌘K from a terminal typed in, a row picked that moves the view
 *   (Tester's card, an area) with Enter held, and the keys after; Enter's repeats alone in ⌘K (paletteKeysAudit).
 *
 * W4c's, the send popover (with ?lsGates for the gates `gateBoardBook` sets):
 * - =send, =gatekeys and =dbl (at 100%): Send and Not yet, and the clicks and keys they take or don't;
 * - =gates: B closed, unconfirmed, a merge that can't be read, a blocked wire's settings; with lsGates=limit, the limit;
 * - =pop&pop=<wire> (&popConfirm): a wire's popover left open for a screenshot (synthetic events);
 * - 1.7.0 follow-ups: =grow (lsGates): Shape → Builder's popover opened 50 px above the landscape's foot, then Mark
 *   merged…'s question growing it; =heldpop (with ?lsHeldWaits): Reviewer → Tester's, blocked till approve, with what
 *   waits at its gate;
 * - review fixes 1: =refocus (a newer finish, or a face change, under the keyboard), =limitkeys (lsGates=limit: Send
 *   reached by keys as it comes up), =shift (a Shift in a burst), and with lsGates&lsBigResume=wb-spike =costrepeat (a
 *   held Enter at the cost question), =costlost and =closeother (what a Send comes to as its popover stays or goes).
 */
import type { Area, Landscape, Rect } from "../shared/landscape";
import type { SessionInfo, TicketPipeline } from "../shared/types";
import { newWire, type MergeView, type Wire, type WireBook } from "../shared/wires";
import { drive, type Asked } from "./needsYouAudit";

export const WIRE_AREA = "5120";
const DIR = "5120-donor-export";
const W = (id: string) => `wb-${id}`;

/** The board's workspaces: the running ones, and Spike: streaming, closed with its place kept (a ghost). */
export function wireBoardSessions(make: (id: string, over: Partial<SessionInfo>) => SessionInfo, wt: (branch: string) => string): { running: SessionInfo[]; closed: SessionInfo[] } {
  const at = { taskGroup: WIRE_AREA, branch: DIR, cwd: wt(DIR), status: "idle" as const };
  return {
    running: [
      make(W("shape"), { ...at, title: "Shape donor export" }),
      make(W("builder"), { ...at, title: "Builder", agent: "codex", agentVersion: "0.131.0", status: "working" }),
      make(W("reviewer"), { ...at, title: "Reviewer" }),
      make(W("dev"), { ...at, title: "Dev server", shell: true, agent: undefined }),
      make(W("tester"), { ...at, title: "Tester" }),
      make(W("fixtures"), { ...at, title: "Fixtures", taskGroup: `${WIRE_AREA}/docs` }),
      make(W("docs"), { ...at, title: "Docs", taskGroup: `${WIRE_AREA}/docs` }),
    ],
    closed: [make(W("spike"), { ...at, title: "Spike: streaming", status: "dead", conversation: { agent: "claude", id: "conv-wb-spike" } })],
  };
}

/**
 * The board's places at (x, y), Inbox.dc.html's half as big again and on the grid (no workspace is smaller than a 40 × 8
 * terminal): its area, its workspaces' and its stack's.
 */
export function placeWireBoard(l: Landscape, x: number, y: number, repo: string): Area {
  const at = (dx: number, dy: number, w: number, h: number): Rect => ({ x: x + dx, y: y + dy, w, h });
  l.workspaces[W("shape")] = at(40, 88, 344, 288);
  l.workspaces[W("builder")] = at(456, 88, 392, 344);
  l.workspaces[W("reviewer")] = at(920, 88, 328, 304);
  l.workspaces[W("dev")] = at(456, 496, 392, 168);
  l.workspaces[W("tester")] = at(920, 528, 328, 200);
  l.stacks[`${WIRE_AREA}/docs`] = { active: W("fixtures"), placement: at(40, 448, 344, 216) };
  l.workspaces[W("spike")] = at(40, 736, 344, 168);
  return (l.areas[WIRE_AREA] = { ...at(0, 0, 1288, 944), repos: [{ path: repo, base: "dev" }] });
}

/**
 * A wire in each state (Inbox.dc.html): Shape export's spec sent to Builder; Builder's work sending to Reviewer;
 * Reviewer's changes ready to go back (round 2 of 3); its handoff to Tester blocked till it approves; Builder's Dev
 * server sharing its worktree; Shape export read by Docs, a stack's back tab; Fixtures handing off to a ghost; Reviewer
 * reading 5102's Pathways.
 */
export function wireBoardBook(at: number): WireBook {
  let n = 0;
  const wire = (from: string, to: string, type: Wire["type"], over: Partial<Wire> = {}): Wire => ({ ...newWire(from, to, type, at + n++), ...over });
  return {
    wv: 1,
    links: {
      [W("sent")]: wire(W("shape"), W("builder"), "handoff", { delivery: { id: "pd-spec", state: "sent", at } }),
      [W("sending")]: wire(W("builder"), W("reviewer"), "handoff", {
        pending: { id: "pd-build", body: "Streams the export instead of loading 40k rows.", at, flags: [] },
        delivery: { id: "pd-build", state: "queued", at },
      }),
      [W("loop")]: wire(W("reviewer"), W("builder"), "feedback", {
        rounds: { limit: 3, used: 1 },
        pending: { id: "pd-review", body: "1. The stream disposes early.\n2. Email needs DonorPII.", at, verdict: "changes", flags: [] },
      }),
      [W("held")]: wire(W("reviewer"), W("tester"), "handoff"),
      [W("tree")]: wire(W("builder"), W("dev"), "worktree"),
      [W("context")]: wire(W("shape"), W("docs"), "context"),
      [W("ghost")]: wire(W("fixtures"), W("spike"), "handoff"),
      [W("pill")]: wire(W("reviewer"), "s5", "context"),
    },
    notes: { [W("reviewer")]: { summary: { text: "Asked for 2 changes before merge.", at }, verdict: "changes", hops: 0 } },
  };
}

/** W4c's pull request on 5120, which the merge watch can't read (`?lsGates`). */
export const GATE_PR_URL = "https://dev.azure.com/acme/Backoffice/_git/backoffice/pullrequest/11";
const GATE_PR_WHY = "Can't tell whether PR 11 to dev merged (3 tries): the provider answered 503 Service Unavailable.";

/**
 * The wires board's gates as the send popover shows them (W4c, `?lsGates`): Builder's handoff to Reviewer may have
 * arrived (unconfirmed); Fixtures' handoff to Spike, a ghost, waits at its gate (Send reopens it); Shape export's handoff
 * to Builder waits for PR 11 to dev to merge, which can't be read (`gateMerges`, `gatePipeline`); with `limit`,
 * Reviewer's feedback loop is at its limit, 3 of 3, with its changes waiting.
 */
export function gateBoardBook(book: WireBook, at: number, limit: boolean): WireBook {
  const links = { ...book.links };
  links[W("sending")] = { ...links[W("sending")], delivery: { id: "pd-build", state: "unconfirmed", at, why: "It may have reached “Reviewer”: Mockingbird quit while it was being pasted." } };
  links[W("ghost")] = { ...links[W("ghost")], pending: { id: "pd-fixtures", body: "The streaming fixtures are in fixtures/stream: 40k donors, one with no email.", at, flags: [] } };
  const { delivery: _sent, ...shape } = links[W("sent")];
  links[W("sent")] = { ...shape, when: "pr-merged", since: at };
  if (limit) links[W("loop")] = { ...links[W("loop")], rounds: { limit: 3, used: 3 } };
  return { ...book, links };
}
/** `?lsTwin` (with `?lsWires`): a second handoff from Builder to Reviewer, ready, beside the one sending: two wires side by side, both labelled. */
export function twinBook(book: WireBook, at: number): WireBook {
  const twin: Wire = { ...newWire(W("builder"), W("reviewer"), "handoff", at + 50), pending: { id: "pd-twin", body: "The export's tests, for a second look.", at, flags: [] } };
  return { ...book, links: { ...book.links, [W("twin")]: twin } };
}
/** `?lsAcross` (with `?lsWires`): a ready handoff from Shape export to Reviewer, its line straight under Builder between them. */
export function acrossBook(book: WireBook, at: number): WireBook {
  const across: Wire = { ...newWire(W("shape"), W("reviewer"), "handoff", at + 60), pending: { id: "pd-across", body: "The export's spec, for review.", at, flags: [] } };
  return { ...book, links: { ...book.links, [W("across")]: across } };
}
/** `?lsHeldWaits` (with `?lsWires`): Reviewer → Tester, blocked till Reviewer approves, has something waiting at its gate. */
export function heldWaitsBook(book: WireBook, at: number): WireBook {
  const links = { ...book.links, [W("held")]: { ...book.links[W("held")], pending: { id: "pd-held", body: "Ready for e2e: the stream is capped at 40k rows.", at, flags: [] } } };
  return { ...book, links };
}
/** Main's merge view of `?lsGates`' pr-merged wire: its pull request can't be read. */
export const gateMerges = (): Record<string, MergeView> => ({ [W("sent")]: { blocked: GATE_PR_WHY, prs: [GATE_PR_URL] } });
/** 5120's ticket record with that pull request, its reads failing. */
export const gatePipeline = (at: number): TicketPipeline => ({
  ticketId: WIRE_AREA,
  title: "Shape donor export",
  stage: "pr-dev",
  history: [],
  prs: [{ target: "dev", provider: "ado", id: 11, url: GATE_PR_URL, repo: "backoffice", branch: DIR, base: "dev", at: at - 3_600_000, watch: { failures: 3, why: "the provider answered 503 Service Unavailable", at } }],
  feedback: [],
  drafts: [],
  checks: {},
});

/** The pipeline strip's boards over the wires board (W6, `?wires=`), focused on Builder. */
export type StripBoard = "chain" | "fanout";
export const stripBoardOf = (q: string | null): StripBoard | null => (q === "chain" || q === "fanout" ? q : null);

/**
 * The wires board with what the strip's boards add (W6). chain (Focus.dc.html): Builder's path as the board has it,
 * and 5102's Pathways reading Builder's context, attached beside its Dev server. fanout (WireFanOut.dc.html A): that,
 * and Builder handing on to Spike (closed) and Docs (a stack's tab behind Fixtures) as well as to Reviewer.
 */
export function stripBoardBook(board: StripBoard, at: number): WireBook {
  const book = wireBoardBook(at);
  const wire = (from: string, to: string, type: Wire["type"], n: number): Wire => newWire(from, to, type, at + 100 + n);
  book.links[W("portal")] = wire("s5", W("builder"), "context", 0);
  if (board === "fanout") {
    book.links[W("to-spike")] = wire(W("builder"), W("spike"), "handoff", 1);
    book.links[W("to-docs")] = wire(W("builder"), W("docs"), "handoff", 2);
  }
  return book;
}

/** Quick fix's first prompt: long enough, and over enough lines, that one cut short or scrolled would show. */
export const LONG_PROMPT = [
  "Fix {ticket}.",
  "",
  "1. Reproduce it first, with a failing test that names the ticket.",
  "2. Keep the change small: one commit, no drive-by refactors, and no new dependencies.",
  "3. Run the whole suite, not just the new test, and say what you ran.",
  "4. If the fix needs a migration or a config change, stop and say so instead of making it.",
  "5. Write the commit message as a sentence about what the user sees now.",
  "",
  "Finish the step with a summary a reviewer can read in a minute: what was wrong, what changed, and what you didn't touch.",
].join("\n");

/**
 * The saved templates of ?lsTemplates (W9), as settings.pipelineTemplates holds them: WireTemplates.dc.html A's
 * "Build, review, test" (Builder → Reviewer → Tester, Reviewer's feedback to Builder, an automatic gate into Tester, a
 * Dev server on Builder's tree), "Quick fix" (saved by a newer version: fields this one doesn't read), and an entry
 * this version can't use. `?lsTemplates=none`: none saved; `=broken`: a setting that isn't a list at all;
 * `=perticket`: first, "Build and review each ticket", its Builder, Reviewer and Builder's Dev server run once per
 * ticket, its Shipper once.
 */
export function boardTemplates(q: string | null): unknown {
  if (q === "none") return [];
  if (q === "broken") return { "tpl-brt": { name: "Build, review, test" } };
  const perTicket = {
    id: "tpl-each",
    name: "Build and review each ticket",
    savedAt: 4,
    startFirst: true,
    steps: [
      { key: "s1", name: "Builder", agent: "codex", folder: "new", prompt: "Implement {ticket}. Run the tests, commit, then finish the step.", perTicket: true },
      { key: "s2", name: "Reviewer", agent: "claude", folder: { sameAs: "s1" }, prompt: "Review the diff for {ticket}. Finish with approve or changes.", perTicket: true },
      { key: "s3", name: "Shipper", agent: "claude", folder: "new", prompt: "Merge what was approved for {ticket}, then finish." },
      { key: "s4", name: "Dev server", agent: "terminal", folder: { sameAs: "s1" }, prompt: "dotnet watch", perTicket: true },
    ],
    wires: [
      { from: "s1", to: "s2", type: "handoff", when: "finished", gate: "ask" },
      { from: "s2", to: "s1", type: "feedback", when: "finished", gate: "ask", rounds: 3 },
      { from: "s2", to: "s3", type: "handoff", when: "finished", gate: "ask" },
      { from: "s1", to: "s4", type: "worktree" },
    ],
  };
  return [
    ...(q === "perticket" ? [perTicket] : []),
    {
      id: "tpl-brt",
      name: "Build, review, test",
      savedAt: 1,
      startFirst: true,
      steps: [
        { key: "s1", name: "Builder", agent: "codex", folder: "new", prompt: "Implement {ticket}. Run the tests, commit, then finish the step." },
        { key: "s2", name: "Reviewer", agent: "claude", folder: { sameAs: "s1" }, prompt: "Review the diff for {ticket}. Finish with approve or changes." },
        { key: "s3", name: "Tester", agent: "claude", effort: "high", folder: "new", prompt: "Run the e2e suite on this branch. Say what fails, then finish." },
        { key: "s4", name: "Dev server", agent: "terminal", folder: { sameAs: "s1" }, prompt: "dotnet watch" },
      ],
      wires: [
        { from: "s1", to: "s2", type: "handoff", when: "finished", gate: "ask" },
        { from: "s2", to: "s1", type: "feedback", when: "finished", gate: "ask", rounds: 3 },
        { from: "s2", to: "s3", type: "handoff", when: "finished", gate: "automatic", template: "{summary}\n\nThe specs to run first: {files}", files: ["e2e/donors.spec.ts"] },
        { from: "s1", to: "s4", type: "worktree" },
      ],
    },
    {
      id: "tpl-quick",
      name: "Quick fix",
      savedAt: 2,
      startFirst: true,
      colour: "teal",
      steps: [
        { key: "s1", name: "Fixer", agent: "claude", folder: "new", prompt: LONG_PROMPT, icon: "wrench" },
        { key: "s2", name: "Checker", agent: "codex", folder: { sameAs: "s1" }, prompt: "Check the fix for {ticket} against its test, then finish." },
      ],
      wires: [{ from: "s1", to: "s2", type: "handoff", when: "finished", gate: "ask" }],
    },
    { id: "tpl-old", name: "Ticket → build → review", savedAt: 3, startFirst: true, steps: "three", wires: [] },
  ];
}

/**
 * `count` wires between the agents of `sessions` (?landscapeMany), for what drawing them costs: each to the agent two
 * after it, then three after, and so on, cycling through the states a wire shows.
 */
export function manyWiresBook(sessions: readonly SessionInfo[], count: number, at: number): WireBook {
  const agents = sessions.filter((s) => !s.shell).map((s) => s.id);
  const links: Record<string, Wire> = {};
  for (let k = 0; k < count && agents.length > 1; k++) {
    const from = agents[k % agents.length];
    const to = agents[(k + 1 + Math.floor(k / agents.length)) % agents.length];
    if (from === to) continue;
    const kind = k % 5;
    const w = newWire(from, to, kind === 4 ? "context" : "handoff", at + k);
    const pending = { id: `pm${k}`, body: "Done: the tests cover it now.", at, flags: [] };
    links[`m${k}`] =
      kind === 1 ? { ...w, delivery: { id: `pm${k}`, state: "sent", at } } : kind === 2 ? { ...w, pending, delivery: { id: `pm${k}`, state: "queued", at } } : kind === 3 ? { ...w, pending } : w;
  }
  return { wv: 1, links, notes: {} };
}

// ---- the audit ----------------------------------------------------------------------------

export interface WiresAuditEnv {
  calls: { fn: string; args: unknown[] }[];
  waitFor: (selector: string, then: (el: HTMLElement) => void, tries?: number) => void;
  /** Wire `id`'s source finishes again, as its finish_step would: a new pending, `body`, replaces what waited. */
  finish?: (id: string, body: string) => void;
  /** What waits at wire `id`'s gate is sent from elsewhere (another window's Send): its gate goes idle. */
  sent?: (id: string) => void;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const r1 = (n: number) => Math.round(n * 10) / 10;
const world = () => document.querySelector<HTMLElement>(".ls-world")!;
const zoomNow = () => Number(/scale\(([-\d.e]+)\)/.exec(world().style.transform)?.[1] ?? NaN);
const node = (id: string) => document.querySelector<HTMLElement>(`.ls-world [data-front="${CSS.escape(id)}"], .ls-world .ls-node[data-ws="${CSS.escape(id)}"]`);
const box = (el: Element | null) => {
  const r = el?.getBoundingClientRect();
  return r ? { l: r1(r.left), t: r1(r.top), r: r1(r.right), b: r1(r.bottom) } : null;
};
/** A wire's ends on screen, as its path runs. */
const endsOf = (id: string) => {
  const p = document.querySelector<SVGPathElement>(`.ls-wires g[data-wire="${CSS.escape(id)}"] path.line`);
  const m = p?.getScreenCTM();
  if (!p || !m || !p.getAttribute("d")) return null;
  const at = (len: number) => {
    const q = p.getPointAtLength(len).matrixTransform(m);
    return { x: r1(q.x), y: r1(q.y) };
  };
  return { from: at(0), to: at(p.getTotalLength()) };
};
/** Every wire drawn: its look, arrow, dot, label and tab names, ends, and its line's width and its label's height on screen. */
const wiresNow = () => {
  const z = zoomNow();
  return [...document.querySelectorAll<SVGGElement>(".ls-wires g.ls-wire")].map((g) => {
    const id = g.dataset.wire!;
    const line = g.querySelector<SVGPathElement>("path.line")!;
    const label = document.querySelector<HTMLElement>(`.ls-wire-labels .ls-wire-label[data-wire="${CSS.escape(id)}"]`);
    const dot = document.querySelector(`.ls-wire-dots circle.dot[data-wire="${CSS.escape(id)}"]`);
    return {
      id,
      look: [...g.classList].find((c) => c.startsWith("lk-"))?.slice(3) ?? null,
      arrow: !!line.getAttribute("marker-end"),
      dot: dot ? (!dot.getClientRects().length || getComputedStyle(dot).display === "none" ? "hidden" : dot.classList.contains("blocked") ? "blocked" : "ready") : null,
      glow: !!g.querySelector("path.glow"),
      label: label ? { text: label.textContent, shown: getComputedStyle(label).display !== "none" && label.getBoundingClientRect().height > 0, h: r1(label.getBoundingClientRect().height) } : null,
      tabs: [...document.querySelectorAll<HTMLElement>(`.ls-wire-labels .ls-wire-tab[data-wire="${CSS.escape(id)}"]`)].map((t) => ({ end: t.dataset.end, text: t.textContent })),
      ends: endsOf(id),
      width: r1(parseFloat(getComputedStyle(line).strokeWidth) * z),
      dash: getComputedStyle(line).strokeDasharray,
    };
  });
};

/** A colour as Chrome gives it back (rgb(), or color(srgb) from a color-mix), 0–255 a channel. */
const rgbOf = (c: string): number[] => {
  const srgb = /color\(srgb ([\d.]+) ([\d.]+) ([\d.]+)/.exec(c);
  if (srgb) return srgb.slice(1, 4).map((v) => Number(v) * 255);
  return (/rgba?\(([\d.]+), ([\d.]+), ([\d.]+)/.exec(c) ?? []).slice(1, 4).map(Number);
};
/** How much of `over` is mixed into `base` to make `mix`, by each channel that differs enough to tell. */
const mixOf = (mix: number[], over: number[], base: number[]) =>
  [0, 1, 2].filter((i) => Math.abs(over[i] - base[i]) > 40).map((i) => Math.round(((mix[i] - base[i]) / (over[i] - base[i])) * 1000) / 1000);

/**
 * Where the wires run under what they pass beneath (an area's header or name, a pill, a ghost): each wire's line read
 * every few px along it, the points inside each of those boxes, and those the mask doesn't hold out (none of its holes
 * over them). `masked`: the lines are drawn through the mask.
 */
const underNow = () => {
  const holes = [...document.querySelectorAll<SVGRectElement>(".ls-wires mask g.holes rect")].map((h) => {
    const m = h.getScreenCTM()!;
    const a = new DOMPoint(Number(h.getAttribute("x")), Number(h.getAttribute("y"))).matrixTransform(m);
    const b = new DOMPoint(Number(h.getAttribute("x")) + Number(h.getAttribute("width")), Number(h.getAttribute("y")) + Number(h.getAttribute("height"))).matrixTransform(m);
    return { l: a.x - 0.5, t: a.y - 0.5, r: b.x + 0.5, b: b.y + 0.5 };
  });
  const things = [...document.querySelectorAll<HTMLElement>(".ls-world :is(.ls-area-head, .ls-area-title, .ls-area-pill, .ls-ghost:not(.hidden))")].map((el) => {
    const r = el.getBoundingClientRect();
    const name = el.matches(".ls-ghost") ? `ghost:${el.querySelector(".lg-title")?.textContent ?? "?"}` : `${el.matches(".ls-area-pill") ? "pill" : el.matches(".ls-area-title") ? "name" : "header"}:${el.closest<HTMLElement>("[data-area]")?.dataset.area ?? "?"}`;
    return { name, l: r.left + 1, t: r.top + 1, r: r.right - 1, b: r.bottom - 1 };
  });
  const crossed: Record<string, { points: number; open: number }> = {};
  for (const p of document.querySelectorAll<SVGPathElement>(".ls-wires g.ls-wire path.line")) {
    const m = p.getScreenCTM();
    if (!m || !p.getAttribute("d")) continue;
    const len = p.getTotalLength();
    const id = p.closest<SVGGElement>("g.ls-wire")!.dataset.wire!;
    for (let i = 0; i <= 400; i++) {
      const q = p.getPointAtLength((len * i) / 400).matrixTransform(m);
      for (const t of things) {
        if (q.x < t.l || q.x > t.r || q.y < t.t || q.y > t.b) continue;
        const k = `${id.slice(3)} under ${t.name}`;
        crossed[k] ??= { points: 0, open: 0 };
        crossed[k].points++;
        if (!holes.some((h) => q.x >= h.l && q.x <= h.r && q.y >= h.t && q.y <= h.b)) crossed[k].open++;
      }
    }
  }
  return { crossed, masked: document.querySelector(".ls-wires g.ls-wire-runs")?.getAttribute("mask") ?? null, holes: holes.length };
};

// ---- W4b: making wires --------------------------------------------------------------------

type Pt = { x: number; y: number };
const mid = (el: Element | null | undefined): Pt => {
  const r = el?.getBoundingClientRect();
  if (!r || !r.width) throw new Error("what was to be pressed isn't drawn");
  return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) };
};
/** The middle of what of `el` is in the landscape's view. */
const midShown = (el: Element): Pt => {
  const r = el.getBoundingClientRect();
  const v = document.querySelector(".ls-viewport")!.getBoundingClientRect();
  const [t, b] = [Math.max(r.top, v.top), Math.min(r.bottom, v.bottom)];
  const [l, rt] = [Math.max(r.left, v.left), Math.min(r.right, v.right)];
  return { x: Math.round((l + rt) / 2), y: Math.round((t + b) / 2) };
};
const handleOf = (k: string) => node(W(k))?.querySelector<HTMLElement>(".ls-wh");
const stackEl = () => document.querySelector<HTMLElement>(`.ls-world .ls-node[data-front="${W("fixtures")}"]`);
/** A wire's middle on screen, where a right-click on it lands. */
const wireMid = (id: string): Pt => {
  const p = document.querySelector<SVGPathElement>(`.ls-wires g[data-wire="${CSS.escape(id)}"] path.line`);
  const m = p?.getScreenCTM();
  if (!p || !m) throw new Error(`wire ${id} isn't drawn`);
  const q = p.getPointAtLength(p.getTotalLength() / 2).matrixTransform(m);
  return { x: Math.round(q.x), y: Math.round(q.y) };
};
const pickerNow = () => {
  const p = document.querySelector<HTMLElement>(".wp-pick:not(.mb-ghost)");
  if (!p) return null;
  return {
    ends: p.querySelector(".wp-ends")?.textContent?.replace(/\s+/g, " ").trim() ?? null,
    rows: [...p.querySelectorAll<HTMLButtonElement>(".wp-row")].map((b) => ({ type: b.dataset.type, off: b.disabled, on: b.classList.contains("on"), line: b.querySelector(".wp-line-t")?.textContent ?? null })),
    foot: p.querySelector(".wp-foot")?.textContent ?? null,
    keyboard: p.contains(document.activeElement),
  };
};
const noteNow = () => document.querySelector<HTMLElement>(".ls-note")?.firstChild?.textContent ?? null;
const draftNow = () => {
  const d = document.querySelector<SVGSVGElement>(".ls-wire-draft");
  const h = document.querySelector<HTMLElement>(".ls-wire-hot");
  return { line: !!d && d.style.display !== "none" && !!d.querySelector("path.draft")?.getAttribute("d"), hot: h && !h.hidden ? { box: box(h), no: h.classList.contains("no") } : null };
};
/** Where the keyboard is, as wire making cares: a terminal, the landscape, the picker, a menu, or a settings popover. */
const keysAt = () => {
  const a = document.activeElement;
  if (a?.closest(".xterm")) return `terminal:${a.closest<HTMLElement>(".ls-node")?.dataset.front ?? "?"}`;
  if (a?.classList.contains("ls-viewport")) return "landscape";
  if (a?.closest(".wp-pick")) return "picker";
  if (a?.closest(".wg-pop")) return "popover";
  if (a?.closest(".wr-pop")) return "settings";
  if (a?.closest(".mb-ctx")) return "menu";
  return a?.tagName ?? "none";
};
const menuNow = () => {
  const m = document.querySelector<HTMLElement>(".mb-ctx:not(.mb-ghost)");
  return m ? [...m.children].map((c) => (c.classList.contains("mb-ctx-sep") ? "-" : c.classList.contains("mb-ctx-h") ? `# ${c.textContent}` : `${(c as HTMLButtonElement).disabled ? "off " : ""}${c.querySelector(".mb-ctx-t")?.textContent}${(c as HTMLElement).title && (c as HTMLButtonElement).disabled ? ` — ${(c as HTMLElement).title}` : ""}`)) : null;
};
const menuRow = (label: string) => [...document.querySelectorAll<HTMLButtonElement>(".mb-ctx:not(.mb-ghost) button")].find((b) => b.querySelector(".mb-ctx-t")?.textContent === label) ?? null;
/**
 * A wire dragged with the mouse from `a`, held there (`hold`) or let go at `b`. Letting go of one held moves nothing
 * first: the driver's move has no button down, which ends a wire's drag as a release the window never saw.
 */
const dragWire = (a: Pt, b: Pt, hold?: "down" | "up") =>
  drive([...(hold === "up" ? [] : [{ move: a }]), { drag: { x0: a.x, y0: a.y, x1: b.x, y1: b.y, ...(hold ? { hold } : {}) } }]);
/** Synthetic events, for a screenshot with no driver: a wire dragged from `a` and dropped at `b`. */
async function dragWireBy(a: Pt, b: Pt, el: Element) {
  const init = { bubbles: true, cancelable: true, pointerId: 31, button: 0, buttons: 1 };
  el.dispatchEvent(new PointerEvent("pointerdown", { ...init, clientX: a.x, clientY: a.y }));
  for (let i = 1; i <= 6; i++) {
    window.dispatchEvent(new PointerEvent("pointermove", { ...init, clientX: a.x + ((b.x - a.x) * i) / 6, clientY: a.y + ((b.y - a.y) * i) / 6 }));
    await sleep(30);
  }
  // what's under the drop is found with elementFromPoint, as a person's would be
  window.dispatchEvent(new PointerEvent("pointerup", { ...init, buttons: 0, clientX: b.x, clientY: b.y }));
}

async function makeAudit(env: WiresAuditEnv, out: Record<string, unknown>): Promise<void> {
  const z = zoomNow();
  const since = (mark: number, fn: string) => env.calls.slice(mark).filter((c) => c.fn === fn).map((c) => c.args);
  // where its handle is, read while it is drawn: a dragged wire hides the handles it is not over
  const S = mid(handleOf("shape"));
  // a drop on Reviewer, ↵ in the picker after a pause: a handoff
  let mark = env.calls.length;
  const drawnBefore = document.querySelectorAll(".ls-wires g.ls-wire").length;
  await dragWire(S, mid(node(W("reviewer"))), "down");
  const during = draftNow();
  await dragWire(S, mid(node(W("reviewer"))), "up");
  const picked = pickerNow();
  await sleep(1100);
  await drive([{ key: "Enter" }]);
  await sleep(500);
  out.drop = { during, picker: picked, made: since(mark, "wiresAdd"), afterPicker: pickerNow(), drawn: document.querySelectorAll(".ls-wires g.ls-wire").length - drawnBefore, keys: keysAt() };
  // Esc while dragging: the wire goes, and no picker comes up
  mark = env.calls.length;
  await dragWire(S, mid(node(W("builder"))), "down");
  const held = draftNow();
  await drive([{ key: "Escape" }]);
  const after = draftNow();
  await dragWire(S, mid(node(W("builder"))), "up");
  await sleep(300);
  out.escDrag = { held, after, picker: pickerNow(), made: since(mark, "wiresAdd") };
  // Esc in the picker
  await sleep(1100);
  mark = env.calls.length;
  await dragWire(S, mid(node(W("builder"))));
  const open = pickerNow();
  await drive([{ key: "Escape" }]);
  await sleep(300);
  out.escPick = { open, picker: pickerNow(), made: since(mark, "wiresAdd"), keys: keysAt() };
  // a refused drop: Nick's workspace (a teammate's), or Dev server, a terminal, onto Builder, whose shared worktree it has
  await sleep(600);
  mark = env.calls.length;
  const nick = document.querySelector<HTMLElement>(`.ls-world .ls-node.remote[data-front*="n1"]`) ?? [...document.querySelectorAll<HTMLElement>(".ls-world .ls-node.remote")][0];
  const nickOn = !!nick && (() => {
    const r = nick.getBoundingClientRect();
    return r.bottom > 60 && r.top < innerHeight - 40;
  })();
  const [from, onto] = nickOn ? [S, midShown(nick)] : [mid(handleOf("dev")), mid(node(W("builder")))];
  await dragWire(from, onto, "down");
  const refusedHot = draftNow().hot;
  await dragWire(from, onto, "up");
  await sleep(300);
  out.refused = { onto: nickOn ? "nick" : "builder", hot: refusedHot, note: noteNow(), picker: pickerNow(), made: since(mark, "wiresAdd") };
  // a drop onto the docs stack: its front, Fixtures; at 100%, its Docs tab, the session the wire goes to
  await sleep(600);
  await dragWire(S, midShown(stackEl()!));
  out.stack = { picker: pickerNow() };
  await drive([{ key: "Escape" }]);
  await sleep(300);
  if (z >= 0.75) {
    await sleep(1100);
    await dragWire(S, mid(document.querySelector(`.ls-world .ls-tab[data-sid="${W("docs")}"]`)));
    out.stackTab = { picker: pickerNow() };
    await drive([{ key: "Escape" }]);
    await sleep(300);
  }
  out.writes = env.calls.filter((c) => c.fn === "sessionWrite").length;
}

async function keysAudit(env: WiresAuditEnv, out: Record<string, unknown>): Promise<void> {
  const since = (mark: number, fn: string) => env.calls.slice(mark).filter((c) => c.fn === fn).map((c) => c.args);
  const start = env.calls.length;
  // where its handle is, read while it is drawn: a dragged wire hides the handles it is not over
  const S = mid(handleOf("shape"));
  // Builder's terminal is typed in
  await drive([{ mouse: { ...mid(node(W("builder"))?.querySelector(".ls-term")), clickCount: 1 } }]);
  await sleep(300);
  out.before = keysAt();
  const typedMark = env.calls.length;
  await drive([{ key: "q" }]);
  out.control = since(typedMark, "sessionWrite").length;
  // keys typed while a wire is dragged act nowhere, and Enter straight after the drop, in the same burst, makes no wire
  await sleep(1100);
  let mark = env.calls.length;
  await dragWire(S, mid(node(W("tester"))), "down");
  out.dragKeys = keysAt();
  await drive([{ key: "t" }, { key: "x" }, { key: "Tab" }, { key: "Enter" }]);
  const mid1 = { dragging: { picker: pickerNow(), draft: draftNow().line }, writes: since(mark, "sessionWrite").length, layout: since(mark, "landscapeUpdate").length };
  await dragWire(S, mid(node(W("tester"))), "up");
  await drive([{ key: "Enter" }]);
  out.burst = { ...mid1, picker: pickerNow(), made: since(mark, "wiresAdd") };
  await sleep(1200);
  await drive([{ key: "Enter" }]);
  await sleep(400);
  out.paused = { made: since(mark, "wiresAdd"), picker: pickerNow(), keys: keysAt() };
  // a click on a row that came up under the pointer: let go, its row off until a click there counts
  await sleep(600);
  mark = env.calls.length;
  await dragWire(S, mid(node(W("reviewer"))));
  const row = () => document.querySelector<HTMLElement>(`.wp-pick .wp-row[data-type="context"]`);
  await drive([{ mouse: { ...mid(row()), clickCount: 1 } }]);
  const early = { made: since(mark, "wiresAdd"), off: (row() as HTMLButtonElement | null)?.disabled ?? null, picker: !!pickerNow() };
  await sleep(700);
  // a click with no pointer behind it (a key's on a focused row, or code's) picks nothing, settled or not
  row()?.click();
  await sleep(200);
  const byCode = { made: since(mark, "wiresAdd"), picker: !!pickerNow() };
  await drive([{ mouse: { ...mid(row()), clickCount: 1 } }]);
  await sleep(400);
  out.click = { early, byCode, made: since(mark, "wiresAdd"), picker: pickerNow() };
  // Connect…'s menu: Tester picked with Enter, and Enter again straight after, in the same burst, makes no wire
  await sleep(600);
  mark = env.calls.length;
  await drive([{ mouse: { ...mid(node(W("dev"))?.querySelector(".ls-head .ls-spacer")), clickCount: 1, button: "right" } }]);
  await sleep(200);
  await drive([{ mouse: { ...mid(menuRow("Connect…")), clickCount: 1 } }]);
  await sleep(300);
  await drive([{ move: mid(menuRow("Tester")) }]);
  await sleep(100);
  await drive([{ key: "Enter" }, { key: "Enter" }]);
  const connect = { picker: pickerNow(), made: since(mark, "wiresAdd") };
  await drive([{ key: "Escape" }]);
  await sleep(300);
  out.connect = { ...connect, after: pickerNow(), keys: keysAt() };
  out.writes = since(start, "sessionWrite").map((a) => a[0]);
}

async function menusAudit(env: WiresAuditEnv, out: Record<string, unknown>): Promise<void> {
  const since = (mark: number, fn: string) => env.calls.slice(mark).filter((c) => c.fn === fn).map((c) => c.args);
  // Connect…'s rows
  await drive([{ mouse: { ...mid(node(W("shape"))?.querySelector(".ls-head .ls-spacer")), clickCount: 1, button: "right" } }]);
  await sleep(200);
  out.wsMenu = menuNow();
  await drive([{ mouse: { ...mid(menuRow("Connect…")), clickCount: 1 } }]);
  await sleep(300);
  out.connect = menuNow();
  await drive([{ key: "Escape" }]);
  await sleep(300);
  // the same from its row in the side bar's tree, outside the landscape
  const treeRow = document.querySelector<HTMLElement>(`.area-tree .lt-ws[data-sid="${CSS.escape(W("shape"))}"]`);
  if (treeRow) {
    await drive([{ mouse: { ...mid(treeRow), clickCount: 1, button: "right" } }]);
    await sleep(200);
    await drive([{ mouse: { ...mid(menuRow("Connect…")), clickCount: 1 } }]);
    await sleep(300);
    out.fromTree = menuNow();
    await drive([{ key: "Escape" }]);
    await sleep(300);
  } else out.fromTree = "no row in the tree";
  // a wire's right-click: Reviewer → Tester, held till approve
  await drive([{ mouse: { ...wireMid(W("held")), clickCount: 1, button: "right" } }]);
  await sleep(200);
  out.wireMenu = menuNow();
  await drive([{ mouse: { ...mid(menuRow("Settings…")), clickCount: 1 } }]);
  await sleep(300);
  const form = () => {
    const f = document.querySelector<HTMLElement>(".wr-pop:not(.mb-ghost)");
    return f
      ? {
          ends: f.querySelector(".wr-ends")?.textContent?.replace(/\s+/g, " ").trim(),
          kind: f.querySelector(".wr-kind")?.textContent,
          template: f.querySelector<HTMLTextAreaElement>(".wr-tpl")?.value,
          chips: [...f.querySelectorAll<HTMLElement>(".wr-chip")].map((c) => c.textContent),
          when: [...f.querySelectorAll<HTMLElement>(".wr-seg button")].map((b) => `${b.getAttribute("aria-pressed") === "true" ? "* " : ""}${b.textContent}`),
          auto: f.querySelector<HTMLInputElement>(".wr-check input")?.checked ?? null,
          keyboard: f.contains(document.activeElement),
        }
      : null;
  };
  const opened = form();
  let mark = env.calls.length;
  await drive([{ mouse: { ...mid([...document.querySelectorAll(".wr-seg button")].find((b) => b.textContent === "Only when I send")), clickCount: 1 } }]);
  await sleep(400);
  out.settings = { opened, set: since(mark, "wiresSet"), after: form() };
  await drive([{ key: "Escape" }]);
  await sleep(300);
  out.settingsClosed = { form: form(), keys: keysAt() };
  // a shared worktree has nothing to set
  await drive([{ mouse: { ...wireMid(W("tree")), clickCount: 1, button: "right" } }]);
  await sleep(200);
  out.treeMenu = menuNow();
  await drive([{ key: "Escape" }]);
  await sleep(300);
  // Settings… picked with Enter, and Tab nine times and Enter in the same burst: Tab walks onto no control, Enter
  // presses nothing (Remove is the ninth stop, after a handoff's three Whens), and nothing is changed
  await sleep(1100);
  mark = env.calls.length;
  await drive([{ mouse: { ...wireMid(W("held")), clickCount: 1, button: "right" } }]);
  await sleep(200);
  await drive([{ key: "Enter" }]);
  const shown = { open: !!form(), keyboard: keysAt() };
  await drive([...Array.from({ length: 9 }, () => ({ key: "Tab" })), { key: "Enter" }]);
  await sleep(300);
  const burstKeys = { shown, open: !!form(), keyboard: document.activeElement?.classList.contains("wr-pop") ?? false, set: since(mark, "wiresSet"), removed: since(mark, "wiresRemove") };
  await drive([{ key: "Escape" }]);
  await sleep(300);
  out.settingsBurst = { ...burstKeys, closed: !form() };
  // Remove, and the note's Undo
  mark = env.calls.length;
  await drive([{ mouse: { ...wireMid(W("held")), clickCount: 1, button: "right" } }]);
  await sleep(200);
  await drive([{ mouse: { ...mid(menuRow("Remove the wire")), clickCount: 1 } }]);
  await sleep(400);
  const removed = { calls: since(mark, "wiresRemove"), note: noteNow(), drawn: !!document.querySelector(`.ls-wires g[data-wire="${W("held")}"]`) };
  await drive([{ mouse: { ...mid(document.querySelector(".ls-note .ls-note-act")), clickCount: 1 } }]);
  await sleep(400);
  out.remove = { removed, restore: since(mark, "wiresRestore"), drawn: !!document.querySelector(`.ls-wires g[data-wire="${W("held")}"]`) };
  // Connect… from the docs stack's front tab, Fixtures: Docs, its stack-mate, is there to wire to, said as in this stack;
  // a context link made to it (its picker's ↓ and ↵) isn't drawn, and the note says where it shows
  await sleep(600);
  const stackHead = stackEl()?.querySelector(".ls-head .ls-spacer") ?? stackEl()?.querySelector(".ls-head");
  await drive([{ mouse: { ...mid(stackHead), clickCount: 1, button: "right" } }]);
  await sleep(200);
  await drive([{ mouse: { ...mid(menuRow("Connect…")), clickCount: 1 } }]);
  await sleep(300);
  const rows = menuNow();
  mark = env.calls.length;
  const mate = menuRow("Docs (in this stack)");
  if (mate) await drive([{ mouse: { ...mid(mate), clickCount: 1 } }]);
  await sleep(800);
  const picker = pickerNow();
  await drive([{ key: "ArrowDown" }, { pause: 1200 }, { key: "Enter" }]);
  await sleep(800);
  out.stackConnect = { rows, picker, made: since(mark, "wiresAdd"), drawn: document.querySelectorAll(".ls-wires g.ls-wire").length, note: noteNow() };
}

/** A point `f` of the way along wire `id`'s line, on screen. */
const alongWire = (id: string, f: number): Pt => {
  const p = document.querySelector<SVGPathElement>(`.ls-wires g[data-wire="${CSS.escape(id)}"] path.line`);
  const m = p?.getScreenCTM();
  if (!p || !m) throw new Error(`wire ${id} isn't drawn`);
  const q = p.getPointAtLength(p.getTotalLength() * f).matrixTransform(m);
  return { x: Math.round(q.x), y: Math.round(q.y) };
};
const settingsOpen = () => !!document.querySelector(".wr-pop:not(.mb-ghost)");

/**
 * A double click on a wire's Settings… where its menu and its settings both come up above the pointer (near the window's
 * foot, `&dblWire=<id>`): what of the form comes up under the row (found with one click, then closed), then a real double
 * click there, and what it changed; then, settled, one click there, which counts.
 */
async function doubleAudit(env: WiresAuditEnv, out: Record<string, unknown>): Promise<void> {
  const id = new URLSearchParams(location.search).get("dblWire") ?? W("sent");
  const since = (mark: number, fn: string) => env.calls.slice(mark).filter((c) => c.fn === fn).map((c) => c.args);
  const at = alongWire(id, 0.3);
  const settingsRow = async () => {
    await drive([{ mouse: { ...at, clickCount: 1, button: "right" } }]);
    await sleep(300);
    const r = menuRow("Settings…")?.getBoundingClientRect();
    if (!r) throw new Error(`wire ${id}'s menu has no Settings… (at ${JSON.stringify(at)} in ${innerWidth}x${innerHeight}: ${document.elementFromPoint(at.x, at.y)?.tagName}; menu ${JSON.stringify(menuNow())})`);
    return { l: r.left, r: r.right, y: Math.round(r.top + r.height / 2) };
  };
  let row = await settingsRow();
  await drive([{ mouse: { x: Math.round(row.l + 20), y: row.y, clickCount: 1 } }]);
  await sleep(700);
  const control = (x: number) => document.elementFromPoint(x, row.y)?.closest<HTMLElement>(".wr-pop button, .wr-pop input, .wr-pop .wr-check");
  let hit: { x: number; what: string } | null = null;
  for (let x = row.l + 4; x < row.r && !hit; x += 6) {
    const c = control(x);
    if (c) hit = { x: Math.round(x), what: c.textContent?.trim() || (c as HTMLInputElement).type };
  }
  await drive([{ key: "Escape" }]);
  await sleep(400);
  out.hit = hit;
  if (!hit) return;
  row = await settingsRow();
  const mark = env.calls.length;
  await drive([{ move: { x: hit.x, y: row.y } }, { mouse: { x: hit.x, y: row.y, clickCount: 1 } }, { pause: 100 }, { mouse: { x: hit.x, y: row.y, clickCount: 2 } }]);
  const held = !!document.querySelector(".wr-pop .wr-form.held");
  await sleep(700);
  const changed = () => [...since(mark, "wiresSet"), ...since(mark, "wiresResetRounds"), ...since(mark, "wiresRemove")];
  out.double = { open: settingsOpen(), held, changed: changed(), err: document.querySelector(".wr-pop .wr-err")?.textContent ?? null };
  // settled: a click there is aimed, and counts
  await drive([{ mouse: { x: hit.x, y: row.y, clickCount: 1 } }]);
  await sleep(400);
  out.settled = { changed: changed().length };
}

/**
 * At 100%: the picker under a resting pointer (Connect…'s, opened where its menu was) chooses nothing by hover; Esc on a
 * handle pressed but not yet dragged drops it and reaches nothing else; a drag whose release the window never saw ends
 * at the next move with no button down, or as the window loses focus, and typing reaches the terminal again; and where
 * the handle is beside the resize edge.
 */
async function guardsAudit(env: WiresAuditEnv, out: Record<string, unknown>): Promise<void> {
  const since = (mark: number, fn: string) => env.calls.slice(mark).filter((c) => c.fn === fn).map((c) => c.args);
  const gesture = () => document.querySelector(".ls-viewport")!.classList.contains("ls-gesture");
  const S = mid(handleOf("shape"));
  // the handle: just in from the right resize strip, which keeps the edge's middle
  const shape = node(W("shape"))!.getBoundingClientRect();
  const edge = document.elementFromPoint(shape.right - 2, shape.top + shape.height / 2);
  out.handle = { edge: edge?.classList.contains("ls-rz") ? edge.getAttribute("data-edge") : (edge?.className.toString() ?? null), handleRight: Math.round(shape.right - handleOf("shape")!.getBoundingClientRect().right) };
  // Connect… from Shape's right-click, Tester picked by a click: the picker comes up under the pointer; it trembles
  let mark = env.calls.length;
  await drive([{ mouse: { ...mid(node(W("shape"))?.querySelector(".ls-head .ls-spacer")), clickCount: 1, button: "right" } }]);
  await sleep(300);
  await drive([{ mouse: { ...mid(menuRow("Connect…")), clickCount: 1 } }]);
  await sleep(400);
  const t = mid(menuRow("Tester"));
  await drive([{ move: t }, { pause: 150 }, { mouse: { ...t, clickCount: 1 } }, { pause: 150 }, { move: { x: t.x + 1, y: t.y } }]);
  await sleep(700);
  await drive([{ move: { x: t.x + 2, y: t.y + 1 } }]);
  const under = { at: document.elementFromPoint(t.x + 2, t.y + 1)?.closest<HTMLElement>(".wp-row")?.dataset.type ?? null, on: pickerNow()?.rows.find((r) => r.on)?.type ?? null };
  await sleep(800);
  await drive([{ key: "Enter" }]);
  await sleep(400);
  out.hover = { ...under, made: since(mark, "wiresAdd").map((a) => a[2]) };
  // Esc on Shape's handle pressed and not yet dragged: dropped, and the selection (Builder) stays
  await drive([{ mouse: { ...mid(node(W("builder"))?.querySelector(".ls-head .ls-spacer")), clickCount: 1 } }]);
  await sleep(300);
  await drive([{ drag: { x0: S.x, y0: S.y, x1: S.x + 2, y1: S.y, hold: "down" } }]);
  const pressed = gesture();
  await drive([{ key: "Escape" }]);
  out.earlyEsc = { pressed, after: gesture(), selected: document.querySelector<HTMLElement>(".ls-world .ls-node.selected")?.dataset.front ?? null };
  await drive([{ drag: { x0: S.x, y0: S.y, x1: S.x + 2, y1: S.y, hold: "up" } }]);
  await sleep(300);
  // a drag whose release never came: the next move with no button down ends it, so the click into Builder's terminal
  // after is a click (not the drop the stuck drag would make of its release), and what's typed there reaches it
  mark = env.calls.length;
  const T = mid(node(W("tester")));
  await drive([{ drag: { x0: S.x, y0: S.y, x1: T.x, y1: T.y, hold: "down" } }]);
  const dragging = { gesture: gesture(), draft: draftNow().line };
  await drive([{ move: { x: T.x + 8, y: T.y + 8 } }]);
  const lost = { gesture: gesture(), draft: draftNow().line };
  await drive([{ mouse: { ...mid(node(W("builder"))?.querySelector(".ls-term")), clickCount: 1 } }]);
  await sleep(1100);
  await drive([{ key: "q" }]);
  out.lostRelease = { dragging, lost, writes: since(mark, "sessionWrite").length, picker: !!pickerNow() };
  if (pickerNow()) await drive([{ key: "Escape" }]);
  await sleep(300);
  // the window losing focus mid-drag ends it too
  await drive([{ drag: { x0: S.x, y0: S.y, x1: T.x, y1: T.y, hold: "down" } }]);
  const before = gesture();
  window.dispatchEvent(new Event("blur"));
  out.blur = { before, after: gesture(), draft: draftNow().line };
  await drive([{ drag: { x0: T.x, y0: T.y, x1: T.x, y1: T.y, hold: "up" } }]);
  await sleep(300);
  out.picker = !!pickerNow();
}

/**
 * Reviewer → Tester's settings while main refuses every change: a chip's refused change goes back off the field, and a
 * template typed and left as the settings close (Esc) is said over the landscape when it's refused.
 */
async function lostAudit(env: WiresAuditEnv, out: Record<string, unknown>): Promise<void> {
  const mb = window.mb as unknown as { wiresSet: (...a: unknown[]) => Promise<unknown> };
  mb.wiresSet = async () => ({ refused: "The wire book can't be written right now." });
  await drive([{ mouse: { ...wireMid(W("held")), clickCount: 1, button: "right" } }]);
  await sleep(200);
  await drive([{ mouse: { ...mid(menuRow("Settings…")), clickCount: 1 } }]);
  await sleep(800);
  const tpl = () => document.querySelector<HTMLTextAreaElement>(".wr-pop .wr-tpl")?.value ?? null;
  const was = tpl();
  const chip = [...document.querySelectorAll<HTMLButtonElement>(".wr-pop .wr-chip")].find((b) => b.textContent === "add diff");
  await drive([{ mouse: { ...mid(chip), clickCount: 1 } }]);
  await sleep(300);
  out.chip = { was, now: tpl(), err: document.querySelector(".wr-pop .wr-err")?.textContent ?? null };
  await drive([{ mouse: { ...mid(document.querySelector(".wr-pop .wr-tpl")), clickCount: 1 } }]);
  await sleep(1100);
  await drive([{ key: "x" }, { key: "y" }]);
  await sleep(1100);
  await drive([{ key: "Escape" }]);
  await sleep(500);
  out.closed = { open: settingsOpen(), note: noteNow() };
}

/**
 * Start fresh from Spike's ghost (with ?lsSpikeGone): New session made from it (with `&freshAs=terminal`, a terminal,
 * which a handoff can't end at), then what became of Fixtures' handoff to it, and the note.
 */
async function freshAudit(env: WiresAuditEnv, out: Record<string, unknown>): Promise<void> {
  const mark = env.calls.length;
  const since = (fn: string) => env.calls.slice(mark).filter((c) => c.fn === fn).map((c) => c.args);
  const ghost = () => document.querySelector<HTMLElement>(`.ls-world .ls-ghost[data-front="${W("spike")}"]`);
  const fronts = () => [...document.querySelectorAll<HTMLElement>(".ls-world .ls-node[data-front]")].map((n) => n.dataset.front!);
  const before = new Set(fronts());
  ghost()?.querySelector<HTMLButtonElement>('[data-act="fresh"]')?.click();
  await sleep(600);
  const dlg = document.querySelector<HTMLElement>(".modal.ns");
  const as = new URLSearchParams(location.search).get("freshAs");
  if (as === "terminal") {
    [...(dlg?.querySelectorAll<HTMLButtonElement>(".ns-launch button") ?? [])].find((b) => b.textContent === "Terminal")?.click();
    await sleep(300);
  }
  let shownWhileImporting: boolean | null = null;
  if (as === "import") {
    [...(dlg?.querySelectorAll<HTMLButtonElement>(".ns-mode button") ?? [])].find((b) => b.textContent?.trim() === "Import")?.click();
    await sleep(500);
    // on Import, the ghost is drawn again: a resumed conversation won't take its place
    shownWhileImporting = !!ghost();
    dlg?.querySelector<HTMLElement>(".ns-list .item:not(.blocked)")?.click();
    await sleep(300);
  }
  dlg?.querySelector<HTMLButtonElement>("button.primary.cta")?.click();
  await sleep(2500);
  const r = await window.mb.wiresGet();
  const links = "book" in r && r.book ? r.book.links : {};
  const w = links[W("ghost")];
  out.fresh = {
    dialog: !!dlg,
    made: fronts().find((id) => !before.has(id)) ?? null,
    shownWhileImporting,
    ghost: !!ghost(),
    wire: w ? { from: w.from, to: w.to } : null,
    onSpike: Object.values(links).filter((x) => x.from === W("spike") || x.to === W("spike")).length,
    rekey: since("wiresRekey"),
    kill: since("killSession"),
    note: noteNow(),
  };
}

// ---- W4c: the send popover ----------------------------------------------------------------

/** Wire `id`'s gate dot on screen, its middle. */
const dotMid = (id: string): Pt => mid(document.querySelector(`.ls-wire-dots circle.dot[data-wire="${CSS.escape(id)}"]`));
const popEl = () => document.querySelector<HTMLElement>(".wg-pop:not(.mb-ghost)");
const popButton = (label: string) => [...(popEl()?.querySelectorAll<HTMLButtonElement>("button") ?? [])].find((b) => b.textContent === label) ?? null;
/** The send popover as shown: its face, title, whys, what it sends, its buttons (off ones marked), and what it said. */
const popNow = () => {
  const p = popEl();
  if (!p) return null;
  const text = (sel: string) => p.querySelector(sel)?.textContent?.replace(/\s+/g, " ").trim() ?? null;
  const field = p.querySelector<HTMLTextAreaElement | HTMLPreElement>(".wg-body");
  return {
    face: [...(p.firstElementChild?.classList ?? [])].find((c) => c.startsWith("wg-"))?.slice(3) ?? null,
    ends: text(".wr-ends"),
    kind: text(".wr-kind"),
    whys: [...p.querySelectorAll(".wg-why")].map((e) => e.textContent),
    body: field ? (field instanceof HTMLTextAreaElement ? field.value : field.textContent) : null,
    flags: [...p.querySelectorAll(".wg-flags li")].map((e) => e.textContent),
    buttons: [...p.querySelectorAll<HTMLButtonElement>("button")].filter((b) => b.closest(".wr-foot, .wg-acts")).map((b) => `${b.disabled ? "off " : ""}${b.textContent}`),
    question: text(".wg-q"),
    when: [...p.querySelectorAll<HTMLButtonElement>(".wr-seg button")].map((b) => `${b.getAttribute("aria-pressed") === "true" ? "* " : ""}${b.disabled ? "off " : ""}${b.textContent}`),
    err: text(".wr-err"),
    hint: text(".wg-hint"),
    keyboard: p.contains(document.activeElement),
    box: box(p),
  };
};
const lookNow = (id: string) => [...(document.querySelector(`.ls-wires g[data-wire="${CSS.escape(id)}"]`)?.classList ?? [])].find((c) => c.startsWith("lk-"))?.slice(3) ?? null;
const clickAt = (p: Pt, clickCount = 1) => drive([{ mouse: { ...p, clickCount } }]);

/**
 * Send, Not yet and what they take (at 100%): opened by a click on Reviewer → Builder's dot, a click straight after where
 * Send came up, a click made by code, Not yet; reopened, edited, a second finish arriving while it's open, a click on
 * Send as that lands, then Send double-clicked, and clicked again while main is still answering.
 */
async function sendAudit(env: WiresAuditEnv, out: Record<string, unknown>): Promise<void> {
  const start = env.calls.length;
  const sends = () => env.calls.slice(start).filter((c) => c.fn === "wiresSend").map((c) => c.args);
  const loop = W("loop");
  await clickAt(dotMid(loop));
  out.opened = popNow();
  await clickAt(mid(popButton("Send")));
  out.early = { sends: sends().length, pop: popNow() };
  await sleep(700);
  popButton("Send")?.click();
  await sleep(200);
  out.byCode = { sends: sends().length, open: !!popEl() };
  await clickAt(mid(popButton("Not yet")));
  await sleep(400);
  out.notYet = { sends: sends().length, pop: popNow(), look: lookNow(loop), keys: keysAt() };
  // reopened, Send automatically clicked as it comes up (let go); then edited, and Reviewer finishes again while it's open
  await sleep(600);
  await clickAt(dotMid(loop));
  const auto = () => popEl()?.querySelector<HTMLInputElement>(".wr-check input") ?? null;
  await clickAt(mid(auto()));
  const autoEarly = { set: env.calls.slice(start).filter((c) => c.fn === "wiresSet").length, checked: auto()?.checked ?? null };
  await sleep(700);
  const field = () => popEl()?.querySelector<HTMLTextAreaElement>("textarea.wg-body") ?? null;
  await drive([{ mouse: { ...mid(field()), clickCount: 1 } }, { key: " " }, { key: "o" }, { key: "k" }]);
  const edited = popNow();
  env.finish?.(loop, "1. The stream still disposes early.\n2. Email needs DonorPII.\n3. Add a test for the cap.");
  await sleep(150);
  const replaced = popNow();
  await clickAt(mid(popButton("Send")));
  const onArrival = { sends: sends().length, pop: popNow() };
  await sleep(700);
  await drive([{ mouse: { ...mid(field()), clickCount: 1 } }, { key: " " }, { key: "o" }, { key: "k" }]);
  await sleep(1100);
  const shown = field()?.value ?? null;
  // Send double-clicked; then, while main is still answering (stub.ts' GATE_ANSWER_MS), clicked once more
  const at = mid(popButton("Send"));
  await clickAt(at);
  await clickAt(at, 2);
  await sleep(200);
  const during = popNow();
  await clickAt(at);
  const again = popNow();
  await sleep(1600);
  out.send = { autoEarly, edited, replaced, onArrival, shown, during, again, sends: sends(), pop: popNow(), look: lookNow(loop), keys: keysAt() };
  await sleep(1200);
  out.sent = { look: lookNow(loop), sends: sends().length };
}

/**
 * A double click on Reviewer → Builder's dot near the window's foot (the popover flips up over it): the second click
 * lands in the popover and presses nothing; then a click on its Send as soon as it would count.
 */
async function dblAudit(env: WiresAuditEnv, out: Record<string, unknown>): Promise<void> {
  const start = env.calls.length;
  const sends = () => env.calls.slice(start).filter((c) => c.fn === "wiresSend").length;
  // the view panned so the dot is 50 px above the landscape's foot
  const v = document.querySelector(".ls-viewport")!.getBoundingClientRect();
  const was = dotMid(W("loop"));
  await drive([{ wheel: { x: Math.round(v.left + v.width / 2), y: Math.round(v.top + v.height / 2), dy: was.y - (v.bottom - 50) } }]);
  await sleep(800);
  const at = dotMid(W("loop"));
  const dotBox = box(document.querySelector(`.ls-wire-dots circle.dot[data-wire="${W("loop")}"]`));
  await drive([{ mouse: { ...at, clickCount: 1 } }, { mouse: { ...at, clickCount: 2 } }]);
  const p = popNow();
  const top = document.elementFromPoint(at.x, at.y);
  out.dbl = { dot: at, dotBox, pop: p, under: top?.closest(".wg-pop") ? "popover" : top?.matches(".ls-wire-dots circle.dot") ? "dot" : "landscape", sends: sends() };
  await sleep(600);
  await clickAt(mid(popButton("Send")));
  await sleep(2200);
  out.after = { sends: sends(), pop: popNow(), keys: keysAt() };
}

/**
 * Keys (at 100%): Builder's terminal typed in, its dot clicked and Tab, Tab, Enter in the same burst (nothing pressed,
 * nothing written there, a word on why); after a pause Tab, Tab, Enter sending it; the keyboard on the landscape after.
 */
async function gateKeysAudit(env: WiresAuditEnv, out: Record<string, unknown>): Promise<void> {
  const start = env.calls.length;
  const since = (fn: string) => env.calls.slice(start).filter((c) => c.fn === fn).map((c) => c.args);
  const loop = W("loop");
  const dot = dotMid(loop);
  await clickAt(mid(node(W("builder"))?.querySelector(".ls-term")));
  await sleep(300);
  out.before = keysAt();
  await drive([{ key: "q" }, { mouse: { ...dot, clickCount: 1 } }, { key: "Tab" }, { key: "Tab" }, { key: "Enter" }, { key: " " }]);
  await sleep(300);
  out.burst = { pop: popNow(), sends: since("wiresSend").length, writes: since("sessionWrite").length };
  await sleep(1200);
  await drive([{ key: "Tab" }, { key: "Tab" }]);
  const onSend = document.activeElement?.textContent ?? null;
  await drive([{ key: "Enter" }]);
  await sleep(1500);
  out.paused = { onSend, sends: since("wiresSend"), pop: popNow(), keys: keysAt(), writes: since("sessionWrite").length };
  // Esc closes it: the keyboard goes back to the landscape, not to Builder's terminal, which had it before
  await clickAt(mid(node(W("builder"))?.querySelector(".ls-term")));
  await sleep(1200);
  await clickAt(dotMid(W("held")));
  await sleep(300);
  const opened = keysAt();
  await drive([{ key: "Escape" }]);
  await sleep(300);
  out.esc = { opened, pop: !!popEl(), keys: keysAt() };
}

/**
 * The other faces (with ?lsGates): a ready handoff to a ghost (Send reopens it, its cost asked first), what may have
 * arrived (Mark sent), a merge that can't be read (Check now, Mark merged… and its confirm), a blocked wire's settings
 * (When its PR merges, edits saved); with =limit, a feedback loop at its limit (One more round, then Send under it).
 */
/** Wire `id`'s dot brought to 50 px above the landscape's foot (a wheel pan): where its popover has to flip up. */
async function dotToFoot(id: string): Promise<Pt> {
  const v = document.querySelector(".ls-viewport")!.getBoundingClientRect();
  const was = dotMid(id);
  await drive([{ wheel: { x: Math.round(v.left + v.width / 2), y: Math.round(v.top + v.height / 2), dy: was.y - (v.bottom - 50) } }]);
  await sleep(800);
  return dotMid(id);
}

/**
 * The popover opened near the window's foot, flipped above Shape → Builder's dot, then grown by Mark merged…'s question:
 * placed again, it stays in the window, every button on screen, and the dot uncovered.
 */
async function growAudit(out: Record<string, unknown>): Promise<void> {
  const at = await dotToFoot(W("sent"));
  const dotBox = box(document.querySelector(`.ls-wire-dots circle.dot[data-wire="${W("sent")}"]`));
  await clickAt(at);
  await sleep(700);
  const opened = popNow();
  // as it moves up (placed again as it grows), its controls look off until it has stayed put (ANSWER_SETTLE_MS)
  const looks = (p: HTMLElement | null) => {
    const b = [...(p?.querySelectorAll<HTMLButtonElement>(".wr-foot button:not(:disabled), .wg-acts button:not(:disabled)") ?? [])][0];
    return { settling: !!p?.classList.contains("mb-settling"), opacity: b ? getComputedStyle(b).opacity : null };
  };
  const settled = looks(popEl());
  await clickAt(mid(popButton("Mark merged…")));
  const moving = looks(popEl());
  await sleep(700);
  const grown = popNow();
  const p = popEl();
  const buttons = [...(p?.querySelectorAll("button") ?? [])].map((b) => box(b)!);
  out.grow = {
    dotBox,
    opened,
    grown,
    window: { w: innerWidth, h: innerHeight },
    buttonsShown: buttons.every((b) => b.t >= 0 && b.b <= innerHeight && b.l >= 0 && b.r <= innerWidth),
    buttons: buttons.length,
    scrolls: !!p && p.scrollHeight > p.clientHeight + 1,
    looks: { settled, moving, after: looks(p) },
  };
}

async function gatesAudit(env: WiresAuditEnv, out: Record<string, unknown>): Promise<void> {
  const start = env.calls.length;
  const since = (fn: string) => env.calls.slice(start).filter((c) => c.fn === fn).map((c) => c.args);
  const fns = (mark: number) => env.calls.slice(mark).map((c) => c.fn).filter((f) => /^wires|^pipeline|^resumeCost/.test(f) && f !== "wiresGet" && !/^pipelines(List|Get)$/.test(f));
  if (new URLSearchParams(location.search).get("lsGates") === "limit") {
    await clickAt(dotMid(W("loop")));
    await sleep(700);
    const opened = popNow();
    // Send, where it came up, clicked as soon as the driver can: it presses what's asked every 250 ms, so with nothing
    // waited for in between, this lands about 250 ms after One more round's click (one more wait, and it's 500)
    await clickAt(mid(popButton("One more round")));
    await clickAt(mid(popButton("Send")));
    out.limit = { opened, under: popNow(), moreRounds: since("wiresMoreRounds"), sends: since("wiresSend").length };
    return;
  }
  // a ready handoff to Spike, closed: Send asks main, which says it's stopped; its cost is asked; then sent, starting it
  let mark = env.calls.length;
  await clickAt(dotMid(W("ghost")));
  await sleep(700);
  const ghost = popNow();
  await clickAt(mid(popButton("Send")));
  await sleep(3800);
  out.closed = { opened: ghost, calls: fns(mark), sends: since("wiresSend"), pop: popNow() };
  // what may have arrived: Mark sent
  mark = env.calls.length;
  await clickAt(dotMid(W("sending")));
  await sleep(700);
  const unconfirmed = popNow();
  await clickAt(mid(popButton("Mark sent")));
  await sleep(500);
  out.unconfirmed = { opened: unconfirmed, calls: fns(mark), marked: since("wiresMarkSent"), pop: popNow(), look: lookNow(W("sending")) };
  // a merge that can't be read: Check now; Mark merged…, its confirm clicked as it comes up (let go), then once settled
  mark = env.calls.length;
  await clickAt(dotMid(W("sent")));
  await sleep(700);
  const merge = popNow();
  await clickAt(mid(popButton("Check now")));
  await sleep(500);
  const checked = popNow();
  // Mark merged…, its confirm read off and cancelled; then Mark merged… and its confirm in one go, 150 ms apart (let go)
  await clickAt(mid(popButton("Mark merged…")));
  const asked = popNow();
  const confirmAt = mid(popButton("Mark merged"));
  await clickAt(mid(popButton("Cancel")));
  await sleep(700);
  await drive([{ mouse: { ...mid(popButton("Mark merged…")), clickCount: 1 } }, { pause: 150 }, { mouse: { ...confirmAt, clickCount: 1 } }]);
  const early = { marked: since("pipelinePrMarkMerged").length, pop: popNow() };
  await sleep(700);
  await clickAt(mid(popButton("Mark merged")));
  await sleep(600);
  out.merge = { opened: merge, checked, asked, early, calls: fns(mark), check: since("pipelinePrCheck"), marked: since("pipelinePrMarkMerged"), after: popNow(), look: lookNow(W("sent")) };
  await clickAt(mid(popButton("Not yet")));
  await sleep(400);
  // a blocked wire's face is its settings: a click on When its PR merges as it opens is let go; then it, and a chip, saved as made
  await clickAt(dotMid(W("held")));
  await clickAt(mid(popButton("When its PR merges")));
  const asOpened = { set: since("wiresSet").length, when: popNow()?.when ?? null };
  await sleep(700);
  const held = popNow();
  await clickAt(mid(popButton("When its PR merges")));
  await sleep(400);
  await clickAt(mid(popButton("add diff")));
  await sleep(400);
  out.held = { early: asOpened, opened: held, set: since("wiresSet"), after: popNow() };
}

/** Where the keyboard is: the popover itself, else the text of what has it. */
const focusNow = () => (document.activeElement === popEl() ? "popover" : (document.activeElement?.textContent ?? document.activeElement?.tagName ?? null));
/** Tab on to the popover's Send (at most six stops): what has the keyboard then. */
async function tabToSend(): Promise<string | null> {
  for (let i = 0; i < 6 && document.activeElement?.textContent !== "Send"; i++) await drive([{ key: "Tab" }]);
  return focusNow();
}
const costDialog = () => document.querySelector<HTMLElement>(".cost-dlg");
const costButton = (label: string) => [...(costDialog()?.querySelectorAll<HTMLButtonElement>("button") ?? [])].find((b) => b.textContent === label) ?? null;

/**
 * Keys after what's shown moved (at 100%): Send reached by keys after a pause, Reviewer finishing again just before
 * Enter (the keyboard leaves Send, and Enter sends nothing); Send reached again, and what waits sent from elsewhere (its
 * face goes to its settings, Send with it): the keyboard stays in the popover.
 */
async function refocusAudit(env: WiresAuditEnv, out: Record<string, unknown>): Promise<void> {
  const start = env.calls.length;
  const sends = () => env.calls.slice(start).filter((c) => c.fn === "wiresSend").length;
  const loop = W("loop");
  await clickAt(dotMid(loop));
  await sleep(1300);
  const onSend = await tabToSend();
  env.finish?.(loop, "1. NEWER: not read yet.");
  await sleep(60);
  const moved = focusNow();
  await drive([{ key: "Enter" }]);
  await sleep(1600);
  const newer = { onSend, moved, sends: sends(), pop: popNow() };
  const again = await tabToSend();
  env.sent?.(loop);
  await sleep(400);
  out.refocus = { newer, gone: { again, focus: focusNow(), pop: popNow() } };
}

/**
 * Keys as content moves (?lsGates=limit): One more round by keys after a pause, then Tab Tab Enter at once onto the Send
 * that came up under it (held, nothing sent); after a pause, Send by keys sends.
 */
async function limitKeysAudit(env: WiresAuditEnv, out: Record<string, unknown>): Promise<void> {
  const start = env.calls.length;
  const since = (fn: string) => env.calls.slice(start).filter((c) => c.fn === fn).map((c) => c.args);
  await clickAt(dotMid(W("loop")));
  await sleep(1300);
  await drive([{ key: "Tab" }]);
  const onMore = focusNow();
  await drive([{ key: "Enter" }, { pause: 150 }, { key: "Tab" }, { key: "Tab" }, { key: "Enter" }]);
  const burst = { sends: since("wiresSend").length, moreRounds: since("wiresMoreRounds").length, focus: focusNow(), pop: popNow() };
  await sleep(1300);
  const onSend = await tabToSend();
  await drive([{ key: "Enter" }]);
  await sleep(2000);
  out.limitkeys = { onMore, burst, onSend, sends: since("wiresSend").length, pop: popNow() };
}

/** A key in Builder's terminal after a pause; its dot clicked, then Shift alone, Tab, Tab and Enter, all in one burst. */
async function shiftAudit(env: WiresAuditEnv, out: Record<string, unknown>): Promise<void> {
  const start = env.calls.length;
  const since = (fn: string) => env.calls.slice(start).filter((c) => c.fn === fn).length;
  await clickAt(mid(node(W("builder"))?.querySelector(".ls-term")));
  await sleep(1300);
  await drive([{ key: "q" }, { mouse: { ...dotMid(W("loop")), clickCount: 1 } }, { key: "Shift" }, { key: "Tab" }, { key: "Tab" }, { key: "Enter" }]);
  await sleep(1800);
  out.shift = { sends: since("wiresSend"), writes: since("sessionWrite"), pop: popNow() };
}

/**
 * The cost question (with ?lsGates&lsBigResume=wb-spike): Send to Spike, closed, by Enter after a pause; once the question
 * is up, Enter held (a repeat) presses nothing in it; Esc answers it, and the popover says nothing was sent.
 */
async function costRepeatAudit(env: WiresAuditEnv, out: Record<string, unknown>): Promise<void> {
  const start = env.calls.length;
  const since = (fn: string) => env.calls.slice(start).filter((c) => c.fn === fn).map((c) => c.args);
  await clickAt(dotMid(W("ghost")));
  await sleep(1300);
  const onSend = await tabToSend();
  await drive([{ key: "Enter" }]);
  await sleep(2600);
  const asked = { dialog: !!costDialog(), focus: document.activeElement?.textContent ?? null };
  await drive([{ key: "Enter", repeat: true }]);
  await sleep(1000);
  const held = { dialog: !!costDialog(), hint: costDialog()?.querySelector(".cost-hint")?.textContent ?? null, sends: since("wiresSend").length };
  await drive([{ key: "Escape" }]);
  await sleep(600);
  out.costrepeat = { onSend, asked, held, sends: since("wiresSend"), resumeCost: since("resumeCost").length, dialog: !!costDialog(), pop: popNow() };
}

/**
 * Send to Spike by the pointer (?lsGates&lsBigResume=wb-spike): the popover stays while its cost is asked; Fixtures
 * finishes again meanwhile; Continue sends the earlier one, which main refuses, and the popover says so.
 */
async function costLostAudit(env: WiresAuditEnv, out: Record<string, unknown>): Promise<void> {
  const start = env.calls.length;
  const since = (fn: string) => env.calls.slice(start).filter((c) => c.fn === fn).map((c) => c.args);
  await clickAt(dotMid(W("ghost")));
  await sleep(1300);
  await clickAt(mid(popButton("Send")));
  await sleep(2600);
  const asked = { dialog: !!costDialog(), pop: !!popEl() };
  env.finish?.(W("ghost"), "Newer fixtures: 41k donors.");
  await sleep(300);
  await clickAt(mid(costButton("Continue")));
  await sleep(600);
  const answered = { dialog: !!costDialog(), pop: popNow() };
  await sleep(2400);
  out.costlost = { asked, answered, sends: since("wiresSend"), pop: popNow(), note: noteNow() };
}

/**
 * Send to Spike by the pointer (?lsGates&lsBigResume=wb-spike), Continue; Fixtures finishes again, so main will refuse it;
 * Reviewer → Tester's dot clicked meanwhile (Spike's popover closes, Tester's opens): when the refusal comes, it's said
 * in the note, and Tester's popover stays.
 */
async function closeOtherAudit(env: WiresAuditEnv, out: Record<string, unknown>): Promise<void> {
  const start = env.calls.length;
  const since = (fn: string) => env.calls.slice(start).filter((c) => c.fn === fn).map((c) => c.args);
  await clickAt(dotMid(W("ghost")));
  await sleep(1300);
  await clickAt(mid(popButton("Send")));
  await sleep(2600);
  await clickAt(mid(costButton("Continue")));
  await sleep(100);
  env.finish?.(W("ghost"), "Newer fixtures: 41k donors.");
  await sleep(100);
  await clickAt(dotMid(W("held")));
  await sleep(200);
  const opened = popNow()?.ends ?? null;
  await sleep(2600);
  out.closeother = { opened, after: popNow()?.ends ?? null, sends: since("wiresSend"), note: noteNow() };
}

/**
 * Add next step (W8; with ?lsPlanned, at 100%): Tester's not-started card and its right-click's menu; Shape's handle
 * dragged into the empty canvas under 5120 (a window tall enough to show some), the step placed where it was let go;
 * Reviewer's handle clicked straight after a key typed into Builder's terminal, with a key straight after it opened (the
 * same burst) and a click there at once, neither taken; the step named, set to work in Reviewer's folder and added; a
 * name typed and ⌘↵ pressed straight after it opens, as Add step is off settling, making nothing; Dev server's handle
 * clicked, refused and said; and Tester started from its menu.
 */
async function stepAudit(env: WiresAuditEnv, out: Record<string, unknown>): Promise<void> {
  const since = (mark: number, fn: string) => env.calls.slice(mark).filter((c) => c.fn === fn).map((c) => c.args);
  const ghostOf = (id: string) => document.querySelector<HTMLElement>(`.ls-world .ls-ghost[data-front="${CSS.escape(id)}"]`);
  const steps = () => [...document.querySelectorAll<HTMLElement>(".ls-world .ls-ghost.planned")].map((g) => g.dataset.front!);
  const dialog = () => document.querySelector<HTMLElement>(".modal.ns-step:not(.mb-ghost)");
  const nameField = () => dialog()?.querySelector<HTMLInputElement>(".ns-sec input[type=text]") ?? null;
  const works = () => [...(dialog()?.querySelectorAll<HTMLButtonElement>(".ns-works button") ?? [])];
  const cardOf = (el: HTMLElement | null) =>
    el && {
      rows: [...el.querySelectorAll<HTMLElement>("[data-row]")].map((r) => r.dataset.row),
      buttons: el.querySelectorAll(".lg-acts button").length,
      line: el.querySelector(".lg-line")?.textContent ?? null,
      status: el.querySelector(".lg-status")?.textContent ?? null,
    };
  const linkInto = async (id: string) => {
    const r = await window.mb.wiresGet();
    const links = "book" in r && r.book ? r.book.links : {};
    return Object.values(links).filter((w) => w.to === id).map((w) => [w.from, w.type]);
  };
  // Tester, not started: its card, and its right-click's menu
  const tester = ghostOf(W("tester"));
  out.card = cardOf(tester);
  await drive([{ mouse: { ...mid(tester?.querySelector(".lg-line")), clickCount: 1, button: "right" } }]);
  await sleep(300);
  out.cardMenu = menuNow();
  await drive([{ key: "Escape" }]);
  await sleep(300);
  // Connect… from Shape export: how it names Tester
  await drive([{ mouse: { ...mid(node(W("shape"))?.querySelector(".ls-head .ls-spacer")), clickCount: 1, button: "right" } }]);
  await sleep(300);
  await drive([{ mouse: { ...mid(menuRow("Connect…")), clickCount: 1 } }]);
  await sleep(400);
  out.connect = menuNow();
  await drive([{ key: "Escape" }]);
  await sleep(300);
  // Shape's handle dragged into the empty canvas under 5120 (before a step placed in 5120 grows it): the step goes in no
  // area, where it was let go
  let mark = env.calls.length;
  const area = document.querySelector<HTMLElement>(`.ls-world .ls-area[data-area="${WIRE_AREA}"]`)!.getBoundingClientRect();
  const drop = { x: Math.round(node(W("dev"))!.getBoundingClientRect().left), y: Math.round(area.bottom + 64) };
  const space = !document.elementFromPoint(drop.x, drop.y)?.closest(".ls-node, .ls-ghost, .ls-area, button");
  await dragWire(mid(handleOf("shape")), drop);
  await sleep(300);
  const dropped = { dialog: !!dialog(), head: dialog()?.querySelector(".ns-head")?.textContent?.replace(/\s+/g, " ").trim() ?? null, picker: pickerNow() };
  if (!dropped.dialog) return void (out.dropped = { space, drop, ...dropped, under: document.elementFromPoint(drop.x, drop.y)?.className.toString() ?? null, note: noteNow() });
  await sleep(700);
  const before2 = new Set(steps());
  await drive([{ mouse: { ...mid(nameField()), clickCount: 1 } }, { key: "d" }, { key: "o" }, { key: "c" }, { key: "s" }]);
  await drive([{ mouse: { ...mid(dialog()?.querySelector("button.primary.cta")), clickCount: 1 } }]);
  await sleep(800);
  const placed = steps().find((id) => !before2.has(id)) ?? null;
  const at = placed ? ghostOf(placed)!.getBoundingClientRect() : null;
  out.dropped = { space, drop, ...dropped, plan: since(mark, "planSession"), made: placed, at: at && { x: Math.round(at.left), y: Math.round(at.top) }, area: placed ? ghostOf(placed)!.dataset.area : null, card: cardOf(placed ? ghostOf(placed) : null), wires: placed ? await linkInto(placed) : [] };
  // Shape finishes: its handoff into that step is ready, its popover (W4c) saying sending starts it, and Send starts it
  // with no cost asked, then sends
  if (placed) {
    await sleep(600);
    mark = env.calls.length;
    const r = await window.mb.wiresGet();
    const into = Object.entries("book" in r && r.book ? r.book.links : {}).find(([, w]) => w.to === placed)?.[0];
    if (!into) return void (out.stepSend = { wire: null });
    env.finish?.(into, "The export streams now: test it against 40k donors.");
    await sleep(400);
    await clickAt(dotMid(into));
    const opened = popNow();
    await sleep(700);
    await clickAt(mid(popButton("Send")));
    await sleep(2800);
    const after = await window.mb.wiresGet();
    const w = "book" in after && after.book ? after.book.links[into] : undefined;
    out.stepSend = {
      opened,
      sends: since(mark, "wiresSend").map((a) => [a[2], a[3] ?? null]),
      cost: since(mark, "resumeCost").length,
      pop: !!popEl(),
      ghost: !!ghostOf(placed),
      node: !!node(placed),
      delivery: w?.delivery?.state ?? null,
    };
  }
  // Reviewer's handle clicked in a burst of keys typed into Builder's terminal: the key after it opened isn't taken, nor
  // a click straight after
  await sleep(600);
  await drive([{ mouse: { ...mid(node(W("builder"))?.querySelector(".ls-term")), clickCount: 1 } }]);
  await sleep(1100);
  mark = env.calls.length;
  await drive([{ key: "q" }, { mouse: { ...mid(handleOf("reviewer")), clickCount: 1 } }, { key: "x" }]);
  const opened = {
    dialog: !!dialog(),
    head: dialog()?.querySelector(".ns-head")?.textContent?.replace(/\s+/g, " ").trim() ?? null,
    name: nameField()?.value ?? null,
    focused: !!nameField() && document.activeElement === nameField(),
    works: works().map((b) => b.textContent),
  };
  await drive([{ mouse: { ...mid(works()[1]), clickCount: 1 } }]);
  const early = { on: works().findIndex((b) => b.classList.contains("on")), dialog: !!dialog() };
  out.burst = { opened, early, writes: since(mark, "sessionWrite").map((a) => a[0]) };
  // once it has settled: Reviewer's folder, a name, and Add step
  await sleep(700);
  await drive([{ mouse: { ...mid(works()[1]), clickCount: 1 } }]);
  await drive([{ mouse: { ...mid(nameField()), clickCount: 1 } }, { key: "q" }, { key: "a" }]);
  const before = new Set(steps());
  const filled = { on: works().findIndex((b) => b.classList.contains("on")), name: nameField()?.value ?? null, note: dialog()?.querySelector(".ns-works")?.closest(".ns-sec")?.querySelector(".ns-note")?.textContent ?? null };
  await drive([{ mouse: { ...mid(dialog()?.querySelector("button.primary.cta")), clickCount: 1 } }]);
  await sleep(800);
  const made = steps().find((id) => !before.has(id)) ?? null;
  out.added = { filled, plan: since(mark, "planSession"), dialog: !!dialog(), made, card: cardOf(made ? ghostOf(made) : null), wires: made ? await linkInto(made) : [], note: noteNow() };
  // a double click on Reviewer's handle: the dialog its first click opened stays for its second, on the backdrop; a click
  // there once it has settled closes it
  await sleep(600);
  const RH = mid(handleOf("reviewer"));
  await drive([{ mouse: { ...RH, clickCount: 1 } }, { mouse: { ...RH, clickCount: 2 } }]);
  await sleep(200);
  const dbl = { dialog: !!dialog(), under: document.elementFromPoint(RH.x, RH.y)?.className.toString() ?? null };
  await sleep(600);
  await drive([{ mouse: { ...RH, clickCount: 1 } }]);
  await sleep(300);
  out.double = { ...dbl, closed: !dialog() };
  // ⌘↵ straight after it opens, a name typed first (the last key long before, so they're no burst's): Add step is off
  // settling, and ⌘↵ makes nothing meanwhile either
  await sleep(1100);
  mark = env.calls.length;
  await drive([{ mouse: { ...RH, clickCount: 1 } }, { key: "q" }, { key: "b" }, { key: "Enter", meta: true }]);
  const earlyKey = { dialog: !!dialog(), name: nameField()?.value ?? null, off: dialog()?.querySelector<HTMLButtonElement>("button.primary.cta")?.disabled ?? null };
  await sleep(300);
  out.earlyKey = { ...earlyKey, plan: since(mark, "planSession").length, open: !!dialog() };
  await drive([{ key: "Escape" }]);
  await sleep(300);
  // Dev server's handle: a terminal, which no step can follow
  await sleep(600);
  mark = env.calls.length;
  await drive([{ mouse: { ...mid(handleOf("dev")), clickCount: 1 } }]);
  await sleep(300);
  out.terminal = { dialog: !!dialog(), note: noteNow(), plan: since(mark, "planSession") };
  // Tester's ⋯ by the keyboard with its Enter held, as the keyboard repeats it: the menu opens, and the repeats run
  // nothing in it, nor ask anything
  const confirm = () => document.querySelector<HTMLElement>(".modal.start-step:not(.mb-ghost)");
  const confirmButton = (label: string) => [...(confirm()?.querySelectorAll<HTMLButtonElement>("button") ?? [])].find((b) => b.textContent === label) ?? null;
  await sleep(600);
  mark = env.calls.length;
  ghostOf(W("tester"))?.querySelector<HTMLElement>("button.ls-more")?.focus();
  const repeats: Asked[] = Array.from({ length: 12 }, (): Asked[] => [{ key: "Enter", hold: "down", repeat: true }, { pause: 35 }]).flat();
  await drive([{ key: "Enter", hold: "down" }, { pause: 350 }, ...repeats, { key: "Enter", hold: "up" }]);
  await sleep(300);
  out.held = { menu: menuNow(), row: document.activeElement?.closest(".mb-ctx") ? (document.activeElement.textContent ?? null) : null, editing: !!document.querySelector(".modal.se-dlg"), confirm: !!confirm(), asked: since(mark, "describeStart").length, start: since(mark, "startPlanned").length };
  await drive([{ key: "Escape" }]);
  // Start now… from its right-click: a confirm saying where it starts, which takes no click straight after it opens
  await sleep(1100);
  mark = env.calls.length;
  await drive([{ mouse: { ...mid(ghostOf(W("tester"))?.querySelector(".lg-line")), clickCount: 1, button: "right" } }]);
  await sleep(300);
  await drive([{ mouse: { ...mid(menuRow("Start now…")), clickCount: 1 } }]);
  const asked = { open: !!confirm(), head: confirm()?.querySelector("h3")?.textContent ?? null, says: confirm()?.querySelector(".sub-h")?.textContent ?? null, off: confirmButton("Start now")?.disabled ?? null };
  await drive([{ mouse: { ...mid(confirmButton("Start now")), clickCount: 1 } }]);
  out.confirm = { ...asked, early: { open: !!confirm(), start: since(mark, "startPlanned").length } };
  // Enter, pressed for it once it has settled: started, a workspace in its card's place
  await sleep(700);
  await drive([{ key: "Enter" }]);
  await sleep(1200);
  out.started = { asked: since(mark, "describeStart"), start: since(mark, "startPlanned"), confirm: !!confirm(), ghost: !!ghostOf(W("tester")), node: !!document.querySelector(`.ls-world .ls-node[data-front="${W("tester")}"]`) };
}

/**
 * A not-started step where steps are listed (W8 follow-up; with ?lsPlanned, the camera away from 5120): Tester's row in
 * the area tree, under 5120 after its workspaces and marked so, and not in the Closed sessions list; a click, a double
 * click and Enter on it, each bringing its card into view and nothing more (no start asked, no focus, nothing selected);
 * its right-click's menu; ⌘K's row for it, picked with Enter, the same; then Start now… from the tree's menu, the confirm
 * W8 asks with, which takes no click straight after it opens, cancelled.
 */
async function stepListAudit(env: WiresAuditEnv, out: Record<string, unknown>): Promise<void> {
  const tester = W("tester");
  const starts = (mark: number) => env.calls.slice(mark).filter((c) => c.fn === "startPlanned" || c.fn === "describeStart").map((c) => c.fn);
  const row = () => document.querySelector<HTMLElement>(`.area-tree .lt-planned[data-sid="${CSS.escape(tester)}"]`);
  const card = () => document.querySelector<HTMLElement>(`.ls-world .ls-ghost[data-front="${CSS.escape(tester)}"]`);
  const inViewNow = () => {
    const v = document.querySelector(".ls-viewport")!.getBoundingClientRect();
    const c = card()?.getBoundingClientRect();
    return !!c && c.left >= v.left && c.right <= v.right && c.top >= v.top && c.bottom <= v.bottom;
  };
  const after = (mark: number, before: boolean) => ({
    before,
    inView: inViewNow(),
    starts: starts(mark),
    focus: !!document.querySelector(".ls-focus"),
    selected: !!document.querySelector(".ls-world .ls-node.sel, .ls-world .ls-node.selected"),
    confirm: !!document.querySelector(".modal.start-step:not(.mb-ghost)"),
  });
  /** The camera away from Tester's card again, by a wheel over the landscape: whether it's out of view now. */
  const away = async () => {
    const v = document.querySelector(".ls-viewport")!.getBoundingClientRect();
    await drive([{ wheel: { x: Math.round(v.left + v.width / 2), y: Math.round(v.top + v.height / 2), dy: -2400 } }]);
    await sleep(500);
    return inViewNow();
  };
  const r = row();
  const areaOf = r?.closest<HTMLElement>(".lt-area");
  const listed = {
    row: r ? [...r.querySelectorAll(".lt-t, .lt-tag")].map((x) => x.textContent) : null,
    area: areaOf?.dataset.area ?? null,
    // after its area's workspaces, the last of its rows
    last: !!r && [...(areaOf?.querySelectorAll(".lt-ws") ?? [])].pop() === r,
    closed: !!document.querySelector(`[data-closed-sid="${CSS.escape(tester)}"]`),
    inView: inViewNow(),
  };
  out.listed = listed;
  if (!r) return;
  // the tree's list scrolls: its last row may start below it, where a click would land on the Closed list's head
  r.scrollIntoView({ block: "nearest" });
  await sleep(100);
  let mark = env.calls.length;
  await drive([{ mouse: { ...mid(r), clickCount: 1 } }]);
  await sleep(500);
  out.clicked = after(mark, listed.inView);
  let before = await away();
  mark = env.calls.length;
  await drive([{ mouse: { ...mid(row()), clickCount: 1 } }, { mouse: { ...mid(row()), clickCount: 2 } }]);
  await sleep(600);
  out.doubled = after(mark, before);
  before = await away();
  mark = env.calls.length;
  row()?.focus();
  await sleep(1100);
  await drive([{ key: "Enter" }]);
  await sleep(500);
  out.entered = after(mark, before);
  // its right-click: its card's menu
  await drive([{ mouse: { ...mid(row()), clickCount: 1, button: "right" } }]);
  await sleep(300);
  out.menu = menuNow();
  await drive([{ key: "Escape" }]);
  await sleep(300);
  // ⌘K: listed apart from the sessions to jump to, and Enter on it (↓ to its row) shows its card
  before = await away();
  mark = env.calls.length;
  await sleep(1100);
  await drive([{ key: "k", meta: true }]);
  await sleep(300);
  const input = document.querySelector<HTMLInputElement>(".palette input");
  if (input) {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set?.call(input, "Tester");
    input.dispatchEvent(new Event("input", { bubbles: true }));
  }
  await sleep(300);
  const groups = [...document.querySelectorAll<HTMLElement>(".palette .results > *")].map((el) => (el.classList.contains("grp") ? `# ${el.textContent}` : el.classList.contains("row") ? `${el.querySelector(".lab")?.textContent} · ${el.querySelector(".state")?.textContent ?? ""}` : null)).filter(Boolean);
  const at = [...document.querySelectorAll<HTMLElement>(".palette .results .row")].findIndex((el) => el.classList.contains("planned"));
  await drive([...Array.from({ length: Math.max(0, at) }, (): Asked => ({ key: "ArrowDown" })), { pause: 200 }]);
  const lit = document.querySelector(".palette .results .row.sel .lab")?.textContent ?? null;
  await drive([{ key: "Enter" }]);
  await sleep(600);
  out.palette = { groups, lit, open: !!document.querySelector(".palette"), ...after(mark, before) };
  // Start now… from the tree's menu: W8's confirm asks first, where it would start, and Esc starts nothing
  mark = env.calls.length;
  await drive([{ mouse: { ...mid(row()), clickCount: 1, button: "right" } }]);
  await sleep(300);
  await drive([{ mouse: { ...mid(menuRow("Start now…")), clickCount: 1 } }]);
  await sleep(300);
  const confirm = document.querySelector<HTMLElement>(".modal.start-step:not(.mb-ghost)");
  const asked = { open: !!confirm, head: confirm?.querySelector("h3")?.textContent ?? null, calls: starts(mark) };
  await sleep(500);
  await drive([{ key: "Escape" }]);
  await sleep(300);
  out.startNow = { ...asked, closed: !document.querySelector(".modal.start-step:not(.mb-ghost)"), starts: starts(mark), card: !!card() };
}

/**
 * ⌘K opened from a terminal just typed in, and a row picked with Enter held that moves the view and places no keyboard
 * (with ?lsPlanned at ?lsCamera=0,0,1: Tester's not-started card from s1's terminal, then Go to s1's area from Builder's):
 * what any terminal got after, whether the one typed in is still on screen, where the keyboard is, and what a key typed
 * then does. Then Enter's repeats alone in ⌘K, as from an Enter held since before it opened: no row picked till a fresh
 * press.
 */
async function paletteKeysAudit(env: WiresAuditEnv, out: Record<string, unknown>): Promise<void> {
  const writes = (mark: number) => env.calls.slice(mark).filter((c) => c.fn === "sessionWrite").map((c) => `${c.args[0]}:${JSON.stringify(c.args[1])}`);
  const onScreen = (el: Element | null) => {
    const v = document.querySelector(".ls-viewport")!.getBoundingClientRect();
    const r = el?.getBoundingClientRect();
    return !!r && r.width > 0 && r.right > v.left && r.left < v.right && r.bottom > v.top && r.top < v.bottom;
  };
  const testerShown = () => onScreen(document.querySelector(`.ls-world .ls-ghost[data-front="${W("tester")}"]`));
  const keyboardAt = () => {
    const a = document.activeElement;
    if (a?.classList.contains("ls-viewport")) return "landscape";
    if (a?.closest(".xterm")) return `terminal:${a.closest<HTMLElement>("[data-front]")?.dataset.front ?? "?"}`;
    if (a?.closest(".palette")) return "palette";
    return a?.tagName ?? "none";
  };
  const query = async (q: string) => {
    await drive([{ key: "k", meta: true }]);
    await sleep(300);
    const input = document.querySelector<HTMLInputElement>(".palette input");
    if (!input) throw new Error("⌘K didn't open the palette");
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set?.call(input, q);
    input.dispatchEvent(new Event("input", { bubbles: true }));
    await sleep(300);
  };
  /** ↓ to the row `pick` finds: its label, lit. */
  const toRow = async (pick: (lab: string, row: HTMLElement) => boolean) => {
    const at = [...document.querySelectorAll<HTMLElement>(".palette .results .row")].findIndex((r) => pick(r.querySelector(".lab")?.textContent ?? "", r));
    if (at < 0) return null;
    await drive([...Array.from({ length: at }, (): Asked => ({ key: "ArrowDown" })), { pause: 200 }]);
    return document.querySelector(".palette .results .row.sel .lab")?.textContent ?? null;
  };
  const held: Asked[] = [{ key: "Enter", hold: "down" }, ...Array.from({ length: 6 }, (): Asked[] => [{ pause: 35 }, { key: "Enter", hold: "down", repeat: true }]).flat(), { key: "Enter", hold: "up" }];
  const pickFrom = async (ws: string, q: string, pick: (lab: string, row: HTMLElement) => boolean) => {
    await drive([{ mouse: { ...mid(node(ws)?.querySelector(".xterm")), clickCount: 1 } }]);
    await sleep(300);
    const typedIn = keyboardAt();
    await drive([{ key: "a" }, { key: "b" }]);
    await sleep(200);
    const mark = env.calls.length;
    await query(q);
    const lit = await toRow(pick);
    await drive(held);
    await sleep(300);
    const after = { keyboard: keyboardAt(), open: !!document.querySelector(".palette") };
    await drive([{ key: "y" }]);
    await sleep(300);
    return { typedIn, lit, ...after, writes: writes(mark), stillShown: onScreen(node(ws)), tester: testerShown(), note: noteNow() };
  };
  out.step = await pickFrom("s1", "Tester", (_l, r) => r.classList.contains("planned"));
  await sleep(1100);
  const area = document.querySelector<HTMLElement>(`.area-tree .lt-ws[data-sid="s1"]`)?.closest<HTMLElement>(".lt-area")?.dataset.area ?? "5101";
  out.goTo = { area, ...(await pickFrom(W("builder"), "Go to", (l) => l.startsWith("Go to") && l.includes(area))) };
  // Enter's repeats alone, then a fresh press
  await sleep(1100);
  await query("Tester");
  const lit = await toRow((_l, r) => r.classList.contains("planned"));
  await drive([...Array.from({ length: 4 }, (): Asked[] => [{ key: "Enter", hold: "down", repeat: true }, { pause: 35 }]).flat(), { key: "Enter", hold: "up" }]);
  await sleep(300);
  const repeats = { lit, open: !!document.querySelector(".palette"), tester: testerShown() };
  await drive([{ key: "Enter" }]);
  await sleep(500);
  out.repeats = { ...repeats, fresh: { open: !!document.querySelector(".palette"), tester: testerShown() } };
}

/** The picker or a wire's settings left open, for a screenshot beside its board (synthetic events: no driver there). */
// ---- W9: pipeline templates (?lsTemplates) ----------------------------------------------------

const picker = () => document.querySelector<HTMLElement>(".modal.tp:not(.tp-save):not(.mb-ghost)");
const saver = () => document.querySelector<HTMLElement>(".modal.tp-save:not(.mb-ghost)");
/** What a template dialog shows: its templates, each step whole with what's said under it, the chain's chips, its foot. */
const tpNow = (el: HTMLElement | null) =>
  el && {
    head: el.querySelector(".tp-head")?.textContent ?? null,
    template: el.querySelector(".tp-template .mb-select-val")?.textContent ?? null,
    refused: [...el.querySelectorAll<HTMLElement>("[data-refused]")].map((r) => r.textContent?.replace(/\s+/g, " ").trim() ?? ""),
    empty: el.querySelector('[data-empty="templates"]')?.textContent ?? null,
    steps: [...el.querySelectorAll<HTMLElement>(".tp-step")].map((s) => {
      // a folded step (Pipeline from a ticket…) shows no prompt until it's unfolded
      const ta = s.querySelector<HTMLTextAreaElement>(":scope > textarea");
      // shown whole: nothing of it scrolled out of sight, and none of it cut
      const whole = (t: HTMLTextAreaElement) => t.scrollHeight <= t.clientHeight + 1 && getComputedStyle(t).overflowY !== "scroll";
      return {
        name: s.querySelector<HTMLInputElement>("input.tp-name")?.value ?? s.querySelector(".tp-name")?.textContent ?? null,
        agent: s.querySelector(".tp-agent .mb-select-val")?.textContent ?? s.querySelector(".tp-fixed")?.textContent ?? null,
        effort: s.querySelector(".tp-effort .mb-select-val")?.textContent ?? null,
        prompt: ta?.value ?? null,
        whole: ta ? whole(ta) : null,
        flags: [...s.querySelectorAll<HTMLElement>("[data-flag]")].map((f) => `${f.dataset.flag}: ${f.textContent?.replace(/\s+/g, " ").trim()}`),
        flows: [...s.querySelectorAll<HTMLElement>(".tp-flow")].map((f) => {
          const t = f.querySelector("textarea")!;
          return { wire: Number(f.dataset.wire), says: f.querySelector(".tp-line")?.textContent?.trim() ?? null, text: t.value, whole: whole(t), files: [...f.querySelectorAll(".tp-file")].map((x) => x.firstChild?.textContent ?? "") };
        }),
      };
    }),
    boxes: [...el.querySelectorAll<HTMLElement>(".tp-box")].map((b) => b.textContent),
    chips: [...el.querySelectorAll<HTMLElement>(".tp-chip")].map((c) => c.textContent),
    notes: [...el.querySelectorAll<HTMLElement>("[data-note]")].map((n) => n.textContent),
    foot: el.querySelector(".tp-where")?.textContent ?? null,
    act: ((b) => b && { off: b.disabled, title: b.title || null })(el.querySelector<HTMLButtonElement>("button[data-act]")),
    error: el.querySelector('[role="alert"]')?.textContent ?? null,
    keyboard: el.contains(document.activeElement),
  };
/**
 * An empty spot of the landscape in view, outside every area: where a right-click's New workspace rows make what's loose.
 * From the view's foot up (the zoom and the minimap sit under the view, in the status pill's strip).
 */
const spaceUnder = (): Pt => {
  const v = document.querySelector<HTMLElement>(".ls-viewport")!.getBoundingClientRect();
  const areas = [...document.querySelectorAll<HTMLElement>(".ls-world .ls-area, .ls-world .ls-area-pill")].map((a) => a.getBoundingClientRect());
  for (let y = v.bottom - 30; y > v.top + 40; y -= 24)
    for (let x = v.left + 40; x < v.right - 200; x += 24) {
      const el = document.elementFromPoint(x, y);
      if (areas.some((a) => x >= a.left - 8 && x <= a.right + 8 && y >= a.top - 8 && y <= a.bottom + 8)) continue;
      if (el && (el.classList.contains("ls-viewport") || el.classList.contains("ls-world"))) return { x: Math.round(x), y: Math.round(y) };
    }
  throw new Error("no empty spot of the landscape is in view");
};
/**
 * W9/W17 follow-ups in the picker (?lsTemplates&lsLayOutLeaves=1; the preview reads no model catalog): that the models
 * can't be read, said beside the steps, Try again reading them again, and a step's model still a choice; No repo chosen,
 * what that keeps from Lay out said under Repo; then #5115 (a new area) laid out, refused with a step main couldn't take
 * back: the area made for it kept, with that step's card in it.
 */
async function templateNotesAudit(env: WiresAuditEnv, out: Record<string, unknown>): Promise<void> {
  const count = (mark: number, fn: string) => env.calls.slice(mark).filter((c) => c.fn === fn).length;
  const flag = (f: string) => {
    const el = picker()?.querySelector(`[data-flag="${f}"]`);
    return (el?.querySelector(".grow") ?? el)?.textContent?.replace(/\s+/g, " ").trim() ?? null;
  };
  let mark = env.calls.length;
  await openPicker(spaceUnder());
  await sleep(800);
  const models = { said: flag("models"), reads: count(mark, "modelCatalog") };
  // Try again, then pressed again while main answers (?lsModelsMs): busy, and one read
  mark = env.calls.length;
  const retry = () => picker()?.querySelector<HTMLButtonElement>('[data-flag="models"] button') ?? null;
  const at = mid(retry());
  await drive([{ mouse: { ...at, clickCount: 1 } }]);
  const b = retry();
  const busy = { off: b?.disabled ?? null, says: b?.textContent ?? null, busy: b?.getAttribute("aria-busy") ?? null };
  await drive([{ mouse: { ...at, clickCount: 1 } }]);
  await sleep(Number(new URLSearchParams(location.search).get("lsModelsMs") ?? 0) + 400);
  const again = { said: flag("models"), reads: count(mark, "modelCatalog"), busy, after: { off: retry()?.disabled ?? null, says: retry()?.textContent ?? null } };
  // the first step's model: still a choice of the default (and its own, had it one)
  const model = picker()!.querySelector<HTMLButtonElement>(".tp-step .tp-model");
  await drive([{ mouse: { ...mid(model), clickCount: 1 } }]);
  await sleep(250);
  const options = [...document.querySelectorAll<HTMLElement>(".mb-opt .mb-opt-label")].map((o) => o.textContent);
  await drive([{ key: "Escape" }]);
  await sleep(250);
  out.models = { ...models, again, off: model?.disabled ?? null, options, open: !!picker() };
  // No repo: its want said under Repo, as on Lay out
  const repoWas = picker()?.querySelector(".tp-repo .mb-select-val")?.textContent ?? null;
  await choose(".tp-repo", "No repo");
  const noRepo = { said: flag("repo"), act: tpNow(picker())?.act ?? null };
  await choose(".tp-repo", repoWas ?? "backoffice");
  out.repo = { was: repoWas, noRepo, back: { said: flag("repo"), act: tpNow(picker())?.act ?? null } };
  // #5115, a new area, laid out and refused with a step left (main makes the area, and keeps it for that step): what's
  // said, the area, and where the step left is drawn
  await tick("5115");
  await sleep(700);
  const area5115 = () => !!document.querySelector('.ls-world [data-area="5115"]');
  mark = env.calls.length;
  await drive([{ mouse: { ...mid(picker()!.querySelector("button[data-act]")), clickCount: 1 } }]);
  await sleep(1500);
  const cards = [...document.querySelectorAll<HTMLElement>(".ls-world .ls-ghost.planned")].map((g) => ({ title: g.querySelector(".lg-name .lg-title, .lg-name")?.firstChild?.textContent ?? null, area: g.dataset.area ?? null }));
  out.left = { calls: count(mark, "templatesLayOut"), open: !!picker(), error: tpNow(picker())?.error ?? null, area: area5115(), cards };
}

/** Pipeline from a ticket…, from a right-click at `at`, as a person picks it. */
async function openPicker(at: Pt): Promise<void> {
  await drive([{ mouse: { ...at, clickCount: 1, button: "right" } }]);
  await sleep(300);
  await drive([{ mouse: { ...mid(menuRow("Pipeline from a ticket…")), clickCount: 1 } }]);
  await sleep(150);
}
/** Choose `label` in the template dialog's dropdown `sel` (a Select), as a person does: open it, click the row. */
async function choose(sel: string, label: string): Promise<void> {
  if (!picker()) throw new Error(`the template dialog closed before “${label}” could be chosen in ${sel}`);
  await drive([{ mouse: { ...mid(picker()!.querySelector(sel)), clickCount: 1 } }]);
  await sleep(250);
  const row = [...document.querySelectorAll<HTMLElement>(".mb-opt")].find((o) => o.querySelector(".mb-opt-label")?.textContent?.includes(label));
  if (!row) throw new Error(`${sel} offered no “${label}”: ${[...document.querySelectorAll(".mb-opt .mb-opt-label")].map((o) => o.textContent).join(" | ") || "it didn't open"}`);
  row.scrollIntoView({ block: "nearest" });
  await drive([{ mouse: { ...mid(row), clickCount: 1 } }]);
  await sleep(250);
}
/** The picker's template dropdown opened as a person opens it and read, then closed: each choice, the chosen one marked. */
async function templateItems(): Promise<{ t: string | null; s: string | null; sel: boolean }[]> {
  const at = mid(picker()!.querySelector(".tp-template"));
  await drive([{ mouse: { ...at, clickCount: 1 } }]);
  await sleep(250);
  if (!document.querySelector(".mb-listbox")) {
    const hit = document.elementFromPoint(at.x, at.y);
    throw new Error(`the template dropdown didn't open: the click at ${at.x},${at.y} landed on ${hit?.tagName}.${hit?.className}`);
  }
  const items = [...document.querySelectorAll<HTMLElement>(".mb-listbox .mb-opt")].map((o) => ({
    t: o.querySelector(".mb-opt-label")?.textContent?.replace(/^✓/, "") ?? null,
    s: o.querySelector(".mb-opt-desc")?.textContent ?? null,
    sel: o.getAttribute("aria-selected") === "true",
  }));
  await drive([{ key: "Escape" }]);
  await sleep(250);
  return items;
}
/** Ticket `id` ticked in the picker's list, as a person ticks it. */
async function tick(id: string): Promise<void> {
  const row = picker()!.querySelector<HTMLElement>(`.tp-tk[data-ticket="${id}"] .tp-tk-pick`);
  row?.scrollIntoView({ block: "nearest" });
  await drive([{ mouse: { ...mid(row), clickCount: 1 } }]);
  await sleep(250);
}
/** Every folded step of the picker unfolded, so its prompt and what's sent into it show. */
async function unfoldSteps(): Promise<void> {
  for (const b of [...(picker()?.querySelectorAll<HTMLElement>(".tp-step.shut .tp-fold") ?? [])]) {
    b.click();
    await sleep(100);
  }
  await sleep(200);
}
const lineButton = (el: HTMLElement, flag: string) => el.querySelector<HTMLButtonElement>(`[data-flag="${flag}"] button`);

/**
 * W9's Save as template and picker, with the real mouse and keys (?lsTemplates): each dialog opened over Builder's
 * terminal while it has the keyboard, Esc leaving it off the terminal; Save as template from the fixture's wired
 * Builder's right-click, and the save; the picker opened from a right-click,
 * an early click and key let go, each template's steps whole with what's said under them (a terminal's command, an
 * automatic gate and Make it ask, `{ticket}`), the saved one offered; a held ⌘↵ whose lay-out is refused
 * (?lsLayOutFails=1: said, its area taken back) trying once, then Lay out made and its steps tidied along their wires;
 * the saved one laid out as it was saved; and a ticket whose area is a team room's, every gate laid out asking.
 */
async function templateAudit(env: WiresAuditEnv, out: Record<string, unknown>): Promise<void> {
  const since = (mark: number, fn: string) => env.calls.slice(mark).filter((c) => c.fn === fn).map((c) => c.args);
  const links = async () => ((await window.mb.wiresGet()) as { book?: { links: Record<string, Wire> } }).book?.links ?? {};
  const builder = () => node(W("builder"));
  const termKeys = async () => {
    await drive([{ mouse: { ...mid(builder()?.querySelector(".ls-term")), clickCount: 1 } }]);
    await sleep(1100);
  };
  /**
   * A menu opened over Builder's terminal while it has the keyboard, by an event that moves no focus (as a menu key
   * would), and its row `label` picked: the menu hands the keyboard back to the terminal as the dialog opens, so the
   * dialog's Esc is what decides where it goes. `at`: where the menu opens (Builder's head, or the empty canvas).
   */
  const overTerminal = async (at: Pt, label: string, dialog: () => HTMLElement | null) => {
    await termKeys();
    const before = keysAt();
    document.elementFromPoint(at.x, at.y)!.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: at.x, clientY: at.y, button: 2 }));
    await sleep(300);
    menuRow(label)?.click();
    await sleep(800);
    const open = !!dialog();
    await drive([{ key: "Escape" }]);
    await sleep(300);
    return { before, open, closed: !dialog(), keys: keysAt() };
  };
  const head = () => mid(builder()?.querySelector(".ls-head .ls-spacer") ?? builder()?.querySelector(".ls-head"));
  // the picker and Save as template, each opened over Builder's terminal: Esc gives the keyboard to the landscape
  out.overTerminal = { picker: await overTerminal(spaceUnder(), "Pipeline from a ticket…", picker), save: await overTerminal(head(), "Save as template…", saver) };
  // Save as template from Builder's right-click, as a person opens it: the chain whole, closed by Esc
  const rightClickBuilder = async () => {
    await drive([{ mouse: { ...head(), clickCount: 1, button: "right" } }]);
    await sleep(300);
    const row = menuRow("Save as template…");
    const offered = { row: !!row, off: row?.disabled ?? null };
    if (row) await drive([{ mouse: { ...mid(row), clickCount: 1 } }]);
    await sleep(500);
    return offered;
  };
  await termKeys();
  const before = keysAt();
  let mark = env.calls.length;
  const menu = await rightClickBuilder();
  const draft = tpNow(saver());
  await sleep(700);
  await drive([{ key: "Escape" }]);
  await sleep(300);
  out.saveEsc = { before, menu, drafts: since(mark, "templatesDraft"), draft, closed: !saver(), keys: keysAt() };
  await sleep(600);
  await rightClickBuilder();
  await sleep(700);
  mark = env.calls.length;
  // the first step renamed: a triple click selects its name (no ⌘A in the driver), then it's typed over
  const stepAt = mid(saver()?.querySelector(".tp-step input.tp-name"));
  await drive([{ mouse: { ...stepAt, clickCount: 1 } }, { mouse: { ...stepAt, clickCount: 2 } }, { mouse: { ...stepAt, clickCount: 3 } }, { pause: 200 }, ..."Shaper".split("").map((key) => ({ key })), { pause: 300 }]);
  const saving = tpNow(saver());
  // its name the same way
  const nameAt = mid(saver()?.querySelector("input.tp-name-in"));
  await drive([{ mouse: { ...nameAt, clickCount: 1 } }, { mouse: { ...nameAt, clickCount: 2 } }, { mouse: { ...nameAt, clickCount: 3 } }, { pause: 200 }, ..."Donor export".split("").map((key) => ({ key })), { pause: 300 }]);
  await drive([{ mouse: { ...mid(saver()?.querySelector("button[data-act]")), clickCount: 1 } }]);
  await sleep(600);
  const saved = since(mark, "templatesSave");
  out.saved = {
    calls: saved.map((a) => [a[0], ((a[1] as { steps?: { name: string }[] }).steps ?? []).map((s) => s.name)]),
    // what each wire carries as it was shown, and as it was saved
    shownFlows: saving?.steps.flatMap((x) => x.flows.map((f) => [f.wire, f.text, f.files])) ?? null,
    savedFlows: ((saved[0]?.[1] as { wires?: { template?: string; files?: string[] }[] } | undefined)?.wires ?? []).map((w, j) => [j, w.template ?? null, w.files ?? []]),
    closed: !saver(),
    note: noteNow(),
    keys: keysAt(),
  };
  // the picker opened once, settled, to learn where its template dropdown is (the dialog opens centred, so it's there again)
  await sleep(600);
  await openPicker(spaceUnder());
  await sleep(700);
  const quickAt = mid(picker()!.querySelector(".tp-template"));
  await drive([{ key: "Escape" }]);
  await sleep(400);
  // then opened by a double click on its menu row, a click on its template dropdown and ⌘↵ straight after: the second
  // click, the early click and the key take nothing
  mark = env.calls.length;
  await drive([{ mouse: { ...spaceUnder(), clickCount: 1, button: "right" } }]);
  await sleep(300);
  const row = mid(menuRow("Pipeline from a ticket…"));
  await drive([{ mouse: { ...row, clickCount: 1 } }, { mouse: { ...row, clickCount: 2 } }, { pause: 120 }, { mouse: { ...quickAt, clickCount: 1 } }, { key: "Enter", meta: true }]);
  const opened = tpNow(picker());
  out.early = { opened, listOpen: !!document.querySelector(".mb-listbox"), layOuts: since(mark, "templatesLayOut").length, open: !!picker() };
  await sleep(700);
  // its steps folded as it opens, then unfolded to read whole
  const folded = [...(picker()?.querySelectorAll<HTMLElement>(".tp-step") ?? [])].map((s) => s.classList.contains("shut"));
  await unfoldSteps();
  out.shown = { ...tpNow(picker()), folded, items: await templateItems() };
  // Quick fix, saved by a newer version: its long prompt whole
  await choose(".tp-template", "Quick fix");
  const quickAct = tpNow(picker())?.act ?? null;
  await unfoldSteps();
  out.quick = { ...tpNow(picker()), act: quickAct, unknown: picker()?.querySelector('[data-flag="unknown"]')?.textContent ?? null };
  // back to Build, review, test: Make it ask takes the automatic gate off, and choosing it again puts it back
  await choose(".tp-template", "Build, review, test");
  await sleep(300);
  await unfoldSteps();
  lineButton(picker()!, "automatic")?.scrollIntoView({ block: "nearest" });
  await drive([{ mouse: { ...mid(lineButton(picker()!, "automatic")), clickCount: 1 } }]);
  await sleep(200);
  const asked = tpNow(picker());
  await choose(".tp-template", "Quick fix");
  await choose(".tp-template", "Build, review, test");
  await sleep(300);
  await unfoldSteps();
  out.makeAsk = { asked, again: tpNow(picker()) };
  // what Reviewer sends Tester, edited: it's laid out as it's shown
  const flow = picker()!.querySelector<HTMLTextAreaElement>('.tp-step[data-step="s3"] .tp-flow textarea');
  flow?.scrollIntoView({ block: "nearest" });
  await drive([{ mouse: { ...mid(flow), clickCount: 1 } }, { pause: 200 }, ..." Be brief".split("").map((key) => ({ key }))]);
  await sleep(200);
  // what Reviewer sends back to Builder, emptied (a space typed over it): it sends the default, and says so
  const back = picker()!.querySelector<HTMLTextAreaElement>('.tp-step[data-step="s1"] .tp-flow textarea');
  back?.scrollIntoView({ block: "nearest" });
  const backAt = mid(back);
  await drive([{ mouse: { ...backAt, clickCount: 1 } }, { mouse: { ...backAt, clickCount: 2 } }, { mouse: { ...backAt, clickCount: 3 } }, { pause: 200 }, { key: " " }, { pause: 200 }]);
  out.emptied = { text: back?.value ?? null, hint: picker()?.querySelector('.tp-step[data-step="s1"] [data-flow-default]')?.textContent ?? null };
  // its ticket: #5115, whose area is new; then ⌘↵ held down, as the keyboard repeats it, the first lay-out refused
  // (?lsLayOutFails=1): said, its area taken back, and the repeats after it lay nothing out
  await tick("5115");
  out.ticketed = tpNow(picker());
  await sleep(700);
  mark = env.calls.length;
  const area5115 = () => !!document.querySelector('.ls-world [data-area="5115"]');
  const repeats: Asked[] = Array.from({ length: 6 }, (): Asked[] => [{ key: "Enter", meta: true, repeat: true }, { pause: 60 }]).flat();
  await drive([{ pause: 400 }, { key: "Enter", meta: true, hold: "down" }, { pause: 600 }, ...repeats, { key: "Enter", meta: true, hold: "up" }]);
  await sleep(600);
  out.refused = { calls: since(mark, "templatesLayOut").length, open: !!picker(), error: tpNow(picker())?.error ?? null, area: area5115() };
  // ⌘↵ again, pressed for it: laid out once, as it's shown
  await sleep(300);
  const shownNow = tpNow(picker());
  mark = env.calls.length;
  const linksAt = new Set(Object.keys(await links()));
  await drive([{ key: "Enter", meta: true }]);
  await sleep(3500);
  const lay = since(mark, "templatesLayOut");
  const fresh = Object.entries(await links()).filter(([id]) => !linksAt.has(id)).map(([, w]) => w);
  const sent = (lay[0]?.[0] ?? null) as { area?: string; ticketId?: string; template?: { steps: { name: string; prompt: string; effort?: string }[]; wires: { gate?: string; template?: string; files?: string[] }[] } } | null;
  // the steps it made, by the wires it made (their names are the fixture's own too)
  const madeIds = [...new Set(fresh.flatMap((w) => [w.from, w.to]))];
  const madeNamed = (title: string) => madeIds.find((id) => node(id)?.querySelector(".lg-name, .ls-title, .ls-card-title")?.textContent?.startsWith(title)) ?? null;
  const ids = { builder: madeNamed("Builder"), reviewer: madeNamed("Reviewer"), tester: madeNamed("Tester"), dev: madeNamed("Dev server") };
  out.laidOut = {
    calls: lay.length,
    sent: sent && { area: sent.area, ticketId: sent.ticketId, prompts: sent.template?.steps.map((s) => s.prompt), efforts: sent.template?.steps.map((s) => s.effort ?? null), gates: sent.template?.wires.map((w) => w.gate ?? null) },
    shownFlows: shownNow?.steps.flatMap((x) => x.flows.map((f) => [f.wire, f.text, f.files])) ?? null,
    sentFlows: (sent?.template?.wires ?? []).map((w, j) => [j, w.template ?? null, w.files ?? []]),
    shownEfforts: shownNow?.steps.map((x) => x.effort) ?? null,
    open: !!picker(),
    planned: Object.values(ids).filter((id) => id && node(id)?.classList.contains("planned")).length,
    boxes: Object.fromEntries(Object.entries(ids).map(([k, id]) => [k, id ? box(node(id)) : null])),
    wires: fresh.map((w) => `${w.type}:${w.gate ?? ""}`).sort(),
    note: noteNow(),
  };
  // the picker again: the saved one offered, and laid out (no ticket) as it was saved
  const layOutHere = async (pick: string, ticket: string | null) => {
    await sleep(600);
    await openPicker(spaceUnder());
    await sleep(700);
    const shown = tpNow(picker());
    await choose(".tp-template", pick);
    const act = tpNow(picker())?.act ?? null;
    if (ticket) await tick(ticket.replace(/^#/, ""));
    const chosen = { ...tpNow(picker()), act };
    await sleep(700);
    const m = env.calls.length;
    const at = new Set(Object.keys(await links()));
    await drive([{ mouse: { ...mid(picker()!.querySelector("button[data-act]")), clickCount: 1 } }]);
    await sleep(3500);
    const made = Object.entries(await links()).filter(([id]) => !at.has(id)).map(([, w]) => w);
    const steps = [...new Set(made.flatMap((w) => [w.from, w.to]))].map((id) => node(id)?.querySelector(".lg-name, .ls-title, .ls-card-title")?.textContent ?? id);
    return { shown, chosen, laid: { calls: since(m, "templatesLayOut").length, steps, wires: made.map((w) => `${w.type}:${w.gate ?? ""}`).sort(), open: !!picker(), error: tpNow(picker())?.error ?? null, note: noteNow() } };
  };
  out.roundTrip = await layOutHere("Donor export", null);
  // and Build, review, test for a ticket whose area is a team room's: its automatic gate is laid out asking
  out.room = await layOutHere("Build, review, test", "#5110");
}

/** ?lsTemplates=broken: the picker says the saved templates can't be read, and sets them aside (its confirm answered yes). */
async function brokenAudit(env: WiresAuditEnv, out: Record<string, unknown>): Promise<void> {
  const asked: string[] = [];
  window.confirm = (m?: string) => (asked.push(String(m)), true);
  const mark = env.calls.length;
  await openPicker(spaceUnder());
  await sleep(700);
  const before = { broken: picker()?.querySelector("[data-broken]")?.textContent ?? null, act: tpNow(picker())?.act ?? null };
  await drive([{ mouse: { ...mid(picker()?.querySelector("[data-broken] button")), clickCount: 1 } }]);
  await sleep(500);
  out.broken = {
    before,
    asked,
    calls: env.calls.slice(mark).filter((c) => c.fn === "templatesSetAside").length,
    after: { broken: !!picker()?.querySelector("[data-broken]"), aside: picker()?.querySelector("[data-aside]")?.textContent ?? null, empty: picker()?.querySelector('[data-empty="templates"]')?.textContent ?? null },
  };
}

async function showAudit(part: string): Promise<void> {
  if (part === "tpick" || part === "tpickroom") {
    // the template picker, opened from a right-click under 5120 (synthetic events), its ticket chosen
    const at = spaceUnder();
    document.querySelector(".ls-viewport")!.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: at.x, clientY: at.y, button: 2 }));
    await sleep(300);
    menuRow("Pipeline from a ticket…")?.click();
    await sleep(800);
    picker()?.querySelector<HTMLElement>(`.tp-tk[data-ticket="${part === "tpick" ? "5115" : "5110"}"] .tp-tk-pick`)?.click();
    return;
  }
  if (part === "tsave") {
    const head = node(W("builder"))?.querySelector(".ls-head") ?? node(W("builder"));
    const at = mid(head);
    head!.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: at.x, clientY: at.y, button: 2 }));
    await sleep(300);
    menuRow("Save as template…")?.click();
    return;
  }
  if (part === "pop") {
    // the send popover of ?pop=<wire> (wb- left off), opened by a click on its dot; &popConfirm asks Mark merged…
    const q = new URLSearchParams(location.search);
    const at = dotMid(W(q.get("pop") ?? "loop"));
    const init = { bubbles: true, cancelable: true, pointerId: 41, button: 0, buttons: 1, clientX: at.x, clientY: at.y };
    document.elementFromPoint(at.x, at.y)?.dispatchEvent(new PointerEvent("pointerdown", init));
    window.dispatchEvent(new PointerEvent("pointerup", { ...init, buttons: 0 }));
    if (!q.has("popConfirm")) return;
    await sleep(600);
    popButton("Mark merged…")?.click();
    return;
  }
  if (part === "pick") {
    const h = handleOf("shape")!;
    h.style.opacity = "1";
    await dragWireBy(mid(h), mid(node(W("tester"))), h);
    return;
  }
  const at = wireMid(W("held"));
  document.querySelector(".ls-viewport")!.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: at.x, clientY: at.y, button: 2 }));
  await sleep(300);
  menuRow("Settings…")?.click();
}

export function runWiresAudit(env: WiresAuditEnv, part: string): void {
  const report = (out: unknown) => {
    const tag = document.createElement("script");
    tag.type = "application/json";
    tag.id = "mb-landscape-wires-audit";
    tag.textContent = JSON.stringify(out);
    document.body.appendChild(tag);
  };
  env.waitFor(`.ls-wires g.ls-wire`, async () => {
    const out: Record<string, unknown> = { part };
    try {
      // the screenshots' parts open theirs at once: a screenshot is taken a few seconds of virtual time in
      const shot = part === "pick" || part === "settings" || part === "pop" || part === "tpick" || part === "tpickroom" || part === "tsave";
      await sleep(shot ? 300 : 1200);
      out.zoom = zoomNow();
      if (shot) {
        await showAudit(part);
        out.shown = { picker: pickerNow(), settings: !!document.querySelector(".wr-pop:not(.mb-ghost)"), pop: popNow(), note: noteNow() };
      }
      if (part === "make") await makeAudit(env, out);
      else if (part === "keys") await keysAudit(env, out);
      else if (part === "menus") await menusAudit(env, out);
      else if (part === "fresh") await freshAudit(env, out);
      else if (part === "double") await doubleAudit(env, out);
      else if (part === "guards") await guardsAudit(env, out);
      else if (part === "lost") await lostAudit(env, out);
      else if (part === "step") await stepAudit(env, out);
      else if (part === "steplist") await stepListAudit(env, out);
      else if (part === "palettekeys") await paletteKeysAudit(env, out);
      else if (part === "template") await templateAudit(env, out);
      else if (part === "tplnotes") await templateNotesAudit(env, out);
      else if (part === "tbroken") await brokenAudit(env, out);
      // which of 5120's workspaces carry a handle at this zoom: those big enough on screen for one
      else if (part === "handles") out.handles = ["shape", "builder", "reviewer", "dev", "tester", "fixtures"].filter((k) => !!handleOf(k));
      else if (part === "send") await sendAudit(env, out);
      else if (part === "dbl") await dblAudit(env, out);
      else if (part === "gatekeys") await gateKeysAudit(env, out);
      else if (part === "gates") await gatesAudit(env, out);
      else if (part === "refocus") await refocusAudit(env, out);
      else if (part === "limitkeys") await limitKeysAudit(env, out);
      else if (part === "shift") await shiftAudit(env, out);
      else if (part === "costrepeat") await costRepeatAudit(env, out);
      else if (part === "costlost") await costLostAudit(env, out);
      else if (part === "closeother") await closeOtherAudit(env, out);
      else if (part === "grow") await growAudit(out);
      else if (part === "heldpop") {
        await clickAt(dotMid(W("held")));
        await sleep(700);
        out.heldpop = popNow();
      }
      const boxes = () => Object.fromEntries(["shape", "builder", "reviewer", "dev", "tester", "fixtures", "spike"].map((k) => [k, box(node(W(k)))]));
      if (part === "near" || part === "far") {
        out.wires = wiresNow();
        out.boxes = boxes();
        out.docsTab = box(document.querySelector(`.ls-world .ls-tab[data-sid="${W("docs")}"]`));
        // the layer: after the areas, before every ghost and workspace
        const kids = [...world().children];
        const at = (sel: string) => kids.findIndex((k) => k.matches(sel));
        const areas = kids.flatMap((k, i) => (k.matches(".ls-area, .ls-area-pill") ? [i] : []));
        out.order = { svg: at(".ls-wires"), labels: at(".ls-wire-labels"), dots: at(".ls-wire-dots"), lastArea: Math.max(...areas), firstGhost: at(".ls-ghost"), firstNode: at(".ls-node") };
        out.events = [getComputedStyle(document.querySelector(".ls-wires")!).pointerEvents, getComputedStyle(document.querySelector(".ls-wire-labels")!).pointerEvents];
        out.layers = [".ls-wires", ".ls-wire-labels", ".ls-wire-dots"].map((s) => getComputedStyle(document.querySelector(s)!).zIndex);
        out.dotEvents = [...document.querySelectorAll(".ls-wire-dots circle.dot")].map((c) => getComputedStyle(c).pointerEvents);
        // the mid labels and dots drawn, on screen: side-by-side wires' labels kept off one another and the dots
        const drawn = (el: Element) => getComputedStyle(el).display !== "none" && getComputedStyle(el).visibility !== "hidden" && el.getBoundingClientRect().width > 0;
        out.labelBoxes = [...document.querySelectorAll<HTMLElement>(".ls-wire-labels .ls-wire-label[data-wire]")].filter(drawn).map((el) => ({ id: el.dataset.wire, hang: el.dataset.hang ?? null, box: box(el) }));
        out.dotBoxes = [...document.querySelectorAll<SVGElement>(".ls-wire-dots circle.dot")].filter(drawn).map((c) => ({ id: c.dataset.wire, box: box(c) }));
        // the blocked label's ground: how much of the theme's red is mixed into the app's background (Inbox.dc.html's ~5%)
        const probe = (v: string) => {
          const el = document.createElement("i");
          el.style.color = `var(${v})`;
          document.body.appendChild(el);
          const c = getComputedStyle(el).color;
          el.remove();
          return rgbOf(c);
        };
        const held = document.querySelector<HTMLElement>(`.ls-wire-labels .ls-wire-label[data-wire="${W("held")}"]`);
        out.blockedMix = held ? mixOf(rgbOf(getComputedStyle(held).backgroundColor), probe("--red"), probe("--bg-app")) : null;
      } else if (part === "area") {
        // 5120 dragged by its name zoomed out to cards: the wires follow its workspaces, and stay where they are among the world's
        const name = document.querySelector<HTMLElement>(`.ls-world .ls-area[data-area="5120"] .ls-area-title .n`);
        if (!name) throw new Error("5120 has no name to drag");
        const r = name.getBoundingClientRect();
        const p = { x: r.left + r.width / 2, y: r.top + r.height / 2 };
        const init = { bubbles: true, cancelable: true, pointerId: 22, button: 0, buttons: 1 };
        const lifted = () => [getComputedStyle(document.querySelector(".ls-wires")!).zIndex, getComputedStyle(document.querySelector(".ls-wire-labels")!).zIndex];
        out.before = { lifted: lifted(), builder: box(node(W("builder"))), sent: endsOf(W("sent")) };
        name.dispatchEvent(new PointerEvent("pointerdown", { ...init, clientX: p.x, clientY: p.y }));
        for (let i = 1; i <= 6; i++) {
          window.dispatchEvent(new PointerEvent("pointermove", { ...init, clientX: p.x + i * 6, clientY: p.y + i * 4 }));
          await sleep(30);
        }
        out.during = { lifted: lifted(), builder: box(node(W("builder"))), sent: endsOf(W("sent")) };
        window.dispatchEvent(new PointerEvent("pointerup", { ...init, buttons: 0, clientX: p.x + 36, clientY: p.y + 24 }));
        await sleep(1200);
        out.after = { lifted: lifted(), builder: box(node(W("builder"))), sent: endsOf(W("sent")) };
      } else if (part === "tidy") {
        // 5120 tidied from its toolbar (W10): along its wires, said in the note
        const tidy = document.querySelector<HTMLButtonElement>(`.ls-world .ls-area[data-area="${WIRE_AREA}"] .ls-area-tools button[data-act="tidy"]`);
        if (!tidy) throw new Error("5120 has no Tidy");
        tidy.click();
        await sleep(600);
        out.said = document.querySelector(".ls-note")?.textContent ?? null;
        out.boxes = boxes();
        out.wires = wiresNow();
      } else if (part === "pill") {
        out.wires = wiresNow();
        out.pill = box(document.querySelector(`.ls-world .ls-area-pill[data-area="5102"]`));
      } else if (part === "under") {
        out.under = underNow();
      } else if (part === "collapse") {
        // 5102 collapsed from its toolbar: the wire to Pathways read as soon as its pill is in the page (a mutation's
        // callback, after the render's layout effects and before any frame), and again once things have settled
        const button = document.querySelector<HTMLButtonElement>(`.ls-world .ls-area[data-area="5102"] .ls-area-tools button[data-act="collapse"]`);
        if (!button) throw new Error("5102 has no Collapse");
        const pillEl = () => document.querySelector(`.ls-world .ls-area-pill[data-area="5102"]`);
        const first = new Promise<unknown>((done) => {
          const mo = new MutationObserver(() => {
            if (!pillEl()) return;
            mo.disconnect();
            done({ pill: box(pillEl()), ends: endsOf(W("pill")) });
          });
          mo.observe(world(), { childList: true, subtree: true });
        });
        button.click();
        out.first = await first;
        await sleep(800);
        out.settled = { pill: box(pillEl()), ends: endsOf(W("pill")) };
      } else if (part === "dotover") {
        // Dev server dragged by its header, as a person would, and held where its ⋯ lies on Reviewer → Builder's gate dot
        // (the wire's middle): where the dot went and what's on top at the ⋯; then Esc, and a click on the dot. Let go
        // there, it would be pushed off its neighbours, which a held drag isn't.
        const loop = W("loop");
        const more = () => [...(node(W("dev"))?.querySelectorAll<HTMLElement>(".ls-head button") ?? [])].pop() ?? null;
        const head = node(W("dev"))?.querySelector<HTMLElement>(".ls-head .ls-spacer") ?? node(W("dev"))?.querySelector<HTMLElement>(".ls-head");
        if (!head || !more()) throw new Error("Dev server has no header or ⋯ to drag by");
        // the wire's own middle (its curve at t = ½: "M from C c1 c2 to"), where its dot is when that's clear
        const path = () => document.querySelector<SVGPathElement>(`.ls-wires g[data-wire="${loop}"] path.line`)!;
        const middle = () => {
          const [x0, y0, x1, y1, x2, y2, x3, y3] = (path().getAttribute("d")?.match(/-?\d+(\.\d+)?(e-?\d+)?/g) ?? []).map(Number);
          const p = new DOMPoint((x0 + 3 * x1 + 3 * x2 + x3) / 8, (y0 + 3 * y1 + 3 * y2 + y3) / 8).matrixTransform(path().getScreenCTM()!);
          return { x: Math.round(p.x), y: Math.round(p.y) };
        };
        const dotEl = () => document.querySelector<SVGElement>(`.ls-wire-dots circle.dot[data-wire="${loop}"]`);
        const was = middle();
        const before = { dotAtMiddle: Math.hypot(dotMid(loop).x - was.x, dotMid(loop).y - was.y) < 1.5, fit: dotEl()?.dataset.fit ?? null };
        const m = mid(more());
        const h = mid(head);
        const to = { x: h.x + was.x - m.x, y: h.y + was.y - m.y };
        await drive([{ move: h }, { drag: { x0: h.x, y0: h.y, x1: to.x, y1: to.y, hold: "down" } }]);
        await sleep(400);
        const at = mid(more());
        const dot = dotMid(loop);
        const dotBox = box(dotEl());
        const devBox = box(node(W("dev")))!;
        const inDev = (p: Pt) => p.x >= devBox.l && p.x <= devBox.r && p.y >= devBox.t && p.y <= devBox.b;
        const top = document.elementFromPoint(at.x, at.y);
        out.dotOver = {
          before,
          moreOnMiddle: Math.hypot(at.x - was.x, at.y - was.y) < 3,
          middleUnderDev: inDev(middle()),
          dotOnMore: !!dotBox && at.x >= dotBox.l && at.x <= dotBox.r && at.y >= dotBox.t && at.y <= dotBox.b,
          dotInDev: inDev(dot),
          top: top?.matches("circle.dot") ? `dot:${(top as SVGElement).dataset.wire}` : top?.closest("button") === more() ? "⋯" : (top?.className?.toString() ?? null),
          fit: dotEl()?.dataset.fit ?? null,
          // how far it went from the middle, and from its wire
          moved: Math.round(Math.hypot(dot.x - was.x, dot.y - was.y)),
          offWire: Math.round(Math.min(...Array.from({ length: 401 }, (_, i) => {
            const p = path().getPointAtLength((path().getTotalLength() * i) / 400).matrixTransform(path().getScreenCTM()!);
            return Math.hypot(p.x - dot.x, p.y - dot.y);
          })) * 10) / 10,
        };
        // Esc drops the drag: Dev server back, the dot back at the middle, and a click there opens its popover
        await drive([{ key: "Escape" }, { drag: { x0: to.x, y0: to.y, x1: to.x, y1: to.y, hold: "up" } }]);
        await sleep(500);
        const back = dotMid(loop);
        await clickAt(back);
        await sleep(500);
        out.dotClick = { back: Math.hypot(back.x - was.x, back.y - was.y) < 1.5, pop: popNow() };
      } else if (part === "dotacross") {
        // ?lsAcross: Shape export → Reviewer runs straight under Builder, its middle on Builder's terminal: where its dot
        // is, and a real click at that middle and on the dot
        const across = W("across");
        const path = document.querySelector<SVGPathElement>(`.ls-wires g[data-wire="${across}"] path.line`);
        if (!path) throw new Error("no wire from Shape export to Reviewer (?lsAcross)");
        const [x0, y0, x1, y1, x2, y2, x3, y3] = (path.getAttribute("d")?.match(/-?\d+(\.\d+)?(e-?\d+)?/g) ?? []).map(Number);
        const p = new DOMPoint((x0 + 3 * x1 + 3 * x2 + x3) / 8, (y0 + 3 * y1 + 3 * y2 + y3) / 8).matrixTransform(path.getScreenCTM()!);
        const middle = { x: Math.round(p.x), y: Math.round(p.y) };
        const b = box(node(W("builder")))!;
        const inBuilder = (q: Pt) => q.x >= b.l && q.x <= b.r && q.y >= b.t && q.y <= b.b;
        const dot = dotMid(across);
        const under = document.elementFromPoint(middle.x, middle.y);
        out.across = {
          middleInBuilder: inBuilder(middle),
          middleOn: under?.matches("circle.dot") ? "dot" : under?.closest(".xterm") ? "terminal" : (under?.className?.toString() ?? null),
          dotInBuilder: inBuilder(dot),
          fit: document.querySelector<SVGElement>(`.ls-wire-dots circle.dot[data-wire="${across}"]`)?.dataset.fit ?? null,
        };
        await clickAt(middle);
        await sleep(500);
        const a = document.activeElement;
        out.middleClick = { pop: popNow(), keyboard: a?.closest(".xterm") ? (a.closest<HTMLElement>("[data-front]")?.dataset.front ?? "?") : (a?.className?.toString() ?? null) };
        await drive([{ key: "Escape" }]);
        await sleep(300);
        await clickAt(dotMid(across));
        await sleep(500);
        out.dotClick = { pop: popNow() };
      } else if (part === "drag") {
        const mark = env.calls.length;
        const head = node(W("builder"))?.querySelector<HTMLElement>(".ls-head .ls-spacer") ?? node(W("builder"))?.querySelector<HTMLElement>(".ls-head");
        if (!head) throw new Error("Builder has no header to drag");
        const r = head.getBoundingClientRect();
        const p = { x: r.left + r.width / 2, y: r.top + r.height / 2 };
        const init = { bubbles: true, cancelable: true, pointerId: 21, button: 0, buttons: 1 };
        const before = { builder: box(node(W("builder"))), sent: endsOf(W("sent")), tree: endsOf(W("tree")) };
        head.dispatchEvent(new PointerEvent("pointerdown", { ...init, clientX: p.x, clientY: p.y }));
        const moves = 8;
        for (let i = 1; i <= moves; i++) {
          window.dispatchEvent(new PointerEvent("pointermove", { ...init, clientX: p.x + (i * 64) / moves, clientY: p.y + (i * 40) / moves }));
          await sleep(30);
        }
        out.before = before;
        out.during = { builder: box(node(W("builder"))), sent: endsOf(W("sent")), tree: endsOf(W("tree")), loop: endsOf(W("loop")), translate: node(W("builder"))?.style.translate ?? null };
        window.dispatchEvent(new PointerEvent("pointerup", { ...init, buttons: 0, clientX: p.x + 64, clientY: p.y + 40 }));
        await sleep(1200);
        out.after = { builder: box(node(W("builder"))), sent: endsOf(W("sent")), tree: endsOf(W("tree")), loop: endsOf(W("loop")), translate: node(W("builder"))?.style.translate ?? null };
        // a pinch out about the viewport's middle: the wires redrawn at the new zoom, still on their ends
        const vp = document.querySelector<HTMLElement>(".ls-viewport")!.getBoundingClientRect();
        for (let i = 0; i < 6; i++) {
          document.querySelector(".ls-viewport")!.dispatchEvent(new WheelEvent("wheel", { bubbles: true, cancelable: true, ctrlKey: true, deltaY: 12, clientX: vp.left + vp.width / 2, clientY: vp.top + vp.height / 2 }));
          await sleep(30);
        }
        await sleep(600);
        out.pinched = { zoom: zoomNow(), builder: box(node(W("builder"))), sent: endsOf(W("sent")) };
        out.calls = env.calls.slice(mark).map((c) => c.fn);
      }
    } catch (err) {
      out.error = String(err instanceof Error ? err.stack : err);
    }
    report(out);
  });
}
