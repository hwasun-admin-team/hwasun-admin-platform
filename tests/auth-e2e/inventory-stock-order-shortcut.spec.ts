import { expect, test } from "@playwright/test";
import { encodeInventoryOrder, readInventoryOrder } from "../../src/inventory-orders";
import type { OpsRecord } from "../../src/operations-types";
import { goTo } from "../ui-navigation";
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

for (const width of [1109, 390]) test(`the read-only workbench separates stock changes and links supply shortages to labels at ${width}px`, async ({ page }) => {
  await page.setViewportSize({ width, height: 901 });
  const api = await mockInventoryReview(page, false);
  const state = api.data.get(projects.first)!;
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
  await expect(page.locator(".foundation-context, .admin-footer, .admin-breadcrumb")).toHaveCount(0);
  await expect(page.getByText("로그인한 계정의 회원 권한을 확인합니다.", { exact: true })).toHaveCount(0);
  const changes = page.getByRole("region", { name: "최근 변화", exact: true });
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
  const shortages = page.getByRole("region", { name: "재고 부족" });
  await expect(shortages.getByRole("button", { name: new RegExp(reviewNames[0]) })).toBeVisible();
  await expect(shortages.getByRole("button", { name: new RegExp(reviewNames[1]) })).toBeVisible();
  await expect(shortages).not.toContainText(reviewNames[2]);
  await changes.getByRole("button", { name: "전체 전표" }).click();
  await expect(page.getByRole("tab", { name: "최근 입출고", exact: true })).toHaveAttribute("aria-selected", "true");
  await page.getByRole("tab", { name: "재고 현황(라벨링)", exact: true }).click();
  const labels = page.getByRole("tabpanel", { name: "재고 현황(라벨링)", exact: true });
  await labels.getByRole("checkbox", { name: reviewNames[1] + " 라벨 선택" }).check();
  await page.getByRole("tab", { name: "작업 홈", exact: true }).click();
  await shortages.getByRole("button", { name: new RegExp(reviewNames[0]) }).click();
  const stock = page.getByRole("tabpanel", { name: "재고 대장" });
  const item = stock.locator(".si-stock-item").filter({ has: page.locator("summary strong", { hasText: reviewNames[0] }) });
  await expect(item.locator(".si-stock-detail")).toBeVisible();
  await item.getByRole("button", { name: "라벨 출력 목록에 추가" }).click();
  await expect(labels.getByRole("checkbox", { name: reviewNames[1] + " 라벨 선택" })).toBeChecked();
  await expect(labels.getByRole("checkbox", { name: reviewNames[0] + " 라벨 선택" })).toBeChecked();
  await expect(labels.getByRole("checkbox", { name: reviewNames[2] + " 라벨 선택" })).not.toBeChecked();
  await goTo(page, "내 계정");
  await expect(page.locator(".admin-breadcrumb")).toBeAttached();
  await expect(page.locator(".admin-footer")).toBeAttached();
  expect(api.attempts).toHaveLength(0);
  expect(api.unexpected()).toEqual([]);
});
