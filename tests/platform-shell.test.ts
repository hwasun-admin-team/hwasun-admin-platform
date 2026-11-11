import { expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { platformMenus, platformRoutes, platformScreens } from "../src/platform-screen-catalog";
import { platformAreaTabs, platformHomeView, platformNavigation, platformPageMeta, platformPlaceholder, platformRouteSearch } from "../src/platform-shell";

it("keeps fifty design identities and unique view routes without replacing current feature page labels", () => {
  expect(platformScreens).toHaveLength(50);
  expect(new Set(platformScreens.map(screen => screen.id)).size).toBe(50);
  expect(new Set(platformScreens.map(screen => screen.route)).size).toBe(50);
  for (const screen of platformScreens) {
    expect(screen.route).toMatch(/^\?view=[a-z-]+$/);
    expect(platformMenus.some(menu => menu.key === screen.menu)).toBe(true);
    expect(platformRoutes[screen.route.slice(6)]).toBe(screen.page);
  }
  expect(platformRoutes["education-journal"]).toBe("교육일지 작업실");
  expect(platformRoutes["education-calendar"]).toBe("시간표");
  expect(platformRoutes["education-programs"]).toBe("교육과정");
  expect(platformRoutes.account).toBe("내 계정");
  expect(platformRoutes.profile).toBe("내 계정");
  expect(platformRoutes["settings-access"]).toBe("프로젝트 권한 안내");
  expect(platformRoutes.travel).toBe("출장·복무");
  expect(platformRoutes.dashboard).toBeUndefined();
});

it("leaves implemented adapters to their existing controllers and describes planned pages honestly", () => {
  for (const page of ["교육일지 작업실", "교육과정", "시간표", "내 계정", "작업 보드", "로드맵", "제안·검수", "프로젝트 권한 안내"]) {
    expect(platformPlaceholder(page)).toBeUndefined();
  }
  for (const screen of platformScreens.filter(screen => screen.status === "planned")) {
    const html = platformPlaceholder(screen.page)!;
    expect(html).toContain(`data-platform-screen="${screen.id}"`);
    expect(html).toContain("현재 이 화면에서는 업무 자료를 조회하거나 저장하지 않습니다");
    expect(html).not.toMatch(/<form|type="submit"|data-demo=|data-role=|저장 완료|승인 완료/);
  }
  expect(platformPlaceholder("<script>unknown</script>")).toBeUndefined();
  expect(platformPageMeta("unknown")).toBeUndefined();
});

it("preserves mobile navigation hooks and places actual legacy practice behind clear development labels", () => {
  const navigation = platformNavigation("교육일지 작업실");
  expect(navigation).toContain('class="workspace-sidebar platform-sidebar"');
  expect(navigation).toContain('aria-label="실무 업무 메뉴"');
  expect(navigation).toContain('id="workspace-route"');
  expect(navigation).toContain('id="workspace-go"');
  expect(navigation).toContain('data-go="교육일지 작업실"');
  expect(navigation).toContain('<option value="교육일지 작업실" selected>');
  expect(navigation).not.toMatch(/data-role=|role-switch|name="role"/);
  const tabs = platformAreaTabs("예산 작업실");
  expect(tabs).toContain('aria-label="개발 검토·브라우저 연습"');
  expect(tabs).toContain('data-go="예산 작업실"');
  expect(tabs).toContain("예산 연습");
  expect(platformPageMeta("책임자 대시보드")?.menu).toBe("development");
  expect(platformPageMeta("내 계정")?.menuTitle).toBe("개인 계정");
});

it("shows actual entry points and account state without operational samples or a client authority switch", () => {
  const visitor = platformHomeView({ authenticated: false, connected: false });
  const pending = platformHomeView({ authenticated: true, connected: false });
  const connected = platformHomeView({ authenticated: true, connected: true });
  expect(visitor).toContain("방문자");
  expect(visitor).toContain("로그인·참여 확인");
  expect(pending).toContain("프로젝트 확인 필요");
  expect(connected).toContain("프로젝트 연결됨");
  expect(connected).toContain("계정·프로젝트");
  for (const html of [visitor, pending, connected]) {
    expect(html).toContain('data-go="교육일지 작업실"');
    expect(html).toContain('data-go="교육과정"');
    expect(html).toContain('data-go="시간표"');
    expect(html).toContain('data-task-queue="unfinished">미완료 작업</button>');
    expect(html).toContain("브라우저 저장");
    expect(html).not.toMatch(/\d{4}년|\d+건|\d+명|\d+원|data-role=|data-demo=|role-switch|<input[^>]*password/);
  }
});

it("escapes design-supplied text and identifiers before putting them in page markup", () => {
  const screen = platformScreens.find(screen => screen.id === "EDU-05")!;
  const previous = { title: screen.title, purpose: screen.purpose };
  try {
    screen.title = '<img src=x onerror="bad()">';
    screen.purpose = '"</p><script>bad()</script>';
    const html = platformPlaceholder(screen.page)!;
    expect(html).toContain("&lt;img src=x onerror=&quot;bad()&quot;&gt;");
    expect(html).toContain("&lt;script&gt;bad()&lt;/script&gt;");
    expect(html).not.toContain("<img");
    expect(html).not.toContain("<script>");
    expect(platformAreaTabs(screen.page)).not.toContain("<img");
    expect(platformNavigation(screen.page)).not.toContain("<img");
  } finally { Object.assign(screen, previous); }
});

it("scopes every visual rule to the platform frame and leaves document controls to their existing styles", () => {
  const css = readFileSync(new URL("../src/platform-shell.css", import.meta.url), "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
  const selectors = [...css.matchAll(/([^{}]+)\{/g)].map(match => match[1].trim()).filter(value => !value.startsWith("@"));
  expect(selectors.length).toBeGreaterThan(50);
  for (const rule of selectors) for (const selector of rule.split(",")) expect(selector.trim()).toMatch(/^#app\.platform-shell(?:\s|>|$)/);
  expect(css).not.toContain(".document-open");
  expect(css).not.toContain("iframe");
  expect(css).not.toMatch(/#app\.platform-shell\s+(?:button|table|input|\.primary)(?:\s|[{:])/);
  expect(css).toContain("@media print");
});

it("offers deduplicated screen-name navigation without exposing a record search or accepting markup", () => {
  const html = platformRouteSearch({ pages: ["안내", "교육일지 작업실", "교육일지 작업실", '<img src=x onerror="bad()">'], page: '\"><script>bad()</script>' });
  expect(html).toContain('id="platform-route-form"');
  expect(html).toContain('id="platform-page-search" name="page" type="search" list="platform-page-options"');
  expect(html).toContain('<label for="platform-page-search">업무 화면 찾기</label>');
  expect(html).toContain('<button type="submit">선택한 화면으로 이동</button>');
  expect(html.match(/<option value="교육일지 작업실">/g)).toHaveLength(1);
  expect(html).toContain('&lt;img src=x onerror=&quot;bad()&quot;&gt;');
  expect(html).toContain('&quot;&gt;&lt;script&gt;bad()&lt;/script&gt;');
  expect(html).not.toMatch(/<img|<script>|교육생 검색|문서 검색|통합 자료 검색/);
});
