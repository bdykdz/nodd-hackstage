// The video editor's model (mirrors server/editor-spec.js). Times are seconds in the film; places are % of the frame.
// The layer shape follows Razvan's "nodd room" Clip (transform, fades, text props, HtmlOverlay with params).
import type { Code } from "../i18n";

export type Anim = { kind: string; d: number };
export type TextProps = {
  value: string; font: string; size: number; weight: number; color: string; stroke: string | null; strokeW: number; shadow: boolean;
  bg: string | null; bgOpacity: number; align: "left" | "center" | "right"; italic: boolean; upper: boolean; lineHeight: number; spacing: number;
};
export type HtmlParam = { label: string; type: "text" | "color" | "number"; value: string | number; min?: number; max?: number };
export type HtmlOverlay = { source: string; params: Record<string, HtmlParam>; width: number; height: number; speed: number; name: string };
export type Crop = { x: number; y: number; w: number; h: number };
export type ImageProps = { file: string; name?: string; crop: Crop | null; radius: number; blend: "normal" | "multiply" | "screen"; aspect: number; shadow?: boolean; cutout?: string | null };
export type Word = { w: string; s: number; e: number };
export type LayerKind = "text" | "image" | "html" | "caption";
export type Layer = {
  id: string; kind: LayerKind; track: number; start: number; end: number; x: number; y: number; w: number; rot: number; opacity: number;
  in: Anim; out: Anim; from: "you" | "nodd" | "director" | "captions" | "auto"; note: string | null; name?: string | null;
  text?: TextProps; image?: ImageProps; html?: HtmlOverlay; words?: Word[]; highlight?: string | null;
};
export type Item = { source: "clip" | "video"; id: string; in: number; out: number; fit: "crop" | "bars" | null; crop?: { x: number; y: number; w: number; h: number }; hold?: number; slow?: number; soften?: boolean; gain?: number };
export type AudioClip = { id: string; source: "clip" | "video"; src: string; name: string; in: number; out: number; at: number; gain: number; fade_in: number; fade_out: number; track: number; muted: boolean };
export type Music = { id: string; name: string; from: number; to: number; at: number; level: number; duck: boolean; fade_in: number; fade_out: number } | null;
export type TrackState = { key: string; name: string; hidden: boolean; muted: boolean; locked: boolean };
export type EditorSpec = { v: 1; layers: Layer[]; audio: AudioClip[]; film: { gain: number; muted: boolean }; tracks: TrackState[]; captions: { per: number } | null };
export type Project = { size: string; fps: number; items: Item[]; music: Music; music_in_film: boolean; treatment_id: string | null; fixed_texts: unknown[]; editor: EditorSpec };

export type Source = { source: "clip" | "video"; id: string; label: string; url: string; kind: "video" | "audio"; origin: string; seconds: number | null; sound: boolean;
  width: number | null; height: number | null; inFilm?: boolean; parentOf?: string; role?: "film-own-sound" | "music" };
export type BrandFile = { id: string; name: string; role: string | null; url: string };
export type JobBrief = { id: string; status: "queued" | "running" | "done" | "failed"; error: string | null; live: string | null; result: any; at: string } | null;
export type Proposal = { layers: Layer[]; hold_last: number; not_done: { graphic: number; why: string }[]; note: string; dropped: { layer: string; why: string }[]; usd: number; fake?: boolean };
export type AskResult = { reply: string; add: Layer[]; change: Layer[]; remove: string[]; pieces: { index: number; in: number; out: number; gain: number; hold: number }[]; film_gain: number | null; dropped: { layer: string; why: string }[]; usd: number };
export type FilmVersion = { export: string; by: "nodd" | "editor"; status: string; at: string | null; error?: string | null; n: number; current: boolean; url: string | null };
export type EditorData = {
  video: { id: string; n: number; test: boolean; conversation: string | null };
  film: { export: string; url: string; edit: string; version: number; version_id: string; seconds: number };
  project: Project; safe: { l: number; t: number; r: number; b: number }; label: string;
  sources: Source[]; files: BrandFile[];
  handover: { film_id: string | null; graphics: string[]; after: string | null; changes: string[]; script: { who: string; line: string }[]; required: string[]; words: string[] };
  versions: FilmVersion[]; transcripts: Record<string, { w: string; s: number; e: number; p?: number }[] | null>;
  frames: { ok: boolean; why?: string }; jobs: { transcribe: JobBrief; propose: JobBrief };
  fonts: string[]; anims: string[]; blends: string[];
};
export type ExportStatus = { id: string; status: string; error: string | null; live: string | null; url: string | null; applied: boolean;
  checks: { seconds: number; label: boolean; sound: boolean; layers: { id: string; kind: string; inside_safe: boolean | null; outside_px?: number }[]; stills: { what: string; url: string }[]; required: { line: string; on_screen: number | null }[] } | null };
export type Sel = { type: "layer" | "item" | "audio"; id: string } | null;
export type { Code };
