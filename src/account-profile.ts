import { AuthClient, type Session, type User } from "@supabase/supabase-js";
import { signupRedirect } from "./signup-confirmation";
import { approvedProjectRef } from "./supabase-repository";

export type AccountProfile = {
  actorId: string; displayName: string; email: string; emailVerified: boolean; pendingEmail: string;
};
export type ProfileField = "displayName" | "email";

export function validDisplayName(value: unknown): value is string {
  return typeof value === "string" && value.length <= 120 && !!value.trim() &&
    !/[\u0000-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/.test(value);
}
export function validEmail(value: unknown): value is string {
  return typeof value === "string" && value.length <= 254 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value);
}
export function accountProfile(user: User): AccountProfile {
  const name = user.user_metadata?.display_name, registered = user.user_metadata?.onboarding_profile?.name;
  return {
    actorId: user.id,
    displayName: validDisplayName(name) ? name.trim() : validDisplayName(registered) ? registered.trim() : "",
    email: validEmail(user.email) ? user.email : "",
    emailVerified: validEmail(user.email) && !!user.email_confirmed_at && Number.isFinite(Date.parse(user.email_confirmed_at)),
    pendingEmail: validEmail(user.new_email) ? user.new_email : "",
  };
}

/**
 * An SDK update normally reads and then writes the mutable browser session.
 * Pin this operation to the verified snapshot instead, so changing accounts
 * in a second tab cannot redirect the write or resurrect an old session.
 * Only SDK-generated PKCE verifiers belong to the normal callback store.
 */
export async function updateOwnProfile(
  session: Session, field: ProfileField, value: string, publishableKey: string, fetcher: typeof fetch,
  signal: AbortSignal, checkCurrent: () => void,
) {
  const origin = `https://${approvedProjectRef}.supabase.co`;
  const key = `account-update-${crypto.randomUUID()}`;
  const verifierKey = (k: string) => k.startsWith(key + "-") && k.endsWith("-code-verifier")
    ? `sb-${approvedProjectRef}-auth-token${k.slice(key.length)}` : "";
  const auth = new AuthClient({
    url: origin + "/auth/v1", headers: { apikey: publishableKey }, flowType: "pkce",
    detectSessionInUrl: false, autoRefreshToken: false, skipAutoInitialize: true,
    storageKey: key,
    storage: {
      getItem: k => k === key ? JSON.stringify(session) : verifierKey(k) ? localStorage.getItem(verifierKey(k)) : null,
      setItem: (k, v) => { if (verifierKey(k)) localStorage.setItem(verifierKey(k), v); },
      removeItem: k => { if (verifierKey(k)) localStorage.removeItem(verifierKey(k)); },
    },
    fetch: async (url, init) => {
      checkCurrent();
      const endpoint = new URL(String(url));
      if (endpoint.origin !== origin || endpoint.pathname !== "/auth/v1/user" || init?.method !== "PUT" ||
          new Headers(init.headers).get("Authorization") !== "Bearer " + session.access_token) throw new Error("Stale profile request");
      return fetcher(url, { ...init, signal, credentials: "omit", redirect: "error", cache: "no-store" });
    },
  });
  try {
    return await auth.updateUser(
      field === "email" ? { email: value } : { data: { display_name: value } },
      field === "email" ? { emailRedirectTo: signupRedirect(window.location.origin) } : {},
    );
  } finally { await auth.dispose(); }
}
