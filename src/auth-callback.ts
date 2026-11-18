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
  ];
  const present = keys.some(
    (key) => url.searchParams.has(key) || hashParams.has(key),
  );
  const callbackType = url.searchParams.get("type") ?? hashParams.get("type");
  const signup = callbackType === "signup";
  const providerFlow = ["state", "provider", "provider_token", "provider_refresh_token"].some(key => url.searchParams.has(key) || hashParams.has(key));
  const hadCode = url.searchParams.has("code");
  const hadError = ["error", "error_code", "error_description"].some(
    (key) => url.searchParams.has(key) || hashParams.has(key),
  );
  if (present) {
    for (const key of keys) url.searchParams.delete(key);
    if (signup && url.searchParams.get("type") === "signup") url.searchParams.delete("type");
    if (keys.some((key) => hashParams.has(key))) {
      for (const key of keys) hashParams.delete(key);
      hashParams.delete("type");
      url.hash = hashParams.toString();
    }
  }
  return { present, hadCode, hadError, ...(present && signup ? { signup: true as const } : {}), ...(present && !signup && (callbackType || providerFlow) ? { otherFlow: true as const } : {}), cleanHref: url.href };
}
export const callbackFailureMessage =
  "이메일 링크의 자동 로그인에 실패했습니다. 가입한 이메일과 비밀번호로 로그인해 보세요. 이메일 미확인 오류가 나면 가입한 같은 브라우저에서 가장 최근 확인 메일의 링크를 열어 주세요. 필요하면 가입 요청을 다시 시도해 주세요.";
