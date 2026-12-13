// Nodd — talents. Plain ES module, no build step.
const $app = document.getElementById("app");
let META = null;
let view = { route: "roster" };
let data = null;            // current page data
let pollTimer = null;
const drafts = {};          // text the user is typing, keyed by data-key (survives re-renders)
const ui = {};              // small UI flags (open editors, selected refs)

// ---------- helpers ----------
function h(tag, attrs = {}, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v == null || v === false) continue;
    if (k === "class") el.className = v;
    else if (k.startsWith("on")) el.addEventListener(k.slice(2), v);
    else if (k === "html") el.innerHTML = v;
    else if (k === "value") el.value = v;
    else if (k === "checked") el.checked = !!v;
    else el.setAttribute(k, v === true ? "" : v);
  }
  for (const k of kids.flat(Infinity)) if (k != null && k !== false) el.append(k instanceof Node ? k : String(k));
  return el;
}
async function api(method, path, body) {
  const r = await fetch(path, { method, headers: body ? { "content-type": "application/json" } : {}, body: body ? JSON.stringify(body) : undefined });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j.error || `HTTP ${r.status}`);
  return j;
}
function toast(msg, err = false) {
  const t = h("div", { class: `toast${err ? " err" : ""}` }, msg);
  document.getElementById("toasts").append(t);
  setTimeout(() => t.remove(), err ? 7000 : 3500);
}
async function act(fn, ok) {
  try { const r = await fn(); if (ok) toast(ok); await refresh(); return r; }
  catch (e) { toast(e.message, true); }
}
/** A text input/textarea bound to drafts[key]; initial value used until the user types. */
function field(key, initial, { area = false, placeholder = "", rows, type } = {}) {
  const value = key in drafts ? drafts[key] : (initial ?? "");
  const attrs = { "data-key": key, placeholder, value, oninput: (e) => { drafts[key] = e.target.value; } };
  if (area) return h("textarea", { ...attrs, rows: rows || 4 });
  return h("input", { ...attrs, type: type || "text" });
}
const val = (key, initial = "") => (key in drafts ? drafts[key] : initial);
const clear = (...keys) => keys.forEach((k) => delete drafts[k]);
const fmtTime = (iso) => new Date(iso).toLocaleString("en-GB", { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" });
const usd = (n) => `$${(n || 0).toFixed(n < 1 ? 3 : 2)}`;
const initials = (n) => (n || "?").split(/\s+/).map((w) => w[0]).slice(0, 2).join("").toUpperCase();
function face(id, name) { return id ? h("img", { src: `/media/${id}`, alt: "" }) : h("span", { class: "initials" }, initials(name)); }
function lightbox(src) {
  const lb = h("div", { class: "lightbox", onclick: () => lb.remove() }, h("img", { src }));
  document.body.append(lb);
}
function ago(iso) {
  const s = Math.max(0, Math.round((Date.now() - new Date(iso).getTime()) / 1000));
  return s < 60 ? `${s}s` : `${Math.floor(s / 60)}m ${s % 60}s`;
}

// ---------- routing ----------
function parseHash() {
  const p = location.hash.replace(/^#\/?/, "").split("/");
  if (p[0] === "t" && p[1]) return { route: "talent", id: p[1], tab: p[2] || "who" };
  if (p[0] === "brands") return { route: "brands" };
  if (p[0] === "clips") return { route: "clips" };
  if (p[0] === "activations" && p[1] === "new") return { route: "newActivation" };
  if (p[0] === "activations") return { route: "activations" };
  if (p[0] === "a" && p[1]) return { route: "activation", id: p[1] };
  return { route: "roster" };
}
window.addEventListener("hashchange", () => { view = parseHash(); data = null; render(); refresh(); });
document.getElementById("new-talent").onclick = async () => {
  try { const t = await api("POST", "/api/talents"); location.hash = `#/t/${t.id}/who`; } catch (e) { toast(e.message, true); }
};

async function refresh() {
  try {
    if (view.route === "roster") data = { talents: await api("GET", "/api/talents") };
    else if (view.route === "brands") data = { brands: await api("GET", "/api/brands") };
    else if (view.route === "clips") { const [d, dirs, imc] = await Promise.all([api("GET", "/api/clips"), api("GET", "/api/clips/director"), api("GET", "/api/image-cards")]); data = { ...d, directors: dirs, imageCards: imc.cards }; api("GET", "/api/clips/account").then((a) => { account = a; render(); }).catch(() => {}); }
    else if (view.route === "activations") data = { activations: await api("GET", "/api/activations") };
    else if (view.route === "newActivation") data = { brands: await api("GET", "/api/brands"), talents: await api("GET", "/api/talents") };
    else if (view.route === "activation") {
      const [a, f, e, v, p, pr, sc] = await Promise.all([api("GET", `/api/activations/${view.id}`), api("GET", `/api/activations/${view.id}/film`), api("GET", `/api/activations/${view.id}/edits`), api("GET", `/api/activations/${view.id}/voice`), api("GET", `/api/activations/${view.id}/pictures`), api("GET", `/api/activations/${view.id}/producer`), api("GET", `/api/activations/${view.id}/scripts`)]);
      data = { ...a, filmData: f, editData: e, voiceData: v, prepData: p, prodData: pr, scriptsData: sc };
      if (!voiceAccount) loadVoiceAccount();
    }
    else { const [t, v] = await Promise.all([api("GET", `/api/talents/${view.id}`), api("GET", `/api/talents/${view.id}/voice`)]); data = { ...t, voiceData: v }; if (view.tab === "rules" && !voiceAccount) loadVoiceAccount(); }
  } catch (e) { data = { error: e.message }; }
  render();
  refreshCost();
  schedulePoll();
}
async function refreshCost() {
  try {
    const c = await api("GET", "/api/costs");
    document.getElementById("cost").textContent = `Claude ≈ ${usd(c.claude.all.usd)} total · ${usd(c.claude.today.usd)} today · ${c.codexPictures} pictures (free)`;
  } catch { /* ignore */ }
}
let account = null; // OpenRouter key usage and credits, read when the Clips page opens
let voiceAccount = null; // ElevenLabs models, voices and the account's count (free reads), read once when a page needs them
function loadVoiceAccount(fresh = false) { voiceAccount ||= { loading: true }; api("GET", `/api/voice/account${fresh ? "?fresh=1" : ""}`).then((a) => { voiceAccount = a; render(); }).catch((e) => { voiceAccount = { error: e.message }; render(); }); }
function schedulePoll() {
  clearTimeout(pollTimer);
  const busy = data?.jobs?.some((j) => j.status === "queued" || j.status === "running")
    || data?.briefs?.[0]?.check_status === "running"
    || [...(data?.real || []), ...(data?.test || []), ...(data?.filmData?.films || []).flatMap((f) => f.cards)].some((c) => ["approved", "submitting", "running"].includes(c.status))
    || data?.filmData?.jobs?.some((j) => j.status === "queued" || j.status === "running")
    || data?.prepData?.jobs?.some((j) => j.status === "queued" || j.status === "running")
    || data?.prodData?.runs?.some((r) => r.status === "running" || r.stop === "price" || r.stop === "video")
    || data?.scriptsData?.run?.status === "running"
    || data?.editData?.jobs?.some((j) => j.status === "queued" || j.status === "running")
    || [...(data?.voiceData?.cards || [])].some((c) => ["approved", "sending"].includes(c.status));
  if (busy) pollTimer = setTimeout(refresh, 2000);
}

// ---------- render ----------
function render() {
  // keep focus & caret across re-renders
  const a = document.activeElement;
  const key = a?.dataset?.key;
  const sel = key && "selectionStart" in a ? [a.selectionStart, a.selectionEnd] : null;
  const scroll = window.scrollY;
  const pages = { roster: renderRoster, talent: renderTalent, brands: renderBrands, activations: renderActivations, newActivation: renderNewActivation, activation: renderActivation, clips: renderClips };
  $app.replaceChildren((pages[view.route] || renderRoster)());
  document.querySelectorAll(".top nav a").forEach((a) => a.classList.toggle("on",
    (a.getAttribute("href") === "#/" && (view.route === "roster" || view.route === "talent")) ||
    (a.getAttribute("href") === "#/activations" && ["activations", "newActivation", "activation"].includes(view.route)) ||
    (a.getAttribute("href") === "#/brands" && view.route === "brands") ||
    (a.getAttribute("href") === "#/clips" && view.route === "clips")));
  if (key) {
    const el = $app.querySelector(`[data-key="${CSS.escape(key)}"]`);
    if (el) { el.focus(); if (sel) try { el.setSelectionRange(...sel); } catch { /* */ } }
  }
  window.scrollTo(0, scroll);
}

function marks(r) {
  return h("div", { class: "marks" },
    ["avatar", "dna", "rules"].map((k) => h("span", { class: `mark ${r[k].ok ? "ok" : "no"}`, title: r[k].why }, `${r[k].ok ? "✓" : "✗"} ${k === "dna" ? "DNA" : k[0].toUpperCase() + k.slice(1)}`)));
}
function originBadge(o) {
  return o ? h("span", { class: `badge ${o}` }, o === "synthetic" ? "Synthetic" : "Real") : h("span", { class: "badge" }, "Real or synthetic?");
}

function renderRoster() {
  if (!data) return h("p", { class: "muted" }, "Loading…");
  if (data.error) return h("p", { class: "gate" }, data.error);
  const ts = data.talents;
  return h("div", {},
    h("div", { class: "roster-head" },
      h("div", {}, h("h1", {}, "Talents"), h("p", { class: "muted" }, `${ts.length} on the roster · ${ts.filter((t) => t.readiness.usable).length} ready to use`)),
      h("div", { class: "spacer" })),
    ts.length ? h("div", { class: "grid" }, ts.map(rosterCard))
      : h("div", { class: "empty panel" }, h("h2", {}, "No talents yet"), h("p", {}, "Start with “New talent”. You can fill in the four parts in any order.")));
}
function rosterCard(t) {
  const r = t.readiness;
  const reasons = [...r.blocked, ...["avatar", "dna", "rules"].filter((k) => !r[k].ok).map((k) => `${k === "dna" ? "DNA" : k[0].toUpperCase() + k.slice(1)}: ${r[k].why}`)];
  return h("a", { class: `tcard${t.withdrawn_at ? " withdrawn" : ""}`, href: `#/t/${t.id}/who` },
    h("div", { class: "thumb" }, face(t.avatar_image_id, t.name)),
    h("div", { class: "tbody" },
      h("div", {}, h("div", { class: "tname" }, t.name || "Untitled talent"),
        h("div", { class: "tmeta" }, [t.handle, t.kind, t.category].filter(Boolean).join(" · ") || "—", " ", originBadge(t.origin))),
      marks(r),
      reasons.length ? h("ul", { class: "why" }, reasons.map((x) => h("li", {}, x))) : null,
      h("div", { class: `status ${r.usable ? "ok" : "no"}` }, r.usable ? "Ready to use" : t.withdrawn_at ? "Withdrawn — kept for history" : "Can’t be used yet")));
}

// ---------- talent page ----------
const TABS = [["who", "Who"], ["avatar", "Avatar"], ["dna", "DNA"], ["rules", "Rules"], ["history", "History"]];
function renderTalent() {
  if (!data) return h("p", { class: "muted" }, "Loading…");
  if (data.error) return h("div", {}, h("p", { class: "gate" }, data.error), h("a", { href: "#/" }, "← Talents"));
  const t = data.talent, r = data.readiness;
  const tabDot = { avatar: r.avatar.ok, dna: r.dna.ok, rules: r.rules.ok, who: !!t.origin && !data.gate };
  const body = { who: tabWho, avatar: tabAvatar, dna: tabDna, rules: tabRules, history: tabHistory }[view.tab] || tabWho;
  return h("div", {},
    h("a", { href: "#/", class: "muted small" }, "← Talents"),
    h("div", { class: "thead", style: "margin-top:10px" },
      h("div", { class: "face" }, face(t.avatar_image_id, t.name)),
      h("div", { class: "title" },
        h("h1", {}, t.name || "Untitled talent", " ", originBadge(t.origin)),
        h("div", { class: "muted" }, [t.handle, t.kind, t.category].filter(Boolean).join(" · ") || "Who is this? Start anywhere."),
        h("div", { style: "margin-top:6px" }, marks(r))),
      h("div", { class: "row" },
        h("span", { class: `status ${r.usable ? "ok" : "no"}` }, r.usable ? "Ready to use" : "Can’t be used yet"),
        t.withdrawn_at
          ? h("button", { onclick: () => act(() => api("POST", `/api/talents/${t.id}/reinstate`), "Reinstated") }, "Reinstate")
          : h("button", { class: "danger", onclick: () => { const why = prompt("Withdraw this talent? Everything made with them is kept.\nReason (optional):"); if (why !== null) act(() => api("POST", `/api/talents/${t.id}/withdraw`, { reason: why }), "Withdrawn"); } }, "Withdraw"))),
    t.withdrawn_at ? h("div", { class: "notice" }, `Withdrawn on ${fmtTime(t.withdrawn_at)}${t.withdrawn_reason ? ` — ${t.withdrawn_reason}` : ""}. Nothing made with them is removed.`) : null,
    data.gate ? h("div", { class: "gate" }, data.gate, " Avatar, DNA and Rules stay locked until then.") : null,
    !r.usable && !data.gate && r.blocked.length ? h("div", { class: "notice" }, r.blocked.join(" ")) : null,
    h("nav", { class: "tabs" }, TABS.map(([k, label]) => h("a", { href: `#/t/${t.id}/${k}`, class: view.tab === k ? "on" : "" }, label,
      k in tabDot ? h("span", { class: `dot ${tabDot[k] ? "ok" : "no"}` }) : null))),
    body(t, r));
}

function jobLines(kinds, filter = () => true) {
  return (data.jobs || []).filter((j) => kinds.includes(j.kind) && filter(j) && (j.status === "queued" || j.status === "running" || (j.status === "failed" && !ui[`dismiss:${j.id}`])))
    .map((j) => j.status === "failed"
      ? h("div", { class: "job-line failed" }, `Failed: ${j.error}`, h("div", { class: "spacer" }),
        h("button", { class: "ghost", onclick: () => act(() => api("POST", `/api/jobs/${j.id}/retry`)) }, "Retry"),
        h("button", { class: "ghost", onclick: () => { ui[`dismiss:${j.id}`] = 1; render(); } }, "Dismiss"))
      : h("div", { class: "job-line" }, h("span", { class: "spin" }), `${j.status === "queued" ? "Waiting" : "Working"} · ${ago(j.started_at || j.created_at)}`));
}

// ----- Who -----
function tabWho(t) {
  const k = (f) => `who:${t.id}:${f}`;
  const save = () => act(() => api("PATCH", `/api/talents/${t.id}`, {
    name: val(k("name"), t.name), handle: val(k("handle"), t.handle), category: val(k("category"), t.category),
    kind: (document.querySelector(`[data-key="${k("kind")}"]`)?.value) || null,
  }).then(() => clear(k("name"), k("handle"), k("category"))), "Saved");
  const setOrigin = (o) => act(() => api("PATCH", `/api/talents/${t.id}`, { origin: o }));
  return h("div", { class: "cols" },
    h("section", { class: "panel" },
      h("div", { class: "panel-head" }, h("h2", {}, "Who")),
      h("label", {}, "Name"), field(k("name"), t.name, { placeholder: "Their name" }),
      h("label", {}, "Account"), field(k("handle"), t.handle, { placeholder: "@account" }),
      h("label", {}, "Artist or creator"),
      h("select", { "data-key": k("kind") }, h("option", { value: "" }, "—"),
        ["artist", "creator"].map((x) => h("option", { value: x, selected: t.kind === x }, x))),
      h("label", {}, "Category"), field(k("category"), t.category, { placeholder: "e.g. manele-pop singer, home cook, streetwear" }),
      h("div", { class: "row", style: "margin-top:14px" }, h("button", { class: "primary", onclick: save }, "Save"),
        t.name ? h("span", { class: "muted small" }, "Renaming keeps everything made under the old name; the change is logged.") : null)),
    h("section", { class: "panel" },
      h("div", { class: "panel-head" }, h("h2", {}, "Real or synthetic")),
      h("div", { class: "row" },
        h("label", { class: "inline" }, h("input", { type: "radio", name: "origin", checked: t.origin === "synthetic", onchange: () => setOrigin("synthetic") }), "Synthetic — an invented person"),
        h("label", { class: "inline" }, h("input", { type: "radio", name: "origin", checked: t.origin === "real", onchange: () => setOrigin("real") }), "A real person")),
      t.origin === "synthetic" ? h("p", { class: "muted small", style: "margin-top:8px" }, "Recorded as invented: ", h("em", {}, t.invented_note)) : null,
      t.origin === "real" ? realConsent(t) : null,
      !t.origin ? h("p", { class: "muted small", style: "margin-top:8px" }, "Picking a proposal in Avatar marks the talent as synthetic.") : null));
}
function realConsent(t) {
  const k = (f) => `consent:${t.id}:${f}`;
  const provs = ui[k("providers")] ||= new Set(["anthropic", "openai", "higgsfield"]);
  return h("div", { class: "stack", style: "margin-top:12px" },
    h("label", { class: "inline" }, h("input", { type: "checkbox", checked: !!t.rights_held, onchange: (e) => act(() => api("PATCH", `/api/talents/${t.id}`, { rights_held: e.target.checked })) }), h("strong", {}, "I hold the image rights")),
    h("h3", { style: "margin-top:14px" }, "Consent records"),
    data.consents.length ? h("table", {},
      h("tr", {}, h("th", {}, "Who"), h("th", {}, "For what"), h("th", {}, "Providers"), h("th", {}, "Until"), h("th", {})),
      data.consents.map((c) => h("tr", {},
        h("td", {}, c.granted_by, c.document ? h("div", { class: "muted small" }, c.document) : null),
        h("td", {}, c.purpose), h("td", { class: "small" }, c.providers.join(", ") || "none"),
        h("td", {}, c.until, " ", h("span", { class: `badge ${c.active ? "active" : "ended"}` }, c.revoked_at ? "Revoked" : c.ended ? "Ended" : "Active")),
        h("td", {}, c.active ? h("button", { class: "ghost", onclick: () => confirm("Revoke this consent?") && act(() => api("POST", `/api/consents/${c.id}/revoke`)) }, "Revoke") : null))))
      : h("p", { class: "muted small" }, "None yet. Nothing else unlocks until there is one."),
    t.rights_held ? h("div", { class: "panel", style: "background:#fff" },
      h("h3", {}, "Add written consent"),
      h("label", {}, "Who gave it"), field(k("who"), "", { placeholder: "Name of the person (or their legal representative)" }),
      h("label", {}, "For what"), field(k("purpose"), "", { area: true, rows: 2, placeholder: "e.g. AI twin for short ads for X’s brands in Romania" }),
      h("label", {}, "Which providers may see their picture or voice"),
      h("div", {}, Object.entries(META.providers).map(([p, label]) => h("label", { class: "inline" },
        h("input", { type: "checkbox", checked: provs.has(p), onchange: (e) => { e.target.checked ? provs.add(p) : provs.delete(p); } }), label))),
      h("label", {}, "Until"), field(k("until"), "", { type: "date" }),
      h("label", {}, "Where the signed document is"), field(k("doc"), "", { placeholder: "e.g. contract no. 14/2026, Drive folder …" }),
      h("button", { class: "primary", style: "margin-top:12px", onclick: () => act(() => api("POST", `/api/talents/${t.id}/consents`, {
        granted_by: val(k("who")), purpose: val(k("purpose")), until: val(k("until")), document: val(k("doc")), providers: [...provs],
      }).then(() => clear(k("who"), k("purpose"), k("until"), k("doc"))), "Consent recorded") }, "Record consent"))
      : h("p", { class: "muted small" }, "Tick the rights box to add a consent record."));
}

// ----- Avatar -----
function tabAvatar(t) {
  const locked = !!data.gate;
  return h("div", {},
    lifePanel(t, locked),
    picturePanel(t, locked),
    galleryPanel(t, locked),
    h("section", { class: "panel" }, h("div", { class: "panel-head" }, h("h2", {}, "Voice"), h("span", { class: "muted" }, "Comes later. The avatar counts as ready with a chosen picture."))));
}
function lifePanel(t, locked) {
  const k = `life:${t.id}`, bk = `brief:${t.id}`, ck = `briefcount:${t.id}`;
  const latest = data.proposals[0];
  return h("div", { class: "cols" },
    h("section", { class: "panel" },
      h("div", { class: "panel-head" }, h("h2", {}, "Their life"), h("span", { class: "muted small" }, "A life, not a list of features: what they do all day, what they own, what they’d never wear.")),
      field(k, t.life, { area: true, rows: 12, placeholder: "Write a few lines of their life…" }),
      h("div", { class: "row", style: "margin-top:10px" },
        h("button", { class: "primary", disabled: locked, onclick: () => act(() => api("PATCH", `/api/talents/${t.id}`, { life: val(k, t.life) }).then(() => clear(k)), "Saved") }, "Save life"),
        k in drafts && drafts[k] !== (t.life || "") ? h("span", { class: "muted small" }, "Unsaved changes") : null)),
    h("section", { class: "panel" },
      h("div", { class: "panel-head" }, h("h2", {}, "Or ask for proposals")),
      t.origin === "real" ? h("p", { class: "muted" }, "This talent is a real person; proposals invent people.") : h("div", {},
        h("p", { class: "muted small" }, "Describe a kind of brand or audience. Claude proposes two or three invented talents, each as a short life; you pick one (it fills Who and their life)."),
        field(bk, "", { area: true, rows: 5, placeholder: "e.g. A Romanian discount supermarket wants someone 35–55-year-olds in small towns trust about food…" }),
        h("div", { class: "row", style: "margin-top:10px" },
          h("label", { class: "inline" }, "How many", h("select", { "data-key": ck, onchange: (e) => { drafts[ck] = e.target.value; } }, [2, 3].map((n) => h("option", { value: n, selected: String(n) === val(ck, "3") }, n)))),
          h("button", { class: "accent", disabled: locked, onclick: () => act(() => api("POST", `/api/talents/${t.id}/proposals`, { brief: val(bk), count: Number(val(ck, "3")) }), "Asked Claude") }, "Propose talents")),
        jobLines(["propose_talents"])),
      latest?.options ? proposalsView(t, latest) : null,
      data.proposals.length > 1 ? h("details", { style: "margin-top:10px" }, h("summary", {}, `${data.proposals.length - 1} earlier proposal round(s)`),
        data.proposals.slice(1).filter((p) => p.options).map((p) => proposalsView(t, p))) : null));
}
function proposalsView(t, p) {
  return h("div", { style: "margin-top:14px" },
    h("div", { class: "muted small" }, "Brief: ", h("em", {}, p.brief)),
    h("div", { class: "options" }, p.options.map((o, i) => h("div", { class: `option${p.chosen === i ? " chosen" : ""}` },
      h("div", {}, h("strong", {}, o.name), " ", h("span", { class: "muted small" }, `${o.handle} · ${o.kind} · ${o.category}`)),
      h("div", { class: "pitch" }, o.pitch),
      h("div", { class: `life${ui[`open:${p.id}:${i}`] ? "" : " clamp"}`, title: "Click to read all", onclick: () => { ui[`open:${p.id}:${i}`] = !ui[`open:${p.id}:${i}`]; render(); } }, o.life),
      h("button", { class: p.chosen === i ? "" : "primary", style: "margin-top:auto", onclick: () => {
        if (t.life && !confirm(`Pick ${o.name}? This replaces the current name, Who fields and life (the old ones stay in History).`)) return;
        act(() => api("POST", `/api/proposals/${p.id}/choose`, { index: i }).then(() => clear(`life:${t.id}`)), `Picked ${o.name}`);
      } }, p.chosen === i ? "Picked" : "Pick this one")))));
}
let TOOLS = null;
async function loadTools(fresh = false) {
  try { TOOLS = await api("GET", `/api/tools${fresh ? "?fresh=1" : ""}`); } catch { TOOLS = null; }
  render();
}
const TOOL_LABEL = { codex: "Codex", agy: "Nano Banana", free: "Whichever is free" };
function toolPicker(key) {
  const cur = val(key, "codex");
  const st = (k) => (k === "free" ? { available: TOOLS?.codex?.available || TOOLS?.agy?.available } : TOOLS?.[k]);
  return h("div", { class: "row small" }, h("span", { class: "muted" }, "Draw with"),
    ["codex", "agy", "free"].map((k) => h("label", { class: "inline small", title: k === "free" ? "Codex first; if it is out of quota, Nano Banana (the switch is shown on the picture)" : (st(k)?.reason || "") },
      h("input", { type: "radio", name: key, checked: cur === k, disabled: k === "agy" && !st(k)?.available, onchange: () => { drafts[key] = k; } }),
      TOOL_LABEL[k], k !== "free" && TOOLS && !st(k)?.available ? h("span", { class: "muted" }, " (unavailable)") : null)));
}
function toolNotice() {
  if (!TOOLS) return null;
  const msgs = [];
  if (!TOOLS.codex.available) msgs.push(`Codex unavailable: ${TOOLS.codex.reason}`);
  if (!TOOLS.agy.available) msgs.push(`Nano Banana: ${TOOLS.agy.reason}`);
  return msgs.length ? h("div", { class: "muted small", style: "margin-top:6px" }, msgs.join(" · "), " ",
    h("button", { class: "ghost small", onclick: () => loadTools(true) }, "check again")) : null;
}
function promptEditor(t, kind, locked, { refs, countDefault }) {
  const pk = `prompt:${t.id}:${kind}`, nn = `count:${t.id}:${kind}`, tk = `tool:${t.id}`;
  const latest = data.imagePrompts.find((p) => p.kind === kind && p.text);
  if (latest && ui[`seen:${pk}`] !== latest.id && !(pk in drafts && drafts[pk])) { drafts[pk] = latest.text; ui[`seen:${pk}`] = latest.id; }
  const keepAsIs = ui[`keep:${t.id}`] ?? true;
  return h("div", {},
    h("label", {}, "Prompt — sent to the image tool verbatim (edit freely)"),
    field(pk, "", { area: true, rows: kind === "sheet" ? 14 : 8, placeholder: "Claude’s prompt lands here, or write your own." }),
    kind === "sheet" ? h("p", { class: "muted small" }, "The sheet prompt already says “Do not beautify…”.")
      : h("label", { class: "inline", style: "margin-top:8px" }, h("input", { type: "checkbox", checked: keepAsIs, onchange: (e) => { ui[`keep:${t.id}`] = e.target.checked; } }),
        "Add: don’t make them more beautiful, symmetrical or younger"),
    toolPicker(tk),
    h("div", { class: "row", style: "margin-top:8px" },
      h("label", { class: "inline" }, "Versions", h("select", { onchange: (e) => { drafts[nn] = e.target.value; } }, [1, 2, 3, 4].map((n) => h("option", { value: n, selected: String(n) === val(nn, String(countDefault)) }, n)))),
      h("button", { class: "accent", disabled: locked, onclick: () => act(() => api("POST", `/api/talents/${t.id}/draw`, {
        prompt: val(pk), count: Number(val(nn, String(countDefault))), refs, kind, tool: val(tk, "codex"), prettify: !(ui[`keep:${t.id}`] ?? true),
      }), "Drawing — about a minute or two each") }, "Draw")));
}
function picturePanel(t, locked) {
  if (!TOOLS && !ui.toolsLoading) { ui.toolsLoading = 1; loadTools(); }
  const fk = `facenotes:${t.id}`, sk = `sheetnotes:${t.id}`, face = `face:${t.id}`;
  const faces = data.images.filter((i) => i.check.ok && (i.kind === "face" || i.kind === "upload"));
  const byId = Object.fromEntries(data.images.map((i, n) => [i.id, data.images.length - n]));
  const picked = val(face, faces[0]?.id || "");
  return h("section", { class: "panel", style: "margin-top:16px" },
    h("div", { class: "panel-head" }, h("h2", {}, "Pictures"),
      h("span", { class: "muted small" }, "Face candidates first, from the life; you pick one by eye; then the character sheet is built from it. Claude can open your avatar notes.")),
    toolNotice(),
    h("div", { class: "cols", style: "margin-top:10px" },
      h("div", { class: "panel", style: "background:#fff" },
        h("h3", {}, "1 · Face candidates"),
        h("label", {}, "Notes for Claude (optional)"), field(fk, "", { area: true, rows: 2 }),
        h("button", { style: "margin-top:8px", disabled: locked || !t.life, title: t.life ? "" : "Write or pick their life first",
          onclick: () => act(() => api("POST", `/api/talents/${t.id}/face-prompt`, { notes: val(fk) }), "Claude is writing the face prompt") }, "Ask Claude for the face prompt"),
        jobLines(["face_prompt"]),
        promptEditor(t, "face", locked, { refs: [], countDefault: 2 })),
      h("div", { class: "panel", style: "background:#fff" },
        h("h3", {}, "2 · Character sheet"),
        h("label", {}, "Built from"),
        h("select", { onchange: (e) => { drafts[face] = e.target.value; render(); } },
          faces.map((i) => h("option", { value: i.id, selected: picked === i.id }, `v${byId[i.id]} · ${i.kind === "upload" ? "uploaded" : "face"}${i.instruction ? " (edited)" : ""}`)),
          h("option", { value: "", selected: picked === "" }, "No face — from the life only")),
        picked ? h("img", { src: `/media/${picked}`, style: "max-height:120px;margin-top:8px;border-radius:6px;cursor:zoom-in", onclick: () => lightbox(`/media/${picked}`) }) : null,
        h("label", {}, "Notes for Claude (optional)"), field(sk, "", { area: true, rows: 2 }),
        h("button", { style: "margin-top:8px", disabled: locked || (!picked && !t.life),
          onclick: () => act(() => api("POST", `/api/talents/${t.id}/sheet-prompt`, { face_id: picked || null, notes: val(sk) }), "Claude is filling the sheet prompt") }, "Ask Claude to fill your sheet prompt"),
        jobLines(["sheet_fill"]),
        promptEditor(t, "sheet", locked, { refs: picked ? [picked] : [], countDefault: 2 }))));
}
function galleryPanel(t, locked) {
  const refs = (ui[`refs:${t.id}`] ||= new Set());
  const pending = data.jobs.filter((j) => j.kind === "draw" && (j.status === "queued" || j.status === "running" || (j.status === "failed" && !ui[`dismiss:${j.id}`])));
  const byId = Object.fromEntries(data.images.map((i, n) => [i.id, data.images.length - n]));
  return h("section", { class: "panel", style: "margin-top:16px" },
    h("div", { class: "panel-head" }, h("h2", {}, "Versions"),
      h("span", { class: "muted small" }, "Every picture is a new version. Nothing is overwritten."), h("div", { class: "spacer" }),
      (ui.compare?.size || 0) > 0 ? h("button", { onclick: () => compareView([...ui.compare]) }, `Compare ${ui.compare.size} side by side`) : null,
      uploadControl(t, locked)),
    !data.images.length && !pending.length ? h("p", { class: "muted" }, "No pictures yet.") : null,
    h("div", { class: "gallery" },
      pending.map((j) => j.status === "failed"
        ? h("div", { class: "tile failed" }, h("div", { class: "pic" }, j.error),
          h("div", { class: "info" }, h("div", { class: "row" },
            h("button", { onclick: () => act(() => api("POST", `/api/jobs/${j.id}/retry`)) }, "Retry"),
            h("button", { onclick: () => act(() => api("POST", `/api/jobs/${j.id}/retry`, { tool: (j.payload.tool === "agy" ? "codex" : "agy") })) }, `Retry with ${j.payload.tool === "agy" ? "Codex" : "Nano Banana"}`),
            h("button", { class: "ghost", onclick: () => { ui[`dismiss:${j.id}`] = 1; render(); } }, "Dismiss"))))
        : h("div", { class: "tile pending" }, h("div", { class: "pic" }, h("div", {}, h("div", { class: "spin", style: "margin:0 auto 8px" }),
          j.status === "queued" ? "Waiting for a free slot" : `${TOOL_LABEL[j.payload.tool || "codex"]} · ${j.payload.kind || ""} · ${ago(j.started_at)}`, j.payload.instruction ? h("div", { class: "small" }, `change only: ${j.payload.instruction}`) : null)),
          h("div", { class: "info muted" }, j.payload.parentId ? `Edit of v${byId[j.payload.parentId] || "?"}` : "New candidate"))),
      data.images.map((img) => imageTile(t, img, refs, byId, locked))));
}
function compareView(ids) {
  const byId = Object.fromEntries(data.images.map((i, n) => [i.id, data.images.length - n]));
  const cap = (id) => { const i = data.images.find((x) => x.id === id) || {}; return `v${byId[id]} · ${KIND_LABEL[i.kind] || ""}${i.instruction ? ` · changed only: ${i.instruction}` : ""}`; };
  const lb = h("div", { class: "lightbox compare", onclick: (e) => { if (e.target === lb) lb.remove(); } },
    h("div", { class: "compare-row" }, ids.map((id) => h("figure", {}, h("img", { src: `/media/${id}` }),
      h("figcaption", {}, cap(id))))),
    h("button", { class: "close", onclick: () => lb.remove() }, "Close"));
  document.body.append(lb);
}
const KIND_LABEL = { face: "face", sheet: "sheet", free: "picture", upload: "uploaded" };
function imageTile(t, img, refs, byId, locked) {
  const isAvatar = t.avatar_image_id === img.id;
  const k = (f) => `edit:${img.id}:${f}`;
  const cmp = (ui.compare ||= new Set());
  if (!img.check.ok) return h("div", { class: "tile broken" }, h("div", { class: "pic" }, `v${byId[img.id]} refused: ${img.check.reason}`),
    h("div", { class: "info mono" }, `sha256 ${img.sha256.slice(0, 16)}…`));
  const editOpen = ui[k("open")];
  const nChanges = ui[k("n")] || 1;
  const sheet = img.kind === "sheet";
  const sendEdit = () => act(() => api("POST", `/api/images/${img.id}/edit`, {
    keep: val(k("keep"), META.defaultKeep), changes: [1, 2, 3].slice(0, nChanges).map((n) => val(k(`c${n}`))),
    nowhere: val(k("nowhere")), closeUp: !!ui[k("close")], tool: val(`tool:${t.id}`, "codex"), prettify: !(ui[`keep:${t.id}`] ?? true),
  }).then(() => { clear(k("c1"), k("c2"), k("c3"), k("nowhere")); ui[k("open")] = false; }), "Drawing the edit");
  return h("div", { class: `tile${isAvatar ? " is-avatar" : ""}` },
    h("div", { class: "pic" }, h("img", { src: `/media/${img.id}`, loading: "lazy", onclick: () => lightbox(`/media/${img.id}`) })),
    h("div", { class: "info" },
      h("div", { class: "row" },
        h("strong", {}, `v${byId[img.id]}`), h("span", { class: "badge" }, KIND_LABEL[img.kind] || img.kind), isAvatar ? h("span", { class: "badge avatar" }, "Avatar") : null,
        h("span", { class: "muted" }, img.tool === "upload" ? "" : TOOL_LABEL[img.tool] || img.tool, img.parent_id ? ` · edit of v${byId[img.parent_id] || "?"}` : "", ` · ${fmtTime(img.created_at)}`)),
      img.instruction ? h("div", {}, "Changed only: ", h("em", {}, img.instruction)) : null,
      img.note ? h("div", { class: "muted" }, img.note) : null,
      h("div", { class: "row" },
        isAvatar ? null : h("button", { class: "primary", disabled: locked, onclick: () => act(() => api("POST", `/api/talents/${t.id}/avatar`, { image_id: img.id }), "Avatar chosen") }, "Use as avatar"),
        h("button", { disabled: locked, onclick: () => { ui[k("open")] = !editOpen; render(); } }, editOpen ? "Close edit" : "Edit"),
        h("label", { class: "inline small" }, h("input", { type: "checkbox", checked: cmp.has(img.id), onchange: (e) => { e.target.checked ? cmp.add(img.id) : cmp.delete(img.id); render(); } }), "compare")),
      editOpen ? h("div", { class: "edit-form" },
        h("label", {}, "Keep everything exactly as it is:"), field(k("keep"), META.defaultKeep, { area: true, rows: 2 }),
        sheet ? h("label", { class: "inline small" }, h("input", { type: "checkbox", checked: !!ui[k("close")], onchange: (e) => { ui[k("close")] = e.target.checked; render(); } }), "Change only the large head-and-shoulders view on the left") : null,
        [1, 2, 3].slice(0, nChanges).map((n) => h("div", {}, h("label", {}, nChanges === 1 ? (ui[k("close")] ? "What to change in the close-up:" : "Change only one thing:") : `Change ${n}:`),
          field(k(`c${n}`), "", { placeholder: n === 1 ? "precisely, in every view where it appears" : "" }))),
        h("div", { class: "row small" },
          nChanges < 3 && !ui[k("close")] ? h("button", { class: "ghost", onclick: () => { ui[k("n")] = nChanges + 1; render(); } }, "+ another change") : null,
          nChanges > 1 ? h("button", { class: "ghost", onclick: () => { ui[k("n")] = nChanges - 1; render(); } }, "− one change") : null,
          nChanges === 3 ? h("span", { class: "muted" }, "Beyond three it is a new picture.") : null),
        h("label", {}, "Must be nowhere (optional)"), field(k("nowhere"), "", { placeholder: "e.g. No bones anywhere." }),
        h("button", { class: "accent", style: "margin-top:8px", disabled: locked, onclick: sendEdit }, `Draw the edit with ${TOOL_LABEL[val(`tool:${t.id}`, "codex")]}`)) : null,
      img.prompt ? h("details", {}, h("summary", {}, "Prompt and references"), h("pre", {}, img.prompt),
        img.refs?.length ? h("div", { class: "small muted" }, "References: ", img.refs.map((r) => `v${byId[r] || r}`).join(", ")) : null) : null,
      h("div", { class: "mono muted" }, `sha256 ${img.sha256.slice(0, 16)}…`)));
}
function uploadControl(t, locked) {
  const input = h("input", { type: "file", accept: "image/png,image/jpeg,image/webp", multiple: true, style: "display:none", onchange: async (e) => {
    for (const f of e.target.files) {
      const dataUrl = await new Promise((res) => { const r = new FileReader(); r.onload = () => res(r.result); r.readAsDataURL(f); });
      await act(() => api("POST", `/api/talents/${t.id}/images`, { dataUrl, note: `Uploaded: ${f.name}` }), `Uploaded ${f.name}`);
    }
  } });
  return h("span", {}, input, h("button", { disabled: locked || !t.origin, title: t.origin ? "" : "Say real or synthetic first", onclick: () => input.click() },
    t.origin === "real" ? "Upload photographs (with consent)" : "Upload a picture"));
}

// ----- DNA -----
function tabDna(t) {
  const locked = !!data.gate;
  const busy = data.jobs.some((j) => j.kind === "propose_dna" && (j.status === "queued" || j.status === "running"));
  return h("div", {},
    h("div", { class: "row", style: "margin-bottom:14px" },
      h("p", { class: "muted", style: "flex:1;margin:0" }, "Four short lists. Write lines yourself or let Claude propose them from their life and avatar; you confirm, correct or delete each line."),
      h("button", { class: "accent", disabled: locked || busy, onclick: () => act(() => api("POST", `/api/talents/${t.id}/dna/propose`, {}), "Claude is proposing lines") }, "Propose lines for all four")),
    jobLines(["propose_dna"]),
    h("div", { class: "cols", style: "margin-top:12px" }, Object.entries(META.sections).map(([s, label]) => dnaSection(t, s, label, locked, busy))));
}
function dnaSection(t, s, label, locked, busy) {
  const lines = data.dna.filter((l) => l.section === s);
  const ak = `dnaadd:${t.id}:${s}`;
  const [title, sub] = label.split(" (");
  const add = () => act(() => api("POST", `/api/talents/${t.id}/dna`, { section: s, text: val(ak) }).then(() => clear(ak)));
  return h("section", { class: "panel" },
    h("div", { class: "panel-head" }, h("h2", {}, title), h("span", { class: "muted small" }, sub ? sub.replace(")", "") : ""), h("div", { class: "spacer" }),
      h("button", { class: "ghost", disabled: locked || busy, onclick: () => act(() => api("POST", `/api/talents/${t.id}/dna/propose`, { sections: [s] }), "Proposing") }, "Propose")),
    h("ul", { class: "dna-list" }, lines.map((l) => dnaLine(l)), !lines.length ? h("li", { class: "muted small" }, "Nothing yet.") : null),
    h("div", { class: "row", style: "margin-top:10px" },
      h("div", { class: "grow" }, (() => { const f = field(ak, "", { placeholder: "Add a line…" }); f.addEventListener("keydown", (e) => { if (e.key === "Enter") add(); }); return f; })()),
      h("button", { disabled: locked, onclick: add }, "Add")));
}
function dnaLine(l) {
  const ek = `dnaedit:${l.id}`;
  const editing = ui[ek];
  const save = () => act(() => api("PATCH", `/api/dna/${l.id}`, { text: val(ek, l.text), status: "confirmed" }).then(() => { clear(ek); ui[ek] = false; }));
  return h("li", { class: l.status },
    editing
      ? h("div", { class: "t" }, (() => { const f = field(ek, l.text); f.addEventListener("keydown", (e) => { if (e.key === "Enter") save(); if (e.key === "Escape") { ui[ek] = false; clear(ek); render(); } }); setTimeout(() => f.focus()); return f; })())
      : h("div", { class: "t" }, l.text, " ", l.status === "proposed" ? h("span", { class: "badge proposed" }, "proposed") : null,
        l.source !== "me" ? h("span", { class: "muted small" }, ` · ${l.source === "model" ? "by Claude" : "Claude, corrected"}`) : null),
    h("div", { class: "acts" },
      editing ? h("button", { class: "ghost", onclick: save }, "Save")
        : [l.status === "proposed" ? h("button", { class: "ghost", style: "color:var(--ok)", onclick: () => act(() => api("PATCH", `/api/dna/${l.id}`, { status: "confirmed" })) }, "Confirm") : null,
          h("button", { class: "ghost", onclick: () => { ui[ek] = true; render(); } }, "Edit")],
      h("button", { class: "ghost danger", onclick: () => act(() => api("DELETE", `/api/dna/${l.id}`)) }, "Delete")));
}

// ----- Rules -----
function tabRules(t) { return h("div", {}, tabRulesMain(t), talentVoicePanel(t)); }
function tabRulesMain(t) {
  const locked = !!data.gate;
  const ak = `approver:${t.id}`;
  const bannedList = (kind, label, ph) => {
    const k = `ban:${t.id}:${kind}`;
    const add = () => act(() => api("POST", `/api/talents/${t.id}/banned`, { kind, text: val(k) }).then(() => clear(k)));
    const items = data.banned.filter((b) => b.kind === kind);
    return h("div", {},
      h("h3", {}, label),
      h("div", { class: "chips" }, items.length ? items.map((b) => h("span", { class: "chip" }, b.text, h("button", { title: "Remove", onclick: () => act(() => api("DELETE", `/api/banned/${b.id}`)) }, "×"))) : h("span", { class: "muted small" }, "None.")),
      h("div", { class: "row" }, h("div", { class: "grow" }, (() => { const f = field(k, "", { placeholder: ph }); f.addEventListener("keydown", (e) => e.key === "Enter" && add()); return f; })()), h("button", { disabled: locked, onclick: add }, "Add")));
  };
  const ek = (f) => `exc:${t.id}:${f}`;
  return h("div", { class: "cols" },
    h("div", {},
      h("section", { class: "panel stack" }, h("h2", {}, "Banned"),
        bannedList("topic", "Topics", "e.g. gambling, politics"), bannedList("brand", "Brands", "e.g. a competitor")),
      h("section", { class: "panel" }, h("h2", {}, "Exclusivities"),
        data.exclusivities.length ? h("table", {}, h("tr", {}, h("th", {}, "Brand"), h("th", {}, "Category"), h("th", {}, "Until"), h("th", {})),
          data.exclusivities.map((e) => h("tr", {}, h("td", {}, e.brand || "—"), h("td", {}, e.category || "—"),
            h("td", {}, e.until || "open-ended", " ", h("span", { class: `badge ${e.ended ? "ended" : "active"}` }, e.ended ? "Ended" : "Active")),
            h("td", {}, h("button", { class: "ghost", onclick: () => act(() => api("DELETE", `/api/exclusivities/${e.id}`)) }, "Remove")))))
          : h("p", { class: "muted small" }, "None."),
        h("div", { class: "row", style: "margin-top:10px" },
          h("div", { class: "grow" }, field(ek("brand"), "", { placeholder: "Brand" })),
          h("div", { class: "grow" }, field(ek("cat"), "", { placeholder: "Category, e.g. telecom" })),
          h("div", {}, field(ek("until"), "", { type: "date" })),
          h("button", { disabled: locked, onclick: () => act(() => api("POST", `/api/talents/${t.id}/exclusivities`, { brand: val(ek("brand")), category: val(ek("cat")), until: val(ek("until")) }).then(() => clear(ek("brand"), ek("cat"), ek("until")))) }, "Add")),
        h("p", { class: "muted small", style: "margin-top:8px" }, "Past dates are shown — and sent to every model — as ended."))),
    h("div", {},
      h("section", { class: "panel" }, h("h2", {}, "Consent level"),
        Object.entries(META.consentLevels).map(([n, d]) => h("div", { class: `level${t.consent_level === Number(n) ? " on" : ""}`,
          onclick: () => !locked && act(() => api("PATCH", `/api/talents/${t.id}`, { consent_level: Number(n) })) },
          h("input", { type: "radio", name: "level", checked: t.consent_level === Number(n), disabled: locked }), h("div", {}, h("strong", {}, `Level ${n}`), h("div", { class: "muted small" }, d))))),
      h("section", { class: "panel" }, h("h2", {}, "Who approves their clips"),
        h("p", { class: "muted small" }, t.origin === "synthetic" ? "A synthetic talent has no one to ask, so name a person on our team." : "The talent, or the person who signs off for them."),
        h("div", { class: "row" }, h("div", { class: "grow" }, field(ak, t.approver, { placeholder: t.origin === "synthetic" ? "Name on our team" : "Name" })),
          h("button", { class: "primary", disabled: locked, onclick: () => act(() => api("PATCH", `/api/talents/${t.id}`, { approver: val(ak, t.approver) }).then(() => clear(ak)), "Saved") }, "Save")))));
}

// ----- History -----
const EVENT_TEXT = {
  "talent.created": () => "Talent created",
  "talent.renamed": (d) => `Renamed from “${d.from}” to “${d.to}”`,
  "talent.updated": (d) => `Updated ${d.fields.join(", ")}`,
  "talent.withdrawn": (d) => `Withdrawn${d.reason ? `: ${d.reason}` : ""}`,
  "talent.reinstated": () => "Reinstated",
  "consent.added": (d) => `Consent from ${d.granted_by} until ${d.until} (${d.providers.join(", ")})`,
  "consent.revoked": () => "Consent revoked",
  "proposals.ready": (d) => `Claude proposed ${d.count} talents (≈ ${usd(d.usd)})${d.opened?.length ? ` · opened notes: ${d.opened.join(", ")}` : ""}`,
  "proposal.chosen": (d) => `Picked proposal “${d.name}”${d.previousName ? ` (was “${d.previousName}”)` : ""}`,
  "image_prompt.ready": (d) => `Claude wrote an image prompt (≈ ${usd(d.usd)})`,
  "face_prompt.ready": (d) => `Claude wrote the face prompt (≈ ${usd(d.usd)})${d.opened?.length ? ` · opened notes: ${d.opened.join(", ")}` : ""}`,
  "sheet_prompt.ready": (d) => `Claude filled the sheet prompt${d.fromFace ? " from the picked face" : ""} (≈ ${usd(d.usd)})${d.opened?.length ? ` · opened notes: ${d.opened.join(", ")}` : ""}`,
  "draw.requested": (d) => `Asked for ${d.count} ${d.kind || ""} picture(s)${d.tool ? ` with ${TOOL_LABEL[d.tool]}` : ""}`,
  "image.drawn": (d) => `${d.kind || "Picture"} drawn${d.tool ? ` with ${TOOL_LABEL[d.tool]}` : ""}${d.note ? ` — ${d.note}` : ""}`,
  "image.edited": (d) => `Picture edited — changed only: ${d.instruction}`,
  "image.uploaded": () => "Picture uploaded",
  "avatar.chosen": () => "Avatar picture chosen",
  "dna.proposed": (d) => `Claude proposed ${d.lines} DNA lines (≈ ${usd(d.usd)})`,
  "rules.banned.added": (d) => `Banned ${d.kind}: ${d.text}`,
  "rules.banned.removed": (d) => `Un-banned ${d.kind}: ${d.text}`,
  "rules.exclusivity.added": (d) => `Exclusivity ${[d.brand, d.category].filter(Boolean).join(" / ")}${d.until ? ` until ${d.until}` : ""}`,
  "rules.exclusivity.removed": (d) => `Exclusivity removed: ${[d.brand, d.category].filter(Boolean).join(" / ")}`,
};
function tabHistory(t) {
  return h("div", { class: "cols" },
    h("section", { class: "panel" }, h("h2", {}, "What happened"),
      h("ul", { class: "timeline" }, data.events.map((e) => h("li", {}, h("span", { class: "when" }, fmtTime(e.at)), h("span", {}, (EVENT_TEXT[e.kind] || (() => e.kind))(e.detail)))))),
    h("section", { class: "panel" }, h("h2", {}, "Background work"),
      h("p", { class: "muted small" }, `Claude spend on this talent ≈ ${usd(data.costs.usd)} over ${data.costs.calls} call(s). Pictures through Codex cost nothing extra.`),
      h("table", {}, h("tr", {}, h("th", {}, "When"), h("th", {}, "What"), h("th", {}, "Status")),
        data.jobs.map((j) => h("tr", {}, h("td", { class: "small" }, fmtTime(j.created_at)), h("td", {}, j.kind.replace("_", " ")),
          h("td", { class: "small" }, j.status, j.result?.usd ? ` · ≈ ${usd(j.result.usd)}` : "", j.error ? h("div", { class: "muted" }, j.error) : null))))));
}

// ---------- brands ----------
function renderBrands() {
  if (!data) return h("p", { class: "muted" }, "Loading…");
  if (data.error) return h("p", { class: "gate" }, data.error);
  const k = (id, f) => `brand:${id}:${f}`;
  const form = (b) => {
    const id = b?.id || "new";
    const save = () => act(() => (b ? api("PATCH", `/api/brands/${b.id}`, body()) : api("POST", "/api/brands", body()))
      .then(() => { clear(k(id, "name"), k(id, "category"), k(id, "products"), k(id, "restrictions")); ui[k(id, "open")] = false; }), "Saved");
    const body = () => ({ name: val(k(id, "name"), b?.name), category: val(k(id, "category"), b?.category), products: val(k(id, "products"), b?.products), restrictions: val(k(id, "restrictions"), b?.restrictions) });
    return h("div", { class: "stack" },
      h("div", { class: "row" }, h("div", { class: "grow" }, h("label", {}, "Name"), field(k(id, "name"), b?.name)), h("div", { class: "grow" }, h("label", {}, "Category"), field(k(id, "category"), b?.category, { placeholder: "e.g. telecom, groceries, beer" }))),
      h("label", {}, "Products"), field(k(id, "products"), b?.products, { area: true, rows: 2 }),
      h("label", {}, "Restrictions"), field(k(id, "restrictions"), b?.restrictions, { area: true, rows: 3, placeholder: "What the brand never allows" }),
      h("div", { class: "row" }, h("button", { class: "primary", onclick: save }, b ? "Save" : "Add brand"),
        b ? h("button", { class: "ghost", onclick: () => { ui[k(id, "open")] = false; render(); } }, "Cancel") : null));
  };
  return h("div", {},
    h("div", { class: "roster-head" }, h("div", {}, h("h1", {}, "Brands"), h("p", { class: "muted" }, `${data.brands.length} brand(s)`))),
    h("div", { class: "cols" },
      h("section", { class: "panel" }, h("h2", {}, "Brands"),
        data.brands.length ? h("table", {}, h("tr", {}, h("th", {}, "Name"), h("th", {}, "Category"), h("th", {}, "Products"), h("th", {}, "Restrictions"), h("th", {})),
          data.brands.map((b) => ui[k(b.id, "open")] ? h("tr", {}, h("td", { colspan: 5 }, form(b))) : h("tr", {},
            h("td", {}, h("strong", {}, b.name)), h("td", {}, b.category || "—"), h("td", { class: "small" }, b.products || "—"), h("td", { class: "small" }, b.restrictions || "—"),
            h("td", {}, h("button", { class: "ghost", onclick: () => { ui[k(b.id, "open")] = true; render(); } }, "Edit"),
              h("button", { class: "ghost danger", onclick: () => confirm(`Remove ${b.name} from the list? Activations keep their copy.`) && act(() => api("DELETE", `/api/brands/${b.id}`)) }, "Remove")))))
          : h("p", { class: "muted" }, "No brands yet.")),
      h("section", { class: "panel" }, h("h2", {}, "Add a brand"), form(null))));
}

// ---------- activations ----------
function renderActivations() {
  if (!data) return h("p", { class: "muted" }, "Loading…");
  if (data.error) return h("p", { class: "gate" }, data.error);
  const st = { clear: ["ok", "Check clear"], notices: ["wait", "Check: things to decide"], stopped: ["no", "Stopped by the rules"], running: ["wait", "Checking…"], failed: ["no", "Check failed"] };
  return h("div", {},
    h("div", { class: "roster-head" }, h("div", {}, h("h1", {}, "Activations"), h("p", { class: "muted" }, "A brand, one talent (or two for a crossover), a brief.")),
      h("div", { class: "spacer" }), h("a", { href: "#/activations/new" }, h("button", { class: "primary" }, "New activation"))),
    data.activations.length ? h("div", { class: "grid" }, data.activations.map((a) => h("a", { class: "actcard", href: `#/a/${a.id}` },
      h("div", { class: "tname" }, a.brand?.name || "—", " × ", a.talents.map((t) => t.name).join(" & ")),
      h("div", { class: "tmeta" }, `brief v${a.briefVersion} · ${a.ideas} beginnings · ${a.treatments} treatment version(s)`),
      a.checkStatus ? h("span", { class: `mark ${st[a.checkStatus]?.[0] === "ok" ? "ok" : "no"}`, style: "align-self:flex-start" }, st[a.checkStatus]?.[1] || a.checkStatus) : null)))
      : h("div", { class: "empty panel" }, h("h2", {}, "No activations yet"), h("p", {}, "Add a brand, then start one.")));
}
function renderNewActivation() {
  if (!data) return h("p", { class: "muted" }, "Loading…");
  if (data.error) return h("p", { class: "gate" }, data.error);
  const sel = (ui.newTalents ||= []);
  const k = (f) => `newact:${f}`;
  const create = () => act(async () => {
    const r = await api("POST", "/api/activations", { brand_id: val(k("brand"), data.brands[0]?.id), talent_ids: sel, brief: val(k("brief")), required: val(k("required")), allowed: val(k("allowed")), not_claimed: val(k("not")),
      language: val(k("language"), "Romanian"), length_s: val(k("length")), assumed: val(k("assumed")) });
    clear(k("brief"), k("required"), k("allowed"), k("not"), k("language"), k("length"), k("assumed")); ui.newTalents = [];
    location.hash = `#/a/${r.id}`;
  });
  if (!data.brands.length) return h("div", { class: "panel" }, h("h2", {}, "First add a brand"), h("p", {}, h("a", { href: "#/brands" }, "Brands →")));
  return h("div", {},
    h("a", { href: "#/activations", class: "muted small" }, "← Activations"),
    h("h1", { style: "margin:10px 0 16px" }, "New activation"),
    h("div", { class: "cols" },
      h("section", { class: "panel" },
        h("h2", {}, "Brand"),
        h("select", { onchange: (e) => { drafts[k("brand")] = e.target.value; } }, data.brands.map((b) => h("option", { value: b.id, selected: val(k("brand"), data.brands[0].id) === b.id }, `${b.name}${b.category ? ` — ${b.category}` : ""}`))),
        h("h2", { style: "margin-top:18px" }, "Talent"), h("p", { class: "muted small" }, "One, or two for a crossover. A talent that isn’t ready can’t be chosen; the reason is shown."),
        data.talents.map((t) => {
          const ok = t.readiness.usable, on = sel.includes(t.id);
          const why = [...t.readiness.blocked, ...["avatar", "dna", "rules"].filter((x) => !t.readiness[x].ok).map((x) => `${x === "dna" ? "DNA" : x[0].toUpperCase() + x.slice(1)}: ${t.readiness[x].why}`)];
          return h("label", { class: `pick-talent${ok ? "" : " disabled"}` },
            h("input", { type: "checkbox", checked: on, disabled: !ok || (!on && sel.length >= 2), onchange: (e) => { e.target.checked ? sel.push(t.id) : sel.splice(sel.indexOf(t.id), 1); render(); } }),
            t.avatar_image_id ? h("img", { src: `/media/${t.avatar_image_id}` }) : null,
            h("div", {}, h("strong", {}, t.name || "Untitled"), ok ? null : h("div", { class: "small no", style: "color:var(--no)" }, why.join(" "))));
        })),
      h("section", { class: "panel" },
        h("h2", {}, "The brief"), h("p", { class: "muted small" }, "Paste it exactly as the client sent it; it is passed on verbatim. You can split it into the three lists now or after (Claude can help)."),
        field(k("brief"), "", { area: true, rows: 10, placeholder: "The brand’s brief…" }),
        briefListFields(k), h("button", { class: "primary", style: "margin-top:14px", disabled: !sel.length, onclick: create }, "Create activation and check the rules"))));
}
function briefListFields(k, b) {
  return h("div", {},
    h("div", { class: "cols" },
      h("div", {}, h("label", {}, "Language"), field(k("language"), b ? b.language : "Romanian")),
      h("div", {}, h("label", {}, "Length in seconds (empty: the idea decides)"), field(k("length"), b && b.length_s != null ? String(b.length_s) : "", { type: "number" }))),
    h("label", {}, "REQUIRED — exact wording, one item per line (it must appear exactly so)"), field(k("required"), b ? b.required.join("\n") : "", { area: true, rows: 3 }),
    h("label", {}, "ALLOWED — may be said, needn’t be"), field(k("allowed"), b ? b.allowed.join("\n") : "", { area: true, rows: 3 }),
    h("label", {}, "NOT TO BE CLAIMED — limits claims, not imagination"), field(k("not"), b ? b.not_claimed.join("\n") : "", { area: true, rows: 3 }),
    h("label", {}, "ASSUMED — things we guessed, to confirm (one per line)"), field(k("assumed"), b ? b.assumed.join("\n") : "", { area: true, rows: 2 }));
}
function conflictList(c) {
  if (!c) return null;
  const row = (x, cls) => h("div", { class: `conflict ${cls}` }, h("strong", {}, cls === "stop" ? "Stops: " : cls === "notice" ? "Decide: " : ""),
    x.talent ? `${x.talent} — ` : "", x.rule, ". ", x.why, x.quote ? h("div", {}, "In the brief: ", h("q", {}, x.quote)) : null);
  return h("div", {}, c.stops.map((x) => row(x, "stop")), c.notices.map((x) => row(x, "notice")), (c.info || []).map((x) => row(x, "info")),
    !c.stops.length && !c.notices.length ? h("div", { class: "conflict info" }, "No conflict with the talent’s rules.") : null);
}
function renderActivation() {
  if (!data) return h("p", { class: "muted" }, "Loading…");
  if (data.error) return h("div", {}, h("p", { class: "gate" }, data.error), h("a", { href: "#/activations" }, "← Activations"));
  const A = data.activation, cur = data.briefs[0];
  const ready = cur && ["clear", "notices"].includes(cur.check_status) && !data.checkStale && data.talents.every((t) => t.readiness.usable);
  const why = !cur ? "No brief." : cur.check_status === "stopped" ? "The rule check stopped this brief." : cur.check_status === "running" ? "The rule check is running." : cur.check_status === "failed" ? "The rule check failed." : data.checkStale ? "Something changed since the check; check again." : !data.talents.every((t) => t.readiness.usable) ? "A talent is no longer ready." : "";
  return h("div", {},
    h("a", { href: "#/activations", class: "muted small" }, "← Activations"),
    h("div", { class: "thead", style: "margin-top:10px" },
      h("div", { class: "row" }, data.talents.map((t) => h("a", { href: `#/t/${t.id}/who`, class: "face" }, face(t.avatar_image_id, t.name)))),
      h("div", { class: "title" }, h("h1", {}, A.brand?.name, " × ", data.talents.map((t) => t.name).join(" & ")),
        h("div", { class: "muted" }, [A.brand?.category, data.talents.length > 1 ? "crossover" : null].filter(Boolean).join(" · "), ` · Claude on this activation ≈ ${usd(data.costs.usd)}`))),
    autoPanel(ready, why),
    briefPanel(cur),
    musicPanel(),
    checkPanel(cur),
    h("div", { class: "cols", style: "margin-top:16px" }, wishesPanel(), filesPanel()),
    h("details", { style: "margin-top:16px" }, h("summary", {}, h("strong", {}, "By hand (every step)")),
      ideasPanel(ready, why),
      producerPanel(),
      treatmentsPanel(ready, why),
      filmPanel(ready, why),
      editPanel()));
}
function briefPanel(cur) {
  const k = (f) => `brief:${data.activation.id}:${f}`;
  const editing = ui[k("edit")];
  const shown = data.briefs.find((b) => b.id === ui[k("show")]) || cur;
  const split = data.jobs.find((j) => j.kind === "split_brief" && j.status === "done" && j.payload.briefId === shown.id);
  const useSplit = () => { const r = split.result; drafts[k("required")] = r.required.map((x) => x.text).join("\n"); drafts[k("allowed")] = r.allowed.map((x) => x.text).join("\n"); drafts[k("not")] = r.not_claimed.map((x) => x.text).join("\n"); ui[k("edit")] = true; render(); };
  const save = () => act(() => api("POST", `/api/activations/${data.activation.id}/briefs`, { brief: val(k("brief"), cur.text), required: val(k("required"), cur.required.join("\n")), allowed: val(k("allowed"), cur.allowed.join("\n")), not_claimed: val(k("not"), cur.not_claimed.join("\n")), brand_id: val(k("brand"), data.activation.brand_id),
      language: val(k("language"), cur.language), length_s: val(k("length"), cur.length_s != null ? String(cur.length_s) : ""), assumed: val(k("assumed"), cur.assumed.join("\n")) })
    .then(() => { clear(k("brief"), k("required"), k("allowed"), k("not"), k("brand"), k("language"), k("length"), k("assumed")); ui[k("edit")] = false; ui[k("show")] = null; }), "Saved as a new version; checking the rules");
  return h("section", { class: "panel" },
    h("div", { class: "panel-head" }, h("h2", {}, "Brief"),
      h("select", { onchange: (e) => { ui[k("show")] = e.target.value; render(); } }, data.briefs.map((b) => h("option", { value: b.id, selected: b.id === shown.id }, `v${b.version}${b.id === cur.id ? " (current)" : ""} · ${fmtTime(b.created_at)}`))),
      h("div", { class: "spacer" }),
      editing ? null : h("button", { onclick: () => act(() => api("POST", `/api/briefs/${shown.id}/split`), "Claude is splitting the brief") }, "Ask Claude to split it into the three lists"),
      editing ? null : h("button", { class: "primary", onclick: () => { ui[k("edit")] = true; render(); } }, "Edit as a new version")),
    jobLines(["split_brief"]),
    split && !editing ? h("div", { class: "notice" }, h("strong", {}, "Claude’s split (quoted from the brief; anything not found word for word is marked):"),
      h("div", { class: "cols", style: "margin-top:8px" }, ...[["REQUIRED", "required"], ["ALLOWED", "allowed"], ["NOT TO BE CLAIMED", "not_claimed"]].map(([l, key]) => h("div", { class: "list-col" }, h("h3", {}, l),
        h("ul", {}, split.result[key].length ? split.result[key].map((x) => h("li", {}, x.text, x.verbatim ? "" : h("strong", { style: "color:var(--no)" }, " — not word for word in the brief"))) : h("li", { class: "muted" }, "(none)"))))),
      h("button", { style: "margin-top:8px", onclick: useSplit }, "Use these lists (then save as a new version)")) : null,
    editing ? h("div", {},
      h("label", {}, "Brand"), h("select", { onchange: (e) => { drafts[k("brand")] = e.target.value; } }, data.brands.map((b) => h("option", { value: b.id, selected: val(k("brand"), data.activation.brand_id) === b.id }, b.name))),
      h("label", {}, "The brief, exactly as the client sent it"), field(k("brief"), cur.text, { area: true, rows: 10 }),
      briefListFields(k, cur),
      h("div", { class: "row", style: "margin-top:12px" }, h("button", { class: "primary", onclick: save }, "Save as a new version"),
        h("button", { class: "ghost", onclick: () => { ui[k("edit")] = false; clear(k("brief"), k("required"), k("allowed"), k("not"), k("language"), k("length"), k("assumed")); render(); } }, "Cancel")))
    : h("div", { class: "cols" },
      h("div", {}, h("div", { class: "verbatim" }, shown.text)),
      h("div", { class: "list-col" }, h("p", { class: "small" }, `Language: ${shown.language} · Length: ${shown.length_s != null ? `${shown.length_s} s` : "the idea decides"}`),
        [["REQUIRED", shown.required], ["ALLOWED", shown.allowed], ["NOT TO BE CLAIMED", shown.not_claimed], ["ASSUMED — to confirm", shown.assumed]].map(([l, xs]) => h("div", {}, h("h3", {}, l),
        h("ul", {}, xs.length ? xs.map((x) => h("li", { style: "white-space:pre-wrap" }, x)) : h("li", { class: "muted" }, "(none)")))),
        h("p", { class: "muted small", style: "margin-top:10px" }, `Brand as recorded with this version: ${shown.brand.name}${shown.brand.category ? ` (${shown.brand.category})` : ""}${shown.brand.restrictions ? ` · restrictions: ${shown.brand.restrictions}` : ""}`))));
}
// ---------- music, chosen per film at the brief ----------
const mmss = (x) => { const v = Math.max(0, Number(x) || 0); return `${Math.floor(v / 60)}:${(v % 60).toFixed(1).padStart(4, "0")}`; };
function waveform(songId, seconds, start, end, onPick) {
  const W = 760, H = 80;
  const c = h("canvas", { width: W, height: H, class: "waveform" });
  const pk = ui[`peaks:${songId}`];
  if (!pk) api("GET", `/api/videos/${songId}/peaks`).then((p) => { ui[`peaks:${songId}`] = p; render(); }).catch((e) => toast(e.message, true));
  const draw = (a, b) => {
    const g = c.getContext("2d");
    g.clearRect(0, 0, W, H);
    const sx = (t) => (t / seconds) * W;
    if (a != null && b != null) { g.fillStyle = "rgba(90,160,120,.25)"; g.fillRect(sx(Math.min(a, b)), 0, Math.abs(sx(b) - sx(a)), H); }
    g.fillStyle = "#7a8a99";
    (pk?.peaks || []).forEach((v, i, arr) => { const x = (i / arr.length) * W, y = v * (H / 2 - 2); g.fillRect(x, H / 2 - y, Math.max(1, W / arr.length - 0.3), 2 * y || 1); });
    if (a != null) { g.fillStyle = "#2a7"; g.fillRect(sx(a) - 1, 0, 2, H); }
    if (b != null) { g.fillStyle = "#c53"; g.fillRect(sx(b) - 1, 0, 2, H); }
  };
  setTimeout(() => draw(start, end));
  let from = null;
  const t = (e) => { const r = c.getBoundingClientRect(); return Math.round(Math.min(1, Math.max(0, (e.clientX - r.left) / r.width)) * seconds * 10) / 10; };
  c.addEventListener("mousedown", (e) => { from = t(e); draw(from, from); });
  c.addEventListener("mousemove", (e) => { if (from != null) draw(from, t(e)); });
  const done = (e) => { if (from == null) return; const to = t(e); const a = Math.min(from, to), b = Math.max(from, to); from = null; if (b - a >= 0.5) onPick(a, b); else draw(start, end); };
  c.addEventListener("mouseup", done); c.addEventListener("mouseleave", done);
  return c;
}
function musicPanel() {
  const M = data.music;
  if (!M) return null;
  const A = data.activation, k = (f) => `music:${A.id}:${f}`, cur = M.choice;
  const kind = val(k("kind"), cur.kind);
  const song = M.songs.find((s) => s.id === val(k("song"), cur.song_id || M.songs[0]?.id)) || null;
  const start = Number(val(k("start"), cur.song_id === song?.id && cur.start_s != null ? cur.start_s : 0));
  const end = Number(val(k("end"), cur.song_id === song?.id && cur.end_s != null ? cur.end_s : Math.min(song?.probe.seconds || 0, 30)));
  const save = () => act(() => api("PUT", `/api/activations/${A.id}/music`, { kind, note: val(k("note"), cur.note || ""), song_id: song?.id, start_s: start, end_s: end, tempo_bpm: val(k("bpm"), cur.tempo_bpm ?? ""),
    title: val(k("title"), cur.title || ""), rights_confirmed: val(k("rights"), !!cur.rights_confirmed), confirmed_by: val(k("who"), cur.confirmed_by || "") })
    .then((r) => { if (r.unchanged) toast("Nothing changed"); clear(...["kind", "note", "song", "start", "end", "bpm", "title", "rights", "who"].map(k)); }), "Music saved as a new version");
  const upload = async (f) => {
    ui.musicUp = `Uploading ${f.name}…`; render();
    try {
      const r = await fetch(`/api/activations/${A.id}/videos?song=1&name=${encodeURIComponent(f.name)}`, { method: "POST", body: f, headers: { "content-type": "application/octet-stream" } });
      const j = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(j.error || `HTTP ${r.status}`);
      drafts[k("song")] = j.id; clear(k("start"), k("end")); toast(`${f.name} uploaded`);
    } catch (e) { toast(`${f.name}: ${e.message}`, true); }
    ui.musicUp = null; await refresh();
  };
  const playFragment = () => { const a = document.getElementById(`mus-audio-${A.id}`); if (!a) return; a.currentTime = start; a.play(); const stop = () => { if (a.currentTime >= end) { a.pause(); a.removeEventListener("timeupdate", stop); } }; a.addEventListener("timeupdate", stop); };
  const desc = { none: "Only voices and the sounds of each place. Music, if any, is added in editing or when posting.", scene: "Someone plays or sings it in the film (a band, a radio); the video model makes it, and it can't be taken out afterwards.", client: "You upload the client's song and pick the fragment; it is laid on in editing, and the video model makes no music." };
  return h("section", { class: "panel" },
    h("div", { class: "panel-head" }, h("h2", {}, "Music"), h("span", { class: "muted small" }, `Seedance makes picture, voices, sounds and music in one track, and music it makes can't be taken out afterwards, so it's chosen here, per film. Now: ${cur.label}${cur.version ? ` (v${cur.version})` : " (the default)"}.`)),
    M.locked ? h("div", { class: "conflict info" }, M.locked) : null,
    h("div", { class: "music-kinds" }, Object.entries(M.kinds).map(([key, label]) => h("label", { class: "inline music-kind" },
      h("input", { type: "radio", name: `music-${A.id}`, checked: kind === key, disabled: !!M.locked, onchange: () => { drafts[k("kind")] = key; render(); } }), h("strong", {}, label), h("span", { class: "muted small" }, ` — ${desc[key]}`)))),
    kind === "scene" ? h("div", {}, h("label", {}, "What is played or sung (optional; shown on the cards)"), field(k("note"), cur.note || "", { placeholder: "e.g. lăutari play a sârbă in the hall" })) : null,
    kind === "client" ? h("div", { class: "music-client" },
      h("div", { class: "row" },
        M.songs.length ? h("select", { disabled: !!M.locked, onchange: (e) => { drafts[k("song")] = e.target.value; clear(k("start"), k("end")); render(); } }, M.songs.map((s) => h("option", { value: s.id, selected: s.id === song?.id }, `${s.name} · ${mmss(s.probe.seconds)}`))) : h("span", { class: "muted small" }, "No song uploaded yet."),
        M.locked ? null : h("label", { class: "inline" }, "Upload the client's song", h("input", { type: "file", accept: "audio/*,.wav,.mp3,.m4a,.aac,.flac,.ogg", onchange: (e) => e.target.files[0] && upload(e.target.files[0]) })),
        ui.musicUp ? h("span", { class: "muted small" }, ui.musicUp) : null),
      song ? h("div", {},
        h("p", { class: "small" }, "Drag across the waveform to pick the fragment."),
        waveform(song.id, song.probe.seconds, start, end, (a, b) => { drafts[k("start")] = String(a); drafts[k("end")] = String(b); render(); }),
        h("div", { class: "row small" }, `Fragment: ${mmss(start)} – ${mmss(end)} (${(end - start).toFixed(1)} s)`,
          h("label", { class: "inline" }, "Start (s)", field(k("start"), String(start), { type: "number" })), h("label", { class: "inline" }, "End (s)", field(k("end"), String(end), { type: "number" })),
          h("button", { class: "ghost", onclick: playFragment }, "▶ Play the fragment"), h("audio", { id: `mus-audio-${A.id}`, src: `/videos/${song.id}`, preload: "metadata" })),
        h("div", { class: "row" }, h("label", { class: "inline" }, "Title (optional)", field(k("title"), cur.title || "")), h("label", { class: "inline" }, "Tempo, BPM (if known)", field(k("bpm"), cur.tempo_bpm != null ? String(cur.tempo_bpm) : "", { type: "number" }))),
        h("label", { class: "inline" }, h("input", { type: "checkbox", checked: val(k("rights"), !!cur.rights_confirmed), onchange: (e) => { drafts[k("rights")] = e.target.checked; } }), " The client confirmed the rights to the master and the composition"),
        h("label", { class: "inline" }, "Confirmed by", field(k("who"), cur.confirmed_by || "", { placeholder: "name, role, how (e.g. email of 10 Dec)" }))) : null) : null,
    M.locked ? null : h("div", { class: "row", style: "margin-top:8px" }, h("button", { class: "primary", onclick: save }, "Save the music choice"),
      h("span", { class: "muted small" }, "The author and the director get it as a fact. It can change until a video is bought.")),
    M.history.length > 1 ? h("details", {}, h("summary", { class: "small" }, `Earlier choices (${M.history.length - 1})`), h("ul", { class: "small" }, M.history.slice(1).map((m) => h("li", {}, `v${m.version} · ${fmtTime(m.created_at)} · ${m.label}${m.song ? `: ${m.song.name}, ${mmss(m.start_s)}–${mmss(m.end_s)}, confirmed by ${m.confirmed_by}` : m.note ? `: ${m.note}` : ""}`)))) : null);
}
function checkPanel(cur) {
  if (!cur) return null;
  const label = { running: "Checking the brief against the rules…", clear: "Clear", notices: "Things for you to decide — nothing stops it", stopped: "Stopped", failed: "The check failed", pending: "Waiting" }[cur.check_status];
  return h("section", { class: "panel" },
    h("div", { class: "panel-head" }, h("h2", {}, "Rule check"), h("span", { class: `status ${cur.check_status === "stopped" || cur.check_status === "failed" ? "no" : cur.check_status === "clear" ? "ok" : ""}` }, label),
      h("div", { class: "spacer" }), h("button", { onclick: () => act(() => api("POST", `/api/briefs/${cur.id}/check`), "Checking again") }, "Check again")),
    h("p", { class: "muted small" }, "Banned topics and brands, and exclusivities, for each talent, against this brief and brand. A banned topic or brand, or an exclusivity with another brand in the same category that hasn’t ended, stops it; anything less is shown and you decide."),
    data.checkStale ? h("div", { class: "conflict notice" }, "The brief, the brand or a talent’s rules changed since this check (or an end date has passed). Check again before going on.") : null,
    cur.check_status === "running" ? h("div", { class: "job-line" }, h("span", { class: "spin" }), "Checking") : conflictList(cur.check),
    cur.check_status === "failed" ? (data.jobs.find((j) => j.kind === "check_brief" && j.status === "failed")?.error || "") : null);
}
function wishesPanel() {
  const k = `wish:${data.activation.id}`;
  const add = () => act(() => api("POST", `/api/activations/${data.activation.id}/wishes`, { text: val(k) }).then(() => clear(k)));
  return h("section", { class: "panel" }, h("h2", {}, "Wishes"), h("p", { class: "muted small" }, "In your own words. Every later idea and treatment gets them exactly as typed."),
    h("ul", { class: "dna-list" }, data.wishes.map((w) => h("li", {}, h("div", { class: "t", style: "white-space:pre-wrap" }, w.text), h("div", { class: "acts" }, h("button", { class: "ghost danger", onclick: () => act(() => api("DELETE", `/api/wishes/${w.id}`)) }, "Remove"))))),
    field(k, "", { area: true, rows: 2, placeholder: "e.g. I want it to start in silence…" }), h("button", { style: "margin-top:8px", onclick: add }, "Add wish"));
}
function filesPanel() {
  const input = h("input", { type: "file", multiple: true, accept: ".txt,.md,.csv,.pdf,.png,.jpg,.jpeg,.webp", style: "display:none", onchange: async (e) => {
    for (const f of e.target.files) {
      const dataUrl = await new Promise((res) => { const r = new FileReader(); r.onload = () => res(r.result); r.readAsDataURL(f); });
      await act(() => api("POST", `/api/activations/${data.activation.id}/files`, { name: f.name, dataUrl }), `Uploaded ${f.name}`);
    }
  } });
  return h("section", { class: "panel" }, h("h2", {}, "Files"), h("p", { class: "muted small" }, "Text, PDF or pictures. Ideas and treatments read them; each is stored once with its hash."),
    h("ul", { class: "dna-list" }, data.files.map((f) => h("li", {}, h("div", { class: "t" }, f.name, h("span", { class: "muted small" }, ` · ${Math.round(f.bytes / 1024)} KB · sha256 ${f.sha256.slice(0, 12)}…`)),
      h("div", { class: "acts" }, h("button", { class: "ghost danger", onclick: () => act(() => api("DELETE", `/api/files/${f.id}`)) }, "Remove"))))),
    input, h("button", { onclick: () => input.click() }, "Upload a file"));
}
function ideasPanel(ready, why) {
  const k = (f) => `ideas:${data.activation.id}:${f}`;
  const runs = [];
  for (const i of data.ideas) { let r = runs.find((x) => x.id === i.run_id); if (!r) runs.push(r = { id: i.run_id, at: i.created_at, items: [] }); r.items.push(i); }
  runs.forEach((r) => r.items.sort((a, b) => a.sort - b.sort)); // shuffled once, when they arrived: order says nothing
  const pending = data.jobs.filter((j) => j.kind === "beginnings" && (j.status === "queued" || j.status === "running")).length;
  const ask = () => act(() => api("POST", `/api/activations/${data.activation.id}/ideas`, { start: !!ui[k("start")] }), "Three calls are writing beginnings");
  return h("section", { class: "panel", style: "margin-top:16px" },
    h("div", { class: "panel-head" }, h("h2", {}, "Beginnings"), h("span", { class: "muted small" }, "Three independent calls, put together and shuffled. Stop at one, or at none and ask for more.")),
    h("div", { class: "row" },
      h("button", { class: "accent", disabled: !ready, title: why, onclick: ask }, runs.length ? "Ask for more" : "Ask for beginnings"),
      h("label", { class: "inline", title: "A thing picked at random, from your list and mine; the call may leave it behind." },
        h("input", { type: "checkbox", checked: !!ui[k("start")], onchange: (e) => { ui[k("start")] = e.target.checked; } }), "Give one of the three a starting point"),
      ready ? null : h("span", { class: "muted small" }, why)),
    pending ? h("div", { class: "job-line" }, h("span", { class: "spin" }), `${pending} of the calls still writing; cards appear as each one finishes`) : null,
    jobLines(["beginnings", "ideas"], (j) => j.status === "failed"),
    runs.map((r, n) => {
      const info = data.runs[r.id];
      return h("div", { style: "margin-top:16px" },
        h("div", { class: "muted small", style: "margin-bottom:6px" }, `${fmtTime(r.at)} · ${r.items.length} beginnings`,
          info ? ` from ${info.calls} call(s) · ${usd(info.usd)}` : "", info?.start ? ` · one call had a starting point: “${info.start}”` : ""),
        n === 0 || ui[k(`open:${r.id}`)] ? h("div", { class: "idea-grid" }, r.items.map((i) => h("div", { class: "idea" },
          h("div", { class: "text" }, i.text),
          i.dna_used.length ? h("div", { class: "dna" }, "Uses: ", i.dna_used.map((d) => h("span", {}, d))) : null,
          h("button", { style: "align-self:flex-start;margin-top:auto", disabled: !ready, title: why, onclick: () => act(() => api("POST", `/api/activations/${data.activation.id}/treatments/generate`, { idea_id: i.id }), "The author is working on it") }, "Make this one"),
          h("button", { class: "accent", style: "align-self:flex-start", disabled: !ready, title: why || "The producer runs the rest by itself, stopping at the storyboard, the price card and listening. It never buys anything.",
            onclick: () => act(() => api("POST", `/api/activations/${data.activation.id}/producer`, { idea_id: i.id, storyboard: !ui.prodNoStoryboard }), "The producer is on it") }, "Produce this"))))
          : h("button", { class: "ghost", onclick: () => { ui[k(`open:${r.id}`)] = true; render(); } }, "Show these"));
    }));
}
// ---------- the pipeline: three scripts, you pick one, the film is made by itself ----------
function autoPanel(ready, why) {
  const R = data.scriptsData?.run;
  const P = (data.prodData?.runs || []).find((r) => r.options?.auto);
  const working = R?.status === "running";
  const make = () => act(() => api("POST", `/api/activations/${data.activation.id}/scripts`), "Writing three scripts");
  const step = P ? P.steps.at(-1) : null;
  return h("section", { class: "panel", style: "margin-top:16px" },
    h("div", { class: "panel-head" }, h("h2", {}, "Film"), h("span", { class: "muted small" }, "Three scripts from the brief; you pick one and press Generate. That click buys the film (video, then the talent's lines in their own voice), within the cap. Everything else runs by itself, to the labelled export.")),
    h("div", { class: "row" }, h("button", { class: "accent", disabled: !ready || working, title: why, onclick: make }, R ? "Three new scripts" : "Write three scripts"),
      working ? h("span", { class: "job-line", style: "margin:0" }, h("span", { class: "spin" }), R.job?.live || "working") : null,
      R?.status === "failed" ? h("span", { class: "gate small" }, R.error) : null),
    R?.picks?.length ? h("div", { class: "idea-grid", style: "margin-top:10px" }, R.picks.map((p, i) => h("div", { class: "idea" },
      h("strong", {}, `Script ${i + 1}`), h("div", { class: "muted small" }, p.differs),
      p.treatment ? h("div", { class: "text verbatim", style: "max-height:420px;overflow:auto" }, p.treatment.text) : h("div", { class: "muted small" }, p.status === "running" ? "being written…" : p.status === "questions" ? "the author has a question (By hand → Treatments)" : p.status || ""),
      p.treatment ? h("button", { class: "primary", style: "align-self:flex-start;margin-top:auto", disabled: !!P && !["done", "failed"].includes(P.status),
        onclick: () => confirm("Generate this film? This click buys the video and the readings in the talent's voice (within the cap).") && act(() => api("POST", `/api/scripts/${R.id}/generate`, { conversation: p.conversation }), "Generating") }, "Generate") : null))) : null,
    P ? h("div", { style: "margin-top:12px" },
      h("div", { class: "row" }, h("strong", {}, P.status === "done" ? "Done" : P.status === "failed" ? "Failed" : P.stop === "answer" ? "Needs your answer (By hand → Producer)" : P.stop === "video" ? "The video is being made" : "Working"),
        P.status === "running" && P.job ? h("span", { class: "job-line", style: "margin:0" }, h("span", { class: "spin" }), P.job.live || P.phase) : null,
        P.status === "failed" ? h("button", { onclick: () => act(() => api("POST", `/api/producer/${P.id}/go-on`), "Going on") }, "Try to go on") : null),
      step ? h("div", { class: "small muted" }, `${step.step} · ${step.action}${step.why ? `: ${step.why}` : ""}`) : null,
      P.export?.status === "done" ? h("video", { src: `/exports/${P.export.id}`, controls: true, style: "max-width:360px;display:block;margin-top:8px" }) : null) : null);
}
// ---------- the producer (docs/craft/producer.md) ----------
const PROD_STATUS = { running: "working", stopped: "stopped for you", paused: "you stepped in: waiting", done: "done", failed: "failed" };
const STOP_NAME = { storyboard: "1 · the storyboard", price: "2 · the price card", listening: "3 · listening", answer: "an answer only you can give" };
function producerPanel() {
  const P = data.prodData;
  if (!P) return null;
  return h("section", { class: "panel", style: "margin-top:16px" },
    h("div", { class: "panel-head" }, h("h2", {}, "Producer"), h("span", { class: "muted small" }, "From a beginning (“Produce this”), it runs the rest with the pieces below and their exact prompts. It stops at the storyboard, the price card and listening, and when only you can answer. It never approves, sends or buys anything.")),
    h("label", { class: "inline small" }, h("input", { type: "checkbox", checked: !!ui.prodNoStoryboard, onchange: (e) => { ui.prodNoStoryboard = e.target.checked; render(); } }), "For the next run: don't stop at the storyboard"),
    P.runs.length ? P.runs.map((r, i) => producerRun(r, i === 0)) : h("p", { class: "muted" }, "No run yet. Pick a beginning and press “Produce this”."));
}
function producerRun(r, first) {
  const k = (f) => `prod:${r.id}:${f}`;
  const open = ui[k("open")] ?? first;
  const F = data.filmData;
  const film = r.state.film_id ? F.films.find((f) => f.id === r.state.film_id) : null;
  const ask = r.state.asking;
  const askConv = ask?.conversation ? [...(data.conversations || []), ...(F.conversations || []), ...(data.prepData?.conversations || [])].find((c) => c.id === ask.conversation) : null;
  const lastA = askConv ? [...askConv.messages].reverse().find((m) => m.role === "assistant") : null;
  const question = ask?.step === "producer" ? ask.what : lastA ? lastA.text.split(/^[ \t*`]*@@QUESTIONS.*$/m).pop().trim() : null;
  const stepRow = (s) => h("div", { class: `prod-step ${s.action.replace(/\s+/g, "-")}` },
    h("span", { class: "muted small" }, fmtTime(s.at)), " ", h("strong", {}, s.step), " · ", h("span", {}, s.action),
    s.why ? h("div", { class: "msg-text small" }, s.why) : null,
    s.detail?.told ? h("div", { class: "small" }, h("em", {}, "Told, as it is: "), s.detail.told) : null,
    s.detail?.text ? h("div", { class: "small" }, h("em", {}, "Your words: "), s.detail.text) : null,
    s.detail?.usd != null ? h("span", { class: "muted small" }, ` (Claude ${usd(s.detail.usd)})`) : null);
  const head = h("div", { class: "conv-head" },
    h("strong", {}, `Run ${fmtTime(r.created_at)}`),
    h("span", { class: `status ${r.status === "done" ? "ok" : r.status === "failed" ? "no" : ""}` }, PROD_STATUS[r.status] || r.status, r.stop ? ` · stop ${STOP_NAME[r.stop] || r.stop}` : ""),
    r.status === "running" && r.job ? h("span", { class: "job-line", style: "margin:0" }, h("span", { class: "spin" }), r.job.live || r.phase) : null,
    h("span", { class: "muted small" }, `Claude so far ≈ ${usd(r.usd.all_claude)} (the producer's own calls ${usd(r.usd.producer)})`),
    h("div", { class: "spacer" }),
    h("label", { class: "inline small" }, h("input", { type: "checkbox", checked: r.options.storyboard !== false, onchange: (e) => act(() => api("PATCH", `/api/producer/${r.id}`, { storyboard: e.target.checked }), "Saved") }), "stop at the storyboard"),
    ["running", "stopped"].includes(r.status) && r.stop !== "listening" ? h("button", { class: "ghost", onclick: () => act(() => api("POST", `/api/producer/${r.id}/pause`), "It waits; go on by hand or press Go on") }, "Step in") : null,
    (["paused", "failed"].includes(r.status) || (r.status === "stopped" && r.stop === "storyboard")) ? h("button", { class: "primary", onclick: () => act(() => api("POST", `/api/producer/${r.id}/go-on`), "Going on") }, "Go on") : null,
    r.stop === "listening" ? h("button", { onclick: () => act(() => api("POST", `/api/producer/${r.id}/done`), "Done") }, "Done: I've listened") : null,
    h("button", { class: "ghost", onclick: () => { ui[k("open")] = !open; render(); } }, open ? "Hide" : "Show"));
  if (!open) return h("div", { class: `conv ${r.status}` }, head);
  return h("div", { class: `conv ${r.status}` }, head,
    r.stop === "answer" && question != null ? h("div", { class: "notice" }, h("strong", {}, ask.what), h("div", { class: "msg-text" }, question),
      ask.kind !== "pictures" || askConv?.status !== "waiting" ? [field(k("answer"), "", { area: true, rows: 3, placeholder: "Your answer goes back exactly as typed" }),
        h("button", { class: "primary", style: "margin-top:6px", onclick: () => act(() => api("POST", `/api/producer/${r.id}/answer`, { text: val(k("answer")) }).then(() => clear(k("answer"))), "Sent") }, "Answer")] : h("p", { class: "small" }, "The card is in the picture preparer's panel (Film → Pictures for the director).")) : null,
    r.stop === "storyboard" || (r.status === "paused" && r.phase === "storyboard") ? storyboardView(r, k) : null,
    r.stop === "price" || (r.state.film_id && r.phase === "price") ? priceView(r, film) : null,
    r.stop === "listening" || r.phase === "done" ? listeningView(r) : null,
    h("details", { open: r.status === "running" || undefined }, h("summary", {}, `Every step it took (${r.steps.length})`), r.steps.map(stepRow)),
    r.producer_conv ? h("details", {}, h("summary", { class: "small" }, "The producer's conversation (what it was shown and what it said)"), h("div", { class: "transcript" }, r.producer_conv.messages.map((m) => m.role === "assistant"
      ? h("div", { class: "msg author" }, h("div", { class: "who" }, "The producer"), markedText(m.text)) : h("details", { class: "msg given" }, h("summary", {}, `Shown${m.pictures ? ` (with ${m.pictures} pictures)` : ""}`), h("div", { class: "msg-text" }, m.text))))) : null);
}
function storyboardView(r, k) {
  return h("div", { class: "notice" }, h("strong", {}, "The storyboard: the film's pictures in the order the director will get them, with what each is for. This is the film before it costs anything."),
    h("div", { class: "row", style: "flex-wrap:wrap;align-items:flex-start;gap:12px;margin-top:8px" }, r.storyboard.map((p, i) => h("div", { style: "width:240px" },
      h("img", { src: `/media/${p.image_id}`, style: "width:100%;height:auto", onclick: () => lightbox(`/media/${p.image_id}`) }),
      h("div", { class: "small" }, h("strong", {}, `${i + 1}. ${p.name}`), p.avatar ? " · the talent's avatar" : "", h("div", {}, p.note || "")),
      p.versions.length > 1 ? h("div", { class: "row", style: "flex-wrap:wrap;gap:4px" }, p.versions.map((v) => h("div", { style: "width:72px", title: v.label },
        h("img", { src: `/media/${v.image_id}`, style: `width:100%;height:auto;${v.image_id === p.image_id ? "outline:2px solid var(--accent,#c60)" : "cursor:pointer"}`,
          onclick: () => v.image_id !== p.image_id && act(() => api("POST", `/api/producer/${r.id}/storyboard/choose`, { picture_id: p.id, label: v.label }), `“${v.label}” chosen`) }),
        h("div", { class: "small" }, v.label)))) : null,
      r.state.prep_conv ? h("details", {}, h("summary", { class: "small" }, "Ask for a redraw, in your words"), field(k(`redraw:${p.id}`), "", { area: true, rows: 2 }),
        h("button", { class: "small", onclick: () => act(() => api("POST", `/api/producer/${r.id}/storyboard/redraw`, { label: p.versions.find((v) => v.image_id === p.image_id)?.label || p.name, text: val(k(`redraw:${p.id}`)) }), "Sent to the picture preparer") }, "Redraw")) : null))),
    h("button", { class: "primary", style: "margin-top:10px", onclick: () => act(() => api("POST", `/api/producer/${r.id}/go-on`), "Going on to the director") }, "Go on"));
}
function priceView(r, film) {
  const T = r.treatment;
  return h("div", { class: "notice" }, h("strong", {}, "The price card: everything on one page. The producer never approves or sends anything; when the film comes back it goes on by itself."),
    T ? h("details", { open: true }, h("summary", {}, `The treatment, v${T.version}`), h("div", { class: "verbatim" }, T.text)) : null,
    T?.readers?.length ? h("details", {}, h("summary", {}, "What the readers said"), T.readers.map((x) => h("div", {}, h("h4", {}, x.kind === "critic" ? "The critic" : "The cold viewer"), h("div", { class: "msg-text" }, x.text)))) : null,
    T?.author ? h("details", {}, h("summary", {}, `What the author did${T.earlier ? ` (v${T.earlier} → v${T.version})` : ""}`), h("div", { class: "msg-text" }, T.author)) : null,
    h("h4", {}, "The pictures, in order"), h("div", { class: "row", style: "flex-wrap:wrap;gap:8px" }, r.storyboard.map((p, i) => h("div", { style: "width:140px" }, h("img", { src: `/media/${p.image_id}`, style: "width:100%;height:auto" }), h("div", { class: "small" }, `${i + 1}. ${p.name}`), h("div", { class: "muted small" }, p.note || "")))),
    film ? filmView(film, data.filmData) : h("p", { class: "muted" }, "No film yet."));
}
function listeningView(r) {
  const L = r.state.listen;
  if (!L) return null;
  const VD = data.voiceData;
  return h("div", { class: "notice" }, h("strong", {}, "Listen before anything is final. Nothing paid has been sent; the voice cards are ready and not approved."),
    r.export ? h("video", { src: `/exports/${r.export.id}`, controls: true, style: "max-width:320px;display:block;margin:8px 0" }) : h("p", {}, r.state.edit?.problems ? `Not exported: ${r.state.edit.problems.join(" ")}` : "No export."),
    h("h4", {}, "The lines, as heard on this machine"),
    h("table", { class: "small" }, h("tr", {}, ["Who", "The script", "Heard", "Where", ""].map((x) => h("th", {}, x))),
      L.lines.map((x) => h("tr", {}, h("td", {}, x.who), h("td", {}, x.line), h("td", {}, x.heard || "—"), h("td", {}, x.from != null ? `${x.from.toFixed(2)}–${x.to.toFixed(2)} s` : ""), h("td", { class: x.verdict === "as written" ? "ok" : "no" }, x.verdict)))),
    L.lines.length ? null : h("p", { class: "muted small" }, "The script has no lines."),
    h("p", { class: "muted small" }, `Heard: ${L.heard.map((x) => `“${x.shot}”: ${x.segments.map((s) => s.text).join(" ") || "(nothing)"}`).join(" · ")}`),
    h("h4", {}, "Words on screen, music and the label (the edit made by itself)"), h("ul", { class: "small" }, (L.edit_summary || []).map((l) => h("li", {}, l))),
    h("h4", {}, "The voice repair, prepared"),
    L.cards.length ? L.cards.map((c) => c.error ? h("div", { class: "conflict info small" }, `«${c.line}»: no card: ${c.error}`)
      : (VD?.cards || []).find((x) => x.id === c.card) ? voiceCard(VD.cards.find((x) => x.id === c.card)) : h("div", { class: "small" }, `«${c.line}»: card ${c.card}`)) : h("p", { class: "muted small" }, "No line of the talent's to read."),
    h("p", { class: "muted small" }, "Once a reading is chosen, lay it on its mouth in Editing → Replace a spoken line; the times above are where each line was heard."));
}
function treatmentsPanel(ready, why) {
  const k = (f) => `trt:${data.activation.id}:${f}`;
  const ts = data.treatments;
  const shown = ts.find((t) => t.id === ui[k("show")]) || ts[0];
  const required = data.briefs[0]?.required || [];
  const editing = ui[k("edit")]; // "new" or a treatment id
  const save = () => act(() => api("POST", `/api/activations/${data.activation.id}/treatments`, { text: val(k("text"), editing === "new" ? "" : shown?.text), parent_id: editing === "new" ? null : shown?.id })
    .then((r) => { clear(k("text")); ui[k("edit")] = null; ui[k("show")] = r.id; }), "Saved as a new version");
  const ideaOf = (t) => data.ideas.find((i) => i.id === t.idea_id);
  return h("section", { class: "panel", style: "margin-top:16px" },
    h("div", { class: "panel-head" }, h("h2", {}, "Treatment"), h("span", { class: "muted small" }, "The ad written so that someone could film it. Every save is a new version."), h("div", { class: "spacer" }),
      h("button", { class: "accent", disabled: !ready, title: why, onclick: () => act(() => api("POST", `/api/activations/${data.activation.id}/treatments/generate`, {}), "The author is working on it") }, "Make one straight from the brief"),
      h("button", { onclick: () => { ui[k("edit")] = "new"; clear(k("text")); render(); } }, "Write my own")),
    jobLines(["treatment"], (j) => j.status === "failed"),
    data.conversations.length ? h("div", { class: "convs" }, data.conversations.map((c) => conversationView(c, ts))) : null,
    ts.length ? h("div", { class: "row", style: "margin-bottom:10px" }, h("span", { class: "muted small" }, "Version"),
      h("select", { onchange: (e) => { ui[k("show")] = e.target.value; ui[k("edit")] = null; render(); } }, ts.map((t) => h("option", { value: t.id, selected: t.id === shown?.id },
        `v${t.version} · ${t.source === "me" ? (t.parent_id ? `your edit of v${(ts.find((x) => x.id === t.parent_id) || {}).version}` : "written by you") : (t.parent_id ? `the author, answering readers on v${(ts.find((x) => x.id === t.parent_id) || {}).version}` : t.idea_id ? "the author, from a beginning" : "the author, from the brief")} · ${fmtTime(t.created_at)}`)))) : null,
    editing ? h("div", {},
      editing !== "new" ? h("p", { class: "muted small" }, `Editing v${shown.version}; saving makes a new version and keeps v${shown.version}.`) : null,
      field(k("text"), editing === "new" ? "" : shown?.text, { area: true, rows: 22 }),
      h("div", { class: "row", style: "margin-top:8px" }, h("button", { class: "primary", onclick: save }, "Save as a new version"), h("button", { class: "ghost", onclick: () => { ui[k("edit")] = null; clear(k("text")); render(); } }, "Cancel")))
    : shown ? h("div", {},
      ideaOf(shown) ? h("details", { style: "margin-bottom:8px" }, h("summary", {}, "From the beginning"), h("div", { class: "verbatim" }, ideaOf(shown).text)) : null,
      required.length ? h("div", { class: "small", style: "margin-bottom:8px" }, "Required wording in this text: ",
        required.map((r) => h("span", { class: shown.text.includes(r) ? "req-ok" : "req-no", style: "margin-right:12px" }, `${shown.text.includes(r) ? "✓" : "✗ missing"} “${r}”`))) : null,
      h("div", { class: "treatment-text" }, shown.text),
      shown.conversation_id ? h("p", { class: "muted small" }, "How it was made, with what the readers said and what the author did with it: open its conversation above.") : null,
      versionReaders(shown),
      h("div", { class: "row", style: "margin-top:8px" }, h("button", { onclick: () => { ui[k("edit")] = shown.id; clear(k("text")); render(); } }, "Edit as a new version")))
    : h("p", { class: "muted" }, "No treatment yet."));
}

/** Run the critic and/or the cold viewer on one version, tick what goes back, add a note, send it to the author. */
function versionReaders(t) {
  const k = (f) => `vr:${t.id}:${f}`;
  const rs = data.versionReaders.filter((r) => r.treatment_id === t.id);
  const busy = data.jobs.filter((j) => j.kind === "version_reader" && j.payload.treatmentId === t.id && (j.status === "queued" || j.status === "running"));
  const conv = data.authorOf[t.id] && data.conversations.find((c) => c.id === data.authorOf[t.id]);
  const ticked = (ui[k("ticked")] ||= []);
  const runR = (kinds) => act(() => api("POST", `/api/treatments/${t.id}/readers`, { kinds }), "Reading");
  const send = () => act(() => api("POST", `/api/treatments/${t.id}/send`, { reader_ids: ticked, note: val(k("note")) })
    .then(() => { ui[k("ticked")] = []; clear(k("note")); }), "Sent to the author; its answer will be a new version");
  return h("div", { class: "vreaders" },
    h("div", { class: "panel-head" }, h("h3", {}, `Readers on v${t.version}`), h("div", { class: "spacer" }),
      h("button", { onclick: () => runR(["critic"]) }, "Run the critic"),
      h("button", { onclick: () => runR(["viewer"]) }, "Run the cold viewer"),
      h("button", { onclick: () => runR(["critic", "viewer"]) }, "Both")),
    busy.map((j) => h("div", { class: "job-line" }, h("span", { class: "spin" }), `${j.payload.kind === "critic" ? "Critic" : "Cold viewer"}: ${j.live || "waiting"}`)),
    jobLines(["version_reader"], (j) => j.status === "failed" && j.payload.treatmentId === t.id),
    rs.map((r) => h("div", { class: `msg nodd ${r.kind}`, style: "margin-left:0" },
      h("label", { class: "inline who" },
        h("input", { type: "checkbox", checked: ticked.includes(r.id), onchange: (e) => {
          // at most one critic and one viewer go back together
          for (const o of rs) if (o.kind === r.kind && ticked.includes(o.id)) ticked.splice(ticked.indexOf(o.id), 1);
          if (e.target.checked) ticked.push(r.id);
          render(); } }),
        `${r.kind === "critic" ? "The critic" : "The cold viewer"} · ${fmtTime(r.created_at)} · ${usd(r.usd)}${r.sent_seq != null ? " · sent to the author" : ""}`),
      r.copy ? h("details", {}, h("summary", { class: "small" }, "What the viewer was shown (the copy of what is seen and heard)"), h("div", { class: "msg-text" }, r.copy)) : null,
      h("div", { class: "msg-text" }, r.text))),
    conv ? h("div", { style: "margin-top:8px" },
      field(k("note"), "", { area: true, rows: 2, placeholder: "A note of your own (optional), sent exactly as typed" }),
      h("div", { class: "row", style: "margin-top:6px" },
        h("button", { class: "primary", disabled: conv.status === "running", onclick: send }, "Send to the author"),
        h("span", { class: "muted small" }, conv.status === "running" ? "The author is working in that conversation." : `One critic and one viewer at most. Goes into the same conversation; its answer becomes a new version beside v${t.version}.`)))
      : h("p", { class: "muted small" }, "You wrote this version from scratch, so there is no author conversation to send it into; the readers can still read it."));
}

const CONV_STATUS = { running: "working", questions: "has questions for you", unfinished: "stopped after twelve replies", done: "handed over", failed: "failed" };
const NOTE_LABEL = { more: "Nodd: go on", read: "The craft note it asked for", critic: "Sent back: what the critic said", viewer: "Sent back: what the cold viewer made of it",
  colleague: "Sent back: what the colleague saw", readers: "Sent back by you: the readers you ticked, and your note", auto_readers: "Sent back automatically after the first treatment: the critic and the cold viewer", which: "Nodd asked which move it is", user: "Your answer", treatment: "Nodd" };
function markedText(text) {
  return h("div", { class: "msg-text" }, String(text || "").split("\n").map((l) => /^\s*@@[A-Z]+/.test(l) ? h("div", { class: "move" }, l) : h("div", {}, l || "\u00a0")));
}
function conversationView(c, ts) {
  const k = (f) => `conv:${c.id}:${f}`;
  const idea = data.ideas.find((i) => i.id === c.idea_id);
  const job = data.jobs.find((j) => j.kind === "treatment" && j.payload.conversationId === c.id && j.status === "running");
  const lastA = [...c.messages].reverse().find((m) => m.role === "assistant");
  const qs = c.status === "questions" && lastA ? lastA.text.split(/^\s*@@QUESTIONS.*$/m).pop().trim() : null;
  const send = () => act(() => api("POST", `/api/conversations/${c.id}/reply`, { text: val(k("answer")) }).then(() => clear(k("answer"))), "Sent; the author goes on");
  const readersFor = (seq) => c.readers.filter((r) => r.parent_seq === seq);
  const open = ui[k("open")] ?? (c.status !== "done");
  return h("div", { class: `conv ${c.status}` },
    h("div", { class: "conv-head" },
      h("strong", {}, idea ? "From a beginning" : "Straight from the brief"),
      h("span", { class: `status ${c.status === "done" ? "ok" : c.status === "failed" ? "no" : ""}` }, CONV_STATUS[c.status] || c.status, c.treatment ? ` — v${c.treatment.version}` : ""),
      job ? h("span", { class: "job-line", style: "margin:0" }, h("span", { class: "spin" }), job.live || "working") : null,
      h("span", { class: "muted small" }, `${fmtTime(c.created_at)} · ${c.messages.filter((m) => m.role === "assistant").length} replies · ${c.readers.filter((r) => r.kind !== "viewer_copy").length} readers · ${usd(c.usd)}`),
      h("div", { class: "spacer" }),
      c.treatment ? h("button", { class: "ghost", onclick: () => { ui[`trt:${data.activation.id}:show`] = c.treatment.id; render(); } }, `Show v${c.treatment.version}`) : null,
      h("button", { class: "ghost", onclick: () => { ui[k("open")] = !open; render(); } }, open ? "Hide the conversation" : "The conversation")),
    qs != null ? h("div", { class: "notice" }, h("strong", {}, "The author asks:"), h("div", { class: "msg-text" }, qs)) : null,
    c.status === "questions" || c.status === "unfinished" ? h("div", {},
      field(k("answer"), "", { area: true, rows: 3, placeholder: c.status === "questions" ? "Your answer goes back into the same conversation, exactly as typed" : "e.g. Go on." }),
      h("button", { class: "primary", style: "margin-top:6px", onclick: send }, c.status === "questions" ? "Answer" : "Send")) : null,
    open ? h("div", { class: "transcript" }, c.messages.map((m) => {
      if (m.seq === 0) return h("details", { class: "msg given" }, h("summary", {}, "What the author was given", m.pictures ? ` (with ${m.pictures} picture${m.pictures > 1 ? "s" : ""})` : ""), h("div", { class: "msg-text" }, m.text));
      if (m.role === "assistant") return h("div", { class: "msg author" }, h("div", { class: "who" }, `The author · reply ${c.messages.filter((x) => x.role === "assistant" && x.seq <= m.seq).length}`), markedText(m.text));
      const copy = m.note === "viewer" ? readersFor(m.seq - 1).find((r) => r.kind === "viewer_copy") : null;
      const big = m.note === "read";
      return h("div", { class: `msg nodd ${m.note || ""}` }, h("div", { class: "who" }, NOTE_LABEL[m.note] || "Nodd"),
        copy ? h("details", {}, h("summary", { class: "small" }, "What the viewer was shown (the copy of what is seen and heard)"), h("div", { class: "msg-text" }, copy.messages.find((x) => x.role === "assistant")?.text || "")) : null,
        big ? h("details", {}, h("summary", {}, m.text.split("\n")[0].replace(/^#+\s*/, "")), h("div", { class: "msg-text" }, m.text)) : h("div", { class: "msg-text" }, m.text));
    })) : null);
}

// ---------- clips (OpenRouter video) ----------
const CLIP_STATUS = {
  card: "card: nothing sent yet", withdrawn: "withdrawn: never sent", approved: "approved, about to send (once)", submitting: "sending (once)", running: "bought, being made",
  completed: "done", unknown: "unclear answer: counted as bought", refused: "refused before a job was made: not billed",
  refused_face: "the provider refused a face: stopped", failed: "the job failed", not_sent: "not sent", collect_failed: "bought, but not downloaded yet",
};
// A face for Seedance comes from Seedream, text only (docs/craft/avatars.md); this makes the card, nothing is bought until it's approved.
function seedreamForm() {
  const k = (f) => `seedream:${f}`;
  const talents = data.talents || [];
  if (!talents.length) return null;
  const make = () => act(() => api("POST", `/api/talents/${val(k("talent"), talents[0].id)}/image-cards`, { model: "bytedance-seed/seedream-5-5", prompt: val(k("prompt")),
    aspect_ratio: val(k("ar"), "3:2"), resolution: val(k("res"), "") || undefined, n: 1 }).then(() => clear(k("prompt"))), "Picture card ready. Nothing is bought until you approve it");
  return h("details", { class: "panel", style: "margin-top:16px" }, h("summary", {}, "A face for Seedance: a Seedream picture card (text only, no reference picture)"),
    h("p", { class: "muted small" }, "Seedance refused faces drawn by Codex and accepted a Seedream face made from text alone, sent exactly as returned. The returned JPEG is kept unmodified. You judge the face by eye and approve the paid picture."),
    h("label", {}, "Talent", h("select", { onchange: (e) => { drafts[k("talent")] = e.target.value; render(); } }, talents.map((t) => h("option", { value: t.id, selected: val(k("talent"), talents[0].id) === t.id }, t.name || "Untitled")))),
    h("label", {}, "Prompt (sent exactly as typed)"), field(k("prompt"), "", { area: true, rows: 5 }),
    h("div", { class: "row" }, h("label", { class: "inline" }, "Shape", field(k("ar"), "3:2")), h("label", { class: "inline" }, "Resolution (empty: the model's default)", field(k("res"), ""))),
    h("button", { class: "primary", style: "margin-top:8px", onclick: make }, "Make the picture card (nothing is bought yet)"));
}
function renderClips() {
  if (!data) return h("p", { class: "muted" }, "Loading…");
  if (data.error) return h("p", { class: "gate" }, data.error);
  const k = (f) => `clipform:${f}`;
  const models = data.offered;
  const model = models.find((m) => m.id === val(k("model"), models[0]?.id)) || models[0];
  const pics = (ui.clipPics ||= []); // image ids, in the order the model gets them
  const test = !!ui.clipTest;
  const pick = (f, opts, def) => h("select", { onchange: (e) => { drafts[k(f)] = e.target.value; render(); } }, opts.map(([v, l]) => h("option", { value: v, selected: String(val(k(f), def)) === String(v) }, l)));
  const defRes = model && model.resolutions.includes("720p") ? "720p" : model?.resolutions[0];
  const defAr = model && model.aspect_ratios.includes("9:16") ? "9:16" : model?.aspect_ratios[0];
  const byDirector = /seedance/i.test(model?.id || ""); // every Seedance request is written by the director
  const make = () => act(async () => {
    if (byDirector) {
      await api("POST", "/api/clips/director", { mode: test ? "test" : "real", model: model.id, ask: val(k("ask")), resolution: val(k("res"), defRes), aspect_ratio: val(k("ar"), defAr),
        seconds: Number(val(k("dur"), model.durations[0])), sound: model.sound === "choice" ? val(k("sound"), "true") === "true" : model.sound === "always",
        seed: val(k("seed"), ""), take: Number(val(k("take"), "1")), pictures: pics.map((id, i) => ({ image_id: id, name: `Image ${i + 1}` })), scenario: val(k("scenario"), "ok") });
      clear(k("ask"));
      return;
    }
    const card = await api("POST", "/api/clips/cards", {
      mode: test ? "test" : "real", model: model.id, prompt: val(k("prompt")), resolution: val(k("res"), defRes), aspect_ratio: val(k("ar"), defAr),
      duration: Number(val(k("dur"), model.durations[0])), sound: model.sound === "choice" ? val(k("sound"), "true") === "true" : model.sound === "always",
      seed: val(k("seed"), ""), take: Number(val(k("take"), "1")), pictures: pics.map((id) => ({ image_id: id })), scenario: val(k("scenario"), "ok"),
    });
    ui.clipOpen = card.id;
  }, byDirector ? "The director is writing the request; its card appears below (nothing is sent)" : test ? "Test card ready (nothing is bought)" : "Card ready. Nothing is sent until you approve it");
  const setCap = () => act(() => api("PUT", "/api/clips/cap", { usd: val("clipcap") }).then(() => clear("clipcap")), "Total limit saved");
  return h("div", {},
    h("div", { class: "roster-head" }, h("div", {}, h("h1", {}, "Clips"), h("p", { class: "muted" }, "A prompt becomes a video clip through OpenRouter. Nothing is bought without your click on that exact card."))),
    h("section", { class: "panel" },
      h("div", { class: "panel-head" }, h("h2", {}, "Spending"), h("div", { class: "spacer" })),
      h("p", {}, data.cap == null ? h("strong", {}, "No total limit (all films) set yet. Nothing real can be bought until you set one. ") : `Total limit (all films) $${data.cap.toFixed(2)} · `,
        `spent or held in the ledger $${data.committed.toFixed(2)}`,
        data.keySet ? "" : h("span", { class: "no", style: "color:var(--no)" }, " · HIGGSFIELD_API_KEY isn't set in .env, so real cards can't be approved.")),
      account ? h("p", { class: "small" }, account.error ? h("span", { class: "muted" }, `OpenRouter account: ${account.error}`)
        : `OpenRouter, read just now (free): this key has used $${account.key.usage.toFixed(4)}${account.key.limit != null ? ` of its $${account.key.limit} limit` : ""}; the account has $${account.credits.left.toFixed(2)} of credits left ($${account.credits.used.toFixed(2)} used of $${account.credits.total.toFixed(2)}).`) : null,
      h("div", { class: "row" }, h("label", { class: "inline" }, "Total limit (all films), USD", field("clipcap", data.cap != null ? String(data.cap) : "", { type: "number" })), h("button", { onclick: setCap }, "Save total limit")),
      h("p", { class: "muted small" }, "An approved clip is written down at its card's maximum at once, and replaced by OpenRouter's price when it comes. Test runs never count here and never reach the ledger. Each film also has its own cap (the default is the setting film.cap_usd; the agency sets it per video); a purchase must fit both.")),
    models.length ? h("section", { class: `panel ${test ? "test-mode" : ""}` },
      h("div", { class: "panel-head" }, h("h2", {}, test ? "New test card (nothing is bought)" : "New card"), h("div", { class: "spacer" }),
        h("label", { class: "inline" }, h("input", { type: "checkbox", checked: test, onchange: (e) => { ui.clipTest = e.target.checked; render(); } }), "Test mode: a local clip, nothing bought")),
      byDirector ? [h("label", {}, "What you want, in your words: the director writes the request from it, with the talent's DNA and the pictures"), field(k("ask"), "", { area: true, rows: 4 })]
        : [h("label", {}, "Prompt (sent exactly as typed)"), field(k("prompt"), "", { area: true, rows: 5 })],
      h("div", { class: "clip-opts" },
        h("label", {}, "Model", pick("model", models.map((m) => [m.id, m.id]), models[0].id)),
        h("label", {}, "Resolution", pick("res", model.resolutions.map((r) => [r, r]), defRes)),
        h("label", {}, "Seconds", pick("dur", model.durations.map((d) => [d, d]), model.durations[0])),
        h("label", {}, "Shape", pick("ar", model.aspect_ratios.map((a) => [a, a]), defAr)),
        model.sound === "choice" ? h("label", {}, "Sound", pick("sound", [["true", "on"], ["false", "off"]], "true"))
          : h("label", {}, "Sound", h("div", { class: "small", style: "padding:8px 0" }, model.sound === "always" ? "always on (this model can't be silent)" : "none")),
        model.seed ? h("label", {}, "Seed (empty: none)", field(k("seed"), "", { type: "number" })) : null,
        h("label", {}, "Take", field(k("take"), "1", { type: "number" })),
        test ? h("label", {}, "Test outcome", pick("scenario", [["ok", "film arrives"], ["timeout", "send times out"], ["server_error", "server error on send"], ["no_id", "answer without an id"], ["face", "face refused"], ["job_failed", "job fails (record: $0)"], ["job_failed_unpriced", "job fails, no price anywhere"], ["stand_in", "a made-up 9:16 film arrives (test/make-stand-in.py)"]], "ok")) : null),
      h("p", { class: "muted small" }, `Defaults: 720p, 9:16, sound on, no seed, take 1; change any of them here. ${model.id.includes("seedance") ? "Seedance refuses pictures that may show a real person; if it does, I stop and tell you. A face for Seedance (a face, sheet or crop) must be a Seedream picture made from text only, sent as returned; pictures without a face can come from Codex. No voice files: the lines are repaired afterwards with the talent's own readings." : "Gemini Omni always makes sound."}`),
      h("details", { style: "margin-top:8px" }, h("summary", {}, `Reference pictures (${pics.length} of at most ${model.refLimit}), in the order the model gets them`),
        h("p", { class: "muted small" }, "Click to add or remove. They go as references only (never a first or last frame), as JPEG quality 96. A talent's picture is sent only if their consent allows OpenRouter."),
        data.talents.filter((t) => t.images.length).map((t) => h("div", { style: "margin:8px 0" }, h("strong", {}, t.name || "Untitled"), h("div", { class: "row", style: "flex-wrap:wrap" },
          t.images.map((im) => { const i = pics.indexOf(im.id);
            return h("div", { class: `clip-pic ${i >= 0 ? "on" : ""}`, onclick: () => { if (i >= 0) pics.splice(i, 1); else pics.push(im.id); render(); } },
              h("img", { src: `/media/${im.id}` }), h("div", { class: "small" }, i >= 0 ? `${i + 1}` : "not sent")); }))))),
      h("button", { class: "primary", style: "margin-top:12px", onclick: make }, byDirector ? "Ask the director (nothing is sent)" : test ? "Make a test card" : "Make the card (nothing is sent yet)"))
      : h("p", { class: "gate" }, data.modelError || "OpenRouter's model list is unavailable."),
    seedreamForm(),
    (data.imageCards || []).length ? [h("h2", { style: "margin:22px 0 8px" }, "Pictures bought through OpenRouter (text only)"), data.imageCards.map(imageCardView)] : null,
    (data.directors || []).length ? [h("h2", { style: "margin:22px 0 8px" }, "Written by the director"), data.directors.map((c) => directorConv(c, { jobs: c.job ? [c.job] : [] }))] : null,
    h("h2", { style: "margin:22px 0 8px" }, "Real"),
    data.real.length ? data.real.map((c) => clipCard(c)) : h("p", { class: "muted" }, "No real cards yet."),
    h("h2", { style: "margin:22px 0 8px" }, "Test runs"), h("p", { class: "muted small" }, "Kept apart: never in the cap, never in the ledger."),
    data.test.length ? data.test.map((c) => clipCard(c)) : h("p", { class: "muted" }, "No test runs yet."));
}
const IMC_STATUS = { card: "card: nothing sent yet", withdrawn: "withdrawn: never sent", approved: "approved, about to send (once)", sending: "sending (once)",
  completed: "done", refused: "refused: not billed", unknown: "unclear answer: counted as bought" };
function imageCardView(c) {
  const approve = () => act(() => api("POST", `/api/image-cards/${c.id}/approve`, { code: c.approval_code }), "Approved: sending once");
  const withdraw = () => { if (confirm("Withdraw this card? It stays listed and can never be approved.")) act(() => api("POST", `/api/image-cards/${c.id}/withdraw`), "Withdrawn"); };
  return h("section", { class: `panel clip-card ${c.mode === "test" ? "test-mode" : ""}` },
    h("div", { class: "panel-head" }, h("strong", {}, `${c.mode === "real" ? "REAL" : "TEST"} · ${c.model} · picture`), h("span", { class: "status" }, IMC_STATUS[c.status] || c.status), h("div", { class: "spacer" }), h("span", { class: "muted small" }, fmtTime(c.created_at))),
    h("p", { class: "small" }, `Will send, once: ${c.address}`),
    h("details", { open: c.status === "card" }, h("summary", {}, "The exact body"), h("pre", { class: "small", style: "white-space:pre-wrap" }, JSON.stringify(c.body, null, 2))),
    (c.refs || []).length ? h("div", {}, h("p", { class: "small" }, "The picture sent in (its exact bytes), to be edited:"), c.refs.map((r) => h("img", { src: `/media/${r.image_id}`, style: "max-width:320px;border-radius:6px" }))) : null,
    h("p", { class: "small" }, `Price: ${c.price_basis} Maximum: $${c.max_usd.toFixed(2)} (+20%, rounded up). Approval code ${c.code}…`),
    c.cap ? h("p", { class: "small" }, c.cap.text) : null,
    (c.image_ids || []).map((id, i) => { const a = (c.answers || [c.answer])[i] || {}; return h("div", {}, c.image_ids.length > 1 ? h("p", { class: "small" }, h("strong", {}, `Picture ${i + 1} of ${c.count}`)) : null, h("img", { src: `/media/${id}`, style: "max-width:100%;border-radius:6px" }), h("p", { class: "muted small" }, `${id} · ${a.media_type} · ${a.bytes?.toLocaleString("en")} bytes · sha256 ${a.sha256} (as returned, unmodified)`)); }),
    c.cost_usd != null ? h("p", { class: "small" }, `Price: $${c.cost_usd} (${c.cost_note})`) : c.cost_note ? h("p", { class: "small" }, c.cost_note) : null,
    c.error ? h("p", { class: "gate" }, c.error) : null,
    c.status === "card" ? h("div", { class: "row" },
      h("button", { class: "primary", disabled: c.mode === "real" && c.cap?.over, onclick: approve }, c.count > 1 ? `Approve: buy these ${c.count} pictures (${c.count} requests, each once), at most $${c.max_usd.toFixed(2)}` : `Approve: buy this exact picture, at most $${c.max_usd.toFixed(2)}`),
      h("button", { class: "ghost", onclick: withdraw }, "Withdraw")) : null);
}
const settingsLine = (rq, c) => `${rq.model} · ${rq.resolution} · ${rq.duration} s · ${rq.aspect_ratio} · ${"generate_audio" in rq ? (rq.generate_audio ? "sound on" : "silent") : "sound on (always)"}${rq.seed != null ? ` · seed ${rq.seed}` : ""}${c.take ? ` · take ${c.take}` : ""}`;
function clipCard(c, { keySet = data.keySet } = {}) {
  const testCard = c.mode === "test";
  const approve = () => act(() => api("POST", `/api/clips/${c.id}/approve`, { code: c.approval_code }), testCard ? "Test running (nothing bought)" : "Approved: sending once");
  const p = c.probe, rq = c.request;
  const open = ui.clipOpen === c.id || c.status === "card" || ["approved", "submitting", "running"].includes(c.status) || c.held;
  const blocked = !testCard && c.status === "card" && (c.cap?.over || !keySet || !c.approval_code);
  const sk = `settle:${c.id}`;
  return h("section", { class: `panel clip-card ${testCard ? "test" : "real"} ${c.status}` },
    h("div", { class: "panel-head" },
      h("span", { class: `clip-badge ${testCard ? "test" : "real"}` }, testCard ? "TEST — nothing bought" : "REAL"),
      h("strong", {}, settingsLine(rq, c)),
      h("span", { class: `status ${c.status === "completed" ? "ok" : ["unknown", "refused_face", "failed", "refused", "not_sent", "collect_failed"].includes(c.status) ? "no" : ""}` }, CLIP_STATUS[c.status] || c.status),
      c.job && ["queued", "running"].includes(c.job.status) ? h("span", { class: "job-line", style: "margin:0" }, h("span", { class: "spin" }), c.job.live || "working") : null,
      h("div", { class: "spacer" }), h("span", { class: "muted small" }, fmtTime(c.created_at)),
      open ? null : h("button", { class: "ghost", onclick: () => { ui.clipOpen = c.id; render(); } }, "Open")),
    c.error ? h("div", { class: `conflict ${c.status === "unknown" || c.status === "refused_face" ? "stop" : "notice"}` }, c.error) : null,
    c.music ? h("p", { class: "small sound-line" }, h("strong", {}, "Sound: "), c.music) : null,
    c.file ? h("div", { class: "clip-film" }, h("video", { src: `/clips/${c.id}`, controls: true, preload: "metadata" }),
      p ? h("p", { class: "small" }, "What arrived: ", p.error || `${p.seconds} s · ${p.width}×${p.height} · ${p.sound ? "with sound" : "silent"}`,
        p.error ? "" : h("span", { class: "muted" }, ` (card: ${rq.duration} s · ${c.size.replace("x", "×")} · ${"generate_audio" in rq ? (rq.generate_audio ? "with sound" : "silent") : "with sound"})`)) : null) : null,
    c.chosen_version ? h("div", { class: "clip-film" }, h("p", { class: "small" }, h("strong", {}, `Chosen version: ${c.chosen_version.name}`), ` · ${fmtTime(c.chosen_version.chosen_at)}${c.chosen_version.note ? ` · ${c.chosen_version.note}` : ""}`),
      h("video", { src: `/clips/${c.id}/chosen`, controls: true, preload: "metadata" }), c.chosen_version.how ? h("p", { class: "muted small" }, c.chosen_version.how) : null) : null,
    c.status === "completed" && c.film_id ? h("div", { class: "row" },
        h("button", { onclick: () => act(() => api("POST", `/api/clips/${c.id}/choose`).then((r) => { if (r.waiting) toast(r.waiting); }), "This take goes into the film; the edit is being made") }, c.chosen_at ? "Use this take again" : "Use this take"),
        c.chosen_at ? h("span", { class: "muted small" }, `Chosen ${fmtTime(c.chosen_at)}.`) : h("span", { class: "muted small" }, "Makes the edit again from the director's hand-over with this take (Claude: some cents).")) : null,
    open ? h("div", {},
      h("p", { class: "small" }, h("strong", {}, testCard ? "Would send (to the local test transport, never to a provider): " : "Will send, once: "), c.address || "POST https://openrouter.ai/api/v1/videos"),
      rq.prompt != null ? h("details", { open: c.status === "card" }, h("summary", {}, "The prompt, in full"), h("div", { class: "treatment-text" }, rq.prompt)) : null,
      (rq.audios || []).length ? h("div", { class: "audio-refs" }, rq.audios.map((a) => {
        const pf = (c.pub || []).find((p) => p.name === a.name) || {};
        return h("div", { class: "small" }, h("strong", {}, `Audio reference: ${a.name}`), ` · ${a.seconds} s · ${a.bytes.toLocaleString("en")} bytes · sha256 ${a.sha256.slice(0, 16)}…`,
          h("div", {}, h("audio", { src: `/audio/${a.audio_id}`, controls: true, preload: "metadata" })),
          h("div", { class: "muted" }, pf.status === "closed" ? `Public copy deleted (${pf.closed_why}, ${fmtTime(pf.closed_at)}).` : ["submitting", "running"].includes(c.status) ? "Public copy served now, while the request is pending." : "Public copy not served: it opens only while this request is pending, then it's deleted.",
            pf.fetches?.length ? ` Fetched ${pf.fetches.filter((f) => f.served).length} time(s) (asked ${pf.fetches.length}): ${pf.fetches.slice(-3).map((f) => `${f.served ? "served" : "refused"} ${f.ua || "?"}`).join("; ")}` : ""));
      })) : null,
      (rq.pictures || []).length ? h("div", { class: "row", style: "flex-wrap:wrap" }, rq.pictures.map((x, i) => h("div", { class: "clip-pic on" }, h("img", { src: `/media/${x.image_id}`, onclick: () => lightbox(`/media/${x.image_id}`) }),
        h("div", { class: "small" }, x.role ? x.role.replace("_", " ") : `${i + 1}. ${x.name}`)))) : null,
      h("details", {}, h("summary", { class: "small" }, "The exact body (pictures shown by name, size and sha256)"), h("pre", { class: "clip-json" }, c.display)),
      h("p", { class: "small" }, "Price at OpenRouter's listed rates: ", c.price_basis, "."),
      h("p", {}, h("strong", {}, `Maximum: $${c.max_usd.toFixed(2)}`), h("span", { class: "muted small" }, " (listed-rate estimate + 20%, rounded up. OpenRouter can't cap a video job's price; if it charges more, I'll show it.)"),
        c.cost_usd != null && !testCard ? h("span", {}, ` · charged: $${c.cost_usd.toFixed(4)}${c.cost_note ? ` (${c.cost_note})` : ""}${c.cost_usd > c.max_usd + 1e-9 ? " — ABOVE THE CARD'S MAXIMUM" : ""}`) : null),
      c.code ? h("p", { class: "small muted" }, `Approval code ${c.code}… (from the address, the model, the exact body, the maximum and the take; any change gives another code).`) : null,
      testCard ? h("p", { class: "muted small" }, `Test outcome: ${c.scenario}. Not counted against your cap; not in the ledger.${c.record ? ` Test record: ${c.record.total_cost == null ? "no price" : `$${c.record.total_cost}`}.` : ""}`)
        : c.cap ? h("div", { class: `conflict ${c.cap.over ? "stop" : "info"}` }, c.cap.text) : null,
      c.held ? h("div", { class: "conflict notice" }, `Held at $${c.max_usd.toFixed(2)} (the card's maximum) in the ledger: ${c.cost_note || "no price yet"}.`,
        h("div", { class: "row", style: "margin-top:6px" },
          c.or_id ? h("button", { onclick: () => act(() => api("POST", `/api/clips/${c.id}/record`).then((r) => { if (!r.found) throw new Error("OpenRouter's record has no price for it yet."); }), "Price taken from OpenRouter's record") }, "Read OpenRouter's record (free)") : null,
          h("label", { class: "inline" }, "Settle at $", field(sk, "", { type: "number" })),
          h("button", { onclick: () => act(() => api("POST", `/api/clips/${c.id}/settle`, { usd: val(sk) }).then(() => clear(sk)), "Settled") }, "Settle"))) : null,
      !testCard && c.record ? h("p", { class: "small muted" }, `OpenRouter's generation record: ${c.record.total_cost == null ? "no price" : `$${c.record.total_cost}`}${c.record.provider_name ? ` · ${c.record.provider_name}` : ""} · read ${fmtTime(c.record.read_at)}`) : null,
      c.status === "card" ? h("div", { class: "row" },
        h("button", { class: testCard ? "" : "accent", disabled: blocked, onclick: approve }, testCard ? "Run this test (nothing bought)" : `Approve: buy this exact clip, at most $${c.max_usd.toFixed(2)}`),
        h("span", { class: "muted small" }, !c.approval_code ? "Made before approval codes: make a new card." : blocked ? (!keySet ? "The provider's API key isn't set in .env." : "Over a limit (this film's cap or the total limit, all films): raise it or make a cheaper card.")
          : testCard ? "" : "This click approves only this card. Any change means a new card."),
        h("button", { class: "ghost", onclick: () => confirm("Withdraw this card? It stays visible as withdrawn and can never be approved.") && act(() => api("POST", `/api/clips/${c.id}/withdraw`), "Withdrawn") }, "Withdraw")) : null,
      c.status === "collect_failed" ? h("button", { onclick: () => act(() => api("POST", `/api/clips/${c.id}/collect`), "Collecting (reading only, nothing is bought)") }, "Collect again (reads only)") : null,
      c.log ? h("details", {}, h("summary", { class: "small" }, "Log"), h("pre", { class: "clip-json" }, c.log)) : null) : null);
}

// ---------- the film: settings, pictures, the director, its hand-over (docs/craft/director.md) ----------
function filmPanel(ready, why) {
  const F = data.filmData;
  if (!F) return null;
  const A = data.activation, k = (f) => `film:${A.id}:${f}`;
  const model = F.offered.find((m) => m.id === val(k("model"), F.film.model)) || F.offered[0];
  const opt = (f, opts, cur) => h("select", { onchange: (e) => { drafts[k(f)] = e.target.value; render(); } }, opts.map(([v, l]) => h("option", { value: v, selected: String(val(k(f), cur ?? "")) === String(v) }, l)));
  const save = () => act(() => api("PUT", `/api/activations/${A.id}/film`, {
    model: val(k("model"), F.film.model), seconds: val(k("seconds"), F.film.seconds ?? ""), aspect_ratio: val(k("ar"), F.film.aspect_ratio ?? ""),
    resolution: val(k("res"), F.film.resolution ?? ""), sound: val(k("sound"), F.film.sound == null ? "" : String(F.film.sound)), seed: val(k("seed"), F.film.seed ?? ""),
    missing: val(k("missing"), F.film.missing.join("\n")) }).then(() => clear(...["model", "seconds", "ar", "res", "sound", "seed", "missing"].map(k))), "Saved for this film");
  const chosen = new Set(F.pictures.map((p) => p.image_id));
  const add = (im, t) => act(() => api("POST", `/api/activations/${A.id}/film/pictures`, { image_id: im.id, name: `${(t.name || "talent").split(/\s+/)[0]} ${im.kind || "picture"} ${F.pictures.length + 1}`, avatar: !F.pictures.some((p) => p.avatar) }), "Added");
  const patch = (p, body) => act(() => api("PATCH", `/api/film/pictures/${p.id}`, body), "Saved");
  const ts = data.treatments;
  const tv = ts.find((t) => t.id === val(k("treatment"), ts[0]?.id)) || ts[0];
  const direct = () => act(() => api("POST", `/api/activations/${A.id}/director`, { treatment_id: tv.id }), "The director is reading it");
  const busy = F.jobs.some((j) => j.status === "queued" || j.status === "running");
  return h("section", { class: "panel", style: "margin-top:16px" },
    h("div", { class: "panel-head" }, h("h2", {}, "Film"), h("span", { class: "muted small" }, "The director turns a treatment and pictures into requests to the video model. Nothing is bought here: you get cards.")),
    h("h3", {}, "Settings for this film"),
    h("p", { class: "muted small" }, `Empty means the default (${F.defaults.aspect_ratio}, ${F.defaults.resolution}, sound on, no seed); seconds empty means the director decides${data.briefs[0]?.length_s ? ` (the brief says ${data.briefs[0].length_s} s, which the director is told as fixed)` : ""}. What you set here reaches the director as fixed, and its requests use it.`),
    F.offered.length ? h("div", { class: "clip-opts" },
      h("label", {}, "Video model", opt("model", F.offered.map((m) => [m.id, m.id]), F.film.model)),
      h("label", {}, "Seconds, fixed", opt("seconds", [["", "the director decides"], ...model.durations.map((d) => [d, `${d} s`])], F.film.seconds)),
      h("label", {}, "Shape", opt("ar", [["", `default (${F.defaults.aspect_ratio})`], ...model.aspect_ratios.map((a) => [a, a])], F.film.aspect_ratio)),
      h("label", {}, "Resolution", opt("res", [["", `default (${F.defaults.resolution})`], ...model.resolutions.map((r) => [r, r])], F.film.resolution)),
      h("label", {}, "Sound", opt("sound", [["", "default (on)"], ["true", "on"], ...(model.sound === "choice" ? [["false", "off"]] : [])], F.film.sound == null ? "" : String(F.film.sound))),
      model.seed ? h("label", {}, "Seed (empty: none)", field(k("seed"), F.film.seed ?? "", { type: "number" })) : null) : h("p", { class: "gate" }, F.modelError || "OpenRouter's model list is unavailable."),
    h("label", { style: "margin-top:10px;display:block" }, "Wanted and doesn't exist (one per line, e.g. a product photo we don't have)"),
    field(k("missing"), F.film.missing.join("\n"), { area: true, rows: 2 }),
    h("button", { style: "margin-top:6px", onclick: save }, "Save the settings"),
    prepPanel(ready, why, ts, tv, opt, k),
    h("h3", { style: "margin-top:18px" }, `Pictures for this film (${F.pictures.length})`),
    h("p", { class: "muted small" }, "The director sees each with its name and your note, and lists them by name, in the order the model gets them. Mark one as the talent's avatar for this film; mark a stand-in that isn't the client's product."),
    F.pictures.map((p) => h("div", { class: "film-pic" },
      h("img", { src: `/media/${p.image_id}`, onclick: () => lightbox(`/media/${p.image_id}`) }),
      h("div", { class: "film-pic-fields" },
        h("label", {}, "Name", h("input", { value: p.name, onchange: (e) => patch(p, { name: e.target.value }) })),
        h("label", {}, "What it is for (your note)", h("textarea", { rows: 2, onchange: (e) => patch(p, { note: e.target.value }) }, p.note || "")),
        h("div", { class: "row" },
          h("label", { class: "inline" }, h("input", { type: "radio", name: `avatar:${A.id}`, checked: !!p.avatar, onchange: () => patch(p, { avatar: true }) }), "the talent's avatar for this film"),
          h("label", { class: "inline" }, h("input", { type: "checkbox", checked: !!p.stand_in, onchange: (e) => patch(p, { stand_in: e.target.checked }) }), "a stand-in"),
          h("div", { class: "spacer" }),
          h("button", { class: "ghost", onclick: () => act(() => api("DELETE", `/api/film/pictures/${p.id}`), "Removed from the film") }, "Remove"))))),
    h("details", {}, h("summary", {}, "Add a picture"),
      F.talents.map((t) => h("div", { style: "margin:8px 0" }, h("strong", {}, t.name), h("div", { class: "row", style: "flex-wrap:wrap" },
        t.images.filter((im) => !chosen.has(im.id)).map((im) => h("div", { class: "clip-pic", onclick: () => add(im, t) }, h("img", { src: `/media/${im.id}` }), h("div", { class: "small" }, `+ ${im.kind || "picture"} · ${fmtTime(im.created_at)}`))))))),
    h("h3", { style: "margin-top:18px" }, "The director"),
    ts.length ? h("div", { class: "row" }, h("span", { class: "muted small" }, "Treatment"), opt("treatment", ts.map((t) => [t.id, `v${t.version} · ${fmtTime(t.created_at)}`]), ts[0].id),
      h("button", { class: "accent", disabled: !ready || busy || !F.offered.length, title: why, onclick: direct }, `Direct this treatment for ${F.film.model}`),
      h("span", { class: "muted small" }, "Claude Opus; usually two or three replies. Nothing is bought.")) : h("p", { class: "muted" }, "No treatment yet."),
    F.jobs.filter((j) => j.status === "failed" && !ui[`dismiss:${j.id}`]).map((j) => h("div", { class: "conflict stop" }, `The director failed: ${j.error}`, h("button", { class: "ghost", onclick: () => { ui[`dismiss:${j.id}`] = 1; render(); } }, "Dismiss"))),
    F.conversations.map((c) => directorConv(c, F)),
    F.films.map((f) => filmView(f, F)));
}
// ---------- the picture preparer (docs/craft/pictures.md): it decides, draws with Codex, hands over; you choose ----------
function prepPanel(ready, why, ts, tv, opt, kf) {
  const P = data.prepData;
  if (!P) return null;
  const A = data.activation;
  const busy = P.jobs.some((j) => j.status === "queued" || j.status === "running");
  const start = () => act(() => api("POST", `/api/activations/${A.id}/pictures`, { treatment_id: tv.id, allowance: val(kf("allowance"), P.allowance) }), "The picture preparer is reading it");
  return h("div", {},
    h("h3", { style: "margin-top:18px" }, "Pictures for the director"),
    h("p", { class: "muted small" }, "A model reads the treatment, decides which pictures would help (or none beyond the sheet), draws them with Codex (free), looks at them and hands over what each is for. You see every version side by side and choose; the chosen ones become the film's pictures below, with its note."),
    ts.length ? h("div", { class: "row" },
      h("label", { class: "inline" }, "Pictures in all, at most", h("input", { type: "number", min: 0, max: 60, style: "width:64px", value: val(kf("allowance"), P.allowance), oninput: (e) => { drafts[kf("allowance")] = e.target.value; } })),
      h("button", { class: "accent", disabled: !ready || busy, title: why, onclick: start }, `Prepare pictures for treatment v${tv.version}`),
      h("span", { class: "muted small" }, "Claude Opus; at most 24 replies. Nothing is bought.")) : null,
    P.jobs.filter((j) => j.status === "failed" && !ui[`dismiss:${j.id}`]).map((j) => h("div", { class: "conflict stop" }, `The picture preparer failed: ${j.error}`, h("button", { class: "ghost", onclick: () => { ui[`dismiss:${j.id}`] = 1; render(); } }, "Dismiss"))),
    P.conversations.map((c) => prepConv(c, P)));
}
const PREP_NOTE = { pictures: "Nodd: what was drawn, and the pictures it asked to see", read: "The craft note it asked for", nodd: "Nodd", user: "You" };
function prepConv(c, P) {
  const k = (f) => `prep:${c.id}:${f}`;
  const F = data.filmData;
  const job = P.jobs.find((j) => j.payload.conversationId === c.id && (j.status === "running" || j.status === "queued"));
  const open = ui[k("open")] ?? false;
  const lastA = [...c.messages].reverse().find((m) => m.role === "assistant");
  const qs = c.status === "questions" && lastA ? lastA.text.split(/^[ \t*`]*@@QUESTIONS.*$/m).pop().trim() : null;
  const pkg = c.extra.package;
  const made = c.versions.filter((v) => v.label);
  const names = [...new Set(made.map((v) => v.name.toLowerCase()))];
  const inFilm = new Set(F.pictures.map((p) => p.image_id));
  const forOf = (label) => pkg?.assets?.find((x) => x.label && x.label.toLowerCase() === label.toLowerCase())?.for;
  const choose = (label, name) => act(() => api("POST", `/api/pictures/${c.id}/choose`, { label, name }), "Given to the director");
  const tile = (v, label, src) => h("div", { class: "clip-pic", style: "width:220px" },
    h("img", { src, style: "width:100%;height:auto", onclick: () => lightbox(src) }),
    h("div", { class: "small" }, h("strong", {}, label), forOf(label) ? h("div", {}, `For: ${forOf(label)}`) : null),
    inFilm.has(v.image_id) ? h("div", { class: "small ok" }, "in the film") : h("button", { class: "ghost small", onclick: () => choose(label, v.name || label) }, "Give to the director"));
  return h("div", { class: `conv ${c.status}` },
    h("div", { class: "conv-head" }, h("strong", {}, `Pictures · treatment v${c.extra.treatment_version} · for ${c.extra.model}`),
      h("span", { class: `status ${c.status === "done" ? "ok" : c.status === "failed" ? "no" : ""}` }, { running: "working", questions: "has questions for you", waiting: "waiting for your click on a picture card", unfinished: "stopped after 24 replies", done: "handed over", failed: "failed" }[c.status] || c.status),
      job ? h("span", { class: "job-line", style: "margin:0" }, h("span", { class: "spin" }), job.live || "working") : null,
      h("span", { class: "muted small" }, `${fmtTime(c.created_at)} · ${c.messages.filter((m) => m.role === "assistant").length} replies · ${made.length} of ${c.extra.allowance} pictures · ${usd(c.usd)}`),
      h("div", { class: "spacer" }), h("button", { class: "ghost", onclick: () => { ui[k("open")] = !open; render(); } }, open ? "Hide the conversation" : "The conversation")),
    qs ? h("div", { class: "notice" }, h("strong", {}, "It asks:"), h("div", { class: "msg-text" }, qs)) : null,
    (c.cards || []).filter((x) => x.status === "card").map((x) => h("div", {}, h("p", { class: "small" }, `It asked for a paid Seedream picture, “${c.versions.find((v) => v.card_id === x.id)?.name || "?"}” (another person with a face, from text alone). Nothing is bought unless you approve; withdraw it to say no, and it goes on without.`), imageCardView(x))),
    (c.cards || []).some((x) => x.status !== "card") ? h("details", {}, h("summary", { class: "small" }, `Its picture cards (${c.cards.filter((x) => x.status !== "card").length} settled or sending)`), c.cards.filter((x) => x.status !== "card").map(imageCardView)) : null,
    pkg ? h("div", { class: "notice" }, h("strong", {}, "Its hand-over"),
      h("ul", {}, (pkg.assets || []).map((x) => h("li", {}, x.label ? h("strong", {}, x.label) : h("em", {}, "we haven't got it"), ": ", x.for || "",
        !x.label && x.for ? h("button", { class: "ghost small", style: "margin-left:6px", onclick: () => act(() => api("PUT", `/api/activations/${data.activation.id}/film`, { ...F.film, missing: [...F.film.missing, x.for] }), "Added to what's wanted and doesn't exist") }, "Add to “wanted and doesn't exist”") : null))),
      pkg.notes ? h("div", { class: "msg-text" }, h("strong", {}, "For the director (it goes with the pictures you choose): "), typeof pkg.notes === "string" ? pkg.notes : JSON.stringify(pkg.notes, null, 2)) : null) : null,
    made.length ? h("div", {}, h("h4", {}, "Every version, side by side"),
      names.map((n) => h("div", { style: "margin:8px 0" }, h("div", { class: "row", style: "flex-wrap:wrap;align-items:flex-start" },
        made.filter((v) => v.name.toLowerCase() === n).sort((a, b) => a.version - b.version).map((v) => tile(v, v.label, `/media/${v.image_id}`)))))) : null,
    c.versions.filter((v) => v.error).map((v) => h("div", { class: "conflict info small" }, `${v.name}: ${v.error}`)),
    c.status !== "running" ? h("div", {}, field(k("say"), "", { area: true, rows: 2, placeholder: c.status === "questions" ? "Your answer, exactly as typed" : "Steer it in your own words (it goes into the same conversation)" }),
      h("button", { class: "primary", style: "margin-top:6px", onclick: () => act(() => api("POST", `/api/pictures/${c.id}/reply`, { text: val(k("say")) }).then(() => clear(k("say"))), "Sent") }, c.status === "questions" ? "Answer" : "Send")) : null,
    open ? h("div", { class: "transcript" }, c.messages.map((m) => {
      if (m.seq === 0) return h("details", { class: "msg given" }, h("summary", {}, "What it was given", m.pictures ? ` (with ${m.pictures} picture${m.pictures > 1 ? "s" : ""})` : ""), h("div", { class: "msg-text" }, m.text));
      if (m.role === "assistant") return h("div", { class: "msg author" }, h("div", { class: "who" }, `The picture preparer · reply ${c.messages.filter((x) => x.role === "assistant" && x.seq <= m.seq).length}`), markedText(m.text));
      return h("div", { class: `msg nodd ${m.note || ""}` }, h("div", { class: "who" }, PREP_NOTE[m.note] || "Nodd"),
        m.note === "read" ? h("details", {}, h("summary", {}, m.text.split("\n")[0].replace(/^#+\s*/, "")), h("div", { class: "msg-text" }, m.text)) : h("div", { class: "msg-text" }, m.text || (m.pictures ? `(${m.pictures} picture${m.pictures > 1 ? "s" : ""})` : "")));
    })) : null);
}
const DIR_NOTE = { issues: "Nodd: the requests built dry and priced, and what it should know (said once)", see: "The pictures it asked to see again", read: "The craft note it asked for", nodd: "Nodd", user: "Your answer" };
function directorConv(c, F) {
  const k = (f) => `dconv:${c.id}:${f}`;
  const job = F.jobs.find((j) => j.payload.conversationId === c.id && (j.status === "running" || j.status === "queued"));
  const open = ui[k("open")] ?? (c.status !== "done");
  const lastA = [...c.messages].reverse().find((m) => m.role === "assistant");
  const qs = c.status === "questions" && lastA ? lastA.text.split(/^[ \t*`]*@@QUESTIONS.*$/m).pop().trim() : null;
  return h("div", { class: `conv ${c.status}` },
    h("div", { class: "conv-head" }, h("strong", {}, c.extra.card ? `Director · one ${c.extra.card.mode === "test" ? "test " : ""}card · ${c.extra.model}` : `Director · treatment v${c.extra.treatment_version} · ${c.extra.model}`),
      h("span", { class: `status ${c.status === "done" ? "ok" : c.status === "failed" ? "no" : ""}` }, { running: "working", questions: "has questions for you", unfinished: "stopped after sixteen replies", done: "handed over", failed: "failed" }[c.status] || c.status),
      job ? h("span", { class: "job-line", style: "margin:0" }, h("span", { class: "spin" }), job.live || "working") : null,
      h("span", { class: "muted small" }, `${fmtTime(c.created_at)} · ${c.messages.filter((m) => m.role === "assistant").length} replies · ${usd(c.usd)}`),
      h("div", { class: "spacer" }), h("button", { class: "ghost", onclick: () => { ui[k("open")] = !open; render(); } }, open ? "Hide the conversation" : "The conversation")),
    qs != null || c.status === "unfinished" ? h("div", {}, qs ? h("div", { class: "notice" }, h("strong", {}, "The director asks:"), h("div", { class: "msg-text" }, qs)) : null,
      field(k("answer"), "", { area: true, rows: 3, placeholder: "Your answer goes back into the same conversation, exactly as typed" }),
      h("button", { class: "primary", style: "margin-top:6px", onclick: () => act(() => api("POST", `/api/director/${c.id}/reply`, { text: val(k("answer")) }).then(() => clear(k("answer"))), "Sent") }, "Answer")) : null,
    open ? h("div", { class: "transcript" }, c.messages.map((m) => {
      if (m.seq === 0) return h("details", { class: "msg given" }, h("summary", {}, "What the director was given", m.pictures ? ` (with ${m.pictures} picture${m.pictures > 1 ? "s" : ""})` : ""), h("div", { class: "msg-text" }, m.text));
      if (m.role === "assistant") return h("div", { class: "msg author" }, h("div", { class: "who" }, `The director · reply ${c.messages.filter((x) => x.role === "assistant" && x.seq <= m.seq).length}`), markedText(m.text));
      return h("div", { class: `msg nodd ${m.note || ""}` }, h("div", { class: "who" }, DIR_NOTE[m.note] || "Nodd"),
        m.note === "read" ? h("details", {}, h("summary", {}, m.text.split("\n")[0].replace(/^#+\s*/, "")), h("div", { class: "msg-text" }, m.text)) : h("div", { class: "msg-text" }, m.text || (m.pictures ? `(${m.pictures} picture${m.pictures > 1 ? "s" : ""})` : "")));
    })) : null);
}
function filmView(f, F) {
  const fj = f.film || {};
  const list = (xs, fmt) => (Array.isArray(xs) && xs.length ? h("ul", {}, xs.map((x) => h("li", {}, fmt ? fmt(x) : typeof x === "string" ? x : JSON.stringify(x)))) : h("p", { class: "muted small" }, "none"));
  const side = h("div", { class: "film-side" },
    h("h4", {}, "Script"), list(fj.script, (x) => h("span", {}, h("strong", {}, x.who || "?"), ": ", x.line)),
    h("h4", {}, "Graphics (made in editing)"), list(fj.graphics),
    h("h4", {}, "Changes to the treatment"), list(fj.changes),
    h("h4", {}, "After (editing)"), fj.after ? h("div", { class: "msg-text" }, typeof fj.after === "string" ? fj.after : JSON.stringify(fj.after, null, 2)) : h("p", { class: "muted small" }, "none"),
    h("h4", {}, "Doubts"), fj.doubts ? h("div", { class: "msg-text doubts" }, typeof fj.doubts === "string" ? fj.doubts : JSON.stringify(fj.doubts, null, 2)) : h("p", { class: "muted small" }, "none"),
    f.issues.length ? h("details", {}, h("summary", { class: "small" }, `What I told the director before the hand-over (${f.issues.length})`), list(f.issues)) : null);
  const reqs = h("div", {}, f.shots.map((r) => {
    const cards = f.cards.filter((c) => c.shot_name === r.name);
    const last = cards.at(-1);
    const pk = `filmprompt:${f.id}:${r.name}`;
    const prompt = val(pk, last ? last.request.prompt : r.spec.prompt);
    const edited = last && prompt !== last.request.prompt;
    const nextTake = Math.max(1, ...cards.filter((c) => !["card", "refused", "refused_face", "not_sent"].includes(c.status)).map((c) => (c.take || 1) + 1));
    return h("div", { class: "film-req" },
      h("h3", {}, `Request “${r.name}”`),
      r.problems.length ? h("div", { class: "conflict stop" }, "No card: ", r.problems.join("; "), ".") : null,
      r.card_error ? h("div", { class: "conflict stop" }, `No card: ${r.card_error}`) : null,
      h("p", { class: "small" }, `${r.spec.duration ?? "?"} s · ${r.spec.resolution} · ${r.spec.aspect_ratio} · sound ${r.spec.sound ? "on" : "off"}${r.spec.seed != null ? ` · seed ${r.spec.seed}` : ""} · pictures in order: ${r.spec.pictures.map((p, i) => `${i + 1}. ${p.name}`).join(", ") || "none"}`),
      h("label", {}, "The prompt (editable; an edit makes a new card, with a new code)"),
      field(pk, last ? last.request.prompt : r.spec.prompt, { area: true, rows: 14 }),
      h("div", { class: "row", style: "margin:6px 0 10px" },
        h("button", { disabled: !edited, onclick: () => act(() => api("POST", `/api/films/${f.id}/cards`, { shot_name: r.name, prompt, take: last?.take || 1 }).then(() => clear(pk)), "New card made. Nothing is sent until you approve it") }, "Make a new card with this prompt"),
        last && last.status !== "card" ? h("button", { onclick: () => act(() => api("POST", `/api/films/${f.id}/cards`, { shot_name: r.name, prompt, take: nextTake }), `Card for take ${nextTake} made`) }, `Card for take ${nextTake}`) : null,
        h("button", { class: "ghost", onclick: () => act(() => api("POST", `/api/films/${f.id}/cards`, { shot_name: r.name, prompt, mode: "test" }), "Test card made (nothing is bought)") }, "Test card")),
      [...cards].reverse().map((c) => clipCard(c, { keySet: F.keySet })));
  }));
  return h("div", { class: "film" },
    h("div", { class: "panel-head" }, h("h3", {}, `Hand-over · ${f.model}`), h("span", { class: "muted small" }, `${fmtTime(f.created_at)} · order: ${(fj.order || f.shots.map((s) => s.name)).join(" → ")}`)),
    h("div", { class: "film-cols" }, reqs, side));
}

// ---------- editing (docs/craft/editing.md), approval, rights register ----------
const CEDILLA = /[şţŞŢ]/;
const secs = (n) => `${Number(n || 0).toFixed(2).replace(/\.?0+$/, "")} s`;
const allSources = (E) => [...E.clips, ...E.videos, ...E.sounds];
function srcOf(E, it) { return allSources(E).find((s) => s.source === it.source && s.id === it.id) || { label: `${it.source} ${it.id}`, probe: null, url: null }; }
function shapeOff(p, size) { const [W, H] = size.split("x").map(Number); return p?.width && Math.abs(p.width / p.height - W / H) / (W / H) > 0.01; }
const pieceLen = (it, fps) => (Math.round((Number(it.out) - Number(it.in)) * (it.slow || 1) * fps) + Math.round((it.hold || 0) * fps)) / fps;
const ORIGIN = { repair: "words repaired", sound: "sound put back", upload: "uploaded", line: "line replaced", voice: "ElevenLabs reading" };
async function uploadVideos(A, files) {
  for (const f of files) {
    ui.uploading = `Uploading ${f.name}…`; render();
    try {
      const r = await fetch(`/api/activations/${A.id}/videos?name=${encodeURIComponent(f.name)}`, { method: "POST", body: f, headers: { "content-type": "application/octet-stream" } });
      const j = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(j.error || `HTTP ${r.status}`);
      toast(`${f.name} uploaded`);
    } catch (e) { toast(`${f.name}: ${e.message}`, true); }
  }
  ui.uploading = null; await refresh();
}
/** A picture you can click on: returns the point in the picture's own pixels; drag marks a box. */
function markable(src, w, ht, { onPoint, onBox, marks = [] }) {
  const wrap = h("div", { class: "markable" });
  const img = h("img", { src, draggable: "false" });
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  svg.setAttribute("viewBox", `0 0 ${w} ${ht}`);
  for (const m of marks) {
    const el = document.createElementNS("http://www.w3.org/2000/svg", m.points ? "polygon" : m.r ? "circle" : "rect");
    if (m.points) el.setAttribute("points", m.points.map((p) => p.join(",")).join(" "));
    else if (m.r) { el.setAttribute("cx", m.x); el.setAttribute("cy", m.y); el.setAttribute("r", m.r); }
    else { el.setAttribute("x", m.x); el.setAttribute("y", m.y); el.setAttribute("width", m.w); el.setAttribute("height", m.h); }
    el.setAttribute("class", m.cls || "mark-a");
    svg.append(el);
  }
  wrap.append(img, svg);
  let start = null;
  const at = (ev) => { const r = img.getBoundingClientRect(); return [Math.round(((ev.clientX - r.left) / r.width) * w), Math.round(((ev.clientY - r.top) / r.height) * ht)]; };
  wrap.addEventListener("mousedown", (ev) => { start = at(ev); ev.preventDefault(); });
  wrap.addEventListener("mouseup", (ev) => {
    if (!start) return;
    const end = at(ev), s = start; start = null;
    if (onBox && Math.abs(end[0] - s[0]) > 4 && Math.abs(end[1] - s[1]) > 4) onBox([Math.min(s[0], end[0]), Math.min(s[1], end[1]), Math.max(s[0], end[0]), Math.max(s[1], end[1])]);
    else if (onPoint) onPoint(end);
  });
  return wrap;
}
function editPanel() {
  const E = data.editData;
  if (!E) return null;
  const A = data.activation;
  const failWhat = { export_render: "An export", dna_used: "Reading the DNA used", relabel: "A word repair", sound_swap: "Putting sound back", auto_edit: "The automatic edit", line_fix: "Replacing a line", voice_send: "Sending a voice card" };
  return h("section", { class: "panel", style: "margin-top:16px" },
    h("div", { class: "panel-head" }, h("h2", {}, "Editing"), h("span", { class: "muted small" }, `Built to docs/craft/editing.md: lay the exact words on, repair words the model wrote wrong, put sound back under the untouched picture, and “${E.aiLabel}” on every export from the first frame. Every result is a new file; the model's clip is never changed. Nothing is published from the app.`)),
    h("div", { class: "row" },
      h("button", { onclick: () => act(() => api("POST", `/api/activations/${A.id}/edits`, {}), "New edit") }, "New edit"),
      h("label", { class: "inline" }, "Upload clips or sound", h("input", { type: "file", accept: "video/*,audio/*,.mp4,.mov,.m4v,.webm,.mkv,.wav,.mp3,.m4a,.aac,.flac,.ogg", multiple: true, onchange: (e) => uploadVideos(A, [...e.target.files]) })),
      ui.uploading ? h("span", { class: "muted small" }, ui.uploading) : null),
    E.jobs.filter((j) => j.status === "failed" && !ui[`dismiss:${j.id}`]).map((j) => h("div", { class: "conflict stop" }, `${failWhat[j.kind] || j.kind} failed: ${j.error}`, h("button", { class: "ghost", onclick: () => { ui[`dismiss:${j.id}`] = 1; render(); } }, "Dismiss"))),
    E.jobs.filter((j) => ["relabel", "sound_swap", "auto_edit", "line_fix", "voice_send"].includes(j.kind) && ["queued", "running"].includes(j.status)).map((j) => h("div", { class: "conflict info" }, `${{ relabel: "Repairing words", sound_swap: "Putting sound back", auto_edit: "Making the edit from the director's hand-over", line_fix: "Replacing a line", voice_send: "ElevenLabs" }[j.kind]}… ${j.live || ""}`)),
    E.edits.map((e) => editView(e, E)),
    repairPanel(E, A),
    soundPanel(E, A),
    voicePanel(A),
    lineFixPanel(E, A),
    E.exports.length ? h("h3", { style: "margin-top:18px" }, `Exports (${E.exports.length})`) : null,
    E.exports.map((x) => exportView(x, E)),
    h("h3", { style: "margin-top:18px" }, "Rights register"),
    (E.rightsNotes || []).map((n) => h("div", { class: "small" }, `${n.at.slice(0, 10)} · ${n.text}`)),
    E.register.length ? h("table", { class: "register" },
      h("tr", {}, ["Date", "Talent", "Film", "Brand", "Approver", "Music", "Providers that saw the avatar"].map((t) => h("th", {}, t))),
      E.register.map((r) => h("tr", {}, h("td", {}, r.date), h("td", {}, r.talent_name), h("td", {}, r.film, h("div", { class: "muted small" }, `${r.export_id} · sha256 ${r.export_sha256.slice(0, 12)}…`)), h("td", {}, r.brand || ""), h("td", {}, r.approver), h("td", { class: "small" }, r.music?.text || "not recorded"),
        h("td", {}, r.providers.length ? r.providers.map((p) => h("div", {}, h("strong", {}, p.provider), ` — ${p.evidence}`)) : "none", h("div", { class: "muted small", title: r.method }, "how this was worked out"))))) : h("p", { class: "muted small" }, "No approvals yet."));
}
function musicTrackView(w, kk, num, T) {
  const M = data.music?.choice;
  if (w.music_in_film || M?.kind === "scene") return h("div", { class: "conflict info" }, `The music is in the film (music in the scene${M?.note ? `: ${M.note}` : ""}): the video model made it with the voices, so it can't be removed, and exports have no clean version.`);
  const m = w.music;
  if (!m) return h("div", { class: "row" }, h("span", { class: "muted small" }, M?.kind === "client" ? "Empty." : "Empty: no music in the film. (The clean export sounds the same as the complete one.)"),
    M?.kind === "client" && M.song ? h("button", { onclick: () => { w.music = { id: M.song.id, name: M.song.name, from: M.start_s, to: M.end_s, at: 0, level: -10, duck: true, fade_in: 0.5, fade_out: 1.5 }; render(); } }, `Put the client's fragment on (${M.song.name}, ${mmss(M.start_s)}–${mmss(M.end_s)})`) : null);
  const len = Math.max(0, Math.min(m.to - m.from, T - m.at));
  return h("div", { class: "music-track" },
    h("div", { class: "small" }, h("strong", {}, m.name || "music"), ` · fragment ${mmss(m.from)}–${mmss(m.to)} · in the film from ${secs(m.at)} to ${secs(m.at + len)}${m.to - m.from > T - m.at ? " (cut at the film's end)" : ""}`),
    h("div", { class: "row" },
      h("label", { class: "inline" }, "starts at", h("input", { type: "range", min: 0, max: Math.max(0, T - 0.5), step: 0.1, value: m.at, oninput: (ev) => { m.at = Number(ev.target.value); ev.target.nextSibling.textContent = ` ${m.at.toFixed(1)} s`; }, onchange: () => render() }), h("span", {}, ` ${Number(m.at).toFixed(1)} s`)),
      h("label", { class: "inline" }, "level", h("input", { type: "range", min: -40, max: 6, step: 1, value: m.level, oninput: (ev) => { m.level = Number(ev.target.value); ev.target.nextSibling.textContent = ` ${m.level} dB`; }, onchange: () => render() }), h("span", {}, ` ${m.level} dB`))),
    h("div", { class: "row" },
      h("label", { class: "inline" }, "fragment from", num(m, "from", kk("mfrom"), 0.1, { min: 0 }), "to", num(m, "to", kk("mto"), 0.1, { min: 0 })),
      h("label", { class: "inline" }, "fade in", num(m, "fade_in", kk("mfi"), 0.1, { min: 0, max: 10 }), "out", num(m, "fade_out", kk("mfo"), 0.1, { min: 0, max: 10 }), "s"),
      h("label", { class: "inline" }, h("input", { type: "checkbox", checked: m.duck !== false, onchange: (ev) => { m.duck = ev.target.checked; render(); } }), "lowered under speech"),
      h("button", { class: "ghost", onclick: () => { w.music = null; render(); } }, "Remove the track")),
    h("p", { class: "muted small" }, "Every export makes two files: complete, and clean (without this track) for posting where a platform sound is added."));
}
function editView(e, E) {
  const A = data.activation;
  const latest = e.versions[0];
  const baseKey = `editbase:${e.id}`;
  const base = e.versions.find((v) => v.id === ui[baseKey]) || latest;
  const wk = `edit:${e.id}:${base.id}`;
  const w = ui[wk] ||= JSON.parse(JSON.stringify(base.spec));
  w.fps ||= 24;
  const dirty = JSON.stringify(w) !== JSON.stringify(base.spec);
  const T = w.items.reduce((s, it) => s + (pieceLen(it, w.fps) || 0), 0);
  const [W, H] = w.size.split("x").map(Number);
  const kk = (f) => `${wk}:${f}`;
  const num = (obj, f, key, step = 0.1, attrs = {}) => h("input", { type: "number", step, value: obj[f] ?? "", "data-key": key, class: "num", ...attrs, oninput: (ev) => { obj[f] = ev.target.value === "" ? "" : Number(ev.target.value); }, onchange: () => render() });
  const move = (arr, i, d) => { const j = i + d; if (j < 0 || j >= arr.length) return; [arr[i], arr[j]] = [arr[j], arr[i]]; render(); };
  const save = () => act(() => api("POST", `/api/edits/${e.id}/versions`, { spec: w, note: val(kk("note"), "") }).then((v) => { delete ui[wk]; ui[baseKey] = v.id; clear(kk("note")); v.notices.forEach((n) => toast(n)); }), "Saved as a new version");
  const ts = data.treatments;
  const sources = [...E.clips.filter((c) => c.here), ...E.videos, ...E.clips.filter((c) => !c.here)];
  const stillKey = `still:${wk}`, st = ui[stillKey];
  const place = ui[`place:${wk}`]; // {i, mode: 'custom'|'corners', pts}
  const getStill = (t) => act(async () => { ui[stillKey] = await api("POST", `/api/activations/${A.id}/still`, { spec: w, t }); });
  const onStillPoint = (p) => {
    if (!place) return;
    const t = w.texts[place.i];
    if (place.mode === "custom") { t.position = "custom"; t.x = Math.round((p[0] / W) * 1000) / 10; t.y = Math.round((p[1] / H) * 1000) / 10; delete ui[`place:${wk}`]; }
    else { place.pts.push(p); if (place.pts.length === 4) { t.position = "corners"; t.corners = place.pts; delete ui[`place:${wk}`]; } }
    render();
  };
  return h("div", { class: "film" },
    h("div", { class: "panel-head" }, h("h3", {}, e.name),
      h("select", { onchange: (ev) => { ui[baseKey] = ev.target.value; render(); } }, e.versions.map((v) => h("option", { value: v.id, selected: v.id === base.id }, `v${v.version}${v.source === "approver" ? " · changes asked" : ""} · ${fmtTime(v.created_at)}`))),
      h("span", { class: "muted small" }, `${w.items.length} piece(s) · ${secs(T)}${dirty ? " · unsaved changes" : ""}`),
      h("a", { class: "small", href: `/api/edit-versions/${base.id}/edit.json`, target: "_blank" }, `v${base.version} edit.json`)),
    base.source === "approver" ? h("div", { class: "conflict notice" }, base.note) : null,
    base.note && base.source !== "approver" ? h("p", { class: "muted small" }, `Note: ${base.note}`) : null,
    base.notices?.length ? h("div", { class: "conflict info" }, base.notices.join(" ")) : null,
    h("div", { class: "clip-opts" },
      h("label", {}, "Film size", h("select", { onchange: (ev) => { w.size = ev.target.value; render(); } }, Object.entries(E.sizes).map(([k, l]) => h("option", { value: k, selected: w.size === k }, l)))),
      h("label", {}, "Frame rate", h("select", { onchange: (ev) => { w.fps = Number(ev.target.value); render(); } }, E.frameRates.map((f) => h("option", { value: f, selected: w.fps === f }, `${f} fps`)))),
      h("label", {}, "From the treatment", h("select", { onchange: (ev) => { w.treatment_id = ev.target.value || null; render(); } }, h("option", { value: "" }, "—"), ts.map((t) => h("option", { value: t.id, selected: w.treatment_id === t.id }, `v${t.version} · ${fmtTime(t.created_at)}`))))),
    h("h4", {}, "Pieces, in order"),
    w.items.length ? null : h("p", { class: "muted small" }, "No clips yet."),
    w.items.map((it, i) => {
      const s = srcOf(E, it), p = s.probe;
      const off = shapeOff(it.crop ? { width: it.crop.w, height: it.crop.h } : p, w.size);
      return h("div", { class: "piece" },
        s.url ? h("video", { src: `${s.url}#t=${it.in || 0}`, preload: "metadata", muted: true, controls: true }) : h("div", {}),
        h("div", {},
          h("div", {}, h("strong", {}, `${i + 1}. ${s.label}`), s.origin && s.origin !== "upload" ? h("span", { class: "badge" }, ORIGIN[s.origin]) : null),
          h("div", { class: "muted small" }, p ? `${p.width}×${p.height}${p.fps ? ` · ${p.fps} fps` : ""} · ${secs(p.seconds)} · ${p.sound ? "sound" : "no sound (silence)"}` : "not probed"),
          h("div", { class: "row" },
            h("label", { class: "inline" }, "in", num(it, "in", kk(`in${i}`), 0.1, { min: 0 })),
            h("label", { class: "inline" }, "out", num(it, "out", kk(`out${i}`), 0.1, { min: 0 })),
            h("span", { class: "muted small" }, `= ${secs(pieceLen(it, w.fps))} in the film`)),
          h("div", { class: "row" },
            h("span", { class: off && !it.fit ? "gate small" : "muted small" }, off ? "Different shape from the film:" : "Shape:"),
            ["crop", "bars"].map((f) => h("label", { class: "inline" }, h("input", { type: "radio", name: `fit:${wk}:${i}`, checked: it.fit === f, onchange: () => { it.fit = f; render(); } }), f)),
            h("div", { class: "spacer" }),
            h("button", { class: "ghost", disabled: i === 0, onclick: () => move(w.items, i, -1) }, "↑"),
            h("button", { class: "ghost", disabled: i === w.items.length - 1, onclick: () => move(w.items, i, 1) }, "↓"),
            h("button", { class: "ghost", onclick: () => { w.items.splice(i, 1); render(); } }, "Remove")),
          h("details", { open: !!(it.crop || it.hold || it.slow || it.soften) || undefined }, h("summary", { class: "small" }, "Crop for a reaction, hold, slow, soften"),
            h("div", { class: "row" },
              h("span", { class: "small" }, "crop (clip pixels)"),
              ["x", "y", "w", "h"].map((c) => h("label", { class: "inline" }, c, h("input", { type: "number", class: "num", min: 0, value: it.crop?.[c] ?? "", "data-key": kk(`crop${c}${i}`),
                onchange: (ev) => { it.crop ||= {}; it.crop[c] = ev.target.value === "" ? "" : Number(ev.target.value); if (!["x", "y", "w", "h"].some((q) => it.crop[q] !== "" && it.crop[q] != null)) delete it.crop; render(); } }))),
              it.crop ? h("button", { class: "ghost", onclick: () => { delete it.crop; render(); } }, "no crop") : null),
            h("div", { class: "row" },
              h("label", { class: "inline" }, "hold the last frame", num(it, "hold", kk(`hold${i}`), 0.1, { min: 0, max: 10 }), "s"),
              h("label", { class: "inline", title: "never stretch speech" }, "slow ×", num(it, "slow", kk(`slow${i}`), 0.05, { min: 1, max: 2 }), h("span", { class: "muted small" }, "(a silent moment only: never stretch speech)")),
              h("label", { class: "inline" }, h("input", { type: "checkbox", checked: !!it.soften, onchange: (ev) => { if (ev.target.checked) it.soften = true; else delete it.soften; render(); } }), "gentle softening (an oversharp clip)")))));
    }),
    h("details", {}, h("summary", {}, "Add a clip"),
      sources.length ? h("div", { class: "row", style: "flex-wrap:wrap" }, sources.map((s) => h("div", { class: "src" },
        h("video", { src: s.url, preload: "metadata", muted: true, controls: true }),
        h("div", { class: "small" }, s.label, s.source === "clip" && !s.here ? h("span", { class: "muted" }, " · other activation") : null),
        h("div", { class: "muted small" }, s.probe ? `${s.probe.width}×${s.probe.height} · ${secs(s.probe.seconds)}${s.probe.sound ? "" : " · no sound"}` : "", s.origin && s.origin !== "upload" ? ` · ${ORIGIN[s.origin]}` : ""),
        s.check ? h("a", { class: "small", href: s.check, target: "_blank" }, s.origin === "line" ? "before / after (sound)" : "frames around the words") : null,
        s.origin === "line" && s.report ? h("div", { class: "muted small" }, lineReport(s.report)) : null,
        h("div", { class: "row" },
          h("button", { onclick: () => { w.items.push({ source: s.source, id: s.id, in: 0, out: s.probe?.seconds ?? 0, fit: null }); render(); } }, "+ add"),
          s.source === "video" ? h("button", { class: "ghost", onclick: () => act(() => api("DELETE", `/api/videos/${s.id}`), "Hidden") }, "Hide") : null)))) : h("p", { class: "muted small" }, "No finished clips or uploads yet.")),
    h("h4", {}, "Music track"),
    musicTrackView(w, kk, num, T),
    h("h4", {}, "Text on screen"),
    h("p", { class: "muted small" }, `Drawn by Pillow in a font that has every Romanian letter (each glyph is checked), laid over by FFmpeg. Cedillas (ş ţ) are turned into commas (ș ț) when you save. Safe area: ${H > W ? "out of the top 7%, the bottom 20% and the right 10% (platform buttons and caption), 5% on the left" : "5% from each edge"}.`),
    w.texts.map((t, i) => h("div", { class: "textrow" },
      h("textarea", { rows: 2, "data-key": kk(`text${i}`), value: t.text, oninput: (ev) => { t.text = ev.target.value; }, onchange: () => render() }),
      CEDILLA.test(t.text) ? h("div", { class: "conflict notice" }, "ş/ţ with a cedilla: they become ș/ț (comma below) when you save.") : null,
      h("div", { class: "row" },
        h("label", { class: "inline" }, "from", num(t, "start", kk(`ts${i}`), 0.1, { min: 0 })),
        h("label", { class: "inline" }, "to", num(t, "end", kk(`te${i}`), 0.1, { min: 0 })),
        h("label", { class: "inline" }, "fade", num(t, "fade", kk(`tf${i}`), 0.05, { min: 0 }), "s"),
        h("select", { onchange: (ev) => { t.position = ev.target.value; if (t.position === "custom" && t.x == null) { t.x = 50; t.y = 50; } render(); } },
          [["top", "top"], ["middle", "middle"], ["bottom", "bottom (the doc's 72%)"], ["custom", "a point I choose"], ["corners", "onto four corners (a sign, a wall)"]].map(([v, l]) => h("option", { value: v, selected: t.position === v }, l))),
        t.position === "custom" ? [h("label", { class: "inline" }, "x %", num(t, "x", kk(`tx${i}`), 0.5)), h("label", { class: "inline" }, "y %", num(t, "y", kk(`ty${i}`), 0.5))] : null,
        h("button", { class: "ghost", onclick: () => { ui[`place:${wk}`] = { i, mode: t.position === "corners" ? "corners" : "custom", pts: [] }; if (!st) getStill(t.start); else render(); } },
          t.position === "corners" ? "Mark 4 corners on the still" : "Place on the still")),
      t.position === "corners" ? h("div", { class: "muted small" }, t.corners ? `corners (top left, top right, bottom right, bottom left): ${t.corners.map((p) => p.join(",")).join("  ")}` : "No corners yet: show a still and click the four corners, starting top left, clockwise.") : null,
      h("div", { class: "row" },
        h("select", { onchange: (ev) => { t.font = ev.target.value; render(); } }, Object.entries(E.fonts).map(([k, l]) => h("option", { value: k, selected: (t.font || E.textFont) === k }, l))),
        h("label", { class: "inline", title: "height of the letters, as a share of the film's height" }, "size %", num(t, "size", kk(`tz${i}`), 0.5)),
        h("input", { type: "color", value: t.color, onchange: (ev) => { t.color = ev.target.value; render(); } }),
        h("select", { onchange: (ev) => { t.box = ev.target.value; render(); } }, [["none", "no box"], ["shade", "dark box"], ["solid", "solid box (to cover words)"]].map(([v, l]) => h("option", { value: v, selected: (t.box === true ? "shade" : t.box || "none") === v }, l))),
        t.box === "solid" ? h("input", { type: "color", value: t.box_color || "#000000", onchange: (ev) => { t.box_color = ev.target.value; render(); } }) : null,
        h("button", { class: "ghost", onclick: () => getStill(Math.min(T, (Number(t.start) + Number(t.end)) / 2)) }, "Still of this moment"),
        h("button", { class: "ghost", onclick: () => { w.texts.splice(i, 1); render(); } }, "Remove")),
      st?.texts?.[i] ? h("div", { class: st.texts[i].inside_safe ? "muted small" : "gate small" }, `At ${secs(st.t)}: ${st.texts[i].edge}`) : null)),
    h("button", { class: "ghost", onclick: () => { w.texts.push({ text: "", start: 0, end: Math.max(1, Math.round(T * 10) / 10 || 3), position: "bottom", size: 4.5, color: "#ffffff", box: "none", fade: 0.2, font: E.textFont }); render(); } }, "+ Text"),
    st ? h("div", { class: "still" },
      h("div", { class: "row" }, h("strong", { class: "small" }, `Still at ${secs(st.t)}`), place ? h("span", { class: "gate small" }, place.mode === "corners" ? `Click corner ${place.pts.length + 1} of 4 (top left, top right, bottom right, bottom left)` : "Click where the middle of the text goes") : null,
        h("label", { class: "inline" }, "at", h("input", { type: "number", class: "num", step: 0.1, value: st.t, onchange: (ev) => getStill(Number(ev.target.value)) }), "s"),
        h("button", { class: "ghost", onclick: () => { delete ui[stillKey]; delete ui[`place:${wk}`]; render(); } }, "Close")),
      markable(st.png, W, H, { onPoint: onStillPoint, marks: [
        (({ l, t, r, b }) => ({ x: W * l, y: H * t, w: W * (1 - l - r), h: H * (1 - t - b), cls: "mark-safe" }))(H > W ? E.safeAreas.vertical : E.safeAreas.other),
        ...(place?.pts || []).map(([x, y]) => ({ x, y, r: 6, cls: "mark-pt" }))] })) : null,
    h("div", { class: "row", style: "margin-top:12px" },
      h("input", { "data-key": kk("note"), placeholder: "A note for this version (optional)", value: val(kk("note"), ""), oninput: (ev) => { drafts[kk("note")] = ev.target.value; } }),
      h("button", { disabled: !dirty && base.id === latest.id && !val(kk("note"), ""), onclick: save }, `Save as v${latest.version + 1}`),
      dirty ? h("button", { class: "ghost", onclick: () => { delete ui[wk]; render(); } }, "Discard changes") : null,
      h("button", { class: "ghost", disabled: !w.items.length, onclick: () => getStill(0) }, "Still"),
      h("button", { class: "accent", disabled: dirty, title: dirty ? "Save first: an export is made from a saved version" : "", onclick: () => act(() => api("POST", `/api/edit-versions/${base.id}/export`), "Exporting in the background") }, `Export v${base.version}`)));
}
function repairPanel(E, A) {
  const R = ui.repair ||= { source: "", t: 1, from: 0, to: "", clean: "", last: "", words: "", font: "liberation-sans-bold", mode: "box" };
  const pics = [...E.clips, ...E.videos];
  const s = pics.find((x) => `${x.source}:${x.id}` === R.source);
  const loadFrame = () => act(async () => { const [source, id] = R.source.split(":"); R.frame = await api("POST", `/api/activations/${A.id}/source-frame`, { source, id, t: R.t }); });
  const go = () => act(async () => {
    const [source, id] = R.source.split(":");
    const r = await api("POST", `/api/activations/${A.id}/repairs`, { source, id, from: R.from, to: R.to === "" ? s?.probe?.seconds : R.to, clean: R.clean, last: R.last, box: R.box, still_rows: R.rows, words: R.words, font: R.font });
    r.notices.forEach((n) => toast(n));
  }, "Repairing in the background; the result is a new clip");
  const inp = (f, attrs = {}) => h("input", { class: "num", type: "number", step: 0.05, value: R[f] ?? "", ...attrs, onchange: (ev) => { R[f] = ev.target.value === "" ? "" : Number(ev.target.value); render(); } });
  return h("details", { class: "film", open: !!R.source || undefined }, h("summary", {}, h("strong", {}, "Repair words the model wrote wrong")),
    h("p", { class: "muted small" }, "For a nearly still shot where nothing passes in front of the words and there is a clean frame before they appear; light letters on a darker ground. It takes the background from the clean frame, follows tiny drift and slow light changes, and draws the right words with the same fade. The result is a new clip; the model's clip is never changed. If there's no such shot: cover the words with a solid box in Text on screen, or accept them."),
    h("div", { class: "row" },
      h("select", { onchange: (ev) => { R.source = ev.target.value; R.frame = null; R.box = R.rows = null; render(); } }, h("option", { value: "" }, "choose a clip"), pics.map((x) => h("option", { value: `${x.source}:${x.id}`, selected: R.source === `${x.source}:${x.id}` }, x.label))),
      s ? [h("label", { class: "inline" }, "frame at", inp("t", { min: 0 }), "s"), h("button", { class: "ghost", onclick: loadFrame }, "Show the frame")] : null),
    R.frame ? h("div", {},
      h("div", { class: "row" }, h("span", { class: "small" }, "Drag on the picture to mark:"),
        h("label", { class: "inline" }, h("input", { type: "radio", name: "rmode", checked: R.mode === "box", onchange: () => { R.mode = "box"; render(); } }), "the box around the wrong words"),
        h("label", { class: "inline" }, h("input", { type: "radio", name: "rmode", checked: R.mode === "rows", onchange: () => { R.mode = "rows"; render(); } }), "a still band elsewhere (to follow drift)")),
      h("div", { class: "still" }, markable(R.frame.png, R.frame.width, R.frame.height, {
        onBox: (b) => { if (R.mode === "box") R.box = b; else R.rows = [b[1], b[3]]; render(); },
        marks: [R.box && { x: R.box[0], y: R.box[1], w: R.box[2] - R.box[0], h: R.box[3] - R.box[1], cls: "mark-a" }, R.rows && { x: 0, y: R.rows[0], w: R.frame.width, h: R.rows[1] - R.rows[0], cls: "mark-band" }].filter(Boolean) })),
      h("div", { class: "muted small" }, `box ${R.box ? R.box.join(", ") : "not marked"} · still band rows ${R.rows ? R.rows.join("–") : "not marked"} (clip pixels)`)) : null,
    s ? h("div", {},
      h("div", { class: "row" },
        h("label", { class: "inline" }, "shot from", inp("from", { min: 0 }), "s"),
        h("label", { class: "inline" }, "to", inp("to", { min: 0, placeholder: secs(s.probe?.seconds) }), "s"),
        h("label", { class: "inline" }, "clean frame (before the words) at", inp("clean", { min: 0 }), "s"),
        h("label", { class: "inline" }, "the words fully there at", inp("last", { min: 0, placeholder: "shot end" }), "s")),
      h("div", { class: "row" },
        h("input", { placeholder: "The right words, e.g. Preț mic", value: R.words, oninput: (ev) => { R.words = ev.target.value; } }),
        h("select", { title: "a font close to the model's", onchange: (ev) => { R.font = ev.target.value; } }, Object.entries(E.fonts).map(([k, l]) => h("option", { value: k, selected: R.font === k }, l))),
        h("button", { disabled: !R.box || !R.rows || R.clean === "", onclick: go }, "Repair (makes a new clip)"))) : null);
}
function soundPanel(E, A) {
  const S = ui.swap ||= { picture: "", sound: "", offset: 0 };
  const pics = [...E.clips, ...E.videos], sounds = [...E.sounds, ...pics.filter((x) => x.probe?.sound)];
  const go = () => act(() => { const [ps, pid] = S.picture.split(":"), [ss, sid] = S.sound.split(":"); return api("POST", `/api/activations/${A.id}/sound-swaps`, { picture: { source: ps, id: pid }, sound: { source: ss, id: sid }, offset: S.offset }); }, "Putting the sound back; the result is a new clip");
  return h("details", { class: "film", open: !!S.picture || undefined }, h("summary", {}, h("strong", {}, "Put repaired sound back under the untouched picture")),
    h("p", { class: "muted small" }, "The picture is copied, not re-encoded; its md5 is compared before and after and must be the same, or nothing is kept. The result is a new clip."),
    h("div", { class: "row" },
      h("select", { onchange: (ev) => { S.picture = ev.target.value; render(); } }, h("option", { value: "" }, "the picture"), pics.map((x) => h("option", { value: `${x.source}:${x.id}`, selected: S.picture === `${x.source}:${x.id}` }, x.label))),
      h("select", { onchange: (ev) => { S.sound = ev.target.value; render(); } }, h("option", { value: "" }, "the sound"), sounds.map((x) => h("option", { value: `${x.source}:${x.id}`, selected: S.sound === `${x.source}:${x.id}` }, `${x.label}${x.kind === "audio" ? " (sound file)" : ""}`))),
      h("label", { class: "inline" }, "starts at", h("input", { type: "number", class: "num", step: 0.01, min: 0, value: S.offset, onchange: (ev) => { S.offset = Number(ev.target.value) || 0; } }), "s"),
      h("button", { disabled: !S.picture || !S.sound, onclick: go }, "Put it back (makes a new clip)")));
}
const APPROVAL = { reading: "preparing the page (reading the DNA used)", waiting: "waiting for the approver", approved: "approved", changes: "changes asked" };
function checksView(C) {
  if (!C) return null;
  const ok = (b) => h("span", { class: b ? "ok" : "gate" }, b ? "✓" : "✗");
  const row = (label, good, text) => h("tr", {}, h("td", {}, good == null ? "" : ok(good)), h("td", {}, label), h("td", {}, text));
  return h("details", {}, h("summary", { class: "small" }, "Checks (what a program can check)"),
    h("table", { class: "register" },
      row("size", C.size.ok, C.size.got),
      row("length", C.seconds.ok, `${secs(C.seconds.got)} (expected ${secs(C.seconds.expected)})`),
      row("frames", C.frames.ok, `${C.frames.got} (expected ${C.frames.expected})`),
      row("sound", C.sound.ok, C.sound.present ? `mean ${C.sound.mean_db} dB, peak ${C.sound.max_db} dB${C.sound.silent ? " — silent" : ""}` : "no sound"),
      row("black", C.black.length ? null : true, C.black.length ? C.black.map((b) => `${secs(b.start)}–${secs(b.end)}`).join(", ") + " (intended?)" : "none"),
      row("loudness", null, C.loudness && Number.isFinite(C.loudness.i) ? `${C.loudness.i} LUFS, true peak ${C.loudness.tp} dBTP, range ${C.loudness.lra} LU · ${C.loudness.target}` : C.sound.silent ? "no reading: the sound is silent" : "not read"),
      row("label in the first frame", C.label.first_frame, C.label.first_frame ? "present" : "NOT found"),
      ...C.required.map((r) => row(`required: “${r.line}”`, r.on_screen ? true : null, r.on_screen ? `on screen (text ${r.on_screen})` : "not on screen (it may be spoken; a program can't check that)")),
      ...C.texts.map((t) => row(`text ${t.n}`, t.inside_safe, t.edge))),
    h("p", { class: "muted small" }, "A program can't check a finished gesture, a clipped consonant, or whether it's funny: look at the stills and the film."));
}
function exportView(x, E) {
  const live = x.status === "queued" || x.status === "rendering";
  const job = E.jobs.find((j) => j.payload?.exportId === x.id && j.status === "running");
  return h("div", { class: "export" },
    h("div", { class: "panel-head" },
      h("strong", {}, `${E.edits.find((e) => e.id === x.edit_id)?.name || "Edit"} v${x.version}`),
      h("span", { class: "muted small" }, `${fmtTime(x.created_at)} · ${x.labels.join(" · ")}${x.approved_from ? " · the approved copy" : ""}`),
      h("span", { class: `badge` }, x.status === "done" ? `${secs(x.probe?.seconds)} · ${x.probe?.width}×${x.probe?.height} · ${x.probe?.fps} fps` : live ? `${x.status}${job?.live ? `: ${job.live}` : "…"}` : x.status)),
    x.status === "failed" ? h("div", { class: "conflict stop" }, x.error, h("button", { class: "ghost", onclick: () => act(() => api("POST", `/api/exports/${x.id}/again`), "Rendering again") }, "Render again")) : null,
    x.summary ? h("div", { class: "auto-summary" }, h("strong", { class: "small" }, "The edit, made by itself from the director's hand-over (correct anything in the editor: a new version, a new export):"),
      h("ul", { class: "small" }, x.summary.map((l) => h("li", {}, l)))) : null,
    x.status === "done" ? h("div", { class: "export-body" },
      h("video", { src: `/exports/${x.id}`, controls: true, preload: "metadata", playsinline: true }),
      h("div", {},
        h("div", { class: "muted small" }, `sha256 ${x.sha256.slice(0, 16)}… · ${x.bytes > 1e6 ? `${(x.bytes / 1e6).toFixed(1)} MB` : `${Math.round(x.bytes / 1e3)} KB`}`),
        h("div", { class: "row" }, h("a", { href: `/exports/${x.id}?download=1` }, "Download MP4 (complete)"),
          x.clean_file ? h("a", { href: `/exports/${x.id}/clean?download=1` }, "Download MP4 (clean, without the music added in editing)") : null,
          x.edit_json ? h("a", { href: `/exports/${x.id}/edit.json`, target: "_blank" }, "edit.json") : null),
        x.clean_note ? h("div", { class: x.clean_file ? "muted small" : "conflict info" }, x.clean_file ? `Clean version: ${x.clean_note}.` : x.clean_note) : null,
        x.music ? h("div", { class: "small" }, h("strong", {}, "Music: "), x.music.text) : null,
        x.checks?.stills ? h("div", { class: "stills" }, x.checks.stills.map((s) => h("figure", {}, h("img", { src: s.url, onclick: () => lightbox(s.url) }), h("figcaption", { class: "small muted" }, `${s.what} · ${secs(s.t)}`)))) : null,
        checksView(x.checks),
        !x.approved_from && !x.approvals.length ? h("div", { style: "margin-top:10px" },
          h("button", { onclick: () => act(() => api("POST", `/api/exports/${x.id}/approvals`), "Sent: the approval page is being prepared") }, "Send for the talent's approval"),
          h("p", { class: "muted small" }, "Makes a link per talent for the approver named in their rules. Claude reads which DNA lines the film uses (a few cents).")) : null,
        x.approvals.map((ap) => h("div", { class: "approval" },
          h("div", {}, h("strong", {}, ap.talent), ` · ${ap.approver} · `, h("span", { class: ap.status === "approved" ? "ok" : ap.status === "changes" ? "gate" : "muted" }, APPROVAL[ap.status])),
          ap.dna_error ? h("div", { class: "conflict stop" }, ap.dna_error, h("button", { class: "ghost", onclick: () => act(() => api("POST", `/api/approvals/${ap.id}/read-again`), "Reading again") }, "Read again")) : null,
          ap.status !== "reading" ? h("div", { class: "row" }, h("input", { value: ap.link, readonly: true, onclick: (ev) => ev.target.select() }),
            h("button", { class: "ghost", onclick: () => navigator.clipboard.writeText(ap.link).then(() => toast("Link copied")) }, "Copy link")) : null,
          ap.words ? h("div", { class: "msg-text" }, `“${ap.words}”`) : null,
          ap.dna_used ? h("details", {}, h("summary", { class: "small" }, `DNA used, as the approver sees it (${ap.dna_used.length})`), h("ul", {}, ap.dna_used.map((l) => h("li", {}, l.text, h("span", { class: "muted small" }, ` — ${l.where}`))))) : null)))) : null);
}

// ---------- voices (ElevenLabs) and replacing a spoken line ----------
const n0 = (x) => Number(x || 0).toLocaleString("en");
function accountLine() {
  const V = voiceAccount;
  if (!V || V.loading) return h("span", { class: "muted small" }, "Reading the ElevenLabs account…");
  if (V.error) return h("span", { class: "gate small" }, `ElevenLabs: ${V.error}`);
  const S = V.subscription;
  return h("span", { class: "muted small" }, S ? `ElevenLabs ${S.tier}: ${n0(S.left)} characters left of ${n0(S.limit)} this period${S.resets ? ` (resets ${S.resets})` : ""}` : "", " ",
    h("button", { class: "ghost", onclick: () => loadVoiceAccount(true) }, "Read again"));
}
function allowanceRow() {
  const V = voiceAccount || {}, k = "voice:allowance";
  const cur = data.voiceData?.allowance ?? V.allowance;
  return h("div", { class: "row" },
    h("span", { class: "small" }, cur == null ? "No character allowance set yet: nothing real can be sent." : `Allowance ${n0(cur)} characters · ${n0(data.voiceData?.committed ?? V.committed)} used or held`),
    h("input", { class: "num", type: "number", min: 0, step: 100, placeholder: "characters", value: val(k, ""), oninput: (e) => { drafts[k] = e.target.value; } }),
    h("button", { class: "ghost", onclick: () => act(() => api("PUT", "/api/voice/allowance", { chars: val(k) }).then(() => { clear(k); loadVoiceAccount(); }), "Allowance set") }, "Set allowance"));
}
const VSTATUS = { card: "card (not sent)", approved: "approved, waiting to send", sending: "sending (once)", done: "done", partial: "partly done", refused: "refused", unknown: "unclear: counted as used", not_sent: "not sent", failed: "failed" };
function voiceCard(c, { onUse } = {}) {
  const D = c.display, R = c.request;
  const k = `vc:${c.id}`;
  return h("div", { class: "card voice-card" },
    h("div", { class: "panel-head" },
      h("strong", {}, c.kind === "reading" ? `${D.readings} reading${D.readings > 1 ? "s" : ""}: “${D.line}”` : c.kind === "change_voice" ? `Change the voice in ${D.clip} into ${D.talent}'s voice` : `Make the voice “${D.name}” for ${D.talent}`),
      h("span", { class: `badge${c.mode === "test" ? "" : " paid"}` }, c.mode === "test" ? "TEST (local voice, nothing leaves the machine)" : "REAL"),
      h("span", { class: "badge" }, VSTATUS[c.status] || c.status)),
    c.kind === "reading" ? h("div", { class: "small" },
      h("div", {}, `Speaker: ${D.speaker} · voice: ${D.voice.whose} · model ${D.model}`),
      D.voice.library ? h("div", { class: "muted" }, `A voice from the ElevenLabs library${D.voice.library.notice_period_days != null ? ` (its owner gives ${D.voice.library.notice_period_days} days' notice before withdrawing it)` : ""}: ElevenLabs' library terms apply; I can't read them from the API.`) : null,
      h("div", {}, `${n0(D.chars)} characters × ${D.multiplier} = ${n0(D.each)} a reading × ${D.readings} = at most ${n0(c.credits_max)} characters (≈ $${D.usd.toFixed(3)} at ElevenLabs' published API rate; on your plan it comes out of the plan's characters)`),
      h("div", { class: "muted" }, D.note))
      : c.kind === "change_voice" ? h("div", { class: "small" },
        h("div", {}, `The film's whole sound (${secs(D.film.seconds)}${D.film.padded_s ? `, with ${secs(D.film.padded_s)} of silence added at the end` : ""}), sent as mono 16-bit WAV, ${n0(D.sent.bytes)} bytes, sha256 ${D.sent.sha256.slice(0, 12)}…`),
        h("div", {}, `1. Isolate the voice (ElevenLabs Voice Isolator) → 2. Voice Changer (${D.model}) with “${D.voice.name}” (${D.voice.id}), timing kept.`),
        h("div", {}, D.credits_note), h("div", { class: "muted" }, D.after))
      : h("div", { class: "small" },
        h("div", {}, `Recording “${D.recording.name}” ${secs(D.recording.from)}–${secs(D.recording.to)} (${secs(D.recording.seconds)}), sent as mp3 192 kbps, sha256 ${D.recording.sha256.slice(0, 12)}…`),
        h("div", {}, `Whose voice: ${D.voice.owner}${D.voice.real_person ? ` · written consent from ${D.voice.consent_by} (${D.voice.consent_document}), until ${D.voice.consent_until}` : " · not a real person"} · advertising allowed: ${D.voice.ads_allowed ? `yes (confirmed by ${D.voice.confirmed_by})` : "no"}`),
        h("div", {}, D.isolate ? `1. Isolate the voice (ElevenLabs Voice Isolator) → 2. make an instant clone from the isolated voice, named “${D.name}”.` : `Make an instant clone, named “${D.name}” (no isolation).`),
        h("div", {}, D.credits_note, D.isolate ? ` (≈ $${D.usd.toFixed(3)} at the published $0.12 a minute)` : "")),
    (D.notices || []).map((n) => h("div", { class: "muted small" }, n)),
    h("details", {}, h("summary", { class: "small" }, `The exact requests (${R.steps.length})`),
      R.steps.map((st, i) => h("pre", { class: "small" }, `${i + 1}. POST ${R.address}${st.path}\nxi-api-key: (from .env, never shown)\n${st.json ? `content-type: application/json\n\n${st.body_text}` : `content-type: multipart/form-data\n${Object.entries(st.form).map(([a, b]) => `${a}=${b}`).join("\n")}\n${st.files.map((f) => `${f.field}=@${f.name}${f.from_step != null ? " (the isolated voice from step 1)" : ` (${n0(f.bytes)} bytes, sha256 ${f.sha256})`}`).join("\n")}`}`))),
    c.allowance ? h("div", { class: c.allowance.over ? "gate small" : "muted small" }, c.allowance.text) : null,
    c.status === "card" ? h("div", { class: "row" },
      h("button", { class: c.mode === "real" ? "accent" : "", onclick: () => confirm(c.mode === "real" ? `Send ${R.steps.length} request${R.steps.length > 1 ? "s" : ""} to ElevenLabs, at most ${n0(c.credits_max)} characters?` : "Run this test card on the local voice?") && act(() => api("POST", `/api/voice-cards/${c.id}/approve`, { code: c.approval_code }), "Approved; sending once") },
        c.mode === "real" ? `Approve and send: at most ${n0(c.credits_max)} characters` : "Run the test"),
      h("span", { class: "muted small" }, `code ${c.approval_code.slice(0, 12)}`)) : null,
    c.error ? h("div", { class: c.status === "done" ? "conflict info" : "conflict stop" }, c.error) : null,
    c.used_note ? h("div", { class: "muted small" }, c.mode === "test" ? `Characters: ${c.used_note}` : `Characters: ${c.credits_used != null ? `${n0(c.credits_used)} used` : "held at the maximum"} · ${c.used_note}`) : null,
    c.mode === "real" && ["unknown", "partial"].includes(c.status) && c.credits_used == null ? h("div", { class: "row" },
      h("input", { class: "num", type: "number", min: 0, placeholder: "characters", value: val(`${k}:settle`, ""), oninput: (e) => { drafts[`${k}:settle`] = e.target.value; } }),
      h("button", { class: "ghost", onclick: () => act(() => api("POST", `/api/voice-cards/${c.id}/settle`, { chars: val(`${k}:settle`) }), "Settled") }, "Settle by hand (from the account's history)")) : null,
    c.results.filter((r) => r.what === "reading" && r.status === "done").length ? h("div", { class: "readings" }, c.results.filter((r) => r.what === "reading").map((r) => h("div", { class: "row" },
      h("span", { class: "small" }, `Reading ${r.n}${r.seconds ? ` · ${secs(r.seconds)}` : ""}`),
      r.status === "done" ? [h("audio", { src: r.audio ? `/audio/${r.audio}` : `/videos/${r.video}`, controls: true, preload: "none" }), r.audio ? h("span", { class: "muted small" }, `kept as audio ${r.audio}`) : null, onUse && r.video ? h("button", { class: "ghost", onclick: () => onUse(r.video) }, "Use in “Replace a spoken line”") : null] : h("span", { class: "gate small" }, `${r.status}: ${r.error || ""}`)))) : null,
    c.results.filter((r) => r.what === "change" && r.status === "done").map((r) => h("div", { class: "row" }, h("span", { class: "small" }, `Changed voice · ${secs(r.seconds)}`), h("audio", { src: `/audio/${r.audio}`, controls: true, preload: "none" }), h("span", { class: "muted small" }, `kept as audio ${r.audio}`))),
    c.results.filter((r) => r.what === "add_voice" && r.status === "done").map((r) => h("div", { class: "ok small" }, `Voice made: ${r.voice_id}${r.requires_verification ? " — ElevenLabs says it needs verification before use" : ""}`)),
    c.results.filter((r) => r.status !== "done" && r.what !== "reading").map((r) => h("div", { class: "gate small" }, `${r.what}: ${r.status}${r.error ? ` — ${r.error}` : ""}`)));
}
function voicePanel(A) {
  const VD = data.voiceData;
  if (!VD) return null;
  const V = voiceAccount || {};
  const F = ui.vform ||= { text: "", speaker: VD.talents[0]?.id || "", voice: "", model: "", readings: 3, test: false };
  const sp = VD.talents.find((t) => t.id === F.speaker);
  const models = V.models || [];
  const model = F.model || (models.find((m) => m.id === "eleven_v4") || models.find((m) => m.id === "eleven_v3") || models[0])?.id || "";
  const roVoices = (V.voices || []).filter((v) => v.language === "ro"), other = (V.voices || []).filter((v) => v.language !== "ro");
  const make = () => act(async () => {
    const r = await api("POST", `/api/activations/${A.id}/voice-cards`, { text: F.text, talent_id: F.speaker || null, voice_id: F.voice, model_id: model, readings: F.readings, mode: F.test ? "test" : "real" });
    r.notices.forEach((n) => toast(n));
  }, "Card made; nothing sent");
  return h("details", { class: "film", open: VD.cards.length ? true : undefined }, h("summary", {}, h("strong", {}, "Voices: readings of a line (ElevenLabs, Romanian)")),
    h("p", { class: "muted small" }, "Several readings of the same line to choose from. The talent's lines are read in the talent's own voice whenever they have one whose terms allow advertising. Each card shows the exact requests and the most characters they can use; nothing is sent until you approve that card. Each request is sent once; an unclear answer counts as used."),
    h("div", { class: "row" }, accountLine()), allowanceRow(),
    h("textarea", { rows: 2, placeholder: "The line, in Romanian, e.g. Tudore, îmi dai și mie puțin?", value: F.text, oninput: (e) => { F.text = e.target.value; } }),
    h("div", { class: "row" },
      h("label", { class: "inline" }, "spoken by", h("select", { onchange: (e) => { F.speaker = e.target.value; render(); } }, VD.talents.map((t) => h("option", { value: t.id, selected: F.speaker === t.id }, t.name)), h("option", { value: "", selected: !F.speaker }, "someone else"))),
      sp?.voice ? h("span", { class: sp.problem ? "gate small" : "ok small" }, sp.problem || `read in ${sp.name}'s voice: ${sp.voice.name} (v${sp.voice.version})`)
        : h("label", { class: "inline" }, sp ? `${sp.name} has no voice yet; read by` : "voice", h("select", { onchange: (e) => { F.voice = e.target.value; } }, h("option", { value: "" }, "choose a voice"),
          h("optgroup", { label: "Romanian" }, roVoices.map((v) => h("option", { value: v.id, selected: F.voice === v.id }, `${v.name} · ${v.category}${v.gender ? ` · ${v.gender}` : ""}`))),
          h("optgroup", { label: "Other" }, other.map((v) => h("option", { value: v.id, selected: F.voice === v.id }, `${v.name} · ${v.category}`))))),
      h("label", { class: "inline" }, "model", h("select", { onchange: (e) => { F.model = e.target.value; render(); } }, models.map((m) => h("option", { value: m.id, selected: model === m.id }, `${m.id} (${m.multiplier} char/char)`)))),
      h("label", { class: "inline" }, "readings", h("input", { class: "num", type: "number", min: 1, max: 6, value: F.readings, onchange: (e) => { F.readings = Number(e.target.value); render(); } })),
      h("label", { class: "inline" }, h("input", { type: "checkbox", checked: F.test, onchange: (e) => { F.test = e.target.checked; render(); } }), "test (local voice)"),
      h("button", { disabled: !F.text.trim(), onclick: make }, "Make the card")),
    VD.cards.map((c) => voiceCard(c, { onUse: (vid) => { (ui.lf ||= {}).rec = `video:${vid}`; ui.lf.open = true; render(); toast("Chosen as the recording below"); } })));
}
function lineReport(r) {
  const out = [];
  const recLine = (rc, orig, n) => `${n ? `line ${n}: ` : ""}recording ${rc.at != null ? `at ${Number(rc.at).toFixed(2)} s, ` : ""}${rc.gain_db >= 0 ? "+" : ""}${rc.gain_db} dB (matched to the original speech ${orig} dB${rc.adjust_db ? `, yours ${rc.adjust_db >= 0 ? "+" : ""}${rc.adjust_db}` : ""})${rc.room ? `, room ${rc.room.wet_db} dB / ${rc.room.decay_s} s` : ""}${rc.tempo > 1 ? `, sped up ${rc.sped_up_percent}% (pitch unchanged)` : ""}${rc.past_mouth_s != null ? `, ends ${Math.abs(rc.past_mouth_s).toFixed(2)} s ${rc.past_mouth_s > 0 ? "after" : "before"} the mouth closes (${rc.mouth_closes.toFixed(2)} s)` : ""}`;
  if ((r.lines || []).length > 1) r.lines.forEach((l, i) => out.push(l.recording ? recLine(l.recording, l.original_speech_db, i + 1) : `line ${i + 1}: ${secs(l.from)}–${secs(l.to)} removed`));
  else if (r.recording) out.push(recLine(r.recording, r.original_speech_db, 0));
  if (r.fill) out.push(`background from ${secs(r.fill.from)}–${secs(r.fill.to)}`);
  if (r.speech_lowered) out.push(`speech band ${r.speech_lowered.lo_hz}–${r.speech_lowered.hi_hz} Hz lowered ${r.speech_lowered.by_db} dB`);
  out.push(`picture copied (md5 same)`, `outside the ${(r.lines || []).length > 1 ? "stretches" : "stretch"}: same samples before encoding${r.encoded?.difference_below_sound_db != null ? `; after AAC 256 kbps the difference is ${r.encoded.difference_below_sound_db} dB below the sound` : ""}`);
  return out.join(" · ");
}
function waveSel(url, seconds, sel, onPick, marks = []) {
  const W = 760, H = 80;
  const c = h("canvas", { width: W, height: H, class: "waveform" });
  const pk = ui[`peaks:${url}`];
  if (!pk) { ui[`peaks:${url}`] = { peaks: [] }; api("GET", url).then((p) => { ui[`peaks:${url}`] = p; render(); }).catch((e) => toast(e.message, true)); }
  const draw = (a, b) => {
    const g = c.getContext("2d"); g.clearRect(0, 0, W, H);
    const sx = (t) => (t / seconds) * W;
    if (a != null && b != null) { g.fillStyle = "rgba(220,140,60,.25)"; g.fillRect(sx(Math.min(a, b)), 0, Math.abs(sx(b) - sx(a)), H); }
    g.fillStyle = "#7a8a99";
    (pk?.peaks || []).forEach((v, i, arr) => { const x = (i / arr.length) * W, y = v * (H / 2 - 2); g.fillRect(x, H / 2 - y, Math.max(1, W / arr.length - 0.3), 2 * y || 1); });
    for (const m of marks) if (m.from != null) { g.fillStyle = m.color; g.fillRect(sx(m.from), H - 6, Math.max(2, sx(m.to) - sx(m.from)), 6); }
  };
  setTimeout(() => draw(sel[0], sel[1]));
  let from = null;
  const t = (e) => { const r = c.getBoundingClientRect(); return Math.round(Math.min(1, Math.max(0, (e.clientX - r.left) / r.width)) * seconds * 100) / 100; };
  c.addEventListener("mousedown", (e) => { from = t(e); draw(from, from); });
  c.addEventListener("mousemove", (e) => { if (from != null) draw(from, t(e)); });
  const done = (e) => { if (from == null) return; const to = t(e); const a = Math.min(from, to), b = Math.max(from, to); from = null; if (b - a >= 0.1) onPick(a, b); else draw(sel[0], sel[1]); };
  c.addEventListener("mouseup", done); c.addEventListener("mouseleave", done);
  return c;
}
// Mouths are measured from frames, not from the sound (docs/craft/editing.md): every frame around a moment, with its time.
function mouthFrames(A, s, L) {
  const at = L.mouth_at ?? (L.to === "" ? "" : Number(L.to));
  const look = () => act(async () => { L.mouth = await api("GET", `/api/activations/${A.id}/mouth/${s.source}/${s.id}?at=${at}&before=0.4&after=0.4`); }, "Frames ready");
  return h("div", {},
    h("div", { class: "row" }, h("label", { class: "inline" }, "Frames of the mouth around", h("input", { class: "num", type: "number", step: 0.01, value: at, onchange: (ev) => { L.mouth_at = ev.target.value === "" ? "" : Number(ev.target.value); render(); } }), "s (±0.4 s)"),
      h("button", { class: "ghost", disabled: at === "", onclick: look }, "Show every frame"),
      h("span", { class: "muted small" }, "Put the end of each line where the mouth closes, measured here, not on the waveform.")),
    L.mouth && L.mouth.from <= at && at <= L.mouth.to ? h("img", { src: L.mouth.png, style: "max-width:100%;margin:6px 0", alt: `frames ${L.mouth.from}–${L.mouth.to} s` }) : null);
}
function lineFixPanel(E, A) {
  const L = ui.lf ||= {};
  Object.assign(L, { clip: L.clip ?? "", from: L.from ?? "", to: L.to ?? "", mode: L.mode ?? "", fill_at: L.fill_at ?? "", duck_db: L.duck_db ?? -24, rec: L.rec ?? "", rfrom: L.rfrom ?? 0, rto: L.rto ?? "", at: L.at ?? "", adjust: L.adjust ?? 0, room: !!L.room, room_db: L.room_db ?? -18, room_s: L.room_s ?? 0.35, speed: L.speed ?? 0, mclose: L.mclose ?? "", lines: L.lines ?? [] });
  const pics = [...E.clips, ...E.videos].filter((x) => x.probe?.sound);
  const s = pics.find((x) => `${x.source}:${x.id}` === L.clip);
  const recs = E.sounds;
  const r = recs.find((x) => `${x.source}:${x.id}` === L.rec);
  const recLen0 = r ? (L.rto === "" ? r.probe?.seconds || 0 : Number(L.rto)) - Number(L.rfrom || 0) : 0;
  const recLen = recLen0 / (1 + Number(L.speed || 0) / 100); // sped up at most 10%, pitch unchanged
  const at = L.at === "" ? (L.from === "" ? "" : Number(L.from)) : Number(L.at);
  // several lines in one run: each kept here with its own stretch, recording, place, speed-up and where the mouth closes
  const current = () => L.from === "" || L.to === "" ? null : { from: L.from, to: L.to, mouth_closes: L.mclose, label: r ? r.label : "(removed)",
    recording: L.rec ? (([rs, rid]) => ({ source: rs, id: rid, at, from: L.rfrom, to: L.rto, speed_up_percent: Number(L.speed || 0), adjust_db: L.adjust, room_db: L.room ? L.room_db : "", room_s: L.room_s }))(L.rec.split(":")) : null };
  const keep = () => { const c = current(); if (!c) return; L.lines.push(c); Object.assign(L, { from: "", to: "", at: "", rec: "", rfrom: 0, rto: "", speed: 0, mclose: "", mouth_at: undefined }); render(); };
  const inp = (f, attrs = {}) => h("input", { class: "num", type: "number", step: 0.01, value: L[f] ?? "", ...attrs, onchange: (ev) => { L[f] = ev.target.value === "" ? "" : Number(ev.target.value); render(); } });
  const go = () => act(async () => { const [cs, cid] = L.clip.split(":");
    const lines = [...L.lines, current()].filter(Boolean).map(({ label, ...x }) => x);
    const res = await api("POST", `/api/activations/${A.id}/line-fixes`, { clip: { source: cs, id: cid }, mode: L.mode, fill_at: L.fill_at, duck_db: L.duck_db, lines });
    L.lines = []; return res; }, "Replacing the lines in the background; the result is a new clip");
  return h("details", { class: "film", open: L.open || !!L.clip || undefined }, h("summary", {}, h("strong", {}, "Replace a spoken line (keep all the other sound)")),
    h("p", { class: "muted small" }, "Mark the badly spoken stretch (or several, one line each: keep one and mark the next). It is removed and the hole filled with the quiet background from right next to it — or, over music or noise, only the speech frequencies are lowered there. The recording is laid in where you place it (to a hundredth of a second), as loud as the original speech, with a little room echo if you want. The picture is copied without re-encoding; nothing outside the stretch changes. The result is a new clip; the original stays."),
    h("div", { class: "row" }, h("select", { onchange: (ev) => { L.clip = ev.target.value; render(); } }, h("option", { value: "" }, "choose a clip with sound"), pics.map((x) => h("option", { value: `${x.source}:${x.id}`, selected: L.clip === `${x.source}:${x.id}` }, x.label)))),
    s ? h("div", {},
      h("div", { class: "row" }, h("video", { src: s.url, controls: true, preload: "metadata", style: "max-height:220px" })),
      h("div", { class: "small muted" }, "Drag on the waveform to mark the stretch (orange); green is where the recording will sit."),
      waveSel(`/api/activations/${A.id}/peaks/${s.source}/${s.id}`, s.probe.seconds, [L.from === "" ? null : Number(L.from), L.to === "" ? null : Number(L.to)], (a, b) => { L.from = a; L.to = b; render(); },
        [...L.lines.map((x) => ({ from: Number(x.from), to: Number(x.to), color: "#d9a066" })), { from: at === "" ? null : at, to: at === "" ? null : at + recLen, color: "#2a7" }, { from: L.mode === "fill" && L.fill_at !== "" ? Number(L.fill_at) : null, to: Number(L.fill_at) + 0.4, color: "#68a" }]),
      h("div", { class: "row" },
        h("label", { class: "inline" }, "stretch from", inp("from", { min: 0 }), "s"), h("label", { class: "inline" }, "to", inp("to", { min: 0 }), "s")),
      mouthFrames(A, s, L),
      h("div", { class: "row" },
        h("label", { class: "inline" }, h("input", { type: "radio", name: "lfmode", checked: L.mode === "fill", onchange: () => { L.mode = "fill"; render(); } }), "remove it and fill with the quiet background next to it"),
        L.mode === "fill" ? h("label", { class: "inline", title: "empty: the quietest 0.4 s within 3 s on either side" }, "background from", inp("fill_at", { min: 0, placeholder: "auto" }), "s (0.4 s)") : null),
      h("div", { class: "row" },
        h("label", { class: "inline" }, h("input", { type: "radio", name: "lfmode", checked: L.mode === "speech", onchange: () => { L.mode = "speech"; render(); } }), "over music or noise: lower only the speech frequencies (150–4000 Hz)"),
        L.mode === "speech" ? h("label", { class: "inline" }, "by", inp("duck_db", { step: 1, min: -60, max: -3 }), "dB") : null),
      h("h4", {}, "The recording"),
      h("div", { class: "row" },
        h("select", { onchange: (ev) => { L.rec = ev.target.value; render(); } }, h("option", { value: "" }, "none (just remove the line)"), recs.map((x) => h("option", { value: `${x.source}:${x.id}`, selected: L.rec === `${x.source}:${x.id}` }, `${x.label}${x.probe?.seconds ? ` · ${secs(x.probe.seconds)}` : ""}`))),
        h("span", { class: "muted small" }, "Upload a recording above (Upload clips or sound), or make readings with ElevenLabs.")),
      r ? h("div", {},
        h("audio", { src: r.url, controls: true, preload: "metadata" }),
        h("div", { class: "row" },
          h("label", { class: "inline" }, "use from", inp("rfrom", { min: 0 }), "s"), h("label", { class: "inline" }, "to", inp("rto", { min: 0, placeholder: secs(r.probe?.seconds) }), "s"),
          h("label", { class: "inline" }, "place at", h("input", { class: "num", type: "number", step: 0.01, value: at, onchange: (ev) => { L.at = ev.target.value === "" ? "" : Math.round(Number(ev.target.value) * 100) / 100; render(); } }), "s"),
          h("label", { class: "inline", title: "rubberband: the pitch and the voice stay the same" }, "speed up", inp("speed", { step: 1, min: 0, max: 10 }), "% (at most 10, pitch unchanged)"),
          h("span", { class: at !== "" && L.to !== "" && at + recLen > Number(L.to) + 0.01 ? "gate small" : "muted small" }, at !== "" ? `${secs(recLen)} → ends at ${(at + recLen).toFixed(2)} s` : "")),
        h("div", { class: "row" },
          h("label", { class: "inline", title: "measured from the frames above, not from the waveform" }, "the mouth closes at", inp("mclose", { min: 0 }), "s"),
          at !== "" && L.mclose !== "" ? h("span", { class: Math.abs(at + recLen - Number(L.mclose)) > 0.1 ? "gate small" : "muted small" }, `the reading ends ${Math.abs(at + recLen - Number(L.mclose)).toFixed(2)} s ${at + recLen > Number(L.mclose) ? "after" : "before"} the mouth closes`) : null),
        h("div", { class: "row" },
          h("label", { class: "inline", title: "0 = as loud as the original speech" }, "level", inp("adjust", { step: 0.5, min: -20, max: 20 }), "dB from matched"),
          h("label", { class: "inline" }, h("input", { type: "checkbox", checked: L.room, onchange: (ev) => { L.room = ev.target.checked; render(); } }), "a little room echo"),
          L.room ? [h("label", { class: "inline" }, "echo", inp("room_db", { step: 1, min: -40, max: -6 }), "dB under the voice"), h("label", { class: "inline" }, "decay", inp("room_s", { step: 0.05, min: 0.15, max: 1.2 }), "s")] : null)) : null,
      L.lines.length ? h("div", {}, h("h4", {}, `Lines kept for this run (${L.lines.length})`), L.lines.map((x, i) => h("div", { class: "row small" },
        `${i + 1}. ${Number(x.from).toFixed(2)}–${Number(x.to).toFixed(2)} s · ${x.label}${x.recording ? ` at ${Number(x.recording.at).toFixed(2)} s${x.recording.speed_up_percent ? `, +${x.recording.speed_up_percent}%` : ""}` : ""}${x.mouth_closes !== "" ? ` · mouth closes ${Number(x.mouth_closes).toFixed(2)} s` : ""}`,
        h("button", { class: "ghost", onclick: () => { L.lines.splice(i, 1); render(); } }, "remove")))) : null,
      h("div", { class: "row" },
        h("button", { class: "ghost", disabled: L.from === "" || L.to === "", onclick: keep }, "Keep this line and mark another"),
        h("button", { disabled: (!L.lines.length && (L.from === "" || L.to === "")) || !L.mode, onclick: go }, L.lines.length ? `Replace ${L.lines.length + (current() ? 1 : 0)} lines over the same room sound (makes a new clip)` : "Replace (makes a new clip)"))) : null);
}
function talentVoicePanel(t) {
  const VD = data.voiceData;
  if (!VD) return null;
  const V = voiceAccount || {};
  const k = (f) => `tv:${t.id}:${f}`;
  const F = ui[k("form")] ||= { how: "account", real: true, ads: false, isolate: true, test: false, recording: "" };
  const cur = VD.voice;
  const common = () => [
    h("label", {}, "Whose voice it is"), field(k("owner"), "", { placeholder: "e.g. Andrei Pop (voice actor), or: designed in ElevenLabs" }),
    h("label", { class: "inline" }, h("input", { type: "checkbox", checked: F.real, onchange: (e) => { F.real = e.target.checked; render(); } }), "a real person's voice (their written consent is needed)"),
    F.real ? h("div", { class: "row" },
      h("div", { class: "grow" }, field(k("cby"), "", { placeholder: "consent given by (name)" })),
      h("div", { class: "grow" }, field(k("cdoc"), "", { placeholder: "where the signed document is" })),
      h("div", {}, field(k("cuntil"), "", { type: "date" }))) : null,
    h("label", {}, "What its terms say (optional)"), field(k("terms"), "", { area: true, rows: 2, placeholder: "e.g. contract §3: voice may be used for ads by X until …" }),
    h("div", { class: "row" },
      h("label", { class: "inline" }, h("input", { type: "checkbox", checked: F.ads, onchange: (e) => { F.ads = e.target.checked; render(); } }), "its terms allow advertising"),
      F.ads ? h("div", { class: "grow" }, field(k("confirmed"), "", { placeholder: "confirmed by (name)" })) : null)];
  const vals = () => ({ owner: val(k("owner")), real_person: F.real, consent_by: val(k("cby")), consent_document: val(k("cdoc")), consent_until: val(k("cuntil")), terms: val(k("terms")), ads_allowed: F.ads, confirmed_by: val(k("confirmed")) });
  const recs = VD.recordings;
  const rec = recs.find((a) => a.id === F.recording);
  const upload = async (f) => {
    ui[k("up")] = `Uploading ${f.name}…`; render();
    try { const r = await fetch(`/api/clips/audio?name=${encodeURIComponent(f.name)}`, { method: "POST", body: f }); const j = await r.json(); if (!r.ok) throw new Error(j.error); F.recording = j.id; toast("Recording uploaded"); }
    catch (e) { toast(e.message, true); }
    ui[k("up")] = null; refresh();
  };
  const isoMin = rec ? ((F.to === "" || F.to == null ? rec.probe.seconds : Number(F.to)) - Number(F.from || 0)) / 60 : 0;
  return h("section", { class: "panel", style: "margin-top:16px" },
    h("div", { class: "panel-head" }, h("h2", {}, "Voice"), accountLine()),
    cur ? h("div", {},
      h("div", {}, h("strong", {}, cur.voice_name), ` · v${cur.version} · ${cur.how === "made" ? "made here from a recording" : "from the ElevenLabs account"} · ${cur.voice_id}`),
      h("div", { class: "small" }, `Whose: ${cur.owner}${cur.real_person ? ` · consent from ${cur.consent_by} (${cur.consent_document}) until ${cur.consent_until}` : ""} · advertising: ${cur.ads_allowed ? `allowed (confirmed by ${cur.confirmed_by})` : "not allowed"}`),
      cur.terms ? h("div", { class: "muted small" }, `Terms: ${cur.terms}`) : null,
      h("div", { class: VD.problem ? "gate small" : "ok small" }, VD.problem || `${t.name}'s lines are read in this voice.`),
      h("button", { class: "ghost", onclick: () => confirm("Remove this voice from the talent? (It stays in ElevenLabs.)") && act(() => api("DELETE", `/api/talents/${t.id}/voice`), "Removed") }, "Remove"))
      : h("p", { class: "muted small" }, `${t.name || "This talent"} has no voice yet. Their lines can still be read in a voice you choose for each card, marked as not theirs.`),
    h("div", { class: "row", style: "margin-top:10px" },
      h("label", { class: "inline" }, h("input", { type: "radio", name: `tvhow${t.id}`, checked: F.how === "account", onchange: () => { F.how = "account"; render(); } }), "a voice already in the ElevenLabs account"),
      h("label", { class: "inline" }, h("input", { type: "radio", name: `tvhow${t.id}`, checked: F.how === "made", onchange: () => { F.how = "made"; render(); } }), "make one from a recording (isolate → clone → name)")),
    F.how === "account" ? h("div", { class: "stack" },
      h("select", { onchange: (e) => { F.voice = e.target.value; } }, h("option", { value: "" }, "choose a voice"), (V.voices || []).map((v) => h("option", { value: v.id, selected: F.voice === v.id }, `${v.name} · ${v.category}${v.language ? ` · ${v.language}` : ""}${v.gender ? ` · ${v.gender}` : ""}${v.library ? " · library" : ""}`))),
      ...common(),
      h("button", { class: "primary", onclick: () => act(() => api("PUT", `/api/talents/${t.id}/voice`, { voice_id: F.voice, ...vals() }), "Voice saved as a new version") }, "Save as the talent's voice"))
      : h("div", { class: "stack" },
        h("div", { class: "row" },
          h("select", { onchange: (e) => { F.recording = e.target.value; render(); } }, h("option", { value: "" }, "choose a recording"), recs.map((a) => h("option", { value: a.id, selected: F.recording === a.id }, `${a.name} · ${secs(a.probe.seconds)}`))),
          h("label", { class: "inline" }, "or upload", h("input", { type: "file", accept: ".mp3,.wav,.m4a,audio/*", onchange: (e) => e.target.files[0] && upload(e.target.files[0]) })), ui[k("up")] ? h("span", { class: "muted small" }, ui[k("up")]) : null),
        rec ? h("div", {}, h("audio", { src: `/audio/${rec.id}`, controls: true, preload: "metadata" }),
          h("div", { class: "row" },
            h("label", { class: "inline" }, "use from", h("input", { class: "num", type: "number", step: 0.5, min: 0, value: F.from ?? 0, onchange: (e) => { F.from = Number(e.target.value); render(); } }), "s"),
            h("label", { class: "inline" }, "to", h("input", { class: "num", type: "number", step: 0.5, min: 0, value: F.to ?? "", placeholder: secs(rec.probe.seconds), onchange: (e) => { F.to = e.target.value === "" ? "" : Number(e.target.value); render(); } }), "s"),
            h("span", { class: "muted small" }, `${(isoMin * 60).toFixed(0)} s · ElevenLabs: 1–2 minutes of clean speech is best, at most 3`))) : null,
        h("label", { class: "inline" }, h("input", { type: "checkbox", checked: F.isolate, onchange: (e) => { F.isolate = e.target.checked; render(); } }), `isolate the voice first (ElevenLabs Voice Isolator, 1,000 characters a minute${rec ? `: about ${n0(Math.ceil(isoMin * 1000))}` : ""})`),
        h("div", { class: "row" }, h("div", { class: "grow" }, field(k("name"), "", { placeholder: `Name in ElevenLabs, e.g. RO ${t.name || "Talent"} (Nodd)` })),
          h("select", { onchange: (e) => { F.gender = e.target.value; } }, ["", "male", "female", "neutral"].map((g) => h("option", { value: g, selected: (F.gender || "") === g }, g || "gender label (optional)")))),
        ...common(),
        h("label", { class: "inline" }, h("input", { type: "checkbox", checked: F.test, onchange: (e) => { F.test = e.target.checked; render(); } }), "test (nothing leaves the machine)"),
        h("button", { class: "primary", disabled: !F.recording, onclick: () => act(() => api("POST", `/api/talents/${t.id}/voice-cards`, { recording_id: F.recording, from: F.from ?? 0, to: F.to ?? "", isolate: F.isolate, name: val(k("name")), gender: F.gender, mode: F.test ? "test" : "real", ...vals() })
          .then((r) => r.notices.forEach((n) => toast(n))), "Card made; nothing sent") }, "Make the card")),
    VD.cards.map((c) => voiceCard(c)),
    VD.rights_notes?.length ? h("div", { style: "margin-top:10px" }, h("h3", {}, "In the rights register"), VD.rights_notes.map((n) => h("div", { class: "small" }, `${n.at.slice(0, 10)} · ${n.text}`, n.document ? h("div", { class: "muted small" }, `Document: ${n.document}`) : null))) : null,
    VD.history.length > 1 ? h("details", {}, h("summary", { class: "small" }, `History (${VD.history.length})`), h("ul", { class: "small" }, VD.history.map((v) => h("li", {}, `v${v.version} · ${fmtTime(v.created_at)} · ${v.how === "none" ? "removed" : `${v.voice_name} (${v.how})`}`)))) : null);
}

// ---------- boot ----------
(async () => {
  META = await api("GET", "/api/meta");
  view = parseHash();
  render();
  refresh();
})();
