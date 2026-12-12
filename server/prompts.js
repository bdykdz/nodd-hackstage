// The user's own prompt texts from docs/craft/avatars.md, kept word for word.
// Only the [bracketed] parts are filled in; everything else is the user's exact wording.

const end = (s) => { s = String(s || "").trim(); return !s ? s : /[.!?"”)]$/.test(s) ? s : `${s}.`; };

/**
 * The sheet prompt ("Prompt, exactly:" in the craft note).
 * f = { noun: "man"|"woman"|…, his: "his"|"her"|…, him: "him"|"her"|…, footwear: "shoes"|"boots"|…,
 *       fromFace: bool, faceFeatures, hairPaintMarks, who }
 */
export function sheetPrompt(f) {
  const p1 = `Horizontal 3:2 character reference sheet on one plain, even, mid-grey background with no dividing lines, soft flat overcast light. Three views of the SAME ${f.noun}, left to right: (1) a large head-and-shoulders view, head turned about thirty degrees, both eyes visible; (2) ${f.his} whole figure from the front, ${f.footwear} included, head bowed so that the hair falls forward and hides the face; (3) ${f.his} whole figure from behind. The face is readable only in view 1. Both whole figures are complete inside the picture, with space around them.`
    + (f.fromFace ? ` The ${f.noun} in the reference picture: keep ${f.his} face, ${String(f.faceFeatures).trim()}, and exactly ${String(f.hairPaintMarks).trim().replace(/\.$/, "")}.` : "");
  const p2 = String(f.who || "").trim();
  const p3 = `A real photograph from a feature-film costume fitting: natural skin, natural cloth, clean smooth tones, no oversharpening. Do not beautify ${f.him} or make ${f.him} more symmetrical or younger. No text, no logo.`;
  return [p1, p2, p3].join("\n\n");
}

/**
 * The edit prompt shape ("Prompt shape, exactly:").
 * e = { sheet: bool, keep, changes: [1..3 strings], closeUp: bool, nowhere }
 */
export function editPrompt(e) {
  const changes = (e.changes || []).map((c) => String(c || "").trim()).filter(Boolean);
  const head = e.sheet ? "Edit this character sheet." : "Edit this picture.";
  const keep = `Keep everything exactly as it is: ${String(e.keep || "").trim().replace(/\.$/, "")}.`;
  let change;
  if (e.closeUp) change = `Change only the large head-and-shoulders view on the left: ${end(changes.join("; "))}`;
  else if (changes.length === 1) change = `Change only one thing: ${end(changes[0])}`;
  else change = `Change only ${changes.length === 2 ? "two" : "three"} things: ${changes.map((c, i) => `${i + 1}. ${end(c)}`).join(" ")}`;
  return [head, keep, change, e.nowhere ? end(e.nowhere) : ""].filter(Boolean).join(" ");
}

export const DEFAULT_KEEP = "faces, clothes, hair, background, layout, everything else visible";

/** The message to an agent CLI that owns an image tool (craft note, "Codex as the image tool"). */
export function imageToolMessage(prompt, today) {
  return `Today's date is ${today}.\nUse your built-in image generation tool exactly once, with this prompt, verbatim: ${prompt}`;
}
