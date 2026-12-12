// Sign-in for the agency app, by Better Auth (better-auth.com): an email, then a 6-digit code (its email-otp plugin),
// no password. Its own tables (user, session, account, verification) live in data/auth.db.
//
// Who may sign in: AGENCY_EMAILS in .env (comma-separated). Nobody else gets a code or an account, and the page answers
// the same either way. The code is emailed by sendCode(), the
// one place that sends it (by Resend).
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { betterAuth } from "better-auth";
import { emailOTP } from "better-auth/plugins";
import { getMigrations } from "better-auth/db/migration";
import { fromNodeHeaders, toNodeHandler } from "better-auth/node";
import { ALLOWED_ORIGINS, DATA, PUBLIC_URL } from "./env.js";

export const allowedEmail = (email) => String(process.env.AGENCY_EMAILS || "").split(",").map((e) => e.trim().toLowerCase()).filter(Boolean)
  .includes(String(email || "").trim().toLowerCase());

/** The code goes by email through Resend (RESEND_API_KEY, RESEND_FROM in .env). Never awaited by the sign-in, and the code
 * itself is never logged once email is set up. NODD_NO_EMAIL (the smoke test) writes it to the log instead. */
function sendCode(email, code) {
  if (process.env.NODD_NO_EMAIL || !process.env.RESEND_API_KEY) {
    console.log(`[sign-in] code for ${email}: ${code} (${process.env.NODD_NO_EMAIL ? "test, no email" : "RESEND_API_KEY isn't set"})`);
    return;
  }
  const text = `Your Nodd sign-in code is ${code}.\n\nIt works once, for 15 minutes. If you didn't ask for it, ignore this email.`;
  const html = `<div style="font-family:system-ui,sans-serif;color:#111214;max-width:440px">
<p style="font-size:16px;margin:0 0 16px">Your Nodd sign-in code:</p>
<p style="font:700 32px/1 ui-monospace,Menlo,monospace;letter-spacing:6px;margin:0 0 16px">${code}</p>
<p style="font-size:14px;color:#575965;margin:0">It works once, for 15 minutes. If you didn't ask for it, ignore this email.</p></div>`;
  fetch("https://api.resend.com/emails", {
    method: "POST", signal: AbortSignal.timeout(20000),
    headers: { Authorization: `Bearer ${process.env.RESEND_API_KEY}`, "content-type": "application/json" },
    body: JSON.stringify({ from: process.env.RESEND_FROM || "Nodd <no-reply@bdycot.com>", to: [email], subject: "Your Nodd sign-in code", text, html }),
  }).then(async (r) => {
    const j = await r.json().catch(() => ({}));
    console.log(r.ok ? `[sign-in] code emailed to ${email} (Resend ${j.id})` : `[sign-in] Resend refused the email to ${email} (${r.status}): ${j.message || ""}`);
  }).catch((e) => console.log(`[sign-in] couldn't reach Resend for ${email}: ${e.message}`));
}

if (!process.env.BETTER_AUTH_SECRET) throw new Error("BETTER_AUTH_SECRET isn't set in .env.");

const options = {
  appName: "Nodd",
  baseURL: PUBLIC_URL,
  basePath: "/api/auth",
  secret: process.env.BETTER_AUTH_SECRET,
  trustedOrigins: [...ALLOWED_ORIGINS],
  database: new DatabaseSync(path.join(DATA, "auth.db")),
  emailAndPassword: { enabled: false },
  session: { expiresIn: 30 * 24 * 3600, updateAge: 24 * 3600 },
  plugins: [emailOTP({
    otpLength: 6, expiresIn: 15 * 60, allowedAttempts: 5, storeOTP: "hashed",
    async sendVerificationOTP({ email, otp, type }) {
      if (type !== "sign-in") return;
      if (allowedEmail(email)) sendCode(email, otp);
      else console.log(`[sign-in] ${email} isn't in AGENCY_EMAILS; no code sent`);
    },
  })],
  databaseHooks: { // a code alone never makes an account for someone outside the list
    user: { create: { before: async (user) => (allowedEmail(user.email) ? { data: user } : false) } },
  },
};

const { runMigrations } = await getMigrations(options);
await runMigrations(); // creates or updates Better Auth's own tables in data/auth.db

export const auth = betterAuth(options);
export const authHandler = toNodeHandler(auth);

/** The signed-in agency user for this request, or null (also null if they were removed from AGENCY_EMAILS). */
export async function sessionOf(req) {
  const s = await auth.api.getSession({ headers: fromNodeHeaders(req.headers) });
  return s && allowedEmail(s.user.email) ? s : null;
}
