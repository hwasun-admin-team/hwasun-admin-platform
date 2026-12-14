import { readFile } from "node:fs/promises";
import { expect, test, type Locator } from "@playwright/test";
import type { OpsRecord } from "../../src/operations-types";
import type { InventorySnapshot } from "../../src/smart-inventory-types";
import { projects } from "./education-shared-fixture";
import { mockInventoryReview, openInventoryReview, reviewItems, reviewNames } from "./inventory-review-fixture";

async function downloadCsv(button: Locator) {
  const download = button.page().waitForEvent("download");
  await button.click();
  const file = await download;
  expect(file.suggestedFilename()).toMatch(/\.csv$/i);
  const bytes = await readFile((await file.path())!);
  expect(bytes.subarray(0, 3)).toEqual(Buffer.from([0xef, 0xbb, 0xbf]));
  return bytes.subarray(3).toString("utf8").trimEnd().split(/\r?\n/);
}

function addPurchase(snapshot: InventorySnapshot, number: number, date: string, itemId: string, vendor: string, voided = false) {
  const record: OpsRecord<"purchase"> = {
    id: `85000000-0000-4000-8000-${String(number).padStart(12, "0")}`, revision: 1,
    updatedAt: date + "T03:00:00Z", updatedBy: snapshot.actorId,
    data: { date, vendor, reference: "표본-" + number, evidenceId: null, documentType: "manual", notes: "",
      lines: [{ itemId, quantity: 1, unitPrice: 500 }] },
  };
  if (!voided) snapshot.operations.purchases.push(record);
  snapshot.transactions.push({ entity: "purchase", record, voided, priceKnown: [true] });
}

for (const [device, width] of [["desktop", 1440], ["mobile", 390]] as const) test.describe(`inventory reporting · ${device}`, () => {
  test.use({ viewport: { width, height: 900 } });

  test("a dashboard day opens only its confirmed slips and keeps recipient IDs out of exports", async ({ page }) => {
    const api = await mockInventoryReview(page, false);
    const state = api.data.get(projects.first)!;
    const date = new Intl.DateTimeFormat("sv-SE", { timeZone: "Asia/Seoul" }).format(Date.now() - 86_400_000);
    state.operations.purchases = [];
    state.transactions = [];
    addPurchase(state, 1, date, reviewItems[0], "합성 확인 거래");
    addPurchase(state, 2, date, reviewItems[0], "합성 취소 거래", true);
    const learnerId = "86000000-0000-4000-8000-000000000001";
    const audit = { revision: 1, updatedAt: date + "T03:00:00Z", updatedBy: state.actorId };
    state.operations.learners.push({ ...audit, id: learnerId, data: { institutionNumber: "", name: "수령인", status: "active",
      phone: "", guardianName: "", guardianPhone: "", notes: "" } });
    for (const [index, kind] of (["issue", "return", "adjust"] as const).entries()) {
      const record: OpsRecord<"movement"> = { ...audit, id: `86000000-0000-4000-8000-00000000001${index}`,
        data: { itemId: reviewItems[0], date, kind, quantity: 1, learnerId: kind === "adjust" ? null : learnerId, reason: "합성 재고 처리" } };
      state.operations.movements.push(record);
      state.transactions.push({ entity: "movement", record, voided: false });
    }
    await openInventoryReview(page);
    const more = page.locator("#si-panel-stock").getByRole("button", { name: "더보기", exact: true });
    await more.click();
    const openTrend = page.getByRole("button", { name: "입출고 내역 그래프", exact: true });
    await openTrend.click();
    const dialog = page.getByRole("dialog");
    await expect(dialog).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(dialog).toHaveCount(0);
    await expect(more).toBeFocused();
    await more.click();
    await openTrend.click();
    const trend = page.getByRole("dialog");
    await trend.getByText("날짜별 건수", { exact: true }).click();
    const days = trend.getByRole("table").locator("tbody tr");
    await expect(days).toHaveCount(14);
    await expect(days.filter({ hasText: date }).getByRole("cell")).toHaveText(["1", "1", "1", "1"]);
    await trend.getByRole("button", { name: date + " 전표 보기" }).click();
    const history = page.locator("#si-panel-history");
    await expect(history.getByLabel("시작일")).toHaveValue(date);
    await expect(history.getByLabel("종료일")).toHaveValue(date);
    await expect(history.getByLabel("취소된 전표 제외")).toBeChecked();
    await expect(history.getByRole("table", { name: "입출고 전표" }).locator("tbody tr")).toHaveCount(4);
    await expect(history.locator('.si-journal-direction[data-flow="out"]')).toHaveText("출고 · 배부·대여");
    await expect(history.locator('.si-journal-direction[data-flow="in"]')).toHaveCount(3);
    await expect(page.locator("#si-notice, .si-stats, .si-amount")).toHaveCount(0);
    const [, ...confirmed] = await downloadCsv(history.getByRole("button", { name: "엑셀용 검색 결과 내려받기" }));
    expect(confirmed).toHaveLength(4);
    expect(confirmed.join("\n")).toContain("수령인 확인 범위 밖");
    expect(confirmed.join("\n")).not.toContain(learnerId);
    expect(confirmed.join("\n")).not.toContain("합성 취소 거래");
    expect(api.attempts).toEqual([]);
    expect(api.unexpected()).toEqual([]);
  });

  test("a reader downloads a filtered shortage and follows its exact product code to receipt lines", async ({ page }) => {
    const api = await mockInventoryReview(page, false);
    const state = api.data.get(projects.first)!;
    state.operations.items[0].data.minimumQuantity = 9;
    state.operations.items[0].data.spec = "=1+2";
    state.operations.items[1].data.name = reviewNames[0];
    addPurchase(state, 1, "2026-11-18", reviewItems[1], "동명 물품 전용");
    await openInventoryReview(page);
    const stock = page.locator("#si-panel-stock");
    await stock.getByRole("button", { name: /잔량 부족/ }).click();
    await stock.getByRole("searchbox", { name: "물품 찾기" }).fill("26110041");
    await page.locator("#si-panel-stock").getByRole("button", { name: "더보기", exact: true }).click();
    const exportButton = stock.getByRole("button", { name: "엑셀용 목록 내려받기" });
    const [header, ...rows] = await downloadCsv(exportButton);
    expect(header).toContain("최소 수량 부족분");
    expect(rows).toHaveLength(1);
    expect(rows[0]).toContain("26110041");
    expect(rows[0]).toContain("'=1+2");
    expect(rows[0]).not.toContain("26110042");
    await stock.getByRole("searchbox").fill("합성 미등록 물품");
    await stock.getByRole("button", { name: "더보기", exact: true }).click();
    await expect(exportButton).toBeDisabled();
    await stock.getByRole("button", { name: "더보기", exact: true }).click();
    await stock.getByRole("searchbox").fill("26110041");
    await stock.locator(`tbody.si-stock-row[data-item-id="${reviewItems[0]}"] summary`).click();
    await stock.getByRole("button", { name: "이 물품 입출고 이력" }).click();
    const history = page.locator("#si-panel-history");
    await expect(history.getByRole("table", { name: "입출고 전표" }).locator("tbody tr")).toHaveCount(1);
    await expect(history).not.toContainText("동명 물품 전용");
    const [, ...selectedLines] = await downloadCsv(history.getByRole("button", { name: "엑셀용 검색 결과 내려받기" }));
    expect(selectedLines).toHaveLength(1);
    expect(selectedLines[0]).toContain("26110041");
    expect(selectedLines[0]).not.toContain("26110042");
    expect(api.attempts).toEqual([]);
    expect(api.unexpected()).toEqual([]);
  });

  test("date, type and search export every matching receipt beyond the first 50 visible rows", async ({ page }) => {
    const api = await mockInventoryReview(page, false);
    const state = api.data.get(projects.first)!;
    for (let index = 1; index <= 53; index++) addPurchase(state, index, "2026-11-19", reviewItems[0], "합성 내보내기");
    addPurchase(state, 54, "2026-11-18", reviewItems[0], "합성 내보내기");
    addPurchase(state, 55, "2026-11-20", reviewItems[0], "다른 거래처");
    await openInventoryReview(page);
    await page.locator("#si-tab-history").click();
    const history = page.locator("#si-panel-history");
    await history.getByLabel("조회 기간").selectOption({ label: "직접 지정" });
    await history.getByLabel("시작일").fill("2026-11-19");
    await history.getByLabel("종료일").fill("2026-11-20");
    await history.getByLabel("입출고 구분").selectOption({ label: "입고" });
    const search = history.getByRole("searchbox", { name: "입출고 전표 찾기" });
    await search.fill("합성 내보내기");
    const tableRows = history.getByRole("table", { name: "입출고 전표" }).locator("tbody tr");
    await expect(tableRows).toHaveCount(50);
    const exportButton = history.getByRole("button", { name: "엑셀용 검색 결과 내려받기" });
    const [header, ...rows] = await downloadCsv(exportButton);
    expect(header).toContain("거래처·수령인");
    expect(rows).toHaveLength(53);
    expect(rows.every(line => line.includes("2026-11-19") && line.includes("합성 내보내기"))).toBe(true);
    expect(rows.join("\n")).toContain("표본-53");
    await history.getByRole("button", { name: /전표 더 보기/ }).click();
    await expect(tableRows).toHaveCount(53);
    await search.fill("거래처 없음");
    await expect(exportButton).toBeDisabled();
    expect(api.attempts).toEqual([]);
    expect(api.unexpected()).toEqual([]);
  });
});
