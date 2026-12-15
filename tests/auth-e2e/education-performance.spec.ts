import { test, expect, type Page } from "@playwright/test";
import { loginAccessActor, accessFixtureIds as ids } from "../account-access-route-fixture";
import { workflowFixture } from "../workflow-fixture";
import { goTo, revealAccount } from "../ui-navigation";

async function scenario(page: Page, actor: "operator" | "staff" = "operator", noAttendance = false) {
  const fixture = await workflowFixture(page);
  if (noAttendance) fixture.policy.blockedPages.set("operator", ["education-attendance"]);
  if (actor === "staff") fixture.policy.policies.set("education", [
    "dashboard-staff", "evaluation-performance", "education-calendar", "education-attendance",
  ]);
  const api = { reads: 0, people: 0, count: 17 as number | null, denied: false, writing: 0 };
  await page.route("**/rpc/portal_attendance_*", route => {
    if (!route.request().url().endsWith("portal_attendance_today_count")) {
      api.writing++;
      return route.abort();
    }
    expect(route.request().postDataJSON()).toEqual({ p_project_id: ids.project, p_actor_id: ids.operator });
    api.reads++;
    if (api.denied) return route.fulfill({ status: 403, json: { code: "42501" } });
    return route.fulfill({ contentType: "application/json", body: JSON.stringify(api.count) });
  });
  await loginAccessActor(page, actor);
  return { api, fixture };
}

test("교육실적은 원장 홈과 같은 오늘 실인원을 한 번만 읽고 미확정·0명·접근 거부를 구분한다", async ({ page }) => {
  await page.setViewportSize({ width: 1366, height: 768 });
  const { api, fixture } = await scenario(page);
  await goTo(page, "원장 대시보드");
  await expect(page.locator("[data-director-attendance]")).toHaveText("17명");
  const before = api.reads;
  await page.route("**/rpc/portal_operations_read", route => { api.people++; return route.abort(); });
  await goTo(page, "교육실적");
  const panel = page.locator(".confirmed-attendance");
  const total = panel.locator("[data-attendance-total]");
  await expect(total).toHaveText("17명");
  await expect(panel.locator("[data-attendance-date]")).toContainText("조회");
  expect(api.reads).toBe(before + 1);
  api.count = null;
  const refresh = panel.getByRole("button", { name: "다시 조회" });
  await refresh.evaluate(button => { (button as HTMLButtonElement).click(); (button as HTMLButtonElement).click(); });
  await expect(total).toHaveText("확정 기록 없음");
  expect(api.reads).toBe(before + 2);
  api.count = 0;
  await refresh.press("Enter");
  await expect(total).toHaveText("0명");
  api.denied = true;
  await refresh.click();
  await expect(total).toHaveText("조회 권한 확인 필요");
  await expect(panel).not.toContainText(/17명|0명/);
  expect(api).toMatchObject({ people: 0, writing: 0 });
  expect(fixture.policy.commands).toEqual([]);
});

for (const actor of ["staff", "operator"] as const) {
  test("교육실적 메뉴만으로 기관 전체를 요청하지 않는다 · " + (actor === "operator" ? "출결 차단" : "팀 직원"), async ({ page }) => {
    await page.setViewportSize({ width: 360, height: 780 });
    const { api } = await scenario(page, actor, actor === "operator");
    await goTo(page, "교육실적");
    await expect(page.getByRole("button", { name: "빈 양식 보기" })).toBeVisible();
    await expect(page.locator(".confirmed-attendance")).toHaveCount(0);
    expect(api).toMatchObject({ reads: 0, writing: 0 });
  });
}

test("화면 이탈과 로그아웃 뒤 도착한 집계는 다음 화면이나 로그인에 표시하지 않는다", async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 780 });
  const { api, fixture } = await scenario(page);
  await goTo(page, "교육실적");
  const total = page.locator("[data-attendance-total]");
  await expect(total).toHaveText("17명");
  for (const exit of ["전환", "로그아웃"]) {
    let finish!: () => void;
    const wait = new Promise<void>(resolve => { finish = resolve; });
    const read = page.waitForRequest("**/rpc/portal_attendance_today_count");
    await page.route("**/rpc/portal_attendance_today_count", async route => {
      await wait;
      await route.fulfill({ json: 90123 });
    }, { times: 1 });
    const refresh = page.locator("[data-attendance-refresh]");
    await refresh.click();
    await read;
    await expect(total).toHaveText("조회 중");
    await expect(refresh).toHaveAttribute("aria-disabled", "true");
    try {
      if (exit === "전환") {
        await goTo(page, "제출보고서");
        await expect(page.locator("[data-guide-page]")).toBeVisible();
      } else {
        await revealAccount(page);
        await page.locator("#logout").click();
        await expect(page.getByLabel("이메일", { exact: true })).toBeEnabled();
      }
      await expect(total).toHaveCount(0);
      const response = page.waitForResponse("**/rpc/portal_attendance_today_count");
      finish();
      await response;
      await expect(page.locator("body")).not.toContainText("90123명");
      if (exit === "전환") {
        await goTo(page, "교육실적");
        await expect(total).toHaveText("17명");
      }
    } finally { finish(); }
  }
  expect(api.writing).toBe(0);
  expect(fixture.policy.commands).toEqual([]);
});
