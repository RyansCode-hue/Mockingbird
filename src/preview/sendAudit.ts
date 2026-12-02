/**
 * S5, "Send wherever you look", in the UI preview (PipeSend.dc.html): the lanes plan laid out, its first handoff waiting
 * for your Send, so each place that sends it can be shot and worked.
 *
 * `?pipeSend=ready` (it brings ?lsWires&lsPlan=lanes&lsLaid with it): planAudit.ts' laidLanes, the Orchestrator's plan
 * on six tickets laid out in its area 5162, a ticket to a row. Pathlight socket has finished; Writers stop is working;
 * CST on VMs, UAT host, Production host and Data move haven't started. Pathlight socket's handoff to CST on VMs waits at
 * its gate (wire lw3, pending pvp3). The pipelines are livePipelines.ts', its record "Backoffice onto VMs". Its cards
 * are drawn bigger than ?lsLaid's (lanesPlaces), so a card's Send row reads zoomed out. With `&lsFocus=ln-pathlight`,
 * Pathlight socket in focus, under the banner. `?pipeSend=into`: the same with CST on VMs running already, so
 * `&lsFocus=ln-cst` shows the banner on the step the handoff is for.
 *
 * `?landscapeSendAudit=card|pill|needs|banner` (with ?pipeSend; banner with &lsFocus=ln-pathlight or ln-cst) works one
 * place's Send as a person would, the mouse pressed for real by the test's driver (needsYouAudit.ts' `drive`): what it
 * shows, then a double click on its Send, and what main was asked. Needs you's is worked from the Dashboard tab, the
 * landscape not up. It reports into <script id="mb-send-audit"> for test/uiSendSurfaces.test.ts.
 */
import type { SessionInfo } from "../shared/types";
import { AREA_HEADER, AREA_PAD, type Area, type Rect } from "../shared/landscape";
import { drive, type Asked } from "./needsYouAudit";

const min = 60_000;

/** The wire that holds Pathlight socket's waiting handoff (planAudit.ts' laidLanes), and its pending. */
export const SEND_WIRE = "lw3";
export const SEND_PENDING = "pvp3";

/** `?pipeSend=into`'s CST on VMs: laidLanes' not-started step, started and idle, so the handoff waits to come in to it. */
export function startedCst(planned: SessionInfo, wt: (branch: string) => string, now: number): SessionInfo {
  const { planned: _notStarted, ...cst } = planned;
  return { ...cst, branch: "5159-cstOnVms", cwd: wt("5159-cstOnVms"), status: "idle", promptAt: now - 30 * min };
}

/** Where the laid-out lanes go, its area's top-left at (x, y): a ticket to a row, a stage to a column, and a camera on them. */
export function lanesPlaces(orchestrator: string, x: number, y: number): { area: Area; workspaces: Record<string, Rect>; camera: { x: number; y: number; zoom: number } } {
  const W = 520;
  const H = 336;
  // room between them for the wires, as a laid-out chain has
  const COL = 192;
  const ROW = 64;
  // [column, row]: rows are the tickets as the chain meets them (5162, 5160, 5163, 5159, 5161, 5158)
  const cells: Record<string, [number, number]> = { [orchestrator]: [0, 0], "ln-pathlight": [1, 1], "ln-writers": [1, 2], "ln-cst": [2, 3], "ln-uat": [3, 4], "ln-prod": [4, 0], "ln-data": [5, 5] };
  const workspaces = Object.fromEntries(Object.entries(cells).map(([id, [c, r]]) => [id, { x: x + AREA_PAD + c * (W + COL), y: y + AREA_HEADER + r * (H + ROW), w: W, h: H }]));
  const area: Area = { x, y, w: 2 * AREA_PAD + 6 * W + 5 * COL, h: AREA_HEADER + 6 * (H + ROW) - ROW + AREA_PAD, repos: [] };
  // zoomed out to cards, as PipeSend.dc.html is drawn
  const zoom = 0.3;
  return { area, workspaces, camera: { x: x - 24 / zoom, y: y - 100 / zoom, zoom } };
}

// ---- the audit ----

export interface SendAuditEnv {
  calls: { fn: string; args: unknown[] }[];
  waitFor: (selector: string, then: (el: HTMLElement) => void, tries?: number) => void;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const q = (sel: string) => document.querySelector<HTMLElement>(sel);
const middle = (el: Element) => {
  const r = el.getBoundingClientRect();
  return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) };
};
/** A person's double click on `el`: its first click, then the second. */
const doubleClick = (el: Element): Asked[] => [{ mouse: { ...middle(el), clickCount: 1 } }, { mouse: { ...middle(el), clickCount: 2 } }];
async function act(these: Asked[]): Promise<void> {
  if (!(await drive(these))) throw new Error("no driver: this audit presses the mouse for real");
}
async function until<T>(read: () => T | null | undefined, what: string, ms = 8_000): Promise<T> {
  for (let t = 0; t < ms; t += 100) {
    const v = read();
    if (v) return v;
    await sleep(100);
  }
  throw new Error(`timed out waiting for ${what}`);
}
/** What main was asked to send since `from` calls were made. */
const sendsSince = (env: SendAuditEnv, from: number) => ({
  sends: env.calls.slice(from).filter((c) => c.fn === "wiresSend" || c.fn === "wiresSendAgain").map((c) => [c.fn, ...c.args]),
});
/** Main's answer (GATE_ANSWER_MS) and the queue's send after it, with room to spare: a second send would be in by then. */
const SETTLE_MS = 3_200;

/** Double-click `button` (a place's Send) and report what it showed and what main was asked. */
async function sendFrom(env: SendAuditEnv, button: HTMLElement): Promise<Record<string, unknown>> {
  const from = env.calls.length;
  const shown = { label: button.textContent, pending: button.dataset.pending ?? null, tab: button.tabIndex };
  // its arrival guard has long passed: the page settled before this
  await act(doubleClick(button));
  await sleep(SETTLE_MS);
  return { shown, ...sendsSince(env, from) };
}

async function cardPart(env: SendAuditEnv, out: Record<string, unknown>) {
  const card = await until(() => q('.ls-world .ls-ghost.waits[data-front="ln-cst"]'), "CST on VMs's waiting card");
  out.card = {
    text: card.querySelector(".lg-send-t")?.textContent ?? null,
    buttons: [...card.querySelectorAll<HTMLElement>(".lg-send button")].map((b) => b.textContent),
    // only the step the handoff is for says it waits
    waiting: [...document.querySelectorAll<HTMLElement>(".ls-world .ls-ghost.waits")].map((g) => g.dataset.front),
  };
  out.sent = await sendFrom(env, card.querySelector<HTMLElement>('.lg-send button[data-act="send"]')!);
  out.after = { waits: !!q('.ls-world .ls-ghost.waits[data-front="ln-cst"]'), started: !!q('.ls-world .ls-node[data-front="ln-cst"]') };
}

async function pillPart(env: SendAuditEnv, out: Record<string, unknown>) {
  const pill = await until(() => q(`.ls-wire-labels .ls-wire-pill[data-wire="${SEND_WIRE}"]`), "the wire's pill");
  const r = pill.getBoundingClientRect();
  out.pill = { text: pill.textContent, onScreen: r.width > 0 && r.top >= 0 && r.bottom <= innerHeight, band: q(".ls-viewport")?.className.match(/ls-band-(\w+)/)?.[1] ?? null };
  // only the wires holding a message for you have one: none of the lanes' others
  out.lanePills = [...document.querySelectorAll<HTMLElement>(".ls-wire-pill")].map((p) => p.dataset.wire).filter((w) => w?.startsWith("lw"));
  out.sent = await sendFrom(env, pill);
  out.after = { pill: !!q(`.ls-wire-pill[data-wire="${SEND_WIRE}"]`) };
}

async function needsPart(env: SendAuditEnv, out: Record<string, unknown>) {
  // off the landscape: its Send needs nothing of it
  q('.topbar .tab[data-tab="dashboard"]')?.click();
  await until(() => q('.topbar .tab.on[data-tab="dashboard"]'), "the Dashboard tab");
  await sleep(600);
  q(".ny-btn")?.click();
  const send = await until(() => q(`.ny-tray .ny-item[data-item="wire:${SEND_WIRE}"] button[data-action="send"]`), "the wire's Send in Needs you");
  await sleep(1_000);
  const list = q(".ny-tray .ny-list")!;
  const groups: { name: string | null; note: string | null; items: string[] }[] = [];
  for (const el of list.children) {
    const h = el as HTMLElement;
    if (h.classList.contains("ny-group")) groups.push({ name: h.querySelector(".ny-gname")?.textContent ?? null, note: h.querySelector(".ny-gnote")?.textContent ?? null, items: [] });
    else if (h.classList.contains("ny-item")) groups.at(-1)?.items.push(h.dataset.item!);
  }
  const item = send.closest<HTMLElement>(".ny-item")!;
  out.groups = groups;
  out.item = { text: item.querySelector(".ny-text")?.textContent ?? null, meta: item.querySelector(".ny-kind")?.textContent ?? null, pipe: item.dataset.pipe ?? null };
  out.sent = await sendFrom(env, send);
  out.after = { tab: q(".topbar .tab.on")?.dataset.tab ?? null, popover: !!q(".wg-pop"), item: !!q(`.ny-tray .ny-item[data-item="wire:${SEND_WIRE}"]`) };
}

async function bannerPart(env: SendAuditEnv, out: Record<string, unknown>) {
  const banner = await until(() => q(".ls-focus .ls-sendbanner"), "the focus banner");
  await sleep(800);
  const term = q(".ls-focus .ls-term");
  out.banner = {
    rows: [...banner.querySelectorAll<HTMLElement>(".sb-box")].map((r) => ({ text: r.querySelector(".sb-t")?.textContent ?? null, dir: r.dataset.dir ?? null, wire: r.dataset.wire ?? null, buttons: [...r.querySelectorAll("button")].map((b) => b.textContent) })),
    height: Math.round(banner.getBoundingClientRect().height),
    // above the terminal, under the header
    aboveTerm: !!term && banner.getBoundingClientRect().bottom <= term.getBoundingClientRect().top + 0.5,
  };
  out.sent = await sendFrom(env, banner.querySelector<HTMLElement>('.sb-box button[data-act="send"]')!);
  out.after = { banner: !!q(".ls-focus .ls-sendbanner") };
}

export function runSendAudit(env: SendAuditEnv, part: string): void {
  const write = (o: unknown) => {
    const el = document.createElement("script");
    el.type = "application/json";
    el.id = "mb-send-audit";
    el.textContent = JSON.stringify(o);
    document.body.appendChild(el);
  };
  env.waitFor(".ls-world .ls-ghost", async () => {
    const out: Record<string, unknown> = {};
    try {
      await sleep(1_800);
      if (part === "card") await cardPart(env, out);
      else if (part === "pill") await pillPart(env, out);
      else if (part === "needs") await needsPart(env, out);
      else if (part === "banner") await bannerPart(env, out);
      else throw new Error(`no part ${part}`);
    } catch (e) {
      out.error = e instanceof Error ? `${e.message}\n${e.stack ?? ""}` : String(e);
    }
    write(out);
  });
}
