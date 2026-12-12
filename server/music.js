// Music, chosen per film at the brief. Seedance makes picture, voices, sounds and music in one track, and music it makes
// can't be taken out afterwards, so the choice comes first:
//  - none:   no music in the film; only voices and the sounds of each place. Music, if any, is added in editing or when posting.
//  - scene:  music is in the scene (someone plays or sings it, a band, a radio); the video model makes it.
//  - client: the client's song: an uploaded file, a fragment (start, end) picked on its waveform, and the client's
//            confirmation of the rights to the master and the composition, with who confirmed.
// Every change is a new version. Once a video for the film is bought, the choice is locked (and "scene" is in the film for good).
// The author and the director get it as a fact; the card shows one line on sound; the automatic edit puts the client's
// fragment on a music track; exports, the approval page and the rights register say which music it is.
import fs from "node:fs";
import path from "node:path";
import { CACHE, DATA } from "./env.js";
import { all, insert, newId, now, one } from "./db.js";
import { on } from "./api.js";
import { httpError } from "./media.js";
import { execFile } from "node:child_process";

export const MUSIC_KINDS = {
  none: "No music in the film",
  scene: "Music is in the scene",
  client: "The client's song",
};
const r2 = (x) => Math.round(Number(x) * 100) / 100;
const secs = (x) => `${r2(x)} s`;
const mmss = (x) => { const s = Math.max(0, Number(x)); return `${Math.floor(s / 60)}:${(s % 60).toFixed(1).padStart(4, "0")}`; };

function view(row) {
  if (!row) return { kind: "none", version: 0, label: MUSIC_KINDS.none, default: true };
  const song = row.song_id ? one("SELECT id, name, sha256, probe, file FROM videos WHERE id=?", row.song_id) : null;
  return { ...row, rights_confirmed: !!row.rights_confirmed, label: MUSIC_KINDS[row.kind],
    song: song ? { id: song.id, name: song.name, sha256: song.sha256, seconds: JSON.parse(song.probe || "{}").seconds, url: `/videos/${song.id}` } : null,
    length_s: row.kind === "client" ? r2(row.end_s - row.start_s) : null };
}
/** The choice as it stands (no row yet means the default: no music). */
export function musicOf(activationId) {
  return view(one("SELECT * FROM music_choices WHERE activation_id=? ORDER BY version DESC LIMIT 1", activationId));
}
/** A video for this activation's film was bought (your click on a real card): the choice is locked. */
export function boughtFor(activationId) {
  return one(`SELECT c.id, c.approved_at FROM clips c JOIN films f ON f.id=c.film_id WHERE f.activation_id=? AND c.mode='real' AND (c.approved_at IS NOT NULL OR c.sent IS NOT NULL) ORDER BY c.approved_at LIMIT 1`, activationId);
}

// ---------- what each model and each page is told ----------
const songName = (m) => (m.title ? `“${m.title}”` : m.song ? `“${m.song.name}”` : "the client's song");
const fragment = (m) => `${secs(m.length_s)} (from ${mmss(m.start_s)} to ${mmss(m.end_s)} of the song)`;
/** For the treatment author (and beginnings): the choice as a fact. */
export function musicForAuthor(activationId) {
  const m = musicOf(activationId);
  if (m.kind === "scene") return `THE MUSIC (the owner's choice for this film)\n\nMusic is in the scene: someone plays or sings it in the film (a band, a radio); the video model makes it.${m.note ? ` What is played: ${m.note}` : ""}`;
  if (m.kind === "client") return `THE MUSIC (the owner's choice for this film)\n\nThe client's song, ${songName(m)}: a fragment of ${secs(m.length_s)}${m.tempo_bpm ? ` at ${m.tempo_bpm} BPM` : ""}, added in editing. The video model makes no music: only voices and the sounds of each place.`;
  return "THE MUSIC (the owner's choice for this film)\n\nNo music in the film: only voices and the sounds of each place. Music, if any, is added in editing or when posting.";
}
/** For the director: the same fact, and what its prompts must say. */
export function musicForDirector(activationId) {
  const m = musicOf(activationId);
  const once = "The video model makes music in the same track as the voices and sounds, and it can't be taken out afterwards.";
  if (m.kind === "scene") return `The owner has chosen the music: music is in the scene. Someone plays or sings it in the film (a band, a radio), and the video model makes it.${m.note ? ` What is played: ${m.note}` : ""} ${once} Once a video is bought, that music is in the film for good.`;
  if (m.kind === "client") return `The owner has chosen the music: the client's song, ${songName(m)}, added in editing over the whole film from its first frame: a fragment of ${fragment(m)}${m.tempo_bpm ? `, at ${m.tempo_bpm} BPM (a beat every ${r2(60 / m.tempo_bpm)} s)` : ", tempo not known"}. Events can land on it. ${once} So every prompt must say there is no music at all: only voices and the sounds of each place.`;
  return `The owner has chosen the music: no music in the film, only voices and the sounds of each place; music, if any, is added in editing or when posting. ${once} So every prompt must say there is no music at all.`;
}
/** The card's one line on sound. */
export function musicLine(activationId) {
  const m = musicOf(activationId);
  return m.kind === "scene" ? `music in the scene: ${m.note || "as the prompt says"}` : "voices and ambience, no music";
}
/** What the export, the approval page and the rights register say about the music. */
export function musicRecord(activationId, track) {
  const m = musicOf(activationId);
  if (m.kind === "scene") return { kind: "scene", text: `Music generated in the film (in the scene${m.note ? `: ${m.note}` : ""}); it can't be removed.` };
  if (m.kind === "client" && track) {
    return { kind: "client", song: m.song?.name, title: m.title, song_sha256: m.song?.sha256, from: track.from, to: track.to, at: track.at, confirmed_by: m.confirmed_by, rights_confirmed: m.rights_confirmed, choice_version: m.version,
      text: `The client's song ${songName(m)}, fragment ${mmss(track.from)}–${mmss(track.to)} (${secs(track.to - track.from)}), from ${secs(track.at)} in the film. Rights to the master and the composition confirmed by the client: ${m.confirmed_by}.` };
  }
  if (track) return { kind: "added", text: "Music added in editing, outside the brief's choice." };
  return { kind: "none", text: "No music." };
}
const MUSIC_WORDS = /\b(music|musical|musician|songs?|sing|sings|singing|sung|band|orchestra|melod\w*|tune|soundtrack|score|chorus|lyrics|piano|guitar|violin|accordion|drums?|trumpet|saxophone|radio|playlist|beat|rhythm|lăutari|sârb[ăa]|manele|muzic\w*|cântec\w*|cânt[ăa]|melodie)\b/i;
const NO_MUSIC = /\b(no|without|not any)\s+(background\s+)?(music|song|soundtrack|score)|\bfără\s+muzic|\bno music\b|\bmusic\s*:\s*none/i;
/** For the director's one check message: a "no music" film whose prompt still asks for music. */
export function musicIssues(activationId, requests) {
  const m = musicOf(activationId);
  if (m.kind === "scene") return [];
  const out = [];
  for (const r of requests) {
    const p = String(r.spec?.prompt || "");
    const sentences = p.split(/(?<=[.!?])\s+|\n+/).filter((s) => MUSIC_WORDS.test(s) && !NO_MUSIC.test(s));
    const why = m.kind === "client" ? "the client's song is added in editing" : "the owner chose no music in the film";
    if (sentences.length) out.push(`The prompt for ${r.name} asks for music, but ${why}: ${sentences.slice(0, 3).map((s) => `“${s.trim().slice(0, 140)}${s.trim().length > 140 ? "…" : ""}”`).join(" ")}`);
    else if (!NO_MUSIC.test(p)) out.push(`The prompt for ${r.name} doesn't say there is no music at all (${why}).`);
  }
  return out;
}

// ---------- routes ----------
const VIDEO_DIR = path.join(DATA, "videos");
on("GET", "/api/activations/:id/music", ({ params }) => {
  if (!one("SELECT 1 FROM activations WHERE id=?", params.id)) throw httpError(404, "No such activation.");
  const b = boughtFor(params.id);
  return { kinds: MUSIC_KINDS, choice: musicOf(params.id), locked: b ? `A video for this film was bought (${b.id}); the music choice is locked${musicOf(params.id).kind === "scene" ? ": the music is in the film" : ""}.` : null,
    history: all("SELECT * FROM music_choices WHERE activation_id=? ORDER BY version DESC", params.id).map(view),
    songs: all("SELECT id, name, probe, sha256, created_at FROM videos WHERE activation_id=? AND origin='song' AND deleted_at IS NULL ORDER BY created_at DESC", params.id).map((s) => ({ ...s, probe: JSON.parse(s.probe || "{}") })) };
});
on("PUT", "/api/activations/:id/music", ({ params, body }) => {
  const aid = params.id;
  if (!one("SELECT 1 FROM activations WHERE id=?", aid)) throw httpError(404, "No such activation.");
  const b = boughtFor(aid);
  if (b) throw httpError(409, `A video for this film was bought (${b.id}), so the music choice is locked${musicOf(aid).kind === "scene" ? ": the music is in the film and can't be taken out" : ""}.`);
  const kind = MUSIC_KINDS[body.kind] ? body.kind : null;
  if (!kind) throw httpError(400, "Choose: no music in the film, music in the scene, or the client's song.");
  const row = { kind, note: null, song_id: null, start_s: null, end_s: null, tempo_bpm: null, title: null, rights_confirmed: null, confirmed_by: null };
  if (kind === "scene") row.note = String(body.note || "").trim().slice(0, 300) || null;
  if (kind === "client") {
    const s = one("SELECT * FROM videos WHERE id=? AND activation_id=? AND origin='song' AND deleted_at IS NULL", String(body.song_id || ""), aid);
    if (!s) throw httpError(400, "Upload the client's song first.");
    const len = JSON.parse(s.probe).seconds;
    const a = r2(Number(body.start_s)), e = r2(Number(body.end_s));
    if (!(a >= 0 && e > a && e <= len + 0.05)) throw httpError(400, `Pick the fragment on the waveform: a start before its end, inside the song (${secs(len)}).`);
    if (e - a < 1) throw httpError(400, "The fragment is under a second.");
    const bpm = body.tempo_bpm === "" || body.tempo_bpm == null ? null : Number(body.tempo_bpm);
    if (bpm != null && !(bpm >= 30 && bpm <= 300)) throw httpError(400, "Tempo is beats a minute, 30 to 300, or empty if not known.");
    if (!body.rights_confirmed) throw httpError(400, "Tick that the client confirmed the rights to the master and the composition.");
    const who = String(body.confirmed_by || "").trim().slice(0, 200);
    if (!who) throw httpError(400, "Say who confirmed the rights.");
    Object.assign(row, { song_id: s.id, start_s: a, end_s: e, tempo_bpm: bpm, title: String(body.title || "").trim().slice(0, 200) || null, rights_confirmed: 1, confirmed_by: who });
  }
  const cur = one("SELECT * FROM music_choices WHERE activation_id=? ORDER BY version DESC LIMIT 1", aid);
  if (cur && Object.keys(row).every((k) => (cur[k] ?? null) === (row[k] ?? null))) return { choice: view(cur), unchanged: true };
  const v = (cur?.version || 0) + 1;
  insert("music_choices", { id: newId("mus"), activation_id: aid, version: v, ...row, created_at: now() });
  return { choice: musicOf(aid) };
});

/** A sound file's waveform: peak levels in 1000 buckets, for picking a fragment. Cached by the file's hash. */
on("GET", "/api/videos/:id/peaks", async ({ params }) => {
  const v = one("SELECT * FROM videos WHERE id=?", params.id);
  if (!v) throw httpError(404, "No such file.");
  const dir = path.join(CACHE, "peaks");
  fs.mkdirSync(dir, { recursive: true });
  const memo = path.join(dir, `${v.sha256}.json`);
  if (fs.existsSync(memo)) return JSON.parse(fs.readFileSync(memo, "utf8"));
  const pcm = await new Promise((res, rej) => execFile("ffmpeg", ["-v", "error", "-i", path.join(VIDEO_DIR, v.file), "-map", "0:a:0", "-ac", "1", "-ar", "4000", "-f", "s16le", "-"],
    { encoding: "buffer", maxBuffer: 1 << 30 }, (e, out) => (e ? rej(httpError(400, "That file's sound can't be read.")) : res(out))));
  const n = Math.floor(pcm.length / 2), N = 1000, per = Math.max(1, Math.floor(n / N));
  const peaks = [];
  for (let i = 0; i < N && i * per < n; i++) {
    let m = 0;
    for (let j = i * per; j < Math.min(n, (i + 1) * per); j++) m = Math.max(m, Math.abs(pcm.readInt16LE(j * 2)));
    peaks.push(Math.round((m / 32768) * 1000) / 1000);
  }
  const out = { seconds: n / 4000, peaks };
  fs.writeFileSync(memo, JSON.stringify(out));
  return out;
});

// the activation page gets the choice with everything else
import { viewExtras } from "./activations.js";
viewExtras.push((aid) => {
  const b = boughtFor(aid);
  return { music: { kinds: MUSIC_KINDS, choice: musicOf(aid), locked: b ? `A video for this film was bought (${b.id}); the music choice is locked${musicOf(aid).kind === "scene" ? ": the music is in the film" : ""}.` : null,
    history: all("SELECT * FROM music_choices WHERE activation_id=? ORDER BY version DESC", aid).map(view),
    songs: all("SELECT id, name, probe, sha256, created_at FROM videos WHERE activation_id=? AND origin='song' AND deleted_at IS NULL ORDER BY created_at DESC", aid).map((s) => ({ ...s, probe: JSON.parse(s.probe || "{}") })) } };
});
