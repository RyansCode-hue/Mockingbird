/**
 * A pipeline's view opened from the canvas, Save as template from its ⋯, moving a wire's end by dragging it, and
 * not-started steps selected, in the UI preview (PipelineView.tsx, Landscape.tsx). `?landscapePanelAudit=<part>` (with
 * `?lsWires&lsPlan=pipeline&lsLaid&lsModels`, laidPipeline's Orchestrator and its four not-started steps; the parts that
 * work in the view add `focusTool=pipeline`, which opens it from its frame) works it with the page's own events and
 * reports into <script id="mb-landscape-panel-audit"> for test/uiPipelinePanel.test.ts:
 * - =open: Pipeline… in the area's ⋯ opens its view, whose Edit turns on Edit mode; Open pipeline in a card's menu keeps it;
 * - =template: Save as template, what's simplified said, saved, then saved again under its name with Replace;
 * - =templaterows (with `lsLaid=uneven`): its tickets' rows differ: another row kept, a Once per ticket box unticked and ticked, saved;
 * - =drag: a wire's arrowhead dragged onto another step moves it; Esc, and a drop on nothing, leave it;
 * - =select: a not-started step clicked is selected with its bar, ⇧-click adds another, a workspace clicked lets them go;
 * - =shot, =saveshot: the view, Save as template's dialog, for --shot.
 */

interface Env {
  calls: { fn: string; args: unknown[] }[];
  waitFor: (selector: string, then: (el: HTMLElement) => void, tries?: number) => void;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const menuRow = (label: string) => [...document.querySelectorAll<HTMLButtonElement>(".mb-ctx:not(.mb-ghost) button")].find((b) => b.querySelector(".mb-ctx-t")?.textContent === label) ?? null;
const menuLabels = () => [...document.querySelectorAll(".mb-ctx:not(.mb-ghost) button .mb-ctx-t")].map((t) => t.textContent);
const ghost = (id: string) => document.querySelector<HTMLElement>(`.ls-ghost[data-front="${CSS.escape(id)}"]`);
const node = (id: string) => document.querySelector<HTMLElement>(`.ls-node[data-ws="${CSS.escape(id)}"]`);
/** The pipeline's view. */
const panel = () => document.querySelector<HTMLElement>(".pv[data-pipe]");
const noteNow = () => document.querySelector<HTMLElement>(".ls-note")?.firstChild?.textContent ?? null;
const undoNote = () => [...document.querySelectorAll<HTMLButtonElement>(".ls-note-act")].find((b) => b.textContent === "Undo") ?? null;
async function until<T>(read: () => T | null | undefined | false, what: string, tries = 40): Promise<T> {
  for (let i = 0; i < tries; i++) {
    const v = read();
    if (v) return v;
    await sleep(100);
  }
  throw new Error(`waited for ${what}`);
}
/** Set an input's or a textarea's value as typing does, for React to hear. */
function typeIn(el: HTMLInputElement | HTMLTextAreaElement, text: string): void {
  const proto = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
  Object.getOwnPropertyDescriptor(proto, "value")!.set!.call(el, text);
  el.dispatchEvent(new Event("input", { bubbles: true }));
}
const key = (el: Element, k: string, more: KeyboardEventInit = {}) => el.dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true, ...more }));
const since = (env: Env, mark: number, fn: string) => env.calls.slice(mark).filter((c) => c.fn === fn).map((c) => c.args);
const links = async (): Promise<Record<string, { from: string; to: string; type: string }>> => ((await (window as any).mb.wiresGet()) as any).book.links;
const wireId = async (from: string, to: string) => Object.entries(await links()).find(([, w]) => w.from === from && w.to === to && w.type === "handoff")?.[0] ?? null;
/** A Select's list opened and the option labelled `label` (or ending so) picked; the options as they were, each with whether it's off. */
async function pickIn(select: HTMLElement, label: string | null): Promise<{ label: string | null; off: boolean }[]> {
  select.click();
  const list = await until(() => document.querySelector<HTMLElement>(".mb-listbox"), "a picker's list");
  const opts = [...list.querySelectorAll<HTMLElement>(".mb-opt")];
  const shown = opts.map((o) => ({ label: o.querySelector(".mb-opt-label")?.textContent?.replace("✓", "") ?? null, off: o.classList.contains("disabled") }));
  if (label === null) {
    key(list, "Escape");
    document.body.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true }));
  } else opts.find((o) => o.querySelector(".mb-opt-label")?.textContent?.replace("✓", "").endsWith(label))!.click();
  await sleep(300);
  return shown;
}
async function relayout(): Promise<void> {
  node("pp-orch")!.querySelector<HTMLElement>(".ls-more")!.click();
  await until(() => menuRow("Re-lay out pipeline"), "Re-lay out pipeline in the Orchestrator's menu").then((b) => b.click());
  await sleep(700);
}
const point = (el: Element) => {
  const r = el.getBoundingClientRect();
  return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
};

async function openAudit(_env: Env, out: Record<string, unknown>): Promise<void> {
  const more = await until(() => document.querySelector<HTMLElement>('.ls-area[data-area="5115"] .ls-ah-more'), "#5115's ⋯");
  more.click();
  await until(() => menuRow("Pipeline…"), "Pipeline… in #5115's ⋯").then((b) => b.click());
  const view = await until(() => document.querySelector<HTMLElement>(".pv[data-pipe]"), "the pipeline's view", 60);
  await sleep(500);
  out.head = [view.querySelector(".pv-name")?.textContent, view.querySelector('[data-act="edit"]')?.textContent];
  // its ⋯: Re-lay out on the canvas and Save as template
  view.querySelector<HTMLElement>('[data-act="view-more"]')!.click();
  await until(() => document.querySelector(".pv-menu [data-item]"), "the view's ⋯");
  out.more = [...document.querySelectorAll(".pv-menu [data-item]")].map((i) => (i as HTMLElement).dataset.item);
  key(document.querySelector(".pv-menu")!, "Escape");
  await sleep(200);
  view.querySelector<HTMLElement>('[data-act="edit"]')!.click();
  await until(() => view.querySelector(".pe-bar"), "Edit mode's toolbar", 60);
  out.toolbar = [...view.querySelectorAll(".pe-bar button")].map((b) => (b as HTMLElement).dataset.act);
  out.runControls = !!view.querySelector('[data-slot="run-controls"]');
  out.rows = [...view.querySelectorAll(".pv-step .pv-st")].map((t) => t.textContent);
  // a card's own menu opens it too: the one view, on the same pipeline, still editing
  ghost("pp-c1")!.querySelector<HTMLElement>(".ls-more")!.click();
  await until(() => menuRow("Edit…"), "Coder 5115's menu");
  out.cardMenu = menuLabels();
  menuRow("Open pipeline")?.click();
  await sleep(400);
  out.windows = document.querySelectorAll(".pv").length;
  out.stillEditing = !!document.querySelector(".pv .pe-bar");
  out.oldWindows = document.querySelectorAll('.ls-window[data-tool="pipeline"]').length;
}

/** Save as template… in the view's ⋯. */
async function saveFromView(): Promise<void> {
  const view = await until(panel, "the pipeline's view", 60);
  view.querySelector<HTMLElement>('[data-act="view-more"]')!.click();
  (await until(() => document.querySelector<HTMLElement>('.pv-menu [data-item="save-template"]'), "Save as template… in the view's ⋯")).click();
}

async function templateAudit(env: Env, out: Record<string, unknown>): Promise<void> {
  const mark = env.calls.length;
  await saveFromView();
  const dlg = await until(() => document.querySelector<HTMLElement>(".tp-save"), "Save as template");
  out.drafted = since(env, mark, "templatesDraft");
  out.notes = [...dlg.querySelectorAll("[data-note]")].map((n) => n.textContent);
  out.keep = dlg.querySelector("[data-rows]")?.textContent ?? null;
  out.boxes = [...dlg.querySelectorAll<HTMLElement>(".tp-step")].map((s) => [s.querySelector<HTMLInputElement>(".tp-name-edit")?.value ?? null, ((b) => (b ? b.checked : null))(s.querySelector<HTMLInputElement>(".tp-per input"))]);
  out.name = dlg.querySelector<HTMLInputElement>(".tp-name-in")?.value ?? null;
  out.button = dlg.querySelector('[data-act="save"], [data-act="replace"]')?.textContent ?? null;
  typeIn(dlg.querySelector<HTMLInputElement>(".tp-name-in")!, "Orchestrated pair");
  // the dialog lets go of clicks for a moment after it opens
  await sleep(800);
  dlg.querySelector<HTMLElement>('[data-act="save"]')!.click();
  await sleep(600);
  out.saved = since(env, mark, "templatesSave").map((a) => [
    a[0],
    (a[1] as { steps: { name: string; role?: string; perTicket?: true }[] }).steps.map((s) => (s.role ? `${s.name} (${s.role})` : s.perTicket ? `${s.name} (per ticket)` : s.name)),
    (a[1] as { wires: { type: string }[] }).wires.map((w) => w.type),
  ]);
  out.closed = !document.querySelector(".tp-save");
  out.note = noteNow();
  // again, under the same name: Replace writes over it
  await saveFromView();
  const again = await until(() => document.querySelector<HTMLElement>(".tp-save"), "Save as template again");
  typeIn(again.querySelector<HTMLInputElement>(".tp-name-in")!, "orchestrated pair");
  await until(() => again.querySelector('[data-act="replace"]'), "Replace in Save's place", 30);
  out.replaceNote = again.querySelector('[data-note="replace"]')?.textContent ?? null;
  out.replaceButton = again.querySelector('[data-act="replace"]')?.textContent ?? null;
  await sleep(800);
  const mark2 = env.calls.length;
  again.querySelector<HTMLElement>('[data-act="replace"]')!.click();
  await sleep(600);
  const list = (await (window as any).mb.templatesList()) as { templates: { template: { id: string; name: string } }[] };
  out.updated = since(env, mark2, "templatesUpdate").map((a) => [typeof a[0] === "string" && a[0] === list.templates[0]?.template.id, a[1]]);
  out.savedAgain = since(env, mark2, "templatesSave").length;
  out.list = list.templates.map((t) => t.template.name);
  out.replacedNote = noteNow();
}

/**
 * Save as template from ?lsLaid=uneven's pipeline, whose tickets' rows differ: the row kept said and offered, another
 * chosen (drafted again), a step's Once per ticket box unticked (refused, Save off) and ticked again, then saved.
 */
async function templateRowsAudit(env: Env, out: Record<string, unknown>): Promise<void> {
  const mark = env.calls.length;
  await saveFromView();
  const dlg = await until(() => document.querySelector<HTMLElement>(".tp-save"), "Save as template");
  const boxes = () => [...dlg.querySelectorAll<HTMLElement>(".tp-step")].map((s) => [s.querySelector<HTMLInputElement>(".tp-name-edit")?.value ?? null, ((b) => (b ? b.checked : null))(s.querySelector<HTMLInputElement>(".tp-per input"))]);
  const keep = () => dlg.querySelector<HTMLElement>("[data-rows] .tp-row");
  await until(keep, "the row it keeps");
  out.notes = [...dlg.querySelectorAll("[data-note]")].map((n) => n.textContent);
  out.keep = keep()?.querySelector(".mb-select-val")?.textContent ?? null;
  out.boxes = boxes();
  out.drafted = since(env, mark, "templatesDraft");
  out.options = await pickIn(keep()!, "#5110's row");
  await until(() => since(env, mark, "templatesDraft").length > 1 && keep()?.textContent?.startsWith("#5110"), "the draft of #5110's row", 30);
  await sleep(300);
  out.redrafted = since(env, mark, "templatesDraft")[1];
  out.notesAfter = [...dlg.querySelectorAll("[data-note]")].map((n) => n.textContent);
  out.boxesAfter = boxes();
  // the Verifier run once while it works in its Coder's folder, which there's one of for each ticket: refused
  const verifier = () => [...dlg.querySelectorAll<HTMLElement>(".tp-step")].find((s) => s.querySelector<HTMLInputElement>(".tp-name-edit")?.value.startsWith("Verifier"))!.querySelector<HTMLInputElement>(".tp-per input")!;
  verifier().click();
  await sleep(300);
  const save = () => dlg.querySelector<HTMLButtonElement>('[data-act="save"]')!;
  out.unticked = { rules: dlg.querySelector('[data-flag="rules"]')?.textContent ?? null, off: save().disabled, title: save().title || null };
  verifier().click();
  await sleep(300);
  out.ticked = { rules: dlg.querySelector('[data-flag="rules"]')?.textContent ?? null, off: save().disabled };
  typeIn(dlg.querySelector<HTMLInputElement>(".tp-name-in")!, "Coder and Verifier each");
  await sleep(800);
  save().click();
  await sleep(600);
  out.saved = since(env, mark, "templatesSave").map((a) => (a[1] as { steps: { name: string; perTicket?: true; role?: string }[] }).steps.map((s) => [s.name, s.role ?? (s.perTicket ? "per ticket" : "once")]));
  out.closed = !document.querySelector(".tp-save");
}

async function dragAudit(env: Env, out: Record<string, unknown>): Promise<void> {
  await until(() => node("pp-orch"), "the Orchestrator");
  await relayout();
  const id = (await wireId("pp-orch", "pp-c1"))!;
  const vp = document.querySelector<HTMLElement>(".ls-viewport")!;
  const arrowhead = () => {
    const p = document.querySelector<SVGPathElement>(`.ls-wires g[data-wire="${CSS.escape(id)}"] path.line`)!;
    const m = p.getScreenCTM()!;
    // a few screen px back from its tip, on the arrowhead, clear of the card it points at
    const back = 5 / m.a;
    return p.getPointAtLength(Math.max(0, p.getTotalLength() - back)).matrixTransform(m);
  };
  const init = { bubbles: true, cancelable: true, pointerId: 41, button: 0, buttons: 1 };
  const drag = async (to: { x: number; y: number } | null, before?: () => void) => {
    const a = arrowhead();
    const under = document.elementFromPoint(a.x, a.y) ?? vp;
    under.dispatchEvent(new PointerEvent("pointerdown", { ...init, clientX: a.x, clientY: a.y }));
    const b = to ?? { x: a.x, y: a.y };
    for (let i = 1; i <= 6; i++) {
      window.dispatchEvent(new PointerEvent("pointermove", { ...init, clientX: a.x + ((b.x - a.x) * i) / 6, clientY: a.y + ((b.y - a.y) * i) / 6 }));
      await sleep(30);
    }
    before?.();
    window.dispatchEvent(new PointerEvent("pointerup", { ...init, buttons: 0, clientX: b.x, clientY: b.y }));
    await sleep(500);
  };
  out.pressedOn = (document.elementFromPoint(arrowhead().x, arrowhead().y) as HTMLElement | null)?.className?.toString() ?? null;
  // Esc as it's dragged: nothing moves
  let mark = env.calls.length;
  await drag(point(ghost("pp-v1")!), () => {
    out.hotWhileDragging = document.querySelector<HTMLElement>(".ls-wire-hot")?.hidden === false;
    out.faintWhileDragging = !!document.querySelector(".ls-wires g.ls-wire.moving");
    key(window as unknown as Element, "Escape");
  });
  out.escCalls = since(env, mark, "wiresRepoint");
  out.faintAfter = !!document.querySelector(".ls-wires g.ls-wire.moving");
  // dropped on nothing: nothing moves. Nothing is the canvas clear of every card, from the view's lower right
  const empty = (() => {
    const r = vp.getBoundingClientRect();
    for (let y = r.bottom - 200; y > r.top + 40; y -= 24)
      for (let x = r.right - 30; x > r.left + 30; x -= 24) {
        const el = document.elementFromPoint(x, y);
        if (el && (el === vp || el.closest(".ls-world")) && !el.closest(".ls-node, .ls-ghost, .ls-window, .ls-acard")) return { x, y };
      }
    throw new Error("the view has no canvas clear of the cards to drop on");
  })();
  mark = env.calls.length;
  await drag(empty);
  out.nothingCalls = since(env, mark, "wiresRepoint");
  // dropped on another step: the wire moves there, with Undo
  mark = env.calls.length;
  await drag(point(ghost("pp-v1")!));
  out.calls = since(env, mark, "wiresRepoint");
  out.after = (await links())[id];
  out.note = noteNow();
  out.undo = !!undoNote();
}

async function selectAudit(_env: Env, out: Record<string, unknown>): Promise<void> {
  const c1 = await until(() => ghost("pp-c1"), "Coder 5115's card");
  const click = (el: Element, shift = false) => {
    const at = el.querySelector(".lg-line") ?? el;
    const p = point(at);
    const init = { bubbles: true, cancelable: true, pointerId: 51, button: 0, buttons: 1, clientX: p.x, clientY: p.y, shiftKey: shift };
    at.dispatchEvent(new PointerEvent("pointerdown", init));
    window.dispatchEvent(new PointerEvent("pointerup", { ...init, buttons: 0 }));
  };
  click(c1);
  await sleep(400);
  out.selected = [...document.querySelectorAll(".ls-ghost.selected")].map((g) => (g as HTMLElement).dataset.front);
  const bar = document.querySelector<HTMLElement>(".ls-selbar");
  out.bar = bar?.getAttribute("aria-label") ?? null;
  out.barKeys = [...(bar?.querySelectorAll("[data-k]") ?? [])].map((k) => (k as HTMLElement).dataset.k).filter((k) => !k!.startsWith("$"));
  out.barChip = bar?.querySelector("[data-model]")?.textContent ?? null;
  click(ghost("pp-c2")!, true);
  await sleep(400);
  out.both = [...document.querySelectorAll(".ls-ghost.selected")].map((g) => (g as HTMLElement).dataset.front);
  const bar2 = document.querySelector<HTMLElement>(".ls-selbar");
  out.bar2 = bar2?.getAttribute("aria-label") ?? null;
  out.bar2Text = bar2?.querySelector(".ls-sb-name")?.textContent ?? null;
  out.bar2Keys = [...(bar2?.querySelectorAll("[data-k]") ?? [])].map((k) => (k as HTMLElement).dataset.k).filter((k) => !k!.startsWith("$"));
  // a workspace clicked is the selection now
  const head = node("pp-orch")!.querySelector(".ls-head") ?? node("pp-orch")!;
  const p = point(head);
  const init = { bubbles: true, cancelable: true, pointerId: 52, button: 0, buttons: 1, clientX: p.x, clientY: p.y };
  head.dispatchEvent(new PointerEvent("pointerdown", init));
  window.dispatchEvent(new PointerEvent("pointerup", { ...init, buttons: 0 }));
  await sleep(400);
  out.afterWorkspace = [...document.querySelectorAll(".ls-ghost.selected")].map((g) => (g as HTMLElement).dataset.front);
  out.workspaceSelected = node("pp-orch")?.classList.contains("selected") ?? null;
}

export function runPanelAudit(env: Env, part: string): void {
  const report = (out: unknown) => {
    const tag = document.createElement("script");
    tag.type = "application/json";
    tag.id = "mb-landscape-panel-audit";
    tag.textContent = JSON.stringify(out);
    document.body.appendChild(tag);
  };
  env.waitFor(".ls-world .ls-ghost.planned", async () => {
    const out: Record<string, unknown> = { part };
    try {
      await sleep(1200);
      if (part === "open") await openAudit(env, out);
      else if (part === "template") await templateAudit(env, out);
      else if (part === "templaterows") await templateRowsAudit(env, out);
      else if (part === "drag") await dragAudit(env, out);
      else if (part === "select") await selectAudit(env, out);
      else if (part === "saveshot") await saveFromView();
      else if (part !== "shot") throw new Error(`there's no part ${part}`);
    } catch (err) {
      out.error = err instanceof Error ? err.message : String(err);
    }
    report(out);
  });
}
