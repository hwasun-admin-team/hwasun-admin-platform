import type { SupabaseClient } from "@supabase/supabase-js";
import { approvedProjectRef } from "./supabase-repository";
import { MIN_PASSWORD_LENGTH, validateNewPassword } from "./password-policy";
import { accountProfile, updateOwnProfile, validDisplayName, validEmail, type AccountProfile, type ProfileField } from "./account-profile";

export type PasswordChangeInput = { password: string; currentPassword?: string; nonce?: string };
export type PasswordRequestContext = { isCurrent: () => boolean; signal: AbortSignal };
export type PasswordErrorKind = "validation" | "current_password" | "reauthentication" | "authentication" | "rate_limit" | "same_password" | "weak_password" | "stale" | "unavailable" | "unknown";

export class AccountPasswordError extends Error {
  constructor(readonly code: string, readonly kind: PasswordErrorKind, message: string, readonly uncertain = false) {
    super(message);
    this.name = "AccountPasswordError";
  }
}

export interface AccountPasswordRepository {
  change(expectedActorId: string, input: PasswordChangeInput, context: PasswordRequestContext): Promise<void>;
  reauthenticate(expectedActorId: string, context: PasswordRequestContext): Promise<void>;
  profile(expectedActorId: string, context: PasswordRequestContext): Promise<AccountProfile>;
  updateProfile(expected: AccountProfile, field: ProfileField, value: string, context: PasswordRequestContext): Promise<AccountProfile>;
}

const approvedOrigin = `https://${approvedProjectRef}.supabase.co`;
const object = (value: unknown): value is Record<string, unknown> => !!value && typeof value === "object" && !Array.isArray(value);

function current(context: PasswordRequestContext, requestSent = false): void {
  let selected = false;
  try { selected = context.isCurrent(); } catch { /* A disposed view is no longer current. */ }
  if (!selected || context.signal.aborted) {
    throw new AccountPasswordError("stale_request", "stale", "계정 또는 화면이 바뀌어 요청 결과를 이 화면에 표시하지 않습니다.", requestSent);
  }
}

function authError(): AccountPasswordError {
  return new AccountPasswordError("authentication_required", "authentication", "로그인한 본인 계정을 다시 확인해 주세요.");
}

function proofUnavailable(): AccountPasswordError {
  return new AccountPasswordError("verification_unavailable", "unavailable", "현재 로그인 계정을 확인하지 못했습니다. 연결을 확인한 뒤 다시 시도해 주세요.");
}

/** Only known codes are retained; server messages may contain untrusted text. */
function responseError(status: number, body: unknown, action: "change" | "reauthenticate"): AccountPasswordError {
  const value = object(body) ? typeof body.code === "string" ? body.code : body.error_code : null;
  const code = typeof value === "string" ? value : "";
  if (code === "current_password_required" || code === "current_password_invalid") {
    return new AccountPasswordError(code, "current_password", code === "current_password_required" ? "현재 비밀번호를 입력해 주세요." : "현재 비밀번호를 확인한 뒤 다시 입력해 주세요.");
  }
  if (["reauthentication_needed", "reauthentication_not_valid", "otp_expired"].includes(code)) {
    return new AccountPasswordError(code, "reauthentication", code === "reauthentication_needed" ? "계정 확인을 위한 인증 코드가 필요합니다." : "인증 코드가 올바른지 확인해 주세요. 만료됐다면 새 코드를 요청해 주세요.");
  }
  if (code === "same_password") return new AccountPasswordError(code, "same_password", "기존 비밀번호와 다른 새 비밀번호를 입력해 주세요.");
  if (code === "weak_password") return new AccountPasswordError(code, "weak_password", `인증 서버가 새 비밀번호를 허용하지 않았습니다. ${MIN_PASSWORD_LENGTH}자 이상의 다른 비밀번호를 입력해 주세요.`);
  if (status === 429 || ["over_request_rate_limit", "over_email_send_rate_limit", "over_sms_send_rate_limit"].includes(code)) {
    const safe = ["over_request_rate_limit", "over_email_send_rate_limit", "over_sms_send_rate_limit"].includes(code) ? code : "rate_limited";
    return new AccountPasswordError(safe, "rate_limit", "요청이 많습니다. 잠시 후 다시 시도해 주세요.");
  }
  if (status === 401 || status === 403 || ["bad_jwt", "session_not_found", "session_expired", "user_not_found"].includes(code)) return authError();
  if (status >= 500 || status === 408 || status === 0) {
    return new AccountPasswordError("result_unconfirmed", "unavailable", action === "change" ? "비밀번호 변경 결과를 확인하지 못했습니다. 자동으로 재시도하지 않습니다. 새 비밀번호로 로그인되는지 확인해 주세요." : "인증 코드 요청 결과를 확인하지 못했습니다. 다시 요청하기 전에 메일함이나 휴대전화를 확인해 주세요.", true);
  }
  return new AccountPasswordError("request_rejected", "unknown", action === "change" ? "비밀번호를 변경하지 못했습니다. 입력과 인증 상태를 확인해 주세요." : "인증 코드를 요청하지 못했습니다. 계정과 연결 상태를 확인해 주세요.");
}

/**
 * Uses only the approved public Auth API. Each write carries the exact token
 * freshly verified for the selected actor, rather than a mutable global session.
 * No password, nonce, access token, or raw response is logged or persisted here.
 */
export class SupabaseAccountPasswordRepository implements AccountPasswordRepository {
  constructor(
    private readonly client: SupabaseClient,
    private readonly url: string,
    private readonly publishableKey: string,
    private readonly fetcher: typeof fetch = globalThis.fetch.bind(globalThis),
  ) {
    if (url !== approvedOrigin || !publishableKey.startsWith("sb_publishable_")) {
      throw new AccountPasswordError("unsupported_configuration", "unavailable", "승인된 인증 서비스 연결을 확인해 주세요.");
    }
  }

  private async verifiedSession(expectedActorId: string, context: PasswordRequestContext) {
    current(context);
    if (!expectedActorId) throw authError();
    let first;
    try { first = await this.client.auth.getSession(); } catch { current(context); throw proofUnavailable(); }
    current(context);
    if (first.error || !first.data.session?.access_token || first.data.session.user.id !== expectedActorId) throw authError();
    const token = first.data.session.access_token;
    let proof;
    try { proof = await this.client.auth.getUser(token); } catch { current(context); throw proofUnavailable(); }
    current(context);
    if (proof.error) {
      if (proof.error.status === 401 || proof.error.status === 403) throw authError();
      throw proofUnavailable();
    }
    if (!proof.data.user || proof.data.user.id !== expectedActorId) throw authError();
    let latest;
    try { latest = await this.client.auth.getSession(); } catch { current(context); throw proofUnavailable(); }
    current(context);
    if (latest.error || latest.data.session?.user.id !== expectedActorId) throw authError();
    return { ...first.data.session, access_token: token, user: proof.data.user };
  }

  async profile(expectedActorId: string, context: PasswordRequestContext) {
    const session = await this.verifiedSession(expectedActorId, context);
    current(context);
    return accountProfile(session.user);
  }

  async updateProfile(expected: AccountProfile, field: ProfileField, value: string, context: PasswordRequestContext) {
    if (field === "email" ? !validEmail(value) : field !== "displayName" || !validDisplayName(value) || value !== value.trim()) {
      throw new AccountPasswordError("invalid_profile", "validation", "계정명 또는 이메일을 확인해 주세요.");
    }
    const { actorId, displayName, email, pendingEmail } = expected;
    const session = await this.verifiedSession(actorId, context);
    current(context);
    const profile = accountProfile(session.user);
    if (profile.displayName !== displayName || profile.email !== email || profile.pendingEmail !== pendingEmail) {
      throw new AccountPasswordError("profile_changed", "validation", "계정 정보가 바뀌었습니다. 새로고침한 뒤 다시 확인해 주세요.");
    }
    if (field === "email" ? value.toLowerCase() === email.toLowerCase() : value === displayName) {
      throw new AccountPasswordError("same_profile", "validation", "현재 값과 다르게 입력해 주세요.");
    }
    const unconfirmed = () => new AccountPasswordError("result_unconfirmed", "unavailable",
      "변경 결과를 확인하지 못했습니다. 다시 요청하기 전에 계정 정보와 메일함을 확인해 주세요.", true);
    let result;
    try {
      result = await updateOwnProfile(session, field, value, this.publishableKey, this.fetcher, context.signal, () => current(context));
    } catch { current(context, true); throw unconfirmed(); }
    current(context, true);
    if (result.error) {
      const status = result.error.status;
      if (status === 401 || status === 403) throw authError();
      if (status === 429) throw new AccountPasswordError("rate_limited", "rate_limit", "요청이 많습니다. 잠시 후 다시 시도해 주세요.");
      if (!status || status >= 500 || status === 408) throw unconfirmed();
      throw new AccountPasswordError("profile_rejected", "validation", "변경할 수 없습니다. 입력한 정보와 로그인 상태를 확인해 주세요.");
    }
    if (result.data.user?.id !== actorId) throw unconfirmed();
    const updated = accountProfile(result.data.user);
    let after;
    try { after = await this.client.auth.getSession(); } catch { current(context, true); throw unconfirmed(); }
    current(context, true);
    if (after.error || after.data.session?.user.id !== actorId) throw authError();
    if (field === "displayName" ? updated.displayName !== value :
      updated.pendingEmail.toLowerCase() !== value.toLowerCase() && updated.email.toLowerCase() !== value.toLowerCase()) throw unconfirmed();
    return updated;
  }

  private async request(expectedActorId: string, body: Record<string, string> | null, context: PasswordRequestContext): Promise<void> {
    const action = body ? "change" : "reauthenticate";
    const { access_token: token } = await this.verifiedSession(expectedActorId, context);
    current(context);
    let response: Response;
    try {
      response = await this.fetcher(`${this.url}/auth/v1/${body ? "user" : "reauthenticate"}`, {
        method: body ? "PUT" : "GET",
        headers: { apikey: this.publishableKey, Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
        ...(body ? { body: JSON.stringify(body) } : {}),
        cache: "no-store", credentials: "omit", redirect: "error", signal: context.signal,
      });
    } catch {
      current(context, true);
      throw new AccountPasswordError("result_unconfirmed", "unavailable", action === "change" ? "비밀번호 변경 결과를 확인하지 못했습니다. 자동으로 재시도하지 않습니다. 새 비밀번호로 로그인되는지 확인해 주세요." : "인증 코드 요청 결과를 확인하지 못했습니다. 다시 요청하기 전에 메일함이나 휴대전화를 확인해 주세요.", true);
    }
    current(context, true);
    let result: unknown = null;
    if (action === "change" || !response.ok) {
      try { result = await response.json(); } catch { /* Check the HTTP status below; never expose response bodies. */ }
      current(context, true);
    }
    if (!response.ok) throw responseError(response.status, result, action);
    if (action === "change") {
      const returned = object(result) && object(result.user) ? result.user : result;
      if (!object(returned) || returned.id !== expectedActorId) {
        throw new AccountPasswordError("result_unconfirmed", "unknown", "변경 응답의 본인 계정을 확인하지 못했습니다. 자동으로 재시도하지 않습니다. 로그인 상태를 다시 확인해 주세요.", true);
      }
    }
    // Auth events can arrive after a cross-tab session change. Never confirm
    // success in a different account even if the view callback is still stale.
    let after;
    try { after = await this.client.auth.getSession(); }
    catch { current(context, true); throw new AccountPasswordError("result_unconfirmed", "unavailable", "요청 후 로그인 상태를 확인하지 못했습니다. 결과를 다시 확인해 주세요.", true); }
    current(context, true);
    if (after.error || after.data.session?.user.id !== expectedActorId) {
      throw new AccountPasswordError("stale_request", "stale", "계정이 바뀌어 요청 결과를 이 화면에 표시하지 않습니다.", true);
    }
  }

  async change(expectedActorId: string, input: PasswordChangeInput, context: PasswordRequestContext): Promise<void> {
    const password = input.password;
    const validation = validateNewPassword(password, password);
    if (validation) throw new AccountPasswordError("invalid_password", "validation", validation);
    if (input.currentPassword !== undefined && typeof input.currentPassword !== "string" || input.nonce !== undefined && typeof input.nonce !== "string") {
      throw new AccountPasswordError("invalid_password_input", "validation", "비밀번호와 인증 코드 입력을 확인해 주세요.");
    }
    const body: Record<string, string> = { password };
    if (input.currentPassword !== undefined && input.currentPassword !== "") body.current_password = input.currentPassword;
    if (input.nonce !== undefined && input.nonce !== "") body.nonce = input.nonce;
    await this.request(expectedActorId, body, context);
  }

  async reauthenticate(expectedActorId: string, context: PasswordRequestContext): Promise<void> {
    // The UI calls this only after the user explicitly requests a code.
    await this.request(expectedActorId, null, context);
  }
}
