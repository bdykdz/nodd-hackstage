// Better Auth's client: an email, then a 6-digit code (email-otp). The server side is server/auth.js.
import { createAuthClient } from "better-auth/react";
import { emailOTPClient } from "better-auth/client/plugins";

export const authClient = createAuthClient({ basePath: "/api/auth", plugins: [emailOTPClient()] });
