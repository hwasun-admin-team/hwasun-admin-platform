import { expect, test } from "@playwright/test";
import { encodeInventoryOrder, inventoryOrderReceiptTarget, inventoryOrderRows, lockOrderForReceipt, readInventoryOrder } from "../../src/inventory-orders";
import { actors, educationOrigin, projects } from "./education-shared-fixture";
import { mockInventoryReview, openInventoryReview, reviewItems } from "./inventory-review-fixture";

const order = {
  id: "993a4966-327c-4503-9d92-08e3375ea212", itemId: reviewItems[0], vendor: "합성 공급처", quantity: 3,
  orderedOn: "2026-11-19", dueOn: "2026-11-22", memo: "합성 발주 메모",
};

test("발주 한 건의 QR 확인은 기존 출력 목록과 부착 매수를 바꾸지 않는다", async ({ page }) => {
  const api = await mockInventoryReview(page);
  const state = api.data.get(projects.first)!;
  const note = encodeInventoryOrder({ ...order, quantity: 5 });
  state.reorderIntents.push({ itemId: order.itemId, revision: 1, at: "2026-11-19T08:12:00Z",
    actorId: actors.a, status: "ordered", note });
  const purchase = state.operations.purchases[0];
  purchase.id = order.id.slice(0, -1) + "3"; // First receipt slot for the fixture order.
  purchase.data.notes = note;
  purchase.data.lines = purchase.data.lines.slice(0, 1);
  const transaction = state.transactions[0];
  if (transaction.entity !== "purchase") throw new Error("Expected synthetic receipt");
  transaction.record = structuredClone(purchase);
  transaction.priceKnown = [true];
  let downloads = 0;
  page.on("download", () => downloads++);
  await openInventoryReview(page);
  await page.locator("#si-tab-items").click();
  const a = page.locator("#si-print-item-" + reviewItems[1]);
  const b = page.locator("#si-print-item-" + order.itemId);
  await a.check();
  const review = page.getByRole("dialog", { name: "라벨 출력 대상 확인" });
  await page.locator("#si-label-review-open").click();
  await review.locator(".si-product-copies").fill("3");
  await page.keyboard.press("Escape");
  await page.locator("#si-tab-orders").click();
  await page.getByRole("button", { name: /전체 발주/ }).click();
  await page.getByRole("row").filter({ hasText: order.vendor }).getByRole("button", { name: "상세", exact: true }).click();
  await page.getByRole("button", { name: "QR 라벨 확인", exact: true }).click();
  await expect(review.locator("tbody tr")).toHaveCount(1);
  await expect(review.locator("tbody td").first()).toHaveText("41");
  await expect(review).toContainText(state.operations.items[0].data.name);
  await expect(review).not.toContainText(state.operations.items[1].data.name);
  await review.locator(".si-product-copies").fill("2");
  await review.locator("#si-selected-product-option").check();
  await page.keyboard.press("Escape");
  await expect(a).toBeChecked();
  await expect(b).not.toBeChecked();
  await page.locator("#si-label-review-open").click();
  await expect(review.locator(".si-product-copies")).toHaveValue("3");
  await expect(review.locator("#si-selected-product-option")).not.toBeChecked();
  expect(downloads).toBe(0);
  expect(api.attempts).toHaveLength(0);
  expect(api.unexpected()).toEqual([]);
});

test("amends the same open order and a concurrent first-receipt lock protects its terms without changing stock", async ({ page }) => {
  const fixture = await mockInventoryReview(page);
  const state = fixture.data.get(projects.first)!;
  state.reorderIntents.push({ itemId: order.itemId, revision: 1, at: "2026-11-19T08:12:00Z", actorId: actors.a,
    status: "ordered", note: encodeInventoryOrder(order) });
  const purchases = state.operations.purchases.length;
  await openInventoryReview(page);
  await page.getByRole("tab", { name: "발주 관리", exact: true }).click();
  const row = page.getByRole("row").filter({ hasText: order.vendor });
  await row.getByRole("button", { name: "상세", exact: true }).click();
  const detail = page.getByRole("dialog", { name: "발주 상세", exact: true });
  await detail.getByRole("button", { name: "발주 수정", exact: true }).click();
  const edit = page.getByRole("dialog", { name: "발주 수정", exact: true });
  await expect(edit.getByRole("combobox", { name: "물품", exact: true })).toBeDisabled();
  await expect(edit.getByLabel("발주일", { exact: true })).toBeDisabled();
  await edit.getByLabel("발주 수량", { exact: true }).fill("8");
  await edit.getByRole("button", { name: "수정 저장", exact: true }).click();
  await expect(edit).toHaveCount(0);
  expect(readInventoryOrder(state.reorderIntents[0].note)).toMatchObject({ id: order.id, quantity: 8, itemId: order.itemId, memo: order.memo });
  await row.getByRole("button", { name: "상세", exact: true }).click();
  await detail.getByRole("button", { name: "발주 수정", exact: true }).click();
  await edit.getByLabel("발주 수량", { exact: true }).fill("1");
  // Another authorized operator starts a receipt while the first editor is open.
  const target = inventoryOrderReceiptTarget(inventoryOrderRows(state)[0])!;
  const seal = lockOrderForReceipt(state, target)!;
  state.reorderIntents[0] = { ...state.reorderIntents[0], note: seal.note, revision: state.reorderIntents[0].revision + 1 };
  state.revision++;
  await edit.getByRole("button", { name: "수정 저장", exact: true }).click();
  await expect(edit).toHaveCount(0);
  await page.locator("#oi-refresh").click();
  await row.getByRole("button", { name: "상세", exact: true }).click();
  await expect(detail.getByRole("button", { name: "발주 수정", exact: true })).toHaveCount(0);
  expect(state.operations.purchases.length).toBe(purchases);
  expect(readInventoryOrder(state.reorderIntents[0].note)?.quantity).toBe(8);
  expect(fixture.unexpected()).toEqual([]);
});

test("an inventory reader can inspect an order while create, amend and receive actions stay unavailable", async ({ page }) => {
  const fixture = await mockInventoryReview(page, false);
  const state = fixture.data.get(projects.first)!;
  state.closedOrders = [];
  state.reorderIntents.push({ itemId: order.itemId, revision: 1, at: "2026-11-19T08:12:00Z", actorId: actors.a,
    status: "ordered", note: encodeInventoryOrder(order) });
  await openInventoryReview(page);
  await page.getByRole("tab", { name: "발주 관리", exact: true }).click();
  const panel = page.getByRole("tabpanel", { name: "발주 관리", exact: true });
  await expect(panel.getByRole("button", { name: "발주 등록", exact: true })).toHaveCount(0);
  await expect(panel.getByRole("button", { name: "입고 검수", exact: true })).toHaveCount(0);
  await panel.getByRole("button", { name: "주간 발주표 조회", exact: true }).click();
  const preview = page.getByRole("dialog", { name: "발주 서식 조회", exact: true });
  await expect(preview.getByRole("checkbox", { name: "A4 용지 발주 선택", exact: true })).toBeDisabled();
  await preview.getByRole("button", { name: "서식 외 구입신청서", exact: true }).click();
  await expect(preview.getByLabel("1번 품명", { exact: true })).toBeDisabled();
  await expect(preview.getByRole("button", { name: "발주 내용 확인", exact: true })).toHaveCount(0);
  await preview.press("Escape");
  await panel.getByRole("button", { name: "상세", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "발주 상세", exact: true });
  await expect(dialog.getByText(order.memo)).toBeVisible();
  await expect(dialog.getByRole("button", { name: "발주 수정", exact: true })).toHaveCount(0);
  await expect(dialog.getByRole("button", { name: "입고 검수", exact: true })).toHaveCount(0);
  await expect(dialog.getByRole("button", { name: "미입고 잔량 종결", exact: true })).toHaveCount(0);
  expect(fixture.attempts).toHaveLength(0);
  expect(fixture.unexpected()).toEqual([]);
});

test("closing an undelivered order preserves its terms and reason after the same product is ordered again", async ({ page }) => {
  const fixture = await mockInventoryReview(page);
  const state = fixture.data.get(projects.first)!;
  state.operations.items[0].data.name = "종이컵";
  state.closedOrders = [];
  state.reorderIntents.push({ itemId: order.itemId, revision: 1, at: "2026-11-19T08:12:00Z", actorId: actors.a,
    status: "ordered", note: encodeInventoryOrder(order) });
  const purchases = state.operations.purchases.length;
  await openInventoryReview(page);
  await page.getByRole("tab", { name: "발주 관리", exact: true }).click();
  const panel = page.getByRole("tabpanel", { name: "발주 관리" });
  await panel.getByRole("button", { name: "상세", exact: true }).click();
  await page.getByRole("button", { name: "미입고 잔량 종결", exact: true }).click();
  const closing = page.getByRole("dialog", { name: "미입고 잔량 종결", exact: true });
  const confirm = closing.getByRole("button", { name: "잔량 종결 확정", exact: true });
  await expect(confirm).toBeDisabled();
  await closing.getByLabel("종결 사유", { exact: true }).fill("합성 공급 중단");
  await confirm.click();
  await expect(closing).toHaveCount(0);
  await expect(panel.getByRole("button", { name: "잔량 종결 1건" })).toBeVisible();
  await expect(panel.getByRole("button", { name: "입고 검수", exact: true })).toHaveCount(0);
  await panel.getByRole("button", { name: "발주 등록", exact: true }).click();
  const create = page.getByRole("dialog", { name: "발주 등록", exact: true });
  await create.getByRole("checkbox", { name: "종이컵 발주 선택", exact: true }).check();
  await create.getByLabel("종이컵 구입처", { exact: true }).fill("합성 대체 공급처");
  await create.getByLabel("종이컵 발주 수량", { exact: true }).fill("7");
  await create.getByRole("button", { name: "발주 내용 확인", exact: true }).click();
  await create.getByRole("button", { name: "발주 등록 확정", exact: true }).click();
  await expect(create).toHaveCount(0);
  expect(state.operations.purchases.length).toBe(purchases);
  expect(state.closedOrders?.[0]).toMatchObject({ orderId: order.id, reason: "합성 공급 중단", receivedQuantity: 0 });
  expect(readInventoryOrder(state.reorderIntents[0].note)).toMatchObject({ vendor: "합성 대체 공급처", quantity: 7, memo: "" });
  await panel.getByRole("button", { name: "잔량 종결 1건" }).click();
  await panel.getByRole("button", { name: "상세", exact: true }).click();
  const detail = page.getByRole("dialog", { name: "발주 상세", exact: true });
  await expect(detail.getByText("종결 사유 · 합성 공급 중단")).toBeVisible();
  await expect(detail.getByText(/종결 수량 3 개/)).toBeVisible();
  await page.context().grantPermissions(["clipboard-read", "clipboard-write"]);
  await detail.getByRole("button", { name: "발주서 복사", exact: true }).click();
  await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toContain("종결 사유 합성 공급 중단");
  await expect(detail.getByRole("button", { name: "입고 검수", exact: true })).toHaveCount(0);
  expect(fixture.unexpected()).toEqual([]);
});

test("a rejected close keeps the entered reason and shows the ledger conflict inside its dialog", async ({ page }) => {
  const fixture = await mockInventoryReview(page);
  const state = fixture.data.get(projects.first)!;
  state.closedOrders = [];
  state.reorderIntents.push({ itemId: order.itemId, revision: 1, at: "2026-11-19T08:12:00Z", actorId: actors.a,
    status: "ordered", note: encodeInventoryOrder(order) });
  await page.route(educationOrigin + "/rest/v1/rpc/portal_inventory_field_command_v1", async route => {
    if (!route.request().postDataJSON().p_command.note.startsWith("HEDU-POX1 ")) return route.fallback();
    await route.fulfill({ status: 409, contentType: "application/json", body: JSON.stringify({ code: "40001", message: "order receipt balance changed" }) });
  });
  await openInventoryReview(page);
  await page.getByRole("tab", { name: "발주 관리", exact: true }).click();
  await page.getByRole("tabpanel", { name: "발주 관리" }).getByRole("button", { name: "상세", exact: true }).click();
  await page.getByRole("button", { name: "미입고 잔량 종결", exact: true }).click();
  const closing = page.getByRole("dialog", { name: "미입고 잔량 종결", exact: true });
  await closing.getByLabel("종결 사유").fill("공급 중단");
  await closing.getByRole("button", { name: "잔량 종결 확정", exact: true }).click();
  await expect(closing.getByRole("alert")).toHaveText(/입고 수량이 변경됐습니다/);
  await expect(closing.getByLabel("종결 사유")).toHaveValue("공급 중단");
  expect(state.closedOrders).toHaveLength(0);
});
