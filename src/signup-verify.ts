import { createClient } from "@supabase/supabase-js";
import { approvedProjectRef } from "./supabase-repository";
import type { SignupLinkResult } from "./signup-link";

export async function verifySignupEmail(hash: string): Promise<SignupLinkResult> {
  const url = import.meta.env.VITE_SUPABASE_URL ?? "";
  const key = import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY ?? "";
  if (url !== `https://${approvedProjectRef}.supabase.co` || !key.startsWith("sb_publishable_")) return "invalid";

  // Never load the browser's account, exchange its PKCE verifier or broadcast the email session to other tabs.
  const { auth } = createClient(url, key, {
    auth: {
      persistSession: false, autoRefreshToken: false, detectSessionInUrl: false,
      storageKey: "hwasun.transient-signup-verification",
    },
    global: { fetch: (input, init) => fetch(input, {
      ...init, cache: "no-store", redirect: "error", referrerPolicy: "no-referrer",
      signal: AbortSignal.timeout(12_000),
    }) },
  });
  try {
    await auth.initialize();
    const { data, error } = await auth.verifyOtp({ token_hash: hash, type: "email" });
    if (error) return error.code === "otp_expired" ? "expired" : "invalid";
    if (!data.user?.id || !data.user.email_confirmed_at ||
        (data.session && data.session.user.id !== data.user.id)) return "invalid";
    return "confirmed";
  } finally {
    // Revoke only the one-off verification session. It is never written to persistent storage.
    await auth.signOut({ scope: "local" }).catch(() => undefined);
  }
}
