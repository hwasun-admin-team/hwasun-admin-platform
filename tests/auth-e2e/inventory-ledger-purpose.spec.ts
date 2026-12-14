import { expect, test } from "@playwright/test";
import { projects } from "./education-shared-fixture";
import { mockInventoryReview, openInventoryReview, reviewItems } from "./inventory-review-fixture";

test("a new purpose is reviewed, created once, then reused without changing other items or transactions", async ({ page }) => {
  const api = await mockInventoryReview(page);
  const state = api.data.get(projects.first)!;
  const transactions = structuredClone(state.transactions);
  await openInventoryReview(page);
  const purpose = "합성 미술 교실";
  for (const [index, id] of reviewItems.slice(0, 2).entries()) {
    const row = page.locator('tbody[data-item-id="' + id + '"]');
    await row.locator(".si-stock-item > summary").click();
    const form = row.locator(".si-stock-item-form");
    if (index === 0) {
      await form.getByRole("button", { name: "보관 위치 새로 입력" }).click();
      await form.getByLabel("보관 위치 직접 입력").fill("합성 실습실");
    }
    await form.getByRole("button", { name: "용도분류 새로 입력" }).click();
    await form.getByLabel("용도분류 직접 입력").fill(" " + purpose + " ");
    await form.getByRole("button", { name: "변경 저장" }).click();
    const confirmation = page.getByRole("dialog", { name: "저장하시겠습니까?" });
    await expect(confirmation).toContainText(purpose);
    if (index === 0) {
      await expect(confirmation).toContainText("용도분류 신규 추가");
      await confirmation.getByRole("button", { name: "취소" }).click();
      expect(api.attempts).toHaveLength(0);
      await form.getByRole("button", { name: "변경 저장" }).click();
    } else await expect(confirmation).not.toContainText("용도분류 신규 추가");
    await confirmation.getByRole("button", { name: "저장", exact: true }).click();
    await expect(confirmation).toBeHidden();
    await expect.poll(() => state.itemPurposes.some(entry => entry.itemId === id && entry.purposeId === state.purposeGroups[0]?.id)).toBe(true);
  }
  expect(state.operations.items[0].data.location).toBe("합성 실습실");
  expect(state.purposeGroups.map(entry => entry.name)).toEqual([purpose]);
  expect(api.attempts.map(command => command.type)).toEqual(["saveItem", "createPurposeGroup", "assignItemPurpose", "assignItemPurpose"]);
  await page.getByRole("button", { name: "용도분류별" }).click();
  const group = page.locator(".si-stock-purpose").filter({ hasText: purpose });
  await expect(group.locator("summary").first()).toContainText("2종");
  expect(state.transactions).toEqual(transactions);
});
