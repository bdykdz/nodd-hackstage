// Voices for the characters of a film who aren't licensed talents (the owner, 2026-12-13: "read them with ElevenLabs, but
// look for something in context, like a grandmother voice, and set a rule somehow"). The rule: a character who isn't a
// talent is voiced with a library voice Nodd picks to fit the character; the pick is recorded and reused.
//  - The choice is the model's (claude-opus-5-5, one short call per film for the characters not yet cast), from the
//    script and the director's prompt, among the account's non-cloned voices and the ElevenLabs library's Romanian
//    voices (labels and descriptions), with one line why. No mapping in the software.
//  - Never a talent's voice (every voice in talent_voices is left out, and checked again), never a clone, never a new clone.
//  - Recorded per campaign and character (character_voices): a later version of the same film (a new run, "Redo the
//    voices") reuses it, so the grandmother doesn't change voice.
//  - A library voice is added to the account once (free, one voice slot), then read with eleven_v4 like a talent's lines.
import { db, insert, newId, now, one } from "./db.js";
import { askJSON } from "./claude.js";
import { addLibraryVoice, castCandidates, talentVoiceIds } from "./voice.js";
import { norm } from "./review-numbers.js";

db.exec(`CREATE TABLE IF NOT EXISTS character_voices(  -- the voice Nodd picked for a character who isn't a talent; the latest per campaign and character counts
  id TEXT PRIMARY KEY, activation_id TEXT NOT NULL, who_key TEXT NOT NULL, who TEXT NOT NULL, mode TEXT NOT NULL, voice_id TEXT, voice_name TEXT,
  source TEXT, library_id TEXT, on_screen INTEGER, why TEXT, status TEXT NOT NULL, error TEXT, run_id TEXT, created_at TEXT NOT NULL);`);

/** A character's name as written in the script, without the note in brackets: "BUNICA (only her voice…)" → "bunica". */
export const whoKey = (who) => norm(String(who || "").split(/[(\[]/)[0], true) || norm(who, true);
export const castOf = (aid, who, mode) => one("SELECT * FROM character_voices WHERE activation_id=? AND who_key=? AND mode=? AND status='done' ORDER BY created_at DESC, rowid DESC LIMIT 1", aid, whoKey(who), mode) || null;

const CAST_SYSTEM = `You cast voices for the characters of a short film who are not the film's licensed talent. Their lines will be read in Romanian by ElevenLabs (model eleven_v4) and laid on the film.
For each character you are given, pick the one voice from the list that best fits who they are and how their lines are heard in this film: age, gender, role, the way the line is delivered (for example small and far away through a phone speaker), and the film's tone. A voice verified for Romanian with eleven_v4 is safest; a voice whose own language is Romanian is next; avoid voices that would read Romanian with a foreign accent unless the character has one.
Also say whether the character is seen speaking on screen (their mouth visible while they speak) or only heard (off screen, through a phone, a voice-over).
Give one short line why, in English, for each pick.`;
const CAST_SCHEMA = { type: "object", additionalProperties: false, required: ["characters"], properties: { characters: { type: "array", items: { type: "object", additionalProperties: false, required: ["who", "voice", "on_screen", "why"],
  properties: { who: { type: "string" }, voice: { type: "integer" }, on_screen: { type: "boolean" }, why: { type: "string" } } } } } };

const describe = (v, i) => `${i + 1}. “${v.name}” (${v.source === "library" ? "ElevenLabs library" : "in the account"}): ${[v.gender, v.age && String(v.age).replace("_", " "), v.accent && `accent ${v.accent}`, v.descriptive, v.use_case && String(v.use_case).replace(/_/g, " ")].filter(Boolean).join(", ")}; language ${v.language || "?"}${v.v4_ro ? "; verified for Romanian with eleven_v4" : v.languages.includes("ro") ? "; verified for Romanian" : ""}${v.description ? `. ${v.description}` : ""}`;

/**
 * The voices of a film's characters who aren't talents: the ones recorded for this campaign are reused; the rest are
 * picked in one call and recorded. Returns {[who]: {voice_id, voice_name, why, on_screen, reused} | {error}}.
 */
export async function castVoices({ activationId, characters, script, prompts, mode, runId = null, jobId = null }) {
  const out = {}, todo = [];
  for (const who of characters) { const c = castOf(activationId, who, mode); if (c) out[who] = { voice_id: c.voice_id, voice_name: c.voice_name, why: c.why, on_screen: !!c.on_screen, source: c.source, reused: true }; else todo.push(who); }
  if (!todo.length) return out;
  let cands;
  try { cands = await castCandidates(mode); } catch (e) { for (const w of todo) out[w] = { error: `the voices couldn't be read: ${e.message}` }; return out; }
  if (!cands.length) { for (const w of todo) out[w] = { error: "no voice to choose from (the account has only clones)" }; return out; }
  let picks;
  try {
    const res = await askJSON({ system: CAST_SYSTEM, schema: CAST_SCHEMA, purpose: "voice cast", activationId, jobId, effort: "low",
      content: [{ type: "text", text: `THE FILM, as the director wrote it for the video model:\n\n${prompts.join("\n\n---\n\n")}\n\n---\n\nTHE SCRIPT (who says what, in order):\n${script.map((x) => `- ${x.who}: «${x.line}»`).join("\n")}\n\n---\n\nTHE CHARACTERS TO CAST (not licensed talents):\n${todo.map((w) => `- ${w}`).join("\n")}\n\n---\n\nTHE VOICES (answer with the number):\n${cands.map(describe).join("\n")}` }],
      fake: () => ({ characters: todo.map((who) => { const i = Math.max(0, cands.findIndex((v) => v.gender === "female" && v.age === "old")); return { who, voice: i + 1, on_screen: false, why: "(test) the first old female voice" }; }) }) }); // the smoke test only (NODD_FAKE_CLAUDE)
    picks = res.data.characters || [];
  } catch (e) { for (const w of todo) out[w] = { error: `the voice couldn't be picked: ${e.message}` }; return out; }
  const mine = talentVoiceIds();
  for (const who of todo) {
    const p = picks.find((x) => whoKey(x.who) === whoKey(who));
    const v = p && cands[p.voice - 1];
    const row = { id: newId("chv"), activation_id: activationId, who_key: whoKey(who), who, mode, run_id: runId, created_at: now(), why: p?.why ? String(p.why).slice(0, 300) : null, on_screen: p?.on_screen ? 1 : 0 };
    if (!v || mine.has(v.id)) { insert("character_voices", { ...row, status: "failed", error: !v ? "the pick named no voice on the list" : "the pick was a talent's voice (refused)" }); out[who] = { error: !v ? "the pick named no voice on the list" : "the pick was a talent's voice (refused)" }; continue; }
    let id = v.id;
    if (v.source === "library") {
      try { id = await addLibraryVoice(mode, v, `Nodd · ${String(who).split(/[(\[]/)[0].trim()} · ${v.name}`); }
      catch (e) { insert("character_voices", { ...row, voice_name: v.name, source: "library", library_id: v.id, status: "failed", error: e.message.slice(0, 300) }); out[who] = { error: e.message }; continue; }
    }
    insert("character_voices", { ...row, voice_id: id, voice_name: v.name, source: v.source, library_id: v.source === "library" ? v.id : null, status: "done" });
    out[who] = { voice_id: id, voice_name: v.name, why: row.why, on_screen: !!row.on_screen, source: v.source, reused: false };
  }
  return out;
}
