// What Nodd tells people, and when: one notify(to, kind, vars, key) for both apps, the words in English and Romanian
// (the person's language), each with a link straight to the right screen. Every notification lands in the person's inbox
// (server/push.js) once per key (the event and its target), and is pushed to their devices unless they muted that kind.
// No email is sent from here.
//
// Where each event fires (the call sites name this file):
//   creator  campaign_invite   creator.js inviteToCampaign           (the agency's "Invite" on the shortlist)
//            scripts_sent      creator.js /scripts/send              (4.08: the approved scripts, in one request)
//            script_revised    creator.js /scripts/:conv/send        (4.12: a revised version, with her change)
//            video_sent        agency-videos.js /videos/:id/approve  (5.02 "Approve and send": waits for her yes)
//            invite_reminder   creator.js /invite/remind             (4.01 Remind)
//            join_reminder     creator.js rosterInviteApi remind     (2.03 Remind)
//            twin_ready/failed autotwin.js, by its "autotwin.done/failed" event (db.js onEvent)
//            look_ready/failed looks.js, by its "look.ready/failed" event (db.js onEvent)
//            voice_ready       voice.js voice_send, by its "voice.made" event for her automatic voice
//   agency   invite_accepted/declined   creator.js (her answer to a campaign invite)
//            script_approved/changes    creator.js answerScript (and whether its video started)
//            video_approved/changes     creator.js answerVideo
//            video_ready / video_stopped / video_asks   producer.js save() (the run's status changing)
//            scripts_ready/failed       the three_scripts job ending (jobs.js onJobEnd)
//            tiktok_done/failed         the read_tiktok / mock_tiktok job ending
//            twin_done/failed           as the creator's twin_ready/failed
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { getSetting, one, onEvent } from "./db.js";
import { DATA } from "./env.js";
import { langOf } from "./i18n.js";
import { deliver, record } from "./push.js";
import { onJobEnd } from "./jobs.js";

// ---------- the words ----------
const roPl = (n, one_, few, other) => (n === 1 ? one_ : n === 0 || (n % 100 >= 1 && n % 100 <= 19) ? few : other);
const enPl = (n, one_, other) => (n === 1 ? one_ : other);
const REASONS = {
  en: { never_say: "I'd never say that", tone: "Wrong tone", salesy: "Too salesy", long: "Too long", look: "Wrong look", claim: "Claim feels off",
    looks_off: "Looks off", voice_off: "Voice sounds off", lipsync: "Lip-sync off", not_how: "Not how I'd say it",
    not_my_brand: "Not my kind of brand", clash: "Clashes with a deal", no_time: "Not enough time", other: "Other" },
  ro: { never_say: "N-aș spune asta niciodată", tone: "Ton greșit", salesy: "Prea comercial", long: "Prea lung", look: "Look greșit", claim: "Afirmația sună ciudat",
    looks_off: "Arată ciudat", voice_off: "Vocea sună ciudat", lipsync: "Buzele nu se potrivesc", not_how: "Nu așa aș spune-o",
    not_my_brand: "Nu e genul meu de brand", clash: "Se bate cu o înțelegere", no_time: "Nu am destul timp", other: "Altceva" },
};
/** Her reasons (from the fixed lists) and her note, as one line. */
const why = (lang, v) => { const r = (v.reasons || []).map((k) => REASONS[lang][k] || k).join(", "); return [r, v.note ? `“${String(v.note).slice(0, 160)}”` : ""].filter(Boolean).join(" · "); };
const STOP = {
  en: { face: "The video provider refused a face. Decide how to go on.", cap: "It would go over the spending cap. Raise the cap or end it.", refused: "The video was refused; nothing was bought. Try again or end it.", other: "Something failed and it needs your decision." },
  ro: { face: "Furnizorul video a refuzat o față. Decide cum continui.", cap: "Ar depăși plafonul de cheltuieli. Mărește plafonul sau oprește-l.", refused: "Clipul a fost refuzat; nu s-a cumpărat nimic. Încearcă din nou sau oprește-l.", other: "Ceva n-a mers și e nevoie de decizia ta." },
};

/** Each kind: whose app, the group it's muted with, its words [title, body] per language. */
const KINDS = {
  // ----- the creator (docs 10-messages.md: plain, warm, short, no pressure, no exclamation marks) -----
  campaign_invite: { app: "creator", group: "invites",
    en: (v) => [v.campaign, `${v.brand} wants up to ${v.n} videos of your twin.`], ro: (v) => [v.campaign, `${v.brand} vrea până la ${v.n} clipuri cu geamănul tău.`] },
  invite_reminder: { app: "creator", group: "invites",
    en: (v) => [v.campaign, `Still waiting for your answer: ${v.brand}'s invite.`], ro: (v) => [v.campaign, `Încă așteaptă răspunsul tău: invitația de la ${v.brand}.`] },
  join_reminder: { app: "creator", group: "invites",
    en: (v) => ["Nodd", `A reminder from ${v.agency}: your Nodd invite is still waiting.`], ro: (v) => ["Nodd", `Un memento de la ${v.agency}: invitația ta în Nodd încă te așteaptă.`] },
  scripts_sent: { app: "creator", group: "scripts",
    en: (v) => [v.campaign, `You have ${v.n} ${enPl(v.n, "script", "scripts")} to approve.`], ro: (v) => [v.campaign, `Ai ${v.n} ${roPl(v.n, "scenariu", "scenarii", "de scenarii")} de aprobat.`] },
  script_revised: { app: "creator", group: "scripts",
    en: (v) => [v.campaign, `Script ${v.key} v${v.v} is ready, with your change.`], ro: (v) => [v.campaign, `Scenariul ${v.key} v${v.v} e gata, cu schimbarea ta.`] },
  video_sent: { app: "creator", group: "videos",
    en: (v) => [v.campaign, `Video ${v.key} is ready for your yes.`], ro: (v) => [v.campaign, `Clipul ${v.key} așteaptă da-ul tău.`] },
  video_revised: { app: "creator", group: "videos",
    en: (v) => [v.campaign, `Video ${v.key} v${v.v} is ready, with your change.`], ro: (v) => [v.campaign, `Clipul ${v.key} v${v.v} e gata, cu schimbarea ta.`] },
  twin_ready: { app: "creator", group: "twin", en: () => ["Nodd", "Your twin is ready. Come and say hi."], ro: () => ["Nodd", "Geamănul tău e gata. Vino să-l cunoști."] },
  twin_failed: { app: "creator", group: "twin",
    en: () => ["Nodd", "We couldn't make your twin this time. Your agency will take a look."], ro: () => ["Nodd", "N-am reușit să-ți facem geamănul de data asta. Agenția ta se uită la asta."] },
  look_ready: { app: "creator", group: "twin",
    en: (v) => ["Nodd", v.look ? `Your ${v.look} look is ready.` : "Your new look is ready."], ro: (v) => ["Nodd", v.look ? `Look-ul tău ${v.look} e gata.` : "Look-ul tău nou e gata."] },
  look_failed: { app: "creator", group: "twin",
    en: (v) => ["Nodd", v.look ? `We couldn't make your ${v.look} look. Try another photo.` : "We couldn't make your new look. Try another photo."],
    ro: (v) => ["Nodd", v.look ? `N-am reușit să facem look-ul ${v.look}. Încearcă altă poză.` : "N-am reușit să facem look-ul nou. Încearcă altă poză."] },
  voice_ready: { app: "creator", group: "twin", en: () => ["Nodd", "Your twin's voice is ready. Tap to hear it."], ro: () => ["Nodd", "Vocea geamănului tău e gata. Atinge ca s-o asculți."] },

  // ----- the agency -----
  invite_accepted: { app: "agency", group: "answers",
    en: (v) => [`${v.name} said yes to ${v.campaign}`, "The scripts are being written."], ro: (v) => [`${v.name} a acceptat ${v.campaign}`, "Scenariile se scriu acum."] },
  invite_declined: { app: "agency", group: "answers",
    en: (v) => [`${v.name} declined ${v.campaign}`, why("en", v) || "Pick another creator."], ro: (v) => [`${v.name} a refuzat ${v.campaign}`, why("ro", v) || "Alege alt creator."] },
  script_approved: { app: "agency", group: "answers",
    en: (v) => [`${v.name} approved script ${v.key}`, v.started ? `${v.campaign}: its video has started.` : `${v.campaign}: no video was started.`],
    ro: (v) => [`${v.name} a aprobat scenariul ${v.key}`, v.started ? `${v.campaign}: clipul a pornit.` : `${v.campaign}: nu a pornit niciun clip.`] },
  script_changes: { app: "agency", group: "answers",
    en: (v) => [`${v.name} asked for changes to script ${v.key}`, `${v.campaign}: ${why("en", v)}`], ro: (v) => [`${v.name} cere schimbări la scenariul ${v.key}`, `${v.campaign}: ${why("ro", v)}`] },
  video_approved: { app: "agency", group: "answers",
    en: (v) => [`${v.name} approved video ${v.key}`, `${v.campaign}: ready to export.`], ro: (v) => [`${v.name} a aprobat clipul ${v.key}`, `${v.campaign}: gata de exportat.`] },
  video_changes: { app: "agency", group: "answers",
    en: (v) => [`${v.name} asked for changes to video ${v.key}`, `${v.campaign}: ${why("en", v)}`], ro: (v) => [`${v.name} cere schimbări la clipul ${v.key}`, `${v.campaign}: ${why("ro", v)}`] },
  video_ready: { app: "agency", group: "videos",
    en: (v) => [`Video ${v.key} is ready to check`, `${v.campaign}${v.test ? " (test video)" : ""}: watch it, then approve or ask for changes.`],
    ro: (v) => [`Clipul ${v.key} e gata de verificat`, `${v.campaign}${v.test ? " (clip de test)" : ""}: uită-te la el, apoi aprobă sau cere schimbări.`] },
  video_stopped: { app: "agency", group: "videos",
    en: (v) => [`Video ${v.key} stopped`, `${v.campaign}: ${STOP.en[v.why] || STOP.en.other}`], ro: (v) => [`Clipul ${v.key} s-a oprit`, `${v.campaign}: ${STOP.ro[v.why] || STOP.ro.other}`] },
  video_asks: { app: "agency", group: "videos",
    en: (v) => [`Video ${v.key} needs your answer`, `${v.campaign}: the producer asks you something before it goes on.`],
    ro: (v) => [`Clipul ${v.key} are nevoie de răspunsul tău`, `${v.campaign}: producătorul te întreabă ceva înainte să continue.`] },
  scripts_ready: { app: "agency", group: "scripts",
    en: (v) => [`Scripts ready: ${v.campaign}`, `${v.n} ${enPl(v.n, "script is", "scripts are")} written and waiting for your review.`],
    ro: (v) => [`Scenarii gata: ${v.campaign}`, `${v.n} ${roPl(v.n, "scenariu e scris", "scenarii sunt scrise", "de scenarii sunt scrise")} și te așteaptă.`] },
  scripts_failed: { app: "agency", group: "scripts",
    en: (v) => [`Scripts stopped: ${v.campaign}`, "Writing stopped. Open the campaign to write them again."], ro: (v) => [`Scenariile s-au oprit: ${v.campaign}`, "Scrisul s-a oprit. Deschide campania ca să le scrii din nou."] },
  tiktok_done: { app: "agency", group: "roster",
    en: (v) => [`${v.name}'s style profile is ready`, "Check it and say if it looks right."], ro: (v) => [`Profilul de stil al lui ${v.name} e gata`, "Verifică-l și spune dacă arată bine."] },
  tiktok_failed: { app: "agency", group: "roster",
    en: (v) => [`Reading ${v.name}'s TikTok failed`, "Open the creator to see what happened."], ro: (v) => [`Citirea TikTok-ului lui ${v.name} a eșuat`, "Deschide creatorul ca să vezi ce s-a întâmplat."] },
  twin_done: { app: "agency", group: "roster",
    en: (v) => [`${v.name}'s twin is ready`, "Made from their photos in the creator app."], ro: (v) => [`Geamănul lui ${v.name} e gata`, "Făcut din pozele din aplicația pentru creatori."] },
  twin_failed_agency: { app: "agency", group: "roster",
    en: (v) => [`${v.name}'s twin couldn't be made`, "Open the creator to see why and try again."], ro: (v) => [`Geamănul lui ${v.name} nu s-a putut face`, "Deschide creatorul ca să vezi de ce și încearcă din nou."] },
};
export const NOTIFY_KINDS = KINDS;

// ---------- who gets it ----------
const canSignIn = (t) => !!(t && t.origin === "real" && t.email && !t.withdrawn_at);
const creatorLang = (tid) => { const l = getSetting(`creator_lang:${tid}`); return l === "ro" || l === "en" ? l : "en"; };
let authDb = null;
/** The agency's people: everyone who has signed in to the agency app and is still in AGENCY_EMAILS. */
export function agencyUsers() {
  const allowed = String(process.env.AGENCY_EMAILS || "").split(",").map((e) => e.trim().toLowerCase()).filter(Boolean);
  try {
    authDb ||= new DatabaseSync(path.join(DATA, "auth.db"), { readOnly: true });
    return authDb.prepare('SELECT id, email FROM "user"').all().filter((u) => allowed.includes(String(u.email).trim().toLowerCase()));
  } catch { return []; }
}

/** Tells a creator ({ talent: id }) or the agency ("agency") about one event, once per key. Never throws: a notification
 * failing never stops what caused it. Returns the inbox rows made (none when the key was seen before). */
export function notify(to, kind, vars, key, url) {
  try {
    const k = KINDS[kind];
    if (!k) throw new Error(`no such kind ${kind}`);
    let people;
    if (k.app === "creator") {
      const t = one("SELECT * FROM talents WHERE id=?", to?.talent);
      if (!canSignIn(t)) return []; // only creators who can use the app
      people = [{ id: t.id, lang: creatorLang(t.id) }];
    } else people = agencyUsers().map((u) => ({ id: u.id, lang: langOf(u.id) || "en" }));
    const made = [];
    for (const p of people) {
      const [title, body] = k[p.lang](vars);
      const n = record(k.app, p.id, { kind, key, title: String(title || "Nodd").slice(0, 120), body: String(body || "").slice(0, 300), url, lang: p.lang, vars, group: k.group });
      if (!n) continue; // already told about this
      made.push(n);
      deliver(n).catch((e) => console.error(`push ${n.id}: ${e.message}`));
    }
    return made;
  } catch (e) { console.error(`notify ${kind}: ${e.message}`); return []; }
}

// ---------- the events, from the objects the code has at hand ----------
const parse = (s, d) => { try { return s ? JSON.parse(s) : d; } catch { return d; } };
const first = (n) => String(n || "").split(" ")[0];
function campaign(aid) {
  const a = one("SELECT * FROM activations WHERE id=?", aid);
  const brand = (a && one("SELECT name FROM brands WHERE id=?", a.brand_id)?.name) || "";
  return { a, brand, name: a?.title ? `${brand} · ${a.title}` : brand || "Nodd" };
}
const creatorOf = (aid) => one("SELECT t.* FROM activation_talents x JOIN talents t ON t.id=x.talent_id WHERE x.activation_id=? ORDER BY x.position LIMIT 1", aid);
/** A script's letter (A, B, C) as both apps show it. */
function scriptKey(aid, conv) {
  const picks = parse(one("SELECT state FROM script_runs WHERE activation_id=? ORDER BY created_at DESC LIMIT 1", aid)?.state, {}).picks || [];
  const i = picks.findIndex((p) => p.conversation === conv);
  return i < 0 ? "" : "ABC"[i] || String(i + 1);
}
const agencyVideoUrl = (aid, key) => `/app/campaigns/${aid}${key ? `?video=${key}` : ""}`;

export const notifyEvents = {
  /** The agency invited her to a campaign (C2.02). */
  campaignInvite(inv) {
    const c = campaign(inv.activation_id);
    notify({ talent: inv.talent_id }, "campaign_invite", { campaign: c.name, brand: c.brand, n: 3 }, `invite:${inv.id}`, `/c/approvals/inv_${inv.id}`);
  },
  /** The agency pressed Remind on a waiting campaign invite. */
  inviteReminder(inv, at) {
    const c = campaign(inv.activation_id);
    notify({ talent: inv.talent_id }, "invite_reminder", { campaign: c.name, brand: c.brand }, `remind:${inv.id}:${at}`, `/c/approvals/inv_${inv.id}`);
  },
  /** The agency pressed Remind on the invite to join (2.03); it reaches her only once she has the app. */
  joinReminder(t, r, at) {
    notify({ talent: t.id }, "join_reminder", { agency: getSetting("agency.name") || "Nodd" }, `join-remind:${r.id}:${at}`, "/c/");
  },
  /** 4.08: the approved scripts went to her in one request. */
  scriptsSent(aid, sends) {
    const t = creatorOf(aid), c = campaign(aid);
    if (t && sends.length) notify({ talent: t.id }, "scripts_sent", { campaign: c.name, n: sends.length }, `ssend:${sends[0].id}`, `/c/approvals/scr_${aid}`);
  },
  /** 4.12: a revised version went back to her. */
  scriptRevised(aid, send, v) {
    const t = creatorOf(aid), c = campaign(aid);
    if (t) notify({ talent: t.id }, "script_revised", { campaign: c.name, key: scriptKey(aid, send.conversation_id), v }, `ssend:${send.id}`, `/c/approvals/scr_${aid}`);
  },
  /** 5.02 "Approve and send": a video waits for her yes (a later version: "with your change"). */
  videoSent(aid, run, exportId, n) {
    const t = creatorOf(aid), c = campaign(aid), conv = (typeof run.state === "string" ? parse(run.state, {}) : run.state || {}).treatment_conv;
    if (t) notify({ talent: t.id }, n > 1 ? "video_revised" : "video_sent", { campaign: c.name, key: scriptKey(aid, conv), v: n }, `video:${exportId}`, `/c/approvals/vid_${run.id}`);
  },
  /** Her answer to a campaign invite. */
  inviteAnswered(inv) {
    const r = one("SELECT * FROM campaign_invites WHERE id=?", inv.id), t = one("SELECT name FROM talents WHERE id=?", r.talent_id), c = campaign(r.activation_id);
    const yes = r.status === "accepted";
    notify("agency", yes ? "invite_accepted" : "invite_declined", { name: first(t?.name), campaign: c.name, reasons: parse(r.reasons, []), note: r.note || "" },
      `kinv:${r.id}:${r.status}`, yes ? `/app/campaigns/${r.activation_id}` : `/app/campaigns/${r.activation_id}/match`);
  },
  /** Her answer on a script version (C2.04/C2.05), and whether her approval started its video. */
  scriptAnswered(row, result) {
    const t = one("SELECT name FROM talents WHERE id=?", row.talent_id), c = campaign(row.activation_id);
    const v = { name: first(t?.name), campaign: c.name, key: scriptKey(row.activation_id, row.target), reasons: parse(row.reasons, []), note: row.note || "", started: !!result?.started };
    notify("agency", row.answer === "approve" ? "script_approved" : "script_changes", v, `cans:${row.id}`, `/app/campaigns/${row.activation_id}/scripts/${row.target}`);
  },
  /** Her answer on a video (C2.07/C2.08). */
  videoAnswered(row) {
    const t = one("SELECT name FROM talents WHERE id=?", row.talent_id), c = campaign(row.activation_id);
    const conv = one("SELECT json_extract(state,'$.treatment_conv') c FROM producer_runs WHERE id=?", row.target)?.c, key = scriptKey(row.activation_id, conv);
    notify("agency", row.answer === "approve" ? "video_approved" : "video_changes", { name: first(t?.name), campaign: c.name, key, reasons: parse(row.reasons, []), note: row.note || "" },
      `cans:${row.id}`, agencyVideoUrl(row.activation_id, key));
  },
  /** A video run changed status (producer.js save): ready for the quality check, stopped on a failure, or asking. */
  videoRun(runId) {
    const r = one("SELECT * FROM producer_runs WHERE id=?", runId);
    if (!r?.activation_id) return;
    const S = parse(r.state, {}), o = parse(r.options, {}), c = campaign(r.activation_id), key = scriptKey(r.activation_id, S.treatment_conv);
    const last = one("SELECT id, why FROM producer_steps WHERE run_id=? ORDER BY at DESC, rowid DESC LIMIT 1", r.id);
    const url = agencyVideoUrl(r.activation_id, key);
    if (r.status === "done" && r.phase === "done" && S.edit?.export) notify("agency", "video_ready", { campaign: c.name, key, test: !!o.test }, `run:${r.id}:ready:${S.edit.export}`, url);
    else if (r.status === "failed") {
      const w = one("SELECT why FROM producer_steps WHERE run_id=? AND action='failed' ORDER BY at DESC, rowid DESC LIMIT 1", r.id)?.why || "";
      const k = /refused a face/i.test(w) ? "face" : /over your cap|spending cap/i.test(w) ? "cap" : /nothing was bought/i.test(w) ? "refused" : "other";
      notify("agency", "video_stopped", { campaign: c.name, key, why: k }, `run:${r.id}:stop:${last?.id}`, url);
    } else if (r.status === "stopped" && r.stop === "answer") notify("agency", "video_asks", { campaign: c.name, key }, `run:${r.id}:ask:${last?.id}`, url);
  },
};

// ---------- events the code already logs (db.js logEvent), and jobs ending (jobs.js) ----------
onEvent((tid, kind, d) => {
  if (!tid) return;
  if (kind === "autotwin.done" || kind === "autotwin.failed") {
    const ok = kind === "autotwin.done", t = one("SELECT name FROM talents WHERE id=?", tid);
    notify({ talent: tid }, ok ? "twin_ready" : "twin_failed", {}, `twin:${tid}:${ok ? "ready" : "failed"}`, "/c/twin");
    notify("agency", ok ? "twin_done" : "twin_failed_agency", { name: first(t?.name) }, `twin:${tid}:${ok ? "ready" : "failed"}`, `/app/roster/${tid}`);
  } else if (kind === "look.ready" || kind === "look.failed") {
    const ok = kind === "look.ready";
    notify({ talent: tid }, ok ? "look_ready" : "look_failed", { look: d?.name || null }, `look:${d?.look}:${ok ? "ready" : "failed"}`, "/c/twin");
  } else if (kind === "voice.made" && getSetting(`autovoice:${tid}`)?.card === d?.card) { // her own voice, made by itself from her recording
    notify({ talent: tid }, "voice_ready", {}, `voice:${tid}`, "/c/twin");
  }
});
/** A job ended: scripts written (or stopped), a TikTok reading done (or failed). */
export function jobNotice(job, status, result) {
  if (job.kind === "three_scripts" && job.activation_id) {
    const c = campaign(job.activation_id);
    notify("agency", status === "done" ? "scripts_ready" : "scripts_failed", { campaign: c.name, n: result?.picks || 3 }, `job:${job.id}`, `/app/campaigns/${job.activation_id}`);
  } else if ((job.kind === "read_tiktok" || job.kind === "mock_tiktok") && job.talent_id) {
    const t = one("SELECT name FROM talents WHERE id=?", job.talent_id);
    notify("agency", status === "done" ? "tiktok_done" : "tiktok_failed", { name: first(t?.name) }, `job:${job.id}`, `/app/roster/${job.talent_id}`);
  }
}
onJobEnd(jobNotice);
