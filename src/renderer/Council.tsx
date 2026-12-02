import React, { useEffect, useMemo, useRef, useState } from "react";
import { ASK_TIMEOUTS_MIN, DEFAULT_ASK_TIMEOUT_MIN, isErr, type CollabMessage, type CollabMode, type CollabParticipantSpec, type CollabLoadProblem, type CollabPermissionRequest, type CollabRoom, type IpcResult } from "../shared/types";
import {
  accessFlags,
  accessOf,
  agreement,
  effortOptions,
  hasAccess,
  initials,
  isLong,
  kindLabel,
  moveAt,
  roundsGrid,
  seedSeats,
  summaryOf,
  threadItems,
  toggleAccess,
  unusedModel,
  waited,
  type Access,
  type Catalog,
} from "./collabView";
import { ModelSelect, ModelsSection } from "./CollabModels";
import { MenuButton, Pick, Select } from "./Menu";
import { PanelRightIcon } from "./Icons";
import { RepoPick } from "./RepoPick";
import { CouncilTicketsDialog } from "./CouncilTickets";
import { useAction, type RunAction } from "./useAction";
import { usePersisted, oneOf } from "./prefs";

const MODES: { id: CollabMode; label: string; note: string }[] = [
  { id: "step", label: "Step", note: "one round, then waits for you" },
  { id: "auto", label: "Auto", note: "runs a set number of rounds" },
  { id: "consensus", label: "Until agreed", note: "stops when every model agrees" },
];
/** Up to this many councils, the list shows unless it was collapsed. */
const SHORT_LIST = 6;
const nextMode = (m: CollabMode): CollabMode => MODES[(MODES.findIndex((x) => x.id === m) + 1) % MODES.length].id;

/** Councils: several models discuss an idea with the user; edits only happen after the user approves a plan. */
export function CouncilView({ onOpenSession, focusRoom }: { onOpenSession: (sessionId: string) => void; focusRoom?: { id: string; n: number } | null }) {
  const [rooms, setRooms] = useState<CollabRoom[]>([]);
  const [catalog, setCatalog] = useState<Catalog>({ presets: [], efforts: { claude: [], codex: [] } });
  const [selected, setSelected] = useState<string | "new" | null>(null);
  const [error, setError] = useState("");
  // the council list shows by default while it's short; once toggled, it stays as left
  const [listPref, setListPref] = usePersisted<boolean | null>("mb.collab.list", null);
  // room files on disk that couldn't be read: left in place, and named here so a vanished room isn't a mystery
  const [unreadable, setUnreadable] = useState<CollabLoadProblem[]>([]);

  useEffect(() => {
    window.mb.collabModels().then(setCatalog, (err: unknown) => setError(`Couldn't list the models: ${err instanceof Error ? err.message : err}`));
    window.mb.collabProblems().then((r: IpcResult<CollabLoadProblem[]>) => (isErr(r) ? setError(r.error) : setUnreadable(r)));
    window.mb.collabList().then((r: IpcResult<CollabRoom[]>) => {
      if (isErr(r)) return setError(r.error);
      setRooms(r);
      setSelected((s) => s ?? r[0]?.id ?? "new");
    });
    return window.mb.onCollabChanged((room: CollabRoom) =>
      setRooms((rs) => (rs.some((r) => r.id === room.id) ? rs.map((r) => (r.id === room.id ? room : r)) : [room, ...rs]))
    );
  }, []);

  useEffect(() => {
    if (focusRoom) setSelected(focusRoom.id);
  }, [focusRoom]);

  const room = rooms.find((r) => r.id === selected) ?? null;
  const railOpen = listPref ?? rooms.length <= SHORT_LIST;

  return (
    <div className="collab">
      <aside className={`collab-rooms ${railOpen ? "" : "rail"}`}>
        <div className="collab-rail-top">
          <button className="icon" data-tip={railOpen ? "Collapse the council list" : "Show the council list"} aria-label={railOpen ? "Collapse the council list" : "Show the council list"} onClick={() => setListPref(!railOpen)}>
            ☰
          </button>
          {railOpen ? (
            <button className="primary collab-new" onClick={() => setSelected("new")}>New council</button>
          ) : (
            <button className={`icon collab-rail-new ${selected === "new" ? "on" : ""}`} data-tip="New council" aria-label="New council" onClick={() => setSelected("new")}>+</button>
          )}
        </div>
        {rooms.map((r) =>
          railOpen ? (
            <button key={r.id} className={`collab-room-row ${r.id === selected ? "on" : ""}`} onClick={() => setSelected(r.id)}>
              <span className="t">
                {r.running && <span className="dot sm working" />}
                {r.title}
              </span>
              <span className="s">
                {r.participants.filter((p) => !p.removed).map((p) => p.label.replace(/^Claude /, "")).join(" · ")} · round {r.round}
                {r.plan?.approved ? " · plan approved" : ""}
                {!!r.pending?.length && <span className="collab-needs"> · needs your OK</span>}
              </span>
            </button>
          ) : (
            <button
              key={r.id}
              className={`collab-rail-item ${r.id === selected ? "on" : ""}`}
              data-tip={`${r.title}${r.running ? " — running" : ""}${r.pending?.length ? " — needs your OK" : ""}`}
              aria-label={r.title}
              onClick={() => setSelected(r.id)}
            >
              {initials(r.title)}
              {r.pending?.length ? <span className="collab-rail-dot ask" /> : r.running ? <span className="collab-rail-dot run" /> : null}
            </button>
          )
        )}
      </aside>
      <main className="collab-main">
        {error && <div className="err">{error}</div>}
        {unreadable.length > 0 && (
          <div className="err" title={unreadable.map((p) => `${p.file}: ${p.error}`).join("\n")}>
            {unreadable.length === 1 ? "A council's file couldn't be read" : `${unreadable.length} council files couldn't be read`} and {unreadable.length === 1 ? "isn't" : "aren't"} listed:{" "}
            {unreadable.map((p) => `${p.file} (${p.error})`).join("; ")}
          </div>
        )}
        {selected === "new" || !room ? (
          <NewRoom
            catalog={catalog}
            onCreated={(r) => {
              setRooms((rs) => [r, ...rs.filter((x) => x.id !== r.id)]);
              setSelected(r.id);
              window.mb.collabRun(r.id);
            }}
          />
        ) : (
          <Room
            key={room.id}
            room={room}
            catalog={catalog}
            onDeleted={() => {
              setRooms((rs) => rs.filter((r) => r.id !== room.id));
              setSelected("new");
            }}
            onOpenSession={onOpenSession}
          />
        )}
      </main>
    </div>
  );
}

function NewRoom({ catalog, onCreated }: { catalog: Catalog; onCreated: (r: CollabRoom) => void }) {
  const [title, setTitle] = useState("");
  const [brief, setBrief] = useState("");
  const [seats, setSeats] = useState<CollabParticipantSpec[]>([]);
  const [repo, setRepo] = useState("");
  const [mode, setMode] = useState<CollabMode>("auto");
  const [error, setError] = useState("");
  // seated once, when the catalog arrives; seats edited since are the user's
  const seeded = useRef(false);
  useEffect(() => {
    if (seeded.current || !catalog.presets.length) return;
    seeded.current = true;
    setSeats((s) => (s.length ? s : seedSeats(catalog)));
  }, [catalog]);
  const create = async () => {
    const r: IpcResult<CollabRoom> = await window.mb.collabCreate({ title, brief, repoPath: repo || null, participants: seats, mode });
    if (isErr(r)) return setError(r.error);
    onCreated(r);
  };
  return (
    <div className="collab-new-room">
      <h2>New council</h2>
      <p className="set-lede">
        Pick the models, describe the idea, and they'll discuss it in turns. They can read a repo for context, but nothing is
        changed until you approve a plan — then an Orchestrator on a new branch proposes the workspaces to build it, for you to lay out.
      </p>
      <label>Repository <span className="wi-note">optional — pick one to let models read the code</span></label>
      <RepoPick none="No repository — ideas only" value={repo} onChange={setRepo} />
      <label>Models <span className="wi-note">they speak in this order</span></label>
      <SeatEditor seats={seats} onChange={setSeats} catalog={catalog} hasRepo={!!repo} />
      <label>Title</label>
      <input type="text" placeholder="e.g. Donor list CSV export" value={title} onChange={(e) => setTitle(e.target.value)} />
      <label>The idea or feature</label>
      <textarea
        rows={7}
        placeholder="e.g. Export the donor list to CSV, keeping the user's filters"
        value={brief}
        onChange={(e) => setBrief(e.target.value)}
      />
      <label>Pacing</label>
      <ModeSeg mode={mode} onMode={setMode} />
      {error && <div className="err">{error}</div>}
      <div className="set-actions">
        <button
          className="primary"
          disabled={!brief.trim() || seats.length < 2}
          data-tip={!brief.trim() ? "Describe the idea first" : seats.length < 2 ? "Pick at least two models" : undefined}
          onClick={create}
        >
          Start discussion
        </button>
      </div>
    </div>
  );
}

function ModeSeg({ mode, onMode }: { mode: CollabMode; onMode: (m: CollabMode) => void }) {
  return (
    <span className="seg collab-mode" title="Shift+Tab in the message box cycles these">
      {MODES.map((m) => (
        <button key={m.id} className={mode === m.id ? "on" : ""} title={m.note} onClick={() => onMode(m.id)}>
          {m.label}
        </button>
      ))}
    </span>
  );
}

type Call = RunAction;

function Room({ room, catalog, onDeleted, onOpenSession }: { room: CollabRoom; catalog: Catalog; onDeleted: () => void; onOpenSession: (id: string) => void }) {
  const [draft, setDraft] = useState("");
  const { busy, doing, run: call, error } = useAction();
  const [view, setView] = usePersisted<"thread" | "rounds">("mb.collab.view", "thread", true, oneOf(["thread", "rounds"]));
  const [inspector, setInspector] = usePersisted<boolean>("mb.collab.inspector", true);
  const [open, setOpen] = useState<Set<string>>(() => new Set()); // folded messages / grid cells the user opened
  const endRef = useRef<HTMLDivElement>(null);
  const asksRef = useRef<HTMLDivElement>(null);
  const label = useMemo(() => Object.fromEntries(room.participants.map((p) => [p.key, p.label])), [room.participants]);
  const color = useMemo(() => Object.fromEntries(room.participants.map((p) => [p.key, p.color])), [room.participants]);
  const agree = agreement(room);
  const pending = room.pending ?? [];
  const toggle = (id: string) =>
    setOpen((s) => {
      const n = new Set(s);
      if (n.has(id)) n.delete(id);
      else n.add(id);
      return n;
    });
  // braces matter: scrollIntoView returns a Promise in current Chromium, and React
  // would call a returned value as the effect's cleanup (crashing on unmount)
  useEffect(() => {
    endRef.current?.scrollIntoView({ block: "end" });
  }, [room.messages.length, room.speaking, view]);

  const setMode = (mode: CollabMode, rounds?: number) => call("mode", () => window.mb.collabMode(room.id, mode, rounds));
  const send = async () => {
    const t = draft.trim();
    if (!t) return;
    const r = await call("send", () => window.mb.collabSend(room.id, t));
    if (!isErr(r)) setDraft("");
  };
  const jumpTo = (messageId: string) => {
    setView("thread");
    setOpen((s) => new Set(s).add(messageId));
    setTimeout(() => document.getElementById(`collab-msg-${messageId}`)?.scrollIntoView({ block: "start", behavior: "smooth" }), 50);
  };

  return (
    <div className="collab-room">
      <header className="collab-head">
        <h2 title={room.brief}>{room.title}</h2>
        <span className="collab-pill">round {room.round}</span>
        {agree && (
          <span className="collab-agree" title={`Stances in round ${agree.round}`}>
            {agree.agree} of {agree.of} agree
          </span>
        )}
        <span className="spacer" />
        {pending.length > 0 && (
          <button className="collab-waiting" onClick={() => asksRef.current?.scrollIntoView({ block: "nearest", behavior: "smooth" })}>
            {pending.length === 1 ? "1 request waiting" : `${pending.length} requests waiting`}
          </button>
        )}
        <span className="seg" title="Read the discussion as a thread, or compare the models round by round">
          <button className={view === "thread" ? "on" : ""} onClick={() => setView("thread")}>Thread</button>
          <button className={view === "rounds" ? "on" : ""} onClick={() => setView("rounds")}>Rounds</button>
        </span>
        <button className={`icon collab-panel-toggle ${inspector ? "on" : ""}`} title={inspector ? "Hide council details" : "Show council details"} onClick={() => setInspector(!inspector)}>
          <PanelRightIcon open={inspector} />
        </button>
      </header>

      <div className="collab-body">
        {view === "thread" ? (
          <Thread room={room} label={label} color={color} open={open} toggle={toggle} call={call} endRef={endRef} />
        ) : (
          <RoundsGrid room={room} open={open} toggle={toggle} call={call} endRef={endRef} />
        )}

        {pending.length > 0 && (
          <div className="collab-asks" ref={asksRef}>
            {pending.map((r) => (
              <AskCard key={r.id} room={room} req={r} label={label} color={color} call={call} />
            ))}
          </div>
        )}

        {error && <div className="err">{error}</div>}
      </div>
      <footer className="collab-bar">
        <textarea
          rows={2}
          placeholder={room.running ? "Add to the discussion — the models see it on their next turn" : "Say something, or press Run to continue"}
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Tab" && e.shiftKey) {
              e.preventDefault();
              setMode(nextMode(room.mode));
            } else if (e.key === "Enter" && !e.shiftKey) {
              e.preventDefault();
              send();
            }
          }}
        />
        <div className="collab-controls">
          <ModeSeg mode={room.mode} onMode={(m) => setMode(m)} />
          {room.mode !== "step" && (
            <label className="collab-rounds" title={room.mode === "auto" ? "Rounds per run" : "Give up after this many rounds"}>
              {room.mode !== "auto" && "Up to"}
              <input type="number" min={1} max={20} value={room.maxRounds} onChange={(e) => setMode(room.mode, Number(e.target.value))} />
              {room.mode === "auto" ? "rounds per run" : "rounds"}
            </label>
          )}
          <span className="spacer" />
          {room.running ? (
            <button className="outline" onClick={() => call("stop", () => window.mb.collabStop(room.id))}>Stop</button>
          ) : (
            <button className="outline" onClick={() => window.mb.collabRun(room.id)}>
              {room.mode === "step" ? "Next round" : "Run"}
            </button>
          )}
          <button className="primary" disabled={!draft.trim()} data-tip={draft.trim() ? undefined : "Write a message first"} onClick={send}>Send</button>
        </div>
      </footer>

      {inspector && (
        <Inspector
          room={room}
          busy={busy}
          doing={doing}
          call={call}
          catalog={catalog}
          onJump={jumpTo}
          onOpenSession={onOpenSession}
          onDeleted={onDeleted}
        />
      )}
    </div>
  );
}

function ApproveButton({ room, m, call }: { room: CollabRoom; m: CollabMessage; call: Call }) {
  if (m.speaker === "you" || m.speaker === "system" || m.kind === "error" || m.kind === "lookup") return null;
  return (
    <button
      className="collab-approve"
      title="Approve this as the plan — then an Orchestrator can implement it"
      onClick={(e) => {
        e.stopPropagation();
        call("approve", () => window.mb.collabApprove(room.id, m.id));
      }}
    >
      Approve
    </button>
  );
}

function StancePill({ m }: { m: CollabMessage }) {
  if (m.kind === "plan") return <span className="collab-stance plan">plan</span>;
  if (m.kind === "error") return <span className="collab-stance error">failed</span>;
  if (m.kind === "lookup") return <span className="collab-stance">lookup</span>;
  if (!m.stance) return null;
  return <span className={`collab-stance ${m.stance}`}>{m.stance === "agree" ? "agrees" : "continue"}</span>;
}

/** The discussion as a thread: a divider per round; long messages fold, except the newest. */
function Thread({
  room,
  label,
  color,
  open,
  toggle,
  call,
  endRef,
}: {
  room: CollabRoom;
  label: Record<string, string>;
  color: Record<string, number>;
  open: Set<string>;
  toggle: (id: string) => void;
  call: Call;
  endRef: React.RefObject<HTMLDivElement>;
}) {
  const newest = [...room.messages].reverse().find((m) => m.speaker !== "system")?.id;
  return (
    <div className="collab-transcript">
      {threadItems(room.messages).map((item) => {
        if (item.type === "divider") {
          return (
            <div key={`round-${item.round}`} className="collab-divider">
              <span>Round {item.round}</span>
            </div>
          );
        }
        const m = item.message;
        const foldable = m.id !== newest && isLong(m.text);
        const folded = foldable && !open.has(m.id);
        return (
          <div
            key={m.id}
            id={`collab-msg-${m.id}`}
            className={`collab-msg ${m.speaker === "you" ? "you" : m.speaker === "system" ? "sys" : `c-${color[m.speaker] ?? 0}`} ${m.kind ?? ""}`}
          >
            {m.speaker !== "system" && (
              <div className="collab-msg-head">
                {m.speaker !== "you" && <span className={`seat-dot c-${color[m.speaker] ?? 0}`} />}
                <span className="who">{m.speaker === "you" ? "You" : label[m.speaker] ?? m.speaker}</span>
                {m.kind === "lookup" && <span className="collab-meta">looked up the code for {label[m.askedBy ?? ""] ?? m.askedBy}</span>}
                <StancePill m={m} />
                <ApproveButton room={room} m={m} call={call} />
              </div>
            )}
            <div className={`collab-text ${folded ? "folded" : ""}`}>{m.text}</div>
            {foldable && (
              <button className="collab-more" onClick={() => toggle(m.id)}>
                {folded ? "Show more" : "Show less"}
              </button>
            )}
          </div>
        );
      })}
      {room.speaking && (
        <div className={`collab-msg thinking c-${color[room.speaking] ?? 0}`}>
          <span className="who">{label[room.speaking]}</span> is thinking…
        </div>
      )}
      <div ref={endRef} />
    </div>
  );
}

/** The discussion as a grid: a column per model, a row per round; a cell opens in place. */
function RoundsGrid({
  room,
  open,
  toggle,
  call,
  endRef,
}: {
  room: CollabRoom;
  open: Set<string>;
  toggle: (id: string) => void;
  call: Call;
  endRef: React.RefObject<HTMLDivElement>;
}) {
  const { columns, rows, after } = roundsGrid(room);
  const cols = { gridTemplateColumns: `48px repeat(${columns.length}, minmax(0, 1fr))` };
  const yours = (m: CollabMessage) => (
    <div key={m.id} className="collab-grid-you" style={{ gridColumn: "1 / -1" }}>
      <span className="who">You</span>
      <span className={open.has(m.id) ? "full" : ""} onClick={() => toggle(m.id)}>
        {open.has(m.id) ? m.text : summaryOf(m.text, 220)}
      </span>
    </div>
  );
  return (
    <div className="collab-grid-wrap">
      <div className="collab-grid" style={cols}>
        <div className="collab-grid-head" />
        {columns.map((p) => (
          <div key={p.key} className={`collab-grid-head c-${p.color} ${room.speaking === p.key ? "speaking" : ""}`}>
            <span className={`seat-dot c-${p.color}`} />
            <span className="who">{p.label}</span>
            {p.removed && <span className="collab-meta">left</span>}
          </div>
        ))}
        {rows.map((row) => (
          <React.Fragment key={row.round}>
            {row.before.map(yours)}
            <div className="collab-grid-round">R{row.round}</div>
            {columns.map((p) => {
              const ms = row.cells[p.key] ?? [];
              const thinking = room.speaking === p.key && row.round === room.round + 1;
              return (
                <div key={p.key} className={`collab-grid-cell ${ms.length ? "" : "empty"}`}>
                  {ms.map((m) => (
                    <div key={m.id} className={`collab-grid-msg ${open.has(m.id) ? "open" : ""}`} onClick={() => toggle(m.id)} title={open.has(m.id) ? "Fold" : "Open"}>
                      <div className="collab-msg-head">
                        <StancePill m={m} />
                        <ApproveButton room={room} m={m} call={call} />
                      </div>
                      <div className="collab-text">{open.has(m.id) ? m.text : summaryOf(m.text)}</div>
                    </div>
                  ))}
                  {thinking && <div className="collab-grid-thinking">thinking…</div>}
                </div>
              );
            })}
          </React.Fragment>
        ))}
        {after.map(yours)}
      </div>
      <div ref={endRef} />
    </div>
  );
}

/** A model's tool call waiting on the user; its turn is paused until they answer. */
function AskCard({ room, req, label, color, call }: { room: CollabRoom; req: CollabPermissionRequest; label: Record<string, string>; color: Record<string, number>; call: Call }) {
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, []);
  const answer = (d: "allow" | "deny" | "always") => call("permission", () => window.mb.collabPermission(room.id, req.id, d));
  return (
    <div className={`collab-ask-card c-${color[req.seat] ?? 0}`}>
      <div className="collab-msg-head">
        <span className={`seat-dot c-${color[req.seat] ?? 0}`} />
        <span className="who">{label[req.seat] ?? req.seat}</span>
        <span className="collab-meta">asks to {req.tool === "Bash" ? "run" : `use ${req.tool}`}</span>
        <span className="collab-ask-timer" title={`Denied automatically after ${room.askTimeoutMin ?? DEFAULT_ASK_TIMEOUT_MIN} minutes`}>
          waiting {waited(req.at, now)} of {room.askTimeoutMin ?? DEFAULT_ASK_TIMEOUT_MIN}m
        </span>
      </div>
      {req.description && <div className="collab-ask-why">{req.description}</div>}
      <pre className="collab-ask-detail">{req.detail}</pre>
      {["Edit", "Write", "MultiEdit"].includes(req.tool) && <div className="collab-ask-warn">This writes outside the test copy — possibly into your own code.</div>}
      <div className="set-actions">
        <button className="primary" onClick={() => answer("allow")}>Allow</button>
        {req.kind && (
          <button className="outline" onClick={() => answer("always")}>
            Always allow <code>{kindLabel(req.kind)}</code>
          </button>
        )}
        <button className="outline" onClick={() => answer("deny")}>Deny</button>
      </div>
    </div>
  );
}

const INSPECTOR_WIDTH = 256;
const INSPECTOR_MIN = 220;

/** Everything about the room that isn't the conversation: who's in it, what they may do, the test copy, the plan. */
function Inspector({
  room,
  busy,
  doing,
  call,
  catalog,
  onJump,
  onOpenSession,
  onDeleted,
}: {
  room: CollabRoom;
  /** The newest of the room's actions still running, "" when none is. */
  busy: string;
  doing: (what: string) => boolean;
  call: Call;
  catalog: Catalog;
  onJump: (messageId: string) => void;
  onOpenSession: (id: string) => void;
  onDeleted: () => void;
}) {
  const seated = room.participants.filter((p) => !p.removed);
  const runsCommands = !!room.repoPath && seated.some((p) => p.runsCommands);
  const [savedWidth, saveWidth] = usePersisted<number>("mb.collab.inspectorWidth", INSPECTOR_WIDTH);
  const [width, setWidth] = useState(savedWidth);
  const startResize = (e: React.PointerEvent) => {
    e.preventDefault();
    const x0 = e.clientX;
    const w0 = width;
    let w = w0;
    const move = (ev: PointerEvent) => {
      // the panel's left edge: dragging left widens it
      w = Math.round(Math.min(Math.max(INSPECTOR_MIN, w0 + x0 - ev.clientX), Math.max(INSPECTOR_MIN, window.innerWidth * 0.6)));
      setWidth(w);
    };
    const up = () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      document.body.classList.remove("col-resizing");
      saveWidth(w);
    };
    document.body.classList.add("col-resizing");
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
  };
  const [tickets, setTickets] = useState(false);
  const planMsg = [...room.messages].reverse().find((m) => m.kind === "plan" || (room.plan && m.text === room.plan.text && m.speaker === room.plan.by));
  return (
    <div className="collab-inspector-wrap" style={{ width }}>
    <div
      className="collab-inspector-grip"
      title="Drag to resize · double-click to reset"
      onPointerDown={startResize}
      onDoubleClick={() => {
        setWidth(INSPECTOR_WIDTH);
        saveWidth(INSPECTOR_WIDTH);
      }}
    />
    <aside className="collab-inspector">
      <ModelsSection room={room} catalog={catalog} call={call} />

      {runsCommands && (
        <section>
          <div className="ins-head">
            Test copy
            {room.workspacePath && (
              <button
                className="link"
                disabled={room.running || !!busy}
                title="Throw it away; the next command turn copies the repository again, with your latest changes"
                onClick={() => call("reset", () => window.mb.collabResetCopy(room.id))}
              >
                Reset
              </button>
            )}
          </div>
          <div className="ins-value" title={room.workspacePath ?? undefined}>
            {room.workspacePath ? "Ready — commands run here, never in your checkout" : "Made on the next turn that runs commands"}
          </div>
        </section>
      )}

      {seated.some((p) => p.agent === "claude") && (
        <section>
          <div className="ins-head">Approvals</div>
          <label className="ins-row" title="How long a model's request waits for you before it counts as no; the model's turn waits with it">
            Wait for my answer
            <Pick value={room.askTimeoutMin ?? DEFAULT_ASK_TIMEOUT_MIN} onChange={(e) => call("timeout", () => window.mb.collabAskTimeout(room.id, Number(e.target.value)))}>
              {ASK_TIMEOUTS_MIN.map((m) => (
                <option key={m} value={m}>{m} min</option>
              ))}
            </Pick>
          </label>
          {!!room.allowKinds?.length && <div className="ins-note">Always allowed here:</div>}
          {!!room.allowKinds?.length && (
            <div className="collab-kinds">
              {room.allowKinds.map((k) => (
                <span key={k} className="collab-kind">
                  <code>{kindLabel(k)}</code>
                  <button className="icon" title="Ask me again" onClick={() => call("revoke", () => window.mb.collabRevokeKind(room.id, k))}>✕</button>
                </span>
              ))}
            </div>
          )}
        </section>
      )}

      <section>
        <div className="ins-head">Plan</div>
        {!room.plan ? (
          <>
            <div className="ins-value">Not written yet. Approve a model's message, or have one write the plan up.</div>
            {!room.running && (
              <SynthMenu room={room} busy={doing("synth")} onPick={(k) => call("synth", () => window.mb.collabSynthesize(room.id, k))} />
            )}
          </>
        ) : (
          <>
            <div className="ins-value">
              {room.plan.approved ? "Approved" : "Written — waiting for your approval"} · by {room.participants.find((p) => p.key === room.plan!.by)?.label ?? room.plan.by}
            </div>
            <div className="ins-actions">
              {planMsg && <button className="link" onClick={() => onJump(planMsg.id)}>Show the plan</button>}
              {room.implementedIn ? (
                <button className="outline council-orch-open" title="The plan's Orchestrator, in its Council's own area on the landscape" onClick={() => onOpenSession(room.implementedIn!)}>
                  Open the Orchestrator
                </button>
              ) : room.plan.approved ? (
                room.repoPath ? (
                  <ImplementMenu
                    room={room}
                    busy={doing("implement")}
                    onPick={(key) =>
                      call("implement", (): Promise<IpcResult<{ id: string }>> => window.mb.collabImplement(room.id, key)).then((r) => !isErr(r) && onOpenSession(r.id))
                    }
                  />
                ) : (
                  <span className="ins-note">Add a repository to implement it</span>
                )
              ) : (
                planMsg && <button className="outline strong" onClick={() => call("approve", () => window.mb.collabApprove(room.id, planMsg.id))}>Approve plan</button>
              )}
            </div>
            {room.plan.approved && (
              <div className="ins-actions">
                <button className="outline council-tix-open" onClick={() => setTickets(true)} title="Split the plan into Radley House tickets, review them, then create them with your builder token">
                  {room.ticketDrafts?.drafts.length ? `House tickets — ${room.ticketDrafts.drafts.length} draft${room.ticketDrafts.drafts.length === 1 ? "" : "s"}…` : "Create House tickets…"}
                </button>
              </div>
            )}
            {!!room.houseTickets?.length && (
              <div className="council-tix-made">
                <span className="ins-note">In the House:</span>
                {room.houseTickets.map((t) => (
                  <button key={`${t.project}-${t.n}`} className="link" title={`${t.title} — open in the House (${t.project})`} onClick={() => call("openTicket", () => window.mb.collabOpenTicket(room.id, t.n))}>
                    #{t.n}
                  </button>
                ))}
              </div>
            )}
          </>
        )}
      </section>
      {tickets && room.plan?.approved && <CouncilTicketsDialog room={room} onClose={() => setTickets(false)} />}

      <section className="ins-foot">
        <button
          className="outline danger-btn"
          onClick={() => window.confirm(`Delete the council "${room.title}"?`) && call("delete", () => window.mb.collabDelete(room.id)).then((r) => !isErr(r) && onDeleted())}
        >
          Delete council
        </button>
      </section>
    </aside>
    </div>
  );
}

function SynthMenu({ room, busy, onPick }: { room: CollabRoom; busy: boolean; onPick: (key: string) => void }) {
  return (
    <MenuButton
      label={busy ? "Writing plan…" : "Write up plan ▾"}
      disabled={busy || room.round === 0}
      title="Have one model turn the discussion into a written plan for you to approve"
      items={room.participants.filter((p) => !p.removed).map((p) => ({ key: p.key, label: p.label, onPick: () => onPick(p.key) }))}
    />
  );
}

/** One Orchestrator per plan: the menu stays shut while one is being started. */
function ImplementMenu({ room, busy, onPick }: { room: CollabRoom; busy: boolean; onPick: (key: string) => void }) {
  return (
    <MenuButton
      label={busy ? "Starting the Orchestrator…" : "Implement via Orchestrator ▾"}
      className="primary council-implement"
      disabled={busy}
      title="Start an Orchestrator with the model you pick, on a new branch in its own worktree: it reads the plan and the code, and proposes the workspaces to build it. Nothing more is made until you lay its plan out."
      items={room.participants
        .filter((p) => !p.removed)
        .map((m) => ({ key: m.key, label: `${m.label}${m.effort ? ` · ${m.effort}` : ""}`, onPick: () => onPick(m.key) }))}
    />
  );
}

/** Edit a room's seats: which models, in what order, their effort, and who may read the code. */
function SeatEditor({
  seats,
  onChange,
  catalog,
  hasRepo,
}: {
  seats: CollabParticipantSpec[];
  onChange: (s: CollabParticipantSpec[]) => void;
  catalog: Catalog;
  hasRepo: boolean;
}) {
  const set = (i: number, patch: Partial<CollabParticipantSpec>) => onChange(seats.map((s, j) => (j === i ? { ...s, ...patch } : s)));
  const unused = unusedModel(catalog, seats);
  const readers = seats.filter((s) => s.readsCode).length;
  return (
    <div className="seat-editor">
      {seats.map((s, i) => {
        const access = accessOf(s);
        const flip = (level: Exclude<Access, "none">) => set(i, accessFlags(toggleAccess(access, level)));
        return (
          <div key={s.key ?? `new-${i}`} className="seat-row">
            <span className={`seat-dot c-${i % 6}`} />
            <span className="seat-pick">
              <ModelSelect
                live
                value={s}
                catalog={catalog}
                title={s.key ? "Changing the model starts it on a fresh conversation" : undefined}
                // effort levels are the CLI's own: another CLI starts at its default
                onPick={(m) => set(i, { ...m, key: undefined, ...(m.agent === s.agent ? {} : { effort: null }) })}
              />
            </span>
            <span className="seat-pick narrow">
              <Select value={s.effort ?? ""} title="Effort / reasoning level" options={effortOptions(catalog, s.agent, "default effort")} onChange={(v) => set(i, { effort: v || null })} />
            </span>
            {hasRepo ? (
              <>
                <label className="seat-code" title="May read the council's repository; models that can't, ask the first one that can">
                  <input type="checkbox" checked={hasAccess(access, "read")} onChange={() => flip("read")} />
                  reads code
                </label>
                <label className="seat-code" title="May run tests, builds and scripts in a disposable copy of the repository — never your checkout. Implies reading the code.">
                  <input type="checkbox" checked={hasAccess(access, "run")} onChange={() => flip("run")} />
                  runs commands
                </label>
                <label
                  className="seat-code"
                  title="May use Docker: start, stop and run containers. Docker works outside the sandbox — a container can mount any folder — so this model is no longer limited to the test copy. Implies running commands."
                >
                  <input type="checkbox" checked={hasAccess(access, "docker")} onChange={() => flip("docker")} />
                  uses Docker
                </label>
              </>
            ) : (
              <span className="seat-code off" title="Pick a repository to choose which models read the code">no repository</span>
            )}
            <span className="seat-move">
              <button className="icon" disabled={i === 0} onClick={() => onChange(moveAt(seats, i, i - 1))} title="Speak earlier">↑</button>
              <button className="icon" disabled={i === seats.length - 1} onClick={() => onChange(moveAt(seats, i, i + 1))} title="Speak later">↓</button>
            </span>
            <button className="icon danger" title="Remove from the council" onClick={() => onChange(seats.filter((_, j) => j !== i))}>✕</button>
          </div>
        );
      })}
      <div className="seat-add">
        <button
          className="outline"
          disabled={!catalog.presets.length}
          title={catalog.presets.length ? undefined : "Reading the models the CLIs offer…"}
          onClick={() => {
            // every model seated: a blank seat to type another model id into
            const m = unused ?? catalog.presets[0];
            if (!m) return;
            onChange([...seats, { label: unused ? m.label : "", agent: m.agent, model: unused ? m.model : "", effort: null, readsCode: true, runsCommands: false, usesDocker: false }]);
          }}
        >
          Add model
        </button>
        {hasRepo && seats.length > 0 && (
          <span className="wi-note">{readers === seats.length ? "all of them can read the code" : `${readers} of ${seats.length} can read the code`}</span>
        )}
      </div>
    </div>
  );
}
