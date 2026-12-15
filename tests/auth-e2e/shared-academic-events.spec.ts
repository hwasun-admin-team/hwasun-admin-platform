import { expect, test, type Page } from "@playwright/test";
import { seoulToday } from "../../src/directory-presentation";
import { eventMonth, upcomingPeriod } from "../../src/shared-academic-events";
import { loginAccessActor, accessFixtureIds as ids } from "../account-access-route-fixture";
import { rolePageRouteService } from "../role-page-route-fixture";
import { goTo, revealAccount } from "../ui-navigation";

const rpc = "**/rest/v1/rpc/portal_institution_calendar_read_v1";
const today = seoulToday();
const next = eventMonth(today, 1);
const sample = (n: number, title: string, day = today) => ({
  id: "98000000-0000-4000-8000-" + String(n).padStart(12, "0"),
  source: "academic", kind: "event", revision: 1, start: day, end: day, title,
});
const items = [
  sample(1, "가족 초청 수업"), sample(2, "배움 성과 발표회", next.from),
  { ...sample(3, "개인 초안"), source: "draft" }, { ...sample(4, "복무 내용"), source: "service" },
  { ...sample(5, "휴일 행사"), kind: "holiday" },
];
const response = (actorId: string, events = items) => ({
  projectId: ids.project, actorId, canManage: actorId === ids.operator, events,
});

async function synthetic(page: Page, blocked = false) {
  await page.context().route("**/*", route => ["127.0.0.1", "localhost"].includes(new URL(route.request().url()).hostname)
    ? route.continue() : route.abort());
  const service = rolePageRouteService("education");
  if (blocked) service.blockedPages.set("education", ["common-staff-duties"]);
  return service.attach(page);
}

test("직원 업무홈은 현재 기관 공유 행사만 표시하고 좁은 화면에서도 원문을 읽을 수 있다", async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 780 });
  await synthetic(page);
  const reads: unknown[] = [];
  const long = "종이로 만드는 그림책 " + "연속제목".repeat(24);
  await page.route(rpc, route => {
    reads.push(route.request().postDataJSON());
    return route.fulfill({ json: response(ids.staff, [...items, sample(6, long), sample(7, "<b>지역 행사</b>", next.to)]) });
  });
  await loginAccessActor(page, "staff");
  reads.length = 0;
  await goTo(page, "직원 대시보드");
  const card = page.locator(".shared-agenda");
  await expect(card.getByRole("heading", { name: "다가오는 행사" })).toBeVisible();
  await expect(card.getByText("배움 성과 발표회", { exact: true })).toBeVisible();
  await expect(card).not.toContainText(/복무 내용|개인 초안|휴일 행사/);
  await expect(card.getByRole("button", { name: "월별 보기" })).toHaveCount(0);
  expect(reads).toEqual([{ p_project_id: ids.project, p_expected_actor_id: ids.staff, p_from: today, p_to: upcomingPeriod(today).to }]);
  const more = card.locator("summary");
  await expect(more).toHaveText("행사 1건 더 보기", { useInnerText: true });
  await more.focus();
  await page.keyboard.press("Enter");
  await expect(card.getByText("<b>지역 행사</b>", { exact: true })).toBeVisible();
  await expect(card.locator("b")).toHaveCount(0);
  await expect(more).toHaveText("나머지 행사 접기", { useInnerText: true });
  for (const width of [320, 360, 390]) {
    await page.setViewportSize({ width, height: 710 });
    await expect(card.getByText(long)).toBeVisible();
    expect(await card.evaluate(root => root.scrollWidth - root.clientWidth)).toBeLessThanOrEqual(1);
    expect((await more.boundingBox())?.height).toBeGreaterThanOrEqual(44);
  }
  await revealAccount(page);
  await page.locator("#logout").click();
  await expect(page.getByLabel("이메일", { exact: true })).toBeEnabled();
  await expect(page.locator("body")).not.toContainText("배움 성과 발표회");
});

test("원장은 월별 보기에서 기간을 바꾸고, 조회 실패와 실제 빈 결과를 구분한다", async ({ page }) => {
  await page.setViewportSize({ width: 1366, height: 768 });
  await synthetic(page);
  let fail = false, empty = false;
  await page.route(rpc, route => {
    if (fail) return route.fulfill({ status: 403, json: { code: "42501", message: "synthetic" } });
    return route.fulfill({ json: response(ids.operator, empty ? [] : items) });
  });
  await loginAccessActor(page, "operator");
  await goTo(page, "원장 대시보드");
  const card = page.locator(".shared-agenda");
  await expect(card).toContainText("가족 초청 수업");
  await expect(card.getByText("학사일정에서 교육원에 공유한 행사")).toBeVisible();
  await card.getByRole("button", { name: "월별 보기" }).click();
  await expect(page.locator('[data-shared-agenda="month"]')).toBeVisible();
  await expect(card).toContainText("가족 초청 수업");
  await expect(card).not.toContainText("배움 성과 발표회");
  const nextMonth = card.getByRole("button", { name: "다음 달" });
  await nextMonth.focus();
  await page.keyboard.press("Enter");
  await expect(card).toContainText("배움 성과 발표회");
  await expect(nextMonth).toBeFocused();
  await expect(card).not.toContainText("가족 초청 수업");
  fail = true;
  const refresh = card.getByRole("button", { name: "공유 행사 새로고침" });
  await refresh.click();
  await expect(card.getByRole("alert")).toBeVisible();
  await expect(card).not.toContainText(/이 기간에 공유된 행사가 없습니다|배움 성과 발표회/);
  fail = false; empty = true;
  await refresh.click();
  await expect(card).toContainText("이 기간에 공유된 행사가 없습니다");
  empty = false;
  await refresh.click();
  await expect(card).toContainText("배움 성과 발표회");
  await goTo(page, "학사일정");
  await expect(page.locator("#admin-sidebar [data-go='월중행사표']")).toHaveCount(0);
  await page.locator(".admin-tabs [data-go='월중행사표']").click();
  await expect(page.locator("#academic-schedule [data-action=print]")).toBeVisible();
});

test("새해 첫날 업무홈에서 새로고침하면 오늘부터 다음 달 말까지 다시 읽는다", async ({ page }) => {
  // Use the same UTC day on both sides of midnight in Seoul.
  await page.clock.setFixedTime(new Date("2026-12-31T14:58:00Z"));
  await page.setViewportSize({ width: 360, height: 780 });
  await synthetic(page);
  const periods: string[][] = [];
  const events = [
    sample(11, "송년 전시", "2026-12-31"), sample(12, "새해 인사", "2027-01-01"),
    sample(13, "다음 달 작품전", "2027-02-28"),
  ];
  await page.route(rpc, route => {
    const { p_from, p_to } = route.request().postDataJSON();
    periods.push([p_from, p_to]);
    return route.fulfill({ json: response(ids.staff, events.filter(e => e.start >= p_from && e.end <= p_to)) });
  });
  await loginAccessActor(page, "staff");
  await goTo(page, "직원 대시보드");
  const card = page.locator(".shared-agenda");
  await expect(card).toContainText("송년 전시");
  await expect(card).not.toContainText("다음 달 작품전");
  expect(periods.at(-1)).toEqual(["2026-12-31", "2027-01-31"]);
  periods.length = 0;
  await page.clock.setFixedTime(new Date("2026-12-31T15:04:00Z"));
  const refresh = card.getByRole("button", { name: "공유 행사 새로고침" });
  await refresh.press("Enter");
  await expect(card).toContainText("다음 달 작품전");
  await expect(card).not.toContainText("송년 전시");
  await expect(card).toContainText("오늘부터 2월 28일까지");
  await expect(card.locator("li").filter({ hasText: "새해 인사" })).toContainText("오늘");
  await expect(refresh).toBeFocused();
  expect(periods).toEqual([["2027-01-01", "2027-02-28"]]);
});

test("날짜가 바뀐 뒤 월별 보기를 새로고침해도 직접 고른 달을 유지한다", async ({ page }) => {
  await page.clock.setFixedTime(new Date("2026-12-31T14:56:00Z"));
  await synthetic(page);
  const periods: string[][] = [];
  const november = [sample(14, "가을 전시", "2026-11-05")];
  await page.route(rpc, route => {
    const { p_from, p_to } = route.request().postDataJSON();
    periods.push([p_from, p_to]);
    return route.fulfill({ json: response(ids.operator, november) });
  });
  await loginAccessActor(page, "operator");
  await goTo(page, "월중계획·행사");
  const card = page.locator(".shared-agenda");
  await expect(card).toContainText("2026년 12월");
  await card.getByRole("button", { name: "이전 달" }).click();
  await expect(card).toContainText("가을 전시");
  await expect(card.locator(".shared-agenda-today")).toHaveCount(0);
  await page.clock.setFixedTime(new Date("2026-12-31T15:03:00Z"));
  periods.length = 0;
  await card.getByRole("button", { name: "공유 행사 새로고침" }).click();
  await expect(card).toContainText("가을 전시");
  await expect(card).toContainText("2026년 11월");
  expect(periods).toEqual([["2026-11-01", "2026-11-30"]]);
});

test("통합 업무분장이 차단된 직원은 행사 제목과 건수 및 조회 요청이 없다", async ({ page }) => {
  await synthetic(page, true);
  let reads = 0;
  await page.route(rpc, route => { reads++; return route.fulfill({ json: response(ids.staff) }); });
  await loginAccessActor(page, "staff");
  await goTo(page, "직원 대시보드");
  await expect(page.getByRole("heading", { name: "내 업무 공간" })).toBeVisible();
  await expect(page.locator(".shared-agenda")).toHaveCount(0);
  expect(reads).toBe(0);
});

test("늦은 달력 응답이 선택한 달을 바꾸지 않고 새로고침 연타는 한 번만 조회한다", async ({ page }) => {
  await synthetic(page);
  let delayed = false, attempts = 0;
  let resume!: () => void;
  const gate = new Promise<void>(done => { resume = done; });
  let finish!: () => void;
  const ended = new Promise<void>(done => { finish = done; });
  await page.route(rpc, async route => {
    if (!delayed) return route.fulfill({ json: response(ids.operator) });
    attempts++;
    if (attempts === 1) {
      await gate;
      try {
        await route.fulfill({ json: response(ids.operator, [sample(8, "이전 달 응답")]) });
      } finally { finish(); }
      return;
    }
    await route.fulfill({ json: response(ids.operator) });
  });
  await loginAccessActor(page, "operator");
  await goTo(page, "월중계획·행사");
  const card = page.locator(".shared-agenda");
  await expect(card).toContainText("가족 초청 수업");
  delayed = true;
  try {
    const reload = card.getByRole("button", { name: "공유 행사 새로고침" });
    await reload.dblclick();
    await expect.poll(() => attempts).toBe(1);
    await expect(reload).toHaveAttribute("aria-disabled", "true");
    await expect(card).not.toContainText("가족 초청 수업");
    await card.getByRole("button", { name: "다음 달" }).click();
    await expect(card).toContainText("배움 성과 발표회");
    expect(attempts).toBe(2);
  } finally {
    resume();
  }
  await ended;
  await expect(card).toContainText("배움 성과 발표회");
  await expect(card).not.toContainText("이전 달 응답");
});
