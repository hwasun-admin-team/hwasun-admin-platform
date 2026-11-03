import { expect, test } from "@playwright/test";
import { goTo } from "../ui-navigation";
test("domain route survives refresh and back; task drafts survive in-app navigation", async ({
  page,
}) => {
  await page.goto("/?view=education");
  await expect(
    page.getByRole("heading", { name: "교육기록 업무실", exact: true }),
  ).toBeVisible();
  await page.reload();
  await expect(
    page.getByRole("heading", { name: "교육기록 업무실", exact: true }),
  ).toBeVisible();
  await goTo(page, "로드맵");
  await page.locator('[data-open-task="T02"]').click();
  await page
    .locator('[data-task="T02"] [name=title]')
    .fill("unsaved navigation fixture");
  await goTo(page, "작업 보드");
  await page.goBack();
  await expect(page.locator('[data-task="T02"] [name=title]')).toHaveValue(
    "unsaved navigation fixture",
  );
  await expect(page.locator(".draft-notice")).toContainText("미저장 초안");
});
test("all domain actions lead to matching content without overflow", async ({
  page,
}) => {
  await page.goto("/");
  for (const [route, heading] of [
    ["관리 업무실", "전체 관리 업무실"],
    ["개발 업무실", "공동개발 업무실"],
    ["결재 업무실", "전자결재 업무실"],
    ["교육 업무실", "교육기록 업무실"],
    ["물품 업무실", "물품관리 업무실"],
    ["참여 업무실", "참여 안내 업무실"],
  ]) {
    await goTo(page, route);
    await expect(
      page.getByRole("heading", { name: heading, exact: true }),
    ).toBeVisible();
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
    ).toBe(true);
  }
  await expect(page.locator(".department-workspace")).toContainText(
    "실제 배정 아님",
  );
});
