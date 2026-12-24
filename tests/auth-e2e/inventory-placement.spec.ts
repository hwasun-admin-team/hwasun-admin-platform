import { test, expect, type Page } from "@playwright/test";
import { chooseProject } from "../ui-navigation";
import { projects, actors } from "./education-shared-fixture";
import { mockInventoryReview, openInventoryReview, openInventoryWorkbench, reviewItems, reviewNames } from "./inventory-review-fixture";
import { randomUUID } from "node:crypto";

for (const width of [360, 1149]) test("assigns fixed location and purpose via QR and ledger, then unpins at " + width, async ({ page }, info) => {
  await page.setViewportSize({ width, height: 844 });
  const api = await mockInventoryReview(page);
  const state = api.data.get(projects.first)!;
  state.auditPolicy = { manualApproval: true };
  await openInventoryReview(page);
  await page.getByRole("button", { name: "최신순", exact: true }).click();
  await expect(page.locator("#si-stock-order")).toHaveValue("newest");
  await expect(page.locator(".si-stock-row").first()).toHaveAttribute("data-item-id", reviewItems[1]);
  await page.locator(".si-stock-row summary").first().click();
  await expect(page.locator(".si-stock-purpose select option")).toContainText(["교육생용", "직원용", "강사용", "기타"]);
  await expect(page.locator(".si-stock-location-field select option")).toContainText(["스피드렉 1", "스피드렉 2", "스피드렉 3", "강의실1", "강의실2", "강의실3", "사무실", "창고", "기타"]);
  await page.locator("#si-tab-quarterly").click();
  await page.getByRole("button", { name: "용도·위치 지정", exact: true }).click();
  const panel = page.locator(".si-placement");
  const button = (name: string) => panel.getByRole("button", { name, exact: true });
  await button("교육생용").click();
  await panel.getByLabel("용도분류 고정").check();
  await button("스피드렉 2").click();
  await panel.getByLabel("보관 위치 고정").check();
  await button("바코드 리더기").click();
  await panel.getByLabel("리더기로 물품 라벨 스캔").fill("hwasun:inventory:v1:item:" + projects.first + ":" + reviewItems[0]);
  await button("코드 확인").click();
  await expect(panel).toContainText(reviewNames[0]);
  await panel.screenshot({ path: info.outputPath("placement.png") });
  expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(1);
  expect(api.attempts).toHaveLength(0);
  await button("정보 저장").click();
  await expect(panel.locator(".portal-status-toast")).toContainText("정보를 저장했습니다");
  await panel.locator("select").selectOption(reviewItems[1]);
  await expect(panel.locator("#si-place-location")).toHaveValue("스피드렉 2");
  await expect(panel.locator("#si-place-purpose")).toHaveValue("교육생용");
  await button("정보 저장").click();
  await expect(panel.locator(".portal-status-toast")).toContainText("정보를 저장했습니다");
  await panel.getByLabel("보관 위치 고정").uncheck();
  await panel.locator("select").selectOption(reviewItems[2]);
  await expect(panel.locator("#si-place-location")).toHaveValue("");
  await button("정보 저장").click();
  await expect(panel.locator(".portal-status-toast")).toContainText("정보를 저장했습니다");
  expect(state.purposeGroups.map(group => group.name)).toEqual(["교육생용"]);
  expect(state.itemPurposes.map(link => link.purposeId)).toEqual(Array(3).fill(state.purposeGroups[0].id));
  expect(state.operations.items.map(item => item.data.location)).toEqual(["스피드렉 2", "스피드렉 2", ""]);
  expect(state.quarterlyAudits).toHaveLength(0);
  expect(state.operations.movements).toHaveLength(0);
  expect(api.unexpected()).toEqual([]);
});

test("a ledger preset is created only on save and is reused on the next item", async ({ page }) => {
  const api = await mockInventoryReview(page);
  const state = api.data.get(projects.first)!;
  await openInventoryReview(page);
  for (const id of reviewItems.slice(0, 2)) {
    const item = page.locator('tbody[data-item-id="' + id + '"]');
    await item.locator(".si-stock-item > summary").click();
    await item.locator(".si-stock-purpose select").selectOption({ label: "직원용" });
    await item.locator(".si-stock-location-field select").selectOption({ label: "창고" });
    await item.getByRole("button", { name: "변경 저장" }).click();
    const popup = page.getByRole("dialog", { name: "저장하시겠습니까?" });
    await expect(popup).toContainText("직원용");
    await expect(popup).toContainText("창고");
    await popup.getByRole("button", { name: "저장", exact: true }).click();
    await expect(popup).toBeHidden();
    await expect.poll(() => state.itemPurposes.find(p => p.itemId === id)?.purposeId).toBeTruthy();
    expect(state.operations.items.find(row => row.id === id)?.data.location).toBe("창고");
  }
  expect(state.purposeGroups.map(group => group.name)).toEqual(["직원용"]);
  expect(state.itemPurposes.map(link => link.purposeId)).toEqual(Array(2).fill(state.purposeGroups[0].id));
  expect(api.unexpected()).toEqual([]);
});

test("shares only shortage alerts across accounts in one institution and leaves stock and orders intact", async ({ page, browser }) => {
  const api = await mockInventoryReview(page);
  const state = api.data.get(projects.first)!;
  const other = api.data.get(projects.second)!;
  for (const item of state.operations.items.slice(0, 2)) item.data.minimumQuantity = 10;
  other.operations.items[0].data.minimumQuantity = 10; // Same item ID, another institution.
  state.reorderIntents.push({ itemId: reviewItems[0], status: "planned", note: "합성 주문 메모", actorId: actors.b, at: "2026-11-19T08:00:00Z", revision: 1 });
  const before = structuredClone(state);
  const rows = (target: Page) => target.getByRole("region", { name: "수량 부족" }).locator(".si-workbench-row");
  const legacyKey = "hwasun.stock.excluded." + projects.first + "." + actors.a;
  await page.addInitScript(({ key, id }) => localStorage.setItem(key, JSON.stringify([id])), { key: legacyKey, id: reviewItems[0] });
  await openInventoryWorkbench(page);
  await expect(rows(page)).toHaveCount(2);
  await page.getByRole("button", { name: new RegExp(reviewNames[0] + ".*부족 알림 삭제$") }).click();
  const confirm = page.getByRole("dialog");
  await expect(confirm).toContainText(reviewNames[0]);
  expect(api.attempts).toEqual([]);
  await expect(confirm).toContainText("3일");
  await confirm.getByRole("button", { name: "휴지통으로 이동", exact: true }).click();
  await expect(page.locator("#si-notice")).toHaveText("휴지통으로 옮겼습니다.");
  await expect(rows(page)).toHaveCount(1);
  await expect(rows(page)).toContainText(reviewNames[1]);
  expect(api.attempts).toEqual([{ type: "setShortageAlert", id: reviewItems[0], excluded: true, expectedInventoryRevision: 1 }]);
  expect(state).toEqual({ ...before, revision: 2, shortageAlertExclusions: [reviewItems[0]], shortageAlertTrash: [{ itemId: reviewItems[0], expiresAt: expect.any(String) }] });
  await page.locator("#si-tab-stock").click();
  await expect(page.locator(".si-stock-row")).toHaveCount(3);
  await page.locator("#si-tab-orders").click();
  await page.locator(".si-shortage-orders > summary").click();
  const order = page.locator('[data-shortage-item="' + reviewItems[0] + '"]');
  await expect(order).toContainText("현재 5개");
  await expect(order).toContainText("합성 주문 메모");
  await page.locator("#si-tab-home").click();
  await page.getByRole("button", { name: "휴지통", exact: true }).click();
  await expect(page.getByRole("dialog", { name: "휴지통", exact: true })).toContainText(reviewNames[0]);
  await page.keyboard.press("Escape");
  await chooseProject(page, projects.second);
  await expect(rows(page)).toContainText(other.operations.items[0].data.name);
  await page.getByRole("button", { name: "휴지통", exact: true }).click();
  await expect(page.getByRole("dialog", { name: "휴지통", exact: true })).toContainText("복원할 알림이 없습니다.");
  await page.keyboard.press("Escape");

  const baseURL = new URL(page.url()).origin;
  const reader = await browser.newPage({ baseURL });
  const writer = await browser.newPage({ baseURL });
  try {
    const readApi = await mockInventoryReview(reader, false, { actorId: actors.n, data: api.data });
    await openInventoryWorkbench(reader, "n");
    await expect(rows(reader)).toHaveCount(1);
    await expect(rows(reader)).toContainText(reviewNames[1]);
    await expect(reader.getByRole("button", { name: /^(휴지통|.*부족 알림 삭제)$/ })).toHaveCount(0);

    const writeApi = await mockInventoryReview(writer, true, { actorId: actors.b, data: api.data });
    await openInventoryWorkbench(writer, "b");
    await writer.getByRole("button", { name: "휴지통", exact: true }).click();
    const bin = writer.getByRole("dialog", { name: "휴지통", exact: true });
    await expect(bin.getByRole("button", { name: /^(물품 대장|알림)$/ })).toHaveCount(0);
    await bin.getByRole("button", { name: new RegExp(reviewNames[0] + ".*알림 복원$") }).click();
    expect(writeApi.attempts).toEqual([]);
    await writer.getByRole("dialog", { name: "부족 알림 복원", exact: true }).getByRole("button", { name: "교육원 전체에 복원", exact: true }).click();
    await expect(rows(writer)).toHaveCount(2);
    await expect(writer.getByRole("dialog")).toHaveCount(0);
    expect(writeApi.attempts).toEqual([{ type: "setShortageAlert", id: reviewItems[0], excluded: false, expectedInventoryRevision: 2 }]);
    await reader.locator("#oi-refresh").click();
    await expect(rows(reader)).toHaveCount(2);
    await expect(reader.locator(".si-alert-remove")).toHaveCount(0);
    expect(readApi.attempts).toEqual([]);
    expect(readApi.unexpected()).toEqual([]);
    expect(writeApi.unexpected()).toEqual([]);
  } finally { await reader.close(); await writer.close(); }
  expect(state).toEqual({ ...before, revision: 3 });
  expect(other.shortageAlertExclusions).toEqual([]);
  expect(api.unexpected()).toEqual([]);
});

test("opens individual vouchers from grouped issues", async ({ page }) => {
  const api = await mockInventoryReview(page);
  const state = api.data.get(projects.first)!;
  const learnerId = randomUUID();
  const audit = { revision: 1, updatedAt: "2026-11-19T08:00:00Z", updatedBy: actors.a };
  state.operations.learners.push({ ...audit, id: learnerId, data: {
    institutionNumber: "", name: "수령인", status: "active", phone: "", guardianName: "", guardianPhone: "", notes: "",
  } });
  for (const [index, stamp] of ["06:00", "07:55", "08:00", "08:03"].entries()) {
    const record = { ...audit, id: randomUUID(), updatedAt: "2026-11-19T" + stamp + ":00Z",
      data: { date: "2026-11-19", itemId: reviewItems[index % 2], kind: "issue" as const, quantity: 1, learnerId,
        reason: index % 2 ? "물품 대장 선택 배부" : "물품 QR·수령인 QR 확인 배부" } };
    state.operations.movements.push(record);
    state.transactions.push({ entity: "movement", record, voided: false });
  }
  await openInventoryWorkbench(page);
  const summary = page.getByRole("region", { name: "출고 요약" });
  await expect(summary.getByRole("listitem")).toHaveCount(2);
  const open = summary.getByRole("button", { name: /출고 내역 보기/ });
  await expect(open).toContainText("2종 · 3 개");
  await open.click();
  const group = page.getByRole("dialog", { name: "출고 내역" });
  await expect(group.getByRole("group", { name: "출고 물품" }).getByRole("button")).toHaveCount(2);
  await expect(group.getByRole("table").locator("tbody tr")).toHaveCount(2);
  await group.getByRole("table").getByRole("button").first().click();
  await expect(page.getByRole("dialog", { name: "입출고 전표 상세" })).toContainText(reviewNames[1]);
  await page.keyboard.press("Escape");
  await expect(page.locator(".si-issue-lines button").first()).toBeFocused();
  expect(api.attempts).toHaveLength(0);
  expect(api.unexpected()).toEqual([]);
});
