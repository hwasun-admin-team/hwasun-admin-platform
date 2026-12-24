import { expect, it } from "vitest";
import { findScreen } from "../src/administration-catalog";
import { administrationMobileNavigation, administrationNavigation, administrationTabs, administrationVisible, type AdministrationContext } from "../src/administration-shell";
import { pageAccessException, personallyGrantedPage, policyShowsPage, rolePageView, sharedTablesForPage } from "../src/role-page-navigation";
import type { RolePageAccessSnapshot } from "../src/role-page-access-types";
import { pageFromUrl, pageUrl } from "../src/workspace-route";
import { emptyAccessPermissions } from "../src/account-access-model";
import { administrationScreen } from "../src/administration-screen";
import { pageDataRequirement } from "../src/personal-page-scope";

it("예비수강신청은 한 화면의 개인 예외 권한만으로 열 수 없다", () => {
  const onlyEnrollment={...scope,personalPages:["education-enrollments"],roleExceptionPages:["education-enrollments"]};
  expect(rolePageView("예비수강신청")).toBeNull();
  expect(personallyGrantedPage(onlyEnrollment,"예비수강신청")).toBe(false);
  expect(pageAccessException(onlyEnrollment,"예비수강신청")).toBe(false);
});

const scope: RolePageAccessSnapshot = {
  contractVersion: "role-page-5", actorId: "10000000-0000-4000-8000-000000000001", projectId: "20000000-0000-4000-8000-000000000001",
  role: "education", canManage: false, legacyWorkspace: false, personalPages: [], roleExceptionPages: [], blockedPages: [], revision: 1, mandatoryPages: ["home", "account", "profile", "help"], allowedPages: ["education-programs"],
};
const context: AdministrationContext = { role: "staff", staffFocus: "education", verified: true, developmentAccess: true, pagePolicy: scope };

it("keeps mobile shortcuts in the same scope as the sidebar, including a safe overview after an explicit grant", () => {
  const page = findScreen("시간표")!;
  const staff: AdministrationContext = { ...context, developmentAccess: false, accountMode: "staff", accountPermissions: emptyAccessPermissions(),
    pagePolicy: { ...scope, allowedPages: [page.view] } };
  expect(administrationMobileNavigation("안내", staff, [])).not.toContain('data-go="시간표"');
  expect(administrationNavigation("안내", staff)).not.toContain('data-go="시간표"');
  staff.pagePolicy = { ...staff.pagePolicy!, personalPages: [page.view] };
  expect(administrationMobileNavigation("안내", staff, [])).toContain('data-go="시간표"');
  expect(administrationNavigation("안내", staff)).toContain('data-go="시간표"');
  const html = administrationScreen(page.page, pageDataRequirement(page))!;
  expect(html).toContain("<h1>시간표</h1>");
  expect(html).toContain("자료 열람 범위");
  expect(html).not.toMatch(/<table|<input|data-admin-search|disabled/);
});

it("resolves existing journal, course, calendar and permission URLs to their shared editable page", () => {
  for (const [alias, view] of [
    ["education-shared", "education-journal"], ["curriculum", "education-programs"], ["timetable", "education-calendar"],
    ["monthly-plan", "academic-schedule"], ["monthly-planner", "academic-schedule"], ["permissions", "settings-access"], ["signup", "account"],
  ]) expect(rolePageView(pageFromUrl("https://example.invalid/?view=" + alias))).toBe(view);
  expect(policyShowsPage(scope, "공동 교육일지 DEV")).toBe(false);
  expect(policyShowsPage(scope, "교육과정")).toBe(true);
});

it("keeps the instructor journal visible across navigation surfaces without exposing the legacy editor", () => {
  const permissions = emptyAccessPermissions();
  permissions.programs.read = permissions.documents.read = true;
  const policy: RolePageAccessSnapshot = { ...scope, role: "instructor", allowedPages: ["education-calendar", "education-journal"] };
  const teacher: AdministrationContext = {
    ...context, accountMode: "instructor", role: "instructor", pagePolicy: policy, developmentAccess: false,
    instructorId: "30000000-0000-4000-8000-000000000001", accountPermissions: permissions,
  };
  const journal = pageFromUrl("https://example.invalid/?view=education-journal");
  const legacy = pageFromUrl("https://example.invalid/?view=education-shared");
  expect(policyShowsPage(policy, journal)).toBe(true);
  expect(policyShowsPage(policy, legacy)).toBe(false);
  expect(sharedTablesForPage(policy, journal)).toEqual([]);
  expect(administrationTabs("시간표", teacher)).toMatch(/data-go="교육일지 작업실"[^>]*>교육일지<\/button>/);
  expect(administrationNavigation("안내", teacher)).toContain('<option value="교육일지 작업실">교육일지</option>');
  expect(administrationMobileNavigation("안내", teacher, [])).toContain('data-go="교육일지 작업실"');
  for (const denied of [
    { ...teacher, instructorId: null },
    { ...teacher, pagePolicy: { ...policy, blockedPages: ["education-journal"] } },
  ]) {
    expect(administrationTabs("시간표", denied)).not.toContain('data-go="교육일지 작업실"');
    expect(administrationNavigation("안내", denied)).not.toContain('value="교육일지 작업실"');
    expect(administrationMobileNavigation("안내", denied, [])).not.toContain('data-go="교육일지 작업실"');
  }
});

it("keeps only recovery routes before a new policy has been verified", () => {
  for (const page of ["내 계정", "계정 생성", "안내", "도움말", "내정보"]) expect(policyShowsPage(null, page)).toBe(true);
  expect(policyShowsPage(null, "구매·물품")).toBe(false);
  expect(policyShowsPage(scope, "관리 업무실")).toBe(false);
  const historic = { ...scope, legacyWorkspace: true };
  expect(policyShowsPage(historic, "관리 업무실")).toBe(true);
  expect(policyShowsPage(historic, "존재하지 않는 경로")).toBe(false);
  expect(policyShowsPage(historic, "구매·물품")).toBe(false);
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
  const formerOperator = {...scope, role:"operator" as const, legacyWorkspace: true, allowedPages: ["handoff", "roadmap", "finance-budgets"]};
  expect(sharedTablesForPage(formerOperator, "결정사항")).toEqual(["decisions"]);
  expect(sharedTablesForPage(formerOperator, "책임자 대시보드")).toEqual(["tasks","phases","decisions"]);
  expect(sharedTablesForPage(formerOperator, findScreen("finance-budgets")!.page)).toEqual([]);
  expect(sharedTablesForPage(formerOperator, "안내")).toEqual([]);
  expect(sharedTablesForPage(formerOperator, "내 계정")).toEqual([]);
  expect(sharedTablesForPage(formerOperator, "작업 보드")).toEqual([]);
  expect(sharedTablesForPage({...scope, legacyWorkspace: true}, "제안·검수")).toEqual([]);
});

it("opens only the current actor's explicit canonical page and does not treat role flags or other accounts as their own grants", () => {
  const page = findScreen("finance-budgets")!.page;
  const delegated = {...scope, allowedPages: ["finance-budgets"], personalPages: ["finance-budgets"]};
  expect(personallyGrantedPage(delegated, page)).toBe(true);
  expect(personallyGrantedPage(delegated, "관리 업무실")).toBe(false);
  expect(personallyGrantedPage({...delegated, allowedPages: []}, page)).toBe(false);
  const adminViewingOther = { ...delegated, personalPages: [], legacyWorkspace:true, canManage:true, assignments: [{
    userId:"30000000-0000-4000-8000-000000000003",displayName:"동료",role:"staff" as const,source:"default" as const,
    canAssign:true,canCustomize:true,accountRevision:2,eligiblePages:[],extraPages:["finance-budgets"]
  }] };
  expect(personallyGrantedPage(adminViewingOther, page)).toBe(false);
  expect(personallyGrantedPage(null, page)).toBe(false);
  expect(personallyGrantedPage(undefined, page)).toBe(false);
});

it("distinguishes role-wide page exceptions from personal assignments and stops allowing them immediately on removal", () => {
  const name = findScreen("finance-budgets")!.page;
  const role = {...scope,allowedPages:["finance-budgets"],roleExceptionPages:["finance-budgets"]};
  expect(pageAccessException(role,name)).toBe(true);
  expect(personallyGrantedPage(role,name)).toBe(false);
  expect(pageAccessException({...role,actorId:"30000000-0000-4000-8000-000000000003"},name)).toBe(true);
  expect(pageAccessException({...role, roleExceptionPages:[]},name)).toBe(false);
  expect(pageAccessException({...role, allowedPages:[]},name)).toBe(false);
  expect(pageAccessException({...role,roleExceptionPages:[],personalPages:["finance-budgets"]},name)).toBe(true);
  expect(pageAccessException(null,name)).toBe(false);
});

it("applies a role block to sidebar, mobile, direct aliases and data reads even in the presence of stale personal grants", () => {
  const blocked = {...scope, allowedPages:["education-journal","tasks"], personalPages:["education-journal"], roleExceptionPages:["tasks"],
    blockedPages:["education-journal","tasks"], legacyWorkspace:true};
  const page = pageFromUrl("https://example.invalid/?view=education-shared");
  expect(policyShowsPage(blocked,page)).toBe(false);
  expect(personallyGrantedPage(blocked,page)).toBe(false);
  expect(pageAccessException(blocked,"작업 보드")).toBe(false);
  expect(sharedTablesForPage(blocked,"작업 보드")).toEqual([]);
  const testContext = {...context, pagePolicy:blocked};
  expect(administrationVisible(findScreen("education-journal")!,testContext)).toBe(false);
  expect(administrationNavigation("안내",testContext,[page])).not.toContain('value="공동 교육일지 DEV"');
  expect(administrationNavigation("안내",testContext)).not.toContain('data-go="교육일지 작업실"');
  expect(policyShowsPage({...blocked,role:"operator",canManage:false,blockedPages:["settings-access"]},"사용자·권한")).toBe(false);
});

it("gives library staff their own address and inherits inventory visibility, blocks and grants", () => {
  const library = pageFromUrl("https://example.invalid/?view=operations-library");
  expect(library).toBe("도서관리");
  expect(rolePageView(library)).toBe("operations-inventory");
  expect(policyShowsPage(scope, library)).toBe(false);
  const granted = { ...scope, allowedPages: ["operations-inventory"], personalPages: ["operations-inventory"] };
  expect(policyShowsPage(granted, library)).toBe(true);
  expect(personallyGrantedPage(granted, library)).toBe(true);
  const staff = { ...context, pagePolicy: granted };
  expect(administrationNavigation(library, staff)).toContain('data-go="도서관리"');
  expect(administrationTabs("구매·물품", staff)).toContain('data-go="도서관리"');
  expect(administrationNavigation(library, staff, [library])).toContain('value="도서관리"');
  expect(policyShowsPage({ ...granted, blockedPages: ["operations-inventory"] }, library)).toBe(false);
  expect(new URL(pageUrl("https://example.invalid/?view=account&returnPage=operations-library", library)).search).toBe("?view=operations-library");
});

it("supports a legacy monthly-only grant without bypassing blocks on the academic calendar", () => {
  const former = {...scope, allowedPages:["monthly-planner"]};
  expect(policyShowsPage(former, "학사일정")).toBe(true);
  for (const view of ["academic-schedule","monthly-planner"]) {
    const blocked = {...former, blockedPages:[view]};
    expect(policyShowsPage(blocked, pageFromUrl("https://example.invalid/?view=monthly-plan"))).toBe(false);
  }
});
