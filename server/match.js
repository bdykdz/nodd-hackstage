// 3.06–3.09 Finding creators: which creators on the roster may take this brief, and how well each fits.
// Eligibility is the creators' own rules (plain checks, then Claude reading banned topics and exclusivities for meaning,
// as the brief's rule check does). Ranking and the reasons are Claude's, from what Nodd knows about each creator only.
import { all, one } from "./db.js";
import { registerHandler, setLive } from "./jobs.js";
import { askJSON } from "./claude.js";
import { brandText, briefText, latestBrief } from "./activations.js";
import { T } from "./i18n.js";
import { consentsOf, loadTalent, readiness, talentContext } from "./talents.js";
import { isPast, untilText } from "./dates.js";
const raw = (text) => T("raw", { text: String(text || "").replace(/\.$/, "") }); // words Claude wrote, already in the user's language

const norm = (s) => String(s || "").toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/[^a-z0-9]+/g, " ").trim();
const first = (name) => String(name || "").split(" ")[0];

/** The step list the page shows while matching runs (kept in memory with the job). */
function stepper(jobId) {
  const steps = [];
  return {
    steps,
    done(t) { steps.push({ ...t, state: "done" }); setLive(jobId, [...steps]); },
    now(t, next = []) { setLive(jobId, [...steps, { ...t, state: "now" }, ...next.map((x) => ({ ...x, state: "todo" }))]); },
  };
}

registerHandler("match_creators", async ({ activationId, lang = "English" }, job) => {
  const a = one("SELECT * FROM activations WHERE id=?", activationId);
  const b = latestBrief(activationId);
  if (!a || !b) throw new Error("This campaign has no brief.");
  const brand = JSON.parse(b.brand_snapshot), read = b.read ? JSON.parse(b.read) : {}, aud = a.audience ? JSON.parse(a.audience) : null;
  const S = stepper(job.id);
  S.done(T("m.read", { product: read.product || brand.name, category: read.category || "", age: aud?.age || "", country: aud?.country || "" }));

  const roster = all("SELECT id FROM talents WHERE withdrawn_at IS NULL ORDER BY name").map((r) => loadTalent(r.id));
  const notReady = roster.filter((t) => !readiness(t).usable), ready = roster.filter((t) => readiness(t).usable);
  S.now(T("m.checking", { n: ready.length }), [T("m.rankingAll", { brand: brand.name }), T("m.explaining")]);

  // Their own rules: plain stops first, then the model reads banned topics and exclusivities for meaning.
  const why = new Map(), possible = new Map();
  for (const t of ready) { // the plain stops, as the brief's rule check has them: a banned brand, an exclusivity in the same category
    for (const x of all("SELECT * FROM banned WHERE talent_id=? AND kind='brand' AND deleted_at IS NULL", t.id))
      if (!why.has(t.id) && norm(x.text) && (norm(brand.name).includes(norm(x.text)) || norm(x.text).includes(norm(brand.name)))) why.set(t.id, T("why.bannedBrand", { brand: x.text }));
    for (const e of all("SELECT * FROM exclusivities WHERE talent_id=? AND deleted_at IS NULL", t.id))
      if (!why.has(t.id) && !isPast(e.until) && !(e.brand && norm(e.brand) === norm(brand.name)) && e.category && brand.category && norm(e.category) === norm(brand.category))
        why.set(t.id, T("why.exclusive", { brand: e.brand || "", category: e.category, until: e.until || "" }));
  }
  const items = [];
  for (const t of ready.filter((t) => !why.has(t.id))) {
    for (const x of all("SELECT * FROM banned WHERE talent_id=? AND deleted_at IS NULL", t.id)) items.push({ t, kind: x.kind === "brand" ? "banned brand" : "banned topic", rule: x.text });
    for (const e of all("SELECT * FROM exclusivities WHERE talent_id=? AND deleted_at IS NULL", t.id)) {
      if (isPast(e.until) || (e.brand && norm(e.brand) === norm(brand.name))) continue;
      items.push({ t, kind: "exclusivity", rule: `${[e.brand, e.category].filter(Boolean).join(" / ")}, ${untilText(e.until)}` });
    }
  }
  if (items.length) {
    const { data } = await askJSON({
      purpose: "match rules", jobId: job.id, activationId, effort: "medium",
      schema: { type: "object", additionalProperties: false, required: ["findings"], properties: { findings: { type: "array", items: { type: "object", additionalProperties: false,
        required: ["index", "verdict", "why"], properties: { index: { type: "integer" }, verdict: { type: "string", enum: ["conflict", "possible", "none"] }, why: { type: "string" } } } } } },
      system: [
        "You check whether creators' own rules allow a brand's brief. You do not judge the brief.",
        "For each numbered rule say: conflict (the brief or the brand clearly falls under it), possible (it might; the agency should look), or none.",
        `why: one short plain sentence an agency reads, about the creator in the third person (e.g. "exclusive with another drinks brand until March"), in ${lang}.`,
      ].join("\n"),
      content: [{ type: "text", text: `${brandText(brand)}\n\n${briefText(b)}\n\nRULES:\n${items.map((x, i) => `${i}. [${x.t.name}] ${x.kind}: ${x.rule}`).join("\n")}` }],
    });
    for (const f of data.findings) {
      const it = items[f.index];
      if (!it || f.verdict === "none") continue;
      if (f.verdict === "conflict" && !why.has(it.t.id)) why.set(it.t.id, raw(f.why));
      if (f.verdict === "possible") possible.set(it.t.id, [...(possible.get(it.t.id) || []), String(f.why).replace(/\.$/, "")]);
    }
  }
  S.done(T("m.checked", { n: ready.length }));
  const leftOut = ready.filter((t) => why.has(t.id)).map((t) => ({ id: t.id, name: t.name, handle: t.handle || null, photo: t.avatar_image_id ? `/media/${t.avatar_image_id}` : null, why: why.get(t.id) }));
  for (const l of leftOut) S.done(T("m.leftOut", { name: l.name, why: l.why }));
  const eligible = ready.filter((t) => !why.has(t.id));

  let ranked = [];
  if (eligible.length) {
    S.now(T("m.ranking", { n: eligible.length, brand: brand.name }), [T("m.explaining")]);
    const past = (t) => one("SELECT COUNT(*) n FROM activations x JOIN activation_talents y ON y.activation_id=x.id WHERE y.talent_id=? AND x.brand_id=? AND x.id<>?", t.id, brand.id, a.id).n;
    const { data } = await askJSON({
      purpose: "match rank", jobId: job.id, activationId, effort: "medium",
      schema: { type: "object", additionalProperties: false, required: ["creators"], properties: { creators: { type: "array", items: { type: "object", additionalProperties: false,
        required: ["index", "score", "line", "why", "hooks", "formats", "tone"], properties: {
          index: { type: "integer" }, score: { type: "integer" }, line: { type: "string" }, why: { type: "array", items: { type: "string" } },
          hooks: { type: "string" }, formats: { type: "string" }, tone: { type: "string" } } } } } },
      system: [
        "An agency wants to know which of its creators fits a brand's brief best. All of them are allowed to take it.",
        "Judge the fit by audience, style and past results with this brand, from what is written about each creator below and nothing else.",
        "Never invent numbers, audience figures, views or results you weren't given. If something isn't known, don't claim it.",
        "score: your judgment of the fit, 0 to 100. line: what they make, in a few words (e.g. \"Lifestyle and food\").",
        "why: up to 3 short reasons an agency reads, each from the facts given. hooks, formats, tone: one to three words each, from their DNA; empty when not known.",
        `Write line, why, hooks, formats and tone in ${lang}.`,
      ].join("\n"),
      content: [{ type: "text", text: [
        brandText(brand), "", briefText(b), "", `Audience wanted: ${aud ? `${aud.country}, ${aud.age}, ${aud.gender}` : "not given"}.`, `Placement: ${read.placement || "not given"}.`, "",
        "CREATORS:", ...eligible.map((t, i) => `--- ${i} ---\n${talentContext(t)}\nCampaigns with ${brand.name} before: ${past(t)}.`),
      ].join("\n") }],
    });
    ranked = data.creators.filter((c) => eligible[c.index]).map((c) => ({ ...c, t: eligible[c.index] }));
    for (const t of eligible) if (!ranked.some((r) => r.t.id === t.id)) ranked.push({ t, score: 0, line: "", why: [], hooks: "", formats: "", tone: "" });
    ranked.sort((x, y) => y.score - x.score);
    S.done(T("m.ranked", { n: eligible.length, brand: brand.name }));
  }
  S.done(T("m.explained"));

  const named = a.named_talent_id ? roster.find((t) => t.id === a.named_talent_id) || loadTalent(a.named_talent_id) : null;
  const shortlist = ranked.map((r) => ({
    id: r.t.id, name: r.t.name, handle: r.t.handle || null, photo: r.t.avatar_image_id ? `/media/${r.t.avatar_image_id}` : null,
    score: Math.max(0, Math.min(100, r.score)), line: r.line, why: r.why.slice(0, 3),
    tags: [["hooks", r.hooks], ["formats", r.formats], ["tone", r.tone]].filter(([, v]) => v).map(([k, v]) => ({ k, v })),
    allow: allowList(r.t, brand), possible: possible.get(r.t.id) || [], named: r.t.id === named?.id,
  }));
  const groups = new Map();
  for (const l of leftOut) { const k = JSON.stringify(l.why); groups.set(k, [...(groups.get(k) || []), l.name]); }
  if (notReady.length) groups.set(JSON.stringify(T("why.setup")), notReady.map((t) => t.name));
  return {
    brand: brand.name, checked: roster.length, shortlist,
    leftOut, notReady: notReady.map((t) => ({ id: t.id, name: t.name })),
    named: named ? { id: named.id, name: named.name, eligible: shortlist.some((s) => s.id === named.id),
      why: why.get(named.id) || (notReady.some((t) => t.id === named.id) ? T("why.setup") : null) } : null,
    reasons: [...groups].map(([why, names]) => ({ why: JSON.parse(why), names })),
    help: notReady.map((t) => ({ ...T("help.wait", { name: t.name }), fits: 1 })),
  };
});

/** "Her rules allow this brief": what Nodd checked, from the creator's own records. */
function allowList(t, brand) {
  const out = [];
  const banned = all("SELECT kind, text FROM banned WHERE talent_id=? AND deleted_at IS NULL", t.id);
  out.push(banned.length ? T("allow.notRefused", { what: brand.category || brand.name, name: first(t.name) }) : T("allow.noRefused", { name: first(t.name) }));
  if (t.origin === "real") {
    const c = consentsOf(t.id).filter((x) => x.active).at(-1);
    if (c) out.push(T("allow.consent", { until: c.until || "" }));
  } else if (t.origin === "synthetic") out.push(T("allow.synthetic"));
  const ex = all("SELECT * FROM exclusivities WHERE talent_id=? AND deleted_at IS NULL", t.id).filter((e) => !isPast(e.until));
  out.push(T(ex.length ? "allow.noCovering" : "allow.noExclusivity"));
  out.push(T("allow.twinReady"));
  return out;
}
