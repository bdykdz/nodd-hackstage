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

export type Step = "consent" | "photos" | "notifications" | "meet" | "rules" | null;
export type CMe = { id: string; name: string; first: string; email: string; lang: "en" | "ro" | null; photo: string | null; consent: string | null; setupDone: boolean; twin: boolean; waiting: number;
  step: Step; photosDone: boolean };

/** Raw bytes (a photo or her recording) with upload progress (0–1). */
export function capiUpload<T>(path: string, blob: Blob, onProgress?: (p: number) => void): Promise<T> {
  return new Promise((res, rej) => {
    const x = new XMLHttpRequest();
    x.open("POST", `/api/creator${path}`);
    x.withCredentials = true;
    x.setRequestHeader("content-type", blob.type || "application/octet-stream");
    x.upload.onprogress = (e) => { if (e.lengthComputable) onProgress?.(e.loaded / e.total); };
    x.onload = () => {
      let j: any = {}; try { j = JSON.parse(x.responseText); } catch { /* not JSON */ }
      if (x.status >= 200 && x.status < 300) res(j as T);
      else rej(new ApiError(x.status, j.error || `HTTP ${x.status}`, j.key || (j.error ? undefined : "err.http"), j.vars || { status: x.status }));
    };
    x.onerror = () => rej(new ApiError(0, "Network error", "err.http", { status: 0 }));
    x.send(blob);
  });
}
export type Photo = { id: string; image: string; url: string; name: string | null; changed?: boolean };
export type StepState = "waiting" | "working" | "done" | "failed";
export type Progress = { ready: boolean; face: StepState; voice: StepState; sheet: StepState; drawn: number; of: number; percent: number; minutesLeft: number; twinWhy: string | null; voiceWhy: string | null };
export type Setup = { face: { front: Photo | null; left: Photo | null; right: Photo | null }; looks: Photo[]; voice: { id: string; url: string; seconds: number | null; from: "recorded" | "upload"; trimmedFrom: number | null; changed?: boolean } | null;
  done: string | null; notify: string | null; progress?: Progress };
export type InviteInfo = { name: string; email: string; by: string; agency: string | null };
export type QItem = { id: string; kind: "invite" | "scripts" | "video"; campaign: string; brand: string; due: string | null; placement?: string; isNew: boolean; revised: boolean;
  n?: number; keys?: string[]; key?: string; photo?: string | null; still?: string | null };
export type Queue = { items: QItem[]; approvedThisMonth: number };
export type Card = { status: "done" | "running" | "failed"; angle?: string; hook?: string; format?: string; emotion?: string; persona?: string; look?: string; claims?: string[]; product?: string; placement?: string; length?: string } | null;
export type Answer = { answer: "approve" | "changes"; reasons: string[]; note: string; at: string; result?: { started: boolean; why?: string } | null } | null;
export type SentScript = { key: string; conversation: string; treatment_id: string; n: number; sent_at: string; opened_at: string | null; revised: boolean; answer: Answer; text: string; card: Card; look?: LookPick };
export type InviteItem = { id: string; kind: "invite"; status: string; campaign: string; brand: string; product: string; category: string; placement: string; due: string | null; scope: number; clashFree: string[] };
export type ScriptsItem = { id: string; kind: "scripts"; campaign: string; brand: string; due: string | null; placement: string; scripts: SentScript[] };
export type VideoItem = { id: string; kind: "video"; campaign: string; brand: string; due: string | null; placement: string; key: string; n: number; test: boolean;
  film: { id: string; url: string; seconds: number | null; label: boolean }; script: string; answer: Answer };
export type Item = InviteItem | ScriptsItem | VideoItem;
export type Rules = { categories: { key: string; refused: boolean; at: string | null }[]; other: { kind: string; text: string }[]; limit: number | null;
  exclusive: { brand: string | null; category: string | null; until: string | null }[]; done: boolean };
/** One look: the twin in one outfit, its own sheet made by itself (server/looks.js). "waiting": starts once the twin is done. */
export type Look = { id: string; name: string | null; state: "waiting" | "making" | "ready" | "failed"; why: string | null; sheet: string | null; photo: string | null; url: string | null;
  frames: string[] | null; thumb: string | null; // its sheet cut in three: profile, front, back (server/frames.js); thumb = the front
  main: boolean; removable: boolean; outfit: string | null; isNew: boolean; at: string; readyAt: string | null;
  progress: { photo: StepState; match: StepState; ready: boolean; percent: number; minutesLeft: number } };
export type Looks = { looks: Look[]; max: number };
export type LookPick = { status: "done" | "running" | "failed" | "only"; id?: string | null; name?: string | null; why?: string | null; sheet?: string | null; thumb?: string | null; removed?: boolean; used?: boolean; error?: string | null } | null;
export type Redraw = { running: boolean; at: string; photos: boolean; voice: boolean; twin: string | null; why: string | null; voiceState: "making" | "done" | "failed" | null;
  looks: { done: number; of: number; failed: number } | null; percent: number };
/** "Edit my twin" (server/redraw.js): her photos and voice with what she changed (drafts until she confirms), what it costs. */
export type TwinEdit = Setup & { changed: { front: boolean; left: boolean; right: boolean; voice: boolean };
  quote: { photos: boolean; voice: boolean; looks: number; claude: number; usd: number; perSheet: number; drawings: number; sampleChars: number };
  blocked: string | null; consent: { photos: boolean; voice: boolean };
  progress: (Progress & { looks: { done: number; of: number; failed: number } | null; changed: { photos: boolean; voice: boolean }; at: string }) | null; redraw: Redraw | null };
export type Twin = { name: string; sheet: string | null; frames: string[] | null; redraw: Redraw | null; looks: Look[]; maxLooks: number; front: string | null; recording: { url: string; seconds: number | null } | null; progress: Progress | null;
  sample: { state: "making" | "done" | "failed"; url: string | null; seconds: number | null } | null;
  voice: { state: "making" | "done" | "failed"; why: string | null } | null; madeThisWeek: number };
export type MyConsent = { consent: { at: string; method: string; promises: string[] } | null; photos: number; recordings: number };
export type Usage = { limit: number | null; month: number; reset: string; videos: { brand: string; campaign: string; key: string; placement: string; at: string }[] };
export type { Code };
