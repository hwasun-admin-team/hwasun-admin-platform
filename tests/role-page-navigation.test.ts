import { expect, it } from "vitest";
import { findScreen } from "../src/administration-catalog";
import { administrationMobileNavigation, administrationNavigation, administrationTabs, administrationVisible, type AdministrationContext } from "../src/administration-shell";
import { policyShowsPage, rolePageView, sharedTablesForPage } from "../src/role-page-navigation";
import type { RolePageAccessSnapshot } from "../src/role-page-access-types";
import { pageFromUrl } from "../src/workspace-route";

const scope: RolePageAccessSnapshot = {
  contractVersion: "role-page-1", actorId: "10000000-0000-4000-8000-000000000001", projectId: "20000000-0000-4000-8000-000000000001",
  role: "education", canManage: false, revision: 1, mandatoryPages: ["home", "account", "profile", "help"], allowedPages: ["education-programs"],
};
const context: AdministrationContext = { role: "staff", staffFocus: "education", verified: true, developmentAccess: true, pagePolicy: scope };

it("resolves existing journal, course, calendar and permission URLs to their shared editable page", () => {
  for (const [alias, view] of [
    ["education-shared", "education-journal"], ["curriculum", "education-programs"], ["timetable", "education-calendar"],
    ["monthly-plan", "monthly-planner"], ["permissions", "settings-access"], ["signup", "account"],
  ]) expect(rolePageView(pageFromUrl("https://example.invalid/?view=" + alias))).toBe(view);
  expect(policyShowsPage(scope, "공동 교육일지 DEV")).toBe(false);
  expect(policyShowsPage(scope, "교육과정")).toBe(true);
});

it("preserves default legacy pages and keeps only recovery routes before a new policy has been verified", () => {
  for (const page of ["내 계정", "계정 생성", "안내", "도움말", "내정보"]) expect(policyShowsPage(null, page)).toBe(true);
  expect(policyShowsPage(null, "구매·물품")).toBe(false);
  expect(policyShowsPage(scope, "관리 업무실")).toBe(false);
  expect(policyShowsPage({ ...scope, allowedPages: null }, "관리 업무실")).toBe(true);
  expect(policyShowsPage(undefined, "구매·물품")).toBe(true);
});

it("uses the same page set in desktop sidebar, tabs and mobile links without opening unauthorised categories", () => {
  const mobile = administrationMobileNavigation("교육과정", context, ["관리 업무실", "교육과정"]);
  for (const menu of [administrationNavigation("교육과정", context), administrationTabs("교육과정", context), mobile]) {
    expect(menu).toContain("교육과정"); expect(menu).not.toContain('data-go="구매·물품"');
    expect(menu).not.toContain('data-go="시간표"'); expect(menu).not.toContain('value="관리 업무실"');
  }
  expect(administrationVisible(findScreen("사용자·권한")!, { ...context, pagePolicy: {...scope, allowedPages: ["settings-access"]} })).toBe(false);
});

it("selects only the rows used by an allowed collaboration view", () => {
  const limited = { ...scope, allowedPages: ["roadmap", "tasks", "feedback"] };
  expect(sharedTablesForPage(limited, "작업 보드")).toEqual(["tasks"]);
  expect(sharedTablesForPage(limited, "로드맵")).toEqual(["tasks", "phases"]);
  expect(sharedTablesForPage(limited, "제안·검수")).toEqual(["feedback", "reviews", "replies"]);
  expect(sharedTablesForPage(limited, "결정사항")).toEqual([]);
  expect(sharedTablesForPage(limited, "안내")).toEqual([]);
  expect(sharedTablesForPage(null, "작업 보드")).toEqual([]);
  expect(sharedTablesForPage({ ...scope, allowedPages: null }, "안내")).toHaveLength(6);
});
