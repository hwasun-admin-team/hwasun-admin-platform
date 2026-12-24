import { test, expect } from "@playwright/test";
import { actors, projects } from "./education-shared-fixture";
import { mockInventoryReview, openInventoryReview, openInventoryWorkbench, reviewItems, reviewNames } from "./inventory-review-fixture";

test("홈과 대장 휴지통은 같은 두 목록을 열고 물품과 알림을 따로 복원한다", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const api = await mockInventoryReview(page);
  const state = api.data.get(projects.first)!;
  const [alertId, stockId] = reviewItems;
  const [alertName, stockName] = reviewNames;
  state.operations.items[0].data.minimumQuantity = 10;
  const records = structuredClone(state.transactions);
  const stockRow = page.locator('.si-stock-row[data-item-id="' + stockId + '"]');
  const bin = page.getByRole("dialog", { name: "휴지통", exact: true });
  const ledger = bin.getByRole("button", { name: "물품 대장", exact: true });
  const alerts = bin.getByRole("button", { name: "알림", exact: true });
  async function checkList(showAlerts: boolean) {
    await expect(page.getByRole("dialog")).toHaveCount(1);
    await expect(alerts).toHaveAttribute("aria-pressed", String(showAlerts));
    await expect(ledger).toHaveAttribute("aria-pressed", String(!showAlerts));
    await expect(bin).toContainText(showAlerts ? alertName : stockName);
    await expect(bin).not.toContainText(showAlerts ? stockName : alertName);
    await expect(bin.locator("time")).toHaveCount(1);
  }

  await openInventoryWorkbench(page);
  await page.getByRole("button", { name: /부족 알림 삭제$/ }).click();
  await page.getByRole("dialog", { name: "부족 알림 삭제" }).getByRole("button", { name: "휴지통으로 이동", exact: true }).click();
  await expect(page.locator("#si-notice")).toHaveText("휴지통으로 옮겼습니다.");
  await page.locator("#si-tab-stock").click();
  await page.locator("#si-edit-stock").click();
  await stockRow.locator(".si-stock-pick input").check();
  await page.getByRole("button", { name: "선택 삭제", exact: true }).click();
  await page.getByRole("dialog", { name: "선택 물품 삭제" }).getByRole("button", { name: "휴지통으로 이동", exact: true }).click();
  await expect(stockRow).toHaveCount(0);
  const savedAlerts = structuredClone(state.shortageAlertTrash);
  expect(savedAlerts).toEqual([{ itemId: alertId, expiresAt: expect.any(String) }]);
  expect(state.itemTrash).toEqual([{ itemId: stockId, expiresAt: expect.any(String) }]);

  await page.locator("#si-stock-trash").click();
  await checkList(false);
  await alerts.click();
  await checkList(true);
  await page.keyboard.press("Escape");
  await page.locator("#si-tab-home").click();
  await page.getByRole("button", { name: "휴지통", exact: true }).click();
  await checkList(true);
  await ledger.press("Enter");
  await checkList(false);
  expect(api.attempts).toHaveLength(2);
  await bin.getByRole("button", { name: new RegExp(stockName + ".*복원$") }).click();
  await expect(bin).toHaveCount(0);
  expect(state.itemTrash).toEqual([]);
  expect(state.shortageAlertTrash).toEqual(savedAlerts);
  expect(state.shortageAlertExclusions).toEqual([alertId]);
  await expect(page.locator(".si-shortage-row")).toHaveCount(0);

  await page.locator("#si-tab-stock").click();
  await expect(stockRow).toBeVisible();
  await page.locator("#si-edit-stock").click();
  await page.locator("#si-stock-trash").click();
  await expect(ledger).toHaveAttribute("aria-pressed", "true");
  await expect(bin).not.toContainText(stockName);
  await alerts.click();
  await checkList(true);
  await bin.getByRole("button", { name: /알림 복원$/ }).click();
  await page.getByRole("dialog", { name: "부족 알림 복원" }).getByRole("button", { name: "교육원 전체에 복원", exact: true }).click();
  await expect(page.locator("#si-notice")).toContainText("수량 부족 알림을 복원했습니다");
  await page.locator("#si-tab-home").click();
  await expect(page.locator(".si-shortage-row")).toContainText(alertName);
  expect(api.attempts).toEqual([
    { type: "setShortageAlert", id: alertId, excluded: true, expectedInventoryRevision: 1 },
    { type: "trashItems", id: stockId, itemIds: [stockId], expectedInventoryRevision: 2 },
    { type: "restoreItems", id: stockId, itemIds: [stockId], expectedInventoryRevision: 3 },
    { type: "setShortageAlert", id: alertId, excluded: false, expectedInventoryRevision: 4 },
  ]);
  expect(state.shortageAlertTrash).toEqual([]);
  expect(state.shortageAlertExclusions).toEqual([]);
  expect(state.transactions).toEqual(records);
  expect(api.unexpected()).toEqual([]);
});

for (const width of [360, 1149]) test("선택 삭제와 복원은 전표를 보존하고 기한이 지난 물품은 숨긴다 " + width, async ({ page }, info) => {
  await page.setViewportSize({ width, height: 844 });
  const api = await mockInventoryReview(page);
  const state = api.data.get(projects.first)!;
  const records = structuredClone(state.transactions);
  const other = structuredClone(api.data.get(projects.second));
  await openInventoryReview(page);
  const row = (i: number) => page.locator('.si-stock-row[data-item-id="' + reviewItems[i] + '"]');
  const dialog = page.getByRole("dialog");
  const viewTrash = page.locator("#si-stock-trash");
  await expect(viewTrash).toHaveCount(0);
  await page.locator("#si-edit-stock").click();
  for (const i of [0, 1]) await row(i).locator(".si-stock-pick input").check();
  const remove = page.getByRole("button", { name: "선택 삭제", exact: true });
  await remove.click();
  for (const name of reviewNames.slice(0, 2)) await expect(dialog).toContainText(name);
  await expect(dialog).toContainText("3일");
  await expect(dialog).toContainText("재고가 남아");
  await dialog.screenshot({ path: info.outputPath("delete-" + width + ".png") });
  await dialog.getByRole("button", { name: "취소", exact: true }).click();
  expect(api.attempts).toHaveLength(0);
  await remove.click();
  await dialog.getByRole("button", { name: "휴지통으로 이동", exact: true }).click();
  await expect(dialog).toHaveCount(0);
  await expect(page.locator(".si-stock-row")).toHaveCount(1);
  expect(state.itemTrash).toHaveLength(2);
  expect(state.transactions).toEqual(records);
  expect(api.attempts).toEqual([{type: "trashItems", id: reviewItems[0], itemIds: reviewItems.slice(0, 2), expectedInventoryRevision: 1}]);
  await viewTrash.click();
  await expect(dialog).toHaveAccessibleName("휴지통");
  await expect(dialog.getByRole("button", { name: "물품 대장", exact: true })).toHaveAttribute("aria-pressed", "true");
  await expect(dialog.locator("time")).toHaveCount(2);
  await dialog.screenshot({ path: info.outputPath("trash-" + width + ".png") });
  expect(await dialog.evaluate(el => el.scrollWidth <= el.clientWidth + 1)).toBe(true);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1)).toBe(true);
  await dialog.getByRole("button", { name: "전체 선택", exact: true }).click();
  await dialog.getByRole("button", { name: "선택 복원", exact: true }).click();
  await expect(page.locator(".si-stock-row")).toHaveCount(3);
  expect(state.itemTrash).toHaveLength(0);
  expect(api.attempts[1]).toMatchObject({type: "restoreItems", itemIds: reviewItems.slice(0, 2), expectedInventoryRevision: 3});
  for (const i of [0, 1]) await row(i).locator(".si-stock-pick input").check();
  await remove.click();
  await dialog.getByRole("button", { name: "휴지통으로 이동", exact: true }).click();
  await expect(page.locator(".si-stock-row")).toHaveCount(1);
  state.itemTrash![0].expiresAt = null;
  await page.locator("#oi-refresh").click();
  await expect(viewTrash).toBeEnabled();
  await viewTrash.click();
  await expect(dialog.locator("time")).toHaveCount(1);
  await expect(dialog).not.toContainText(reviewNames[0]);
  await dialog.getByRole("button", { name: new RegExp(reviewNames[1] + ".*복원$") }).click();
  await expect(row(1)).toBeVisible();
  await expect(row(0)).toHaveCount(0);
  expect(state.transactions).toEqual(records);
  expect(api.data.get(projects.second)).toEqual(other);
  expect(api.unexpected()).toEqual([]);
});

test("물품 삭제 권한이 없으면 홈 휴지통에서 알림만 열리고 대장 삭제·복원은 숨긴다", async ({page}) => {
  const first = await mockInventoryReview(page);
  const state = first.data.get(projects.first)!;
  state.operations.items[1].data.active = false;
  state.itemTrash = [{ itemId: reviewItems[1], expiresAt: new Date(Date.now() + 3600_000).toISOString() }];
  const second = await page.context().newPage();
  const api = await mockInventoryReview(second, true, {actorId: actors.b, data: first.data});
  await openInventoryWorkbench(second, "b");
  await second.getByRole("button", { name: "휴지통", exact: true }).click();
  const bin = second.getByRole("dialog", { name: "휴지통", exact: true });
  await expect(bin).toContainText("복원할 알림이 없습니다.");
  await expect(bin).not.toContainText(reviewNames[1]);
  await expect(bin.getByRole("button", { name: /^(물품 대장|알림|.*복원)$/ })).toHaveCount(0);
  await second.keyboard.press("Escape");
  await second.locator("#si-tab-stock").click();
  await second.locator("#si-edit-stock").click();
  await second.locator(".si-stock-pick input").first().check();
  await expect(second.locator("#si-stock-trash, .si-trash-select")).toHaveCount(0);
  expect(api.attempts).toEqual([]);
  expect(api.unexpected()).toEqual([]);
  await second.close();
});

test("알림 관리가 없는 원장의 휴지통은 물품 목록만 표시한다", async ({ page }) => {
  const api = await mockInventoryReview(page);
  const state = api.data.get(projects.first)!;
  delete state.shortageAlertTrash;
  delete state.shortageAlertExclusions;
  state.operations.items[1].data.active = false;
  state.itemTrash = [{ itemId: reviewItems[1], expiresAt: new Date(Date.now() + 3600_000).toISOString() }];
  await openInventoryReview(page);
  await page.locator("#si-edit-stock").click();
  await page.locator("#si-stock-trash").click();
  const bin = page.getByRole("dialog", { name: "휴지통", exact: true });
  await expect(bin.getByRole("button", { name: new RegExp(reviewNames[1] + ".*복원$") })).toBeEnabled();
  await expect(bin.getByRole("button", { name: /^(물품 대장|알림)$/ })).toHaveCount(0);
  expect(api.attempts).toEqual([]);
  expect(api.unexpected()).toEqual([]);
});
