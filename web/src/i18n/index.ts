// The app's words, in the language the user picked (English or Romanian). Nothing on screen is written in the
// components: every sentence is a key here, filled with values. The server sends codes ({k, v}) the same way.
import { useSyncExternalStore } from "react";
import { en, type Dict } from "./en";
import { ro } from "./ro";
import { creatorEn } from "./creator.en";
import { creatorRo } from "./creator.ro";
import { pushEn } from "./push.en";
import { pushRo } from "./push.ro";
import { ApiError } from "../api";

export type Lang = "en" | "ro";
export const LANGS: { id: Lang; label: string }[] = [{ id: "en", label: "English" }, { id: "ro", label: "Română" }];
const DICTS: Record<Lang, Dict> = { en: { ...en, ...creatorEn, ...pushEn }, ro: { ...ro, ...creatorRo, ...pushRo } }; // the creator app's words (and the agency's about creators) live in creator.*.ts
const KEY = "nodd.lang";

let current: Lang = (() => {
  const saved = typeof localStorage !== "undefined" ? localStorage.getItem(KEY) : null;
  if (saved === "en" || saved === "ro") return saved;
  return typeof navigator !== "undefined" && navigator.language?.toLowerCase().startsWith("ro") ? "ro" : "en";
})();
const subs = new Set<() => void>();
export function setLang(l: Lang) {
  if (l === current) return;
  current = l; localStorage.setItem(KEY, l); document.documentElement.lang = l;
  subs.forEach((f) => f());
}
export const getLang = () => current;
if (typeof document !== "undefined") document.documentElement.lang = current;

export type Vars = Record<string, unknown>;
export type Code = { k: string; v?: Vars };
type Entry = string | { one: string; few?: string; other: string } | ((v: Vars, h: Helpers) => string);

export type Helpers = ReturnType<typeof helpers>;
function helpers(lang: Lang) {
  const loc = lang === "ro" ? "ro-RO" : "en-GB";
  const d = (s: string) => new Date(/^\d{4}-\d{2}-\d{2}$/.test(s) ? `${s}T12:00:00` : s);
  return {
    lang, loc,
    dayLong: (s: string) => d(s).toLocaleDateString(loc, { weekday: "long", day: "numeric", month: "long" }).replace(",", ""),
    dayShort: (s: string) => d(s).toLocaleDateString(loc, { weekday: "short", day: "numeric", month: "short" }).replace(",", ""),
    dayMonth: (s: string) => d(s).toLocaleDateString(loc, { day: "numeric", month: "long" }),
    dayMonthYear: (s: string) => d(s).toLocaleDateString(loc, { day: "numeric", month: "long", year: "numeric" }),
    weekday: (s: string | Date) => (typeof s === "string" ? d(s) : s).toLocaleDateString(loc, { weekday: "long" }),
    month: (s: Date) => s.toLocaleDateString(loc, { month: "long" }),
    time: (s: string) => d(s).toLocaleTimeString(loc, { hour: "2-digit", minute: "2-digit" }),
    today: () => new Date().toLocaleDateString(loc, { weekday: "long", day: "numeric", month: "long" }).replace(",", ""),
    isToday: (s: string) => d(s).toDateString() === new Date().toDateString(),
  };
}

function translate(lang: Lang, key: string, v0: Vars = {}): string {
  if (key === "raw") return String(v0.text ?? "");
  const v: Vars = {}; // a value that is itself a code (e.g. the reason inside "Left out X: …") is put into words first
  for (const [k, x] of Object.entries(v0)) v[k] = x && typeof x === "object" && "k" in (x as object) ? translate(lang, (x as Code).k, (x as Code).v) : x;
  const e = (DICTS[lang] as Record<string, Entry>)[key] ?? (DICTS.en as Record<string, Entry>)[key];
  if (e == null) return key;
  const h = helpers(lang);
  let s: string;
  if (typeof e === "function") s = e(v, h);
  else if (typeof e === "object") {
    const n = Number(v.n ?? 0), cat = new Intl.PluralRules(h.loc).select(n);
    s = (cat === "one" ? e.one : cat === "few" ? e.few ?? e.other : e.other);
  } else s = e;
  return s.replace(/\{(\w+)\}/g, (_, k) => (v[k] == null ? "" : String(v[k])));
}

/** t("key", vars), tc({k, v}) for a server code (k "raw" is words Claude already wrote in this language), and date helpers. */
export function useT() {
  const lang = useSyncExternalStore((f) => { subs.add(f); return () => subs.delete(f); }, getLang);
  const t = (key: string, v?: Vars) => translate(lang, key, v);
  const tc = (c?: Code | null) => (!c ? "" : c.k === "raw" ? String(c.v?.text ?? "") : translate(lang, c.k, c.v));
  /** An error in words: the server's code when it sent one, its own sentence otherwise (deeper pipeline errors). */
  const te = (e: unknown) => (e instanceof ApiError && e.key ? translate(lang, e.key, e.vars) : (e as Error)?.message || "");
  return { t, tc, te, ...helpers(lang) };
}
