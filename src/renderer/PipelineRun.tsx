import { useRef, useState } from "react";
import { AGENT_NAME, isErr, type AgentKind, type IpcResult } from "../shared/types";
import { RUN_BUDGET_DEFAULT, RUN_BUDGET_MAX, STOP_RULES, type PipelineRun } from "../shared/pipelineRuns";
import type { RunOptions, StepReplacement, StepView } from "../shared/pipelineApi";
import { Toggle } from "./Toggle";
import { Select } from "./Menu";
import { AnchoredPopover } from "./Popover";
import { CatalogNote, effortOptionsFor, modelOptionsFor, useCatalog } from "./TemplatePicker";
import { recoveredLine, runOn, sendsLine, STOP_LINE, TONE_COLOUR, type RunBanner, type Tone } from "./pipelineViewModel";

/**
 * A pipeline's unattended run and its recoveries, in its view (PipeView.dc.html, PipeRun.dc.html): the header's Run
 * unattended switch, sends used, Pause or Resume and Send all ready; the banner while it's stopped for you; the
 * Unattended run panel (its budget, whether it starts steps that haven't started, its stop rules); and a step's ⋯ menu
 * (Retry, Re-run from here, Skip and continue, Replace step with…, Run again on another ticket). Each answer is said in
 * the view (`Said`), a recovery's with what became of the run.
 */

/** A control's answer, said in the view. */
export interface Said {
  text: string;
  tone: Tone;
}

/** A pipelines:* call, a failure logged: its answer, or { error }. */
export async function pipeCall<T>(what: string, f: () => Promise<IpcResult<T>>): Promise<T | { error: string }> {
  try {
    const r = await f();
    if (isErr(r)) console.warn(`[mockingbird] ${what}: ${r.error}`);
    return r;
  } catch (err) {
    console.error(`[mockingbird] ${what}:`, err);
    return { error: err instanceof Error ? err.message : String(err) };
  }
}

/** The header's run controls: Run unattended, the sends it has used, Pause or Resume, and Send all ready (N). */
export function RunControls({
  run,
  ready,
  busy,
  sendReadyWhyOff,
  canResume,
  onSwitch,
  onPause,
  onResume,
  onSendReady,
}: {
  run: PipelineRun | null;
  /** Messages Send all ready would send. */
  ready: number;
  busy: string | null;
  /** Why Send all ready is off, while it is. */
  sendReadyWhyOff: string | null;
  canResume: boolean;
  onSwitch: (on: boolean) => void;
  onPause: () => void;
  onResume: () => void;
  onSendReady: () => void;
}) {
  const on = runOn(run);
  return (
    <div className="pv-run" data-slot="run-controls">
      <label className="pv-runsw" data-tip={on ? "Turn it off: nothing more sends by itself" : "Let its asking gates send by themselves, within a send budget, stopping for you by its rules"}>
        <Toggle on={on} label="Run unattended" disabled={busy !== null} onChange={onSwitch} />
        <span>Run unattended</span>
      </label>
      {on && (
        <span className="pv-meter" data-run="sends">
          <span className="pv-mbar" aria-hidden="true">
            <span style={{ width: `${Math.min(100, Math.round((100 * run.used) / Math.max(1, run.budget)))}%` }} />
          </span>
          {sendsLine(run)}
        </span>
      )}
      {on && run.state === "running" && (
        <button type="button" className="pv-btn" data-act="pause" disabled={busy !== null} data-tip="Nothing sends by itself until you resume it; your own Send still works" onClick={onPause}>
          {busy === "pause" ? "Pausing…" : "Pause"}
        </button>
      )}
      {on && run.state !== "running" && canResume && (
        <button type="button" className="pv-btn" data-act="resume" disabled={busy !== null} data-tip="Go on, sending what's ready within its budget" onClick={onResume}>
          {busy === "resume" ? "Resuming…" : "Resume"}
        </button>
      )}
      {ready > 0 && (
        <button type="button" className="primary pv-sendall" data-act="send-ready" disabled={busy !== null || !!sendReadyWhyOff} data-tip={sendReadyWhyOff ?? "Send each message the run sheet shows waiting for you, exactly as shown"} onClick={onSendReady}>
          {busy === "send-ready" ? "Sending…" : `Send all ready (${ready})`}
        </button>
      )}
    </div>
  );
}

/** The banner while a run is paused or stopped for you: why, what it waits for, and its step's Open and Retry. */
export function RunBannerView({ b, title, busy, onOpen, onRetry, onNewBudget }: { b: RunBanner; title: string | null; busy: string | null; onOpen: () => void; onRetry: () => void; onNewBudget: () => void }) {
  return (
    <div className={`pv-banner t-${b.tone}`} role="status" data-run-banner={b.tone}>
      <span className="pv-bdot" aria-hidden="true" />
      <span className="pv-btext">
        <b>{b.lead}</b> {b.rest}
      </span>
      {b.step && (
        <button type="button" className="pv-btn sm" data-act="banner-open" onClick={onOpen}>
          Open {title ?? "its step"}
        </button>
      )}
      {!b.resume && (
        <button type="button" className="pv-btn sm" data-act="new-budget" onClick={onNewBudget}>
          New budget…
        </button>
      )}
      {b.retry && (
        <button type="button" className="primary sm" data-act="banner-retry" disabled={busy !== null} onClick={onRetry}>
          {busy === "retry" ? "Retrying…" : "Retry"}
        </button>
      )}
    </div>
  );
}

/**
 * The aside's Unattended run panel: turning it on (`setup`: its budget, whether it starts steps that haven't started,
 * Start), or, while on, what it was given. Its stop rules are all on in this version, shown so what stops it is known.
 */
export function RunPanel({ run, setup, busy, onStart, onSetup, onCancel }: { run: PipelineRun | null; setup: boolean; busy: string | null; onStart: (o: RunOptions) => void; onSetup: () => void; onCancel: () => void }) {
  const on = runOn(run);
  const [budget, setBudget] = useState(String(on ? run.budget : RUN_BUDGET_DEFAULT));
  const [startNew, setStartNew] = useState(on ? run.startNotStarted : true);
  const n = Number(budget);
  const badBudget = !Number.isInteger(n) || n < 1 || n > RUN_BUDGET_MAX ? `A whole number of sends from 1 to ${RUN_BUDGET_MAX}` : null;
  const stops = on && !setup ? run.stops : STOP_RULES;
  return (
    <div className="pv-runp" aria-label="Unattended run" data-run-panel={setup ? "setup" : "on"}>
      <div className="pv-runp-h">
        <span>Unattended run</span>
        {on && !setup && (
          <button type="button" className="pv-btn sm" data-act="new-budget" onClick={onSetup}>
            New budget…
          </button>
        )}
      </div>
      {setup ? (
        <>
          <label className="pv-runp-row">
            <span>Send budget</span>
            <input className="pv-budget" type="number" min={1} max={RUN_BUDGET_MAX} step={1} value={budget} aria-invalid={!!badBudget} onChange={(e) => setBudget(e.target.value)} />
          </label>
          {badBudget && <span className="pv-runp-err">{badBudget}</span>}
          <label className="pv-runp-row">
            <span>Start steps that haven't started</span>
            <input type="checkbox" data-opt="start-not-started" checked={startNew} onChange={(e) => setStartNew(e.target.checked)} />
          </label>
        </>
      ) : (
        on && (
          <>
            <div className="pv-runp-row">
              <span>Send budget</span>
              <span className="pv-runp-v">{sendsLine(run)} used</span>
            </div>
            <div className="pv-runp-row">
              <span>Start steps that haven't started</span>
              <span className={`pv-runp-v ${run.startNotStarted ? "on" : ""}`}>{run.startNotStarted ? "On" : "Off"}</span>
            </div>
          </>
        )
      )}
      <span className="pv-runp-sub">Stops when</span>
      {STOP_RULES.map((r) => (
        <label key={r} className="pv-stop" data-stop={r} data-tip="Every rule is on in this version">
          <input type="checkbox" checked={stops.includes(r)} disabled readOnly />
          {STOP_LINE[r]}
        </label>
      ))}
      <span className="pv-runp-note">
        {setup && on ? "Starting it again counts its sends from none. " : ""}Amber only when it has stopped for you. Pause holds every gate; turning this off sends nothing more by itself.
      </span>
      {setup && (
        <div className="pv-runp-acts">
          <button type="button" className="pv-btn" data-act="run-cancel" onClick={onCancel}>
            Cancel
          </button>
          <span className="pv-gap" />
          <button type="button" className="primary" data-act="run-start" disabled={!!badBudget || busy !== null} onClick={() => onStart({ budget: n, startNotStarted: startNew })}>
            {busy === "run" ? "Starting…" : on ? "Start again" : "Run unattended"}
          </button>
        </div>
      )}
    </div>
  );
}

type MenuForm = "skip" | "replace" | "again" | null;

/**
 * A step's ⋯ menu: Retry, Re-run from here, Skip and continue (asking what the next steps are told in its place),
 * Replace step with… (another agent, model or effort), Run again on another ticket, and Open. What it did is said in
 * the view (`onDone`) as it closes; what stops it is said in it.
 */
export function StepMenu({ pipeline, step, anchor, onClose, onDone, onReveal }: { pipeline: string; step: StepView; anchor: HTMLElement; onClose: () => void; onDone: (said: Said) => void; onReveal: () => void }) {
  const [form, setForm] = useState<MenuForm>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const going = useRef(false);
  const run = async (what: string, f: () => Promise<Said | string>) => {
    if (going.current) return;
    going.current = true;
    setBusy(what);
    setErr(null);
    try {
      const r = await f();
      if (typeof r === "string") setErr(r);
      else onDone(r);
    } catch (e) {
      console.error(`[mockingbird] ${step.id}'s ${what} in pipeline ${pipeline}:`, e);
      setErr(`It didn't go: ${e instanceof Error ? e.message : String(e)}`);
    } finally {
      going.current = false;
      setBusy(null);
    }
  };
  const retry = (mode: "retry" | "rerun") =>
    run(mode, async () => {
      const r = await pipeCall(`${mode} ${step.id} in pipeline ${pipeline}`, () => window.mb.pipelinesRetry(pipeline, step.id, mode));
      return isErr(r) ? `${step.title} wasn't ${mode === "rerun" ? "re-run" : "retried"}: ${r.error}` : recoveredLine(r.said, r.run);
    });
  const item = (key: string, t: string, d: string, onPick: () => void, off?: string) => (
    <button type="button" role="menuitem" className="pv-mi" data-item={key} disabled={busy !== null || !!off} title={off} onClick={onPick}>
      <span className="pv-mi-t">{busy === key ? `${t}…` : t}</span>
      <span className="pv-mi-d">{off ?? d}</span>
    </button>
  );
  const skip = (summary: string) =>
    run("skip", async () => {
      const r = await pipeCall(`skip ${step.id} in pipeline ${pipeline}`, () => window.mb.pipelinesSkip(pipeline, step.id, summary));
      if (isErr(r)) return `Not skipped: ${r.error}`;
      if ("refused" in r) return `Not skipped: ${r.refused}`;
      return recoveredLine(`${step.title} counts as done, and its handoffs are readied`, r.run);
    });
  const replace = (change: StepReplacement) =>
    run("replace", async () => {
      const r = await pipeCall(`replace ${step.id} in pipeline ${pipeline}`, () => window.mb.pipelinesReplace(pipeline, step.id, change));
      return isErr(r) ? `Not replaced: ${r.error}` : recoveredLine(r.said, r.run);
    });
  const again = (ticket: string) =>
    run("again", async () => {
      const r = await pipeCall(`run pipeline ${pipeline} again on #${ticket}`, () => window.mb.pipelinesRunAgain(pipeline, ticket));
      if (isErr(r)) return `Not laid out again: ${r.error}`;
      return { text: r.notes.length ? r.notes.join(" ") : `Laid out again on #${ticket}: ${r.steps.length} steps.`, tone: "plain" as const };
    });
  const back = () => {
    setErr(null);
    setForm(null);
  };
  const terminal = step.agent === "terminal";
  return (
    <AnchoredPopover anchor={anchor} align="end" refit className="pv-menu" label={`${step.title}: recover it`} onClose={onClose}>
      {form === null && (
        <div role="menu" aria-label={step.title}>
          {item("retry", "Retry", "Start it again with the same prompt and handoff", () => void retry("retry"))}
          {item("rerun", "Re-run from here", "Retry it, then send on as the run does", () => void retry("rerun"))}
          {item("skip", "Skip and continue…", "Count it done and send its handoffs on", () => setForm("skip"))}
          {item("replace", "Replace step with…", "Another agent or model, its wires kept", () => setForm("replace"), terminal ? "A terminal has no agent or model to replace" : undefined)}
          {item("again", "Run again on another ticket…", "This pipeline laid out again for another ticket", () => setForm("again"))}
          {item("open", "Open", "Its card on the canvas", () => (onClose(), onReveal()))}
        </div>
      )}
      {form === "skip" && <SkipForm step={step} busy={busy} onBack={back} onSkip={(summary) => void skip(summary)} />}
      {form === "replace" && !terminal && <ReplaceForm step={step as StepView & { agent: AgentKind }} busy={busy} onBack={back} onReplace={(change) => void replace(change)} />}
      {form === "again" && <AgainForm busy={busy} onBack={back} onAgain={(ticket) => void again(ticket)} />}
      {err && (
        <div className="mp-err pv-menu-err" role="alert">
          {err}
        </div>
      )}
    </AnchoredPopover>
  );
}

function FormHead({ title, onBack }: { title: string; onBack: () => void }) {
  return (
    <div className="pv-mf-h">
      <button type="button" className="pv-mf-back" aria-label="Back to the menu" onClick={onBack}>
        ‹
      </button>
      <span>{title}</span>
    </div>
  );
}

function SkipForm({ step, busy, onBack, onSkip }: { step: StepView; busy: string | null; onBack: () => void; onSkip: (summary: string) => void }) {
  const [summary, setSummary] = useState("");
  return (
    <div className="pv-mf" data-form="skip">
      <FormHead title={`Skip ${step.title}`} onBack={onBack} />
      <span className="pv-mf-note">It counts as done, as Finish step does: its handoffs are readied with what you write here in place of its summary.</span>
      <textarea className="pv-mf-text" aria-label="What the next steps are told" autoFocus placeholder="What the steps after it should be told: what it did, or what to do instead" value={summary} onChange={(e) => setSummary(e.target.value)} />
      <div className="pv-mf-acts">
        <button type="button" className="primary" data-act="skip" disabled={!summary.trim() || busy !== null} onClick={() => onSkip(summary.trim())}>
          {busy === "skip" ? "Skipping…" : "Skip and continue"}
        </button>
      </div>
    </div>
  );
}

const KEEP = "=";

function ReplaceForm({ step, busy, onBack, onReplace }: { step: StepView & { agent: AgentKind }; busy: string | null; onBack: () => void; onReplace: (change: StepReplacement) => void }) {
  const read = useCatalog();
  const [agent, setAgent] = useState<AgentKind>(step.agent);
  const [model, setModel] = useState(step.model ?? "");
  const [effort, setEffort] = useState(KEEP);
  const moved = agent !== step.agent;
  const change: StepReplacement = {
    ...(moved ? { agent, model: model || null } : model !== (step.model ?? "") ? { model: model || null } : {}),
    ...(effort !== KEEP ? { effort: effort || null } : {}),
  };
  const pickAgent = (a: AgentKind) => {
    setAgent(a);
    setModel(a === step.agent ? (step.model ?? "") : "");
    setEffort(KEEP);
  };
  return (
    <div className="pv-mf" data-form="replace">
      <FormHead title={`Replace ${step.title} with…`} onBack={onBack} />
      <div className="pv-seg" role="radiogroup" aria-label="Its agent">
        {(Object.keys(AGENT_NAME) as AgentKind[]).map((a) => (
          <button key={a} type="button" role="radio" aria-checked={agent === a} className={agent === a ? "on" : ""} data-agent={a} onClick={() => pickAgent(a)}>
            {AGENT_NAME[a]}
          </button>
        ))}
      </div>
      <label className="pv-mf-row">
        <span>Model</span>
        <Select value={model} title="Its model" options={modelOptionsFor(read.catalog, agent, agent === step.agent ? step.model : null)} onChange={setModel} />
      </label>
      <label className="pv-mf-row">
        <span>Effort</span>
        <Select value={effort} title="Its effort" options={[...(moved ? [] : [{ value: KEEP, label: "As it is" }]), ...effortOptionsFor(read.catalog, agent, null)]} onChange={setEffort} />
      </label>
      <CatalogNote read={read} />
      <span className="pv-mf-note">{moved ? `A fresh ${AGENT_NAME[agent]} session in its folder, told what it was told before, takes its wires.` : "It restarts in place with these, keeping its wires."}</span>
      <div className="pv-mf-acts">
        <button type="button" className="primary" data-act="replace" disabled={!Object.keys(change).length || busy !== null} onClick={() => onReplace(change)}>
          {busy === "replace" ? "Replacing…" : "Replace"}
        </button>
      </div>
    </div>
  );
}

function AgainForm({ busy, onBack, onAgain }: { busy: string | null; onBack: () => void; onAgain: (ticket: string) => void }) {
  const [ticket, setTicket] = useState("");
  const id = ticket.trim().replace(/^#/, "");
  return (
    <div className="pv-mf" data-form="again">
      <FormHead title="Run again on another ticket" onBack={onBack} />
      <span className="pv-mf-note">Its steps and wires laid out again, as a template is, for the ticket you name.</span>
      <input
        className="pv-mf-in"
        aria-label="The ticket"
        autoFocus
        placeholder="Ticket number, e.g. 5170"
        value={ticket}
        onChange={(e) => setTicket(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter" && id && busy === null) onAgain(id);
        }}
      />
      <div className="pv-mf-acts">
        <button type="button" className="primary" data-act="again" disabled={!id || busy !== null} onClick={() => onAgain(id)}>
          {busy === "again" ? "Laying it out…" : "Lay it out"}
        </button>
      </div>
    </div>
  );
}

/** A control's answer under the header: amber only when it's yours to act on, red when it didn't go. */
export function SaidLine({ said, onDismiss }: { said: Said; onDismiss: () => void }) {
  return (
    <div className={`pv-notice t-${said.tone}`} role="status" data-said={said.tone}>
      <span style={{ color: said.tone === "plain" ? undefined : TONE_COLOUR[said.tone] }}>{said.text}</span>
      <button type="button" className="pv-notice-x" aria-label="Dismiss" onClick={onDismiss}>
        ×
      </button>
    </div>
  );
}
