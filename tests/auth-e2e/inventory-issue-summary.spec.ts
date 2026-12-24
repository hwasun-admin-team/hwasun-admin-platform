import { test, expect } from "@playwright/test";
import { randomUUID } from "node:crypto";
import { mockInventoryDashboardReads } from "./inventory-dashboard-fixture";
import { actors, projects } from "./education-shared-fixture";
import { mockInventoryReview, openInventoryWorkbench, reviewItems } from "./inventory-review-fixture";

for (const width of [1109, 360]) test("opens the same distribution by item and recipient from home and history at " + width, async ({ page }, info) => {
  await page.setViewportSize({ width, height: 900 });
  const api = await mockInventoryReview(page);
  await mockInventoryDashboardReads(page);
  const state = api.data.get(projects.first)!;
  state.permissions.recipients = true;
  const names = ["합성 가람", "합성 나래", "합성 다온", "합성 라온"];
  const ids = names.map(() => randomUUID());
  const audit = { revision: 1, updatedAt: "2026-12-15T01:02:00Z", updatedBy: actors.a };
  for (const [index, id] of ids.entries()) {
    const institutionNumber = "TEST-" + (index + 1);
    state.operations.learners.push({ ...audit, id, data: { institutionNumber, name: names[index], status: "active",
      phone: "", guardianName: "", guardianPhone: "", notes: "" } });
    state.recipients.push({ id, name: names[index], institutionNumber, qrToken: null, qrRevision: 0 });
  }
  const products = [["스티커 컬러링북", "교육용 도서", "권"], ["색연필 12색", "미술용품", "세트"], ["드로잉 노트", "A4 · 무지", "권"]];
  products.forEach(([name, spec, unit], i) => Object.assign(state.operations.items[i].data, { name, spec, unit }));
  const purchase = state.operations.purchases[0];
  purchase.data.lines = reviewItems.map((itemId, i) => ({ itemId, quantity: [10, 5, 5][i], unitPrice: 100 }));
  state.transactions[0] = { entity: "purchase", record: structuredClone(purchase), voided: false, priceKnown: [true, true, true] };
  const lines = [[0, 0, 2, "02"], [0, 1, 1, "08"], [2, 2, 2, "10"], [0, 2, 1, "14"], [1, 3, 3, "17"], [0, 3, 3, "21"]] as const;
  for (const [product, person, quantity, minute] of lines) {
    const record = { ...audit, id: randomUUID(), updatedAt: "2026-12-15T01:" + minute + ":00Z",
      data: { date: "2026-12-15", itemId: reviewItems[product], kind: "issue" as const, quantity, learnerId: ids[person],
        reason: "물품 대장 선택 배부" } };
    state.operations.movements.push(record);
    state.transactions.push({ entity: "movement", record, voided: false });
  }
  await openInventoryWorkbench(page);
  const home = page.getByRole("region", { name: "출고 요약" });
  const open = home.getByRole("button", { name: /출고 내역 보기/ });
  await expect(open).toContainText("4명 · 3종 · 9 권 · 3 세트");
  await open.click();
  const modal = page.getByRole("dialog", { name: "출고 내역" });
  await expect(modal.getByRole("table").locator("tbody th")).toHaveText(names);
  await modal.screenshot({ path: info.outputPath("home-summary.png") });
  await page.keyboard.press("Escape");
  await expect(open).toBeFocused();
  await page.getByRole("tab", { name: "최근 입출고" }).click();
  const history = page.locator("#si-panel-history");
  const list = history.getByRole("table", { name: "입출고 전표" });
  const toggle = list.getByRole("button", { name: /4명 · 3종 · 9 권 · 3 세트/ });
  await expect(list.locator(".si-journal-row")).toHaveCount(2);
  await expect(list.locator(".si-history-single")).toContainText("15 권 · 5 세트");
  await toggle.click();
  const linesTable = list.getByRole("table", { name: "스티커 컬러링북 배부 내역" });
  await expect(linesTable.locator("tbody th")).toHaveText(names);
  await expect(linesTable.locator("tbody td:nth-child(2)")).toHaveText(["2 권", "1 권", "1 권", "3 권"]);
  await expect(linesTable.locator("tbody time")).toHaveText(["10:02", "10:08", "10:14", "10:21"]);
  await expect(list.locator(".si-issue-item")).toContainText("4명 · 7 권");
  const summary = width < 600 ? list.locator(".si-issue-card") : list;
  await summary.evaluate(node => node.scrollIntoView({ block: "center", behavior: "instant" }));
  await summary.screenshot({ path: info.outputPath("history-summary.png") });
  expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(1);
  const product = list.getByRole("button", { name: /색연필 12색/ });
  await product.click();
  await expect(product).toHaveAttribute("aria-pressed", "true");
  const voucher = list.getByRole("button", { name: "합성 라온 전표 보기" });
  await voucher.click();
  const detail = page.getByRole("dialog", { name: "입출고 전표 상세" });
  await expect(detail).toContainText("합성 라온");
  await expect(detail).toContainText("색연필 12색");
  await page.keyboard.press("Escape");
  await expect(voucher).toBeFocused();
  await expect(product).toHaveAttribute("aria-pressed", "true");
  await history.getByLabel("입출고 전표 찾기").fill("합성 라온");
  await expect(list).toContainText("1명 · 2종 · 3 권 · 3 세트");
  await expect(list).not.toContainText("합성 가람");
  expect(api.attempts).toEqual([]);
  expect(api.unexpected()).toEqual([]);
});
