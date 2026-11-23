import { expect, test } from "@playwright/test";
import { encodeInventoryOrder, readInventoryOrder } from "../../src/inventory-orders";
import { actors, projects } from "./education-shared-fixture";
import { mockInventoryReview, openInventoryReview, openInventoryWorkbench, reviewItems, reviewNames } from "./inventory-review-fixture";

test("a shortage opens a preselected order and subsequently its existing order detail", async ({ page }) => {
  const fixture = await mockInventoryReview(page);
  const state = fixture.data.get(projects.first)!;
  state.operations.items[0].data.minimumQuantity = 8;
  state.reorderIntents.push({ itemId: reviewItems[0], revision: 1, at: "2026-11-19T08:12:00Z", actorId: actors.a,
    status: "planned", note: "다음 수업 준비" });
  await openInventoryReview(page);
  const dashboard = page.getByRole("group", { name: "재고 요약 · 사용 중인 물품 기준" });
  await dashboard.getByRole("button", { name: /잔량 부족/ }).click();
  await page.getByRole("button", { name: "발주 작성", exact: true }).click();
  const draft = page.getByRole("dialog", { name: "발주 등록", exact: true });
  await expect(draft.getByRole("combobox", { name: "물품", exact: true })).toHaveValue(reviewItems[0]);
  await expect(draft.getByLabel("발주 메모")).toHaveValue("다음 수업 준비");
  expect(fixture.attempts).toHaveLength(0);
  await draft.getByLabel("거래처", { exact: true }).fill("합성 문구점");
  await draft.getByLabel("발주 수량").fill("3");
  await draft.getByRole("button", { name: "발주 저장" }).click();
  await expect(draft).toHaveCount(0);
  expect(readInventoryOrder(state.reorderIntents[0].note)).toMatchObject({ itemId: reviewItems[0], quantity: 3 });
  await page.getByRole("tab", { name: "재고 대장", exact: true }).click();
  await dashboard.getByRole("button", { name: /잔량 부족/ }).click();
  await page.getByRole("button", { name: "진행 중 발주 보기", exact: true }).click();
  const detail = page.getByRole("dialog", { name: "발주 상세", exact: true });
  await expect(detail.getByRole("heading", { name: reviewNames[0] })).toBeVisible();
  await expect(detail.getByText(/합성 문구점/)).toBeVisible();
  expect(fixture.attempts).toHaveLength(1);
  expect(fixture.unexpected()).toEqual([]);
});

test("a reader can open the existing stockout order but cannot start an order from a shortage", async ({ page }) => {
  const fixture = await mockInventoryReview(page, false);
  const state = fixture.data.get(projects.first)!;
  state.operations.items[0].data.minimumQuantity = 8;
  state.reorderIntents.push({ itemId: reviewItems[2], revision: 2, actorId: actors.a, at: "2026-11-19T08:12:00Z", status: "ordered",
    note: encodeInventoryOrder({ id: "993a4966-327c-4503-9d92-08e3375ea212", itemId: reviewItems[2], vendor: "합성 공급처",
      quantity: 1, orderedOn: "2026-11-19", dueOn: "", memo: "" }) });
  await openInventoryReview(page);
  const dashboard = page.getByRole("group", { name: "재고 요약 · 사용 중인 물품 기준" });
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

test("the read-only workbench links a pending order and a shortage to the exact ledger item and its label", async ({ page }) => {
  const api = await mockInventoryReview(page, false);
  const state = api.data.get(projects.first)!;
  const order = {
    id: "993a4966-327c-4503-9d92-08e3375ea212", itemId: reviewItems[0], vendor: "합성 발주 거래처",
    quantity: 7, orderedOn: "2026-11-19", dueOn: "", memo: "",
  };
  state.reorderIntents.push({ itemId: order.itemId, revision: 1, actorId: actors.a, at: "2026-11-19T08:12:00Z",
    status: "ordered", note: encodeInventoryOrder(order) });
  await openInventoryWorkbench(page);
  const pending = page.getByRole("region", { name: "미입고·부분 입고" });
  const shortages = page.getByRole("region", { name: "재고 부족" });
  await expect(pending.getByRole("button", { name: /합성 발주 거래처/ })).toContainText(reviewNames[0]);
  await expect(shortages.getByRole("button", { name: new RegExp(reviewNames[2]) })).toBeVisible();
  await expect(shortages).not.toContainText(reviewNames[1]);

  await pending.getByRole("button", { name: /합성 발주 거래처/ }).click();
  const details = page.getByRole("dialog", { name: "발주 상세", exact: true });
  await expect(details.getByRole("heading", { name: reviewNames[0] })).toBeVisible();
  await expect(details.getByRole("button", { name: "입고 검수", exact: true })).toHaveCount(0);
  await details.getByRole("button", { name: "발주 상세 닫기", exact: true }).click();
  await page.getByRole("tab", { name: "재고 현황(라벨링)", exact: true }).click();
  const labels = page.getByRole("tabpanel", { name: "재고 현황(라벨링)", exact: true });
  await labels.getByRole("checkbox", { name: reviewNames[1] + " 라벨 선택" }).check();
  await page.getByRole("tab", { name: "작업 홈", exact: true }).click();
  await shortages.getByRole("button", { name: new RegExp(reviewNames[2]) }).click();
  const stock = page.getByRole("tabpanel", { name: "재고 대장" });
  const item = stock.locator(".si-stock-item").filter({ has: page.locator("summary strong", { hasText: reviewNames[2] }) });
  await expect(item.locator(".si-stock-detail")).toBeVisible();
  await item.getByRole("button", { name: "라벨 출력 목록에 추가" }).click();
  await expect(labels.getByRole("checkbox", { name: reviewNames[1] + " 라벨 선택" })).toBeChecked();
  await expect(labels.getByRole("checkbox", { name: reviewNames[2] + " 라벨 선택" })).toBeChecked();
  await expect(labels.getByRole("checkbox", { name: reviewNames[0] + " 라벨 선택" })).not.toBeChecked();
  expect(api.attempts).toHaveLength(0);
  expect(api.unexpected()).toEqual([]);
});
