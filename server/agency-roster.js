// The roster (2.01–2.03): the agency's creators as the agency keeps them, and each creator's page with the style profile
// the agency checks (the six rows, decided 2026-12-12). Audience and followers come later, with the TikTok package (on hold);
// until then they're "not known yet". Adding a creator and the invite (2.04–2.07) aren't here yet.
//
// The style profile is checked here: a line Nodd proposed is kept, changed or removed by the agency, and the agency can add
// its own. A changed line is a new line in its place (the old one is kept, marked removed): nothing is overwritten.
import { all, insert, newId, now, one, update } from "./db.js";
import { E } from "./i18n.js";
import { SECTIONS, consentsOf, loadTalent, readiness, facePhoto } from "./talents.js";

const photo = facePhoto;
const pastOf = (t) => all(`SELECT a.id, a.title, b.name brand FROM activation_talents x JOIN activations a ON a.id=x.activation_id
  LEFT JOIN brands b ON b.id=a.brand_id WHERE x.talent_id=? ORDER BY a.created_at DESC`, t.id);

function rowOf(t) {
  const r = readiness(t);
  return { id: t.id, name: t.name || "", handle: t.handle || null, photo: photo(t), twin: t.avatar_image_id ? `/media/${t.avatar_image_id}` : null, niches: t.category || null, audience: null, followers: null,
    brands: [...new Set(pastOf(t).map((a) => a.brand).filter(Boolean))], ready: r.usable };
}

function creatorView(t) {
  const r = readiness(t);
  const lines = all("SELECT id, section, text, status, source FROM dna WHERE talent_id=? AND deleted_at IS NULL ORDER BY created_at", t.id).filter((l) => SECTIONS[l.section]);
  const style = Object.keys(SECTIONS).map((k) => ({ key: k, lines: lines.filter((l) => l.section === k).map(({ id, text, status, source }) => ({ id, text, proposed: status !== "confirmed", by: source === "me" ? "you" : "nodd" })) }));
  const consent = t.origin === "real" ? consentsOf(t.id).filter((c) => c.active).map((c) => c.until).sort().at(-1) || null : null;
  return {
    ...rowOf(t), joined: t.created_at, origin: t.origin || null,
    style, proposed: lines.filter((l) => l.status !== "confirmed").length,
    rules: {
      refused: all("SELECT kind, text FROM banned WHERE talent_id=? AND deleted_at IS NULL ORDER BY created_at", t.id).map((b) => b.text),
      exclusive: all("SELECT brand, category, until FROM exclusivities WHERE talent_id=? AND deleted_at IS NULL ORDER BY created_at", t.id),
      until: consent, synthetic: t.origin === "synthetic",
    },
    setup: [ // what makes a creator Ready, in order (the creator's own steps come with the creator app)
      { k: "setup.roster", done: true },
      { k: "setup.style", done: r.dna.ok },
      { k: "setup.twin", done: r.avatar.ok },
      { k: "setup.rules", done: r.rules.ok && !r.blocked.length },
    ],
    past: pastOf(t).map((a) => ({ id: a.id, brand: a.brand || "", title: a.title || "" })),
  };
}

const lineOf = (id) => {
  const l = one("SELECT * FROM dna WHERE id=? AND deleted_at IS NULL", id);
  if (!l || !SECTIONS[l.section]) throw E(404, "err.noLine", {}, "That line isn't in the profile.");
  return l;
};
const text600 = (s) => {
  const x = String(s ?? "").trim().slice(0, 600);
  if (!x) throw E(400, "err.emptyLine", {}, "Write the line first.");
  return x;
};

/** /roster…: returns the answer, or undefined when the path isn't the roster's. */
export function rosterApi(M, p, body) {
  if (M === "GET" && p === "/roster") {
    const list = all("SELECT * FROM talents WHERE withdrawn_at IS NULL ORDER BY name").map(rowOf);
    return { creators: list, ready: list.filter((c) => c.ready).length };
  }
  const m = p.match(/^\/roster\/([\w-]+)(\/.*)?$/);
  if (!m) return undefined;
  const t = one("SELECT * FROM talents WHERE id=? AND withdrawn_at IS NULL", m[1]);
  if (!t) throw E(404, "err.noCreator", {}, "That creator isn't on your roster.");
  const rest = m[2] || "";
  if (M === "GET" && !rest) return creatorView(loadTalent(t.id));
  if (M === "POST" && rest === "/style") { // the agency's own line
    if (!SECTIONS[body?.section]) throw E(400, "err.noLine", {}, "That line isn't in the profile.");
    insert("dna", { id: newId("dna"), talent_id: t.id, section: body.section, text: text600(body.text), status: "confirmed", source: "me", created_at: now(), updated_at: now() });
  } else if (M === "POST" && rest === "/style/keep-all") { // "Looks right": every proposed line is kept as it is
    for (const l of all("SELECT * FROM dna WHERE talent_id=? AND deleted_at IS NULL AND status!='confirmed'", t.id)) if (SECTIONS[l.section]) update("dna", l.id, { status: "confirmed", updated_at: now() });
  } else {
    const lm = rest.match(/^\/style\/([\w-]+)(\/keep)?$/);
    if (!lm) return undefined;
    const l = lineOf(lm[1]);
    if (l.talent_id !== t.id) throw E(404, "err.noLine", {}, "That line isn't in the profile.");
    if (M === "POST" && lm[2]) update("dna", l.id, { status: "confirmed", updated_at: now() });
    else if (M === "PUT" && !lm[2]) { // changed: a new confirmed line in its place, the old one kept as removed
      const text = text600(body?.text);
      if (text !== l.text) {
        insert("dna", { id: newId("dna"), talent_id: t.id, section: l.section, text, status: "confirmed", source: l.source === "me" ? "me" : "model+me", created_at: l.created_at, updated_at: now() });
        update("dna", l.id, { deleted_at: now() });
      } else update("dna", l.id, { status: "confirmed", updated_at: now() });
    } else if (M === "DELETE" && !lm[2]) update("dna", l.id, { deleted_at: now() });
    else return undefined;
  }
  update("talents", t.id, { updated_at: now() });
  return creatorView(loadTalent(t.id));
}
