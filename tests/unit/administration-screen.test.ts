import { expect, it } from "vitest";
import { catalog } from "../../src/administration-catalog";
import { staffDutyPage } from "../../src/staff-duty-access";
import { administrationScreen } from "../../src/administration-screen";

it("leaves existing document, auth, collaboration, and dashboard controllers intact", () => {
  for (const page of [
    "내 계정", "계정 생성", "시간표", "교육과정", "timetable", "curriculum",
    "학사일정·시간표", "교육일지 작업실", "공동 교육일지 DEV", "education-shared", "급간식 기록", "예비수강신청",
    "로드맵", "작업 보드", "제안·검수", "책임자 대시보드",
    "원장 대시보드", "직원 대시보드", "외부강사 대시보드", "unknown",
  ]) expect(administrationScreen(page)).toBeNull();
});

it("does not render the internally gated app through the generic prepared page", () => {
  expect(administrationScreen(staffDutyPage)).toBeNull();
  expect(administrationScreen(staffDutyPage, "개별 부여")).toBeNull();
});

it("prepared pages expose no invented records, totals or successful write actions", () => {
  for (const screen of catalog) {
    const html = administrationScreen(screen.page);
    if (html === null) continue;
    expect(html).toContain("업무 자료 연결 전");
    expect(html).toContain("조회 전");
    expect(html).not.toContain("0건");
    expect(html).not.toContain("저장했습니다");
    expect(html).not.toContain("승인했습니다");
    expect(html).not.toContain("<form");
    expect(html).toContain('class="admin-button is-primary" disabled');
    expect(html.match(/<th scope="col">/g)).toHaveLength(screen.columns.length);
    expect(html).toContain(`colspan="${screen.columns.length}"`);
    expect(html).toContain('role="tabpanel"');
    expect(html).toContain('aria-selected="true"');
    expect(html).toContain('data-admin-clear');
  }
});

it("calls out exercises instead of advertising them as working approval or accounting", () => {
  const approval = administrationScreen("기안하기")!;
  expect(approval).toContain('data-go="교육일지 작업실"');
  expect(approval).toContain('data-go="전자결재 체험"');
  expect(approval).toContain("가상자료로 살펴보는 연습이며 실제 결재가 아닙니다");
  const budget = administrationScreen("예산현황")!;
  expect(budget).toContain('data-go="예산 작업실"');
  expect(budget).toContain("가상 예산·품의 연습");
  const permissions = administrationScreen("사용자·권한")!;
  expect(permissions).toContain('data-go="내 계정"');
  expect(permissions).toContain("기관 업무 권한과 별도인 공동개발 참여 안내");
});

it("links handoff content to the real development records and keeps their meaning separate", () => {
  const html = administrationScreen("인수인계·변경이력")!;
  expect(html).toContain('data-go="사업 설계 · start.md"');
  expect(html).toContain('data-go="결정사항"');
  expect(html).toContain('data-go="책임자 대시보드"');
  expect(html).toContain("기관 업무와 구분된 개발 작업·검수 현황");
});
