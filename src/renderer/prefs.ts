import { useEffect, useState, type Dispatch, type SetStateAction } from "react";

/**
 * UI state the window remembers between launches — layout, open panels, last
 * choices — kept in localStorage as JSON under "mb.…" keys. Storage can be
 * unreadable, full or switched off: then the default applies, or the change
 * lasts this run only, and the console says which key and why.
 */

/** As much of localStorage as prefs use. */
export interface PrefStore {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

/** A pref's check that a saved value is one this version can show; anything else reads as the default. */
export type PrefCheck<T> = (v: unknown) => v is T;

/** A check that a saved value is one of `values`. */
export function oneOf<T extends string>(values: readonly T[]): PrefCheck<T> {
  return (v: unknown): v is T => typeof v === "string" && (values as readonly string[]).includes(v);
}

/** The value saved under `key`, or `fallback` when there's none, it can't be read, or it fails `valid`. */
export function readPref<T>(key: string, fallback: T, store?: PrefStore, valid?: PrefCheck<T>): T {
  try {
    const v = (store ?? localStorage).getItem(key);
    if (v == null) return fallback;
    const saved: unknown = JSON.parse(v);
    if (valid && !valid(saved)) {
      console.warn(`[mockingbird] the saved ${key} (${v}) isn't one this version knows; using the default`);
      return fallback;
    }
    return saved as T;
  } catch (err) {
    console.warn(`[mockingbird] couldn't read the saved ${key}; using the default:`, err);
    return fallback;
  }
}

/** Saves `value` under `key`; false (and a console warning) when it couldn't be. */
export function writePref(key: string, value: unknown, store?: PrefStore): boolean {
  try {
    (store ?? localStorage).setItem(key, JSON.stringify(value));
    return true;
  } catch (err) {
    console.warn(`[mockingbird] couldn't save ${key}; it lasts until the app restarts:`, err);
    return false;
  }
}

/**
 * useState kept under `key`: read once when the view mounts, saved on every change while `save` holds. A saved
 * value that fails `valid` reads as `initial`, which is then saved over it.
 */
export function usePersisted<T>(key: string, initial: T | (() => T), save = true, valid?: PrefCheck<T>): [T, Dispatch<SetStateAction<T>>] {
  const [value, setValue] = useState<T>(() => readPref(key, typeof initial === "function" ? (initial as () => T)() : initial, undefined, valid));
  useEffect(() => {
    if (save) writePref(key, value);
  }, [key, value, save]);
  return [value, setValue];
}
