import { expect, it } from "vitest";
import { administrationDashboard } from "../../src/administration-home";

it("role homes keep the timetable reachable and omit the duplicate development queue", () => {
  for (const role of ["director", "staff", "instructor"] as const) {
    const html = administrationDashboard(role, { preview: true, connected: false, authenticated: false });
    expect(html).toContain('data-go="시간표"');
    expect(html).not.toContain('data-go="학사일정·시간표"');
    expect(html).not.toContain('data-task-queue="unfinished"');

    if (role === "director") {
      expect(html.indexOf('id="admin-director-actions"')).toBeLessThan(html.indexOf('id="admin-today-lessons"'));
      expect(html).toContain('data-director-attendance');
      expect(html).toContain('data-director-leave');
    } else {
      expect(html.match(/admin-metric-value[^>]*>—</g)).toHaveLength(4);
    }
    expect(html).not.toMatch(/미완료 개발 작업\s*·\s*\d/);
  }
  const pending = administrationDashboard("staff", { preview: true, connected: false, authenticated: true });
  expect(pending).not.toContain('data-task-queue="unfinished"');
});

it("instructor preparation distinguishes local plans and project documents from assigned classes", () => {
  const html = administrationDashboard("instructor", { preview: false, connected: true, authenticated: true });
  expect(html).toContain("시간표·교육과정 계획은 이 브라우저에 저장됩니다");
  expect(html).toContain("공동 문서는 현재 프로젝트 권한으로 확인");
  expect(html).toContain("수업별 자료·명단 연결은 준비 중");
});
