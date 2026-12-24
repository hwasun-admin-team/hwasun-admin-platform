import { expect, it } from "vitest";
import { resolveShortcuts, shortcutButtons } from "../../src/mobile-shortcuts";
import { administrationBusinessVisible, administrationMobileNavigation, administrationVisible, type AdministrationContext } from "../../src/administration-shell";
import { findScreen } from "../../src/administration-catalog";
import { emptyAccessPermissions } from "../../src/account-access-model";

const defaults = ["안내", "구매·물품", "캘린더", "알림"];
const choices = [...defaults, "도서관리", "시간표"].map(page => ({ page, title: page }));
const ids = (saved: unknown) => resolveShortcuts(choices, defaults, saved).map(option => option.page);

it("preserves valid positions when the saved menu has a duplicate or loses access", () => {
  expect(ids(["시간표", "접근 불가", "도서관리", "도서관리"])).toEqual(["시간표", "구매·물품", "도서관리", "알림"]);
  expect(ids(["알림", "안내", "시간표", "구매·물품"])).toEqual(["알림", "안내", "시간표", "구매·물품"]);
});

it("uses available defaults for missing or malformed settings and a reduced menu", () => {
  expect(ids(null)).toEqual(defaults);
  expect(ids({})).toEqual(defaults);
  expect(ids(["알림"])).toEqual(defaults);
  const limited = choices.slice(4);
  expect(resolveShortcuts(limited, defaults, defaults)).toEqual(limited.slice().reverse());
});

it("keeps surviving choices when permissions shrink or expand, even without any of the usual defaults", () => {
  const reduced = ["도움말", "내 계정", "도서관리", "학사일정", "시간표"].map(page => ({page, title: page}));
  expect(resolveShortcuts(reduced, defaults, null).map(c => c.page)).toEqual(["학사일정", "시간표", "도서관리", "내 계정"]);
  const pair = reduced.slice(2, 4);
  expect(resolveShortcuts(pair, defaults, ["도서관리", "구매·물품", "시간표", "학사일정"])).toEqual(pair);
  expect(resolveShortcuts(reduced, defaults, ["도서관리", "학사일정"]).map(c => c.page))
    .toEqual(["도서관리", "학사일정", "시간표", "내 계정"]);
  expect(shortcutButtons({scope: null, options: [], defaults}, "안내")).toBe("");
});

it("migrates a saved monthly planner only when the new academic calendar is available", () => {
  const saved = ["월중행사표", "시간표", "도서관리", "알림"];
  const academic = {page: "학사일정", title: "학사일정"};
  expect(resolveShortcuts([...choices, academic], defaults, saved).map(c => c.page))
    .toEqual(["학사일정", "시간표", "도서관리", "알림"]);
  expect(ids(saved)).toEqual(["안내", "시간표", "도서관리", "알림"]);
});

it("uses the live route guard and skips raw development links, including during policy checks", () => {
  const allowed = new Set(["시간표", "도서관리", "내 계정", "교육과정", "관리 업무실", "월중행사표"]);
  const context: AdministrationContext = {
    role: "director", staffFocus: "education", verified: true, developmentAccess: true,
    localPreview: true, shortcutAllowed: page => allowed.has(page),
  };
  const pages = () => Array.from(administrationMobileNavigation("안내", context, [...allowed])
    .matchAll(/data-go="([^"]+)"/g), match => match[1]);
  expect(pages()).toEqual(["시간표", "도서관리", "교육과정", "내 계정"]);
  context.localPreview = false;
  expect(pages()).toEqual(["내 계정"]);
});

it("includes an allowed staff academic calendar but honours the project block even for a calendar user", () => {
  const academic = findScreen("학사일정")!;
  const context: AdministrationContext = {
    role: "staff", staffFocus: "education", accountMode: "staff", accountPermissions: emptyAccessPermissions(),
    verified: true, developmentAccess: false, staffDutyAccess: true,
    pagePolicy: {
      contractVersion: "role-page-5", actorId: "staff", projectId: "institution", role: "education",
      canManage: false, legacyWorkspace: false, revision: 1, mandatoryPages: ["home", "account", "profile", "help"],
      allowedPages: [academic.view], blockedPages: [], personalPages: [], roleExceptionPages: [],
    },
  };
  expect(administrationBusinessVisible(academic, context)).toBe(true);
  expect(administrationVisible(academic, context)).toBe(true);
  expect(administrationMobileNavigation("안내", context)).toContain('data-go="학사일정"');
  context.pagePolicy!.blockedPages = [academic.view];
  expect(administrationVisible(academic, context)).toBe(false);
  expect(administrationMobileNavigation("안내", context)).not.toContain('data-go="학사일정"');
});

it("labels receiving-only inventory accurately without offering stock or library access", () => {
  const permissions = emptyAccessPermissions();
  permissions.inventory.receive = true;
  const quick = administrationMobileNavigation("안내", {
    role: "staff", staffFocus: "education", accountMode: "staff", accountPermissions: permissions,
    verified: true, developmentAccess: false, localPreview: true,
  });
  expect(quick).toContain('data-go="구매·물품" title="물품 입고"');
  expect(quick).toContain("<span>물품 입고</span>");
  expect(quick).not.toMatch(/물품관리 홈|도서관리/);
});
