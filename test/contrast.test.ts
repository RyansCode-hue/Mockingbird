import * as fs from "fs";
import * as path from "path";
import { describe, expect, it } from "vitest";

// WCAG contrast of the design tokens in styles.css, computed from the tokens themselves: every text colour on every
// surface it's drawn on (tinted chips over the surfaces they sit on), in both themes, at least 4.5:1.
const css = fs.readFileSync(path.join(__dirname, "../src/renderer/styles.css"), "utf8");

function block(selector: string): Record<string, string> {
  const start = css.indexOf(`${selector} {`);
  if (start < 0) throw new Error(`styles.css has no "${selector} {" block`);
  const body = css.slice(start, css.indexOf("}", start));
  return Object.fromEntries([...body.matchAll(/(--[a-z0-9-]+):\s*([^;]+);/g)].map((m) => [m[1], m[2].trim()]));
}
const dark = block(":root");
const themes = { dark, light: { ...dark, ...block(':root[data-theme="light"]') } };

type RGBA = [number, number, number, number];
function parse(value: string): RGBA {
  const hex = value.match(/^#([0-9a-f]{6})$/i);
  if (hex) return [0, 2, 4].map((i) => parseInt(hex[1].slice(i, i + 2), 16)).concat(1) as RGBA;
  const rgba = value.match(/^rgba?\(([^)]+)\)$/);
  if (rgba) {
    const [r, g, b, a = 1] = rgba[1].split(",").map(Number);
    return [r, g, b, a];
  }
  throw new Error(`can't read the colour "${value}"`);
}
/** `top` (possibly translucent) laid over the opaque `under`. */
const over = (top: RGBA, under: RGBA): RGBA => [0, 1, 2].map((i) => top[i] * top[3] + under[i] * (1 - top[3])).concat(1) as RGBA;
const luminance = ([r, g, b]: RGBA) => {
  const lin = (c: number) => ((c /= 255) <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
  return 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
};
export const contrast = (a: RGBA, b: RGBA) => {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
};

// the surfaces text sits on: the plain ones, a selected row or tab, and a plain chip's fill
// (--field: a field or list in an overlay; --overlay-bar: a dialog's sticky head and foot; --glass-solid: glass with Reduce
// transparency, and a popover inside the glass chrome)
const surfaces = ["--bg-app", "--bg-chrome", "--bg-sidebar", "--bg-pane", "--bg-pane-header", "--bg-pane-header-focus", "--bg-rail", "--bg-assist", "--bg-pane-waiting", "--card", "--field", "--overlay-bar", "--glass-solid"];
const layered: [string, string][] = [
  ["--fill-selected", "--bg-sidebar"],
  ["--fill-selected", "--bg-chrome"],
  ["--fill-subtle", "--bg-pane-header"],
  ["--fill-subtle", "--bg-sidebar"],
  ["--fill-subtle", "--bg-pane"], // a focused workspace's header chips and the pipeline strip's pills
  ["--fill-waiting", "--bg-pane"], // its header while it waits on you
  ["--fill-blocked", "--bg-pane"], // a blocked work item's card, and the header's blocked filter when on
  ["--fill-blocked", "--bg-pane-header"], // the blocked note in a work item's detail
  ["--fill-blocked", "--card"], // a blocked work item's card (glass P4: cards are --card)
  ["--lane", "--canvas"], // a Dashboard column's head on its lane
  ["--fill-selected", "--glass-solid"], // the lit row in a view's side panel (Council's list, Settings' nav)
  ["--fill-2", "--canvas"], // your message in a council's discussion
];
const text = ["--text-1", "--text-1-warm", "--text-2", "--text-3", "--text-4", "--amber-ink", "--amber-text", "--amber-text-dim", "--teal-text", "--red", "--git-add", "--git-mod", "--m-0", "--m-1", "--m-2", "--m-3", "--m-4", "--m-5", "--area-red", "--area-green", "--area-brown", "--area-slate"];
// a tinted chip: its text on its own tint, over the surfaces chips sit on
const tinted: [string, string][] = [
  ["--amber-text", "--fill-waiting"],
  ["--amber-ink", "--fill-waiting-glow"], // .wait-banner
  ["--teal-text", "rgba(79, 179, 165, .12)"], // .chip.teal, .chip.stage
  ["--red", "rgba(207, 106, 90, .12)"], // .chip.overlap
];
const chipGrounds = ["--bg-pane", "--bg-pane-header", "--bg-pane-waiting", "--bg-chrome", "--bg-sidebar"];
// filled controls: their label on their fill
const filled: [string, string][] = [
  ["--on-primary", "--primary"],
  ["--on-primary", "--primary-hover"],
  ["--chip-on-fg", "--chip-on-bg"],
  ["--on-amber", "--amber"],
  ["--on-teal", "--teal"],
];

// glass (the floating chrome): its tint over what can be under it, the canvas or a card, with and without the top
// highlight, and every text colour on it; a lit tab or tool's label on its fill over the glass
const glassUnder = ["--canvas", "--card"];
const glassText = ["--text-1", "--text-2", "--text-3", "--text-4", "--amber-ink", "--amber-text", "--teal-text", "--red", "--git-add", "--m-0", "--m-1", "--m-2", "--m-3", "--m-4", "--m-5", "--area-red", "--area-green", "--area-brown", "--area-slate"];
const litText = ["--text-1", "--text-2"];
// a lit tab or step on a pane (a focused workspace's front tab, the pipeline strip's own step): its words on its fill
const litOnPane: [string, string, string[]][] = [["--fill-2", "--bg-pane", ["--text-1", "--text-2", "--text-3"]]];
function glassGrounds(color: (v: string) => RGBA): [string, RGBA, string[]][] {
  return glassUnder.flatMap((u) => {
    const tint = over(color("--glass-tint"), color(u));
    const lit = over(color("--glass-hi"), tint);
    return [
      [`glass on ${u}`, tint, glassText],
      [`glass's highlight on ${u}`, lit, glassText],
      [`--fill-selected on glass on ${u}`, over(color("--fill-selected"), lit), litText],
      [`--fill-2 on glass on ${u}`, over(color("--fill-2"), lit), litText],
    ] as [string, RGBA, string[]][];
  });
}

// overlay glass (glass P3: menus, popovers, Needs you, ⌘K, toasts, dialogs): its denser tint over anything that can be
// under it, the canvas, a card, a pane, or terminal text blurred (text at a fifth of its patch, as the blur spreads it),
// bare and under the dialogs' scrim; with its top highlight and its foot; a hovered or lit row, a selected one, and the
// item Needs you is on (its amber words) on it
const popUnder = ["--canvas", "--card", "--bg-pane"];
const blurredText = (color: (v: string) => RGBA): RGBA => over([...color("--text-1").slice(0, 3), 0.2] as RGBA, color("--card"));
function popGrounds(color: (v: string) => RGBA): [string, RGBA, string[]][] {
  const unders: [string, RGBA][] = [...popUnder.map((u) => [u, color(u)] as [string, RGBA]), ["blurred text", blurredText(color)]];
  return unders.flatMap(([name, u]) =>
    [false, true].flatMap((scrim) => {
      const under = scrim ? over(color("--scrim"), u) : u;
      const where = `${scrim ? "the scrim over " : ""}${name}`;
      const tint = over(color("--overlay-tint"), under);
      const lit = over(color("--glass-hi"), tint);
      const foot = over(color("--glass-lo"), tint);
      return ([["", lit], ["'s foot", foot]] as [string, RGBA][]).flatMap(([part, ground]) => [
        [`overlay glass${part} on ${where}`, ground, glassText],
        [`--fill-2 on overlay glass${part} on ${where}`, over(color("--fill-2"), ground), litText],
        [`--fill-selected on overlay glass${part} on ${where}`, over(color("--fill-selected"), ground), litText],
        [`--fill-waiting on overlay glass${part} on ${where}`, over(color("--fill-waiting"), ground), ["--text-1", "--amber-text"]],
      ]) as [string, RGBA, string[]][];
    })
  );
}

function failures(t: Record<string, string>): string[] {
  const color = (v: string): RGBA => {
    const ref = v.match(/^var\((--[a-z0-9-]+)\)$/);
    if (ref) return color(ref[1]);
    return v.startsWith("--") ? color(t[v]) : parse(v);
  };
  const grounds = [
    ...surfaces.map((s) => [s, color(s)] as const),
    ...layered.map(([fill, base]) => [`${fill} on ${base}`, over(color(fill), color(base))] as const),
  ];
  const bad: string[] = [];
  const check = (fg: string, bgName: string, bg: RGBA, min = 4.5) => {
    const r = contrast(color(fg), bg);
    if (r < min) bad.push(`${fg} on ${bgName}: ${r.toFixed(2)}`);
  };
  for (const fg of text) for (const [name, bg] of grounds) check(fg, name, bg);
  for (const [fg, tint] of tinted) for (const g of chipGrounds) check(fg, `${tint} on ${g}`, over(color(tint), color(g)));
  for (const [fg, bg] of filled) check(fg, bg, color(bg));
  for (const [name, bg, fgs] of glassGrounds(color)) for (const fg of fgs) check(fg, name, bg);
  for (const [name, bg, fgs] of popGrounds(color)) for (const fg of fgs) check(fg, name, bg);
  for (const [fill, base, fgs] of litOnPane) for (const fg of fgs) check(fg, `${fill} on ${base}`, over(color(fill), color(base)));
  return bad;
}

// non-text marks (WCAG 1.4.11), at least 3:1 against what's on either side of them
/** The colour token a rule's `property` uses, read from styles.css. */
function ruleColor(selector: string, property: string): string {
  const start = css.indexOf(`${selector} {`);
  if (start < 0) throw new Error(`styles.css has no "${selector} {" rule`);
  const m = css.slice(start, css.indexOf("}", start)).match(new RegExp(`${property}:[^;]*var\\((--[a-z0-9-]+)\\)`));
  if (!m) throw new Error(`"${selector}" sets no ${property} colour from a token`);
  return m[1];
}
const paneGrounds = ["--bg-app", "--bg-pane", "--bg-pane-header", "--bg-pane-header-focus", "--bg-pane-waiting"];
const marks: [string, string[]][] = [
  // a pane's outline while a teammate can type, and the typing strip's edge: the app's ground outside, the pane and
  // its header inside, a waiting pane's header
  [ruleColor(".pane.typing-on::after", "border"), paneGrounds],
  [ruleColor(".typing-ask", "border-bottom"), paneGrounds],
];
// the typing strip's words and buttons on its teal tint over the pane
const strip = "rgba(79, 179, 165, .14)";

describe("the design tokens' contrast", () => {
  for (const [name, t] of Object.entries(themes)) {
    it(`keeps outlines at 3:1 and the typing strip's text at 4.5:1: ${name}`, () => {
      const color = (v: string) => parse(v.startsWith("--") ? t[v] : v);
      const bad: string[] = [];
      for (const [mark, grounds] of marks) {
        for (const g of grounds) {
          const r = contrast(over(color(mark), color(g)), color(g)); // a translucent mark as it's drawn on that ground
          if (r < 3) bad.push(`${mark} on ${g}: ${r.toFixed(2)}`);
        }
      }
      const ground = over(color(strip), color("--bg-pane"));
      for (const fg of ["--text-1", "--text-2", "--red"]) if (contrast(color(fg), ground) < 4.5) bad.push(`${fg} on the typing strip: ${contrast(color(fg), ground).toFixed(2)}`);
      expect(bad).toEqual([]);
    });
  }

  for (const [name, tokens] of Object.entries(themes)) {
    it(`keeps every text colour at 4.5:1 or more on the surfaces it sits on: ${name}`, () => {
      expect(failures(tokens)).toEqual([]);
    });
  }

  it("draws a dragged Dashboard card's drop line, in --primary, at 3:1 or more on its column: both themes", () => {
    const rule = css.slice(css.indexOf('.bcard[data-gap="above"]::before, '), css.indexOf("}", css.indexOf('.bcard[data-gap="above"]::before, ')));
    expect(rule).toContain("background: var(--primary)");
    for (const t of Object.values(themes)) expect(contrast(parse(t["--primary"]), parse(t["--bg-sidebar"]))).toBeGreaterThanOrEqual(3);
  });

  // CIE76 colour difference, for telling area accents apart
  const lab = ([r, g, b]: RGBA) => {
    const lin = (c: number) => ((c /= 255) <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
    const [R, G, B] = [lin(r), lin(g), lin(b)];
    const f = (t: number) => (t > 0.008856 ? Math.cbrt(t) : 7.787 * t + 16 / 116);
    const [x, y, z] = [(R * 0.4124 + G * 0.3576 + B * 0.1805) / 0.95047, R * 0.2126 + G * 0.7152 + B * 0.0722, (R * 0.0193 + G * 0.1192 + B * 0.9505) / 1.08883].map(f);
    return [116 * y - 16, 500 * (x - y), 200 * (y - z)];
  };
  const dE = (a: string, b: string) => Math.hypot(...lab(parse(a)).map((v, i) => v - lab(parse(b))[i]));
  // what areas are drawn in: --ls-a0, --ls-a1… each naming a theme's token
  const accents = [...css.matchAll(/--ls-a\d:\s*var\((--[\w-]+)\)/g)].map((m) => m[1]);

  it("draws snap guides in a colour no area accent is near (CIE76 ΔE 50 or more), so a guide never reads as an area's edge: both themes", () => {
    expect(accents).toEqual(["--amber", "--teal", "--git-mod", "--m-2", "--m-4", "--m-5", "--area-red", "--area-green", "--area-brown", "--area-slate"]);
    for (const t of Object.values(themes)) {
      expect(accents.filter((k) => dE(t["--snap-guide"], t[k]) < 50).map((k) => `${k} ΔE ${Math.round(dE(t["--snap-guide"], t[k]))}`)).toEqual([]);
    }
  });

  it("keeps every area accent apart from every other (CIE76 ΔE 20 or more), so a chosen colour never reads as another: both themes", () => {
    for (const [name, t] of Object.entries(themes)) {
      const near = accents.flatMap((a, i) => accents.slice(i + 1).filter((b) => dE(t[a], t[b]) < 20).map((b) => `${a}–${b} ΔE ${Math.round(dE(t[a], t[b]))}`));
      expect(near, name).toEqual([]);
    }
  });

  it("declares each token in one plain :root block, so a later block can't silently replace an earlier one's", () => {
    const bare = css.replace(/\/\*[\s\S]*?\*\//g, "");
    const where = new Map<string, number[]>();
    let n = 0;
    for (const m of bare.matchAll(/(?:^|\n)\s*:root\s*\{/g)) {
      const from = m.index! + m[0].length;
      n++;
      for (const d of bare.slice(from, bare.indexOf("}", from)).matchAll(/(--[a-z0-9-]+)\s*:/g)) where.set(d[1], [...(where.get(d[1]) ?? []), n]);
    }
    expect(n).toBeGreaterThan(1);
    expect([...where].filter(([, blocks]) => blocks.length > 1).map(([name]) => name)).toEqual([]);
  });

  it("reads the colours it checks", () => {
    expect(contrast(parse("#000000"), parse("#ffffff"))).toBeCloseTo(21, 5);
    expect(contrast(over(parse("rgba(0, 0, 0, .5)"), parse("#ffffff")), parse("#ffffff"))).toBeGreaterThan(3);
    for (const tokens of Object.values(themes)) for (const s of surfaces) expect(parse(tokens[s])[3]).toBe(1);
    // what glass composites over is opaque, and the glass itself is translucent
    for (const tokens of Object.values(themes)) {
      for (const u of glassUnder) expect(parse(tokens[u])[3]).toBe(1);
      expect(parse(tokens["--glass-tint"])[3]).toBeLessThan(1);
      expect(parse(tokens["--glass-solid"])[3]).toBe(1);
      expect(parse(tokens["--overlay-tint"])[3]).toBeLessThan(1);
      expect(parse(tokens["--scrim"])[3]).toBeLessThan(1);
    }
  });
});
