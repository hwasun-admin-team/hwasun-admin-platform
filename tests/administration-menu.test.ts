import { describe, expect, it } from "vitest";
import { findScreen, navigationCatalog, navigationGroups } from "../src/administration-catalog";
import { menuChoices, menuSections } from "../src/administration-menu";
import { administrationMobileNavigation, administrationNavigation, administrationTabs, type AdministrationContext } from "../src/administration-shell";
import type { RolePageAccessSnapshot } from "../src/role-page-access-types";

const director: AdministrationContext = {
  role: "director", verified: true, staffFocus: "education", developmentAccess: true,
};
function restricted(allowedPages: string[], blockedPages: string[] = []): AdministrationContext {
  const pagePolicy: RolePageAccessSnapshot = {
    contractVersion: "role-page-5", actorId: "10000000-0000-4000-8000-000000000001",
    projectId: "20000000-0000-4000-8000-000000000001", role: "operator", canManage: false,
    legacyWorkspace: false, personalPages: blockedPages, roleExceptionPages: [], revision: 1,
    mandatoryPages: ["home", "account", "profile", "help"], allowedPages, blockedPages,
  };
  return { ...director, pagePolicy };
}

const destinations = (nav: string) => Array.from(nav.matchAll(/data-go="([^"]+)"/g), match => match[1]);
const section = (nav: string, parent: string) => nav.split(`aria-label="${parent} 하위 메뉴"`)[1]?.split(/<button type="button" class="admin-nav-item|<\/nav>/)[0] ?? "";

describe("업무홈 메뉴 표시 순서", () => {
  for (const [label, pages] of [
    ["기관운영", ["회의 관리", "월중계획·행사", "급간식", "구매·물품", "도서관리", "시설·안전", "자원봉사"]],
    ["문서·자료", ["기초자료 연결", "문서양식", "공유자료", "공문수발", "문서기록"]],
    ["평가·성과", ["교육실적", "만족도·모니터링", "평가증빙", "제출보고서"]],
    ["개발·개선", ["제안·검수", "로드맵", "작업 보드", "인수인계·변경이력"]],
    ["설정", ["사용자·권한", "기관·조직", "결재·문서정책", "감사·복구"]],
  ] as const) {
    it(label + "의 첫 화면, 하위 메뉴, 탭, 모바일 선택 목록이 같은 순서를 쓴다", () => {
      const nav = administrationNavigation(pages[0], director);
      const items = section(nav, label);
      expect(destinations(nav.split(`aria-label="${label} 하위 메뉴"`)[0]).at(-1)).toBe(pages[0]);
      expect(destinations(items)).toEqual(pages);
      expect(items.match(/aria-current="page"/g)).toHaveLength(1);
      expect(destinations(administrationTabs(pages[0], director))).toEqual(pages);
      const options = administrationMobileNavigation(pages[0], director, []);
      const shown = Array.from(options.matchAll(/<option value="([^"]+)"/g), m => m[1]);
      expect(shown.filter(item => (pages as readonly string[]).includes(item))).toEqual(pages);
      if (label === "기관운영") expect(items.match(/>급간식</g)).toHaveLength(1);
    });
  }

  it("첫 화면이 차단되면 허용된 첫 업무로 연결하고 빈 묶음이나 차단된 이름을 표시하지 않는다", () => {
    const context = restricted(["feedback", "roadmap", "settings-basics", "settings-access"], ["feedback", "settings-access"]);
    for (const [page, title] of [["로드맵", "개발·개선"], ["기관·조직", "설정"]]) {
      const nav = administrationNavigation(page, context);
      expect(destinations(section(nav, title))).toEqual([page]);
      expect(destinations(nav.split(`aria-label="${title} 하위 메뉴"`)[0]).at(-1)).toBe(page);
      for (const html of [nav, administrationTabs(page, context), administrationMobileNavigation(page, context, [])])
        expect(html).not.toMatch(/직원 의견|제안·오류|제안·검수|사용자·기관|사용자·권한|인계·업데이트|정책·감사/);
    }
  });

  it("월별 보기는 학사일정 안에 유지하고 단독 권한과 기존 주소도 보전한다", () => {
    const alone = restricted(["monthly-planner"]);
    const both = restricted(["academic-schedule", "monthly-planner"]);
    expect(destinations(section(administrationNavigation("월중행사표", alone), "교육운영"))).toEqual(["월중행사표"]);
    const menu = section(administrationNavigation("월중행사표", both), "교육운영");
    expect(destinations(menu)).toEqual(["학사일정"]);
    expect(menu).toContain('data-go="학사일정" aria-current="page"');
    expect(destinations(administrationTabs("학사일정", both))).toEqual(["학사일정", "월중행사표"]);
  });

  it("정책 목록은 변경하지 않고, 추가된 허용 화면도 빠지거나 중복되지 않는다", () => {
    const before = JSON.stringify(navigationGroups);
    const available = navigationCatalog.map(screen => screen.id);
    expect(menuChoices([...navigationCatalog]).map(screen => screen.id).sort()).toEqual([...available].sort());
    expect(JSON.stringify(navigationGroups)).toBe(before);
    const current = findScreen("DEV-04")!;
    expect(menuSections("development", [current])).toEqual([{title: "", screens: [current]}]);
    const update = { ...current, id: "DEV-05", title: "업데이트 이력" };
    const other = { ...current, id: "DEV-extra" };
    const visible = [other, update, current];
    expect(menuSections("development", visible).flatMap(item => item.screens)).toEqual([current, update, other]);
    expect(visible).toEqual([other, update, current]);
  });
});
