// Sign-in for the agency app, by Better Auth (better-auth.com): an email, then a 6-digit code (its email-otp plugin),
// no password. Its own tables (user, session, account, verification) live in data/auth.db.
//
// Who may sign in: AGENCY_EMAILS in .env (comma-separated). Nobody else gets a code or an account, and the page answers
// the same either way. No email service is connected yet, so sendCode() writes the code to the server log; it is the
// one place that changes once one is chosen.
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { betterAuth } from "better-auth";
import { emailOTP } from "better-auth/plugins";
import { getMigrations } from "better-auth/db/migration";
import { fromNodeHeaders, toNodeHandler } from "better-auth/node";
import { ALLOWED_ORIGINS, DATA, PUBLIC_URL } from "./env.js";

export const allowedEmail = (email) => String(process.env.AGENCY_EMAILS || "").split(",").map((e) => e.trim().toLowerCase()).filter(Boolean)
  .includes(String(email || "").trim().toLowerCase());

function sendCode(email, code) {
  console.log(`[sign-in] code for ${email}: ${code} (no email service connected yet)`);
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
