// The agency app speaks one language per user (English or Romanian), picked in the app. The server sends codes and
// values; the words are in web/src/i18n/. Errors carry a code too (the English sentence stays as the fallback).
// What Claude writes for the agency (the brief read, the shortlist's reasons, its answers in the editor) comes in
// that language. A script itself is in the ad's language, which is the brief's.
import { getSetting, setSetting } from "./db.js";
import { httpError } from "./media.js";

export const LANGS = { en: "English", ro: "Romanian" };
export const langOf = (userId) => { const l = getSetting(`agency_lang:${userId}`); return LANGS[l] ? l : null; };
export const setLang = (userId, l) => { if (!LANGS[l]) throw E(400, "err.lang", {}, "Pick English or Romanian."); setSetting(`agency_lang:${userId}`, l); };
/** An error the app shows in the user's language: `key` and `vars` for web/src/i18n, `en` as the plain fallback. */
export function E(status, key, vars = {}, en = key) { const e = httpError(status, en); e.key = key; e.vars = vars; return e; }
/** A status line or a step: a code and its values. */
export const T = (k, v = {}) => ({ k, v });
