import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { useContextMenu, type Action } from "./ContextMenu";
import { DIALOG_OPENED, useDialogFocus, type DialogOpened } from "./Modal";
import { AnchoredPopover } from "./Popover";
import { SHEET_FOOT, SHORTCUTS } from "./landscapeShortcuts";
import { fitToolbar } from "./toolbarFit";
import { keyboardNowhere, setKeyboardStart, tabChosen } from "./keyArm";
import { SettingsIcon } from "./Icons";
import type { Tab } from "./tabs";

/** A tab of the top bar: its name, what it draws beside it, and what that says when the tab is folded into the menu. */
export interface TopTab {
  id: Tab;
  label: string;
  badge: ReactNode;
  badgeSays: string | null;
}

/** Folding's keys for what isn't a tab. */
const KEYS = "$keys";
// Settings folds under its own tab id, so the keyboard on its gear goes to » as a folded tab's does
const SETTINGS = "settings";
/** Folding order: the shortcuts button first (`?` still opens the sheet), then tabs from the right, then Settings. */
const RANK_KEYS = 3;
const RANK_TAB = 2;
const RANK_SETTINGS = 1;
/** The least space between the views' control and what's beside it, px. */
const CAPSULE_GAP = 10;
/** How far under a toolbar button its dropdown hangs, px: to the edge of the capsule it sits in, then 6 px clear of it. */
export function toolbarDrop(button: HTMLElement | null): number {
  const capsule = button?.closest(".topbar > .tabs, .topbar > .tb-right");
  return (capsule && button ? Math.round(capsule.getBoundingClientRect().bottom - button.getBoundingClientRect().bottom) : 0) + 6;
}
/** The right capsule's words, dropped (in this order) before anything folds: their buttons keep their icon and count. */
const SHORT_NEEDS = "needs";
const SHORT_NEW = "new";
const SHORTENS = [
  [SHORT_NEEDS, ".ny-l"],
  [SHORT_NEW, ".tb-new-l"],
] as const;

/**
 * The shortcuts sheet (design G) under its button, or under » with that folded: landscapeShortcuts.ts's rows, and in
 * its head the way to the guide. It's a popover over the app that says so (useDialogFocus puts the Needs you tray
 * away) and gives the keyboard back to what had it: the landscape after `?`, the button after a click, and past the
 * palette or »'s menu it was opened from. A dialog or the palette opening puts it away in turn, and hands them the same
 * place to give the keyboard back to.
 */
function ShortcutsSheet({ anchor, placeKey, onClose, onHelp }: { anchor: () => HTMLElement | null; placeKey: string; onClose: () => void; onHelp: () => void }) {
  const backTo = useDialogFocus();
  const close = useRef(onClose);
  close.current = onClose;
  useEffect(() => {
    const onDialog = (e: Event) => {
      close.current();
      const to = backTo();
      if (to) (e as CustomEvent<DialogOpened>).detail.handBack(to);
    };
    document.addEventListener(DIALOG_OPENED, onDialog);
    return () => document.removeEventListener(DIALOG_OPENED, onDialog);
  }, []);
  return (
    <AnchoredPopover
      anchor={anchor}
      placeKey={placeKey}
      className="ls-keys"
      label="Shortcuts"
      onClose={onClose}
      align="end"
      below
      gap={toolbarDrop(anchor())}
      onKeyDown={(e) => {
        if (e.key !== "?") return;
        e.preventDefault();
        e.stopPropagation();
        onClose();
      }}
    >
      <div className="ls-keys-head">
        <span className="ls-keys-title">Shortcuts</span>
        <button
          type="button"
          className="ls-keys-guide"
          title="How to use Mockingbird: every feature and shortcut"
          onClick={() => {
            onClose();
            onHelp();
          }}
        >
          Guide <kbd>⌘/</kbd>
        </button>
        <button type="button" className="ls-keys-x" aria-label="Close" onClick={onClose}>
          ×
        </button>
      </div>
      <div className="ls-keys-list">
        {SHORTCUTS.map((s) => (
          <section key={s.title} className="ls-keys-sec">
            <h4>{s.title}</h4>
            {s.rows.map((r) => (
              <div key={r.id} className="ls-keys-row" data-row={r.id}>
                <span>{r.what}</span>
                <kbd>{r.keys}</kbd>
              </div>
            ))}
          </section>
        ))}
      </div>
      <div className="ls-keys-foot">{SHEET_FOOT}</div>
    </AnchoredPopover>
  );
}

/** What folding was worked out from, so a narrower or wider bar is folded again only when something changes. */
interface Folded {
  sig: string;
  folded: string[];
  /** The right capsule's words dropped (SHORTENS). */
  short: string[];
  /** How far right of the bar's centre the views sit, px (fitToolbar). */
  shift: number;
}

/**
 * The toolbar (Floating glass): glass capsules over the canvas, the window's top strip around them draggable. The
 * views as a segmented control, centred over the content (the bar spans it), whatever the right capsule's width; on
 * the right Needs you, + New, ? (the shortcuts sheet) and Settings. Centred, each half of the bar holds half the views,
 * the right half the capsule too and the left half what the corner capsule (`lead`) covers of the bar: in a narrow
 * window the capsule's words go first (Needs you's, then + New's), then what still doesn't fit folds behind "» n more"
 * as the selection bar's buttons do (fitToolbar, measured before anything is painted): the shortcuts button first,
 * then tabs from the right, then Settings; the open tab, Needs you and + New stay, and a folded tab's badge shows on
 * »: it opens a menu of them, since the bar has no second row. » stays the same element while the bar is measured again (a Needs you count or a badge changing), so the
 * sheet under it and the keyboard on it stay where they are.
 */
export function LandscapeTopBar({
  tabs,
  tab,
  onTab,
  needs,
  needsCount,
  keysOpen,
  onKeysOpen,
  onNew,
  onHelp,
  lead,
  leadKey = "",
}: {
  /** The views in the segmented control. Settings isn't one: it's the gear at the bar's end. */
  tabs: readonly TopTab[];
  tab: Tab;
  onTab: (t: Tab) => void;
  /** The Needs you button and its tray. */
  needs: ReactNode;
  /** How many it lists: its button's width goes by it. */
  needsCount: number;
  keysOpen: boolean;
  onKeysOpen: (open: boolean) => void;
  onNew: () => void;
  /** The guide (⌘/), from the shortcuts sheet's head. */
  onHelp: () => void;
  /** The window's corner capsule, which may reach over the bar's left end: the views stay clear of it. */
  lead: () => HTMLElement | null;
  /** Changes when what `lead` returns does (the update bubble beside the corner capsule coming or going). */
  leadKey?: string;
}) {
  const bar = useRef<HTMLDivElement>(null);
  const keysBtn = useRef<HTMLButtonElement>(null);
  const setBtn = useRef<HTMLButtonElement>(null);
  const moreBtn = useRef<HTMLButtonElement>(null);
  const ctx = useContextMenu("More in the top bar");
  // Tab and Shift+Tab from the holder (the keyboard nowhere, keyArm.ts) come here, to the bar's first or last control
  useEffect(
    () => setKeyboardStart(() => [...(bar.current?.querySelectorAll<HTMLElement>("button, a[href], input, select, [tabindex]:not([tabindex='-1'])") ?? [])]),
    []
  );
  /** A tab's button or its row in » pressed: the user chose it, which the landscape mounting for it takes up (keyArm.ts). */
  const choose = (id: Tab) => {
    if (id !== tab) tabChosen(id);
    onTab(id);
  };
  const [room, setRoom] = useState("");
  const sig = [room, tab, needsCount, leadKey, ...tabs.map((t) => `${t.id}:${t.label}:${t.badgeSays ?? ""}`)].join("\n");
  const [fold, setFold] = useState<Folded | null>(null);
  const measuring = fold?.sig !== sig;
  const folded = new Set(measuring ? [] : fold.folded);
  const short = new Set(measuring ? [] : fold.short);
  /** The tab that had the keyboard as the bar was measured: folded into », it's » that has it after. */
  const tabWithKeys = useRef<string | null>(null);

  useEffect(() => {
    const b = bar.current;
    if (!b) return;
    const read = () => setRoom(String(b.clientWidth));
    read();
    const ro = new ResizeObserver(read);
    ro.observe(b);
    return () => ro.disconnect();
  }, []);
  useLayoutEffect(() => {
    const b = bar.current;
    if (!measuring || !b) return;
    tabWithKeys.current = (document.activeElement as HTMLElement | null)?.closest<HTMLElement>(".topbar .tab[data-tab]")?.dataset.tab ?? null;
    // Everything is shown as it's measured, words and all, and fitToolbar works out what goes.
    const css = getComputedStyle(b);
    const tabsEl = b.querySelector<HTMLElement>(":scope > .tabs")!;
    const right = b.querySelector<HTMLElement>(":scope > .tb-right")!;
    const w = (el: Element | null | undefined) => (el ? el.getBoundingClientRect().width : 0);
    const tabGap = parseFloat(getComputedStyle(tabsEl).columnGap) || 0;
    const rightGap = parseFloat(getComputedStyle(right).columnGap) || 0;
    const left = b.getBoundingClientRect().left + parseFloat(css.paddingLeft);
    const leadEdge = lead()?.getBoundingClientRect().right;
    const moreNow = moreBtn.current ? w(moreBtn.current) + tabGap : 0;
    const tabW = tabs.map((t) => ({ key: t.id, w: w(tabsEl.querySelector(`[data-tab="${t.id}"]`)) + tabGap, rank: t.id === tab ? 0 : RANK_TAB }));
    const keysW = keysBtn.current ? w(keysBtn.current) + rightGap : 0;
    const setW = setBtn.current ? w(setBtn.current) + rightGap : 0;
    const words = SHORTENS.flatMap(([key, sel]) => {
      const el = right.querySelector<HTMLElement>(sel);
      const ww = w(el);
      return el && ww ? [{ key, w: ww + (parseFloat(getComputedStyle(el.parentElement!).columnGap) || 0) }] : [];
    });
    const fit = fitToolbar({
      // a pixel spare, for widths the layout rounds
      avail: b.clientWidth - parseFloat(css.paddingLeft) - parseFloat(css.paddingRight) - 1,
      lead: leadEdge === undefined ? 0 : Math.max(0, leadEdge + CAPSULE_GAP - left),
      viewsFixed: w(tabsEl) - moreNow - tabW.reduce((n, x) => n + x.w, 0),
      views: tabW,
      rightFixed: w(right) + CAPSULE_GAP - keysW - setW,
      right: [
        { key: KEYS, w: keysW, rank: RANK_KEYS },
        { key: SETTINGS, w: setW, rank: tab === "settings" ? 0 : RANK_SETTINGS },
      ],
      words,
      moreW: w(b.querySelector(".tb-probe")) + tabGap,
    });
    setFold({ sig, ...fit });
  }, [sig, measuring]);
  useLayoutEffect(() => {
    const id = tabWithKeys.current;
    tabWithKeys.current = null;
    if (id && fold?.folded.includes(id) && keyboardNowhere()) moreBtn.current?.focus({ preventScroll: true });
  }, [fold]);

  const rest = tabs.filter((t) => folded.has(t.id));
  const keysFolded = folded.has(KEYS);
  const settingsFolded = folded.has(SETTINGS);
  const count = rest.length + (keysFolded ? 1 : 0) + (settingsFolded ? 1 : 0);
  // while measuring, » is drawn as last folded: the same element, out of the measurement
  const moreCount = measuring ? (fold?.folded.length ?? 0) : count;
  const busy = rest.filter((t) => t.badgeSays);
  const menu = (): Action[] => [
    ...rest.map((t): Action => ({ key: t.id, label: t.badgeSays ? `${t.label} (${t.badgeSays})` : t.label, onPick: () => choose(t.id) })),
    ...(keysFolded ? [{ key: KEYS, label: "? Shortcuts", onPick: () => onKeysOpen(true) }] : []),
    ...(settingsFolded ? [{ key: SETTINGS, label: "Settings", onPick: () => choose("settings") }] : []),
  ];
  return (
    <div ref={bar} className={`topbar ${short.has(SHORT_NEEDS) ? "short-needs" : ""} ${short.has(SHORT_NEW) ? "short-new" : ""}`}>
      {/* the strip's bare left end: the whole strip drags the window, and a press here lands on nothing */}
      <span className="spacer" />
      <span className="tabs" style={{ ["--tabs-shift" as string]: `${measuring ? 0 : fold.shift}px` }}>
        {tabs
          .filter((t) => !folded.has(t.id))
          .map((t) => (
            <button key={t.id} type="button" className={`tab ${tab === t.id ? "on" : ""}`} data-tab={t.id} onClick={() => choose(t.id)}>
              {t.label}
              {t.badge}
            </button>
          ))}
        {moreCount > 0 && (
          <button
            ref={moreBtn}
            type="button"
            className="tab tb-more"
            aria-haspopup="menu"
            title={busy.length ? busy.map((t) => `${t.label}: ${t.badgeSays}`).join(" · ") : "What doesn't fit in the bar"}
            onClick={(e) => ctx.openBelow(e.currentTarget, menu(), toolbarDrop(e.currentTarget))}
          >
            » {moreCount} more
            {busy.length > 0 && <span className="dot sm waiting" style={{ marginLeft: 6 }} />}
          </button>
        )}
        {measuring && (
          <span className="tab tb-more tb-probe" aria-hidden="true">
            » 9 more
          </span>
        )}
      </span>
      <span className="tb-right">
        {needs}
        <button type="button" className="primary tb-new" title="New workspace: on the landscape, the menu a right-click gives (⌘N goes straight to New session)" onClick={onNew}>
          +<span className="tb-new-l"> New</span>
        </button>
        {!keysFolded && (
          <button
            ref={keysBtn}
            type="button"
            className="tb-keys tb-icon"
            aria-haspopup="dialog"
            aria-expanded={keysOpen}
            title="Every shortcut (? while the landscape has the keyboard), and the guide"
            onClick={() => onKeysOpen(!keysOpen)}
          >
            ?<span className="sr-only"> Shortcuts</span>
          </button>
        )}
        {!settingsFolded && (
          <button
            ref={setBtn}
            type="button"
            className={`tab tb-settings tb-icon ${tab === "settings" ? "on" : ""}`}
            data-tab="settings"
            aria-label="Settings"
            title="Settings"
            onClick={() => choose("settings")}
          >
            <SettingsIcon />
          </button>
        )}
      </span>
      {keysOpen && (keysBtn.current ?? moreBtn.current) && (
        <ShortcutsSheet anchor={() => keysBtn.current ?? moreBtn.current} placeKey={fold?.folded.join() ?? ""} onClose={() => onKeysOpen(false)} onHelp={onHelp} />
      )}
      {ctx.menu}
    </div>
  );
}
