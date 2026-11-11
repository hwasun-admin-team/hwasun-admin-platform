import { institutionLogoUrl } from "../src/institution-brand";
import { describe, expect, it } from "vitest";
import { accessEntryView } from "../src/access-entry";

const loginPanel = '<aside class="auth-panel"><form id="login-form"><label>이메일<input name="email" type="email"></label><label>비밀번호<input name="password" type="password"></label><button type="submit">로그인</button></form></aside>';

describe("access entry presentation", () => {
  it("keeps the supplied login form exactly once and uses the real institution asset", () => {
    const html = accessEntryView({ authenticated: false, signup: false, prelaunch: true, authPanelHtml: loginPanel });
    expect(html.split(loginPanel)).toHaveLength(2);
    expect(html.match(/id="login-form"/g)).toHaveLength(1);
    expect(html.match(/<form\b/g)).toHaveLength(1);
    expect(html).toContain(`src="${institutionLogoUrl}"`);
    expect(html).toContain('alt="화순장애인평생교육원"');
    expect(html).toContain("함께배움 앱 계정과 자동으로 연결되지 않습니다");
  });

  it("offers the canonical director preview only before launch", () => {
    const prelaunch = accessEntryView({ authenticated: false, signup: false, prelaunch: true, authPanelHtml: loginPanel });
    expect(prelaunch).toContain('data-go="원장 대시보드"');
    expect(prelaunch).toContain("출시 전 둘러보기");
    const launched = accessEntryView({ authenticated: false, signup: false, prelaunch: false, authPanelHtml: loginPanel });
    expect(launched).not.toContain("출시 전 둘러보기");
    expect(launched).not.toContain('data-go="원장 대시보드"');
    expect(launched).toContain("정식 운영에서는 로그인 후");
    expect(launched).toContain(loginPanel);
  });

  it("describes roles without adding selectable authority or an additional form", () => {
    const html = accessEntryView({ authenticated: false, signup: false, prelaunch: true, authPanelHtml: loginPanel });
    expect(html).toContain("교육·행정 직원");
    expect(html).toContain("외부강사");
    expect(html).toContain("배정한 역할과 프로젝트에 따라");
    expect(html).not.toMatch(/data-(?:role|staff-focus)|name="role"|<select\b/);
    expect(html.match(/<article>/g)).toHaveLength(3);
  });

  it("escapes the account label and preserves project controls for a signed-in user", () => {
    const projectPanel = '<aside class="auth-panel"><label>프로젝트<select id="project-select"><option>교육</option></select></label><button id="logout">로그아웃</button></aside>';
    const html = accessEntryView({ authenticated: true, signup: false, prelaunch: true, authPanelHtml: projectPanel, accountLabel: '<img src=x onerror="alert(1)"> & 계정' });
    expect(html).toContain("&lt;img src=x onerror=&quot;alert(1)&quot;&gt; &amp; 계정");
    expect(html).not.toContain('<img src=x');
    expect(html.split(projectPanel)).toHaveLength(2);
    expect(html).toContain('data-go="안내"');
    expect(html).not.toContain("출시 전 둘러보기");
    expect(html).not.toContain("로그인한 계정</span><strong>원장");
  });

  it("keeps account creation distinct without inventing a login form", () => {
    const signupPanel = '<aside class="auth-panel"><form id="signup-form"></form></aside>';
    const html = accessEntryView({ authenticated: false, signup: true, prelaunch: true, authPanelHtml: signupPanel });
    expect(html).toContain("행정망 참여를 시작하세요");
    expect(html).toContain(signupPanel);
    expect(html).not.toContain('id="login-form"');
  });
});
