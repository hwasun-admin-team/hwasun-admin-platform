import { expect, test } from "@playwright/test";
import { loginAccessActor, accessFixtureIds as ids } from "../account-access-route-fixture";
import { workflowFixture } from "../workflow-fixture";
import { goTo } from "../ui-navigation";

test("인수인계에는 업무 원장을 불러오지 않고, 완료 목록을 직접 연 뒤 원래 검색 조건을 복원한다", async ({ page }) => {
  await page.setViewportSize({ width: 1366, height: 768 });
  const { policy, mutations } = await workflowFixture(page);
  let reads = 0;
  await page.route("**/rest/v1/portal_tasks**", r => {
    expect(r.request().method()).toBe("GET");
    expect(new URL(r.request().url()).searchParams.get("project_id")).toBe("eq." + ids.project);
    reads++;
    return r.fulfill({ json: ["완료", "검수"].map((status, i) => ({
      id: "task-" + i, title: i ? "합성 미완료 작업" : "합성 결과 대조", phase: "개발",
      owner: "합성 담당", status, blocked: "", revision: 1,
    })) });
  });
  await loginAccessActor(page, "operator");
  await goTo(page, "작업 보드");
  const filter = page.locator("#status-filter");
  const query = page.locator("#task-query");
  await filter.selectOption("검수");
  await query.fill("미완료");
  await expect(page.locator("[data-task-card=task-1]")).toBeVisible();
  const before = reads;
  await goTo(page, "인수인계·변경이력");
  const open = page.getByRole("button", { name: "완료한 개발 업무 보기" });
  await expect(open).toBeVisible();
  expect(reads).toBe(before);
  await open.press("Enter");
  const results = page.locator("#task-results");
  await expect(results).toBeFocused();
  await expect(results).toContainText("완료한 개발 업무 · 1개 표시 / 전체 2개 작업");
  await expect(page.locator("[data-task-card=task-0]")).toBeInViewport();
  await expect(page.locator("[data-task-card=task-1]")).toBeHidden();
  expect(reads).toBe(before + 1);
  await page.goBack();
  await expect(open).toBeVisible();
  await goTo(page, "작업 보드");
  await expect(filter).toHaveValue("검수");
  await expect(query).toHaveValue("미완료");
  await expect(page.locator("[data-task-card=task-0]")).toBeHidden();
  await expect(page.locator("[data-task-card=task-1]")).toBeVisible();
  expect([policy.commands, mutations]).toEqual([[], []]);
});

test("완료 목록의 열람이 차단된 경우 이동 버튼과 원장 요청을 생략한다", async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 780 });
  const { policy } = await workflowFixture(page);
  policy.blockedPages.set("operator", ["tasks"]);
  let reads = 0;
  await page.route("**/rest/v1/portal_tasks**", route => { reads++; return route.abort(); });
  await loginAccessActor(page, "operator");
  await goTo(page, "인수인계·변경이력");
  await expect(page.getByRole("button", { name: "빈 양식 보기" })).toBeVisible();
  await expect(page.locator("main [data-go='작업 보드'], main [data-completed-handoff]")).toHaveCount(0);
  expect(reads).toBe(0);
});
