import { expect, it, vi } from "vitest";
import { findScreen } from "../src/administration-catalog";
import { administrationNavigation, administrationTabs, administrationVisible, type AdministrationContext } from "../src/administration-shell";
import { personalSettingsPage } from "../src/personal-page-scope";
import { type RolePageAccessSnapshot } from "../src/role-page-access-types";
import { MeetingWorkspace } from "../src/meeting-workspace";
import type { MeetingConnection } from "../src/meeting-storage";
import { EvaluationWorkspace } from "../src/evaluation-workspace";
import { accessRouteAllowed, categoryForPage } from "../src/account-routing";
import { emptyAccessPermissions } from "../src/account-access-model";
import { buildAccessPresetPermissions } from "../src/account-access-presets";
import type { AccessProject } from "../src/account-access-types";
const base = (mode: "staff" | "instructor" = "staff"): AccessProject => ({ id: "97000000-0000-4000-8000-000000000001", label: "합성 기관", code: "synthetic", canManage: false, mode, permissions: emptyAccessPermissions(), accountRevision: 1, instructorId: mode === "instructor" ? "97000000-0000-4000-8000-000000000002" : null });
it("maps sidebar destinations to the actual data permission categories", () => {
  expect(categoryForPage("교육과정")).toBe("programs"); expect(categoryForPage("시간표")).toBe("programs");
  expect(categoryForPage("강사·계약")).toBe("instructors"); expect(categoryForPage("기초자료 연결")).toBe("documents");
  expect(categoryForPage("도서관리")).toBe("inventory");
  expect(categoryForPage("사용자·권한")).toBeNull();
});
it("lets staff open only granted categories and their own dashboard", () => {
  const scope = base(); scope.permissions.learners.read = true;
  expect(accessRouteAllowed(scope, "교육생")).toBe(true); expect(accessRouteAllowed(scope, "교육과정")).toBe(false);
  expect(accessRouteAllowed(scope, "직원 대시보드")).toBe(true); expect(accessRouteAllowed(scope, "기관·기준정보")).toBe(false);
  expect(accessRouteAllowed(scope, "사용자·권한")).toBe(false);
});
it("opens the inventory navigation for a receiver only if the verified role permits it", () => {
  const scope = base();
  scope.permissions.inventory.receive = true;
  expect(accessRouteAllowed(scope, "구매·물품")).toBe(true);
  expect(accessRouteAllowed(scope, "구매·물품", true)).toBe(false);
  expect(accessRouteAllowed(scope, "도서관리")).toBe(false);
  expect(accessRouteAllowed({ ...scope, mode: "instructor" }, "구매·물품")).toBe(false);
  const page = "operations-inventory";
  const policy: RolePageAccessSnapshot = {
    contractVersion: "role-page-5", projectId: scope.id, actorId: "97000000-0000-4000-8000-000000000003",
    role: "education", canManage: false, legacyWorkspace: false, revision: 1,
    allowedPages: [page], mandatoryPages: ["home", "account", "profile", "help"],
    blockedPages: [], roleExceptionPages: [], personalPages: [page],
  };
  const context: AdministrationContext = {
    role: "staff", staffFocus: "education", verified: true, developmentAccess: false,
    pagePolicy: policy, accountMode: "staff", accountPermissions: scope.permissions,
  };
  expect(administrationVisible(findScreen("구매·물품")!, context)).toBe(true);
  expect(administrationVisible(findScreen("도서관리")!, context)).toBe(false);
  expect(administrationVisible(findScreen("구매·물품")!, {
    ...context, pagePolicy: { ...policy, allowedPages: [], blockedPages: [page], personalPages: [] },
  })).toBe(false);
});
it("limits teachers to the dedicated assigned-program and document views", () => {
  const scope = base("instructor"); scope.permissions.programs.read = scope.permissions.enrollments.read = scope.permissions.documents.read = true;
  expect(accessRouteAllowed(scope, "외부강사 대시보드")).toBe(true); expect(accessRouteAllowed(scope, "교육과정")).toBe(true);
  expect(accessRouteAllowed(scope, "교육생")).toBe(false); expect(accessRouteAllowed(scope, "구매·물품")).toBe(false);
  expect(accessRouteAllowed(scope, "기초자료 연결")).toBe(true);
});
it("requires a linked teacher, program and document reads for journals without granting general file access", () => {
  const scope = { ...base("instructor"), permissions: buildAccessPresetPermissions("instructor", "instructor") };
  const journal = "교육일지 작업실";
  expect(accessRouteAllowed(scope, journal)).toBe(true);
  expect(scope.permissions.documents.write).toBe(false);
  expect(accessRouteAllowed(scope, "공동 교육일지 DEV")).toBe(false);
  expect(accessRouteAllowed(scope, "공유자료")).toBe(false);
  expect(accessRouteAllowed({ ...scope, instructorId: null }, journal)).toBe(false);
  expect(accessRouteAllowed(scope, journal, true)).toBe(false);
  for (const category of ["programs", "documents"] as const) {
    const denied = structuredClone(scope);
    denied.permissions[category].read = false;
    expect(accessRouteAllowed(denied, journal)).toBe(false);
  }
  const staff = base();
  staff.permissions.documents.read = true;
  expect(accessRouteAllowed(staff, journal)).toBe(false);
  staff.permissions.programs.read = true;
  expect(accessRouteAllowed(staff, journal)).toBe(false);
  staff.permissions.programs.write = true;
  expect(accessRouteAllowed(staff, journal)).toBe(true);
  expect(accessRouteAllowed(staff, journal, true)).toBe(false);
});
it("keeps unsupported or unapproved areas closed even if a presentation role changes", () => {
  const scope = base(); expect(accessRouteAllowed(scope, "교육과정")).toBe(false); expect(accessRouteAllowed(scope, "출결")).toBe(false);
  scope.permissions.programs.read = true; expect(accessRouteAllowed(scope, "출결")).toBe(false);
  expect(accessRouteAllowed(scope, "내 계정")).toBe(true);
});

it("keeps selected shared-work pages within the account's role and category on desktop, mobile and direct routes", () => {
  const staff = base(), instructor = base("instructor");
  const page = "공유자료", screen = findScreen(page)!;
  for (const name of ["회의 관리", "공유자료", "만족도·모니터링"]) {
    expect(categoryForPage(name)).toBe("documents");
    expect(accessRouteAllowed(staff, name)).toBe(false);
  }
  staff.permissions.documents.read = instructor.permissions.documents.read = true;
  expect(accessRouteAllowed(staff, page)).toBe(true);
  expect(accessRouteAllowed(instructor, page)).toBe(false);
  expect(accessRouteAllowed(staff, page, true)).toBe(false);
  const context: AdministrationContext = {
    role:"staff", staffFocus:"education", verified:true, developmentAccess:false, accountMode:"staff", accountPermissions:staff.permissions,
    pagePolicy:{contractVersion:"role-page-5", blockedPages:[], roleExceptionPages:[], personalPages:[], projectId:staff.id, actorId:"97000000-0000-4000-8000-000000000003",
      role:"staff", canManage:false, legacyWorkspace:false, revision:1, allowedPages:[screen.view], mandatoryPages:["home", "account", "profile", "help"]},
  };
  expect(administrationNavigation(page, context)).toContain("공통 업무");
  expect(administrationNavigation(page, context)).toContain('data-go="공유자료"');
  expect(administrationNavigation(page, context)).toContain('<option value="공유자료"');
  expect(administrationVisible(findScreen("회의 관리")!,context)).toBe(false);
  expect(administrationVisible(screen,{...context, approvedVolunteer:true})).toBe(false);
  staff.permissions.documents.read = false;
  expect(administrationVisible(screen,context)).toBe(false);
  expect(administrationNavigation(page,context)).not.toContain("공통 업무");
});
it("provides read-only meeting and evaluation views without opening editors or external admin links", () => {
  vi.stubGlobal("window",{addEventListener: vi.fn()});
  try {
    const meeting = new MeetingWorkspace(() => "fixture");
    expect(meeting.view(true)).toContain("조회 전용");
    expect(meeting.view(true)).not.toContain('id="meeting-workspace"');
    const evaluation = new EvaluationWorkspace(() => ({key:"fixture", programs:null, engagement:null}));
    const view = evaluation.view(true);
    expect(view).toContain("원본 문항");
    expect(view).not.toContain("docs.google.com");
    expect(view).not.toContain('id="evaluation-workspace"');
    expect(evaluation.view()).toContain('id="evaluation-workspace"');
  } finally { vi.unstubAllGlobals(); }
});

it("exposes the archive workspace to a document reader and keeps a page-only grant in the local summary", () => {
  vi.stubGlobal("window", { addEventListener: vi.fn() });
  try {
    const getConnection = vi.fn(() => ({
      client: {} as MeetingConnection["client"], userId: "reader", projectId: "fixture", canWrite: false,
    }));
    const meeting = new MeetingWorkspace(() => "fixture", getConnection);
    const summary = meeting.view("page-only");
    expect(summary).toContain("조회 전용");
    expect(summary).not.toContain('id="meeting-workspace"');
    expect(getConnection).not.toHaveBeenCalled();
    expect(meeting.view(true)).toContain('id="meeting-workspace"');
  } finally { vi.unstubAllGlobals(); }
});

it("opens an extra dashboard and permission page while preserving the original data and admin boundaries", () => {
  const project = base("instructor"), manager = findScreen("settings-access")!, director = findScreen("dashboard-director")!;
  const policy: RolePageAccessSnapshot = {
    contractVersion:"role-page-5", projectId:project.id, actorId:"97000000-0000-4000-8000-000000000010",
    role:"instructor", canManage:false, legacyWorkspace:false, revision:4,
    mandatoryPages:["home","account","profile","help"], allowedPages:["dashboard-instructor",director.view,manager.view], blockedPages:[], roleExceptionPages:[], personalPages:[director.view,manager.view],
  };
  const context: AdministrationContext = {role:"instructor", staffFocus:"education", accountMode:"instructor",
    accountPermissions:project.permissions, verified:true, developmentAccess:false, pagePolicy:policy};
  expect(accessRouteAllowed(project,manager.page)).toBe(false);
  expect(administrationVisible(manager,context)).toBe(true);
  expect(administrationVisible(director,context)).toBe(true);
  expect(administrationNavigation(manager.page,context)).toContain('data-go="사용자·권한"');
  expect(administrationTabs(director.page,context)).toContain('data-go="원장 대시보드"');
  expect(administrationNavigation(manager.page,context)).toContain('<option value="원장 대시보드"');
  expect(personalSettingsPage(manager,policy,"<기관>")).toContain('&lt;기관&gt;');
  expect(personalSettingsPage(manager,policy,"기관")).toContain('data-personal-view="settings-access"');
  expect(personalSettingsPage(manager,policy,"기관")).not.toContain('id="role-page-access-workspace"');
  const fromRole: RolePageAccessSnapshot = {...policy,roleExceptionPages:[manager.view],personalPages:[director.view]};
  expect(administrationVisible(manager,{...context,pagePolicy:fromRole})).toBe(true);
  expect(administrationNavigation(manager.page,{...context,pagePolicy:fromRole})).toContain('data-go="사용자·권한"');
  const ownAccess = personalSettingsPage(manager,fromRole,"기관");
  expect(ownAccess).toContain('data-personal-view="settings-access" data-page-source="role"');
  expect(ownAccess).toContain('data-personal-view="dashboard-director" data-page-source="personal"');
  expect(ownAccess).toContain('data-personal-view="dashboard-instructor" data-page-source="base"');
  expect(administrationVisible(manager,{...context,pagePolicy:{...fromRole,allowedPages:[]}})).toBe(false);
  expect(administrationVisible(manager,{...context,pagePolicy:{...policy,personalPages:[]}})).toBe(false);
  expect(administrationVisible(manager,{...context,pagePolicy:{...policy,allowedPages:[]}})).toBe(false);
});
