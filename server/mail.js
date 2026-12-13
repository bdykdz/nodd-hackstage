// The emails Nodd sends, in the design system: the dark bar with the wordmark, a white card with the corner radii, Unbounded
// for the title (Arial Black where the mail app has no web fonts), Geist or the system font for the text, and the accent.
// One layout, one sender. The words are here per language (en, ro), as in the app.
//
// The logo goes inside the email (cid:), because the site sits behind Cloudflare Access and a mail app can't load it from
// there. Sent once through Resend and never retried. NODD_NO_EMAIL (the smoke test), or no RESEND_API_KEY, writes the email
// to .cache/mail/ instead of sending it.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const LOGO = fs.readFileSync(path.join(HERE, "assets", "nodd-wordmark-on-dark.png")).toString("base64");
const C = { bg: "#EEEDE8", surface: "#FFFFFF", sunk: "#E1E0DA", dark: "#111214", ink: "#111214", muted: "#575965", inverseMuted: "#B9BAC2", accent: "#2639D9", accentSoft: "#C5D3FF", line: "#DCDBD5" };
const DISPLAY = `'Unbounded','Arial Black',Arial,sans-serif`, SANS = `'Geist',-apple-system,'Segoe UI',Roboto,Helvetica,Arial,sans-serif`, MONO = `'Geist Mono',ui-monospace,'SF Mono',Menlo,Consolas,monospace`;
const esc = (s) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);

const WORDS = {
  en: {
    footer: "Nodd · AI twins for agencies",
    why: (email) => `You're getting this because ${email} is allowed to sign in to Nodd.`,
    code: {
      subject: (code) => `${code} is your Nodd sign-in code`,
      pre: "Your sign-in code. It works once, for 15 minutes.",
      over: "Sign in",
      title: "Your sign-in code",
      lead: "Enter this code on the Nodd sign-in page.",
      once: "It works once, for 15 minutes.",
      ignore: "Didn't ask for it? Ignore this email. Nobody can sign in without the code.",
    },
  },
  ro: {
    footer: "Nodd · gemeni AI pentru agenții",
    why: (email) => `Primești acest email pentru că ${email} are voie să intre în Nodd.`,
    code: {
      subject: (code) => `${code} e codul tău pentru Nodd`,
      pre: "Codul tău de intrare. Merge o singură dată, timp de 15 minute.",
      over: "Intrare",
      title: "Codul tău de intrare",
      lead: "Introdu acest cod pe pagina de intrare în Nodd.",
      once: "Merge o singură dată, timp de 15 minute.",
      ignore: "Nu l-ai cerut tu? Ignoră emailul. Nimeni nu poate intra fără cod.",
    },
  },
};
export const mailLang = (l) => (WORDS[l] ? l : "en");

/** The frame every email shares. `body` is HTML already escaped. */
export function layout({ lang, pre, over, title, body, to }) {
  const w = WORDS[mailLang(lang)];
  return `<!DOCTYPE html>
<html lang="${mailLang(lang)}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="color-scheme" content="light only"><meta name="supported-color-schemes" content="light">
<title>${esc(title)}</title>
<link href="https://fonts.googleapis.com/css2?family=Unbounded:wght@800&family=Geist:wght@400;600&family=Geist+Mono:wght@600&display=swap" rel="stylesheet">
<style>body{margin:0;padding:0;background:${C.bg}}a{color:${C.accent}}@media (max-width:560px){.top{border-radius:18px 18px 0 0!important;padding:22px!important}.bot{border-radius:0 0 18px 18px!important}.pad{padding:28px 22px!important}.title{font-size:24px!important}.code{font-size:30px!important;letter-spacing:8px!important}}</style>
</head>
<body style="margin:0;padding:0;background:${C.bg};-webkit-text-size-adjust:100%">
<div style="display:none;max-height:0;overflow:hidden;opacity:0;color:${C.bg}">${esc(pre)}&#8199;&#847;&#8199;&#847;&#8199;&#847;&#8199;&#847;&#8199;&#847;</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="background:${C.bg}"><tr><td align="center" style="padding:40px 16px">
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="max-width:520px">
    <tr><td class="top" style="background:${C.dark};border-radius:26px 26px 0 0;padding:26px 36px">
      <img src="cid:nodd-logo" width="70" height="28" alt="nodd" style="display:block;border:0;width:70px;height:28px;color:#FFFFFF;font:800 22px ${DISPLAY}">
    </td></tr>
    <tr><td class="bot pad" style="background:${C.surface};border-radius:0 0 26px 26px;padding:36px 36px 40px">
      <div style="font:600 12px/1.2 ${SANS};letter-spacing:1.4px;text-transform:uppercase;color:${C.muted};padding-bottom:12px">${esc(over)}</div>
      <h1 class="title" style="margin:0 0 16px;font:800 28px/1.15 ${DISPLAY};letter-spacing:-0.5px;color:${C.ink}">${esc(title)}</h1>
      ${body}
    </td></tr>
    <tr><td style="padding:24px 12px 0;font:400 12px/1.6 ${SANS};color:${C.muted};text-align:center">
      <strong style="color:${C.ink};font-weight:600">${esc(w.footer)}</strong><br>${esc(w.why(to))}
    </td></tr>
  </table>
</td></tr></table>
</body></html>`;
}

/** The sign-in code (1.02): the code big in a pill of the accent, then how long it works. */
export function codeEmail({ to, code, lang }) {
  const w = WORDS[mailLang(lang)].code;
  const p = (s, extra = "") => `<p style="margin:0 0 12px;font:400 16px/1.55 ${SANS};color:${C.ink};${extra}">${esc(s)}</p>`;
  const body = `${p(w.lead, "margin-bottom:24px")}
      <table role="presentation" cellpadding="0" cellspacing="0" border="0" style="margin:0 0 24px"><tr>
        <td class="code" style="background:${C.accentSoft};border-radius:18px 18px 18px 4px;padding:18px 28px;font:600 38px/1 ${MONO};letter-spacing:12px;color:${C.ink};white-space:nowrap">${esc(code)}</td>
      </tr></table>
      ${p(w.once, `color:${C.muted};font-size:15px`)}
      <div style="border-top:1px solid ${C.line};margin:24px 0 0;padding-top:20px;font:400 14px/1.55 ${SANS};color:${C.muted}">${esc(w.ignore)}</div>`;
  return {
    subject: w.subject(code),
    html: layout({ lang, pre: w.pre, over: w.over, title: w.title, body, to }),
    text: `${w.title}: ${code}\n\n${w.lead}\n${w.once}\n\n${w.ignore}\n\n— ${WORDS[mailLang(lang)].footer}`,
  };
}

/** Sends one email, once. `tag` names it in the log; the log never holds a code. */
export function sendMail({ to, subject, html, text, tag }) {
  if (process.env.NODD_NO_EMAIL || !process.env.RESEND_API_KEY || (process.env.NODD_DEMO === "1" && tag !== "sign-in code")) {
    const dir = path.join(HERE, "..", ".cache", "mail");
    fs.mkdirSync(dir, { recursive: true });
    const file = path.join(dir, `${new Date().toISOString().replace(/[:.]/g, "-")}-${tag}.html`);
    fs.writeFileSync(file, html.replace("cid:nodd-logo", `data:image/png;base64,${LOGO}`));
    console.log(`[mail] ${tag} for ${to} not sent (${process.env.NODD_NO_EMAIL ? "test" : "RESEND_API_KEY isn't set"}); written to ${path.relative(process.cwd(), file)}`);
    return Promise.resolve({ ok: false, file });
  }
  return fetch("https://api.resend.com/emails", {
    method: "POST", signal: AbortSignal.timeout(20000),
    headers: { Authorization: `Bearer ${process.env.RESEND_API_KEY}`, "content-type": "application/json" },
    body: JSON.stringify({
      from: process.env.RESEND_FROM || "Nodd <no-reply@bdycot.com>", to: [to], subject, text, html,
      attachments: [{ filename: "nodd.png", content: LOGO, content_id: "nodd-logo" }],
    }),
  }).then(async (r) => {
    const j = await r.json().catch(() => ({}));
    console.log(r.ok ? `[mail] ${tag} emailed to ${to} (Resend ${j.id})` : `[mail] Resend refused the ${tag} email to ${to} (${r.status}): ${j.message || ""}`);
    return { ok: r.ok };
  }).catch((e) => { console.log(`[mail] couldn't reach Resend for ${to}: ${e.message}`); return { ok: false }; });
}

// The invite to join (2.07, docs/10-messages.md): the words of the design, her personal link, and what she'll do on her phone.
const INVITE = {
  en: {
    who: (by, agency) => (agency ? `${by} from ${agency}` : by),
    subject: (w, r) => (r ? `A reminder: your Nodd invite is still waiting` : `${w} invited you to Nodd`),
    over: (r) => (r ? "A reminder" : "Your invite"),
    title: (name) => `Hi ${name}, let's make your twin`,
    lead: (w) => `${w} invited you to Nodd. Set up your AI twin, choose your rules, and approve every ad before it goes out.`,
    remind: (w) => `A reminder from ${w}: your Nodd invite is still waiting.`,
    button: "Open your invite",
    after: "On your phone, you'll sign in with a code, give consent, add photos and your voice, and set your rules.",
    why: (email) => `You're getting this because your agency added ${email} to Nodd.`,
  },
  ro: {
    who: (by, agency) => (agency ? `${by} de la ${agency}` : by),
    subject: (w, r) => (r ? `Un memento: invitația ta în Nodd te așteaptă` : `${w} te-a invitat în Nodd`),
    over: (r) => (r ? "Un memento" : "Invitația ta"),
    title: (name) => `Salut, ${name}, hai să-ți facem geamănul`,
    lead: (w) => `${w} te-a invitat în Nodd. Îți faci geamănul AI, îți alegi regulile și aprobi fiecare reclamă înainte să iasă.`,
    remind: (w) => `Un memento de la ${w}: invitația ta în Nodd încă te așteaptă.`,
    button: "Deschide invitația",
    after: "Pe telefon intri cu un cod, îți dai acordul, adaugi poze și vocea ta și îți setezi regulile.",
    why: (email) => `Primești acest email pentru că agenția ta a adăugat ${email} în Nodd.`,
  },
};
/** The creator's invite (or its reminder). Built here; sent only by the agency's "Send invite" / "Remind" click. */
export function inviteEmail({ to, name, by, agency, link, lang, reminder = false }) {
  const l = mailLang(lang), w = INVITE[l], who = w.who(by, agency);
  const p = (s, extra = "") => `<p style="margin:0 0 16px;font:400 16px/1.55 ${SANS};color:${C.ink};${extra}">${esc(s)}</p>`;
  const body = `${reminder ? p(w.remind(who)) : ""}${p(w.lead(who))}
      <table role="presentation" cellpadding="0" cellspacing="0" border="0" style="margin:8px 0 20px"><tr>
        <td style="background:${C.accent};border-radius:999px"><a href="${esc(link)}" style="display:inline-block;padding:16px 28px;font:600 16px/1 ${SANS};color:#FFFFFF;text-decoration:none">${esc(w.button)}</a></td>
      </tr></table>
      <p style="margin:0 0 20px;font:400 13px/1.5 ${MONO};color:${C.muted};word-break:break-all">${esc(link)}</p>
      ${p(w.after, `color:${C.muted};font-size:15px`)}`;
  const html = layout({ lang: l, pre: w.lead(who), over: w.over(reminder), title: w.title(name), body, to }).replace(esc(WORDS[l].why(to)), esc(w.why(to)));
  return { subject: w.subject(who, reminder), html, text: `${w.title(name)}\n\n${reminder ? `${w.remind(who)}\n\n` : ""}${w.lead(who)}\n\n${link}\n\n${w.after}\n\n— Nodd` };
}
