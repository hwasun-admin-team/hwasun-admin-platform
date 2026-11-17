import { describe, expect, it } from "vitest";
import {
  administrationRoutes,
  catalog,
  findScreen,
  groupForPage,
  groups,
} from "../../src/administration-catalog";

describe("administration route catalogue", () => {
  it("covers the design, calendar, and foundation intake screens once with a reversible page and view mapping", () => {
    expect(catalog).toHaveLength(57);
    expect(new Set(catalog.map((screen) => screen.id)).size).toBe(57);
    expect(new Set(catalog.map((screen) => screen.page)).size).toBe(57);
    expect(new Set(catalog.map((screen) => screen.view)).size).toBe(57);
    expect(groups.flatMap((group) => group.screenIds).sort()).toEqual(catalog.map((screen) => screen.id).sort());
    for (const screen of catalog) {
      expect(administrationRoutes[screen.view]).toBe(screen.page);
      expect(findScreen(screen.page)?.id).toBe(screen.id);
      expect(findScreen(screen.view)?.id).toBe(screen.id);
      expect(findScreen(screen.route)?.id).toBe(screen.id);
      expect(groupForPage(screen.page)?.key).toBe(screen.menu);
    }
  });

  it("keeps working document, account, and collaborative routes stable", () => {
    expect(administrationRoutes.account).toBe("내 계정");
    expect(administrationRoutes["academic-schedule"]).toBe("학사일정");
    expect(administrationRoutes["monthly-planner"]).toBe("월중행사표");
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
 expect(groups.find(g=>g.key==="education")?.screenIds).toEqual(["EDU-08","EDU-09","EDU-01","EDU-05","EDU-03","EDU-04","EDU-06","EDU-10","EDU-11"]);
 expect(groupForPage("교육생")?.key).toBe("learners");expect(groupForPage("상담·지원")?.key).toBe("learners");
 expect(groupForPage("강사·계약")?.key).toBe("instructors");expect(groupForPage("출강·대체")?.key).toBe("instructors");expect(groupForPage("강사비")?.key).toBe("instructors");
 expect(groups.find(g=>g.key==="hr")?.screenIds).toEqual(["HR-01","HR-04","HR-05"]);
 expect(groups.find(g=>g.key==="approval")?.screenIds.map(id=>findScreen(id)?.title)).toEqual(["기안","결재","진행","반려","완료"]);
 expect(administrationRoutes["approvals-returned"]).toBe("반려문서");expect(administrationRoutes["approvals-tracking"]).toBe("진행·반려");
});
