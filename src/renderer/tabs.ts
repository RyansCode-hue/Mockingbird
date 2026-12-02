import { oneOf } from "./prefs";

/** The top bar's tabs and their names (Settings names the optional ones too). */
export type Tab = "sessions" | "dashboard" | "worktracker" | "collaborate" | "settings";
export const TAB_LABELS: Record<Tab, string> = {
  sessions: "Sessions",
  dashboard: "Dashboard",
  worktracker: "WorkTracker",
  collaborate: "Council",
  settings: "Settings",
};

/** A saved tab this version has: one from another version, or no longer here, would leave the window with no view. */
export const isTab = oneOf(Object.keys(TAB_LABELS) as Tab[]);
