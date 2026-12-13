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
import { codeEmail, mailLang, sendMail } from "./mail.js";
import { one } from "./db.js";

export const allowedEmail = (email) => (process.env.NODD_DEMO === "1" && /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(String(email || "").trim())) || String(process.env.AGENCY_EMAILS || "").split(",").map((e) => e.trim().toLowerCase()).filter(Boolean)
  .includes(String(email || "").trim().toLowerCase());

/** A creator on the roster who may sign in to the creator app (/c): a real person, not withdrawn, with this email
 * (talents.email, kept by the agency). Creators never pass sessionOf(): the agency API stays the agency's alone. */
export const creatorByEmail = (email) => {
  const e = String(email || "").trim().toLowerCase();
  return e ? one("SELECT * FROM talents WHERE lower(trim(email))=? AND origin='real' AND withdrawn_at IS NULL ORDER BY created_at LIMIT 1", e) || null : null;
};
const mayHaveCode = (email) => allowedEmail(email) || !!creatorByEmail(email);

/** The code goes by email through Resend (RESEND_API_KEY, RESEND_FROM in .env), in the design system and in the language the
 * sign-in page was in (server/mail.js). Never awaited by the sign-in, and the code itself is never logged once email is set
 * up. NODD_NO_EMAIL (the smoke test) writes it to the log, and the email to .cache/mail/, instead. */
function sendCode(email, code, lang) {
  if (process.env.NODD_NO_EMAIL || !process.env.RESEND_API_KEY)
    console.log(`[sign-in] code for ${email}: ${code} (${process.env.NODD_NO_EMAIL ? "test, no email" : "RESEND_API_KEY isn't set"})`);
  sendMail({ to: email, ...codeEmail({ to: email, code, lang }), tag: "sign-in code" });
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
    ...(process.env.NODD_DEMO === "1" && process.env.NODD_DEMO_CODE ? { generateOTP: () => process.env.NODD_DEMO_CODE } : {}), // the demo: one known code, no email
    async sendVerificationOTP({ email, otp, type }, ctx) {
      if (type !== "sign-in") return;
      const h = ctx?.headers || ctx?.request?.headers; // the sign-in page says which language it's in
      const lang = mailLang(h?.get?.("x-nodd-lang") || (/^ro\b/i.test(h?.get?.("accept-language") || "") ? "ro" : "en"));
      if (mayHaveCode(email)) sendCode(email, otp, lang);
      else console.log(`[sign-in] ${email} isn't in AGENCY_EMAILS or a creator's email; no code sent`);
    },
  })],
  databaseHooks: { // a code alone never makes an account for someone outside the list
    user: { create: { before: async (user) => (mayHaveCode(user.email) ? { data: user } : false) } },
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

/** The signed-in creator for this request ({ session, talent }), or null. Only her own talent, found by her session's email. */
export async function creatorSessionOf(req) {
  const s = await auth.api.getSession({ headers: fromNodeHeaders(req.headers) });
  const talent = s && creatorByEmail(s.user.email);
  return talent ? { session: s, talent } : null;
}
