import { isErr, type IpcResult, type SessionInfo } from "../shared/types";
import type { SendReply, Wire } from "../shared/wires";
import type { ResolvedLayout } from "./landscapeModel";
import { titleOf } from "./appModel";
import { namedSendRefusal } from "./needsYouModel";
import { wiresNow } from "./WireLayer";
import { sendAlongWire } from "./wireSend";

/**
 * A person's one-click Send of the message waiting at a wire's gate, as every place offering one does: the waiting
 * card, the wire's pill, Needs you and the banner above a focused terminal. It sends exactly the pending that place
 * showed, or nothing; a stopped other end asks about its cost first (sendAlongWire); and what it came to is a value its
 * caller says (sayOutcome), so a refusal or a failure is never dropped.
 */

/** Main's wires:send: `start` says a stopped other end may be started. */
export type WireSendCall = (id: string, pendingId: string, body: string, opts?: { start: boolean }) => Promise<IpcResult<SendReply>>;

/**
 * What a Send came to:
 * - `sent`: main took it; `note` is what main noted of a step it started (its ticket's stage not moved), else null;
 * - `busy`: the same message is being sent already, from this place or another: main wasn't asked again, and that
 *   Send says how it went;
 * - `stale`: what was shown isn't what waits there now (a newer finish, sent, taken back, the wire gone): nothing sent;
 * - `declined`: the other end's cost was declined: nothing sent or counted;
 * - `refused`: main said why it didn't send;
 * - `failed`: main couldn't be asked, or answered with an error.
 */
export type SendOutcome = AlongOutcome | { state: "busy" } | { state: "stale"; why: string };
/** What sending along a wire came to, once it was asked of main (sendAlong). */
export type AlongOutcome = { state: "sent"; note: string | null } | { state: "declined" | "refused" | "failed"; why: string };

export interface SendAlongDeps {
  /** Main's wires:send (or wires:sendAgain) of this message, `start` saying a stopped other end may be started. */
  send: (start: boolean) => Promise<IpcResult<SendReply>>;
  /** Whether starting the stopped other end is worth its cost (useCostGate's resume, which may ask). */
  costOk: () => Promise<boolean>;
  /** The other end's title, as a declined cost says it. */
  toTitle: string;
}

/** Send along a wire (sendAlongWire): main's every answer, its error, or a rejection, as an outcome. */
export async function sendAlong(d: SendAlongDeps): Promise<AlongOutcome> {
  try {
    const r = await sendAlongWire({ send: d.send, costOk: d.costOk });
    if (r === undefined) return { state: "declined", why: `Nothing was sent: “${d.toTitle}” stays as it is.` };
    if (isErr(r)) return { state: "failed", why: `Couldn't send it: ${r.error}` };
    if ("refused" in r) return { state: "refused", why: r.refused };
    return { state: "sent", note: r.note ?? null };
  } catch (err) {
    return { state: "failed", why: `Couldn't send it: ${err instanceof Error ? err.message : String(err)}` };
  }
}

export interface SendPendingDeps {
  /** Wire `id` as main last said it: the store's book, not a render's, so a finish that has arrived but not been drawn counts. */
  live: (id: string) => Wire | undefined;
  send: WireSendCall;
  /** Whether starting session `to`, the wire's stopped other end, is worth its cost. */
  costOk: (to: string) => Promise<boolean>;
  /** A session's title, for what's said. */
  title: (id: string) => string;
}

/** The messages being sent now, by wire and pending: a second Send of one, from anywhere, asks main nothing. */
const sending = new Set<string>();

/**
 * Send pending `pending` at wire `wire`'s gate as it is (or as `edit`, the body a person edited where it was shown),
 * only while it's still what waits there (namedSendRefusal):
 * anything else there now means the Send was drawn about what has gone, so nothing is sent. A Send of a message
 * already being sent is `busy`. Every outcome but `sent` and `busy` is logged here with the wire and pending it was
 * about; the caller says it (sayOutcome).
 */
export async function sendPending(wire: string, pending: string, d: SendPendingDeps, edit?: string): Promise<SendOutcome> {
  const key = `${wire}\n${pending}`;
  if (sending.has(key)) return { state: "busy" };
  const w = d.live(wire);
  const stale = namedSendRefusal({ wire: { id: wire, pending, face: "ready" } }, w);
  if (stale || !w?.pending) {
    const why = stale ?? "What waited there has gone: it was sent, or taken back.";
    console.warn(`[mockingbird] Send on wire ${wire} (${pending}) sent nothing: ${why}`);
    return { state: "stale", why };
  }
  sending.add(key);
  try {
    const body = edit ?? w.pending.body;
    const o = await sendAlong({ send: (start) => d.send(wire, pending, body, start ? { start } : undefined), costOk: () => d.costOk(w.to), toTitle: d.title(w.to) });
    if (o.state === "failed") console.error(`[mockingbird] Send on wire ${wire} (${pending}): ${o.why}`);
    else if (o.state !== "sent") console.warn(`[mockingbird] Send on wire ${wire} (${pending}) sent nothing: ${o.why}`);
    return o;
  } finally {
    sending.delete(key);
  }
}

/** What to say of outcome `o`: why nothing was sent, or what main noted of a send; null for a plain send, or one already going. */
export const outcomeLine = (o: SendOutcome): string | null => (o.state === "sent" ? o.note : o.state === "busy" ? null : o.why);

/** Why nothing was sent, or null when it was (or is being, from another Send). */
export const outcomeWhy = (o: SendOutcome): string | null => (o.state === "sent" || o.state === "busy" ? null : o.why);

/** A session on `layout`: a workspace's, a stack's closed tab's, or a ghost's (a not-started step's among them). */
export function sessionOnLayout(layout: Pick<ResolvedLayout, "tiles" | "ghosts">, id: string): SessionInfo | undefined {
  for (const t of [...layout.tiles, ...layout.ghosts]) {
    const s = t.members.find((m) => m.id === id) ?? t.closed?.find((m) => m.id === id);
    if (s) return s;
  }
  return undefined;
}

/**
 * The window's own SendPendingDeps: the wire book's store, main's wires:send, the cost of starting a stopped other end
 * asked through `costOk` (useCostGate's resume) for a session on `layout`, and titles from there.
 */
export function windowSendDeps(layout: () => Pick<ResolvedLayout, "tiles" | "ghosts">, costOk?: (s: SessionInfo) => Promise<boolean>): SendPendingDeps {
  return {
    live: (id) => {
      const links = wiresNow().state?.book?.links;
      return links && Object.hasOwn(links, id) ? links[id] : undefined;
    },
    send: (id, pendingId, body, opts) => window.mb.wiresSend(id, pendingId, body, opts),
    costOk: (to) => {
      const s = sessionOnLayout(layout(), to);
      return s && costOk ? costOk(s) : Promise.resolve(true);
    },
    title: (id) => {
      const s = sessionOnLayout(layout(), id);
      return s ? titleOf(s) : id;
    },
  };
}
