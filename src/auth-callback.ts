// Capture only flags and a sanitized URL, never retain callback credential values.
export function authCallbackContext(href: string) {
  const url = new URL(href);
  const hashParams = new URLSearchParams(url.hash.slice(1));
  const keys = [
    "code",
    "token_hash",
    "error",
    "error_code",
    "error_description",
    "access_token",
    "refresh_token",
    "expires_in",
    "expires_at",
    "token_type",
    "provider_token",
    "provider_refresh_token",
    "sb_flow_id",
  ];
  const present = keys.some(
    (key) => url.searchParams.has(key) || hashParams.has(key),
  );
  const callbackType = url.searchParams.get("type") ?? hashParams.get("type");
  const signup = callbackType === "signup";
  const providerFlow = ["state", "provider", "provider_token", "provider_refresh_token"].some(key => url.searchParams.has(key) || hashParams.has(key));
  const hadCode = url.searchParams.has("code");
  // Auth can return an expired or already consumed one-time link without
  // type=signup. Keep a flag only and do not treat it as proof of confirmation.
  const expired = [url.searchParams, hashParams].some(params =>
    params.getAll("error_code").some(code => code === "otp_expired" || code === "flow_state_expired"));
  const hadError = ["error", "error_code", "error_description"].some(
    (key) => url.searchParams.has(key) || hashParams.has(key),
  );
  if (present) {
    for (const key of keys) url.searchParams.delete(key);
    url.searchParams.delete("sb");
    if (signup && url.searchParams.get("type") === "signup") url.searchParams.delete("type");
    if (keys.some((key) => hashParams.has(key)) || hashParams.has("sb")) {
      hashParams.delete("sb");
      for (const key of keys) hashParams.delete(key);
      hashParams.delete("type");
      url.hash = hashParams.toString();
    }
  }
  return { present, hadCode, hadError, ...(expired ? { expired: true as const } : {}), ...(present && signup ? { signup: true as const } : {}), ...(present && !signup && (callbackType || providerFlow) ? { otherFlow: true as const } : {}), cleanHref: url.href };
}

export type ConfirmationProblem = "expired" | "exchange" | "invalid";

// A prior session can survive a failed code exchange. Its presence tells us
// nothing about the address in the link. Never reuse it as proof of success.
export function confirmationProblem(
  context: ReturnType<typeof authCallbackContext>,
  failed: boolean,
  errorCode?: string,
): ConfirmationProblem | null {
  if (!context.present || context.otherFlow) return null;
  if (context.expired || errorCode === "otp_expired" || errorCode === "flow_state_expired") return "expired";
  if (context.hadError) return "invalid";
  if (context.hadCode) return failed ? "exchange" : null;
  // The dedicated signup fragment was already consumed before startup.
  // Generic token hashes and incomplete callbacks must not open a previous account.
  return "invalid";
}
