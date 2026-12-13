import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { afterEach, describe, expect, it, vi } from "vitest";
import { authCallbackContext } from "../src/auth-callback";
import { secondsBeforeResend, signupRedirect, signupSite, waitBeforeResend } from "../src/signup-confirmation";
import { logoutInterrupted, markLogoutInterrupted } from "../src/logout-screen";

const site = "https://hwasun-admin-review-20261103.parkjuha.chatgpt.site/";
describe("institution confirmation email", () => {
  const subject = readFileSync("supabase/templates/confirmation.subject.txt", "utf8").trim();
  const html = readFileSync("supabase/templates/confirmation.html", "utf8");
  it("keeps the standard link, a real CTA and instructions without requiring images", () => {
    expect(subject).toBe("[화순장애인평생교육원] 행정망 가입 이메일을 확인해 주세요");
    expect(html).toContain("<title>" + subject + "</title>");
    expect(html.match(/{{[^}]+}}/g)).toEqual(["{{ .ConfirmationURL }}"]);
    expect(html.match(/href="[^"]+"/g)).toEqual(['href="{{ .ConfirmationURL }}"', 'href="tel:0613728396"']);
    expect(html).toMatch(/<a href="{{ \.ConfirmationURL }}"[^>]*>이메일 확인하기<\/a>/);
    expect(html).not.toMatch(/verify|<script|<form|<iframe|url\(|tracking|@/i);
    const visible = html.replace(/<[^>]+>/g, " ");
    for (const phrase of ["화순장애인평생교육원 행정망", "이메일 확인하기", "업무 권한 승인", "내 계정", "확인 메일 다시 받기", "061-372-8396"]) {
      expect(visible).toContain(phrase);
    }
  });
  it("ties the only image to the checked institution asset on the live HTTPS site", () => {
    expect(html.match(/src="[^"]+"/g)).toEqual(['src="' + site + 'assets/hwasun-logo-DNC6YmRW.png"']);
    expect(createHash("sha256").update(readFileSync("src/assets/hwasun-logo.png")).digest("hex"))
      .toBe("479f53f951ec05e3098a7d2db60492fb6677995a6be1d771fcb9d8a381ab5042");
  });
  it("never derives a public callback from a preview URL, path, fragment or query", () => {
    expect(signupSite).toBe(site);
    for (const input of [new URL(site).origin, "http://localhost:4181", "https://example.invalid", site + "?next=elsewhere#profile", new URL(site).origin + ".invalid", "http://127.0.0.1:4182"]) {
      expect(signupRedirect(input)).toBe(site);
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
