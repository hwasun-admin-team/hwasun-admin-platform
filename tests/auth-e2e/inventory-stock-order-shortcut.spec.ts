import { expect, test, type Page } from "@playwright/test";
import { PDFDocument } from "pdf-lib";
import { encodeInventoryOrder, readInventoryOrder } from "../../src/inventory-orders";
import type { OpsRecord } from "../../src/operations-types";
import { goTo } from "../ui-navigation";
import { downloadedBytes } from "../document-support/files";
import { expectInventorySheets } from "../document-support/inventory-label-sheets";
import { actors, educationOrigin, projects } from "./education-shared-fixture";
import { mockInventoryDashboardReads } from "./inventory-dashboard-fixture";
import { mockInventoryReview, openInventoryReview, openInventoryWorkbench, reviewItems, reviewNames, reviewStock } from "./inventory-review-fixture";

async function mockInventoryWithDashboard(page: Page, writable = true) {
  const api = await mockInventoryReview(page, writable);
  await mockInventoryDashboardReads(page);
  return api;
}

test("a shortage opens a preselected order and subsequently its existing order detail", async ({ page }) => {
  const fixture = await mockInventoryWithDashboard(page);
  const state = fixture.data.get(projects.first)!;
  state.operations.items[0].data.minimumQuantity = 8;
  state.reorderIntents.push({ itemId: reviewItems[0], revision: 1, at: "2026-11-19T08:12:00Z", actorId: actors.a,
    status: "planned", note: "다음 수업 준비" });
  await openInventoryReview(page);
  const dashboard = page.getByRole("group", { name: "물품 요약 · 사용 중인 물품 기준" });
  await dashboard.getByRole("button", { name: /잔량 부족/ }).click();
  await page.getByRole("button", { name: "발주 작성", exact: true }).click();
  const draft = page.getByRole("dialog", { name: "발주 등록", exact: true });
  await expect(draft.getByRole("combobox", { name: "1번 품명", exact: true })).toHaveValue(reviewItems[0]);
  await expect(draft.getByLabel("1번 발주 메모", { exact: true })).toHaveValue("다음 수업 준비");
  await draft.getByLabel("1번 구입처", { exact: true }).fill("합성 문구점");
  await draft.getByLabel("1번 신청 수량", { exact: true }).fill("3");
  await draft.getByLabel("1번 단가", { exact: true }).fill("1700");
  await draft.getByRole("button", { name: "발주 내용 확인", exact: true }).click();
  await expect(draft.getByRole("alert")).toContainText("신청자");
  await expect(draft.getByRole("button", { name: "발주 등록 확정", exact: true })).toHaveCount(0);
  await draft.getByLabel("신청일자", { exact: true }).fill("2026-11-23");
  await draft.getByLabel("신청자", { exact: true }).fill("합성 신청자");
  await draft.getByRole("combobox", { name: "구분", exact: true }).selectOption({ label: "비품" });
  await draft.getByLabel("1번 비고", { exact: true }).fill("합성 비고");
  await draft.getByRole("button", { name: "발주 내용 확인", exact: true }).click();
  await expect(draft).toContainText("5,100");
  expect(fixture.attempts).toHaveLength(0);
  await draft.getByRole("button", { name: "발주 등록 확정", exact: true }).click();
  await expect(draft).toHaveCount(0);
  expect(readInventoryOrder(state.reorderIntents[0].note)).toMatchObject({
    itemId: reviewItems[0], quantity: 3, memo: "다음 수업 준비",
    request: { category: "비품", requester: "합성 신청자", requestedOn: "2026-11-23", lineNo: 1, quantity: 3, unitPrice: 1700, vendor: "합성 문구점", remarks: "합성 비고" },
  });
  await page.getByRole("tab", { name: "물품 대장", exact: true }).click();
  await dashboard.getByRole("button", { name: /잔량 부족/ }).click();
  await page.getByRole("button", { name: "진행 중 발주 보기", exact: true }).click();
  const detail = page.getByRole("dialog", { name: "발주 상세", exact: true });
  await expect(detail.getByRole("heading", { name: reviewNames[0] })).toBeVisible();
  await expect(detail).toContainText("합성 문구점");
  await detail.getByRole("button", { name: "구입신청서 보기", exact: true }).click();
  const sheet = page.getByRole("dialog", { name: "구입신청서 보기", exact: true });
  await expect(sheet).toContainText("합성 신청자");
  await expect(sheet).toContainText("합성 비고");
  expect(fixture.attempts).toHaveLength(1);
  expect(fixture.unexpected()).toEqual([]);
});

test("a checklist keeps the saved order when the second row fails and retries the outstanding row", async ({ page }) => {
  const api = await mockInventoryWithDashboard(page);
  const state = api.data.get(projects.first)!;
  state.operations.items[0].data.name = "[합성] 커피믹스 280개입";
  state.operations.items[1].data.name = "종이컵";
  const before = reviewItems.map(id => reviewStock(state, id));
  const writes: string[] = [];
  await page.route(educationOrigin + "/rest/v1/rpc/portal_inventory_field_command_v1", async route => {
    const command = route.request().postDataJSON().p_command;
    if (command.type !== "saveReorderIntent") return route.fallback();
    writes.push(command.id);
    if (writes.length === 2) {
      await route.fulfill({ status: 409, contentType: "application/json", json: { code: "40001", message: "Synthetic order conflict" } });
      return;
    }
    await route.fallback();
  });
  await openInventoryWorkbench(page);
  await page.getByRole("tab", { name: "발주 관리", exact: true }).click();
  await page.getByRole("button", { name: "발주 등록", exact: true }).click();
  const form = page.getByRole("dialog", { name: "발주 등록", exact: true });
  await expect(form.getByRole("checkbox", { name: /발주 선택$/ })).toHaveCount(24);
  await form.getByRole("checkbox", { name: "믹스 커피 발주 선택", exact: true }).check();
  await form.getByRole("checkbox", { name: "종이컵 발주 선택", exact: true }).check();
  await form.getByLabel("믹스 커피 구입처", { exact: true }).fill("합성 납품처 A");
  await form.getByLabel("종이컵 구입처", { exact: true }).fill("합성 납품처 B");
  await form.getByLabel("믹스 커피 발주 수량", { exact: true }).fill("3");
  await form.getByLabel("종이컵 발주 수량", { exact: true }).fill("2");
  await form.getByRole("button", { name: "발주 내용 확인", exact: true }).click();
  expect(writes).toHaveLength(0);
  await form.getByRole("button", { name: "발주 등록 확정", exact: true }).click();
  await expect.poll(() => writes.length).toBe(2);
  await expect(form).toBeVisible();
  expect(state.reorderIntents).toHaveLength(1);
  const confirmed = state.reorderIntents[0];
  expect(reviewItems.map(id => reviewStock(state, id))).toEqual(before);
  await form.getByRole("button", { name: "발주 등록 확정", exact: true }).click();
  await expect(form).toHaveCount(0);
  expect(writes).toHaveLength(3);
  expect(writes[2]).toBe(writes[1]);
  expect(state.reorderIntents).toHaveLength(2);
  expect(state.reorderIntents).toContainEqual(confirmed);
  expect(state.reorderIntents.map(row => readInventoryOrder(row.note))).toEqual(expect.arrayContaining([
    expect.objectContaining({ itemId: reviewItems[0], quantity: 3, vendor: "합성 납품처 A" }),
    expect.objectContaining({ itemId: reviewItems[1], quantity: 2, vendor: "합성 납품처 B" }),
  ]));
  expect(reviewItems.map(id => reviewStock(state, id))).toEqual(before);
  expect(api.unexpected()).toEqual([]);
});

test("two off-template purchases print as one original requisition after an order amendment", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const api = await mockInventoryWithDashboard(page);
  const state = api.data.get(projects.first)!;
  await openInventoryWorkbench(page);
  await page.getByRole("tab", { name: "발주 관리", exact: true }).click();
  await page.getByRole("button", { name: "발주 등록", exact: true }).click();
  const form = page.getByRole("dialog", { name: "발주 등록", exact: true });
  await form.getByRole("button", { name: "서식 외 구입신청서", exact: true }).click();
  await form.getByLabel("신청자", { exact: true }).fill("합성 담당자");
  await form.getByRole("combobox", { name: "구분", exact: true }).selectOption({ label: "사무용품" });
  await form.getByRole("button", { name: "품목 추가", exact: true }).click();
  for (const index of [0, 1]) {
    const line = String(index + 1) + "번 ";
    await form.getByLabel(line + "품명", { exact: true }).selectOption(reviewItems[index]);
    await form.getByLabel(line + "신청 수량", { exact: true }).fill(String(index + 2));
    await form.getByLabel(line + "단가", { exact: true }).fill(String((index + 1) * 1000));
    await form.getByLabel(line + "구입처", { exact: true }).fill("합성 공급처 " + String(index + 1));
  }
  await form.getByRole("button", { name: "발주 내용 확인", exact: true }).click();
  await expect(form).toContainText("8,000");
  await form.getByRole("button", { name: "발주 등록 확정", exact: true }).click();
  await expect(form).toHaveCount(0);
  expect(api.attempts.map(row => row.type)).toEqual(["saveReorderIntent", "saveReorderIntent"]);
  const requests = state.reorderIntents.map(intent => readInventoryOrder(intent.note)?.request).sort((a, b) => a!.lineNo - b!.lineNo);
  expect(requests[0]).toMatchObject({ lineNo: 1, quantity: 2, unitPrice: 1000 });
  expect(requests[1]).toMatchObject({ id: requests[0]?.id, lineNo: 2, quantity: 3, unitPrice: 2000 });
  await page.locator("#oi-refresh").click();
  const panel = page.getByRole("tabpanel", { name: "발주 관리", exact: true });
  const secondOrder = panel.getByRole("row").filter({ hasText: reviewNames[1] });
  await secondOrder.getByRole("button", { name: "상세", exact: true }).click();
  const detail = page.getByRole("dialog", { name: "발주 상세", exact: true });
  await detail.getByRole("button", { name: "발주 수정", exact: true }).click();
  const amendment = page.getByRole("dialog", { name: "발주 수정", exact: true });
  await amendment.getByLabel("거래처", { exact: true }).fill("변경된 공급처");
  await amendment.getByLabel("발주 수량", { exact: true }).fill("8");
  await amendment.getByRole("button", { name: "수정 저장", exact: true }).click();
  await expect(amendment).toHaveCount(0);
  state.operations.items[1].data.name = "이후 변경된 원장 품명";
  state.operations.items[1].data.unit = "상자";
  await page.locator("#oi-refresh").click();
  await secondOrder.getByRole("button", { name: "상세", exact: true }).click();
  await expect(detail).toContainText("변경된 공급처");
  await detail.getByRole("button", { name: "구입신청서 보기", exact: true }).click();
  const original = page.getByRole("dialog", { name: "구입신청서 보기", exact: true });
  const scrollRegion = original.getByRole("region", { name: "구입신청서 품목" });
  const bodyRows = scrollRegion.locator("tbody tr");
  await expect(bodyRows).toHaveCount(2);
  await expect(bodyRows.nth(0)).toContainText(reviewNames[0]);
  await expect(bodyRows.nth(1)).toContainText(reviewNames[1]);
  await expect(bodyRows.nth(1).locator("td")).toHaveText(["2", "2,000", "3 개", "6,000", "합성 공급처 2", requests[1]!.requestedOn, "합성 담당자", "—"]);
  await expect(scrollRegion.locator("tfoot")).toContainText("8,000 원");
  const metrics = await scrollRegion.evaluate(node => {
    node.scrollLeft = node.scrollWidth;
    return { left: node.scrollLeft, width: document.documentElement.scrollWidth, viewport: window.innerWidth };
  });
  expect(metrics.left).toBeGreaterThan(0);
  expect(metrics.width).toBeLessThanOrEqual(metrics.viewport + 1);

  // Keep the browser's print media active long enough to inspect the actual PDF.
  await page.evaluate(() => { window.print = () => {}; });
  await original.getByRole("button", { name: "구입신청서 인쇄·PDF", exact: true }).click();
  await page.emulateMedia({ media: "print" });
  const printSheet = page.locator("body > .si-request-print");
  await expect(printSheet).toBeVisible();
  await expect(page.locator("body > :not(.si-request-print):visible")).toHaveCount(0);
  await expect(printSheet.locator("tbody tr")).toHaveCount(2);
  await expect(printSheet.locator("tfoot")).toContainText("8,000 원");
  const pdf = await PDFDocument.load(await page.pdf({ preferCSSPageSize: true }));
  expect(pdf.getPageCount()).toBe(1);
  const sheet = pdf.getPage(0).getSize();
  expect(sheet.width).toBeCloseTo(842, 0);
  expect(sheet.height).toBeCloseTo(595, 0);
  await page.emulateMedia({ media: "screen" });
  await expect(printSheet).toHaveCount(0);
  await expect(original.getByRole("table", { name: "2개 품목 · 금액 단위 원" })).toBeVisible();
  expect(api.unexpected()).toEqual([]);
});

test("a reader can open the existing stockout order but cannot start an order from a shortage", async ({ page }) => {
  const fixture = await mockInventoryWithDashboard(page, false);
  const state = fixture.data.get(projects.first)!;
  state.operations.items[0].data.minimumQuantity = 8;
  state.reorderIntents.push({ itemId: reviewItems[2], revision: 2, actorId: actors.a, at: "2026-11-19T08:12:00Z", status: "ordered",
    note: encodeInventoryOrder({ id: "993a4966-327c-4503-9d92-08e3375ea212", itemId: reviewItems[2], vendor: "합성 공급처",
      quantity: 1, orderedOn: "2026-11-19", dueOn: "", memo: "" }) });
  await openInventoryReview(page);
  const dashboard = page.getByRole("group", { name: "물품 요약 · 사용 중인 물품 기준" });
  await dashboard.getByRole("button", { name: /잔량 부족/ }).click();
  await expect(page.getByRole("button", { name: "발주 작성", exact: true })).toHaveCount(0);
  await dashboard.getByRole("button", { name: /품절/ }).click();
  await page.getByRole("button", { name: "진행 중 발주 보기", exact: true }).click();
  const detail = page.getByRole("dialog", { name: "발주 상세", exact: true });
  await expect(detail.getByText(/합성 공급처/)).toBeVisible();
  await expect(detail.getByRole("button", { name: "발주 수정", exact: true })).toHaveCount(0);
  await expect(detail.getByRole("button", { name: "입고 검수", exact: true })).toHaveCount(0);
  expect(fixture.attempts).toHaveLength(0);
  expect(fixture.unexpected()).toEqual([]);
});

for (const width of [1109, 390]) test(`the read-only workbench separates stock changes and links supply shortages to labels at ${width}px`, async ({ page }) => {
  await page.setViewportSize({ width, height: 901 });
  const api = await mockInventoryWithDashboard(page, false);
  const state = api.data.get(projects.first)!;
  state.stockExpiries = [];
  const learnerId = "86000000-0000-4000-8000-000000000001";
  const audit = { revision: 1, updatedAt: "2026-11-19T08:12:00Z", updatedBy: actors.a };
  state.operations.learners.push({ ...audit, id: learnerId, data: {
    institutionNumber: "", name: "수령인", status: "active", phone: "", guardianName: "", guardianPhone: "", notes: "",
  } });
  const [office, consumable, book] = state.operations.items;
  office.data.minimumQuantity = 8;
  consumable.data.minimumQuantity = 12;
  book.data.minimumQuantity = 6;
  state.itemMetadata[0].category = "행정 > 운영 > 사무용품";
  state.itemMetadata[1].category = "교육 > 수업 > 소모품";
  state.itemMetadata[2].category = "교육 > 수업 > 도서";
  for (const [index, [kind, itemId, quantity, voided]] of ([
    ["issue", office.id, 3, false], ["return", consumable.id, 1, false],
    ["adjust", book.id, 2, false], ["issue", book.id, 7, true],
  ] as const).entries()) {
    const movement: OpsRecord<"movement"> = { ...audit, id: `86000000-0000-4000-8000-00000000001${index}`,
      data: { date: "2026-11-19", itemId, quantity, kind, learnerId: kind === "adjust" ? null : learnerId, reason: "합성 처리" } };
    if (!voided) state.operations.movements.push(movement);
    state.transactions.push({ entity: "movement", record: movement, voided });
  }
  await openInventoryWorkbench(page);
  await expect(page.locator(".foundation-context, .admin-breadcrumb, .admin-environment-note")).toHaveCount(0);
  await expect(page.locator(".admin-footer").getByRole("link", { name: "개인정보 처리 안내", exact: true })).toHaveAttribute("href", "/privacy.html");
  await expect(page.getByText("로그인한 계정의 회원 권한을 확인합니다.", { exact: true })).toHaveCount(0);
  const changes = page.getByRole("region", { name: "최근 변화", exact: true });
  await expect(changes).not.toContainText("구분별 최근");
  const expiry = page.getByRole("region", { name: "소비기한 임박" });
  await expect(expiry).toContainText(/0\s*건/);
  await expect(expiry).not.toContainText("소비기한이 임박한 품목이 없습니다.");
  await expect(page.getByRole("button", { name: "휴지통", exact: true })).toHaveCount(0);
  const incoming = changes.getByRole("region", { name: "입고 요약", exact: true });
  const outgoing = changes.getByRole("region", { name: "출고 요약", exact: true });
  await expect(incoming.locator("time")).toHaveText(["2026-11-19", "2026-11-18"]);
  const latestReceipt = incoming.getByRole("listitem").first();
  await expect(latestReceipt).toContainText("반납");
  await expect(latestReceipt).toContainText(reviewNames[1]);
  await expect(latestReceipt).toContainText(/1\s*개/);
  await expect(outgoing).toContainText("2026-11-19");
  await expect(outgoing).toContainText(reviewNames[0]);
  await expect(outgoing).toContainText(/3\s*개/);
  await expect(outgoing).not.toContainText(reviewNames[1]);
  await expect(changes).not.toContainText(reviewNames[2]);
  const shortages = page.getByRole("region", { name: "수량 부족" });
  await expect(shortages.locator(".si-workbench-row").filter({ hasText: reviewNames[0] })).toBeVisible();
  await expect(shortages.locator(".si-workbench-row").filter({ hasText: reviewNames[1] })).toBeVisible();
  await expect(shortages).not.toContainText(reviewNames[2]);
  await latestReceipt.getByRole("button", { name: /입고 전표 보기/ }).click();
  const detail = page.getByRole("dialog", { name: "입출고 전표 상세", exact: true });
  await expect(detail).toContainText(reviewNames[1]);
  await expect(detail).toContainText("반납");
  await detail.press("Escape");
  await page.getByRole("tab", { name: "작업 홈", exact: true }).click();
  await changes.getByRole("button", { name: "전체 전표" }).click();
  await expect(page.getByRole("tab", { name: "최근 입출고", exact: true })).toHaveAttribute("aria-selected", "true");
  await page.getByRole("tab", { name: "물품 라벨 인쇄", exact: true }).click();
  const labels = page.getByRole("tabpanel", { name: "물품 라벨 인쇄", exact: true });
  await labels.getByRole("checkbox", { name: reviewNames[1] + " 라벨 선택" }).check();
  const review = page.getByRole("dialog", { name: "라벨 출력 대상 확인" });
  await labels.locator("#si-label-review-open").click();
  await review.locator(".si-product-copies").fill("3");
  await review.press("Escape");
  await page.getByRole("tab", { name: "작업 홈", exact: true }).click();
  await shortages.locator(".si-workbench-row").filter({ hasText: reviewNames[0] }).click();
  const stock = page.getByRole("tabpanel", { name: "물품 대장" });
  const item = stock.locator(`tbody.si-stock-row[data-item-id="${reviewItems[0]}"]`);
  await expect(item.locator(".si-stock-detail")).toBeVisible();
  await expect(item.getByRole("button", { name: "배부 입력", exact: true })).toHaveCount(0);
  const preview = item.getByRole("button", { name: "라벨 확인", exact: true });
  await preview.click();
  await expect(review.locator("tbody tr")).toHaveCount(1);
  await expect(review).toContainText(reviewNames[0]);
  await expect(review).not.toContainText(reviewNames[1]);
  await expect(review.locator(".si-product-copies")).toHaveValue("1");
  await review.locator(".si-product-copies").fill("2");
  // The synthetic PDF must contain only the previewed item, even with three other copies queued.
  const download = page.waitForEvent("download");
  await review.locator("#si-selected-product-pdf").click();
  await expectInventorySheets(await downloadedBytes(await download), [{ kind: "product", items: 2, distinctItems: 1 }]);
  await expect(review.getByRole("button", { name: /확인 닫기$/ })).toBeEnabled();
  await review.press("Escape");
  await expect(preview).toBeFocused();
  await stock.getByRole("button", { name: "라벨 선택", exact: true }).click();
  await expect(stock.getByRole("button", { name: "출력 대상 확인 · 1종" })).toBeEnabled();
  await expect(item.getByRole("checkbox")).not.toBeChecked();
  await stock.getByRole("button", { name: "라벨 선택 마치기" }).click();
  await item.getByRole("button", { name: "라벨 출력 목록에 추가" }).click();
  await expect(labels.getByRole("checkbox", { name: reviewNames[1] + " 라벨 선택" })).toBeChecked();
  await expect(labels.getByRole("checkbox", { name: reviewNames[0] + " 라벨 선택" })).toBeChecked();
  await expect(labels.getByRole("checkbox", { name: reviewNames[2] + " 라벨 선택" })).not.toBeChecked();
  await labels.locator("#si-label-review-open").click();
  await expect(review.getByLabel(reviewNames[1] + " 부착용 매수")).toHaveValue("3");
  await expect(review.getByLabel(reviewNames[0] + " 부착용 매수")).toHaveValue("1");
  await review.press("Escape");
  await goTo(page, "내 계정");
  await expect(page).toHaveURL(/view=account(?:&|$)/);
  await expect(page.locator(".admin-breadcrumb, .admin-environment-note")).toHaveCount(0);
  await expect(page.locator(".admin-footer")).toBeAttached();
  expect(api.attempts).toHaveLength(0);
  expect(api.unexpected()).toEqual([]);
});
