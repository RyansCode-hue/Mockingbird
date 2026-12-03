import { readFileSync } from "fs";
import { describe, expect, it } from "vitest";
import { SEAT_PALETTE_SIZE } from "../src/shared/types";

const css = readFileSync(new URL("../src/renderer/styles.css", import.meta.url), "utf8");
const bare = css.replace(/\/\*[\s\S]*?\*\//g, "");

/** A selector list's selectors, split at its top-level commas, a whole-selector :is(a, b) read as a and b. */
function selectors(list: string): string[] {
  const parts: string[] = [];
  let depth = 0;
  let start = 0;
  for (let i = 0; i < list.length; i++) {
    if (list[i] === "(") depth++;
    else if (list[i] === ")") depth--;
    else if (list[i] === "," && depth === 0) {
      parts.push(list.slice(start, i));
      start = i + 1;
    }
  }
  parts.push(list.slice(start));
  return parts.map((s) => s.trim()).filter(Boolean).flatMap((s) => (wholeIs(s) ? selectors(s.slice(4, -1)) : [s]));
}

/** Whether the selector is one :is(…) and nothing else (not `:is(a, b) .c` or `:is(a) :not(b)`). */
function wholeIs(s: string): boolean {
  if (!s.startsWith(":is(")) return false;
  let depth = 0;
  for (let i = 3; i < s.length; i++) {
    if (s[i] === "(") depth++;
    else if (s[i] === ")" && --depth === 0) return i === s.length - 1;
  }
  return false;
}

/** The declarations of every rule that names `selector` exactly, in the stylesheet's order. */
const declsOf = (selector: string): string[] =>
  [...bare.matchAll(/([^{}]+)\{([^}]*)\}/g)].filter((m) => selectors(m[1]).includes(selector)).map((m) => m[2]);
/** The value the cascade ends on for `prop` among the rules naming `selector` exactly (null: none sets it). */
const lastValue = (selector: string, prop: string): string | null =>
  declsOf(selector)
    .flatMap((d) => [...d.matchAll(new RegExp(`(?:^|;)\\s*${prop}\\s*:\\s*([^;]+)`, "g"))].map((m) => m[1].trim()))
    .at(-1) ?? null;

describe("the stylesheet", () => {
  it("colours exactly as many Collaborate seats as rooms hand out", () => {
    const slots = [...new Set([...css.matchAll(/\.c-(\d+)\b/g)].map((m) => Number(m[1])))].sort((a, b) => a - b);
    expect(slots).toEqual([...Array(SEAT_PALETTE_SIZE).keys()]);
    for (const n of slots) {
      expect(css).toContain(`.c-${n} .who`);
      expect(css).toContain(`.collab-msg.c-${n}`);
      expect(css).toContain(`.seat-dot.c-${n}`);
    }
  });

  it("lets the status bar's popovers open upward out of it", () => {
    // plan usage and the session counts open above the bar: a bar that clips its y axis hides them whole
    const decls = [...css.matchAll(/^\.statusbar\s*\{([^}]*)\}/gm)].map((m) => m[1]).join(";");
    const overflow = (prop: string) => [...decls.matchAll(new RegExp(`(?:^|[;\\s])${prop}\\s*:\\s*([^;]+)`, "g"))].map((m) => m[1].trim());
    expect(decls).not.toBe("");
    for (const v of overflow("overflow")) expect(v.split(/\s+/).at(-1)).toBe("visible");
    for (const v of overflow("overflow-y")) expect(v).toBe("visible");
  });

  it("clips a terminal's hidden input to the terminal, so no pane scrolls below its last line to reach it", () => {
    const rule = css.match(/^\.term-holder \.xterm\s*\{([^}]*)\}/m)?.[1] ?? "";
    // clip, not hidden: the browser still scrolls a hidden overflow to show a focused element
    expect(rule).toMatch(/overflow:\s*clip/);
  });

  it("puts a teammate's copy at the bottom of a pane taller than its owner's screen, still scrollable from its top", () => {
    const rule = (sel: string) => css.match(new RegExp(`^${sel.replace(/[.>]/g, (c) => `\\${c}`)}\\s*\\{([^}]*)\\}`, "m"))?.[1] ?? "";
    expect(rule(".term-holder.fixed")).toMatch(/display:\s*flex/);
    expect(rule(".term-holder.fixed")).toMatch(/flex-direction:\s*column/);
    expect(rule(".term-holder.fixed")).toMatch(/overflow:\s*auto/);
    // an auto margin, not justify-content: flex-end, which would cut off the top of a copy taller than the pane
    expect(rule(".term-holder.fixed > .terminal")).toMatch(/margin-top:\s*auto/);
    expect(rule(".term-holder.fixed")).not.toMatch(/justify-content/);
  });

  it("floats a pane's status banners over its terminal, out of the layout, each on an opaque ground", () => {
    const rule = (sel: string) => css.match(new RegExp(`^${sel.replace(/[.>*]/g, (c) => `\\${c}`)}\\s*\\{([^}]*)\\}`, "m"))?.[1] ?? "";
    expect(rule(".term-area")).toMatch(/position:\s*relative/);
    expect(rule(".pane-notes")).toMatch(/position:\s*absolute/);
    expect(rule(".pane-notes")).toMatch(/pointer-events:\s*none/);
    expect(rule(".pane-notes > *")).toMatch(/pointer-events:\s*auto/);
    // tints alone are translucent: over the terminal's text they'd be unreadable
    for (const banner of [".wait-banner", ".stall-banner", ".team-pane-note"]) expect(rule(banner), banner).toMatch(/background:[^;]*var\(--bg-pane\)/);
  });

  it("puts glass only on the chrome floating over the canvas, never behind a terminal, and makes it opaque under Reduce transparency", () => {
    // every rule that blurs what's behind it, by its selectors (a rule that turns the blur off doesn't count)
    const blurring = [...bare.matchAll(/([^{}]+)\{([^}]*)\}/g)]
      .filter((m) => /(?:^|[;\s])backdrop-filter:\s*(?!none\b)[^\s;]/.test(m[2]))
      .flatMap((m) => selectors(m[1]));
    const chrome = [".topbar > .tabs", ".topbar > .tb-right", ".side-chrome", ".upd-bubble", ".sidebar", ".statusbar", ".ls-hud", ".ls-minimap", ".ls-sw-bar"];
    // menus, popovers, tooltips, ⌘K, toasts and notices, the dialogs' frames and the landscape's selection bar: they float
    // over everything
    const overlays = [".mb-menu", ".who-pop", ".usage-pop", ".wn-pop", ".t2s-pop", ".ctx-pop", ".mb-tip", ".drag-label", ".palette", ".ls-note", ".ls-hint", ".ls-banner", ".house-toast", ".copy-toast", ".scroll-toast", ".ls-tour-card", ".ls-selbar", ".modal", ".bdetail"];
    expect([...new Set(blurring)].sort()).toEqual([...chrome, ...overlays].sort());
    for (const s of blurring) expect(s, s).not.toMatch(/pane|xterm|term|ls-node|ls-card|ls-window|ls-focus/);
    // Reduce transparency: the same chrome and overlays, on an opaque surface, with no blur
    const reduced = [...css.matchAll(/@media \(prefers-reduced-transparency: reduce\) \{([\s\S]*?)\n\}/g)].map((m) => m[1]).join("\n");
    for (const s of [...chrome, ...overlays]) expect(reduced, s).toContain(s);
    expect(reduced).toMatch(/background:\s*var\(--glass-solid\)/);
    expect(reduced).toMatch(/backdrop-filter:\s*none/);
    // moderate: the canvas under the chrome can hold many live terminals
    const blur = Number(css.match(/--glass-blur:\s*blur\((\d+)px\)/)?.[1]);
    expect(blur).toBeGreaterThan(0);
    expect(blur).toBeLessThanOrEqual(30);
  });

  it("keeps amber for what's blocked on you: the template picker's automatic gate, its warnings, the tour and drag-and-drop cues are neutral", () => {
    const drops = ['[data-drop="into"]', '.bcol[data-drop="before"]', '.bcol[data-drop="after"]', '.ins-card[data-drop="before"]', '.sess-item[data-drop="after"]', ".drag-label.ok"];
    for (const s of [".tp-chip.amber", ".tp-line.amber", ".tp-line.amber button.link", ".tp-note.amber", ".ls-tour-card", ".ls-tour-ring", ".ls-tour-count", ".ls-tour-pips span.on", ...drops]) {
      const decls = declsOf(s).join(";");
      expect(decls, s).not.toBe("");
      expect(decls, s).not.toMatch(/--amber/);
    }
  });

  it("draws the Dashboard, Council and Settings in the landscape's radii, solid: 16 a card, 22 a panel, 24 a lane of cards", () => {
    expect(lastValue(".ls-node.card", "border-radius")).toBe("calc(16 * var(--u))");
    for (const s of [".bcard", ".collab-msg", ".collab-bar"]) {
      expect(lastValue(s, "border-radius"), s).toBe("16px");
      expect(lastValue(s, "background"), s).toBe("var(--card)");
    }
    for (const s of [".set-body", ".collab-inspector-wrap", ".collab-rooms", ".set-nav"]) expect(lastValue(s, "border-radius"), s).toBe("22px");
    expect(lastValue(".set-body", "background")).toBe("var(--card)");
    expect(lastValue(".collab-inspector-wrap", "background")).toBe("var(--card)");
    // a list or nav down a view's side: the side bar's look, opaque, as nothing in these views scrolls under it
    for (const s of [".collab-rooms", ".set-nav"]) expect(lastValue(s, "background"), s).toBe("var(--glass-solid)");
    expect(lastValue(".bcol", "border-radius")).toBe("24px");
    expect(lastValue(".bcol", "background")).toBe("var(--lane)");
  });

  it("keeps a view's control styles out of the dialogs it opens, which render inside it off the landscape", () => {
    const all = [...bare.matchAll(/([^{}]+)\{([^}]*)\}/g)].flatMap((m) => selectors(m[1]));
    const views = all.filter((s) => s.startsWith(":is(.board, .wt-page, .collab, .settings-page)"));
    expect(views.length).toBeGreaterThan(3);
    for (const s of views) expect(s, s).toContain(":not(.modal-back *)");
    // Settings' fields: the last rule for them (glass P4's) stops at a dialog too
    expect(all.filter((s) => s.startsWith(".set-body input[type=text]") && !s.includes(".team-input")).at(-1)).toContain(":not(.modal-back *)");
  });
});
