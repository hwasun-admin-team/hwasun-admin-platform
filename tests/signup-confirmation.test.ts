import { readFileSync } from "node:fs";
import { afterEach, describe, expect, it, vi } from "vitest";
import { authCallbackContext } from "../src/auth-callback";
import { secondsBeforeResend, signupRedirect, signupSite, waitBeforeResend } from "../src/signup-confirmation";
import { signupLinkHash } from "../src/signup-link";
import { logoutInterrupted, markLogoutInterrupted } from "../src/logout-screen";

const site = "https://hwasun-admin-review-20261103.parkjuha.chatgpt.site/";
describe("institution confirmation email", () => {
  const subject = readFileSync("supabase/templates/confirmation.subject.txt", "utf8").trim();
  const html = readFileSync("supabase/templates/confirmation.html", "utf8");
  it("offers a single fixed-site confirmation action without tracking or external resources", () => {
    expect(subject).toBe("화순장애인평생교육원 행정망 가입 확인");
    expect(html).toContain("<title>" + subject + "</title>");
    expect(html.match(/{{[^}]+}}/g)).toEqual(["{{ .TokenHash }}"]);
    expect(html.match(/href="[^"]+"/g)).toEqual(['href="' + site + '#confirm_signup={{ .TokenHash }}"']);
    expect(html).toMatch(/<a href="[^"]+"[^>]*>계정인증<\/a>/);
    expect(html).toContain("max-width: 420px");
    expect(html).not.toMatch(/verify|<script|<form|<iframe|src=|url\(|tracking/i);
    const visible = html.replace(/<head>[\s\S]*?<\/head>|<div style="display:none[^>]*>[\s\S]*?<\/div>|<[^>]+>/g, " ");
    expect(visible).toContain("가입한 기기와 달라도 괜찮습니다.");
    expect(visible).toContain("가장 최근 메일");
    expect(visible).toContain("먼저 로그인해 보세요");
    expect(visible).not.toMatch(/[a-z@]/i);
    for (const phrase of ["화순장애인평생교육원 행정망", "로그인하려면 이메일 인증이 필요합니다", "계정인증", "가입한 이메일과 비밀번호로 로그인", "권한 연결 신청", "교육원에서 승인한 뒤", "인증 메일 다시받기", "061-372-8396"]) {
      expect(visible).toContain(phrase);
    }
  });
  it("never derives a public callback from a preview URL, path, fragment or query", () => {
    expect(signupSite).toBe(site);
    for (const input of [new URL(site).origin, "http://localhost:4181", "https://example.invalid", site + "?next=elsewhere#profile", new URL(site).origin + ".invalid", "http://127.0.0.1:4182"]) {
      expect(signupRedirect(input)).toBe(site);
    }
  });
});

describe("cross-device signup links", () => {
  const hash = "pkce_" + "a".repeat(56);
  const fragment = "#confirm_signup=" + hash;
  it("accepts one token hash and leaves previous PKCE and other flows alone", () => {
    expect(signupLinkHash(site + fragment)).toBe(hash);
    for (const tail of ["", "?code=old", "#section=help", "?error_code=otp_expired", "#type=recovery&access_token=old"]) {
      expect(signupLinkHash(site + tail)).toBeNull();
    }
  });
  it("rejects and scrubs malformed, mixed, duplicate and untrusted links", () => {
    for (const href of [
      "https://example.invalid/" + fragment, site + "other" + fragment, site + "?code=old" + fragment,
      site + "?confirm_signup=" + hash, site + fragment + "&confirm_signup=" + hash,
      site + fragment + "&type=recovery", site + "#confirm_signup=short", site + fragment + "%2F",
    ]) {
      expect(signupLinkHash(href)).toBe("");
    }
  });
});

describe("one-time link errors", () => {
  it.each([
    "?view=account&error_code=otp_expired&error_description=private#section=help",
    "?view=account#error=access_denied&error_code=otp_expired&sb=private&section=help",
    "?view=account&sb=private&error_code=otp_expired#error_code=otp_expired&section=help",
  ])("recognizes an expired or consumed link without a callback type (%#)", tail => {
    expect(authCallbackContext(site + tail)).toEqual({
      present: true, hadCode: false, hadError: true, expired: true, cleanHref: site + "?view=account#section=help",
    });
  });
  it("preserves ordinary navigation and does not claim success or classify other flows as signup", () => {
    const ordinary = site + "?sb=ordinary#section=help";
    expect(authCallbackContext(ordinary).cleanHref).toBe(ordinary);
    for (const type of ["invite", "email_change", "recovery"]) {
      const result = authCallbackContext(site + "?error_code=otp_expired&type=" + type);
      expect(result.otherFlow).toBe(true);
      expect(result.signup).toBeUndefined();
    }
    expect(authCallbackContext(site + "?error_description=otp_expired").expired).toBeUndefined();
    expect(authCallbackContext(site + "?error_code=otp_expired&state=provider").otherFlow).toBe(true);
  });
});

describe("tab-only safety", () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.resetModules();
  });
  it("remembers only a deadline and logout interruption across refresh", async () => {
    vi.useFakeTimers();
    const data = new Map<string, string>();
    vi.stubGlobal("sessionStorage", {
      getItem: (key: string) => data.get(key) ?? null,
      setItem: (key: string, value: string) => data.set(key, value),
      removeItem: (key: string) => data.delete(key),
    });
    waitBeforeResend();
    markLogoutInterrupted(true);
    expect([...data.values()]).toEqual([String(Date.now() + 60_000), "1"]);
    vi.resetModules();
    const afterReload = await import("../src/signup-confirmation");
    expect(afterReload.secondsBeforeResend()).toBe(60);
    vi.advanceTimersByTime(59_999);
    expect(afterReload.secondsBeforeResend()).toBe(1);
    vi.advanceTimersByTime(1);
    expect(afterReload.secondsBeforeResend()).toBe(0);
    expect(logoutInterrupted()).toBe(true);
    markLogoutInterrupted(false);
    expect(logoutInterrupted()).toBe(false);
  });
  it("continues to throttle in memory if session storage is blocked", () => {
    vi.useFakeTimers();
    const blocked = () => { throw new Error("storage blocked"); };
    vi.stubGlobal("sessionStorage", { getItem: blocked, setItem: blocked, removeItem: blocked });
    waitBeforeResend();
    expect(secondsBeforeResend()).toBe(60);
    vi.advanceTimersByTime(60_000);
    expect(secondsBeforeResend()).toBe(0);
    expect(() => markLogoutInterrupted(true)).not.toThrow();
  });
});
