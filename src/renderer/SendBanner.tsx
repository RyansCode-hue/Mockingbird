import React, { useState } from "react";
import { keyClick, useArrivalGuard } from "./answerGuard";
import type { ReadyMessage } from "./wiresModel";

/** The banner's rows: one per waiting message, up to this many; past it, the last row says how many more Needs you lists. */
export const SEND_BANNER_ROWS = 3;
/** One row's height, the gap between rows, and the banner's padding above and below them, in px. */
const ROW = 36;
const ROW_GAP = 4;
const PAD = { top: 8, bottom: 4 };
/** The banner's height for `n` waiting messages: it comes off the focused terminal's rows (focusRoom), as the pipeline strip's does. */
export const sendBannerHeight = (n: number): number => {
  const rows = Math.min(n, SEND_BANNER_ROWS);
  return rows ? PAD.top + rows * ROW + (rows - 1) * ROW_GAP + PAD.bottom : 0;
};

/** A message's kind as a sentence says it. */
const KIND: Record<ReadyMessage["type"], string> = { handoff: "handoff", feedback: "feedback", context: "context", worktree: "worktree" };
const upper = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

/**
 * What a waiting message is, said from where it's shown: from its sending step ("out": its handoff to CST on VMs is
 * ready), or from the step it's for ("in": the handoff from Pathlight socket is ready). `other` is the other end's title.
 */
export const readyWords = (m: Pick<ReadyMessage, "type">, dir: "out" | "in", other: string): string =>
  dir === "out" ? `Its ${KIND[m.type]} to ${other} is ready.` : `${upper(KIND[m.type])} from ${other} is ready.`;

/**
 * The Send of one waiting message (sendPending.ts): `onSend` settles with why nothing was sent, or null, having said
 * it. It takes only a pointer's click aimed at it, as Needs you's Send does: none as it appears or as the pending it
 * sends changes, none that's a double click's second (useArrivalGuard), never a key's click and never a Tab stop. It's
 * off from the click until that send settles. Other props (a data attribute, a class) go to the button.
 */
export function SendButton({
  pending,
  onSend,
  label = "Send",
  ...rest
}: {
  /** The pending it sends: a new one is a new button, whose clicks are guarded again. */
  pending: string;
  onSend: () => Promise<string | null>;
  label?: React.ReactNode;
} & Omit<React.ButtonHTMLAttributes<HTMLButtonElement>, "onClick" | "type" | "disabled" | "tabIndex">) {
  const guard = useArrivalGuard(pending);
  const [busy, setBusy] = useState(false);
  const send = guard((e: React.MouseEvent<HTMLButtonElement>) => {
    if (keyClick(e) || busy) return;
    setBusy(true);
    onSend().then(
      () => setBusy(false),
      (err: unknown) => {
        console.error(`[mockingbird] Send of ${pending} failed:`, err);
        setBusy(false);
      }
    );
  });
  return (
    <button
      {...rest}
      type="button"
      tabIndex={-1}
      disabled={busy}
      data-act="send"
      data-pending={pending}
      onClick={(e) => {
        e.stopPropagation();
        send(e);
      }}
    >
      {label}
    </button>
  );
}

/** One waiting message as the banner shows it: which way it goes, the other end's title, and its Preview and Send. */
export interface BannerRow {
  msg: ReadyMessage;
  dir: "out" | "in";
  /** The other end's title. */
  other: string;
  /** Send it as it is (sendPending.ts): settles with why nothing was sent, or null, having said it. */
  onSend: () => Promise<string | null>;
  /** Its wire's send popover, under the button pressed. */
  onPreview: (from: HTMLElement) => void;
}

/**
 * The banner above a focused terminal while messages on its step's wires wait for your Send (PipeSend.dc.html): a row
 * for each, its own handoffs and feedback out first ("Step finished. Its handoff to CST on VMs is ready."), then those
 * coming in for it ("Handoff from Pathlight socket is ready."), up to SEND_BANNER_ROWS, the last saying how many more
 * there are. Preview opens the wire's send popover on it, to read or change first; Send sends it as it is. Exactly
 * sendBannerHeight tall. Amber: it's blocked on you.
 */
export function SendBanner({ rows }: { rows: readonly BannerRow[] }) {
  const shown = rows.slice(0, SEND_BANNER_ROWS);
  const more = rows.length - shown.length;
  return (
    <div className="ls-sendbanner" role="status" aria-label="Waiting for your Send" style={{ height: sendBannerHeight(rows.length), paddingTop: PAD.top, paddingBottom: PAD.bottom, rowGap: ROW_GAP }}>
      {shown.map((r, i) => {
        const words = readyWords(r.msg, r.dir, r.other);
        // the step's finish is said once, on its first message out
        const finished = r.dir === "out" && i === 0;
        const last = i === shown.length - 1 && more > 0 ? ` ${more} more ${more === 1 ? "waits" : "wait"}: Needs you lists ${more === 1 ? "it" : "them"}.` : "";
        const text = `${finished ? "Step finished. " : ""}${words}${last}`;
        return (
          <div key={`${r.msg.wire}:${r.msg.pending}`} className="sb-box" data-wire={r.msg.wire} data-dir={r.dir} style={{ height: ROW }}>
            <span className="dot sm waiting" aria-hidden="true" />
            <span className="sb-t" title={text}>
              {finished && <b>Step finished. </b>}
              {words}
              {last && <span className="sb-more">{last}</span>}
            </span>
            <button
              type="button"
              className="sb-preview"
              data-act="preview"
              title="Its send popover: read it, or change it before it goes"
              onClick={(e) => {
                e.stopPropagation();
                r.onPreview(e.currentTarget);
              }}
            >
              Preview
            </button>
            <SendButton className="sb-send" pending={r.msg.pending} onSend={r.onSend} title={`Send it as it is to ${r.dir === "out" ? r.other : "this step"}`} aria-label={`Send: ${text}`} />
          </div>
        );
      })}
    </div>
  );
}
