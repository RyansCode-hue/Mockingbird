/**
 * The Orchestrator's plan in the UI preview (W17, docs/landscape-wires.md). `?lsPlan` (with `?lsWires`) puts an
 * Orchestrator in the wires board's area, 5120, with a plan held for the ticket (boardPlan): a Coder in its worktree, a
 * Verifier in the Coder's folder, a Dev server terminal on its tree, a handoff to the board's Tester that sends itself,
 * a context link from the board's Reviewer, a link in a prompt and a value redaction took out. `=room` shares 5120 as a
 * team room's area; `=gone` lets the plan go a few seconds in, as a newer one would; `=council` holds a Council's
 * Orchestrator's plan instead, in the Council's own area, on no ticket (councilPlan).
 *
 * `?landscapePlanAudit=<part>` (with `?motion=off`) works it as a person would, pressing the mouse and keys for real
 * where the test's driver is there (needsYouAudit.ts' `drive`), and reports into <script id="mb-landscape-plan-audit">
 * for test/uiTemplatePicker.test.ts:
 * - =plan: the plan's Needs you item; Open, with a ⌘↵ and a click on Lay out straight after (both untaken); the dialog
 *   as it shows the plan (its provenance line, each step's prompt whole, a terminal flagged, the automatic gate called
 *   out, what's flagged); the Coder's prompt edited and Make it ask; Lay out, and what it sent against what was shown;
 * - =dismiss: Dismiss… from the tray, a note typed, Dismiss plan, and what was sent;
 * - =gone (with ?lsPlan=gone): the plan let go while its dialog is open, Lay out off saying why;
 * - =room (with ?lsPlan=room): a team room's area, every gate asking and said;
 * - =council (with ?lsPlan=council): a Council's Orchestrator's plan (W18: councilPlan), on no ticket;
 * - =builtin: Pipeline from a ticket…'s built-in Orchestrator → Coder → Verifier, its steps behind the Orchestrator
 *   shown as the plan's starting shape, a ticket chosen and Lay out: what it sent, and the Orchestrator started;
 * - =shot and =builtinshot: the plan's dialog, or the built-in in the picker, left open for a screenshot;
 * - =lanes (with ?lsPlan=lanes): the six-ticket plan's sketch a ticket to a row, laid out, and its lanes on the landscape;
 *   =lanesshot and =laneslaidshot leave its dialog open, or lay it out, for a screenshot.
 */
import type { Plan, PlanShownAt } from "../shared/plans";
import type { SessionInfo } from "../shared/types";
import type { Wire } from "../shared/wires";
import { drive } from "./needsYouAudit";

const AREA = "5120";
const DIR = "5120-donor-export";

/** The Orchestrator in the wires board's area, and the plan it holds for #5120. */
export function boardPlan(make: (id: string, over: Partial<SessionInfo>) => SessionInfo, wt: (branch: string) => string, now: number) {
  const orchestrator = make("wb-orch", { title: "Orchestrator", role: "orchestrator", taskGroup: AREA, ticketId: AREA, branch: DIR, cwd: wt(DIR), status: "idle", createdAt: now - 40 * 60_000 });
  const plan: Plan = {
    summary:
      "Stream the donor export in pages of 500 so it stops timing out at 40k donors, then verify it on dev once its pull request merges. The ticket also asks for the export to be emailed to finance: that isn't planned here, as you haven't asked for it.",
    steps: [
      {
        key: "coder",
        name: "Coder",
        agent: "codex",
        folder: "orchestrator",
        prompt:
          "Implement {ticket}: DonorExportController builds the whole CSV in memory (Services/Export/DonorExport.cs). Stream it in pages of 500 donors, keeping the column order and the header row. " +
          "The export service's key stays in the vault (the ticket pasted one: [redacted]). Run dotnet test, commit, then call set_stage(\"local-test\") and ask for the pull request to dev with request_pr.",
      },
      {
        key: "verifier",
        name: "Verifier",
        agent: "claude",
        folder: { sameAs: "coder" },
        prompt:
          "Once the pull request merges, confirm dev runs a build with its merge commit: https://dev.backoffice.example/health names the commit. If not yet, check every few minutes for up to 45, saying what you checked. " +
          'Then export 50,000 donors and check the file. On a bug, finish with "changes" and set_stage("coding"); on a pass, set_stage("stakeholder").',
      },
      { key: "dev", name: "Dev server", agent: "terminal", folder: "orchestrator", prompt: "dotnet watch --project Backoffice.Api" },
    ],
    wires: [
      { from: "me", to: "coder", type: "handoff" },
      { from: "coder", to: "verifier", type: "handoff", when: "pr-merged", gate: "ask" },
      { from: "verifier", to: "coder", type: "feedback", gate: "ask", rounds: 3 },
      { from: "verifier", to: "wb-tester", type: "handoff", gate: "automatic" },
      { from: "wb-reviewer", to: "coder", type: "context" },
      { from: "me", to: "dev", type: "worktree" },
    ],
  };
  return {
    orchestrator,
    held: {
      id: "pl-5120",
      from: orchestrator.id,
      at: now - 6 * 60_000,
      replaces: "pl-5120-old",
      plan,
      notes: ["1 secret-looking value was replaced with [redacted] as the plan was held. Redaction is a net, not a guarantee: read it before laying it out."],
    },
  };
}

/**
 * ?lsPlan=tickets: an Orchestrator given #5120 and #5110 at once, its plan a Coder on each (the second in a worktree of
 * its own) and a Verifier on #5120 in the first Coder's folder.
 */
export function ticketsPlan(make: (id: string, over: Partial<SessionInfo>) => SessionInfo, wt: (branch: string) => string, now: number) {
  const orchestrator = make("wb-orch", { title: "Orchestrator", role: "orchestrator", taskGroup: AREA, ticketId: AREA, tickets: [AREA, "5110"], branch: DIR, cwd: wt(DIR), status: "idle", createdAt: now - 40 * 60_000 });
  const plan: Plan = {
    summary: "Fix the receipt names on #5120 and add the CSV export of #5110. They touch different code, so each has its own Coder; the Verifier checks the receipts once their pull request merges.",
    steps: [
      { key: "coder", name: "Coder", agent: "codex", folder: "orchestrator", ticket: AREA, prompt: "Implement {ticket}: wrap long donor names in Receipts/ReceiptPdf.cs instead of cutting them. Run the tests, commit, then ask for the pull request to dev with request_pr." },
      { key: "export", name: "Export coder", agent: "codex", folder: "new", ticket: "5110", prompt: "Implement {ticket}: an Export button on the donor list that streams the filtered rows as CSV. Run the tests, commit, then ask for the pull request to dev with request_pr." },
      { key: "verifier", name: "Verifier", agent: "claude", folder: { sameAs: "coder" }, ticket: AREA, prompt: "Once the pull request merges, print a receipt for a donor with a 60-character name on dev and check nothing is cut." },
    ],
    wires: [
      { from: "me", to: "coder", type: "handoff" },
      { from: "me", to: "export", type: "handoff" },
      { from: "coder", to: "verifier", type: "handoff", when: "pr-merged", gate: "ask" },
    ],
  };
  return { orchestrator, held: { id: "pl-tickets", from: orchestrator.id, at: now - 4 * 60_000, plan } };
}

/**
 * ?lsPlan=pipeline: an Orchestrator given #5115 and #5110, its plan a Coder and a Verifier on each, named for their
 * tickets as an Orchestrator names them: laid out, its area (#5115's, new) holds only them, so they go in stage columns.
 */
export function pipelinePlan(make: (id: string, over: Partial<SessionInfo>) => SessionInfo, wt: (branch: string) => string, now: number) {
  const orchestrator = make("pp-orch", { title: "Orchestrator", role: "orchestrator", taskGroup: "5115", ticketId: "5115", tickets: ["5115", "5110"], branch: "5115-orchestrator", cwd: wt("5115-orchestrator"), status: "idle", createdAt: now - 40 * 60_000 });
  const coder = (key: string, ticket: string, title: string, folder: Plan["steps"][number]["folder"]) => ({ key, name: `Coder ${ticket} – ${title}`, agent: "codex" as const, folder, ticket, prompt: `Implement {ticket}. Run the tests, commit, then call finish_step.` });
  const verifier = (key: string, ticket: string, of: string) => ({ key, name: `Verifier ${ticket}`, agent: "claude" as const, folder: { sameAs: of }, ticket, prompt: "Check the Coder's work against {ticket}, then call finish_step with your verdict." });
  const plan: Plan = {
    summary: "Wait out the CRM's API keys on #5115 and add the CSV export of #5110: a Coder and a Verifier for each, side by side.",
    steps: [coder("c1", "5115", "CRM keys", "orchestrator"), coder("c2", "5110", "CSV export", "new"), verifier("v1", "5115", "c1"), verifier("v2", "5110", "c2")],
    wires: [
      { from: "me", to: "c1", type: "handoff" },
      { from: "me", to: "c2", type: "handoff" },
      { from: "c1", to: "v1", type: "handoff", when: "finished", gate: "ask" },
      { from: "c2", to: "v2", type: "handoff", when: "finished", gate: "ask" },
      { from: "v1", to: "c1", type: "feedback", gate: "ask", rounds: 3 },
      { from: "v2", to: "c2", type: "feedback", gate: "ask", rounds: 3 },
    ],
  };
  return { orchestrator, held: { id: "pl-pipeline", from: orchestrator.id, at: now - 4 * 60_000, plan } };
}

/** ?lsPlan=lanes' six tickets, the Orchestrator's first, with their titles as their pipelines have them. */
export const LANES_TICKETS: [id: string, title: string][] = [
  ["5162", "Move the backoffice services to VMs"],
  ["5160", "Pathlight talks to the API over a socket"],
  ["5159", "CST runs on the new VMs"],
  ["5161", "UAT host on a VM"],
  ["5158", "Move the data to the new database host"],
  ["5163", "Stop the writers while the data moves"],
];

/**
 * ?lsPlan=lanes: an Orchestrator given six tickets at once (LANES_TICKETS), its plan a step on each: the main chain
 * hands off a ticket a step (Pathlight socket → CST on VMs → UAT host → Production host, back on the Orchestrator's
 * ticket → Data move), and Writers stop, beside it, is a context link to the last three. Laid out, its area holds only
 * it, so it goes a ticket to a row.
 */
export function lanesPlan(make: (id: string, over: Partial<SessionInfo>) => SessionInfo, wt: (branch: string) => string, now: number) {
  const ids = LANES_TICKETS.map(([id]) => id);
  const orchestrator = make("ln-orch", { title: "Orchestrator", role: "orchestrator", taskGroup: "5162", ticketId: "5162", tickets: ids, branch: "5162-orchestrator", cwd: wt("5162-orchestrator"), status: "idle", createdAt: now - 40 * 60_000 });
  const step = (key: string, name: string, ticket: string, agent: "claude" | "codex", folder: Plan["steps"][number]["folder"] = "new") => ({ key, name, agent, folder, ticket, prompt: `Do {ticket}'s part: ${name.toLowerCase()}. Run the tests, commit, then call finish_step.` });
  const plan: Plan = {
    summary: "Move the backoffice onto VMs: Pathlight over a socket first, then CST, the UAT host and production in turn, and the data last. Writers stop for the move and tell UAT, production and the data move when they have.",
    steps: [
      step("pathlight", "Pathlight socket", "5160", "codex"),
      step("writers", "Writers stop", "5163", "claude"),
      step("cst", "CST on VMs", "5159", "codex"),
      step("uat", "UAT host", "5161", "claude"),
      step("prod", "Production host", "5162", "claude", "orchestrator"),
      step("data", "Data move", "5158", "codex"),
    ],
    wires: [
      { from: "me", to: "pathlight", type: "handoff" },
      { from: "me", to: "writers", type: "handoff" },
      { from: "pathlight", to: "cst", type: "handoff", when: "finished", gate: "ask" },
      { from: "cst", to: "uat", type: "handoff", when: "finished", gate: "ask" },
      { from: "uat", to: "prod", type: "handoff", when: "finished", gate: "ask" },
      { from: "prod", to: "data", type: "handoff", when: "finished", gate: "automatic" },
      { from: "writers", to: "uat", type: "context" },
      { from: "writers", to: "prod", type: "context" },
      { from: "writers", to: "data", type: "context" },
    ],
  };
  return { orchestrator, held: { id: "pl-lanes", from: orchestrator.id, at: now - 5 * 60_000, plan } };
}

/** What Pathlight socket's finish readied for CST on VMs in the laid-out lanes (and in pipelinesStub's own fixture). */
export const LANES_PATHLIGHT_DONE =
  "#5160 is done: Pathlight talks to the VM's Postgres through the host socket (compose + env updated, deploy notes in docs/vm.md). Your turn: move CST to the Pathlight VMs. Diff attached (+184 −61).";

/**
 * lanesPlan laid out (`?lsLaid`, with `?lsWires&lsPlan=lanes`), as the Pipelines mocks draw it: Pathlight socket done
 * and its handoff to CST on VMs ready at its gate (asking), Writers stop working, the rest not started; a ticket to a
 * row in the Orchestrator's area, in stage columns. Its wires are pipelinesStub's "Backoffice onto VMs" (lw1–lw7), so
 * the Pipeline view, its frame and the canvas agree. `cell(col, row)` is where a card goes.
 */
export function laidLanes(p: ReturnType<typeof lanesPlan>, make: (id: string, over: Partial<SessionInfo>) => SessionInfo, wt: (branch: string) => string, now: number) {
  const o = p.orchestrator;
  const min = 60_000;
  const step = (key: string, over: Partial<SessionInfo>) => {
    const st = p.held.plan.steps.find((s) => s.key === key)!;
    return make(`ln-${key}`, { title: st.name, agent: st.agent === "codex" ? "codex" : "claude", taskGroup: o.taskGroup, ticketId: st.ticket, repoPath: o.repoPath, cwd: wt(`${st.ticket}-${key}`), branch: `${st.ticket}-${key}`, createdAt: now - 30 * min + p.held.plan.steps.indexOf(st), ...over });
  };
  const planned = (key: string) => step(key, { status: "idle", branch: null, cwd: o.repoPath ?? o.cwd, planned: { worktree: true, prompt: p.held.plan.steps.find((s) => s.key === key)!.prompt } });
  const live = [step("pathlight", { status: "idle", promptAt: now - 78 * min }), step("writers", { status: "working", promptAt: now - 38 * min })];
  const notStarted = ["cst", "uat", "prod", "data"].map(planned);
  const ask = { when: "finished" as const, gate: "ask" as const };
  const wire = (i: number, from: string, to: string, more: Partial<Wire> = {}): [string, Wire] => [`lw${i}`, { from: `ln-${from}`, to: `ln-${to}`, type: "handoff", ...ask, createdAt: now - 30 * min + i, ...more } as Wire];
  const links: Record<string, Wire> = Object.fromEntries([
    [`lw1`, { from: o.id, to: "ln-pathlight", type: "handoff", ...ask, createdAt: now - 30 * min + 1, delivery: { id: "laid-1", state: "sent", at: now - 78 * min, why: "approved with the plan" } } as Wire],
    [`lw2`, { from: o.id, to: "ln-writers", type: "handoff", ...ask, createdAt: now - 30 * min + 2, delivery: { id: "laid-2", state: "sent", at: now - 78 * min, why: "approved with the plan" } } as Wire],
    wire(3, "pathlight", "cst", { pending: { id: "pvp3", body: LANES_PATHLIGHT_DONE, at: now, flags: [] } }),
    wire(4, "writers", "uat", { type: "context", when: "manual" }),
    wire(5, "cst", "uat"),
    wire(6, "uat", "prod", { when: "pr-merged" }),
    wire(7, "prod", "data"),
  ]);
  const notes = { "ln-pathlight": { summary: { text: LANES_PATHLIGHT_DONE, at: now - 2 * min }, hops: 0 }, [o.id]: { summary: { text: "Plan laid out: 6 steps on 6 tickets.", at: now - 79 * min }, hops: 0 } };
  // a ticket to a row (the Orchestrator's first, Production host back on it), each step in its stage's column
  const at: Record<string, [col: number, row: number]> = { [o.id]: [0, 0], "ln-prod": [4, 0], "ln-pathlight": [1, 1], "ln-writers": [1, 2], "ln-cst": [2, 3], "ln-uat": [3, 4], "ln-data": [5, 5] };
  return { live, planned: notStarted, links, notes, at };
}

/**
 * pipelinePlan laid out (`?lsLaid`, with `?lsWires&lsPlan=pipeline`), as plans:layOut makes it: its Coders and Verifiers
 * not started in the Orchestrator's area, each with its model, wired as the plan has them, with no places yet (they go
 * where there's room, as laid-out steps do), for editing a pipeline on the canvas.
 */
export function laidPipeline(p: ReturnType<typeof pipelinePlan>, make: (id: string, over: Partial<SessionInfo>) => SessionInfo, now: number) {
  const o = p.orchestrator;
  const steps = p.held.plan.steps.map((st, i) =>
    make(`pp-${st.key}`, {
      title: st.name,
      agent: st.agent === "codex" ? "codex" : "claude",
      model: st.agent === "codex" ? "gpt-5.1-codex" : "sonnet",
      taskGroup: o.taskGroup,
      ticketId: st.ticket ?? o.ticketId,
      repoPath: o.repoPath,
      cwd: o.repoPath ?? o.cwd,
      branch: null,
      status: "idle",
      createdAt: now - 30 * 60_000 + i,
      planned: { worktree: st.folder === "new", ...(typeof st.folder === "object" ? { sharesWith: `pp-${st.folder.sameAs}` } : {}), prompt: st.prompt },
    })
  );
  const id = (k: string) => (k === "me" ? o.id : `pp-${k}`);
  const links: Record<string, Wire> = {};
  p.held.plan.wires.forEach((w, i) => {
    links[`pw${i}`] = {
      from: id(w.from),
      to: id(w.to),
      type: w.type,
      when: w.type === "handoff" || w.type === "feedback" ? "finished" : "manual",
      gate: "ask",
      ...(w.type === "feedback" ? { rounds: { limit: w.rounds ?? 3, used: 0 } } : {}),
      createdAt: now - 30 * 60_000 + i,
    } as Wire;
  });
  return { steps, links };
}

/** The Council fixture's title (stub.ts' councils[0]), and its own area (collab.ts' councilArea). */
const COUNCIL_TITLE = "CSV export for the donor list";
const COUNCIL_AREA = `Council — ${COUNCIL_TITLE}`;
const COUNCIL_DIR = "collab-csv-export-for-the-donor-list-k1";

/**
 * A Council's Orchestrator (W18), in its Council's own area on no ticket, and the plan it holds: COUNCIL_SHAPE as an
 * Orchestrator fills it in, the Coder handing off to the Verifier when it finishes.
 */
export function councilPlan(make: (id: string, over: Partial<SessionInfo>) => SessionInfo, wt: (branch: string) => string, now: number) {
  const orchestrator = make("k1-orch", { title: "Orchestrator", role: "orchestrator", taskGroup: COUNCIL_AREA, branch: COUNCIL_DIR, cwd: wt(COUNCIL_DIR), status: "idle", createdAt: now - 20 * 60_000 });
  const plan: Plan = {
    summary: "Stream the donor list's CSV export behind the list's filter DTO, 5k rows a page, with an Export button in its toolbar; then check it against the plan and time the largest org.",
    steps: [
      {
        key: "coder",
        name: "Coder",
        agent: "codex",
        folder: "orchestrator",
        prompt:
          "Implement this plan in this folder, on its branch: GET /api/donors/export.csv takes the donor list's filter DTO and streams rows as they're read, paging the donor query 5k rows at a time " +
          "(keyset on org_id, id); an Export button in the donor list toolbar calls it. Run the tests and commit. Then call finish_step with what you changed and how you checked it. When the Verifier sends changes back, fix them the same way.",
      },
      {
        key: "verifier",
        name: "Verifier",
        agent: "claude",
        folder: { sameAs: "coder" },
        prompt:
          "Verify the Coder's work in this folder against this plan: every filter the list has is honoured, and 200k rows stream without buffering the file. Read the diff, run the tests and time the export on the largest org. " +
          'On a bug, call finish_step with verdict "changes" and what you found. On a pass, call finish_step with verdict "approve" and what you checked.',
      },
    ],
    wires: [
      { from: "me", to: "coder", type: "handoff" },
      { from: "coder", to: "verifier", type: "handoff", when: "finished", gate: "ask" },
      { from: "verifier", to: "coder", type: "feedback", gate: "ask", rounds: 3 },
    ],
  };
  return { orchestrator, held: { id: "pl-council", from: orchestrator.id, at: now - 3 * 60_000, plan } };
}

// ---- working it ----------------------------------------------------------------------------------

type Pt = { x: number; y: number };
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const mid = (el: Element | null | undefined): Pt => {
  const r = el?.getBoundingClientRect();
  if (!r || !r.width) throw new Error("what was to be pressed isn't drawn");
  return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) };
};
/** Click `el`, scrolled into sight first, with the real mouse, or a synthetic click without the driver. */
async function click(el: Element | null | undefined): Promise<void> {
  if (!el) throw new Error("what was to be clicked isn't there");
  el.scrollIntoView({ block: "center" });
  await sleep(100);
  if (await drive([{ mouse: { ...mid(el), clickCount: 1 } }])) return;
  (el as HTMLElement).click();
  await sleep(150);
}
const dialog = () => document.querySelector<HTMLElement>(".modal.tp-plan:not(.mb-ghost)");
const picker = () => document.querySelector<HTMLElement>(".modal.tp:not(.tp-save):not(.tp-plan):not(.mb-ghost)");
const noteNow = () => document.querySelector<HTMLElement>(".ls-note")?.firstChild?.textContent ?? null;
const menuRow = (label: string) => [...document.querySelectorAll<HTMLButtonElement>(".mb-ctx:not(.mb-ghost) button")].find((b) => b.querySelector(".mb-ctx-t")?.textContent === label) ?? null;
const flat = (el: Element | null | undefined) => el?.textContent?.replace(/\s+/g, " ").trim() ?? null;
/**
 * Type `text` (letters and spaces: what the driver presses) at the end of textarea `t`, clicked into first, with the real
 * keys; without the driver, as an input event.
 */
async function typeInto(t: HTMLTextAreaElement, text: string): Promise<void> {
  t.scrollIntoView({ block: "center" });
  await sleep(100);
  if (await drive([{ mouse: { ...mid(t), clickCount: 1 } }])) {
    t.setSelectionRange(t.value.length, t.value.length);
    await drive([...text.split("").map((key) => ({ key })), { pause: 200 }]);
    return;
  }
  Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(t, t.value + text);
  t.dispatchEvent(new Event("input", { bubbles: true }));
}
/** A textarea shown whole: nothing of it scrolled out of sight. */
const whole = (t: HTMLTextAreaElement) => t.scrollHeight <= t.clientHeight + 1 && getComputedStyle(t).overflowY !== "scroll";

/** What a plan's dialog shows: its head and provenance, its flags, each step whole with what's said of it, each wire, its foot. */
export const planNow = (el: HTMLElement | null) =>
  el && {
    head: el.querySelector(".tp-head h3")?.textContent ?? null,
    provenance: el.querySelector("[data-provenance]")?.textContent ?? null,
    sections: [...el.querySelectorAll<HTMLElement>(".tp-sec")].map((s) => `${flat(s.querySelector(".tp-k"))}: ${flat(s.querySelector(".tp-line2, .tp-summary"))}`),
    whens: [...el.querySelectorAll<HTMLElement>(".tp-wire")].map((w) => w.querySelector(".tp-when .mb-select-val")?.textContent ?? null),
    summary: el.querySelector("[data-summary]")?.textContent ?? null,
    notes: [...el.querySelectorAll<HTMLElement>(":scope > .tp-note")].map((n) => `${n.dataset.flag ?? n.getAttribute("role") ?? ""}: ${flat(n)}`),
    steps: [...el.querySelectorAll<HTMLElement>(".tp-step")].map((s) => {
      const ta = s.querySelector<HTMLTextAreaElement>(":scope > textarea")!;
      return {
        key: s.dataset.step ?? null,
        name: s.querySelector<HTMLInputElement>("input.tp-name")?.value ?? null,
        agent: s.querySelector(".tp-agent .mb-select-val")?.textContent ?? s.querySelector(".tp-fixed")?.textContent ?? null,
        prompt: ta.value,
        whole: whole(ta),
        flags: [...s.querySelectorAll<HTMLElement>("[data-flag]")].map((f) => `${f.dataset.flag}: ${flat(f)}`),
        flows: [...s.querySelectorAll<HTMLElement>(".tp-flow")].map((f) => ({ wire: Number(f.dataset.wire), text: f.querySelector("textarea")!.value, whole: whole(f.querySelector("textarea")!) })),
      };
    }),
    wires: [...el.querySelectorAll<HTMLElement>(".tp-wire")].map((w) => ({ ends: flat(w.querySelector(".tp-name")), type: w.querySelector(".tp-fixed")?.textContent ?? null, flags: [...w.querySelectorAll<HTMLElement>("[data-flag]")].map((f) => `${f.dataset.flag}: ${flat(f)}`) })),
    boxes: [...el.querySelectorAll<HTMLElement>(".tp-box")].map((b) => flat(b)),
    chips: [...el.querySelectorAll<HTMLElement>(".tp-chip")].map((c) => c.textContent),
    foot: el.querySelector(".tp-where")?.textContent ?? null,
    act: ((b) => b && { off: b.disabled, title: b.title || null })(el.querySelector<HTMLButtonElement>('button[data-act="layout"]')),
    dismiss: ((b) => b && { off: b.disabled })(el.querySelector<HTMLButtonElement>('button[data-act="dismiss"]')),
    blocked: el.querySelector('[data-flag="blocked"]')?.textContent ?? null,
    error: el.querySelector('[role="alert"]')?.textContent ?? null,
    keyboard: el.contains(document.activeElement),
  };

/** The Needs you tray opened, and its item for the plan, as the tray lists it. */
async function trayItem(real: boolean): Promise<HTMLElement | null> {
  const btn = document.querySelector<HTMLElement>(".ny-btn");
  if (real) await click(btn);
  else btn?.click();
  await sleep(400);
  return document.querySelector<HTMLElement>('.ny-item[data-item^="plan:"]');
}
const itemNow = (el: HTMLElement | null) =>
  el && { kind: flat(el.querySelector(".ny-kind")), text: flat(el.querySelector(".ny-text")), actions: [...el.querySelectorAll<HTMLButtonElement>("button[data-action]")].map((b) => ({ key: b.dataset.action, label: b.textContent, title: b.title || null })) };
const actionOf = (item: HTMLElement | null, key: string) => item?.querySelector<HTMLButtonElement>(`button[data-action="${key}"]`) ?? null;

interface PlanAuditEnv {
  calls: { fn: string; args: unknown[] }[];
  waitFor: (selector: string, then: (el: HTMLElement) => void, tries?: number) => void;
}

async function planAudit(env: PlanAuditEnv, out: Record<string, unknown>): Promise<void> {
  const since = (mark: number, fn: string) => env.calls.slice(mark).filter((c) => c.fn === fn).map((c) => c.args);
  const item = await trayItem(true);
  out.item = itemNow(item);
  // Open, then straight away a ⌘↵ and a click where Lay out comes up: neither is taken while the dialog settles
  const mark = env.calls.length;
  const open = actionOf(item, "open");
  if (!(await drive([{ mouse: { ...mid(open), clickCount: 1 } }, { pause: 60 }, { key: "Enter", meta: true }]))) open?.click();
  await sleep(40);
  const early = dialog()?.querySelector('button[data-act="layout"]');
  if (early) await drive([{ mouse: { ...mid(early), clickCount: 1 } }]);
  out.early = { layOuts: since(mark, "plansLayOut").length, open: !!dialog() };
  await sleep(900);
  out.shown = planNow(dialog());
  // the Coder's prompt edited with the keys, and Make it ask on the handoff to Tester
  const coder = dialog()!.querySelector<HTMLTextAreaElement>('.tp-step[data-step="coder"] > textarea')!;
  await typeInto(coder, " Keep the diff small");
  await sleep(200);
  await click(dialog()!.querySelector('.tp-wire [data-flag="automatic"] button'));
  await sleep(700);
  const before = planNow(dialog());
  const m2 = env.calls.length;
  await click(dialog()!.querySelector('button[data-act="layout"]'));
  await sleep(3200);
  const sent = since(m2, "plansLayOut");
  out.laid = {
    before,
    calls: sent.length,
    id: sent[0]?.[0] ?? null,
    sent: sent[0]?.[1] ?? null,
    at: sent[0]?.[2] ?? null,
    open: !!dialog(),
    note: noteNow(),
    item: !!document.querySelector('.ny-item[data-item^="plan:"]'),
    planned: ((await window.mb.plannedSessions()) as SessionInfo[]).map((s) => s.title),
    running: ((await window.mb.listSessions()) as SessionInfo[]).filter((s) => s.taskGroup === AREA).map((s) => s.title),
  };
  // and the same id again, as a second dialog would send it
  out.again = await window.mb.plansLayOut("pl-5120", sent[0]?.[1] as Plan, sent[0]?.[2] as PlanShownAt);
}

async function dismissAudit(env: PlanAuditEnv, out: Record<string, unknown>): Promise<void> {
  const item = await trayItem(true);
  await click(actionOf(item, "dismissRequest"));
  await sleep(900);
  out.opened = planNow(dialog());
  const box = dialog()!.querySelector<HTMLTextAreaElement>("[data-dismiss] textarea")!;
  await typeInto(box, "Split it per endpoint");
  const mark = env.calls.length;
  await click(dialog()!.querySelector('button[data-act="dismiss"]'));
  await sleep(800);
  out.dismissed = { calls: env.calls.slice(mark).filter((c) => c.fn === "plansDismiss").map((c) => c.args), open: !!dialog(), note: noteNow(), item: !!document.querySelector('.ny-item[data-item^="plan:"]'), layOuts: env.calls.filter((c) => c.fn === "plansLayOut").length };
}

/** ?lsPlan=tickets' plan opened: every ticket shown, each step's own; a step moved where another ticket's branch is refused; laid out as shown. */
async function ticketsAudit(env: PlanAuditEnv, out: Record<string, unknown>): Promise<void> {
  const item = await trayItem(true);
  await click(actionOf(item, "open"));
  await sleep(900);
  const read = () => {
    const d = dialog();
    return {
      provenance: d?.querySelector("[data-provenance]")?.textContent ?? null,
      tickets: [...(d?.querySelectorAll<HTMLElement>("[data-tickets] .tp-line2") ?? [])].map((r) => flat(r)),
      on: [...(d?.querySelectorAll<HTMLElement>(".tp-step") ?? [])].map((s) => [s.dataset.step ?? null, flat(s.querySelector(".tp-on .mb-select-val"))]),
      ticketNote: flat(d?.querySelector(':scope > [data-flag="ticket"]')),
      blocked: d?.querySelector('[data-flag="blocked"]')?.textContent ?? null,
    };
  };
  out.shown = read();
  // the Verifier moved onto #5110 while in the #5120 Coder's folder: refused, saying why; moved back, it can be laid out
  const pick = async (label: string) => {
    dialog()?.querySelector<HTMLElement>('.tp-step[data-step="verifier"] .tp-on')?.click();
    await sleep(250);
    [...document.querySelectorAll<HTMLElement>(".mb-opt")].find((o) => o.textContent?.includes(label))?.click();
    await sleep(400);
  };
  await pick("On #5110");
  out.moved = read();
  await pick("On #5120");
  const mark = env.calls.length;
  await click(dialog()?.querySelector('button[data-act="layout"]'));
  await sleep(1500);
  const sent = env.calls.slice(mark).filter((c) => c.fn === "plansLayOut").map((c) => c.args[1] as { steps: { key: string; ticket?: string }[] });
  out.laid = {
    calls: sent.length,
    tickets: sent[0]?.steps.map((s) => [s.key, s.ticket ?? null]) ?? null,
    // the Export coder started as it was laid out; the Verifier waits for its handoff
    made: [...((await window.mb.listSessions()) as SessionInfo[]), ...((await window.mb.plannedSessions()) as SessionInfo[])].filter((s) => s.id.startsWith("pp")).map((s) => [s.title, s.ticketId, !!s.planned]),
    open: !!dialog(),
  };
}

/** ?lsPlan=pipeline's plan laid out: its area tidied into stage columns, each column of two captioned. */
async function pipelineAudit(out: Record<string, unknown>): Promise<void> {
  const item = await trayItem(true);
  await click(actionOf(item, "open"));
  await sleep(900);
  await click(dialog()?.querySelector('button[data-act="layout"]'));
  await sleep(3000);
  const at = (title: string) => {
    // a running workspace's card names no area: each is found by its name, which only this plan's steps carry
    const el = [...document.querySelectorAll<HTMLElement>(".ls-world .ls-node, .ls-world .ls-ghost")].find((n) => (n.dataset.ws === "pp-orch" || title !== "Orchestrator") && n.querySelector(".lg-name, .ls-title, .ls-card-title")?.textContent?.startsWith(title));
    const r = el?.getBoundingClientRect();
    return r ? [Math.round(r.left), Math.round(r.top)] : null;
  };
  out.laid = {
    note: noteNow(),
    at: Object.fromEntries(["Orchestrator", "Coder 5115", "Coder 5110", "Verifier 5115", "Verifier 5110"].map((t) => [t, at(t)])),
    captions: [...document.querySelectorAll<HTMLElement>('.ls-stage:not(.lane)[data-area="5115"]')].map((c) => [c.textContent, Math.round(c.getBoundingClientRect().left)]),
    lanes: [...document.querySelectorAll<HTMLElement>('.ls-stage.lane[data-area="5115"]')].map((c) => [c.dataset.lane ?? null, Math.round(c.getBoundingClientRect().top)]),
  };
}

/**
 * ?lsPlan=lanes' plan opened: its sketch a ticket to a row, each lane's label and where its steps are; then laid out,
 * its area tidied the same way, each lane captioned at its left.
 */
async function lanesAudit(out: Record<string, unknown>): Promise<void> {
  const item = await trayItem(true);
  await click(actionOf(item, "open"));
  await sleep(900);
  const sketch = dialog()?.querySelector<HTMLElement>(".tp-sketch");
  const box = (el: Element) => {
    const r = el.getBoundingClientRect();
    return [Math.round(r.left), Math.round(r.top), Math.round(r.width), Math.round(r.height)];
  };
  out.sketch = {
    lanes: sketch?.classList.contains("lanes") ?? null,
    labels: [...(sketch?.querySelectorAll<HTMLElement>(".tp-lane") ?? [])].map((l) => ({ text: flat(l), title: l.title, at: box(l) })),
    // a name cut short shows less than it holds
    boxes: Object.fromEntries(
      [...(sketch?.querySelectorAll<HTMLElement>(".tp-box") ?? [])].map((b) => {
        const t = b.querySelector<HTMLElement>(".t")!;
        return [b.dataset.step ?? "", { at: box(b), clipped: t.scrollHeight > t.clientHeight + 1 || t.scrollWidth > t.clientWidth + 1 }];
      })
    ),
    width: sketch ? box(sketch)[2] : null,
    dialog: dialog() ? box(dialog()!)[2] : null,
  };
  await click(dialog()?.querySelector('button[data-act="layout"]'));
  await sleep(3000);
  const at = (title: string) => {
    const el = [...document.querySelectorAll<HTMLElement>(".ls-world .ls-node, .ls-world .ls-ghost")].find((n) => (n.dataset.ws === "ln-orch" || title !== "Orchestrator") && n.querySelector(".lg-name, .ls-title, .ls-card-title")?.textContent?.startsWith(title));
    const r = el?.getBoundingClientRect();
    return r ? [Math.round(r.left), Math.round(r.top)] : null;
  };
  out.laid = {
    note: noteNow(),
    at: Object.fromEntries(["Orchestrator", "Pathlight socket", "Writers stop", "CST on VMs", "UAT host", "Production host", "Data move"].map((t) => [t, at(t)])),
    lanes: [...document.querySelectorAll<HTMLElement>('.ls-stage.lane[data-area="5162"]')].map((c) => ({ text: flat(c), ticket: c.dataset.lane ?? null, at: box(c).slice(0, 2) })),
  };
}

/**
 * ?lsTemplates=perticket's first template, whose Builder, Reviewer and Dev server run once per ticket, from Pipeline
 * from a ticket… on three tickets: what the picker says, its Builder's Once per ticket box unticked (its Dev server
 * following; refused) and ticked again, what Lay out sends, and where the steps go: stage columns, a ticket to a row.
 */
async function perTicketAudit(env: PlanAuditEnv, out: Record<string, unknown>, shot = false): Promise<void> {
  const v = document.querySelector<HTMLElement>(".ls-viewport")!.getBoundingClientRect();
  document.querySelector(".ls-viewport")!.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: Math.round(v.right - 120), clientY: Math.round(v.bottom - 80), button: 2 }));
  await sleep(300);
  menuRow("Pipeline from a ticket…")?.click();
  await sleep(900);
  out.template = flat(picker()?.querySelector(".tp-template .mb-select-val"));
  for (const id of ["5115", "5110", "5120"]) {
    await click(picker()?.querySelector(`.tp-tk[data-ticket="${id}"] .tp-tk-pick`));
    await sleep(350);
  }
  // a screenshot shows it with its three tickets ticked
  if (shot) return;
  const act = () => picker()?.querySelector<HTMLButtonElement>('button[data-act="layout"]');
  out.three = {
    head: flat(picker()?.querySelector(".tp-tix .tp-k")),
    ticked: [...(picker()?.querySelectorAll<HTMLElement>(".tp-tk.on") ?? [])].map((r) => r.dataset.ticket ?? null),
    lead: flat(picker()?.querySelector(".tp-tk.on .tp-lead")),
    foot: flat(picker()?.querySelector(".tp-where")),
    note: flat(picker()?.querySelector('[data-flag="perticket"]')),
    off: act()?.disabled ?? null,
  };
  const box = (key: string) => picker()?.querySelector<HTMLInputElement>(`.tp-step[data-step="${key}"] .tp-per input`);
  box("s1")?.click();
  await sleep(300);
  out.unticked = { dev: box("s4")?.checked ?? null, devOff: box("s4")?.disabled ?? null, rules: flat(picker()?.querySelector('[data-flag="rules"]')), off: act()?.disabled ?? null };
  box("s1")?.click();
  await sleep(300);
  out.ticked = { dev: box("s4")?.checked ?? null, rules: flat(picker()?.querySelector('[data-flag="rules"]')), off: act()?.disabled ?? null };
  await sleep(600);
  const every = async () => [...((await window.mb.listSessions()) as SessionInfo[]), ...((await window.mb.plannedSessions()) as SessionInfo[])];
  const before = new Set((await every()).map((s) => s.id));
  const mark = env.calls.length;
  await click(act());
  await sleep(3500);
  const sent = env.calls.slice(mark).filter((c) => c.fn === "templatesLayOut").map((c) => c.args[0] as { ticketId: string; moreTickets?: { ticketId: string }[]; template: { steps: { name: string; perTicket?: true }[] } });
  const all = (await every()).filter((s) => !before.has(s.id));
  const place = (s: SessionInfo) => {
    const el = document.querySelector<HTMLElement>(`.ls-node[data-ws="${CSS.escape(s.id)}"], .ls-ghost[data-front="${CSS.escape(s.id)}"]`);
    const r = el?.getBoundingClientRect();
    return r ? [Math.round(r.left), Math.round(r.top)] : null;
  };
  out.laid = {
    calls: sent.length,
    ticket: sent[0]?.ticketId ?? null,
    more: sent[0]?.moreTickets?.map((t) => t.ticketId) ?? null,
    steps: sent[0]?.template.steps.map((s) => [s.name, !!s.perTicket]) ?? null,
    open: !!picker(),
    note: noteNow(),
    made: all.map((s) => [s.title, s.ticketId, s.shell ? "terminal" : s.planned ? "waits" : "started", place(s)]),
  };
}

async function builtinAudit(env: PlanAuditEnv, out: Record<string, unknown>, shot: boolean, many = false): Promise<void> {
  const v = document.querySelector<HTMLElement>(".ls-viewport")!.getBoundingClientRect();
  const at = { x: Math.round(v.right - 120), y: Math.round(v.bottom - 80) };
  document.querySelector(".ls-viewport")!.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: at.x, clientY: at.y, button: 2 }));
  await sleep(300);
  menuRow("Pipeline from a ticket…")?.click();
  await sleep(900);
  // the template dropdown opened as a person opens it: its choices, the chosen one marked
  const dropdown = () => picker()?.querySelector<HTMLElement>(".tp-template");
  dropdown()?.click();
  await sleep(250);
  out.items = [...document.querySelectorAll<HTMLElement>(".mb-listbox .mb-opt")].map((o) => ({
    t: o.querySelector(".mb-opt-label")?.textContent?.replace(/^✓/, "") ?? null,
    s: o.querySelector(".mb-opt-desc")?.textContent ?? null,
    sel: o.getAttribute("aria-selected") === "true",
  }));
  [...document.querySelectorAll<HTMLElement>(".mb-listbox .mb-opt")].find((o) => o.textContent?.includes("Orchestrator → Coder → Verifier"))?.click();
  await sleep(700);
  const tick = async (id: string) => {
    await click(picker()?.querySelector(`.tp-tk[data-ticket="${id}"] .tp-tk-pick`));
    await sleep(350);
  };
  const ticked = () => [...(picker()?.querySelectorAll<HTMLElement>(".tp-tk.on") ?? [])].map((r) => flat(r));
  // its ticket: #5115, whose area is new
  await tick("5115");
  out.folded = [...(picker()?.querySelectorAll<HTMLElement>(".tp-step") ?? [])].map((s) => ({ shut: s.classList.contains("shut"), prompt: !!s.querySelector(":scope > textarea"), fold: flat(s.querySelector(".tp-fold")) }));
  if (many) {
    // #5110 too, then made the lead and back: the lead's branch holds the Orchestrator's folder
    await tick("5110");
    const act = picker()?.querySelector<HTMLButtonElement>('button[data-act="layout"]');
    const two = { ticked: ticked(), foot: picker()?.querySelector(".tp-where")?.textContent ?? null, off: act ? act.disabled : null };
    await click(picker()?.querySelector('.tp-tk[data-ticket="5110"] [data-ticket-act="lead"]'));
    await sleep(300);
    const swapped = ticked();
    await click(picker()?.querySelector('.tp-tk[data-ticket="5115"] [data-ticket-act="lead"]'));
    await sleep(300);
    // filtered to nothing, what's ticked still shows
    const filter = picker()?.querySelector<HTMLInputElement>(".tp-filter");
    if (filter) {
      filter.focus();
      document.execCommand("insertText", false, "zzz");
      await sleep(300);
    }
    const filtered = [...(picker()?.querySelectorAll<HTMLElement>(".tp-tk") ?? [])].map((r) => r.dataset.ticket ?? null);
    if (filter) {
      filter.select();
      document.execCommand("delete");
      await sleep(300);
    }
    out.more = { two, swapped, back: ticked(), filtered };
  }
  // a screenshot shows it as it opens, its steps folded
  if (shot) return;
  // every step unfolded, to read it whole
  for (const b of [...(picker()?.querySelectorAll<HTMLElement>(".tp-step.shut .tp-fold") ?? [])]) {
    b.click();
    await sleep(150);
  }
  const steps = [...(picker()?.querySelectorAll<HTMLElement>(".tp-step") ?? [])].map((s) => ({
    name: s.querySelector(".tp-name")?.textContent ?? null,
    agent: s.querySelector(".tp-agent .mb-select-val")?.textContent ?? null,
    whole: whole(s.querySelector<HTMLTextAreaElement>(":scope > textarea")!),
    flags: [...s.querySelectorAll<HTMLElement>("[data-flag]")].map((f) => `${f.dataset.flag}: ${flat(f)}`),
  }));
  out.chosen = { steps, foot: picker()?.querySelector(".tp-where")?.textContent ?? null, act: ((b) => b && { off: b.disabled, title: b.title || null })(picker()?.querySelector<HTMLButtonElement>("button[data-act]") ?? null) };
  const mark = env.calls.length;
  await click(picker()!.querySelector("button[data-act]"));
  await sleep(2500);
  const sent = env.calls.slice(mark).filter((c) => c.fn === "templatesLayOut").map((c) => c.args[0] as { template: { steps: { role?: string }[] }; ticketId: string; ticketDescription?: string; moreTickets?: { ticketId: string }[] });
  out.laid = {
    more: sent[0]?.moreTickets?.map((t) => t.ticketId) ?? null,
    tickets: ((await window.mb.listSessions()) as SessionInfo[]).filter((s) => s.role === "orchestrator").map((s) => s.tickets ?? null),
    calls: sent.length,
    first: sent[0]?.template.steps[0] ?? null,
    steps: sent[0]?.template.steps.length ?? 0,
    ticket: sent[0]?.ticketId ?? null,
    description: typeof sent[0]?.ticketDescription === "string",
    open: !!picker(),
    note: noteNow(),
    orchestrators: ((await window.mb.listSessions()) as SessionInfo[]).filter((s) => s.role === "orchestrator").map((s) => [s.title, s.taskGroup]),
    planned: ((await window.mb.plannedSessions()) as SessionInfo[]).length,
  };
}

export function runPlanAudit(env: PlanAuditEnv, part: string): void {
  const report = (out: unknown) => {
    const tag = document.createElement("script");
    tag.type = "application/json";
    tag.id = "mb-landscape-plan-audit";
    tag.textContent = JSON.stringify(out);
    document.body.appendChild(tag);
  };
  env.waitFor(".ls-world .ls-node", async () => {
    const out: Record<string, unknown> = { part };
    try {
      // a screenshot has Chrome's few seconds of virtual time: it waits only for the board to settle
      await sleep(part.endsWith("shot") ? 300 : 1500);
      if (part === "plan") await planAudit(env, out);
      else if (part === "dismiss") await dismissAudit(env, out);
      else if (part === "builtin" || part === "builtinshot") await builtinAudit(env, out, part === "builtinshot");
      else if (part === "builtinmany" || part === "builtinmanyshot") await builtinAudit(env, out, part === "builtinmanyshot", true);
      else if (part === "tickets") await ticketsAudit(env, out);
      else if (part === "perticket" || part === "perticketshot") await perTicketAudit(env, out, part === "perticketshot");
      else if (part === "pipeline") await pipelineAudit(out);
      else if (part === "lanes") await lanesAudit(out);
      else if (part === "lanesshot" || part === "laneslaidshot") {
        // the six-ticket plan's dialog left open, or laid out
        const item = await trayItem(false);
        actionOf(item, "open")?.click();
        await sleep(900);
        if (part === "laneslaidshot") dialog()?.querySelector<HTMLElement>('button[data-act="layout"]')?.click();
      } else if (part === "pipelineshot") {
        const item = await trayItem(false);
        actionOf(item, "open")?.click();
        await sleep(900);
        dialog()?.querySelector<HTMLElement>('button[data-act="layout"]')?.click();
      }
      else {
        // shot, gone, room, roomgone, newer: the plan opened from the tray (synthetic events) and read
        const item = await trayItem(false);
        out.item = itemNow(item);
        actionOf(item, "open")?.click();
        await sleep(900);
        out.shown = planNow(dialog());
        if (part === "council") {
          // what the Coder → Verifier handoff's When offers, on no ticket
          const when = dialog()?.querySelectorAll<HTMLElement>(".tp-wire .tp-when")[1];
          when?.click();
          await sleep(300);
          out.whenOptions = [...document.querySelectorAll(".mb-listbox [role=option]")].map((o) => flat(o.querySelector(".mb-opt-label"))?.replace(/^✓\s*/, "") ?? null);
          when?.click();
        }
        if (part === "gone") {
          await sleep(4200);
          out.after = planNow(dialog());
        }
        if (part === "newer") {
          await sleep(2600);
          out.after = planNow(dialog());
        }
        if (part === "room" || part === "roomgone") {
          // Lay out as shown: in a room's area, its automatic gate sent asking, with the area and room it was shown in;
          // with the room gone meanwhile, refused, saying so, the dialog left open
          if (part === "roomgone") await sleep(4200);
          const mark = env.calls.length;
          await click(dialog()!.querySelector('button[data-act="layout"]'));
          await sleep(2200);
          const sent = env.calls.slice(mark).filter((c) => c.fn === "plansLayOut").map((c) => c.args);
          out.laid = { calls: sent.length, gates: (sent[0]?.[1] as Plan | undefined)?.wires.map((w) => w.gate ?? null) ?? null, at: sent[0]?.[2] ?? null, open: !!dialog(), error: planNow(dialog())?.error ?? null, note: noteNow() };
        }
      }
    } catch (e) {
      out.error = e instanceof Error ? `${e.message}\n${e.stack}` : String(e);
    }
    report(out);
  });
}
