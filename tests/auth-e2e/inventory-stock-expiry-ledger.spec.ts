import { randomUUID } from "node:crypto";
import { expect, test } from "@playwright/test";
import { projects } from "./education-shared-fixture";
import { mockInventoryReview, openInventoryReview, reviewItems } from "./inventory-review-fixture";

test("ledger expiry editing distinguishes two receipts and blocks a stale draft on refresh", async ({ page }) => {
  const api = await mockInventoryReview(page), state = api.data.get(projects.first)!;
  const first = state.operations.purchases[0];
  first.data.reference = "합성 납품";
  state.transactions[0] = { entity: "purchase", record: structuredClone(first), priceKnown: [true, true], voided: false };
  const second = structuredClone(first);
  second.id = randomUUID();
  state.operations.purchases.push(second);
  state.transactions.push({ entity: "purchase", record: second, priceKnown: [true, true], voided: false });
  const cancelled = structuredClone(first);
  cancelled.id = randomUUID();
  cancelled.data.reference = "취소된 전표";
  state.transactions.push({ entity: "purchase", record: cancelled, priceKnown: [true, true], voided: true });
  state.stockExpiries = [
    { itemId: reviewItems[0], purchaseId: first.id, lineIndex: 0, expiresOn: "2026-12-05" },
    { itemId: reviewItems[0], purchaseId: second.id, lineIndex: 0, expiresOn: "2026-12-02" },
  ];

  await openInventoryReview(page);
  const stock = page.locator(".si-stock-browser");
  await stock.getByRole("button", { name: "전체 목록", exact: true }).click();
  const row = stock.locator('tbody[data-item-id="' + reviewItems[0] + '"]');
  await row.locator("summary").click();
  await expect(row.locator(".si-stock-expiries time")).toHaveText(["2026-12-02", "2026-12-05"]);
  await expect(row.getByRole("button", { name: "소비기한 관리" })).toHaveCount(0);
  await stock.getByRole("button", { name: "정보 수정", exact: true }).click();
  if (await row.locator("details").getAttribute("open") === null) await row.locator("summary").click();
  await row.getByRole("button", { name: "소비기한 관리" }).click();

  const dialog = page.getByRole("dialog", { name: "소비기한 관리" });
  const receipts = dialog.getByLabel("입고 내역");
  await expect(receipts.locator("option")).toHaveCount(3);
  await expect(receipts.locator("option").filter({ hasText: first.id.slice(-8) })).toHaveCount(1);
  await expect(receipts.locator("option").filter({ hasText: second.id.slice(-8) })).toHaveCount(1);
  await expect(receipts).not.toContainText("취소된 전표");
  await receipts.selectOption(second.id + "/0");
  const date = dialog.getByLabel("소비기한", { exact: true });
  await expect(date).toHaveValue("2026-12-02");
  await date.fill("2026-12-08");
  state.stockExpiries[1].expiresOn = "2026-12-01";
  state.revision++;
  await page.clock.setFixedTime(new Date(await page.evaluate(() => Date.now()) + 16 * 60_000));
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  await expect(dialog.getByRole("alert")).toContainText("공동 원장이 갱신되었습니다");
  await expect(dialog.getByRole("button", { name: "소비기한 저장" })).toBeDisabled();
  await dialog.getByRole("button", { name: "소비기한 관리 닫기" }).click();
  await expect(row.locator(".si-stock-expiries time")).toHaveText(["2026-12-01", "2026-12-05"]);
  expect(api.attempts).toHaveLength(0);
});

test("a read-only operator can inspect a legacy stock date without exposing edit controls", async ({ page }) => {
  const api = await mockInventoryReview(page, false), state = api.data.get(projects.first)!;
  state.stockExpiries = [{ itemId: reviewItems[0], purchaseId: null, lineIndex: null, expiresOn: "2027-01-10" }];
  await openInventoryReview(page);
  const stock = page.locator(".si-stock-browser");
  await stock.getByRole("button", { name: "전체 목록", exact: true }).click();
  const row = stock.locator('tbody[data-item-id="' + reviewItems[0] + '"]');
  await row.locator("summary").click();
  await expect(row.locator(".si-stock-expiries")).toContainText("기존 물품");
  await expect(row.locator("time")).toHaveText("2027-01-10");
  await expect(stock.getByRole("button", { name: "소비기한 관리" })).toHaveCount(0);
  expect(api.attempts).toHaveLength(0);
});
