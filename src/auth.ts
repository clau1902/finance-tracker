// Full auth config — Node.js runtime only (API routes + server components)
import NextAuth, { CredentialsSignin } from "next-auth";
import Credentials from "next-auth/providers/credentials";
import { authConfig } from "./auth.config";
import { authenticate, EmailNotVerifiedError } from "@/lib/credentials-auth";
import { safeError } from "@/lib/safe-error";

/** Lets the sign-in form tell "confirm your email" apart from "wrong password". */
class EmailNotVerified extends CredentialsSignin {
  code = "email_not_verified";
}

export const { handlers, auth, signIn, signOut } = NextAuth({
  ...authConfig,
  trustHost: true,
  providers: [
    Credentials({
      credentials: {
        email: { label: "Email", type: "email" },
        password: { label: "Password", type: "password" },
      },
      async authorize(credentials) {
        try {
          return await authenticate(credentials);
        } catch (err) {
          if (err instanceof EmailNotVerifiedError) throw new EmailNotVerified();
          console.error("[auth] authorize error:", safeError(err));
          return null;
        }
      },
    }),
  ],
});
