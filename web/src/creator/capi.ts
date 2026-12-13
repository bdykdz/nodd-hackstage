// How the creator app talks to the Nodd server (/api/creator, her session only). Errors carry the server's code.
import { ApiError } from "../api";
import type { Code } from "../i18n";
export { ApiError };

export async function capi<T>(method: string, path: string, body?: unknown): Promise<T> {
  const r = await fetch(`/api/creator${path}`, {
    method, credentials: "same-origin",
    headers: body === undefined ? {} : { "content-type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new ApiError(r.status, j.error || `HTTP ${r.status}`, j.key || (j.error ? undefined : "err.http"), j.vars || { status: r.status });
  return j as T;
}

export type CMe = { id: string; name: string; first: string; email: string; lang: "en" | "ro" | null; photo: string | null; consent: string | null; setupDone: boolean; twin: boolean; waiting: number };
export type InviteInfo = { name: string; email: string; by: string; agency: string | null };
export type QItem = { id: string; kind: "invite" | "scripts" | "video"; campaign: string; brand: string; due: string | null; placement?: string; isNew: boolean; revised: boolean;
  n?: number; keys?: string[]; key?: string; photo?: string | null; still?: string | null };
export type Queue = { items: QItem[]; approvedThisMonth: number };
export type Card = { status: "done" | "running" | "failed"; angle?: string; hook?: string; format?: string; emotion?: string; persona?: string; look?: string; claims?: string[]; product?: string; placement?: string; length?: string } | null;
export type Answer = { answer: "approve" | "changes"; reasons: string[]; note: string; at: string; result?: { started: boolean; why?: string } | null } | null;
export type SentScript = { key: string; conversation: string; treatment_id: string; n: number; sent_at: string; opened_at: string | null; revised: boolean; answer: Answer; text: string; card: Card };
export type InviteItem = { id: string; kind: "invite"; status: string; campaign: string; brand: string; product: string; category: string; placement: string; due: string | null; scope: number; clashFree: string[] };
export type ScriptsItem = { id: string; kind: "scripts"; campaign: string; brand: string; due: string | null; placement: string; scripts: SentScript[] };
export type VideoItem = { id: string; kind: "video"; campaign: string; brand: string; due: string | null; placement: string; key: string; n: number; test: boolean;
  film: { id: string; url: string; seconds: number | null; label: boolean }; script: string; answer: Answer };
export type Item = InviteItem | ScriptsItem | VideoItem;
export type Rules = { categories: { key: string; refused: boolean; at: string | null }[]; other: { kind: string; text: string }[]; limit: number | null;
  exclusive: { brand: string | null; category: string | null; until: string | null }[]; done: boolean };
export type Twin = { name: string; sheet: string | null; looks: unknown[]; madeThisWeek: number };
export type MyConsent = { consent: { at: string; method: string; promises: string[] } | null; photos: number; recordings: number };
export type Usage = { limit: number | null; month: number; reset: string; videos: { brand: string; campaign: string; key: string; placement: string; at: string }[] };
export type { Code };
