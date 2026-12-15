import { expect, test } from "@playwright/test";
import { accessFixtureIds as ids, loginAccessActor } from "../account-access-route-fixture";
import { goTo } from "../ui-navigation";
import { exampleRecord, workflowFixture } from "../workflow-fixture";

test("기관운영에서 고른 달과 사진 양식이 교육운영으로 이어지고 미저장 내용을 지킨다", async ({ page }) => {
  await page.setViewportSize({ width: 1366, height: 768 });
  const fixture = await workflowFixture(page);
  await loginAccessActor(page, "operator");
  await goTo(page, "급간식");
  const entry = page.locator("[data-open-meals]");
  await expect(entry).toBeVisible();
  const first = page.getByRole("tab", { name: "제공 일정", exact: true });
  await first.focus();
  await page.keyboard.press("ArrowRight");
  await expect(page.getByRole("tabpanel")).toContainText("실제 제공 수를 확정하지 않습니다");
  await page.getByRole("tab", { name: "계약·단가" }).click();
  await expect(page.getByRole("tabpanel")).toContainText("단가가 바뀐 날");
  await entry.getByLabel("대상 월").fill("2026-11");
  await entry.getByRole("button", { name: "월별 급식 사진 열기" }).click();
  await expect(page.locator("#ml-month")).toHaveValue("2026-11");
  await expect(page.locator("[data-ml-tab=photos]")).toHaveAttribute("aria-pressed", "true");
  await expect(page.locator("[data-ml-tab=photos]")).toBeFocused();
  await expect(page.locator("#meals-workspace")).toHaveCount(1);
  await page.locator("#ml-day-note").fill("합성 자료로만 시험");
  await goTo(page, "급간식");
  await expect(page.locator(".ml-status")).toContainText("미저장 입력");
  await expect(page.locator("#ml-day-note")).toHaveValue("합성 자료로만 시험");
  expect([fixture.reads, fixture.files, fixture.mutations]).toEqual([[], [], []]);
});

test("휴대폰 보관본 찾기는 선택한 월만 보여 주고 파일을 자동으로 열거나 쓰지 않는다", async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 760 });
  const fixture = await workflowFixture(page, [
    exampleRecord(1, { title: "11월 식단표", referenceLocation: "meals/v1/2026-11/menu" }),
    exampleRecord(2, { title: "12월 기록", referenceLocation: "meals/v1/2026-12/photos" }),
    exampleRecord(3, { title: "다른 업무", referenceLocation: "other/v1/2026-11/menu" }),
    exampleRecord(4, { title: "다른 업무의 첨부", referenceLocation: "meals/v1/2026-11/menu/preview" }),
    exampleRecord(5, { title: "다른 업무의 양식", documentKind: "blankForm", referenceLocation: "meals/v1/2026-11/menu" }),
  ]);
  await loginAccessActor(page, "operator");
  await goTo(page, "급간식");
  const entry = page.locator("[data-open-meals]");
  await expect(entry).toBeVisible();
  for (const width of [320, 360, 390]) {
    await page.setViewportSize({ width, height: 730 });
    expect(await entry.evaluate(el => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
    expect((await entry.getByLabel("대상 월").boundingBox())?.width).toBeGreaterThanOrEqual(140);
    for (const size of await entry.locator("button").evaluateAll(list => list.map(b => b.getBoundingClientRect().height)))
      expect(size).toBeGreaterThanOrEqual(44);
  }
  await entry.getByLabel("대상 월").fill("2026-11");
  await entry.getByRole("button", { name: "이 달 보관본 찾기" }).click();
  await expect(page.locator(".ml-archives")).toContainText("11월 식단표");
  await expect(page.locator("#meals-workspace")).not.toContainText(/12월 기록|다른 업무/);
  await expect(page.locator(".ml-archives h2")).toBeFocused();
  await expect(page.locator(".ml-archives [data-ml-load]")).toHaveCount(1);
  expect(fixture.reads).toEqual([{ p_project_id: ids.project, p_expected_actor_id: ids.operator, p_item_id: null }]);
  expect([fixture.files, fixture.mutations]).toEqual([[], []]);
  await goTo(page, "급간식");
  await expect(entry.getByLabel("대상 월")).toHaveValue("2026-11");
  await entry.getByRole("button", { name: "급식 식단표 열기" }).click();
  await expect(page.locator("[data-ml-tab=menu]")).toHaveAttribute("aria-pressed", "true");
  await expect(page.locator("#ml-month")).toHaveValue("2026-11");
  expect(fixture.reads).toHaveLength(1);
});
