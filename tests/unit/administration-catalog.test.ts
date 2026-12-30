import { describe, expect, it } from "vitest";
import {
  administrationRoutes,
  catalog,
  findScreen,
  groupForPage,
  groups,
  isCommonWorkGroup,
  navigationCatalog,
  navigationGroups,
} from "../../src/administration-catalog";

import { staffDutyPage, staffDutyView } from "../../src/staff-duty-access";
import { pageFromUrl, pageUrl } from "../../src/workspace-route";

describe("administration route catalogue", () => {
  it("covers the design, calendar, and foundation intake screens once with a reversible page and view mapping", () => {
    expect(catalog).toHaveLength(57);
    expect(new Set(catalog.map((screen) => screen.id)).size).toBe(57);
    expect(new Set(catalog.map((screen) => screen.page)).size).toBe(57);
    expect(new Set(catalog.map((screen) => screen.view)).size).toBe(57);
    expect(groups.flatMap((group) => group.screenIds).sort()).toEqual(catalog.map((screen) => screen.id).sort());
    for (const screen of catalog) {
      expect(administrationRoutes[screen.view]).toBe(screen.id === "EDU-09" ? "학사일정" : screen.page);
      expect(findScreen(screen.page)?.id).toBe(screen.id);
      expect(findScreen(screen.view)?.id).toBe(screen.id);
      expect(findScreen(screen.route)?.id).toBe(screen.id);
      expect(groupForPage(screen.page)?.key).toBe(screen.id === "OPS-01" ? "education" : screen.menu);
    }
  });

  it("exposes companion routes while preserving the canonical SQL policy entries and planner domains", () => {
    const duty = findScreen(staffDutyPage);
    expect(duty).toMatchObject({ id: "DUTY-01", view: staffDutyView, accessPolicy: "application" });
    const library = findScreen("도서관리");
    expect(library).toMatchObject({ id: "OPS-07", view: "operations-library", policyView: "operations-inventory" });
    const history = findScreen("업데이트 이력");
    expect(history).toMatchObject({ id: "DEV-05", view: "update-history", policyView: "handoff" });
    expect(groupForPage("업데이트 이력")?.key).toBe("development");
    expect(pageFromUrl(pageUrl("https://example.invalid/", "업데이트 이력"))).toBe("업데이트 이력");
    const preliminary = findScreen("예비수강신청");
    expect(preliminary).toMatchObject({ id: "EDU-12", policyView: "education-enrollments" });
    const materials = findScreen("교재교구신청 현황");
    expect(materials).toMatchObject({ id: "EDU-13", policyView: "education-programs" });
    const coursePlan = findScreen("수업계획서");
    expect(coursePlan).toMatchObject({ id: "EDU-14", policyView: "education-programs" });
    expect(navigationCatalog.filter(screen => !catalog.includes(screen))).toEqual([duty, preliminary, materials, coursePlan, library, history]);
    expect(groupForPage("도서관리")?.key).toBe("operations");
    expect(groups.flatMap(group => group.screenIds)).not.toContain(library!.id);
    expect(pageFromUrl(pageUrl("https://example.invalid/", "도서관리"))).toBe("도서관리");
    expect(navigationGroups.flatMap(group => group.screenIds).sort()).toEqual(navigationCatalog.map(screen => screen.id).sort());
    expect(groups.some(group => group.key === duty?.menu)).toBe(false);
    expect(groupForPage(staffDutyPage)?.key).toBe(duty?.menu);
    expect(isCommonWorkGroup(duty!.menu)).toBe(true);
    expect(administrationRoutes[staffDutyView]).toBe(staffDutyPage);
    const url = pageUrl("https://example.invalid/?view=people-staff", staffDutyPage);
    expect(pageFromUrl(url)).toBe(staffDutyPage);
    expect(new URL(url).searchParams.get("view")).toBe(staffDutyView);
    expect(administrationRoutes["people-staff"]).toBe("직원·업무분장");
  });

  it("keeps working document, account, and collaborative routes stable", () => {
    expect(administrationRoutes.account).toBe("내 계정");
    expect(administrationRoutes["academic-schedule"]).toBe("학사일정");
    expect(administrationRoutes["monthly-planner"]).toBe("학사일정");
    expect(navigationCatalog.some(s => s.view === "monthly-planner")).toBe(false);
    expect(findScreen("학사일정")?.id).toBe("EDU-08");
    expect(findScreen("월중행사표")?.id).toBe("EDU-09");
    expect(groupForPage("학사일정")?.key).toBe("education");
    expect(administrationRoutes["education-journal"]).toBe("교육일지 작업실");
    expect(administrationRoutes["education-calendar"]).toBe("시간표");
    expect(administrationRoutes["education-programs"]).toBe("교육과정");
    expect(findScreen("timetable")?.id).toBe("EDU-01");
    expect(findScreen("?view=curriculum")?.id).toBe("EDU-03");
    expect(findScreen("학사일정·시간표")?.page).toBe("시간표");
    expect(administrationRoutes.travel).toBe("출장·복무");
    expect(administrationRoutes.tasks).toBe("작업 보드");
    expect(administrationRoutes.feedback).toBe("제안·검수");
    expect(administrationRoutes.roadmap).toBe("로드맵");
    expect(administrationRoutes).not.toHaveProperty("dashboard");
    expect(administrationRoutes).not.toHaveProperty("signup");
    expect(administrationRoutes).not.toHaveProperty("education-shared");
    expect(findScreen("공동 교육일지 DEV")?.page).toBe("교육일지 작업실");
    expect(findScreen("?view=education-shared")?.page).toBe("교육일지 작업실");
    expect(groupForPage("책임자 대시보드")?.key).toBe("development");
    expect(groupForPage("프로젝트 권한 안내")?.key).toBe("development");
  });

  it("does not interpret a role description or arbitrary input as authorization or a route", () => {
    for (const value of ["constructor", "__proto__", "toString", "<script>", "원장"]) {
      expect(findScreen(value)).toBeUndefined();
      expect(groupForPage(value)).toBeUndefined();
    }
    expect(findScreen("DASH-01")?.view).toBe("dashboard-director");
    expect(findScreen("DASH-02")?.view).toBe("dashboard-staff");
    expect(findScreen("DASH-03")?.view).toBe("dashboard-instructor");
  });
});

it("separates education-team learner and instructor menus from employee HR",()=>{
 expect(navigationGroups.find(g=>g.key==="education")?.screenIds).toEqual(["EDU-01","EDU-05","EDU-06","EDU-03","EDU-04","EDU-12","EDU-14","EDU-13","EDU-10","EDU-08","EDU-11","OPS-01"]);
 expect(navigationGroups.find(g=>g.key==="operations")?.screenIds).not.toContain("OPS-01");
 expect(groups.find(g=>g.key==="education")?.screenIds).toEqual(["EDU-01","EDU-05","EDU-06","EDU-03","EDU-04","EDU-10","EDU-08","EDU-09","EDU-11"]);
 expect(administrationRoutes["education-preliminary-enrollment"]).toBe("예비수강신청");
 expect(groupForPage("교육생")?.key).toBe("learners");expect(groupForPage("상담·지원")?.key).toBe("learners");
 expect(groupForPage("강사·계약")?.key).toBe("instructors");expect(groupForPage("출강·대체")?.key).toBe("instructors");expect(groupForPage("강사비")?.key).toBe("instructors");
 expect(groups.find(g=>g.key==="hr")?.screenIds).toEqual(["HR-01","HR-04","HR-05"]);
 expect(groups.find(g=>g.key==="approval")?.screenIds.map(id=>findScreen(id)?.title)).toEqual(["기안","결재","진행","반려","완료"]);
 expect(administrationRoutes["approvals-returned"]).toBe("반려문서");expect(administrationRoutes["approvals-tracking"]).toBe("진행·반려");
});
