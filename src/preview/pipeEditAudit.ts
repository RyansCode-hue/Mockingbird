/**
 * A pipeline's Edit mode in the UI preview (PipelineEditMode.tsx): `?pipeEditAudit=<part>` (with
 * `?lsWires&lsPlan=lanes&lsLaid&pipeView=pipe-ln-orch`, the laid-out lanes as the Pipelines mocks draw them; the parts
 * on a staged draft add `pipeEdit=…`, pipelinesStub.ts) works it with the page's own events and reports into
 * <script id="mb-pipe-edit-audit"> for test/uiPipelineEditMode.test.ts:
 * - =stage: a step put in between from a handoff's + Step, staged with no repo: Changes, Health's warning and its Fix,
 *   Apply (with its check's fingerprint), then Undo;
 * - =blocking: a wire with a message waiting removed: Health blocks Apply, red, saying why, with Send it first;
 * - =conflict (pipeEdit=conflict): Apply finds the pipeline changed: said, checked again, then applied;
 * - =failed (pipeEdit=failed): Apply fails at its second change: which, and that the first was taken back;
 * - =history (pipeEdit=history): History ▾ lists the Applies, Undo on the one that can be, the reason on the one that can't;
 * - =repoint (pipeEdit=canvas): on the canvas, a wire's arrowhead dragged: its valid drop targets lit, the rest dimmed;
 *   dropped, the move is staged, not made;
 * - =persist (pipeEdit=stale): a staged change that no longer applies dropped, said; what's staged kept across a view
 *   switch, and across the view closed and opened again;
 * - =repointshot (pipeEdit=canvas): a wire's arrowhead held over a step, for a screenshot.
 */

interface Env {
  calls: { fn: string; args: unknown[] }[];
  waitFor: (selector: string, then: (el: HTMLElement) => void, tries?: number) => void;
}

const PIPE = "pipe-ln-orch";
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
async function until<T>(read: () => T | null | undefined | false, what: string, tries = 60): Promise<T> {
  for (let i = 0; i < tries; i++) {
    const v = read();
    if (v) return v;
    await sleep(100);
  }
  throw new Error(`waited for ${what}`);
}
const q = <T extends Element = HTMLElement>(sel: string, root: ParentNode = document) => root.querySelector<T>(sel);
const view = () => q(`.pv[data-pipe="${PIPE}"]`);
const since = (env: Env, mark: number, fn: string) => env.calls.slice(mark).filter((c) => c.fn === fn).map((c) => c.args);
function typeIn(el: HTMLInputElement | HTMLTextAreaElement, text: string): void {
  const proto = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
  Object.getOwnPropertyDescriptor(proto, "value")!.set!.call(el, text);
  el.dispatchEvent(new Event("input", { bubbles: true }));
}
/** A Select's list opened and the option labelled `label` picked. */
async function pick(select: HTMLElement, label: string): Promise<void> {
  select.click();
  const list = await until(() => q(".mb-listbox"), "a picker's list");
  const opt = [...list.querySelectorAll<HTMLElement>(".mb-opt")].find((o) => o.querySelector(".mb-opt-label")?.textContent?.replace("✓", "").trim() === label);
  if (!opt) throw new Error(`no option ${label}`);
  opt.click();
  await sleep(200);
}
const lines = () => [...document.querySelectorAll<HTMLElement>(".pe-changes .pe-line")].map((l) => `${l.dataset.sign} ${l.querySelector(".pe-lt")?.textContent}`);
const problems = () =>
  [...document.querySelectorAll<HTMLElement>(".pe-health .pe-prob")].map((p) => ({ check: p.dataset.check, blocks: p.dataset.blocks === "true", text: p.querySelector(".pe-pt2")?.textContent, fix: p.querySelector("[data-act='fix']")?.textContent ?? null }));
const applyBtn = () => q<HTMLButtonElement>('.pe-bar [data-act="apply"]');
const notice = () => q(".pe-notice .pe-notice-t")?.textContent ?? null;
const staged = () => JSON.parse(localStorage.getItem("mb.pipeline.drafts") ?? "{}")[PIPE] ?? [];
/** Checked: the toolbar no longer says it's checking. */
const checked = () => !!q(".pe-bar .pe-count") && !q(".pe-bar .pe-count")!.textContent!.includes("checking");

async function editMode(): Promise<HTMLElement> {
  const v = await until(view, "the pipeline's view", 100);
  await until(() => q('[data-act="edit"]', v) || q(".pe-bar", v), "its Edit");
  q<HTMLElement>('[data-act="edit"]', v)?.click();
  await until(() => q(".pe-bar", v), "Edit mode's toolbar");
  return v;
}

async function stageAudit(env: Env, out: Record<string, unknown>): Promise<void> {
  const v = await editMode();
  out.empty = q(".pe-changes .pe-empty")?.textContent ?? null;
  out.applyOffEmpty = { off: applyBtn()?.disabled, tip: applyBtn()?.dataset.tip };
  // + Step on the handoff Production host → Data move
  q<HTMLElement>('.pv-wire[data-wire="lw7"] [data-act="insert-between"]', v)!.click();
  const dlg = await until(() => q(".se-dlg"), "the step's dialog");
  out.heading = q("h3", dlg)?.textContent ?? null;
  out.saveLabel = q('[data-act="save"]', dlg)?.textContent ?? null;
  out.fields = { mode: q(".se-mode .mb-select-val", dlg)?.textContent ?? null, repo: q(".se-repo .mb-select-val", dlg)?.textContent ?? null };
  typeIn(q<HTMLInputElement>('input[aria-label="Its name"]', dlg)!, "Security review");
  await pick(q(".se-repo", dlg)!, "No repo: your home folder");
  await sleep(100);
  const mark = env.calls.length;
  q<HTMLElement>('[data-act="save"]', dlg)!.click();
  await until(() => !q(".se-dlg"), "the dialog closed");
  await until(() => checked() && lines().length >= 2, "the draft checked");
  out.calls = { check: since(env, mark, "pipelinesCheck").length, insert: since(env, mark, "insertStep").length };
  out.staged = staged();
  out.lines = lines();
  out.count = q(".pe-bar .pe-count")?.textContent ?? null;
  out.newRow = q(".pv-step.pe-new .pv-state", v)?.textContent ?? null;
  out.problems = problems();
  out.applyOn = !applyBtn()?.disabled;
  // the repo's Fix
  q<HTMLElement>('.pe-prob[data-check="repo"] [data-act="fix"]')!.click();
  await until(() => checked() && !q('.pe-prob[data-check="repo"]'), "the Fix checked");
  out.fixed = staged();
  out.linesFixed = lines();
  out.problemsFixed = problems();
  out.passed = [...document.querySelectorAll(".pe-health .pe-ok")].map((o) => o.textContent?.replace("✓", "").trim());
  // Apply, with the fingerprint the last check gave
  const markApply = env.calls.length;
  const seen = (await (window as any).mb.pipelinesCheck(staged())).seen;
  applyBtn()!.click();
  await until(() => notice()?.startsWith("Applied"), "Applied");
  const applied = since(env, markApply, "pipelinesApply");
  out.apply = applied.map((a) => ({ id: a[0], ops: (a[1] as unknown[]).length, seenMatches: a[2] === seen }));
  out.appliedNotice = notice();
  out.stagedAfter = staged();
  out.linesAfter = lines();
  // its Undo, in the toolbar
  const undo = await until(() => q<HTMLButtonElement>('.pe-bar [data-act="undo-apply"]:not(:disabled)'), "the toolbar's Undo");
  const markUndo = env.calls.length;
  undo.click();
  await until(() => notice()?.startsWith("Undone"), "Undone");
  out.undo = since(env, markUndo, "pipelinesUndoApply").map((a) => [a[0], typeof a[1] === "string" && (a[1] as string).startsWith("applied-")]);
  out.undoneNotice = notice();
}

async function blockingAudit(_env: Env, out: Record<string, unknown>): Promise<void> {
  const v = await editMode();
  // Pathlight socket → CST on VMs has a message waiting: removing the wire would let it go
  q<HTMLElement>('.pv-wire[data-wire="lw3"] [data-act="remove-wire"]', v)!.click();
  await until(() => checked() && problems().length, "the removal checked");
  out.row = q('.pv-wire[data-wire="lw3"]', v)?.dataset.mark ?? null;
  out.lines = lines();
  out.problems = problems();
  out.healthLine = q(".pe-health .pe-ps")?.textContent ?? null;
  out.apply = { off: applyBtn()?.disabled, tip: applyBtn()?.dataset.tip };
  out.blockColour = getComputedStyle(q(".pe-prob.blocks .pe-pmark")!).color;
  out.red = getComputedStyle(document.documentElement).getPropertyValue("--red").trim();
  // Put back takes it out of the draft
  q<HTMLElement>('.pv-wire[data-wire="lw3"] [data-act="put-back"]', v)!.click();
  await sleep(300);
  out.afterPutBack = { staged: staged().length, apply: applyBtn()?.disabled };
}

async function conflictAudit(env: Env, out: Record<string, unknown>): Promise<void> {
  await editMode();
  await until(() => checked() && applyBtn() && !applyBtn()!.disabled, "the staged draft checked");
  const mark = env.calls.length;
  applyBtn()!.click();
  await until(() => q('.pe-notice[data-said="changed"]'), "review again");
  out.notice = notice();
  await until(() => since(env, mark, "pipelinesCheck").length > 0 && checked() && !applyBtn()!.disabled, "checked again");
  out.rechecked = since(env, mark, "pipelinesCheck").length;
  out.stagedKept = staged().length;
  applyBtn()!.click();
  await until(() => notice()?.startsWith("Applied"), "applied the second time");
  out.applies = since(env, mark, "pipelinesApply").length;
  out.seenMoved = ((a) => a.length === 2 && a[0][2] !== a[1][2])(since(env, mark, "pipelinesApply"));
  out.appliedNotice = notice();
}

async function failedAudit(env: Env, out: Record<string, unknown>): Promise<void> {
  await editMode();
  await until(() => checked() && applyBtn() && !applyBtn()!.disabled, "the staged draft checked");
  const mark = env.calls.length;
  applyBtn()!.click();
  await until(() => q('.pe-notice[data-said="failed"]'), "the failure said");
  out.calls = since(env, mark, "pipelinesApply").length;
  out.notice = notice();
  out.tone = q(".pe-notice")?.className ?? null;
  out.failedLine = ((l) => (l ? { op: l.dataset.op, text: l.querySelector(".pe-lt")?.textContent, says: l.querySelector(".pe-lfail")?.textContent } : null))(q<HTMLElement>(".pe-line.failed"));
  out.stagedKept = staged().length;
}

async function historyAudit(env: Env, out: Record<string, unknown>): Promise<void> {
  const v = await editMode();
  q<HTMLElement>('.pe-bar [data-act="history"]', v)!.click();
  const pop = await until(() => (document.querySelectorAll(".pe-hist-e").length ? q(".pe-hist") : null), "History ▾");
  const entries = () => [...document.querySelectorAll<HTMLElement>(".pe-hist-e")].map((e) => ({ token: e.dataset.token, undo: !!q('[data-act="history-undo"]', e), why: q(".pe-hist-why", e)?.textContent ?? null, lines: [...e.querySelectorAll(".pe-hist-l")].map((l) => l.textContent?.trim()) }));
  out.entries = entries();
  out.toolbarUndo = { shown: !!q('.pe-bar [data-act="undo-apply"]'), off: q<HTMLButtonElement>('.pe-bar [data-act="undo-apply"]')?.disabled ?? null };
  // the refused one, asked anyway: main's refusal comes back, nothing changes
  const refused = await (window as any).mb.pipelinesUndoApply(PIPE, "applied-h1");
  out.refused = refused;
  const mark = env.calls.length;
  q<HTMLElement>('.pe-hist-e[data-token="applied-h2"] [data-act="history-undo"]', pop)!.click();
  await until(() => notice()?.startsWith("Undone"), "Undone from History");
  out.undo = since(env, mark, "pipelinesUndoApply");
  await until(() => document.querySelectorAll(".pe-hist-e").length === 1, "History read again");
  out.entriesAfter = entries();
  out.toolbarUndoAfter = { shown: !!q('.pe-bar [data-act="undo-apply"]'), off: q<HTMLButtonElement>('.pe-bar [data-act="undo-apply"]')?.disabled ?? null, tip: q<HTMLElement>('.pe-bar [data-act="undo-apply"]')?.dataset.tip ?? null };
}

/** The screen point a few px back from wire `id`'s arrowhead. */
function arrowhead(id: string): { x: number; y: number } {
  const p = q<SVGPathElement>(`.ls-wires g[data-wire="${CSS.escape(id)}"] path.line`)!;
  const m = p.getScreenCTM()!;
  return p.getPointAtLength(Math.max(0, p.getTotalLength() - 5 / m.a)).matrixTransform(m);
}
const centre = (el: Element) => ((r) => ({ x: r.left + r.width / 2, y: r.top + r.height / 2 }))(el.getBoundingClientRect());

const init = { bubbles: true, cancelable: true, pointerId: 61, button: 0, buttons: 1 };
/** Wire `id`'s arrowhead pressed and pulled a little off it: its drag under way, the pointer where it's left. */
async function pressEnd(id: string): Promise<{ x: number; y: number }> {
  const a = arrowhead(id);
  (document.elementFromPoint(a.x, a.y) ?? q(".ls-viewport")!).dispatchEvent(new PointerEvent("pointerdown", { ...init, clientX: a.x, clientY: a.y }));
  for (let i = 1; i <= 4; i++) {
    window.dispatchEvent(new PointerEvent("pointermove", { ...init, clientX: a.x - 6 * i, clientY: a.y + 6 * i }));
    await sleep(30);
  }
  return { x: a.x - 24, y: a.y + 24 };
}
async function moveTo(from: { x: number; y: number }, to: { x: number; y: number }): Promise<void> {
  for (let i = 1; i <= 8; i++) {
    window.dispatchEvent(new PointerEvent("pointermove", { ...init, clientX: from.x + ((to.x - from.x) * i) / 8, clientY: from.y + ((to.y - from.y) * i) / 8 }));
    await sleep(30);
  }
}
/** The first card lit as a drop target whose middle isn't under anything floating over the canvas, the pipeline's own steps first. */
const reachableLit = (): HTMLElement | null =>
  [...document.querySelectorAll<HTMLElement>(".ls-world .ls-drop-ok")]
    .sort((a, b) => Number(!a.dataset.front?.startsWith("ln-")) - Number(!b.dataset.front?.startsWith("ln-")))
    .find((el) => {
      const c = centre(el);
      return el.contains(document.elementFromPoint(c.x, c.y));
    }) ?? null;

async function onCanvas(): Promise<void> {
  await editMode();
  await until(() => checked(), "the staged draft checked");
  q<HTMLElement>('.pv .pe-bar [data-act="canvas"]')!.click();
  await until(() => q(".pe-float .pe-bar") && !view(), "Edit mode over the canvas");
  // the camera flies to frame the pipeline: let it land
  await sleep(1500);
}

async function repointAudit(env: Env, out: Record<string, unknown>): Promise<void> {
  await onCanvas();
  out.float = { toolbar: !!q(".pe-float .pe-bar"), changes: !!q(".pe-float .pe-changes"), health: !!q(".pe-float .pe-health"), runSheet: !!q('.pe-float [data-act="run-sheet"]') };
  const mark = env.calls.length;
  // UAT host → Production host's arrowhead, at the top row
  const at = await pressEnd("lw6");
  await sleep(200);
  const holding = (el: Element) => (el as HTMLElement).dataset.front ?? null;
  out.lit = [...document.querySelectorAll(".ls-world .ls-drop-ok")].map(holding).sort();
  out.dimmed = [...document.querySelectorAll(".ls-world .ls-drop-dim")].map(holding).sort();
  out.repointing = q(".ls-viewport")?.classList.contains("ls-repointing") ?? null;
  out.dimOpacity = ((el) => (el ? getComputedStyle(el).opacity : null))(q(".ls-world .ls-drop-dim"));
  const target = reachableLit();
  if (!target) throw new Error("no lit card clear of the panels to drop on");
  out.target = holding(target);
  const to = centre(target);
  await moveTo(at, to);
  window.dispatchEvent(new PointerEvent("pointerup", { ...init, buttons: 0, clientX: to.x, clientY: to.y }));
  await sleep(400);
  out.cleared = !document.querySelector(".ls-drop-ok, .ls-drop-dim") && !q(".ls-viewport")!.classList.contains("ls-repointing");
  out.wiresRepoint = since(env, mark, "wiresRepoint").length;
  out.staged = staged().filter((o: { kind: string }) => o.kind === "repoint");
  await until(() => checked() && lines().some((l) => l.startsWith("~ UAT host")), "the move checked");
  out.lines = lines();
  // back to the run sheet, still editing: the move is marked on its row
  q<HTMLElement>('.pe-float [data-act="run-sheet"]')!.click();
  const v = await until(view, "the view again");
  await until(() => q(".pe-bar", v), "still editing");
  out.row = q<HTMLElement>('.pv-wire[data-wire="lw6"]', v)?.dataset.mark ?? null;
}

async function persistAudit(_env: Env, out: Record<string, unknown>): Promise<void> {
  const v = await editMode();
  await until(() => notice(), "the stale change said");
  out.notice = notice();
  out.staged = staged().length;
  await until(() => checked() && lines().length, "the rest checked");
  out.lines = lines().length;
  // another view and back: the same view, still editing, the same changes
  q<HTMLElement>('.topbar .tab[data-tab="dashboard"]')!.click();
  await until(() => !view(), "the Dashboard");
  q<HTMLElement>('.topbar .tab[data-tab="sessions"]')!.click();
  const back = await until(view, "the view again", 100);
  await until(() => q(".pe-bar", back) && checked() && lines().length, "still editing, checked");
  out.afterSwitch = { editing: !!q(".pe-bar", back), lines: lines().length, staged: staged().length };
  // closed and opened again: Edit mode off, what's staged kept for its Edit
  q<HTMLElement>(".pv-x", back)!.click();
  await until(() => !view(), "the view closed");
  q<HTMLElement>(`.pipes-row[data-pipe="${PIPE}"]`)!.click();
  const again = await until(view, "the view opened again", 100);
  out.reopened = { editing: !!q(".pe-bar", again), staged: staged().length };
  await editMode();
  await until(() => checked() && lines().length, "checked again");
  out.afterReopen = lines().length;
  void v;
}

async function repointShot(): Promise<void> {
  await onCanvas();
  const at = await pressEnd("lw6");
  await sleep(200);
  const target = reachableLit();
  if (target) await moveTo(at, centre(target));
}

export function runPipeEditAudit(env: Env, part: string): void {
  const report = (out: unknown) => {
    const tag = document.createElement("script");
    tag.type = "application/json";
    tag.id = "mb-pipe-edit-audit";
    tag.textContent = JSON.stringify(out);
    document.body.appendChild(tag);
  };
  env.waitFor(`.pv[data-pipe="${PIPE}"]`, async () => {
    const out: Record<string, unknown> = { part };
    try {
      await sleep(800);
      if (part === "stage") await stageAudit(env, out);
      else if (part === "blocking") await blockingAudit(env, out);
      else if (part === "conflict") await conflictAudit(env, out);
      else if (part === "failed") await failedAudit(env, out);
      else if (part === "history") await historyAudit(env, out);
      else if (part === "repoint") await repointAudit(env, out);
      else if (part === "persist") await persistAudit(env, out);
      else if (part === "repointshot") return void (await repointShot());
      else throw new Error(`there's no part ${part}`);
    } catch (err) {
      out.error = err instanceof Error ? err.message : String(err);
    }
    report(out);
  });
}
