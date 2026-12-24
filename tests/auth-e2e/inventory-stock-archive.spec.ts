import { randomUUID } from "node:crypto";
import { expect, test, type Locator, type Page } from "@playwright/test";
import { seoulToday } from "../../src/directory-presentation";
import type { OpsRecord } from "../../src/operations-types";
import { projects } from "./education-shared-fixture";
import { mockInventoryReview, openInventoryReview, reviewItems, reviewNames, reviewStock } from "./inventory-review-fixture";

async function expectRows(ledger: Locator, itemIds: string[]) {
  await expect.poll(() => ledger.locator("tbody.si-stock-row").evaluateAll(rows =>
    rows.map(row => row.getAttribute("data-item-id")))).toEqual(itemIds);
}

async function expectLedgerFits(page: Page) {
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(1);
  const sheets = page.locator(".si-stock-browser .si-ledger-sheet-scroll");
  await expect(sheets.first()).toBeVisible();
  for (const sheet of await sheets.all()) {
    expect(await sheet.evaluate(el => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
  }
}

for (const width of [320, 390, 1149]) test.describe(`물품 대장 · ${width}px`, () => {
  test.use({ viewport: { width, height: width === 390 ? 844 : 909 }, timezoneId: "America/Los_Angeles" });

  test("장기 품절 물품은 보관함에서 검색하고 재입고 후 전체 목록과 요약에 다시 표시한다", async ({ page }) => {
    const api = await mockInventoryReview(page);
    const state = api.data.get(projects.first)!;
    const [a, b, c] = reviewItems;
    const today = seoulToday();
    const daysAgo = (days: number) => new Date(Date.parse(today + "T00:00:00Z") - days * 86400000).toISOString().slice(0, 10);
    const purchase = state.operations.purchases[0];
    purchase.data.date = daysAgo(250);
    purchase.updatedAt = purchase.data.date + "T02:00:00Z";
    state.itemRegistrations[0].registeredAt = purchase.updatedAt;
    state.transactions[0] = { entity: "purchase", record: structuredClone(purchase), priceKnown: [true, true], voided: false };

    // A was fully issued. C also has zero stock, but no stock movement or known registration date.
    const learnerId = randomUUID();
    const audit = { revision: 1, updatedAt: daysAgo(240) + "T02:00:00Z", updatedBy: state.actorId };
    state.operations.learners.push({ ...audit, id: learnerId, data: {
      institutionNumber: "", name: "수령인", status: "active", phone: "", guardianName: "", guardianPhone: "", notes: "",
    } });
    const issue: OpsRecord<"movement"> = { ...audit, id: randomUUID(),
      data: { date: daysAgo(240), itemId: a, kind: "issue", quantity: 5, learnerId, reason: "합성 수업 배부" } };
    state.operations.movements.push(issue);
    state.transactions.push({ entity: "movement", record: structuredClone(issue), voided: false });
    expect(reviewItems.map(id => reviewStock(state, id))).toEqual([0, 8, 0]);

    await openInventoryReview(page);
    const ledger = page.locator(".si-stock-browser");
    const all = ledger.getByRole("button", { name: "전체 목록", exact: true });
    const metrics = ledger.getByRole("group", { name: /물품 요약/ });
    const active = metrics.getByRole("button", { name: /사용 중 품목/ });
    const out = metrics.getByRole("button", { name: /^품절/ });
    const rowA = ledger.locator(`tbody.si-stock-row[data-item-id="${a}"]`);
    await expect(all).toHaveAttribute("aria-pressed", "true");
    await expectRows(ledger, [b, c]);
    await expect(active).toContainText("2종");
    await expect(out).toContainText("1종");
    const archive = ledger.getByRole("button", { name: /장기 품절 보관함/ });
    await expect(archive).toContainText("1종");
    await archive.click();
    await expectRows(ledger, [a]);
    await expect(rowA).toContainText(reviewNames[0]);
    await expect(rowA).toContainText(issue.data.date + "부터 품절");
    await expect(rowA.locator(".si-stock-item-qty")).toContainText(/0\s*개.*품절/);
    await expect(ledger.locator(".si-stock-archive-note")).toContainText("재고가 90일 이상 연속으로 0인 물품");
    await expectLedgerFits(page);

    const search = ledger.getByRole("searchbox");
    await search.fill(reviewNames[1]);
    await expectRows(ledger, []);
    await search.fill("가위");
    await expectRows(ledger, [a]);
    await search.clear();
    await all.click();
    await expectRows(ledger, [b, c]);

    // Simulate a confirmed receipt saved by another session, preserving the same product ID.
    const receipt = structuredClone(purchase);
    receipt.id = randomUUID();
    receipt.updatedAt = new Date().toISOString();
    receipt.data.date = today;
    receipt.data.lines = [{ itemId: a, quantity: 3, unitPrice: 100 }];
    state.operations.purchases.push(receipt);
    state.transactions.push({ entity: "purchase", record: structuredClone(receipt), priceKnown: [true], voided: false });
    state.revision++;
    await page.locator("#oi-refresh").click();
    await expectRows(ledger, [a, b, c]);
    await expect(rowA.locator(".si-stock-item-qty")).toHaveText(/3\s*개/);
    await expect(active).toContainText("3종");
    await expect(out).toContainText("1종");
    await expect(archive).toContainText("0종");
    expect(api.attempts).toEqual([]);
    expect(api.unexpected()).toEqual([]);
  });

  test("최신순에서 서울 등록월이 바뀌는 지점과 등록일 미확인 물품을 나눈다", async ({ page }) => {
    const api = await mockInventoryReview(page);
    const state = api.data.get(projects.first)!;
    const [a, b, c] = reviewItems;
    // One second apart across midnight in Seoul, both in November in the browser's timezone.
    state.itemRegistrations = [
      { itemId: a, registeredAt: "2026-11-30T15:00:00Z" },
      { itemId: b, registeredAt: "2026-11-30T14:59:59Z" },
      { itemId: c, registeredAt: null },
    ];
    await openInventoryReview(page);
    const ledger = page.locator(".si-stock-browser");
    const months = ledger.locator(".si-stock-month");
    await ledger.locator("#si-stock-order").selectOption("stock-asc");
    await expectRows(ledger, [c, a, b]);
    await expect(months).toHaveCount(0);
    await ledger.getByRole("button", { name: "최신순", exact: true }).click();
    await expect(ledger.locator("#si-stock-order")).toHaveValue("newest");
    await expect(months).toHaveCount(3);
    await expect(months).toContainText(["2026년 12월", "2026년 11월", "등록일 미확인"]);
    await expectRows(ledger, [a, b, c]);
    await expect(ledger.locator(".si-stock-month + tbody.si-stock-row")).toHaveCount(3);
    await expectLedgerFits(page);
    await ledger.getByRole("button", { name: "전체 목록", exact: true }).click();
    await expect(months).toHaveCount(0);
    expect(api.attempts).toEqual([]);
    expect(api.unexpected()).toEqual([]);
  });
});
