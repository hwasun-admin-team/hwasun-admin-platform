import { expect, test } from "@playwright/test";
import { randomUUID } from "node:crypto";
import { actors, projects } from "./education-shared-fixture";
import { mockInventoryReview, openInventoryReview, reviewItems, reviewStock } from "./inventory-review-fixture";

for (const viewport of [{ width: 1108, height: 891 }, { width: 390, height: 844 }]) test.describe(`quarterly audit · ${viewport.width}`, () => {
  test.use({ viewport, timezoneId: "America/Los_Angeles" });
  test("retains the physical count and requires review of a changed ledger before saving", async ({ page }) => {
    const fixture = await mockInventoryReview(page);
    await openInventoryReview(page);
    await page.locator("#si-tab-quarterly").click();
    const panel = page.locator("#si-quarterly"), state = fixture.data.get(projects.first)!;
    const row = panel.locator(`[data-quarterly-item="${reviewItems[0]}"]`);
    await expect(row.locator('[data-sheet-column="unitPrice"]')).toHaveText("100원");
    await expect(row.locator('[data-sheet-column="amount"]')).toHaveText("500원");
    await expect(row.locator('[data-sheet-column="location"]')).toHaveCount(0);
    await panel.locator("#si-quarterly-columns").click();
    await expect(row.locator('[data-sheet-column="location"]')).toHaveText("합성 선반 A");
    await row.locator("[data-quarterly-edit]").click();
    await panel.locator("#si-quarterly-count").fill("2");
    await panel.locator("#si-quarterly-reason").fill("합성 현장 확인");
    const incoming = { id: randomUUID(), revision: 1, updatedBy: actors.b, updatedAt: new Date().toISOString(),
      data: { itemId: reviewItems[0], date: "2026-11-18", kind: "adjust" as const, learnerId: null, quantity: 3, reason: "다른 검수자의 합성 조정" } };
    state.operations.movements.push(incoming); state.transactions.push({ entity: "movement", record: structuredClone(incoming), voided: false });
    state.operations.items[0].data.location = "합성 새 선반"; state.operations.items[0].revision++; state.revision++;
    await page.locator("#oi-refresh").click();
    await expect(panel.getByRole("alert")).toContainText("최신 장부 8개");
    await expect(panel.locator("#si-quarterly-count")).toHaveValue("2");
    await expect(panel.locator("#si-quarterly-confirm")).toBeDisabled();
    expect(fixture.attempts).toHaveLength(0);
    await panel.locator("#si-quarterly-rebase").click();
    await expect(panel.locator("#si-quarterly-location")).toHaveValue("합성 새 선반");
    await expect(panel.locator("#si-quarterly-reason")).toHaveValue("합성 현장 확인");
    await expect(panel.locator(".si-quarterly-comparison")).toContainText("-6개");
    await panel.locator("#si-quarterly-confirm").click();
    await expect(row.locator("[data-quarterly-history]")).toContainText("검수 이력 1건");
    expect(fixture.attempts).toHaveLength(1);
    expect(fixture.attempts[0]).toMatchObject({ bookQuantity: 8, countedQuantity: 2, expectedInventoryRevision: 2, expectedItemRevision: 2 });
    expect(reviewStock(state, reviewItems[0])).toBe(2);
    expect(fixture.unexpected()).toEqual([]);
  });

  test("selects the Seoul quarter at its boundary and displays past verified counts without current stock changing the history", async ({ page }) => {
    const fixture = await mockInventoryReview(page), state = fixture.data.get(projects.first)!;
    await openInventoryReview(page);
    await page.clock.setFixedTime(new Date("2026-12-31T15:01:00.000Z"));
    state.quarterlyAudits.push({ id: randomUUID(), itemId: reviewItems[1], year: 2026, quarter: 4, bookQuantity: 6, countedQuantity: 5,
      previousLocation: "합성 종전 선반", location: "합성 지난 선반", reason: "합성 지난 분기 정리", actorId: actors.b, at: "2026-12-31T14:00:00Z" });
    state.revision++;
    await page.locator("#oi-refresh").click();
    await page.locator("#si-tab-quarterly").click();
    const panel = page.locator("#si-quarterly");
    await expect(panel.locator("#si-quarterly-period")).toHaveValue("2027-Q1");
    await panel.locator("#si-quarterly-period").selectOption("2026-Q4");
    await expect(panel.locator("[data-quarterly-item]")).toHaveCount(1);
    await expect(panel.locator(".si-quarterly-ledger")).toContainText("검수 당시 장부6개");
    await expect(panel.locator(".si-quarterly-state")).toContainText("실사 5개 · 차이 -1개");
    await expect(panel.locator('tbody td[data-sheet-column="amount"]')).toHaveText("미기록");
    await panel.locator("#si-quarterly-columns").click();
    await expect(panel.locator('tbody td[data-sheet-column="location"]')).toHaveText("합성 지난 선반");
    await expect(panel.locator(".si-quarterly-progress")).toContainText("당시 전체 대상 미기록");
    await expect(panel.getByRole("progressbar")).toHaveCount(0);
    await panel.locator("[data-quarterly-history] > summary").click();
    await expect(panel.locator("[data-quarterly-history]")).toContainText(actors.b);
    await expect(panel.locator("[data-quarterly-history]")).toContainText("합성 종전 선반 → 합성 지난 선반");
    await expect(panel.locator("[data-quarterly-edit]")).toHaveCount(0);
    await expect(panel.locator("#si-quarterly-confirm")).toHaveCount(0);
    expect(fixture.attempts).toHaveLength(0);
    expect(fixture.unexpected()).toEqual([]);
  });
});
