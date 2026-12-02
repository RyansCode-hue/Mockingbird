import { describe, expect, it, vi } from "vitest";
import { sendAlongWire } from "../src/renderer/wireSend";
import { outcomeLine, outcomeWhy, sendAlong, sendPending, type SendPendingDeps } from "../src/renderer/sendPending";
import { SEND_BANNER_ROWS, readyWords, sendBannerHeight } from "../src/renderer/SendBanner";
import type { IpcResult } from "../src/shared/types";
import { newWire, type SendReply, type Wire } from "../src/shared/wires";

const state = { book: null, refused: null, wiresRev: 1, problems: [] } as unknown as Extract<SendReply, { state: unknown }>["state"];

/** Main's answers in turn, and what each call asked for. */
function steps(answers: IpcResult<SendReply>[], costOk = true) {
  const sent: boolean[] = [];
  let asked = 0;
  return {
    sent,
    asked: () => asked,
    d: {
      send: async (start: boolean) => (sent.push(start), answers.shift()!),
      costOk: async () => (asked++, costOk),
    },
  };
}

describe("a person's Send along a wire, from the window", () => {
  it("asks main without starting anything first, and answers what main said", async () => {
    const s = steps([{ state }]);
    expect(await sendAlongWire(s.d)).toEqual({ state });
    expect(s.sent).toEqual([false]);
    expect(s.asked()).toBe(0);
  });

  it("asks about the cost when the other end is stopped, then sends starting it once that's agreed", async () => {
    const s = steps([{ refused: "“Reviewer” isn't running: sending this resumes it, which rereads its conversation.", start: "resume" }, { state }]);
    expect(await sendAlongWire(s.d)).toEqual({ state });
    expect(s.sent).toEqual([false, true]);
    expect(s.asked()).toBe(1);
  });

  it("sends nothing more when the cost is declined", async () => {
    const s = steps([{ refused: "stopped", start: "reopen" }], false);
    expect(await sendAlongWire(s.d)).toBeUndefined();
    expect(s.sent).toEqual([false]);
  });

  it("doesn't ask on a refusal about anything else, or an error", async () => {
    const refused = steps([{ refused: "At the limit: 3 of 3 rounds." }]);
    expect(await sendAlongWire(refused.d)).toEqual({ refused: "At the limit: 3 of 3 rounds." });
    const err = steps([{ error: "no handler" }]);
    expect(await sendAlongWire(err.d)).toEqual({ error: "no handler" });
    expect([refused.asked(), err.asked()]).toEqual([0, 0]);
  });
});

describe("a one-click Send of what a place showed waiting (sendPending)", () => {
  const body = "#5160 is done: Pathlight reaches Postgres through the host socket.";
  const wire = (over: Partial<Wire> = {}): Wire => ({ ...newWire("pathlight", "cst", "handoff", 1), pending: { id: "p1", body, at: 2, flags: [] }, ...over });
  /** Main's answers in turn, what each send asked for, and whose cost was asked about. */
  function deps(answers: (IpcResult<SendReply> | Error)[], o: { live?: Wire | undefined; costOk?: boolean } = {}) {
    const sent: unknown[][] = [];
    const costs: string[] = [];
    const d: SendPendingDeps = {
      live: (id) => (id === "w1" ? ("live" in o ? o.live : wire()) : undefined),
      send: async (...args) => {
        sent.push(args);
        const a = answers.shift()!;
        if (a instanceof Error) throw a;
        return a;
      },
      costOk: async (to) => (costs.push(to), o.costOk ?? true),
      title: (id) => ({ pathlight: "Pathlight socket", cst: "CST on VMs" })[id] ?? id,
    };
    return { d, sent, costs };
  }
  const quiet = () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    return { warn, error, restore: () => (warn.mockRestore(), error.mockRestore()) };
  };

  it("sends exactly the pending shown, its body as it waits, once; and says what main noted of a step it started", async () => {
    const t = deps([{ state, note: "Started “CST on VMs”: #5159's stage wasn't moved." }]);
    const o = await sendPending("w1", "p1", t.d);
    expect(o).toEqual({ state: "sent", note: "Started “CST on VMs”: #5159's stage wasn't moved." });
    expect(t.sent).toEqual([["w1", "p1", body, undefined]]);
    expect(outcomeLine(o)).toBe("Started “CST on VMs”: #5159's stage wasn't moved.");
    expect(outcomeWhy(o)).toBeNull();
    const plain = await sendPending("w1", "p1", deps([{ state }]).d);
    expect([outcomeLine(plain), outcomeWhy(plain)]).toEqual([null, null]);
  });

  it("sends nothing when what waits there isn't what was shown: newer, gone, on its way, or the wire removed", async () => {
    const q = quiet();
    const cases: [Wire | undefined, string][] = [
      [wire({ pending: { id: "p2", body: "newer", at: 3, flags: [] } }), "What waits there now is newer than what you were shown: nothing was sent."],
      [wire({ pending: undefined }), "What waited there has gone: it was sent, or taken back."],
      [wire({ delivery: { id: "p1", state: "queued", at: 3 } }), "It's on its way already."],
      [undefined, "That wire has gone."],
    ];
    for (const [live, why] of cases) {
      const t = deps([], { live });
      const o = await sendPending("w1", "p1", t.d);
      expect(o).toEqual({ state: "stale", why });
      expect([outcomeLine(o), outcomeWhy(o)]).toEqual([why, why]);
      expect(t.sent).toEqual([]);
    }
    // each logged with the wire and pending it was about
    expect(q.warn.mock.calls.map((c) => String(c[0]))).toEqual(cases.map(([, why]) => `[mockingbird] Send on wire w1 (p1) sent nothing: ${why}`));
    q.restore();
  });

  it("surfaces main's refusal, its error and a rejection, each with its reason, and logs them", async () => {
    const q = quiet();
    const refused = await sendPending("w1", "p1", deps([{ refused: "At the limit: 3 of 3 rounds." }]).d);
    expect(refused).toEqual({ state: "refused", why: "At the limit: 3 of 3 rounds." });
    const failed = await sendPending("w1", "p1", deps([{ error: "no handler for wires:send" }]).d);
    expect(failed).toEqual({ state: "failed", why: "Couldn't send it: no handler for wires:send" });
    const threw = await sendPending("w1", "p1", deps([new Error("the window is closing")]).d);
    expect(threw).toEqual({ state: "failed", why: "Couldn't send it: the window is closing" });
    expect([refused, failed, threw].map(outcomeWhy)).toEqual(["At the limit: 3 of 3 rounds.", "Couldn't send it: no handler for wires:send", "Couldn't send it: the window is closing"]);
    expect(q.warn.mock.calls.map((c) => String(c[0]))).toEqual(["[mockingbird] Send on wire w1 (p1) sent nothing: At the limit: 3 of 3 rounds."]);
    expect(q.error.mock.calls.map((c) => String(c[0]))).toEqual(["[mockingbird] Send on wire w1 (p1): Couldn't send it: no handler for wires:send", "[mockingbird] Send on wire w1 (p1): Couldn't send it: the window is closing"]);
    q.restore();
  });

  it("asks about the other end's cost when it's stopped, and sends starting it only once that's agreed; declined, nothing is sent and that's said", async () => {
    const stopped = { refused: "“CST on VMs” isn't running: sending this resumes it, which rereads its conversation.", start: "resume" as const };
    const agreed = deps([stopped, { state }]);
    expect(await sendPending("w1", "p1", agreed.d)).toEqual({ state: "sent", note: null });
    expect(agreed.costs).toEqual(["cst"]);
    expect(agreed.sent).toEqual([
      ["w1", "p1", body, undefined],
      ["w1", "p1", body, { start: true }],
    ]);
    const q = quiet();
    const declined = deps([stopped], { costOk: false });
    expect(await sendPending("w1", "p1", declined.d)).toEqual({ state: "declined", why: "Nothing was sent: “CST on VMs” stays as it is." });
    expect(declined.sent).toHaveLength(1);
    q.restore();
  });

  it("asks main once for a message already being sent: a second Send of it, from anywhere, is busy and says nothing", async () => {
    let answer: (r: IpcResult<SendReply>) => void = () => {};
    const sent: unknown[][] = [];
    const d: SendPendingDeps = {
      live: () => wire(),
      send: (...args) => (sent.push(args), new Promise((r) => (answer = r))),
      costOk: async () => true,
      title: (id) => id,
    };
    const first = sendPending("w1", "p1", d);
    const second = await sendPending("w1", "p1", d);
    expect(second).toEqual({ state: "busy" });
    expect([outcomeLine(second), outcomeWhy(second)]).toEqual([null, null]);
    answer({ state });
    expect(await first).toEqual({ state: "sent", note: null });
    expect(sent).toHaveLength(1);
    // once that one has settled, the same pending can be asked for again (main says it's gone)
    const q = quiet();
    const again = sendPending("w1", "p1", d);
    answer({ refused: "That was sent to “cst” already." });
    expect(await again).toEqual({ state: "refused", why: "That was sent to “cst” already." });
    q.restore();
    expect(sent).toHaveLength(2);
  });

  it("makes the send popover's answer an outcome too (sendAlong): its error, a rejection and a declined cost", async () => {
    expect(await sendAlong({ send: async () => ({ error: "gone" }), costOk: async () => true, toTitle: "Reviewer" })).toEqual({ state: "failed", why: "Couldn't send it: gone" });
    expect(await sendAlong({ send: () => Promise.reject(new Error("closed")), costOk: async () => true, toTitle: "Reviewer" })).toEqual({ state: "failed", why: "Couldn't send it: closed" });
    expect(await sendAlong({ send: async () => ({ refused: "stopped", start: "reopen" }), costOk: async () => false, toTitle: "Reviewer" })).toEqual({ state: "declined", why: "Nothing was sent: “Reviewer” stays as it is." });
  });
});

describe("the focus banner's words and height", () => {
  it("says a message from the step that sends it, and from the step it's for", () => {
    expect(readyWords({ type: "handoff" }, "out", "CST on VMs")).toBe("Its handoff to CST on VMs is ready.");
    expect(readyWords({ type: "handoff" }, "in", "Pathlight socket")).toBe("Handoff from Pathlight socket is ready.");
    expect(readyWords({ type: "feedback" }, "in", "Reviewer")).toBe("Feedback from Reviewer is ready.");
  });

  it("is a row's height per waiting message, up to its rows, and none with none: what comes off the terminal's rows", () => {
    expect([0, 1, 2, 3].map(sendBannerHeight)).toEqual([0, 48, 88, 128]);
    expect(sendBannerHeight(SEND_BANNER_ROWS + 2)).toBe(sendBannerHeight(SEND_BANNER_ROWS));
  });
});
