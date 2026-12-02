/**
 * The Pipelines list, a pipeline's view, its frames on the canvas and a ticket's Stages from them, in the UI preview
 * (PipelinesPanel.tsx, PipelineView.tsx, PipelineFrames.tsx, StageNext.tsx). `?pipelinesAudit=<part>` works them with
 * the page's own events and reports into <script id="mb-pipelines-audit"> for test/uiPipelines.test.ts:
 * - =list (with ?pipes=list): the groups and rows; a ticket group's next step moves its stage (pipeline:stage);
 * - =broken, =empty (with ?pipes=broken / =empty): what the list says for each;
 * - =open (with ?lsWires&lsPlan=lanes&lsLaid): the view from the list, closed, then from ⌘K, and from a frame's Open;
 * - =send (same): Send on the selected handoff, as shown and then edited;
 * - =frames (same): each frame, and a row's double-click bringing its frame into view;
 * - =strip (same, with ?lsFocus=ln-pathlight): the stage chip at the strip's end opens Stages;
 * - =header: the focus header's chip on a workspace with no wires (?lsFocus=s1), and an area header's Stages.
 */

interface Env {
  calls: { fn: string; args: unknown[] }[];
  waitFor: (selector: string, then: (el: HTMLElement) => void, tries?: number) => void;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
async function until<T>(read: () => T | null | undefined | false, what: string, tries = 50): Promise<T> {
  for (let i = 0; i < tries; i++) {
    const v = read();
    if (v) return v;
    await sleep(100);
  }
  throw new Error(`waited for ${what}`);
}
const q = <E extends HTMLElement = HTMLElement>(sel: string, from: ParentNode = document): E | null => from.querySelector<E>(sel);
const qa = (sel: string, from: ParentNode = document) => [...from.querySelectorAll<HTMLElement>(sel)];
const text = (el: Element | null | undefined) => el?.textContent?.trim() ?? null;
const since = (env: Env, mark: number, fn: string) => env.calls.slice(mark).filter((c) => c.fn === fn).map((c) => c.args);
/** A click that counts as aimed (useArrivalGuard lets go of one too soon after what it's on appeared). */
async function aimed(el: HTMLElement): Promise<void> {
  await sleep(450);
  el.click();
}
function typeIn(el: HTMLInputElement | HTMLTextAreaElement, value: string): void {
  const proto = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
  Object.getOwnPropertyDescriptor(proto, "value")!.set!.call(el, value);
  el.dispatchEvent(new Event("input", { bubbles: true }));
}
async function openList(): Promise<void> {
  const b = await until(() => q('.ab-btn[data-view="pipelines"]'), "the rail's Pipelines");
  if (b.getAttribute("aria-pressed") !== "true") b.click();
  await until(() => q(".pipes"), "the Pipelines list");
}
const row = (id: string) => q(`.pipes-row[data-pipe="${CSS.escape(id)}"]`);
const LANES = "pipe-ln-orch";

async function listAudit(env: Env, out: Record<string, unknown>): Promise<void> {
  await openList();
  await until(() => qa(".pipes-row").length, "the list's rows");
  out.count = text(q(".pipes-count"));
  out.groups = qa(".pipes-group").map((g) => ({
    area: g.dataset.area,
    title: text(q(".pipes-gt", g)),
    stage: text(q(".pipes-gh .chip.stage, .pipes-gh .pipes-stages", g)),
    next: qa(".pipes-next button", g).map((b) => text(b)),
    rows: qa(".pipes-row", g).map((r) => ({ id: r.dataset.pipe, name: text(q(".pipes-name", r)), needs: text(q(".pipes-needs", r)), sub: text(q(".pipes-sub", r)) })),
  }));
  out.broken = !!q(".pipes-broken");
  // #5101's next step is a pull request (the dialog's form); #5102's a plain stage move, made here
  const mark = env.calls.length;
  const next = await until(() => q('.pipes-group[data-area="5102"] .pipes-next button[data-next="stage"]'), "#5102's next step");
  out.nextLabel = text(next);
  await aimed(next);
  await sleep(400);
  out.stageCalls = since(env, mark, "pipelineStage");
  out.dialogAfterMove = !!q(".pl-modal");
  const pr = q('.pipes-group[data-area="5101"] .pipes-next button[data-next="pr"]');
  if (pr) {
    await aimed(pr);
    const dlg = await until(() => q(".pl-modal"), "the Stages dialog");
    out.prDialog = { title: text(q("h3", dlg)), prForm: !!q(".pl-form, .pl-pr", dlg) };
  }
}

async function brokenAudit(_env: Env, out: Record<string, unknown>): Promise<void> {
  await openList();
  await sleep(600);
  out.broken = text(q(".pipes-broken"));
  out.empty = text(q(".pipes-empty"));
  out.rows = qa(".pipes-row").length;
  out.ticketGroups = qa(".pipes-group").map((g) => g.dataset.area);
}

async function closeView(): Promise<void> {
  q<HTMLButtonElement>(".pv .pv-head .pv-x")?.click();
  await until(() => !q(".pv"), "the view to close");
}

async function openAudit(_env: Env, out: Record<string, unknown>): Promise<void> {
  await openList();
  (await until(() => row(LANES), "the lanes' row")).click();
  const v = await until(() => q(".pv[data-pipe]"), "the view");
  await until(() => qa(".pv-step").length, "its run sheet");
  out.fromList = {
    pipe: v.dataset.pipe,
    name: text(q(".pv-name")),
    origin: text(q(".pv-origin")),
    lanes: qa(".pv-lane").map((l) => ({ ticket: l.dataset.ticket, stage: text(q(".chip.stage, .pv-stages", l)) })),
    progress: text(q(".pv-progress")),
    steps: qa(".pv-step").map((s) => ({ id: s.dataset.step, state: text(q(".pv-state", s)) })),
    wires: qa(".pv-wire").map((w) => ({ id: w.dataset.wire, tone: w.dataset.tone, state: text(q(".pv-state", w)) })),
    runSlot: !!q('.pv-head [data-slot="run-controls"]'),
    activity: qa(".pv-act-t").map((a) => text(a)),
    current: row(LANES)?.getAttribute("aria-current") ?? null,
  };
  await closeView();
  // ⌘K: Pipeline · <its name>
  document.body.dispatchEvent(new KeyboardEvent("keydown", { key: "k", metaKey: true, bubbles: true, cancelable: true }));
  const input = await until(() => q<HTMLInputElement>(".palette input"), "⌘K");
  typeIn(input, "Pipeline · Backoffice");
  await sleep(250);
  const pick = qa(".palette .row").find((r) => text(r)?.startsWith("Pipeline · Backoffice onto VMs"));
  out.paletteRow = text(pick);
  pick?.dispatchEvent(new MouseEvent("mousedown", { bubbles: true, cancelable: true }));
  out.fromPalette = (await until(() => q(".pv[data-pipe]"), "the view from ⌘K", 30)).dataset.pipe;
  await closeView();
  // a frame's Open
  q<HTMLButtonElement>(`.pf-frame[data-pipe="${LANES}"] .pf-open`)?.click();
  out.fromFrame = (await until(() => q(".pv[data-pipe]"), "the view from its frame", 30)).dataset.pipe;
  // Esc closes it
  window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
  await sleep(200);
  out.escClosed = !q(".pv");
}

async function sendAudit(env: Env, out: Record<string, unknown>): Promise<void> {
  await openList();
  (await until(() => row(LANES), "the lanes' row")).click();
  const shown = await until(() => q('.pv-shown[data-shown="lw3"]'), "the handoff waiting, selected");
  out.shown = { title: text(q(".pv-shown-t", shown)), body: text(q(".pv-msg", shown)), note: text(q(".pv-shown-note", shown)) };
  // edited, then sent: exactly what's in the box goes
  await aimed(q<HTMLButtonElement>('[data-act="edit-message"]', shown)!);
  const box = await until(() => q<HTMLTextAreaElement>(".pv-msg-edit"), "the message box");
  const edited = `${box.value}\n\nAlso keep the old socket path for a day.`;
  typeIn(box, edited);
  await sleep(100);
  const mark = env.calls.length;
  await aimed(q<HTMLButtonElement>('.pv-shown [data-act="send"]')!);
  await sleep(900);
  const sent = since(env, mark, "wiresSend");
  out.sent = sent.map((a) => ({ wire: a[0], pending: a[1], exact: a[2] === edited }));
  out.said = text(q(".pv-said"));
  await sleep(600);
  out.after = qa(".pv-wire").find((w) => w.dataset.wire === "lw3")?.querySelector(".pv-state")?.textContent ?? null;
}

async function framesAudit(_env: Env, out: Record<string, unknown>): Promise<void> {
  const frame = await until(() => q(`.pf-frame[data-pipe="${LANES}"]`), "the lanes' frame");
  out.frames = qa(".pf-frame").map((f) => ({ pipe: f.dataset.pipe, area: f.dataset.area, label: text(q(".pf-label", f)) }));
  out.you = text(q(".pf-you", frame));
  const vp = q(".ls-viewport")!.getBoundingClientRect();
  const inside = () => {
    const r = q(`.pf-frame[data-pipe="${LANES}"]`)!.getBoundingClientRect();
    return r.left >= vp.left - 1 && r.right <= vp.right + 1 && r.top >= vp.top - 1 && r.bottom <= vp.bottom + 1;
  };
  out.insideBefore = inside();
  await openList();
  (await until(() => row(LANES), "the lanes' row")).dispatchEvent(new MouseEvent("dblclick", { bubbles: true }));
  await sleep(1500);
  out.insideAfter = inside();
  out.viewOpen = !!q(".pv");
}

async function stripAudit(_env: Env, out: Record<string, unknown>): Promise<void> {
  const chip = await until(() => q<HTMLButtonElement>(".ls-focus .ls-strip .ls-strip-trail .chip.stage"), "the strip's stage chip", 80);
  out.chip = text(chip);
  out.headerChip = !!q(".ls-focus .ls-fhead .chip.stage");
  chip.click();
  const dlg = await until(() => q(".pl-modal"), "the Stages dialog");
  out.dialog = text(q("h3", dlg));
}

async function headerAudit(_env: Env, out: Record<string, unknown>): Promise<void> {
  const chip = await until(() => q<HTMLButtonElement>(".ls-focus .ls-fhead .chip.stage"), "the focus header's stage chip", 80);
  out.headerChip = text(chip);
  out.strip = !!q(".ls-focus .ls-strip");
  chip.click();
  out.dialog = text(q("h3", await until(() => q(".pl-modal"), "the Stages dialog")));
}

async function areaAudit(_env: Env, out: Record<string, unknown>): Promise<void> {
  // #5110's ticket isn't tracked yet: its header says Stages; #5101's shows its stage. Gone to from the tree, where the
  // header is drawn
  const read = async (area: string) => {
    q(`.area-tree .lt-area[data-area="${area}"] .lt-head`)?.click();
    const h = await until(() => q(`.ls-area[data-area="${area}"] .ls-ah`), `${area}'s header`, 60);
    await sleep(500);
    return qa(".ls-ah-btn, .ls-ah-stage", h).map((b) => ({ text: text(b), tip: b.dataset.tip ?? null }));
  };
  out.a5110 = await read("5110");
  const stages = qa(`.ls-area[data-area="5110"] .ls-ah-btn`).find((b) => text(b) === "Stages");
  stages?.click();
  out.dialog = text(q("h3", await until(() => q(".pl-modal"), "the Stages dialog")));
  window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
  await until(() => !q(".pl-modal"), "the dialog to close");
  out.a5101 = await read("5101");
}

export function runPipelinesAudit(env: Env, part: string): void {
  const report = (out: unknown) => {
    const tag = document.createElement("script");
    tag.type = "application/json";
    tag.id = "mb-pipelines-audit";
    tag.textContent = JSON.stringify(out);
    document.body.appendChild(tag);
  };
  env.waitFor(".ls-world", async () => {
    const out: Record<string, unknown> = { part };
    try {
      await sleep(1200);
      if (part === "list") await listAudit(env, out);
      else if (part === "broken" || part === "empty") await brokenAudit(env, out);
      else if (part === "open") await openAudit(env, out);
      else if (part === "send") await sendAudit(env, out);
      else if (part === "frames") await framesAudit(env, out);
      else if (part === "strip") await stripAudit(env, out);
      else if (part === "header") await headerAudit(env, out);
      else if (part === "area") await areaAudit(env, out);
      else throw new Error(`there's no part ${part}`);
    } catch (err) {
      out.error = err instanceof Error ? err.message : String(err);
    }
    report(out);
  });
}
