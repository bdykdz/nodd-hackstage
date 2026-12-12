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
  return { route: "roster" };
}
window.addEventListener("hashchange", () => { view = parseHash(); data = null; render(); refresh(); });
document.getElementById("new-talent").onclick = async () => {
  try { const t = await api("POST", "/api/talents"); location.hash = `#/t/${t.id}/who`; } catch (e) { toast(e.message, true); }
};

async function refresh() {
  try {
    if (view.route === "roster") data = { talents: await api("GET", "/api/talents") };
    else data = await api("GET", `/api/talents/${view.id}`);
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
function schedulePoll() {
  clearTimeout(pollTimer);
  const busy = data?.jobs?.some((j) => j.status === "queued" || j.status === "running");
  if (busy) pollTimer = setTimeout(refresh, 2000);
}

// ---------- render ----------
function render() {
  // keep focus & caret across re-renders
  const a = document.activeElement;
  const key = a?.dataset?.key;
  const sel = key && "selectionStart" in a ? [a.selectionStart, a.selectionEnd] : null;
  const scroll = window.scrollY;
  $app.replaceChildren(view.route === "roster" ? renderRoster() : renderTalent());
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
  const provs = ui[k("providers")] ||= new Set(["anthropic", "openai"]);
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
function tabRules(t) {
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

// ---------- boot ----------
(async () => {
  META = await api("GET", "/api/meta");
  view = parseHash();
  render();
  refresh();
})();
