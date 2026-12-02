import { useCallback, useEffect, useRef, useState } from "react";
import { withFix, withoutOp, type AppliedSummary, type DraftCheck, type DraftOp, type HealthProblem } from "../shared/pipelineDraft";
import type { PipelineView as View, StepView, WireView } from "../shared/pipelineApi";
import { AGENT_NAME, isErr, type AgentKind, type ModelChange, type SessionInfo } from "../shared/types";
import type { WireType } from "../shared/wires";
import { plural } from "../shared/format";
import { readPref, writePref } from "./prefs";
import { AnchoredPopover } from "./Popover";
import { Select, type SelectOption } from "./Menu";
import { StepEditDialog, type StepSpec, type WireEdits } from "./PipelineEdit";
import { CatalogNote, effortOptionsFor, modelOptionsFor, useCatalog } from "./TemplatePicker";
import { pipeCall } from "./PipelineRun";
import { clock } from "./pipelineViewModel";
import {
  applyOff,
  applySaid,
  blockingOf,
  changesLine,
  dropStale,
  DRAFTS_PREF,
  freshKey,
  healthLine,
  insertDefaultsSpec,
  insertOpsOf,
  readStoredDrafts,
  scopeOf,
  specOfInsert,
  specOfSession,
  specWith,
  stagedEdit,
  staleLine,
  stepEditOf,
  undoSaid,
  withDraft,
  withInsert,
  withModelChange,
  withRepoint,
  withStepEdit,
  type DialogSpec,
  type Drafts,
  type EditRow,
  type EditSaid,
} from "./pipelineEditModel";

/**
 * A pipeline's Edit mode (PipeEdit.dc.html): changes staged as a draft that changes nothing until Apply, its toolbar in
 * place of the view's controls (Discard, Apply, the last Apply's Undo, History ▾), Changes (each line with its Revert)
 * and Health (checked by main on every change, each problem's Fix). In the Pipeline view its run sheet's rows stage
 * changes (PipelineView.tsx); on the canvas a wire's end dragged is staged (Landscape's `draftWires`), with the toolbar
 * and panels floating over it (PipelineEditFloat). Staged changes are kept by pipeline in the window's prefs, so a view
 * switch or a restart keeps them; those that no longer apply are dropped, and said.
 */

/** How long a burst of changes waits before it's checked, once. */
const CHECK_MS = 120;

/** Every pipeline's staged edits, kept in prefs (DRAFTS_PREF). `dropped`: what couldn't be read back, to be said once. */
export function useDrafts(onDropped: (said: string) => void): { drafts: Drafts; update: (id: string, f: (ops: readonly DraftOp[]) => DraftOp[]) => void } {
  const [first] = useState(() => readStoredDrafts(readPref<unknown>(DRAFTS_PREF, null)));
  const [drafts, setDrafts] = useState<Drafts>(first.drafts);
  useEffect(() => {
    if (!first.dropped.length) return;
    console.warn(`[mockingbird] ${first.dropped.join(" ")}`);
    onDropped(first.dropped.join(" "));
  }, []);
  useEffect(() => {
    writePref(DRAFTS_PREF, drafts);
  }, [drafts]);
  const update = useCallback((id: string, f: (ops: readonly DraftOp[]) => DraftOp[]) => setDrafts((d) => withDraft(d, id, f(d[id] ?? []))), []);
  return { drafts, update };
}

/** What Edit mode needs from its owner (main.tsx). */
export interface EditHost {
  ops: readonly DraftOp[];
  update: (f: (ops: readonly DraftOp[]) => DraftOp[]) => void;
  /** A session of this Mac's, running, closed or not started. */
  session: (id: string) => SessionInfo | undefined;
  /** The landscape's choices for a wire's ends, each off saying why the rules wouldn't have it there. */
  choices: () => WireEdits | null;
  /** Send exactly `body` along `wire` while `pending` waits there (a health problem's Send it first); why not, or null. */
  send: (wire: string, pending: string, body: string) => Promise<string | null>;
  /** Leave Edit mode: what's staged stays. */
  onDone: () => void;
}

type Dialog = { kind: "edit"; step: string } | { kind: "insert"; after: string | null; before: string | null } | { kind: "new"; key: string };
type Form = { kind: "model"; step: string; anchor: HTMLElement } | { kind: "repoint"; wire: string; anchor: HTMLElement } | { kind: "wire"; from: string; anchor: HTMLElement } | { kind: "menu"; step: string; anchor: HTMLElement } | { kind: "history"; anchor: HTMLElement };
type Said = EditSaid & { act?: { label: string; run: () => void } };

export interface EditMode {
  id: string;
  view: View | null;
  host: EditHost;
  ops: readonly DraftOp[];
  /** The latest check of these very ops, else null (while one is under way). */
  check: DraftCheck | null;
  /** The last check, of these ops or ones before: what Changes and Health show while the next is under way. */
  shown: DraftCheck | null;
  checkError: string | null;
  said: Said | null;
  busy: "apply" | "undo" | "send" | null;
  /** The change that failed as Apply made it, and whether every change before it was taken back. */
  failed: { op: number; whole: boolean } | null;
  history: AppliedSummary[] | null;
  historyError: string | null;
  dialog: Dialog | null;
  form: Form | null;
  stage: (f: (ops: readonly DraftOp[]) => DraftOp[]) => void;
  revert: (op: number) => void;
  fix: (p: HealthProblem) => void;
  apply: () => void;
  undo: (token: string) => void;
  discard: () => void;
  setSaid: (s: Said | null) => void;
  setDialog: (d: Dialog | null) => void;
  setForm: (f: Form | null) => void;
  readHistory: () => void;
}

/**
 * Edit mode on pipeline `id` (null: off): staged `host.ops` checked by main as they change (pipelines:check) and again
 * whenever the pipeline does; those naming a step or wire that's gone dropped, said; Apply (pipelines:apply with the
 * check's fingerprint), Undo (pipelines:undoApply) and History (pipelines:history), each answer said.
 */
export function useEditMode(on: { id: string; view: View | null; host: EditHost } | null): EditMode | null {
  const id = on?.id ?? "";
  const view = on?.view ?? null;
  const host = on?.host;
  const ops = host?.ops ?? [];
  const key = JSON.stringify(ops);
  const [checked, setChecked] = useState<{ key: string; check: DraftCheck | null; error: string | null } | null>(null);
  const [said, setSaid] = useState<Said | null>(null);
  const [busy, setBusy] = useState<EditMode["busy"]>(null);
  const [failed, setFailed] = useState<EditMode["failed"]>(null);
  const [history, setHistory] = useState<AppliedSummary[] | null>(null);
  const [historyError, setHistoryError] = useState<string | null>(null);
  const [dialog, setDialog] = useState<Dialog | null>(null);
  const [form, setForm] = useState<Form | null>(null);
  const [nonce, setNonce] = useState(0);
  const going = useRef(false);
  const hostNow = useRef(host);
  hostNow.current = host;

  // checked as the draft changes, and again whenever the pipeline does (the view read again)
  useEffect(() => {
    if (!on || !ops.length) return;
    let live = true;
    const t = setTimeout(async () => {
      const r = await pipeCall(`checking pipeline ${id}'s staged edits`, () => window.mb.pipelinesCheck([...ops]));
      if (live) setChecked(isErr(r) ? { key, check: null, error: r.error } : { key, check: r, error: null });
    }, CHECK_MS);
    return () => {
      live = false;
      clearTimeout(t);
    };
  }, [!!on, id, key, view, nonce]);

  // what no longer applies is dropped as the pipeline changes, and said
  useEffect(() => {
    if (!on || !view || !ops.length) return;
    const r = dropStale(ops, scopeOf(view, (sid) => !!hostNow.current?.session(sid)));
    if (!r.dropped.length) return;
    console.warn(`[mockingbird] pipeline ${id}: ${staleLine(r.dropped)}`);
    hostNow.current?.update(() => r.ops);
    setSaid({ text: staleLine(r.dropped), tone: "plain" });
  }, [!!on, id, view, key]);

  const readHistory = () => {
    if (!on) return;
    void pipeCall(`reading pipeline ${id}'s History`, () => window.mb.pipelinesHistory(id)).then((r) => {
      if (isErr(r)) setHistoryError(r.error);
      else {
        setHistory(r);
        setHistoryError(null);
      }
    });
  };
  useEffect(() => {
    if (on) readHistory();
  }, [!!on, id]);

  if (!on || !host) return null;
  const current = checked && checked.key === key ? checked : null;
  const stage = (f: (ops: readonly DraftOp[]) => DraftOp[]) => {
    setSaid(null);
    setFailed(null);
    host.update(f);
  };
  const alone = async (what: NonNullable<EditMode["busy"]>, f: () => Promise<void>) => {
    if (going.current) return;
    going.current = true;
    setBusy(what);
    try {
      await f();
    } catch (err) {
      console.error(`[mockingbird] pipeline ${id}'s ${what}:`, err);
      setSaid({ text: `It didn't go: ${err instanceof Error ? err.message : String(err)}`, tone: "failed" });
    } finally {
      going.current = false;
      setBusy(null);
    }
  };
  return {
    id,
    view,
    host,
    ops,
    check: current?.check ?? null,
    shown: ops.length ? (current?.check ?? checked?.check ?? null) : null,
    checkError: current?.error ?? null,
    said,
    busy,
    failed,
    history,
    historyError,
    dialog,
    form,
    stage,
    revert: (op) => stage((o) => withoutOp(o, op)),
    fix: (p) => {
      const f = p.fix;
      if (!f) return;
      if (f.kind !== "sendFirst") return stage((o) => withFix(o, f));
      const w = view?.wires.find((x) => x.id === f.wire);
      if (!w?.pending) return setSaid({ text: "Nothing waits on that wire now: it's checked again.", tone: "plain" });
      const pending = w.pending;
      void alone("send", async () => {
        const why = await host.send(w.id, pending.id, pending.body);
        setSaid(why ? { text: `It wasn't sent: ${why}`, tone: "failed" } : { text: "Sent. The changes are checked again.", tone: "plain" });
        setNonce((n) => n + 1);
      });
    },
    apply: () => {
      const c = current?.check;
      if (!c || applyOff({ ops: ops.length, checked: true, checkError: null, health: c.health, busy: false })) return;
      const sent = [...ops];
      void alone("apply", async () => {
        const r = await pipeCall(`applying pipeline ${id}'s staged edits`, () => window.mb.pipelinesApply(id, sent, c.seen));
        const s = applySaid(r, c.diff.length);
        setSaid(s);
        setFailed(s.failedOp !== undefined ? { op: s.failedOp, whole: s.rolledBack !== false } : null);
        if (!isErr(r) && "applied" in r) {
          // only what was applied goes: a change staged while Apply ran stays
          host.update((now) => (JSON.stringify(now) === JSON.stringify(sent) ? [] : [...now]));
          readHistory();
        } else if (!isErr(r) && r.health) setChecked({ key, check: { ...c, health: r.health }, error: null });
        if (s.changed) setNonce((n) => n + 1);
      });
    },
    undo: (token) =>
      void alone("undo", async () => {
        const r = await pipeCall(`undoing an Apply on pipeline ${id}`, () => window.mb.pipelinesUndoApply(id, token));
        setSaid(undoSaid(r));
        readHistory();
      }),
    discard: () => {
      const was = [...ops];
      host.update(() => []);
      setFailed(null);
      setSaid({ text: `Discarded ${plural(was.length, "staged change")}.`, tone: "plain", act: { label: "Bring them back", run: () => (host.update(() => was), setSaid(null)) } });
    },
    setSaid,
    setDialog,
    setForm,
    readHistory,
  };
}

// ---- the toolbar, and the panels ------------------------------------------------------------------------------

/**
 * Edit mode's toolbar, in place of the view's controls: what's being edited, how many changes are staged, History ▾,
 * the last Apply's Undo, Discard, Done editing and Apply (off, saying why, while a problem blocks it).
 */
export function EditToolbar({ m, name, place, onPlace }: { m: EditMode; name: string; place: "sheet" | "canvas"; onPlace: () => void }) {
  const lines = m.shown?.diff.length ?? m.ops.length;
  const off = applyOff({ ops: m.ops.length, checked: !!m.check, checkError: m.checkError, health: m.check?.health ?? null, busy: m.busy !== null });
  const last = m.history?.[0] ?? null;
  return (
    <div className="pe-bar" role="toolbar" aria-label={`Editing ${name}`} data-place={place}>
      <span className="pe-dot" aria-hidden="true" />
      <span className="pe-title">{place === "canvas" ? `Editing ${name}` : "Editing"}</span>
      <span className="pe-count" data-count={m.ops.length}>
        {m.ops.length && !m.check && !m.checkError ? `${changesLine(lines)} · checking…` : changesLine(m.ops.length ? lines : 0)}
      </span>
      <button type="button" className="pe-btn quiet" data-act="history" aria-haspopup="dialog" aria-expanded={m.form?.kind === "history"} onClick={(e) => (m.readHistory(), m.setForm(m.form?.kind === "history" ? null : { kind: "history", anchor: e.currentTarget }))}>
        History ▾
      </button>
      {last && (
        <button type="button" className="pe-btn quiet" data-act="undo-apply" disabled={m.busy !== null || !!last.undoRefused} data-tip={last.undoRefused ? `It can't be undone: ${last.undoRefused}` : `Put back everything the Apply at ${clock(last.at)} changed`} onClick={() => m.undo(last.token)}>
          {m.busy === "undo" ? "Undoing…" : "Undo"}
        </button>
      )}
      {m.ops.length > 0 && (
        <button type="button" className="pe-btn" data-act="discard" disabled={m.busy !== null} data-tip="Throw away what's staged: nothing was applied" onClick={m.discard}>
          Discard
        </button>
      )}
      <button type="button" className="pe-btn" data-act={place === "canvas" ? "run-sheet" : "canvas"} data-tip={place === "canvas" ? "Its run sheet, still editing" : "On the canvas, still editing: drag a wire's end to re-point it"} onClick={onPlace}>
        {place === "canvas" ? "Run sheet" : "On the canvas"}
      </button>
      <button type="button" className="pe-btn" data-act="done-editing" data-tip={m.ops.length ? "Leave Edit mode: what's staged stays for when you come back" : "Leave Edit mode"} onClick={m.host.onDone}>
        Done editing
      </button>
      <button type="button" className="primary pe-apply" data-act="apply" disabled={!!off} aria-describedby={off ? "pe-apply-why" : undefined} data-tip={off ?? "Make every staged change now, all or none; one Undo puts it all back"} onClick={m.apply}>
        {m.busy === "apply" ? "Applying…" : "Apply changes"}
      </button>
      {off && m.ops.length > 0 && (
        <span id="pe-apply-why" className="sr-only">
          {off}
        </span>
      )}
    </div>
  );
}

/** What an Apply, Undo, Fix or a dropped change said, under the toolbar: red only where something didn't go. */
export function EditNotice({ m }: { m: EditMode }) {
  if (!m.said) return null;
  return (
    <div className={`pe-notice t-${m.said.tone}`} role="status" data-said={m.said.changed ? "changed" : m.said.failedOp !== undefined ? "failed" : m.said.tone}>
      <span className="pe-notice-t">{m.said.text}</span>
      {m.said.act && (
        <button type="button" className="pe-btn sm" data-act="said-act" onClick={m.said.act.run}>
          {m.said.act.label}
        </button>
      )}
      <button type="button" className="pe-notice-x" aria-label="Dismiss" onClick={() => m.setSaid(null)}>
        ×
      </button>
    </div>
  );
}

/** Changes: the draft's lines as main read them, each with its Revert (which takes the changes built on it too). */
export function ChangesPanel({ m }: { m: EditMode }) {
  const lines = m.shown?.diff ?? [];
  const stale = !m.check;
  return (
    <section className="pe-panel pe-changes" aria-label="Changes">
      <div className="pe-ph">
        <span className="pe-pt">Changes</span>
        <span className="pe-ps">nothing happens until Apply; one Undo puts it all back</span>
      </div>
      <div className="pe-list">
        {lines.map((l, i) => (
          <div key={`${l.op}:${i}`} className={`pe-line s-${l.sign === "+" ? "add" : l.sign === "−" ? "del" : "chg"} ${m.failed?.op === l.op ? "failed" : ""}`} data-op={l.op} data-sign={l.sign}>
            <span className="pe-sign" aria-hidden="true">
              {l.sign}
            </span>
            <span className="pe-lt">{l.text}</span>
            {m.failed?.op === l.op && <span className="pe-lfail">{m.failed.whole ? "failed, all rolled back" : "failed, not all rolled back"}</span>}
            <button type="button" className="pe-btn sm quiet" data-act="revert" disabled={stale || m.busy !== null} data-tip="Leave this change out, and those built on it" onClick={() => m.revert(l.op)}>
              Revert
            </button>
          </div>
        ))}
        {m.ops.length > 0 && !lines.length && <div className="pe-empty">{m.checkError ? `They couldn't be checked: ${m.checkError}` : `Checking ${plural(m.ops.length, "change")}…`}</div>}
        {!m.ops.length && <div className="pe-empty">Nothing staged. Each step's ⋯ edits it or adds a step after it; a handoff's + Step puts one in between; a wire's Re-point… and Remove change it. On the canvas, drag a wire's end onto another step.</div>}
      </div>
    </section>
  );
}

/** Health: what would stop Apply (red) or should be looked at (quiet), each with its Fix, and the checks that passed. */
export function HealthPanel({ m }: { m: EditMode }) {
  const h = m.shown?.health ?? null;
  const blocking = blockingOf(h);
  return (
    <section className="pe-panel pe-health" aria-label="Health check" data-blocking={blocking.length}>
      <div className="pe-ph">
        <span className="pe-pt">Health check</span>
        <span className={`pe-ps ${blocking.length ? "bad" : ""}`}>{m.checkError ? "couldn't check" : h ? healthLine(h) : m.ops.length ? "checking…" : "nothing to check"}</span>
      </div>
      <div className="pe-list">
        {m.checkError && (
          <div className="pe-prob blocks" data-check="error">
            <span className="pe-pt2">The changes couldn't be checked, so Apply is off: {m.checkError}</span>
          </div>
        )}
        {h?.problems.map((p, i) => (
          <div key={`${p.check}:${i}`} className={`pe-prob ${p.blocks ? "blocks" : "warn"}`} data-check={p.check} data-blocks={p.blocks}>
            <span className="pe-pmark" aria-hidden="true">
              {p.blocks ? "✕" : "!"}
            </span>
            <span className="pe-pt2">{p.text}</span>
            {p.fix && (
              <button type="button" className="primary pe-fix" data-act="fix" data-fix={p.fix.kind} disabled={!m.check || m.busy !== null} onClick={() => m.fix(p)}>
                {m.busy === "send" && p.fix.kind === "sendFirst" ? "Sending…" : p.fix.label}
              </button>
            )}
          </div>
        ))}
        {h?.passed.map((t) => (
          <span key={t} className="pe-ok">
            <span className="pe-tick" aria-hidden="true">
              ✓
            </span>{" "}
            {t}
          </span>
        ))}
      </div>
    </section>
  );
}

/** History ▾: the pipeline's applied edits, newest first, each with its Undo, or why it can't be undone now. */
function HistoryPopover({ m, anchor }: { m: EditMode; anchor: HTMLElement }) {
  return (
    <AnchoredPopover anchor={anchor} align="end" refit className="pv-menu pe-hist" label="History of applied edits" onClose={() => m.setForm(null)}>
      <div className="pe-hist-h">Applied edits</div>
      {m.historyError ? (
        <div className="pe-hist-no" role="alert">
          History couldn't be read: {m.historyError}
        </div>
      ) : !m.history ? (
        <div className="pe-hist-no">Reading…</div>
      ) : !m.history.length ? (
        <div className="pe-hist-no">Nothing applied yet. Each Apply shows here, with its Undo.</div>
      ) : (
        <div className="pe-hist-list">
          {m.history.map((e) => (
            <div key={e.token} className="pe-hist-e" data-token={e.token}>
              <div className="pe-hist-eh">
                <span>
                  {clock(e.at)} · {plural(e.lines.length, "change")}
                </span>
                {!e.undoRefused && (
                  <button type="button" className="pe-btn sm" data-act="history-undo" disabled={m.busy !== null} onClick={() => m.undo(e.token)}>
                    {m.busy === "undo" ? "Undoing…" : "Undo"}
                  </button>
                )}
              </div>
              {e.lines.map((l, i) => (
                <div key={i} className="pe-hist-l">
                  <span className={`pe-sign s-${l.sign === "+" ? "add" : l.sign === "−" ? "del" : "chg"}`}>{l.sign}</span> {l.text}
                </div>
              ))}
              {e.undoRefused && <div className="pe-hist-why">Can't be undone: {e.undoRefused}</div>}
            </div>
          ))}
        </div>
      )}
    </AnchoredPopover>
  );
}

// ---- staging from the run sheet --------------------------------------------------------------------------------

const stepOf = (m: EditMode, id: string): StepView | undefined => m.view?.steps.find((s) => s.id === id);
const wireOf = (m: EditMode, id: string): WireView | undefined => m.view?.wires.find((w) => w.id === id);
const nameIn = (m: EditMode, id: string): string => {
  const ins = m.ops.find((o) => o.kind === "insertStep" && o.key === id);
  return ins && ins.kind === "insertStep" ? ins.title : (stepOf(m, id)?.title ?? m.host.session(id)?.title ?? id);
};

/** A step row's edit ⋯, in Edit mode in place of its recoveries. */
export function StepEditButton({ m, step }: { m: EditMode; step: string }) {
  const open = m.form?.kind === "menu" && m.form.step === step;
  return (
    <button
      type="button"
      className={`pv-more ${open ? "on" : ""}`}
      aria-label={`${nameIn(m, step)}: edit it`}
      aria-haspopup="dialog"
      aria-expanded={open}
      data-act="edit-step-menu"
      onClick={(e) => {
        e.stopPropagation();
        m.setForm(open ? null : { kind: "menu", step, anchor: e.currentTarget });
      }}
    >
      ⋯
    </button>
  );
}

/** A wire row's edits: + Step (a handoff's), Re-point… and Remove; taken away already, Put back. */
export function WireEditButtons({ m, r }: { m: EditMode; r: Extract<EditRow, { kind: "wire" }> }) {
  const removing = m.ops.findIndex((o) => o.kind === "removeWire" && r.wires.includes(o.wire));
  const one = r.wires.length === 1 ? r.wires[0] : null;
  const w = one ? wireOf(m, one) : undefined;
  const stop = (f: (el: HTMLElement) => void) => (e: React.MouseEvent<HTMLElement>) => {
    e.stopPropagation();
    f(e.currentTarget);
  };
  if (removing >= 0)
    return (
      <button type="button" className="pe-btn sm quiet" data-act="put-back" onClick={stop(() => m.revert(removing))}>
        Put back
      </button>
    );
  return (
    <>
      {w?.type === "handoff" && (
        <button type="button" className="pe-btn sm quiet" data-act="insert-between" data-tip={`A new step between ${nameIn(m, w.from)} and ${nameIn(m, w.to)}`} onClick={stop(() => m.setDialog({ kind: "insert", after: w.from, before: w.to }))}>
          + Step
        </button>
      )}
      {one && w?.type !== "worktree" && (
        <button type="button" className="pe-btn sm quiet" data-act="repoint" aria-haspopup="dialog" onClick={stop((el) => m.setForm({ kind: "repoint", wire: one, anchor: el }))}>
          Re-point…
        </button>
      )}
      <button type="button" className="pe-btn sm quiet" data-act="remove-wire" data-tip={r.wires.length > 1 ? "Take these links away when you apply" : "Take it away when you apply"} onClick={stop(() => m.stage((o) => [...o, ...r.wires.map((id): DraftOp => ({ kind: "removeWire", wire: id }))]))}>
        Remove
      </button>
    </>
  );
}

/** The dialogs and popovers a gesture opens: a step's edit menu, its spec, its model, a wire's ends, a new wire, History. */
export function EditForms({ m, onReveal }: { m: EditMode; onReveal: (step: string) => void }) {
  const f = m.form;
  const d = m.dialog;
  const close = () => m.setForm(null);
  return (
    <>
      {f?.kind === "history" && f.anchor.isConnected && <HistoryPopover m={m} anchor={f.anchor} />}
      {f?.kind === "menu" && f.anchor.isConnected && <StepMenu m={m} step={f.step} anchor={f.anchor} onReveal={onReveal} />}
      {f?.kind === "model" && f.anchor.isConnected && <ModelForm m={m} step={f.step} anchor={f.anchor} onClose={close} />}
      {f?.kind === "repoint" && f.anchor.isConnected && <RepointForm m={m} wire={f.wire} anchor={f.anchor} onClose={close} />}
      {f?.kind === "wire" && f.anchor.isConnected && <AddWireForm m={m} from={f.from} anchor={f.anchor} onClose={close} />}
      {d && <SpecDialog m={m} d={d} />}
    </>
  );
}

function StepMenu({ m, step, anchor, onReveal }: { m: EditMode; step: string; anchor: HTMLElement; onReveal: (step: string) => void }) {
  const s = m.host.session(step);
  const v = stepOf(m, step);
  const isNew = m.ops.some((o) => o.kind === "insertStep" && o.key === step);
  const terminal = isNew ? false : v ? v.agent === "terminal" : !!s?.shell;
  const planned = isNew || v?.status === "not-started";
  const item = (key: string, t: string, desc: string, pick: () => void, off?: string) => (
    <button type="button" role="menuitem" className="pv-mi" data-item={key} disabled={!!off} title={off} onClick={pick}>
      <span className="pv-mi-t">{t}</span>
      <span className="pv-mi-d">{off ?? desc}</span>
    </button>
  );
  const to = (next: Form | null, dialog?: Dialog) => {
    m.setForm(next);
    if (dialog) m.setDialog(dialog);
  };
  return (
    <AnchoredPopover anchor={anchor} align="end" refit className="pv-menu" label={`${nameIn(m, step)}: edit it`} onClose={() => m.setForm(null)}>
      <div role="menu" aria-label={nameIn(m, step)}>
        {planned
          ? item("edit", "Edit step…", "Its name, agent, model, permission mode, repo and prompt", () => to(null, isNew ? { kind: "new", key: step } : { kind: "edit", step }), terminal ? "A terminal has nothing to set" : !isNew && !s?.planned ? "It isn't a step of this Mac's" : undefined)
          : item("model", "Model and effort…", "Staged: a closed one runs it when it's reopened", () => to({ kind: "model", step, anchor }), terminal ? "A terminal has no agent or model" : undefined)}
        {item("after", "Add a step after…", "A new step that it hands off to", () => to(null, { kind: "insert", after: step, before: null }), terminal ? "A step goes next to an agent" : undefined)}
        {item("wire", "Add a wire from it…", "A handoff, context link or feedback loop to another step", () => to({ kind: "wire", from: step, anchor }))}
        {!isNew && item("open", "Open", "Its card on the canvas", () => (m.setForm(null), onReveal(step)))}
      </div>
    </AnchoredPopover>
  );
}

/** A step's dialog in Edit mode: a not-started step's spec, a new one, or one staged already; Stage keeps it in the draft. */
function SpecDialog({ m, d }: { m: EditMode; d: Dialog }) {
  const close = () => m.setDialog(null);
  const session = (id: string | null) => (id ? m.host.session(id) : undefined);
  let heading: string;
  let initial: DialogSpec | null;
  let save: (now: DialogSpec) => void;
  let note: string | null = null;
  if (d.kind === "edit") {
    const s = session(d.step);
    const base = s ? specOfSession(s) : null;
    heading = `Edit ${nameIn(m, d.step)}`;
    initial = base ? specWith(base, stagedEdit(m.ops, d.step) ?? {}) : null;
    save = (now) => m.stage((o) => withStepEdit(o, d.step, stepEditOf(base!, now)));
    note = "Staged: nothing changes until Apply.";
  } else if (d.kind === "insert") {
    const defaults = insertDefaultsSpec(session(d.after), session(d.before));
    heading = d.after && d.before ? `A step between ${nameIn(m, d.after)} and ${nameIn(m, d.before)}` : d.after ? `A step after ${nameIn(m, d.after)}` : `A step ahead of ${nameIn(m, d.before!)}`;
    initial = defaults;
    save = (now) => m.stage((o) => [...o, ...insertOpsOf(freshKey(o, "step"), { after: d.after, before: d.before }, defaults, now)]);
    note = "Staged: it's added when you apply, and waits there until it's handed off to.";
  } else {
    const ins = m.ops.find((o): o is Extract<DraftOp, { kind: "insertStep" }> => o.kind === "insertStep" && o.key === d.key);
    const defaults = insertDefaultsSpec(session(ins?.after ?? null), session(ins?.before ?? null));
    heading = `Edit ${nameIn(m, d.key)} (a new step)`;
    initial = specOfInsert(m.ops, d.key, defaults);
    save = (now) => m.stage((o) => withInsert(o, d.key, insertOpsOf(d.key, { after: ins?.after, before: ins?.before }, defaults, now)));
  }
  if (!initial) return null;
  return (
    <StepEditDialog
      heading={heading}
      saveLabel="Stage"
      note={note}
      initial={initial satisfies StepSpec}
      onSave={async (spec) => {
        save({ ...initial!, ...spec } as DialogSpec);
        close();
        return null;
      }}
      onClose={close}
    />
  );
}

/** A started step's model and effort, staged: main refuses a running one's (Apply never restarts a session), and Health says so. */
function ModelForm({ m, step, anchor, onClose }: { m: EditMode; step: string; anchor: HTMLElement; onClose: () => void }) {
  const read = useCatalog();
  const s = m.host.session(step);
  const agent: AgentKind = s?.agent ?? "claude";
  const staged = m.ops.find((o): o is Extract<DraftOp, { kind: "setModel" }> => o.kind === "setModel" && o.step === step)?.change;
  const [model, setModel] = useState(staged?.model !== undefined ? (staged.model ?? "") : (s?.model ?? ""));
  const [effort, setEffort] = useState(staged?.effort !== undefined ? (staged.effort ?? "") : (s?.effort ?? ""));
  const change: ModelChange = {
    ...(model !== (s?.model ?? "") ? { model: model || null } : {}),
    ...(effort !== (s?.effort ?? "") ? { effort: effort || null } : {}),
  };
  return (
    <AnchoredPopover anchor={anchor} align="end" refit className="pv-menu" label={`${nameIn(m, step)}'s model`} onClose={onClose}>
      <div className="pv-mf" data-form="model">
        <div className="pv-mf-h">
          <span>{nameIn(m, step)}'s model</span>
        </div>
        <label className="pv-mf-row">
          <span>Model</span>
          <Select value={model} placeholder="Default model" title="Its model" options={modelOptionsFor(read.catalog, agent, s?.model)} onChange={setModel} />
        </label>
        <label className="pv-mf-row">
          <span>Effort</span>
          <Select value={effort} placeholder="Default effort" title="Its effort" options={effortOptionsFor(read.catalog, agent, s?.effort)} onChange={setEffort} />
        </label>
        <CatalogNote read={read} />
        <span className="pv-mf-note">Staged for Apply. A closed {AGENT_NAME[agent]} session runs it when it's reopened; a running one's can't change here, as Apply never restarts a session, and Health says so.</span>
        <div className="pv-mf-acts">
          <button
            type="button"
            className="primary"
            data-act="stage-model"
            disabled={!Object.keys(change).length && !staged}
            onClick={() => {
              m.stage((o) => (Object.keys(change).length ? withModelChange(o, step, change) : o.filter((x) => !(x.kind === "setModel" && x.step === step))));
              onClose();
            }}
          >
            Stage
          </button>
        </div>
      </div>
    </AnchoredPopover>
  );
}

/** A wire's ends, each a picker of the landscape's sessions (off where the rules wouldn't have it), staged as one move. */
function RepointForm({ m, wire, anchor, onClose }: { m: EditMode; wire: string; anchor: HTMLElement; onClose: () => void }) {
  const w = wireOf(m, wire);
  const staged = m.ops.find((o): o is Extract<DraftOp, { kind: "repoint" }> => o.kind === "repoint" && o.wire === wire);
  const [from, setFrom] = useState(staged?.from ?? w?.from ?? "");
  const [to, setTo] = useState(staged?.to ?? w?.to ?? "");
  const choices = m.host.choices();
  if (!w) return null;
  const opts = (end: "from" | "to"): SelectOption[] => choices?.endChoices(wire, end) ?? [{ value: w[end], label: nameIn(m, w[end]) }];
  const ends = { ...(from !== w.from ? { from } : {}), ...(to !== w.to ? { to } : {}) };
  return (
    <AnchoredPopover anchor={anchor} align="end" refit className="pv-menu" label="Re-point the wire" onClose={onClose}>
      <div className="pv-mf" data-form="repoint">
        <div className="pv-mf-h">
          <span>
            Re-point {nameIn(m, w.from)} → {nameIn(m, w.to)}
          </span>
        </div>
        <label className="pv-mf-row">
          <span>From</span>
          <Select value={from} title="The step it runs from" options={opts("from")} onChange={setFrom} />
        </label>
        <label className="pv-mf-row">
          <span>To</span>
          <Select value={to} title="The step it runs to" options={opts("to")} onChange={setTo} />
        </label>
        {!choices && <span className="pv-mf-note">The landscape isn't up to say which steps the rules allow: Health checks it.</span>}
        {w.pending && from !== w.from && <span className="pv-mf-note bad">A message waits on it: moving its from end lets it go, so Health blocks Apply until it's sent.</span>}
        <div className="pv-mf-acts">
          <button
            type="button"
            className="primary"
            data-act="stage-repoint"
            disabled={!Object.keys(ends).length && !staged}
            onClick={() => {
              m.stage((o) => (Object.keys(ends).length ? withRepoint(o.filter((x) => !(x.kind === "repoint" && x.wire === wire)), wire, ends) : o.filter((x) => !(x.kind === "repoint" && x.wire === wire))));
              onClose();
            }}
          >
            Stage
          </button>
        </div>
      </div>
    </AnchoredPopover>
  );
}

const NEW_TYPES: { type: WireType; label: string }[] = [
  { type: "handoff", label: "Handoff" },
  { type: "context", label: "Context" },
  { type: "feedback", label: "Feedback" },
];

/** A new wire from a step: its type and where it goes, staged. */
function AddWireForm({ m, from, anchor, onClose }: { m: EditMode; from: string; anchor: HTMLElement; onClose: () => void }) {
  const [type, setType] = useState<WireType>("handoff");
  const [to, setTo] = useState("");
  const choices = m.host.choices();
  // the handoff rules mark the choices; another type's are checked by Health
  const opts = (choices?.handoffChoices(from) ?? m.view?.steps.filter((s) => s.id !== from).map((s) => ({ value: s.id, label: s.title })) ?? []).map((o) => (type === "handoff" ? o : { ...o, disabled: false, description: undefined }));
  return (
    <AnchoredPopover anchor={anchor} align="end" refit className="pv-menu" label={`A wire from ${nameIn(m, from)}`} onClose={onClose}>
      <div className="pv-mf" data-form="wire">
        <div className="pv-mf-h">
          <span>A wire from {nameIn(m, from)}</span>
        </div>
        <div className="pv-seg" role="radiogroup" aria-label="Its type">
          {NEW_TYPES.map((t) => (
            <button key={t.type} type="button" role="radio" aria-checked={type === t.type} className={type === t.type ? "on" : ""} data-type={t.type} onClick={() => setType(t.type)}>
              {t.label}
            </button>
          ))}
        </div>
        <label className="pv-mf-row">
          <span>To</span>
          <Select value={to} placeholder="Pick a step…" title="Where it goes" options={opts} onChange={setTo} />
        </label>
        <div className="pv-mf-acts">
          <button
            type="button"
            className="primary"
            data-act="stage-wire"
            disabled={!to}
            onClick={() => {
              m.stage((o) => [...o, { kind: "addWire", key: freshKey(o, "wire"), from, to, type }]);
              onClose();
            }}
          >
            Stage
          </button>
        </div>
      </div>
    </AnchoredPopover>
  );
}

/** A step a change adds, in the run sheet where it'd go: its Edit… and Revert. */
export function NewStepLine({ m, r }: { m: EditMode; r: Extract<EditRow, { kind: "newStep" }> }) {
  return (
    <div className="pv-step pe-new" role="listitem" data-new-step={r.key}>
      <span className="pv-sdot pe-new-dot" aria-hidden="true" />
      <span className="pv-st">{r.title}</span>
      <span className="pv-state pe-new-t">+ new step, {r.where}</span>
      <button type="button" className="pe-btn sm quiet" data-act="edit-new" onClick={() => m.setDialog({ kind: "new", key: r.key })}>
        Edit…
      </button>
      <StepEditButton m={m} step={r.key} />
      <button type="button" className="pe-btn sm quiet" data-act="revert" onClick={() => m.revert(r.op)}>
        Revert
      </button>
    </div>
  );
}

/** A wire a change adds, under the step it leaves: its Revert. */
export function NewWireLine({ m, r }: { m: EditMode; r: Extract<EditRow, { kind: "newWire" }> }) {
  return (
    <div className="pv-wire pe-new" role="listitem" data-new-wire={r.op}>
      <span className="pv-glyph" aria-hidden="true">
        +
      </span>
      <span className="pv-wto">{r.to}</span>
      <span className="pv-wk">{r.type === "context" ? "context" : r.type}</span>
      <span className="pv-gap" />
      <span className="pv-state pe-new-t">new</span>
      <button type="button" className="pe-btn sm quiet" data-act="revert" onClick={() => m.revert(r.op)}>
        Revert
      </button>
    </div>
  );
}

// ---- on the canvas ----------------------------------------------------------------------------------------------

/**
 * Edit mode over the canvas: its toolbar at the top and Changes and Health at the foot, so a wire's end dragged on the
 * canvas (staged, its valid drop targets lit) is seen in them as it's staged.
 */
export function PipelineEditFloat({ m, name, onRunSheet }: { m: EditMode; name: string; onRunSheet: () => void }) {
  return (
    <div className="pe-float" data-pipe={m.id}>
      <div className="pe-float-top">
        <EditToolbar m={m} name={name} place="canvas" onPlace={onRunSheet} />
        <EditNotice m={m} />
      </div>
      <div className="pe-strip">
        <ChangesPanel m={m} />
        <HealthPanel m={m} />
      </div>
      <EditForms m={m} onReveal={() => undefined} />
    </div>
  );
}
