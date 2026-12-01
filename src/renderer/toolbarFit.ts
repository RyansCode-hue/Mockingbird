import type { FoldItem } from "./selectionBarModel";

/** What the toolbar shows: the items folded behind », the right capsule's words dropped, and how far from the centre the
 * views sit, px, right of it positive (0 unless the window is too narrow for them to be centred clear of both capsules). */
export interface ToolbarFit {
  folded: string[];
  short: string[];
  shift: number;
}

export interface ToolbarRoom {
  /** The bar's width, px. */
  avail: number;
  /** How far into the bar from its left edge something else covers it (the corner capsule), gap included; 0 if none. */
  lead: number;
  /** The views' control: its own padding and gaps, px, and its tabs (rank 0 never folds). */
  viewsFixed: number;
  views: readonly FoldItem[];
  /** The right capsule: what never goes (its padding, Needs you and + New, and the gap before it), px, and what folds. */
  rightFixed: number;
  right: readonly FoldItem[];
  /** The right capsule's words, in the order they're dropped, each with the px dropping it gives back. */
  words: readonly { key: string; w: number }[];
  /** » with its gap, px, in the views' control once anything folds. */
  moreW: number;
}

/**
 * The toolbar with its views centred on it (TopBar.tsx): the views take their width once, around the bar's centre, and
 * each half must also hold what's beside them: the left half what the corner capsule covers of the bar, the right half
 * the right capsule. While that doesn't fit, the right capsule's words go first, in order, then items fold behind » as
 * foldBar folds them: the highest rank first and, among equal ranks, the rightmost first (the right capsule's after
 * the views). A step that can't help is skipped: while the corner capsule is what crowds the views, the right capsule
 * keeps its words and its buttons, and only views fold. When even everything folded can't be centred clear of both
 * capsules, the right capsule gives way as it would (its words, then its buttons) until the views fit between the two,
 * and they move off the centre as little as that takes, never under the corner capsule.
 */
export function fitToolbar(r: ToolbarRoom): ToolbarFit {
  const short = new Set<string>();
  const folded = new Set<string>();
  const sum = (items: readonly { key: string; w: number }[], skip: Set<string>) => items.reduce((n, it) => n + (skip.has(it.key) ? 0 : it.w), 0);
  const rightW = () => r.rightFixed - r.words.filter((w) => short.has(w.key)).reduce((n, w) => n + w.w, 0) + sum(r.right, folded);
  const views = () => r.viewsFixed + sum(r.views, folded) + (folded.size ? r.moreW : 0);
  const fits = () => views() + 2 * Math.max(r.lead, rightW()) <= r.avail;
  const fitsBeside = () => r.lead + views() + rightW() <= r.avail;
  for (const w of r.words) {
    if (fits()) break;
    if (rightW() > r.lead) short.add(w.key);
  }
  const order = [...r.views.map((it) => ({ it, right: false })), ...r.right.map((it) => ({ it, right: true }))]
    .map((x, i) => ({ ...x, i }))
    .filter(({ it }) => it.rank > 0)
    .sort((a, b) => b.it.rank - a.it.rank || b.i - a.i);
  for (const { it, right } of order) {
    if (fits()) break;
    if (right && rightW() <= r.lead) continue;
    folded.add(it.key);
  }
  if (!fits()) {
    for (const w of r.words) {
      if (fitsBeside()) break;
      short.add(w.key);
    }
    for (const { it } of order) {
      if (fitsBeside()) break;
      folded.add(it.key);
    }
  }
  const keys = [...r.views, ...r.right].map((it) => it.key);
  // the views' left edge, centred; then clear of the right capsule, and before that of the corner capsule
  const centred = (r.avail - views()) / 2;
  return {
    folded: keys.filter((k) => folded.has(k)),
    short: r.words.map((w) => w.key).filter((k) => short.has(k)),
    shift: Math.round(Math.max(r.lead, Math.min(centred, r.avail - rightW() - views())) - centred),
  };
}
