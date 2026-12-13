// Talent domain: readiness, consent gates, and the dated context every model call receives.
import { all, one } from "./db.js";
import { checkImage, httpError } from "./media.js";
import { isPast, today, untilText } from "./dates.js";

// The style profile (decided 2026-12-12, from the agency design 2.02/2.06): six rows the agency sees and checks, and that
// every script is written from. They replace the four earlier lists (think, look, sound, move), whose lines stay stored
// (nothing is deleted) but are no longer shown, counted or passed on.
export const SECTIONS = {
  hooks: "Usual hooks (how their videos open)",
  formats: "Formats (the kinds of video they make)",
  tone: "Tone (how they come across)",
  pacing: "Pacing (cuts, length, rhythm)",
  phrases: "Recurring phrases (what they say again and again)",
  likes: "What their audience likes (what gets a response)",
};
export const OLD_SECTIONS = { think: "How they think", look: "How they look", sound: "How they sound", move: "How they move" };
export const sectionLabel = (s) => (SECTIONS[s] || OLD_SECTIONS[s] || s).split(" (")[0];
export const PROVIDERS = {
  anthropic: "Anthropic (Claude: reads pictures, writes text)",
  openai: "OpenAI (Codex / ChatGPT image generation)",
  google: "Google (Nano Banana image generation through agy)",
  openrouter: "OpenRouter (video models)",
  higgsfield: "Higgsfield (Seedance video)",
  elevenlabs: "ElevenLabs (voice)",
};
// Ticked by default on a new consent record (the user's decision, 2026-12-12): Claude, Codex and Higgsfield. Still a record
// of what the person agreed to: untick what they didn't; Google (Nano Banana) and ElevenLabs are added when they agree to them.
export const DEFAULT_CONSENT_PROVIDERS = ["anthropic", "openai", "higgsfield"];
export const CONSENT_LEVELS = {
  1: "Ideas and scripts only — no generated picture or voice",
  2: "Clips, each one approved by the talent",
  3: "Formats approved once may go out without asking each time",
};

export function loadTalent(id) {
  const t = one("SELECT * FROM talents WHERE id=?", id);
  if (!t) throw httpError(404, "No such talent.");
  return t;
}

/** The creator's face for lists: their profile photo if they have one, else the twin's picture. */
export const facePhoto = (t) => { const id = t.profile_image_id || t.avatar_image_id; return id ? `/media/${id}` : null; };

export function consentsOf(id) {
  return all("SELECT * FROM consents WHERE talent_id=? ORDER BY created_at", id).map((c) => ({
    ...c,
    providers: JSON.parse(c.providers || "[]"),
    active: !c.revoked_at && !isPast(c.until),
    ended: isPast(c.until),
  }));
}

/** Why this talent is blocked before anything else (real talent without rights/consent). null = not blocked. */
export function gate(t) {
  if (t.origin === "real") {
    if (!t.rights_held) return "Real talent: tick “I hold the image rights” first.";
    const cs = consentsOf(t.id);
    if (!cs.length) return "Real talent: add a written consent record first.";
    if (!cs.some((c) => c.active)) {
      const last = cs[cs.length - 1];
      return last.revoked_at ? "Real talent: consent was revoked." : `Real talent: consent ENDED on ${last.until}.`;
    }
  }
  return null;
}

export function assertUnlocked(t) {
  const g = gate(t);
  if (g) throw httpError(403, g);
}
export function assertOrigin(t) {
  if (!t.origin) throw httpError(403, "Say first (in Who) whether this talent is real or synthetic.");
}

/** May a picture of this talent be shown to this provider? Checked before every model call that carries a picture. */
export function assertPictureAllowed(t, provider) {
  assertOrigin(t);
  if (t.origin === "synthetic") return;
  assertUnlocked(t);
  const ok = consentsOf(t.id).some((c) => c.active && c.providers.includes(provider));
  if (!ok) throw httpError(403, `No active consent covers sending ${t.name || "this talent"}'s picture to ${PROVIDERS[provider] || provider}.`);
}

export function readiness(t) {
  const blocked = [];
  if (t.withdrawn_at) blocked.push(`Withdrawn${t.withdrawn_reason ? `: ${t.withdrawn_reason}` : ""}.`);
  if (!t.origin) blocked.push("Not yet marked real or synthetic.");
  const g = gate(t);
  if (g) blocked.push(g);

  // Avatar: a chosen picture whose hash still matches. Voice can come later.
  let avatar = { ok: false, why: "No picture chosen yet." };
  if (t.avatar_image_id) {
    const img = one("SELECT * FROM images WHERE id=?", t.avatar_image_id);
    const c = img ? checkImage(img) : { ok: false, reason: "chosen picture is missing" };
    avatar = c.ok ? { ok: true, why: "Picture chosen · voice later" } : { ok: false, why: `Chosen ${c.reason}.` };
  }

  // DNA: at least one confirmed line in each of the four lists.
  const lines = all("SELECT section, status FROM dna WHERE talent_id=? AND deleted_at IS NULL", t.id).filter((l) => SECTIONS[l.section]);
  const missing = Object.keys(SECTIONS).filter((s) => !lines.some((l) => l.section === s && l.status === "confirmed"));
  const pending = lines.filter((l) => l.status === "proposed").length;
  const dna = missing.length
    ? { ok: false, why: `No confirmed line yet for: ${missing.map((s) => SECTIONS[s].split(" (")[0].toLowerCase()).join(", ")}.${pending ? ` ${pending} proposed line(s) wait for you.` : ""}` }
    : { ok: true, why: pending ? `${pending} proposed line(s) still wait for you.` : "Four lists confirmed." };

  // Rules: a consent level and a named approver.
  const rm = [];
  if (!t.consent_level) rm.push("consent level");
  if (!t.approver) rm.push(t.origin === "synthetic" ? "approver on our team" : "who approves clips");
  // a creator who finished setup in the creator app (their consent held there, their rules set, "Finish setup") is in place:
  // they approve their own scripts and videos in the app, so no level or approver from the agency is needed
  const inApp = t.setup_done_at && consentsOf(t.id).some((c) => c.method === "hold" && c.active);
  const rules = inApp ? { ok: true, why: "Set by the creator in the app · they approve their scripts and videos" }
    : rm.length ? { ok: false, why: `Missing ${rm.join(" and ")}.` } : { ok: true, why: `Level ${t.consent_level} · approved by ${t.approver}` };

  const usable = !blocked.length && avatar.ok && dna.ok && rules.ok;
  return { usable, blocked, avatar, dna, rules };
}

/** Plain-text context about a talent, with today's date and every past date marked as ENDED. */
export function talentContext(t, { withDna = true } = {}) {
  const L = [];
  L.push(`Today's date: ${today()}.`);
  L.push(`Talent: ${t.name || "(unnamed)"}${t.handle ? ` (${t.handle})` : ""} — ${t.kind || "kind not set"}${t.category ? `, ${t.category}` : ""}.`);
  if (t.origin === "synthetic") L.push(`Synthetic: an invented person, not a real human being. ${t.invented_note || ""}`.trim());
  if (t.origin === "real") L.push("Real person, used with written consent.");
  if (t.life) L.push(`\nTheir life, as written:\n${t.life}`);
  if (withDna) {
    const lines = all("SELECT * FROM dna WHERE talent_id=? AND deleted_at IS NULL AND status='confirmed' ORDER BY created_at", t.id);
    if (lines.length) {
      L.push("\nConfirmed DNA:");
      for (const [k, label] of Object.entries(SECTIONS)) {
        const ls = lines.filter((l) => l.section === k);
        if (ls.length) L.push(`${label}:\n${ls.map((l) => `- ${l.text}`).join("\n")}`);
      }
    }
  }
  const banned = all("SELECT * FROM banned WHERE talent_id=? AND deleted_at IS NULL", t.id);
  if (banned.length) L.push(`\nBanned: ${banned.map((b) => `${b.kind} “${b.text}”`).join("; ")}.`);
  const ex = all("SELECT * FROM exclusivities WHERE talent_id=? AND deleted_at IS NULL", t.id);
  if (ex.length) L.push(`Exclusivities:\n${ex.map((e) => `- ${[e.brand, e.category].filter(Boolean).join(" / ")}: ${untilText(e.until)}`).join("\n")}`);
  if (t.origin === "real") {
    L.push(`Consent records:\n${consentsOf(t.id).map((c) => `- ${c.granted_by}, for ${c.purpose}, providers ${c.providers.join(", ")}: ${c.revoked_at ? "REVOKED" : untilText(c.until)}`).join("\n")}`);
  }
  return L.join("\n");
}
