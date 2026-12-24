import { institutionLogoUrl } from "../src/institution-brand";
import { describe, expect, it } from "vitest";
import { accessEntryView } from "../src/access-entry";

const loginPanel = '<aside class="auth-panel"><form id="login-form"><label>이메일<input name="email" type="email"></label><label>비밀번호<input name="password" type="password"></label><button type="submit">로그인</button></form></aside>';

describe("access entry presentation", () => {
  it("keeps the supplied login form exactly once and uses the real institution asset", () => {
    const html = accessEntryView({ signup: false, authPanelHtml: loginPanel });
    expect(html.split(loginPanel)).toHaveLength(2);
    expect(html.match(/id="login-form"/g)).toHaveLength(1);
    expect(html.match(/<form\b/g)).toHaveLength(1);
    expect(html).toContain(`src="${institutionLogoUrl}"`);
    expect(html).toContain('alt="화순장애인평생교육원"');
  });

  it("has no preview or workspace links before approval", () => {
    for (const signup of [true, false]) {
      const html = accessEntryView({ signup, authPanelHtml: loginPanel });
      expect(html).not.toMatch(/출시 전|대시보드|data-go|admin-sidebar/);
    }
  });

  it("explains application, email confirmation and institution approval in that order", () => {
    const html = accessEntryView({ signup: false, authPanelHtml: loginPanel });
    expect(html).toContain("계정인증");
    expect(html).toContain("<b>필수</b>");
    expect(html.match(/<strong>[^<]+/g)).toEqual([
      "<strong>계정 만들기",
      "<strong>이메일 인증 ",
      "<strong>권한 요청",
    ]);
    expect(html.match(/class="entry-guide-step" aria-expanded="false"/g)).toHaveLength(3);
    for (const index of [1, 2, 3]) {
      expect(html).toContain(`aria-controls="entry-tip-${index}"`);
      expect(html).toContain(`id="entry-tip-${index}" hidden`);
    }
    expect(html).not.toMatch(/data-(?:role|staff-focus)|name="role"|<select\b/);
  });

  it("presents both linking choices without embedding a signed-in project panel", () => {
    const html = accessEntryView({ signup: false, authPanelHtml: loginPanel });
    expect(html).toContain("권한 연결 신청");
    expect(html).toContain("교육원 승인을 기다리세요");
    expect(html).not.toMatch(/업무 화면으로 이동|project-select/);
  });

  it("keeps account creation distinct without inventing a login form", () => {
    const signupPanel = '<aside class="auth-panel"><form id="signup-form"></form></aside>';
    const html = accessEntryView({ signup: true, authPanelHtml: signupPanel });
    expect(html).toContain("교육원 행정망");
    expect(html).toContain('<h2 id="access-entry-guide-title">처음 이용하시나요?</h2>');
    expect(html).toContain(signupPanel);
    expect(html).not.toContain('id="login-form"');
  });
});
