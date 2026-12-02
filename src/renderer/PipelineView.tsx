import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { isErr, type IpcResult, type TicketPipeline } from "../shared/types";
import { PIPELINE_NAME_MAX, type PipelineRenamed, type PipelineView as View } from "../shared/pipelineApi";
import { StageChip } from "./TicketPipeline";
import { CloseIcon } from "./Icons";
import { useEscape } from "./useEscape";
import { useArrivalGuard } from "./answerGuard";
import { activityLine, clock, DOT_COLOUR, firstToSend, originLine, percentOf, progressLine, sheetRows, shownFor, TONE_COLOUR, type SheetRow, type WireRow } from "./pipelineViewModel";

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

export interface PipelineViewProps {
  id: string;
  /** Every ticket's stage (usePipelines). */
  stages: Record<string, TicketPipeline>;
  /** Area `key`'s ticket, when it's a work item's. */
  areaTicket: (key: string) => { id: string; title: string } | null;
  /** A ticket's Stages dialog. */
  onStages: (ticket: { id: string; title: string }) => void;
  /** Its Edit: the editing that will move into the pipeline's edit mode, until then the old window's (PipelinePanel.tsx). */
  edit: boolean;
  onEdit: (on: boolean) => void;
  editor: (v: View) => ReactNode;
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
 * prompt. Under that, what happened (Activity). Edit shows the step editing the old Pipeline window had. The header
 * leaves room for the run's own controls (`.pv-run`), which come with unattended runs.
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
          <PipelineName id={s.id} name={s.name} named={s.named} />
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
        {/* the run's own controls (unattended runs) go here */}
        <div className="pv-run" data-slot="run-controls" />
        <div className="pv-show" role="group" aria-label="Show it">
          <button type="button" className="on" aria-pressed="true">
            Run sheet
          </button>
          <button type="button" aria-pressed="false" data-act="canvas" data-tip="Close this view and frame the pipeline on the canvas" onClick={() => p.onFrame(view)}>
            On the canvas
          </button>
        </div>
        <button type="button" className={`pv-btn ${p.edit ? "on" : ""}`} aria-pressed={p.edit} data-act="edit" data-tip="Its steps' prompts, models and handoffs, and adding or removing a step" onClick={() => p.onEdit(!p.edit)}>
          {p.edit ? "Done editing" : "Edit"}
        </button>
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
      {error && (
        <div className="pv-err" role="alert">
          Couldn't read it again: {error}. What's below is how it was.
        </div>
      )}
      <div className="pv-body">
        <div className="pv-sheet" role="list" aria-label="Its steps, in order, with the wires between them">
          {rows.map((r) => (
            <SheetLine key={r.kind === "wire" ? `w:${r.key}` : `s:${r.id}`} r={r} on={(r.kind === "wire" ? r.key : r.id) === selected} sending={r.kind === "wire" && sending === r.key} onPick={() => setPicked(r.kind === "wire" ? r.key : r.id)} onReveal={() => r.kind === "step" && p.onReveal(r.id)} onSend={() => r.kind === "wire" && r.send && void send(r.send)} />
          ))}
          {!rows.length && <div className="pv-note">Its steps aren't on the landscape.</div>}
        </div>
        <aside className="pv-aside">
          {p.edit ? (
            <div className="pv-edit" aria-label="Edit the pipeline">
              {p.editor(view)}
            </div>
          ) : (
            <>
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
                    <span className="pv-act-t">{activityLine(a)}</span>
                  </div>
                ))}
                {!view.activity.length && <div className="pv-note">Nothing yet: its handoffs, starts and exits show here as they happen.</div>}
              </div>
            </>
          )}
        </aside>
      </div>
    </section>
  );
}

/** One run sheet row: a step (status dot, title, ticket, agent and model, state, Open) or a wire (glyph, where it goes, state, Preview and Send). */
function SheetLine({ r, on, sending, onPick, onReveal, onSend }: { r: SheetRow; on: boolean; sending: boolean; onPick: () => void; onReveal: () => void; onSend: () => void }) {
  if (r.kind === "step")
    return (
      <div className={`pv-step ${on ? "on" : ""}`} role="listitem" data-step={r.id} data-tone={r.tone} onClick={onPick}>
        <span className="pv-sdot" style={{ background: DOT_COLOUR[r.tone].fill, boxShadow: `inset 0 0 0 1.5px ${DOT_COLOUR[r.tone].ring}` }} />
        <span className="pv-st">{r.title}</span>
        {r.ticket && <span className="pv-tk">#{r.ticket}</span>}
        <span className="pv-ag">{r.model ? `${r.agent} · ${r.model}` : r.agent}</span>
        <span className="pv-state" style={{ color: TONE_COLOUR[r.tone] }}>
          {r.state}
        </span>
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
      </div>
    );
  return (
    <div className={`pv-wire ${r.tone === "you" ? "you" : ""} ${on ? "on" : ""}`} role="listitem" data-wire={r.key} data-tone={r.tone} onClick={onPick}>
      <span className="pv-glyph" aria-hidden="true">
        {r.glyph}
      </span>
      <span className="pv-wto">{r.to}</span>
      <span className="pv-wk">{r.label}</span>
      <span className="pv-gap" />
      <span className="pv-state" style={{ color: TONE_COLOUR[r.tone], fontWeight: r.tone === "you" ? 600 : 400 }}>
        {r.state}
      </span>
      {r.send && (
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
