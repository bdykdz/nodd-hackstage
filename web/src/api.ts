import type { Code } from "./i18n";
// The one way the app talks to the Nodd server. Errors carry the server's own sentence.
export class ApiError extends Error {
  constructor(public status: number, message: string, public key?: string, public vars?: Record<string, unknown>) { super(message); }
}
export async function api<T>(method: string, path: string, body?: unknown): Promise<T> {
  const r = await fetch(`/api/agency${path}`, {
    method, credentials: "same-origin",
    headers: body === undefined ? {} : { "content-type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new ApiError(r.status, j.error || `HTTP ${r.status}`, j.key || (j.error ? undefined : "err.http"), j.vars || { status: r.status });
  return j as T;
}

export type Me = { email: string; initials: string; lang: "en" | "ro" | null };
export type Stage = "Brief" | "Match" | "Scripts" | "Videos" | "Export" | "Done";
export type Campaign = {
  id: string; name: string; brand: string; title: string | null;
  creator: { id: string; name: string; photo: string | null } | null;
  stage: Stage; detail: Code; status: "draft" | "pick" | "review" | "making" | "waiting" | "done"; task: Code | null;
  due: string | null; created_at: string;
};
export type Campaigns = { campaigns: Campaign[]; stages: Stage[]; review: number };
export type Review = { items: Campaign[]; campaigns: Campaign[]; review: number };
export type BriefRules = { required: string[]; show: string[]; never: string[]; format: string[] };
export type BriefRead = { brand: string; product: string; category: string; goal: string; placement: string; title: string; summary: string; rules?: BriefRules };
export type Creator = { id: string; name: string; handle: string | null; photo: string | null };
/** Where a campaign opens: matching while it has no creator, otherwise its own page. */
export const campaignHref = (c: { id: string; stage: Stage }) => (c.stage === "Match" ? `/campaigns/${c.id}/match` : `/campaigns/${c.id}`);
export type Step = Code & { state: "done" | "now" | "todo" };
/** The server's estimate for long work: share done, seconds left, since when, how many earlier runs it's from. */
export type Progress = { started_at: string; pct: number; eta_s: number; step_eta_s: number; est: number[]; from_past: number | null };
export type Pick = { id: string; name: string; handle: string | null; photo: string | null; score: number; line: string; why: string[]; tags: { k: string; v: string }[]; allow: Code[]; possible: string[]; named: boolean };
export type MatchResult = { brand: string; checked: number; shortlist: Pick[]; leftOut: { id: string; name: string; handle?: string | null; photo?: string | null; why: Code }[]; notReady: { id: string; name: string }[];
  named: { id: string; name: string; eligible: boolean; why: Code | null } | null; reasons: { why: Code; names: string[] }[]; help: (Code & { fits: number })[] };
export type Match = { campaign: Campaign; picked: { id: string; name: string } | null;
  brief: Brief | null;
  job: { id: string; status: "queued" | "running" | "done" | "failed"; steps: Step[]; result: MatchResult | null; error: string | null } | null };
export type Card = { status: "done" | "running" | "failed"; angle?: string; hook?: string; format?: string; emotion?: string; persona?: string; look?: string; claims?: string[]; product?: string; placement?: string; length?: string };
/** The look Nodd chose for one version (server/looks.js): its name, its sheet, why (in the agency's language). "only": her only look, nothing to choose. */
export type ScriptLook = { status: "done" | "running" | "failed" | "only"; id?: string | null; name?: string | null; why?: string | null; sheet?: string | null; removed?: boolean; used?: boolean; error?: string | null } | null;
export type Version = { id: string; n: number; source: "nodd" | "you"; at: string; title: string; line: string; text?: string; card?: Card | null; look?: ScriptLook };
export type Script = { key: string; conversation: string | null; differs: string; idea: string; status: string; versions: Version[]; latest: (Version & { text: string }) | null; approved: { id: string; n: number } | null; rejected?: boolean };
/** Older campaigns: one of each; newer: several countries and ages, a gender, groups in the agency's words. */
export type Audience = { country: string; age: string; gender: string; countries?: string[]; ages?: string[]; groups?: string[]; text?: string };
export type Brief = { summary: string; product: string; goal: string; placement: string; audience: Audience | null; rules: string[]; due: string | null; text?: string };
export type CampaignPage = {
  campaign: Campaign; brief: Brief | null; creator: { id: string; name: string; handle: string | null; photo: string | null; consent?: Consent } | null;
  check: { status: string; stops?: { talent: string; rule: string; why: string }[]; notices?: { talent: string; rule: string; why: string }[] } | null;
  scripts: { run: string; status: "running" | "ready" | "failed"; error: string | null; steps: Step[]; live: string | null; liveCode: Code | null; progress: Progress | null; scripts: Script[]; answered: number } | null;
  videos: VideoRow[]; cap: number | null; exported: string[] | null; brand: CampaignBrand | null;
};
// ---------- brands and their assets ----------
export type Role = "logo" | "product" | "context" | "other";
export type Asset = { id: string; role: Role | null; name: string; mime: string; url: string; image: boolean; asset?: string | null };
export type CampaignBrand = { id: string; name: string; logo: string | null; files: Asset[]; done: boolean };
export type BrandRow = { id: string; name: string; category: string | null; products: string | null; logo: string | null; assets: Asset[]; campaigns: number };
export type BrandPage = BrandRow & { restrictions: string | null; rules: string[]; past: { id: string; title: string | null; at: string; done: boolean }[] };
/** The creator's consent records, read as pills (never from a script's prose). */
export type Consent = { synthetic: true } | { synthetic: false; any: boolean; image: boolean; voice: boolean; until: string | null };
export type Film = { id: string; url: string; at: string; seconds: number | null; label: boolean; required: { line: string; on: boolean }[]; safe: boolean; sound: boolean | null; stills: string[]; edited?: boolean };
export type Video = { id: string; n: number; test: boolean; status: string; phase: string; at: string; steps: Step[]; progress: Progress | null; live: Code | null;
  stop: (Code & { detail?: string | null; more?: string | null; retry?: boolean; answer?: boolean; ended?: boolean }) | null; film: Film | null; approved: boolean };
export type VideoRow = { key: string; conversation: string; title: string; scriptApproved: { id: string; n: number } | null; waitsOnHer?: boolean; filmCap?: number;
  waiting: { test: boolean; behind: boolean } | null; latest: Video | null; versions: number };
export type VideoPage = Video & { conversation: string; script: { id: string; text: string } | null;
  pictures: { name: string; url: string }[]; shots: { name: string; status: string; done: boolean; url: string | null; test: boolean }[];
  spent: { usd: number; claude: number; video: number; held: boolean; cap: number | null; used: number;
    film?: { cap: number; spent: number }; total?: { cap: number | null; used: number } }; // film: this film's own cap and what it spent or holds; total: all films
  lines: { who: string; line: string; verdict: string; heard: string | null; reread: boolean; likeness: number | null;
    character?: boolean; voice?: string | null; laid?: string | null; noMouth?: boolean; unheard?: boolean }[];
  versions: { id: string; n: number; test: boolean; ready: boolean; at: string }[]; critic?: Critic; redoOf?: string | null; canRedoVoices?: boolean };
/** "Redo the voices": what one click would do and spend (server/revoice.js), before the click. */
export type RedoQuote = { run: string; mode: "real" | "test"; code: string; readings: number; model: string; chars_max: number; video_usd: number;
  lines: { who: string; line: string; kind: "talent" | "character"; voice: string | null; to_pick: boolean; problem: string | null; chars: number; max_chars: number }[];
  allowance: { allowance: number | null; used: number; after: number; over: boolean } | null;
  stt: { model: string; usd_per_hour: number; film_s: number; readings_s: number; usd_max: number }; to_pick: string[]; claude_usd_about: number; busy: string | null };
/** The critic (docs/craft/critic.md): its rounds with the director before the card, the review of the film, the owner's ★ / ✗. The notes are the critic's own words (English). */
export type CriticRound = { round: number; status: "done" | "failed"; verdict: "ready" | "another round" | null; notes: string | null; error: string | null;
  director_said: string | null; changes: { name: string; what: "changed" | "the same" | "new" | "gone"; words_before: number; words_after: number }[] | null; at: string };
export type ReviewLine = { who: string | null; line: string; words: number; syllables: number; heard: string | null; from: number | null; to: number | null; seconds: number | null;
  syll_per_s: number | null; needs_s_at_5: number; mouth: { verdict: string; face?: number | null; covered?: number; overhang_s?: number } };
export type FilmReview = { id: string; status: string; at: string; error: string | null; critic_error: string | null; frames_sent: number | null;
  numbers: { seconds: number; frames: number; step: number; model: string | null; lines: ReviewLine[] } | null;
  critic: { works: string; reads_as_ai: string; off_brief: string; proposal: { kind: "post fix" | "new reading" | "new prompt"; what: string; line: string } } | null;
  prepared: { kind: string; card?: string; film?: string; director_conv?: string; error?: string; note?: string } | null };
/** One piece of a spoken line laid by the producer (server/onmouth.js): the mouth window measured on the film against the reading put on it. */
export type OnMouthLine = { who: string | null; line: string; part: string; kind: "on the mouth" | "past the mouth" | "voice-over" | "no mouth found" | "not laid"; why?: string;
  window: [number, number] | null; window_s?: number; take?: { n: number | null; video: string; from: number; to: number; seconds: number }; at?: number; ends?: number; sped_up_percent?: number; past_mouth_s?: number | null };
export type Critic = { rounds: CriticRound[]; onmouth?: OnMouthLine[]; review: FilmReview | null; reviewing: boolean; mark: { mark: "star" | "reject"; line: string | null; at: string } | null };
export type ExportPage = { videos: { key: string; title: string; run: string; n: number; test: boolean; film: Film }[];
  done: { at: string; exports: string[] } | null; log: (Code & { at: string })[] };
export type ChatItem = { who: "you" | "nodd"; text: string; at: string; on?: number | null; version?: number | null; questions?: string | null };
export type ScriptEdit = { key: string; status: string; live: string | null; versions: (Version & { text: string })[]; approved: { id: string; n: number } | null; chat: ChatItem[] };

// ---------- the roster (2.01–2.03) ----------
export type RosterRow = { id: string; name: string; handle: string | null; photo: string | null; twin: string | null; niches: string | null; audience: string | null; followers: number | null; brands: string[]; ready: boolean };
export type StyleLine = { id: string; text: string; proposed: boolean; by: "nodd" | "you" };
export type CreatorPage = RosterRow & {
  joined: string; origin: "real" | "synthetic" | null; proposed: number;
  style: { key: string; lines: StyleLine[] }[];
  rules: { refused: string[]; exclusive: { brand: string | null; category: string | null; until: string | null }[]; until: string | null; synthetic: boolean };
  setup: { k: string; done: boolean }[];
  past: { id: string; brand: string; title: string }[];
  tiktokProfile: TikTokProfile | null;
  autoTwin: { state: "prompt" | "drawing" | "done" | "failed"; at: string; why: string | null } | null;
  looks: { id: string; name: string | null; state: "waiting" | "making" | "ready" | "failed"; why: string | null; sheet: string | null; photo: string | null; url: string | null; main: boolean;
    frames: string[] | null }[]; // frames: its sheet cut in three (profile, front, back), server/frames.js
  twinFrames: string[] | null; // the main twin's three frames
  redraw: { running: boolean; at: string; photos: boolean; voice: boolean; twin: "prompt" | "drawing" | "looks" | "done" | "failed" | null; why: string | null;
    voiceState: "making" | "done" | "failed" | null; looks: { done: number; of: number; failed: number } | null; percent: number } | null; // "Edit my twin" (server/redraw.js)
  reading: { status: string; paid: boolean } | null; // reading their TikTok (2.05) still going
  vaulted: boolean;
  onboarding: { photos: { slot: string; name: string | null; url: string }[]; recording: { url: string; seconds: number | null; from: "recorded" | "upload"; trimmedFrom: number | null } | null; done: string | null;
    sample: { state: "making" | "done" | "failed"; why: string | null; url: string | null; seconds: number | null; card: string | null } | null;
    voice: { state: "making" | "done" | "failed"; why: string | null; voice?: string | null } | null;
    progress: { ready: boolean; face: string; voice: string; sheet: string; percent: number; twinWhy: string | null; voiceWhy: string | null }; providers: string[] } | null;
};
export type Dist = { value: string; share: number; n: number }[];
export type TikTokProfile = {
  from: string | null; to: string | null; clips: number | null; sponsored: number | null; at: string | null;
  rhythm: { duration_s: number | null; wpm: number | null; cuts_per_10s: number | null; shot_s: number | null; first_word_s: number | null; own_words: number | null; speak_first_second: number | null; with_speech: number | null };
  topics: Dist; formats: Dist; hooks: Dist; tone: Dist;
  sections: { key: string; claims: { text: string; strength: "strong" | "moderate" | "weak" | null; n: number }[] }[];
  phrases: { text: string; note: string | null; n: number | null }[];
};
