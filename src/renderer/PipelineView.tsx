import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { isErr, type IpcResult, type TicketPipeline } from "../shared/types";
import { PIPELINE_NAME_MAX, type PipelineRenamed, type RunOptions, type RunReply, type PipelineView as View } from "../shared/pipelineApi";
import { StageChip } from "./TicketPipeline";
import { CloseIcon } from "./Icons";
import { useEscape } from "./useEscape";
import { useArrivalGuard } from "./answerGuard";
import { activityLine, clock, DOT_COLOUR, firstToSend, originLine, percentOf, progressLine, readyItems, recoveredLine, runBanner, runOn, runPill, sentReadyLine, sheetRows, shownFor, TONE_COLOUR, type SheetRow, type WireRow } from "./pipelineViewModel";
import { pipeCall, RunBannerView, RunControls, RunPanel, SaidLine, StepMenu, type Said } from "./PipelineRun";
import { AnchoredPopover } from "./Popover";
import { ChangesPanel, EditForms, EditNotice, EditToolbar, HealthPanel, NewStepLine, NewWireLine, PipelineEditFloat, StepEditButton, useEditMode, WireEditButtons, type EditHost } from "./PipelineEditMode";
import { editRows } from "./pipelineEditModel";

/** Pipeline `id` as main has it now (pipelines:get), read again whenever the pipelines may have changed. */
export function usePipelineView(id: string): { view: View | null; error: string | null } {
  const [st, setSt] = useState<{ id: string; view: View | null; error: string | null }>({ id, view: null, error: null });
  useEffect(() => {
    let live = true;
    let asked = 0;
    const read = () => {
      const n = ++asked;
      const failed = (error: string) => {
        console.warn(`[mockingbird] Couldn't read pipeline ${id}: ${error}`);
        if (live && n === asked) setSt((s) => ({ id, view: s.id === id ? s.view : null, error }));
      };
      Promise.resolve<IpcResult<View>>(window.mb.pipelinesGet(id)).then(
        (r) => (isErr(r) ? failed(r.error) : live && n === asked && setSt({ id, view: r, error: null })),
        (err: unknown) => failed(err instanceof Error ? err.message : String(err))
      );
    };
    setSt((s) => (s.id === id ? s : { id, view: null, error: null }));
    read();
    const off = window.mb.onPipelinesChanged(read);
    return () => {
      live = false;
      off();
    };
  }, [id]);
  return st.id === id ? st : { view: null, error: null };
}

/** Edit mode on pipeline `id` over the canvas, its view closed (PipelineEditFloat): the view read as the view reads it. */
export function PipelineEditCanvas({ id, host, onRunSheet }: { id: string; host: EditHost; onRunSheet: () => void }) {
  const { view } = usePipelineView(id);
  const m = useEditMode({ id, view, host });
  return m ? <PipelineEditFloat m={m} name={view?.summary.name ?? "the pipeline"} onRunSheet={onRunSheet} /> : null;
}

export interface PipelineViewProps {
  id: string;
  /** Every ticket's stage (usePipelines). */
  stages: Record<string, TicketPipeline>;
  /** Area `key`'s ticket, when it's a work item's. */
  areaTicket: (key: string) => { id: string; title: string } | null;
  /** A ticket's Stages dialog. */
  onStages: (ticket: { id: string; title: string }) => void;
  /** Edit mode on it (PipelineEditMode.tsx): what's staged and what staging needs; null while it's off. */
  editing: EditHost | null;
  /** Its Edit: Edit mode on. */
  onEdit: () => void;
  /** Edit mode's On the canvas: this view closed and the pipeline framed, still editing. */
  onEditCanvas: (v: View) => void;
  /** Its ⋯'s Re-lay out on the canvas, and Save as template… */
  onRelayout: (v: View) => void;
  onSaveTemplate: (v: View) => void;
  onClose: () => void;
  /** A step's Open: its card selected and brought into view on the canvas. */
  onReveal: (step: string) => void;
  /** On the canvas: the canvas moved to frame it. */
  onFrame: (v: View) => void;
  /**
   * Send exactly `body` along wire `wire`, while what waits there is still pending `pending` (the landscape's send path:
   * a stopped other end asks about its cost first); settles with why nothing was sent, or null.
   */
  onSend: (wire: string, pending: string, body: string) => Promise<string | null>;
}

/**
 * A pipeline's view (PipeView.dc.html), over the canvas: its name (renamed in place) and where it came from, its
 * tickets' stages, its progress, and its run sheet: each step in stage order with its state, model and the wires out of
 * it, each wire's state beside it. A wire row selected shows, at the side, the message waiting there (Edit message,
 * Send: exactly what's shown, through the landscape's send path) or the last that went along it; a step's, its start
 * prompt. Under that, what happened (Activity). Its unattended run's controls, banner and panel, and each step's ⋯
 * recoveries, are PipelineRun.tsx's. Edit turns on Edit mode (PipelineEditMode.tsx): its toolbar in place of the
 * header's controls, Changes and Health in the aside, and each row's edits staged.
 */
export function PipelineView(p: PipelineViewProps) {
  const { view, error } = usePipelineView(p.id);
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 30_000);
    return () => clearInterval(t);
  }, []);
  useEscape(p.onClose);
  const rows = useMemo(() => (view ? sheetRows(view, now) : []), [view, now]);
  const [picked, setPicked] = useState<string | null>(null);
  const firstSend = firstToSend(rows);
  const selected = picked && rows.some((r) => (r.kind === "wire" ? r.key : r.id) === picked) ? picked : firstSend;
  const shown = view ? shownFor(selected, view, rows, now) : null;
  // an edited message, for the wire and the pending it was edited from: a newer pending there drops it
  const [draft, setDraft] = useState<{ wire: string; pending: string; body: string } | null>(null);
  const editing = !!draft && !!shown?.send && draft.wire === shown.send.wire && draft.pending === shown.send.pending;
  const [sending, setSending] = useState<string | null>(null);
  const [said, setSaid] = useState<{ text: string; bad: boolean } | null>(null);
  const guard = useArrivalGuard(p.id);
  // the run's controls: which one is answering, what the last said, the panel turning it on, a step's ⋯ menu
  const [busy, setBusy] = useState<string | null>(null);
  const [runSaid, setRunSaid] = useState<Said | null>(null);
  const [setup, setSetup] = useState(false);
  const [menu, setMenu] = useState<{ step: string; anchor: HTMLElement } | null>(null);
  const going = useRef(false);
  const [more, setMore] = useState<HTMLElement | null>(null);
  const m = useEditMode(p.editing ? { id: p.id, view, host: p.editing } : null);
  /** One run control at a time: `f`'s answer said, a failure as `failed`; settles with whether it went. */
  const control = async (what: string, f: () => Promise<Said | null | { error: string }>, failed: string): Promise<boolean> => {
    if (going.current) return false;
    going.current = true;
    setBusy(what);
    setRunSaid(null);
    try {
      const r = await f();
      if (r && "error" in r) {
        setRunSaid({ text: `${failed}: ${r.error}`, tone: "failed" });
        return false;
      }
      setRunSaid(r);
      return true;
    } catch (err) {
      console.error(`[mockingbird] the pipeline view's ${what} on ${p.id}:`, err);
      setRunSaid({ text: `${failed}: ${err instanceof Error ? err.message : String(err)}`, tone: "failed" });
      return false;
    } finally {
      going.current = false;
      setBusy(null);
    }
  };
  /** A pipelines:run/pause/resume/stop answer: said only when it couldn't be saved, as the run's state shows the rest. */
  const runReply = async (f: () => Promise<RunReply | { error: string }>): Promise<Said | null | { error: string }> => {
    const r = await f();
    if ("error" in r) return r;
    return r.unsaved ? { text: `Done, but it holds only until Mockingbird quits: ${r.unsaved}`, tone: "you" } : null;
  };

  const send = async (s: NonNullable<WireRow["send"]>) => {
    const body = draft && draft.wire === s.wire && draft.pending === s.pending ? draft.body : s.body;
    if (!body.trim()) return setSaid({ text: "There's nothing to send: the message is empty.", bad: true });
    setSending(s.wire);
    setSaid(null);
    try {
      const why = await p.onSend(s.wire, s.pending, body);
      if (why) setSaid({ text: why, bad: true });
      else {
        setDraft(null);
        setSaid({ text: "Sent.", bad: false });
      }
    } catch (err) {
      console.error(`[mockingbird] the pipeline view's Send on ${s.wire}:`, err);
      setSaid({ text: `Couldn't send it: ${err instanceof Error ? err.message : String(err)}`, bad: true });
    } finally {
      setSending(null);
    }
  };

  if (!view)
    return (
      <section className="pv" aria-label="Pipeline">
        <header className="pv-head">
          <span className="pv-name">{error ? "This pipeline can't be shown" : "Reading the pipeline…"}</span>
          <span className="pv-gap" />
          <button type="button" className="pv-x" aria-label="Close the pipeline" onClick={p.onClose}>
            <CloseIcon />
          </button>
        </header>
        {error && (
          <div className="pv-err" role="alert">
            {error}
          </div>
        )}
      </section>
    );

  const s = view.summary;
  const id = s.id;
  const titleOf = (step: string) => view.steps.find((x) => x.id === step)?.title;
  const banner = runBanner(s.run, titleOf);
  const pill = runPill(s.run);
  const ready = readyItems(rows).length;
  const nameOfWire = (wire: string) => rows.find((r): r is WireRow => r.kind === "wire" && r.wires.includes(wire))?.to ?? "a step";
  // exactly the messages shown with a Send, each with the pending it showed: a newer one there is refused, not sent
  const sendReady = () => {
    const items = readyItems(rows);
    void control(
      "send-ready",
      async () => {
        const r = await pipeCall(`Send all ready in pipeline ${id}`, () => window.mb.pipelinesSendReady(id, items));
        return "error" in r ? r : sentReadyLine(r, nameOfWire);
      },
      "Nothing was sent"
    );
  };
  const switchRun = (on: boolean) => {
    if (on) return setSetup(true);
    setSetup(false);
    void control("stop", () => runReply(() => pipeCall(`turning off pipeline ${id}'s run`, () => window.mb.pipelinesStop(id))), "Run unattended wasn't turned off");
  };
  const startRun = (o: RunOptions) =>
    void control("run", () => runReply(() => pipeCall(`turning on pipeline ${id}'s run`, () => window.mb.pipelinesRun(id, o))), "Run unattended didn't turn on").then((ok) => ok && setSetup(false));
  const pause = () => void control("pause", () => runReply(() => pipeCall(`pausing pipeline ${id}'s run`, () => window.mb.pipelinesPause(id))), "It wasn't paused");
  const resume = () => void control("resume", () => runReply(() => pipeCall(`resuming pipeline ${id}'s run`, () => window.mb.pipelinesResume(id))), "It didn't resume");
  const retry = (step: string) =>
    void control(
      "retry",
      async () => {
        const r = await pipeCall(`retry ${step} in pipeline ${id}`, () => window.mb.pipelinesRetry(id, step, "retry"));
        return "error" in r ? r : recoveredLine(r.said, r.run);
      },
      `${titleOf(step) ?? "Its step"} wasn't retried`
    );
  const menuStep = menu ? view.steps.find((x) => x.id === menu.step) : undefined;
  const lanes = s.tickets.length > 1 ? s.tickets : [];
  const areaTicket = s.areas[0] ? p.areaTicket(s.areas[0]) : null;
  const ticket = areaTicket ?? (s.ticket ? { id: s.ticket, title: p.stages[s.ticket]?.title ?? "" } : null);
  const stageOf = (t: { id: string; title: string }, lane: boolean) =>
    p.stages[t.id] ? (
      <StageChip p={p.stages[t.id]} onClick={() => p.onStages(t)} />
    ) : (
      <button type="button" className="pv-stages" data-tip={lane ? `Stages — track #${t.id} from coding to done` : "Stages — track this ticket from coding to done"} onClick={() => p.onStages(t)}>
        Stages
      </button>
    );
  return (
    <section className={`pv ${error ? "stale" : ""}`} aria-label={`Pipeline: ${s.name}`} data-pipe={s.id}>
      <header className="pv-head">
        <div className="pv-id">
          <div className="pv-id1">
            <PipelineName id={s.id} name={s.name} named={s.named} />
            {pill && (
              <span className={`pv-pill t-${pill.tone}`} data-run-state={s.run?.state}>
                {pill.text}
              </span>
            )}
          </div>
          <span className="pv-origin">{originLine(s)}</span>
        </div>
        <div className="pv-tickets">
          {lanes.length
            ? lanes.map((t) => (
                <span key={t} className="pv-lane" data-ticket={t}>
                  <b>#{t}</b>
                  {stageOf({ id: t, title: p.stages[t]?.title ?? "" }, true)}
                </span>
              ))
            : ticket && (
                <span className="pv-lane" data-ticket={ticket.id}>
                  {!p.stages[ticket.id] && <b>#{ticket.id}</b>}
                  {stageOf(ticket, false)}
                </span>
              )}
        </div>
        <span className="pv-gap" />
        {m ? (
          <EditToolbar m={m} name={s.name} place="sheet" onPlace={() => p.onEditCanvas(view)} />
        ) : (
          <>
            <RunControls
              run={s.run}
              ready={ready}
              busy={busy}
              sendReadyWhyOff={editing ? "Send or undo your edited message first: Send all ready sends each message as it waits" : null}
              canResume={!!banner?.resume}
              onSwitch={switchRun}
              onPause={pause}
              onResume={resume}
              onSendReady={sendReady}
            />
            <div className="pv-show" role="group" aria-label="Show it">
              <button type="button" className="on" aria-pressed="true">
                Run sheet
              </button>
              <button type="button" aria-pressed="false" data-act="canvas" data-tip="Close this view and frame the pipeline on the canvas" onClick={() => p.onFrame(view)}>
                On the canvas
              </button>
            </div>
            <button type="button" className="pv-btn" data-act="edit" data-tip="Stage changes to its steps and wires, checked as you go; nothing changes until Apply" onClick={p.onEdit}>
              Edit
            </button>
            <button type="button" className={`pv-more ${more ? "on" : ""}`} aria-label="More: Re-lay out on the canvas, Save as template" aria-haspopup="dialog" aria-expanded={!!more} data-act="view-more" onClick={(e) => setMore(more ? null : e.currentTarget)}>
              ⋯
            </button>
            {more && (
              <AnchoredPopover anchor={more} align="end" refit className="pv-menu" label={`${s.name}: more`} onClose={() => setMore(null)}>
                <div role="menu" aria-label="More">
                  <button type="button" role="menuitem" className="pv-mi" data-item="relayout" onClick={() => (setMore(null), p.onRelayout(view))}>
                    <span className="pv-mi-t">Re-lay out on the canvas</span>
                    <span className="pv-mi-d">Its steps in stage columns along its wires; Undo puts it back</span>
                  </button>
                  <button type="button" role="menuitem" className="pv-mi" data-item="save-template" onClick={() => (setMore(null), p.onSaveTemplate(view))}>
                    <span className="pv-mi-t">Save as template…</span>
                    <span className="pv-mi-d">Its steps and wires, to lay out again on another ticket</span>
                  </button>
                </div>
              </AnchoredPopover>
            )}
          </>
        )}
        <button type="button" className="pv-x" aria-label="Close the pipeline" data-tip="Close (Esc)" onClick={p.onClose}>
          <CloseIcon />
        </button>
      </header>
      <div className="pv-progress">
        <span className="pv-bar" aria-hidden="true">
          <span style={{ width: `${percentOf(s)}%` }} />
        </span>
        <span>{progressLine(s, now)}</span>
      </div>
      {banner && <RunBannerView b={banner} title={banner.step ? (titleOf(banner.step) ?? null) : null} busy={busy} onOpen={() => banner.step && p.onReveal(banner.step)} onRetry={() => banner.step && retry(banner.step)} onNewBudget={() => setSetup(true)} />}
      {runSaid && <SaidLine said={runSaid} onDismiss={() => setRunSaid(null)} />}
      {m && <EditNotice m={m} />}
      {error && (
        <div className="pv-err" role="alert">
          Couldn't read it again: {error}. What's below is how it was.
        </div>
      )}
      <div className="pv-body">
        <div className={`pv-sheet ${m ? "pe-sheet" : ""}`} role="list" aria-label="Its steps, in order, with the wires between them">
          {m
            ? editRows(rows, m.ops, (sid) => titleOf(sid) ?? p.editing?.session(sid)?.title ?? sid).map((r) =>
                r.kind === "newStep" ? (
                  <NewStepLine key={`n:${r.key}`} m={m} r={r} />
                ) : r.kind === "newWire" ? (
                  <NewWireLine key={`nw:${r.key}`} m={m} r={r} />
                ) : (
                  <SheetLine
                    key={r.kind === "wire" ? `w:${r.key}` : `s:${r.id}`}
                    r={r}
                    mark={r.mark}
                    movedTo={r.kind === "wire" ? r.movedTo : null}
                    edit={r.kind === "step" ? <StepEditButton m={m} step={r.id} /> : <WireEditButtons m={m} r={r} />}
                    on={(r.kind === "wire" ? r.key : r.id) === selected}
                    sending={false}
                    menuOpen={false}
                    onPick={() => setPicked(r.kind === "wire" ? r.key : r.id)}
                    onReveal={() => undefined}
                    onSend={() => undefined}
                    onMenu={() => undefined}
                  />
                )
              )
            : rows.map((r) => (
                <SheetLine
                  key={r.kind === "wire" ? `w:${r.key}` : `s:${r.id}`}
                  r={r}
                  on={(r.kind === "wire" ? r.key : r.id) === selected}
                  sending={r.kind === "wire" && sending === r.key}
                  menuOpen={r.kind === "step" && menu?.step === r.id}
                  onPick={() => setPicked(r.kind === "wire" ? r.key : r.id)}
                  onReveal={() => r.kind === "step" && p.onReveal(r.id)}
                  onSend={() => r.kind === "wire" && r.send && void send(r.send)}
                  onMenu={(anchor) => r.kind === "step" && setMenu(menu?.step === r.id ? null : { step: r.id, anchor })}
                />
              ))}
          {!m && menu && menuStep && (
            <StepMenu
              pipeline={id}
              step={menuStep}
              anchor={menu.anchor}
              onClose={() => setMenu(null)}
              onDone={(x) => {
                setMenu(null);
                setRunSaid(x);
              }}
              onReveal={() => p.onReveal(menuStep.id)}
            />
          )}
          {!rows.length && <div className="pv-note">Its steps aren't on the landscape.</div>}
        </div>
        <aside className="pv-aside">
          {m ? (
            <div className="pe-aside" aria-label="What's staged, and its health">
              <ChangesPanel m={m} />
              <HealthPanel m={m} />
            </div>
          ) : (
            <>
              {(setup || runOn(s.run)) && <RunPanel key={setup ? "setup" : "on"} run={s.run} setup={setup} busy={busy} onStart={startRun} onSetup={() => setSetup(true)} onCancel={() => setSetup(false)} />}
              <div className="pv-shown" data-shown={selected ?? ""}>
                {shown ? (
                  <>
                    <div className="pv-shown-h">
                      <span className="pv-dot" style={{ background: shown.tone === "you" ? "var(--amber)" : "var(--idle)" }} />
                      <span className="pv-shown-t" style={{ color: shown.tone === "you" ? TONE_COLOUR.you : undefined }}>
                        {shown.title}
                      </span>
                      <span className="pv-shown-ft">{shown.fromTo}</span>
                    </div>
                    {editing ? (
                      <textarea
                        className="pv-msg-edit"
                        aria-label="The message"
                        value={draft!.body}
                        autoFocus
                        onChange={(e) => setDraft({ ...draft!, body: e.target.value })}
                        onKeyDown={(e) => {
                          if (e.key !== "Escape") return;
                          e.preventDefault();
                          e.stopPropagation();
                          setDraft(null);
                        }}
                      />
                    ) : shown.body !== null ? (
                      <div className="pv-msg" data-msg="">
                        {shown.body}
                      </div>
                    ) : null}
                    {shown.note && <span className="pv-shown-note">{shown.note}</span>}
                    {shown.send && (
                      <div className="pv-shown-acts">
                        <button type="button" className="pv-btn" data-act="edit-message" onClick={guard(() => (editing ? setDraft(null) : setDraft({ ...shown.send!, body: shown.send!.body })))}>
                          {editing ? "Undo edits" : "Edit message"}
                        </button>
                        <span className="pv-gap" />
                        <button type="button" className="primary" data-act="send" disabled={sending !== null} onClick={guard(() => void send(shown.send!))}>
                          {sending === shown.send.wire ? "Sending…" : "Send"}
                        </button>
                      </div>
                    )}
                    {said && <div className={`pv-said ${said.bad ? "bad" : ""}`}>{said.text}</div>}
                  </>
                ) : (
                  <span className="pv-shown-note">Nothing waits for you to send. Pick a handoff to read what went along it, or a step for its start prompt.</span>
                )}
              </div>
              <div className="pv-act-h">Activity</div>
              <div className="pv-acts" role="list" aria-label="Activity">
                {view.activity.map((a, i) => (
                  <div key={`${a.at}:${i}`} className="pv-act" role="listitem">
                    <span className="pv-act-at">{clock(a.at, now)}</span>
                    <span className="pv-act-t">{activityLine(a, titleOf)}</span>
                  </div>
                ))}
                {!view.activity.length && <div className="pv-note">Nothing yet: its handoffs, starts and exits show here as they happen.</div>}
              </div>
            </>
          )}
        </aside>
      </div>
      {m && <EditForms m={m} onReveal={p.onReveal} />}
    </section>
  );
}

/** One run sheet row: a step (status dot, title, ticket, agent and model, state, Open, its ⋯ menu) or a wire (glyph, where it goes, state, Preview and Send). */
function SheetLine({
  r,
  mark = null,
  movedTo = null,
  edit,
  on,
  sending,
  menuOpen,
  onPick,
  onReveal,
  onSend,
  onMenu,
}: {
  r: SheetRow;
  /** In Edit mode: what a staged change does to it, where a moved wire goes, and its edits in place of its actions. */
  mark?: "changed" | "removed" | "moved" | null;
  movedTo?: string | null;
  edit?: ReactNode;
  on: boolean;
  sending: boolean;
  menuOpen: boolean;
  onPick: () => void;
  onReveal: () => void;
  onSend: () => void;
  onMenu: (anchor: HTMLElement) => void;
}) {
  if (r.kind === "step")
    return (
      <div className={`pv-step ${on ? "on" : ""} ${mark ? `pe-${mark}` : ""}`} role="listitem" data-step={r.id} data-tone={r.tone} data-mark={mark ?? undefined} onClick={onPick}>
        <span className="pv-sdot" style={{ background: DOT_COLOUR[r.tone].fill, boxShadow: `inset 0 0 0 1.5px ${DOT_COLOUR[r.tone].ring}` }} />
        <span className="pv-st">{r.title}</span>
        {r.ticket && <span className="pv-tk">#{r.ticket}</span>}
        <span className="pv-ag">{r.model ? `${r.agent} · ${r.model}` : r.agent}</span>
        <span className="pv-state" style={{ color: TONE_COLOUR[r.tone] }}>
          {mark === "changed" && <span className="pe-tag">edited · </span>}
          {r.state}
        </span>
        {edit ?? (
          <>
        <button
          type="button"
          className="pv-open"
          data-tip="Its card on the canvas"
          onClick={(e) => {
            e.stopPropagation();
            onReveal();
          }}
        >
          Open
        </button>
        <button
          type="button"
          className={`pv-more ${menuOpen ? "on" : ""}`}
          aria-label={`${r.title}: Retry, Re-run, Skip, Replace, Run again`}
          aria-haspopup="dialog"
          aria-expanded={menuOpen}
          data-act="step-menu"
          onClick={(e) => {
            e.stopPropagation();
            onMenu(e.currentTarget);
          }}
        >
          ⋯
        </button>
          </>
        )}
      </div>
    );
  return (
    <div className={`pv-wire ${r.tone === "you" ? "you" : ""} ${on ? "on" : ""} ${mark ? `pe-${mark}` : ""}`} role="listitem" data-wire={r.key} data-tone={r.tone} data-mark={mark ?? undefined} onClick={onPick}>
      <span className="pv-glyph" aria-hidden="true">
        {r.glyph}
      </span>
      <span className="pv-wto">{r.to}</span>
      <span className="pv-wk">{r.label}</span>
      <span className="pv-gap" />
      <span className="pv-state" style={{ color: TONE_COLOUR[r.tone], fontWeight: r.tone === "you" ? 600 : 400 }}>
        {mark === "removed" ? <span className="pe-tag">removed · </span> : mark === "moved" ? <span className="pe-tag">moved {movedTo} · </span> : null}
        {r.state}
      </span>
      {edit}
      {!edit && r.send && (
        <>
          <button
            type="button"
            className="pv-btn sm"
            data-act="preview"
            onClick={(e) => {
              e.stopPropagation();
              onPick();
            }}
          >
            Preview
          </button>
          <button
            type="button"
            className="primary sm"
            data-act="send"
            disabled={sending}
            onClick={(e) => {
              e.stopPropagation();
              onPick();
              onSend();
            }}
          >
            {sending ? "Sending…" : "Send"}
          </button>
        </>
      )}
    </div>
  );
}

/** Its name, a click from being renamed in place (pipelines:rename): Enter keeps it, Esc puts it back, "" its steps' name. */
function PipelineName({ id, name, named }: { id: string; name: string; named: boolean }) {
  const [value, setValue] = useState<string | null>(null);
  const [said, setSaid] = useState<string | null>(null);
  const busy = useRef(false);
  const save = async () => {
    if (value === null || busy.current) return;
    const next = value.trim();
    if (next === (named ? name : "")) return setValue(null);
    busy.current = true;
    try {
      const r: IpcResult<PipelineRenamed> = await window.mb.pipelinesRename(id, next);
      if (isErr(r)) return setSaid(`Not renamed: ${r.error}`);
      setValue(null);
      setSaid(r.unsaved ? `Renamed, but ${r.unsaved}` : null);
    } catch (err) {
      console.error(`[mockingbird] renaming pipeline ${id}:`, err);
      setSaid(`Not renamed: ${err instanceof Error ? err.message : String(err)}`);
    } finally {
      busy.current = false;
    }
  };
  return (
    <span className="pv-name-w">
      {value === null ? (
        <button type="button" className="pv-name" data-tip="Rename it" onClick={() => (setSaid(null), setValue(named ? name : ""))}>
          {name}
        </button>
      ) : (
        <input
          className="pv-name-in"
          aria-label="The pipeline's name"
          autoFocus
          value={value}
          maxLength={PIPELINE_NAME_MAX}
          placeholder={`${name} — empty puts back the name from its steps`}
          onChange={(e) => setValue(e.target.value)}
          onBlur={() => void save()}
          onKeyDown={(e) => {
            if (e.key === "Enter") void save();
            if (e.key === "Escape") {
              e.preventDefault();
              e.stopPropagation();
              setValue(null);
            }
          }}
        />
      )}
      {said && <span className="pv-name-said">{said}</span>}
    </span>
  );
}
