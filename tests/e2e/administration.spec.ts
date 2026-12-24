import { openLegacyWorkroom, openWorkspacePicker } from "../ui-navigation";
import { expect, test, type Page } from "@playwright/test";
import { goTo } from "../ui-navigation";

async function expectNoPageOverflow(page: Page): Promise<void> {
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(true);
}

test("three role previews open distinct homes without invented operating counts", async ({ page }) => {
  await page.goto("/");
  await expect(page.locator(".admin-dashboard")).toHaveAttribute("data-business-role", "director");
  await expect(page.getByRole("heading", { name: "오늘의 기관 운영", exact: true })).toBeVisible();
  await expect(page.locator(".admin-role-tabs button")).toHaveCount(3);

  for (const [role, destination, heading, route] of [
    ["staff", "직원 대시보드", "오늘의 교육 업무", "dashboard-staff"],
    ["instructor", "외부강사 대시보드", "오늘 내 수업", "dashboard-instructor"],
    ["director", "원장 대시보드", "오늘의 기관 운영", "dashboard-director"],
  ]) {
    await page.locator(`.admin-role-tabs [data-go="${destination}"]`).click();
    await expect(page).toHaveURL(new RegExp(`view=${route}$`));
    await expect(page.locator(".admin-dashboard")).toHaveAttribute("data-business-role", role);
    await expect(page.getByRole("heading", { name: heading, exact: true, level: 1 })).toBeVisible();
    if (role === "director") {
      await expect(page.locator(".admin-attendance-counts strong")).toHaveText(["조회 대기", "조회 대기"]);
      await expect(page.locator("[data-director-leave] [data-leave-value]")).toHaveText(["—", "—", "—"]);
    } else {
      await expect(page.locator(".admin-metric-value")).toHaveText(["—", "—", "—", "—"]);
      await expect(page.locator(".admin-metrics")).not.toContainText(/\d+\s*(건|명|원|%)/);
    }
    await expect(page.locator(".admin-data-caption")).toHaveCount(0);
    await expect(page.locator(".account-state")).toHaveText("화면 미리보기");
  }
});

test("staff education and accounting previews change task emphasis without changing account authority", async ({ page }) => {
  await page.goto("/?view=dashboard-staff");
  const focus = page.getByLabel("직원 업무 화면", { exact: true });
  await expect(focus).toHaveValue("education");
  await expect(page.getByRole("heading", { name: "오늘의 교육 업무", exact: true })).toBeVisible();
  await expect(page.locator('#admin-sidebar [data-go="예산현황"]')).toHaveCount(0);

  await focus.selectOption("finance");
  await expect(page.getByRole("heading", { name: "오늘의 행정·회계 업무", exact: true })).toBeVisible();
  await expect(focus).toHaveValue("finance");
  await expect(focus).toBeFocused();
  await expect(page.locator('#admin-sidebar [data-go="예산현황"]')).toHaveCount(1);
  await expect(page.locator(".admin-metrics")).toContainText("대조할 집행내역");
  await expect(page.locator(".admin-view-options")).toContainText("계정 권한은 바뀌지 않습니다");
  await expect(page.locator(".account-state")).toHaveText("화면 미리보기");

  await focus.selectOption("education");
  await expect(page.getByRole("heading", { name: "오늘의 교육 업무", exact: true })).toBeVisible();
  await expect(page.locator('#admin-sidebar [data-go="예산현황"]')).toHaveCount(0);
  await expect(page.locator(".admin-metrics")).toContainText("오늘 담당 수업");
});

test("menu search reaches the existing empty document workroom through its real route", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto("/");
  const search = page.getByRole("searchbox", { name: "메뉴와 업무 찾기", exact: true });
  await search.fill("교육일지 작업실");
  await expect(search).toHaveAttribute("aria-expanded", "true");
  const result = page.locator('#admin-search-results [data-search-page="교육일지 작업실"]');
  await expect(result).toBeVisible();
  await search.press("ArrowDown");
  await expect(result).toBeFocused();
  await result.press("Enter");
  await expect(page).toHaveURL(/view=education-journal$/);
  await expect(page.getByRole("heading", { name: "교육일지", exact: true })).toBeVisible();
  await expect(page.locator("#sj-program")).toBeVisible();
  await expect(page.locator(".document-raw-files")).toBeHidden();
  await expect(page.locator("#structured-journal textarea").first()).toBeVisible();
  await page.goBack();
  await expect(page.getByRole("heading", { name: "오늘의 기관 운영", exact: true })).toBeVisible();
});

test("business tabs and query reset update visible conditions while disconnected writes stay disabled", async ({ page }) => {
  await page.goto("/?view=finance-expenditure");
  await expect(page.getByRole("heading", { name: "품의·지출", exact: true, level: 1 })).toBeVisible();
  await expect(page.locator('.admin-tabs [aria-current="page"]')).toHaveText("품의·지출");
  const tabs = page.locator(".admin-status-tabs [role=tab]");
  await page.getByRole("tab", { name: "지출결의", exact: true }).click();
  await expect(page.getByRole("tab", { name: "지출결의", exact: true })).toHaveAttribute("aria-selected", "true");
  await expect(page.locator("[data-admin-view-title]")).toHaveText("지출결의");
  await expect(page.getByRole("tabpanel")).toHaveAttribute("aria-labelledby", "admin-tab-FIN-03-1");
  await tabs.nth(1).focus();
  await page.keyboard.press("ArrowRight");
  await expect(page.getByRole("tab", { name: "지출예정", exact: true })).toBeFocused();
  await expect(page.getByRole("tab", { name: "지출예정", exact: true })).toHaveAttribute("aria-selected", "true");

  await page.getByRole("searchbox", { name: "목록 검색", exact: true }).fill("운영비 검수");
  await page.getByRole("searchbox", { name: "사업", exact: true }).fill("검수용 사업");
  const paymentStatus = page.locator('select[data-admin-filter][data-filter-label="결재·지급 상태"]');
  await expect(paymentStatus).toHaveAccessibleName("결재·지급 상태");
  await paymentStatus.selectOption("승인");
  await expect(page.locator("[data-admin-filter-summary]")).toContainText("운영비 검수");
  await expect(page.locator("[data-admin-filter-summary]")).toContainText("사업: 검수용 사업");
  await expect(page.locator("[data-admin-filter-summary]")).toContainText("결재·지급 상태: 승인");
  await expect(page.locator(".admin-empty")).toContainText("업무 자료 연결");
  await expect(page.locator(".admin-screen .admin-heading-actions button")).toBeDisabled();

  await page.getByRole("button", { name: "조건 초기화", exact: true }).click();
  await expect(page.getByRole("searchbox", { name: "목록 검색", exact: true })).toHaveValue("");
  await expect(page.getByRole("searchbox", { name: "사업", exact: true })).toHaveValue("");
  await expect(page.locator('select[data-admin-filter][data-filter-label="결재·지급 상태"]')).toHaveValue("");
  await expect(page.locator("[data-admin-filter-summary]")).toHaveText("전체 조건 · 업무 자료 연결 전");
  await expect(page.getByRole("searchbox", { name: "목록 검색", exact: true })).toBeFocused();
  await expect(page.locator(".admin-screen")).not.toContainText("0건");
  await expect(page.locator("#notice")).not.toContainText(/저장했습니다|승인했습니다/);
});

test("new screen routes survive reload and history while sibling tabs navigate to matching screens", async ({ page }) => {
  await page.goto("/?view=education-programs");
  await expect(page.getByRole("heading", { name: "교육과정", exact: true, level: 1 })).toBeVisible();
  await page.reload();
  await expect(page.locator('.admin-tabs [aria-current="page"]')).toHaveText("교육과정");
  await page.locator('.admin-tabs [data-go="수강배정"]').click();
  await expect(page).toHaveURL(/view=education-enrollments$/);
  await expect(page.getByRole("heading", { name: "수강배정", exact: true, level: 1 })).toBeVisible();
  await expect(page.locator("#operations-education")).toBeVisible();
  await expect(page.locator("#operations-education")).toContainText("로그인");
  await expect(page.locator(".admin-screen[data-admin-screen=EDU-04]")).toHaveCount(0);
  await page.goBack();
  await expect(page).toHaveURL(/view=education-programs$/);
  await expect(page.getByRole("heading", { name: "교육과정", exact: true, level: 1 })).toBeVisible();
  await page.goForward();
  await expect(page.getByRole("heading", { name: "수강배정", exact: true, level: 1 })).toBeVisible();
  await goTo(page, "출장·복무");
  await expect(page).toHaveURL(/view=travel$/);
  const trip = page.locator("#hr-workspace"), leave = page.locator("#leave-workspace");
  await expect(trip.getByRole("heading", { name: "출장 관리", exact: true, level: 1 })).toBeVisible();
  await expect(trip.locator('[data-form="trip"]')).toBeVisible();
  await expect(trip.getByRole("button", { name: "결재 올리기", exact: true })).toBeDisabled();
  await expect(leave).toHaveCount(0);
  await expect(page.locator(".admin-screen[data-admin-screen=HR-05]")).toHaveCount(0);
  await page.reload();
  await expect(page).toHaveURL(/view=travel$/);
  await expect(trip.getByRole("heading", { name: "출장 신청서", exact: true })).toBeVisible();
  await expect(page.locator('.admin-tabs [aria-current="page"]')).toHaveText("출장·여비");

  await page.locator('.admin-tabs [data-go="연차·복무"]').click();
  await expect(page).toHaveURL(/view=people-leave$/);
  await expect(leave.getByRole("heading", { name: "연차·복무", exact: true, level: 1 })).toBeVisible();
  await expect(leave.locator("#leave-template")).toHaveValue("pdf");
  await expect(trip).toHaveCount(0);
  await expect(page.locator(".admin-screen[data-admin-screen=HR-04]")).toHaveCount(0);
  await page.reload();
  await expect(leave).toBeVisible();
  await expect(page.locator('.admin-tabs [aria-current="page"]')).toHaveText("연차·복무");
  await page.goBack();
  await expect(page).toHaveURL(/view=travel$/);
  await expect(trip.locator('[data-form="trip"]')).toBeVisible();
  await expect(leave).toHaveCount(0);
  await page.goForward();
  await expect(page).toHaveURL(/view=people-leave$/);
  await expect(leave).toBeVisible();
  await expect(trip).toHaveCount(0);
});

test("1440px and 390px layouts stay within the viewport and mobile navigation requires explicit activation", async ({ page }) => {
  for (const width of [1440, 390]) {
    await page.setViewportSize({ width, height: width === 390 ? 844 : 1000 });
    for (const view of ["dashboard-director", "dashboard-staff", "dashboard-instructor", "finance-expenditure"]) {
      await page.goto(`/?view=${view}`);
      await expect(page.locator("#main h1")).toBeVisible();
      await expectNoPageOverflow(page);
    }
  }

  await page.goto("/?view=dashboard-instructor");
  await expect(page.getByRole("navigation", { name: "빠른 업무 메뉴", exact: true })).toBeVisible();
  await expect(page.locator("#admin-sidebar")).toBeHidden();
  const toggle = page.locator("#admin-menu-toggle");
  await toggle.click();
  await expect(toggle).toHaveAttribute("aria-expanded", "true");
  await expect(page.locator("#admin-sidebar")).toBeVisible();
  await expect(page.locator('#admin-sidebar [data-go="예산현황"]')).toHaveCount(0);
  await expect(page.locator('#admin-sidebar [data-go="기관·기준정보"]')).toHaveCount(0);
  await expectNoPageOverflow(page);
  await page.keyboard.press("Escape");
  await expect(toggle).toHaveAttribute("aria-expanded", "false");
  await expect(toggle).toBeFocused();
  await expect(page.locator("#admin-sidebar")).toBeHidden();

  await expect(page.locator("#workspace-route")).toBeHidden();
  const picker = await openWorkspacePicker(page);
  await picker.selectOption("시간표");
  await expect(page).toHaveURL(/view=dashboard-instructor$/);
  await page.locator("#workspace-go").click();
  await expect(page).toHaveURL(/view=timetable$/);
  await expect(toggle).toHaveAttribute("aria-expanded", "false");
  await expect(picker).toBeHidden();
  await expect(picker).toHaveValue("시간표");
  await expect(page.getByRole("heading", { name: "시간표", exact: true, level: 1 })).toBeVisible();
  await page.getByRole("navigation", { name: "빠른 업무 메뉴", exact: true }).getByRole("button", { name: "교육일지", exact: true }).click();
  await expect(page).toHaveURL(/view=education-journal$/);
  await expect(picker).toHaveValue("교육일지 작업실");
  await expect(page.locator("#sj-program")).toBeVisible();
  await expect(page.locator(".document-raw-files")).toBeHidden();
  await expectNoPageOverflow(page);
});
