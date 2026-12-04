import { expect, test } from "@playwright/test";
import { actors, projects } from "./education-shared-fixture";
import { mockInventoryReview, openInventoryReview, openInventoryWorkbench, reviewItems, reviewNames, reviewStock } from "./inventory-review-fixture";

const modes = [
  { name: "desktop", viewport: { width: 1440, height: 1000 } },
  { name: "mobile", viewport: { width: 390, height: 844 } },
] as const;

test("mobile workbench puts its first action above mid-screen and reveals any tab from the picker", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await mockInventoryReview(page);
  await openInventoryWorkbench(page);
  const firstAction = page.getByRole("region", { name: "작업 바로가기" }).getByRole("button").first();
  const picker = page.getByRole("combobox", { name: "물품 업무 전체 목록" });
  await expect(firstAction).toBeVisible();
  expect(await firstAction.evaluate(el => el.getBoundingClientRect().top + scrollY)).toBeLessThan(422);
  await picker.selectOption("stock");
  const groups = page.getByRole("button", { name: "지출분류별", exact: true });
  await expect(groups).toBeVisible();
  const size = await groups.boundingBox();
  expect(Math.min(size!.width, size!.height)).toBeGreaterThanOrEqual(44);
  await picker.selectOption("orders");
  const last = page.locator("#si-tab-orders");
  await expect(last).toHaveAttribute("aria-selected", "true");
  await expect(page.locator("#si-panel-orders")).toBeVisible();
  await expect.poll(() => last.evaluate(tab => {
    const target = tab.getBoundingClientRect(), strip = tab.parentElement!.getBoundingClientRect();
    return target.left >= strip.left - 1 && target.right <= strip.right + 1;
  })).toBe(true);
  await page.setViewportSize({ width: 1440, height: 900 });
  await expect(picker).toHaveCount(0);
  await expect(page.getByRole("tablist", { name: "물품 업무" })).toHaveAttribute("aria-orientation", "vertical");
  await page.setViewportSize({ width: 320, height: 568 });
  await picker.selectOption("home");
  await expect(firstAction).toBeVisible();
  expect(await firstAction.evaluate(el => el.getBoundingClientRect().top + scrollY)).toBeLessThan(284);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320);
  await page.getByRole("button", { name: "전체 메뉴 열기" }).click();
  await expect(page.locator("#workspace-route")).toBeVisible();
});

for (const mode of modes) test.describe(`inventory catalog and quarterly · ${mode.name}`, () => {
  test.use({ viewport: mode.viewport });

  test("edits just one item and its purpose from the stock lookup without reorganizing shared groups", async ({ page }) => {
    const api = await mockInventoryReview(page);
    const state = api.data.get(projects.first)!;
    const purpose = { id: "87000000-0000-4000-8000-000000000012", name: "합성 만들기 수업" };
    state.purposeGroups.push(purpose);
    const original = structuredClone(state);
    await openInventoryReview(page);
    const stock = page.locator(".si-stock-browser");
    await stock.getByRole("button", { name: "전체 목록", exact: true }).click();
    await expect(stock.getByRole("tab", { name: "조회", exact: true })).toHaveAttribute("aria-selected", "true");
    const row = stock.locator(`tbody[data-item-id="${reviewItems[0]}"]`);
    const summary = row.locator(".si-stock-item > summary");
    await summary.click();
    const form = row.locator(".si-stock-detail .si-stock-item-form");
    const info = form.locator("dl");
    const name = form.getByLabel("물품명", { exact: true });
    const category = info.getByRole("combobox", { name: "관 · 항 · 목", exact: true });
    const use = info.getByRole("combobox", { name: "용도분류", exact: true });
    const location = info.getByRole("combobox", { name: "보관 위치", exact: true });
    const customLocation = info.getByLabel("보관 위치 직접 입력", { exact: true });
    async function checkDetails() {
      await expect(row.locator(".si-stock-detail dl")).toHaveCount(1);
      await expect(info).toBeVisible();
      await expect(form.locator(":is(input, select, textarea):not(dl *)")).toHaveCount(1);
      await expect(info.getByLabel("물품명", { exact: true })).toHaveCount(0);
      for (const label of ["규격", "단위", "최소 재고", "메모", "종류", "관 · 항 · 목", "용도분류", "보관 위치"]) {
        await expect(info.getByLabel(label, { exact: true })).toBeEditable();
      }
      for (const [label, value] of [["고유번호", "26110041"], ["등록일", "2026-11-18"], ["재고 금액", "500원"]]) {
        await expect(info.getByText(label, { exact: true }).locator("+ dd")).toHaveText(value);
      }
    }
    await checkDetails();
    await expect(name).toHaveValue(reviewNames[0]);
    await name.fill("취소할 이름");
    await use.selectOption({ label: purpose.name });
    await location.selectOption({ label: "직접 입력" });
    await customLocation.fill("취소할 보관 위치");
    await expect(customLocation).toHaveValue("취소할 보관 위치");
    await form.getByRole("button", { name: "취소", exact: true }).click();
    await expect(name).toHaveValue(reviewNames[0]);
    await expect(customLocation).toHaveCount(0);
    await expect(use).toHaveValue("");
    await expect(location.locator("option:checked")).toHaveText("합성 선반 A");
    await expect(form.getByRole("button", { name: "변경 저장", exact: true })).toBeHidden();
    expect(state).toEqual(original);
    expect(api.attempts).toHaveLength(0);
    await name.fill("합성 종이 가위");
    await form.getByLabel("규격", { exact: true }).fill("합성 소형");
    await form.getByLabel("단위", { exact: true }).fill("자루");
    await form.getByLabel("메모", { exact: true }).fill("합성 확인 메모");
    await category.selectOption({ label: "행정 › 공통 › 비품" });
    await use.selectOption({ label: purpose.name });
    await location.selectOption({ label: "합성 새 선반" });
    await expect(form.getByRole("combobox", { name: "종류", exact: true })).toBeEnabled();
    await expect(stock.locator('[draggable="true"], .si-stock-rename, .si-stock-select')).toHaveCount(0);
    await form.getByRole("button", { name: "변경 저장", exact: true }).click();
    await expect.poll(() => state.itemPurposes[0]?.purposeId).toBe(purpose.id);
    await expect(summary).toContainText("합성 종이 가위");
    expect(api.attempts).toEqual([
      { type: "saveItem", id: reviewItems[0], expectedRevision: 1, category: "행정 > 공통 > 비품",
        data: { ...original.operations.items[0].data, name: "합성 종이 가위", spec: "합성 소형", unit: "자루", notes: "합성 확인 메모", location: "합성 새 선반" } },
      { type: "assignItemPurpose", id: expect.any(String), expectedInventoryRevision: 3, itemIds: [reviewItems[0]], purposeId: purpose.id },
    ]);
    expect(state.operations.items.slice(1)).toEqual(original.operations.items.slice(1));
    expect(state.itemMetadata.slice(1)).toEqual(original.itemMetadata.slice(1));
    expect(state.groups).toEqual(original.groups);
    expect(state.purposeGroups).toEqual(original.purposeGroups);
    expect(state.transactions).toEqual(original.transactions);
    await page.locator("#oi-refresh").click();
    await stock.getByRole("button", { name: "전체 목록", exact: true }).click();
    if (!await form.isVisible()) await summary.click();
    await expect(name).toHaveValue("합성 종이 가위");
    await expect(use.locator("option:checked")).toHaveText(purpose.name);
    await expect(location.locator("option:checked")).toHaveText("합성 새 선반");
    await expect(category.locator("option:checked")).toHaveText("행정 › 공통 › 비품");
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(true);
    await stock.getByRole("tab", { name: "수정", exact: true }).click();
    if (!await form.isVisible()) await summary.click();
    await checkDetails();
    await expect(name).toHaveValue("합성 종이 가위");
    await expect(location.locator("option:checked")).toHaveText("합성 새 선반");
    expect(api.attempts).toHaveLength(2);
    expect(api.unexpected()).toEqual([]);
  });

  test("corrects the displayed stock amount on the exact receipt line and preserves all quantities", async ({ page }) => {
    const api = await mockInventoryReview(page);
    const state = api.data.get(projects.first)!;
    state.lineCorrections = true;
    const purchase = state.operations.purchases[0];
    purchase.data.lines[1].unitPrice = 0;
    purchase.data.lines.push({ itemId: reviewItems[0], quantity: 3, unitPrice: 200 });
    state.transactions = [{ entity: "purchase", record: structuredClone(purchase), voided: false, priceKnown: [true, false, true] }];
    const original = structuredClone(purchase.data.lines);
    await openInventoryReview(page);
    const stock = page.locator(".si-stock-browser");
    await stock.getByRole("button", { name: "전체 목록", exact: true }).click();
    const first = stock.locator(`tbody[data-item-id="${reviewItems[0]}"]`);
    const edit = first.getByRole("button", { name: reviewNames[0] + " 재고 금액 수정", exact: true });
    const dialog = page.getByRole("dialog", { name: "재고 금액 수정", exact: true });
    const total = dialog.getByLabel("재고 금액(원)", { exact: true });
    const price = dialog.getByLabel("입고 단가(원)", { exact: true });
    const save = dialog.getByRole("button", { name: "단가 정정 저장", exact: true });
    await expect(first.locator('[data-sheet-column="amount"]')).toContainText("1,600원");
    await expect(edit).toBeVisible();
    await edit.click();
    await expect(total).toHaveValue("1600");
    await dialog.getByRole("button", { name: "재고 금액 수정 닫기" }).click();
    await first.locator(".si-stock-item > summary").click();
    const info = first.locator(".si-stock-item-form dl");
    const detailPrice = info.getByRole("button", { name: "최근 입고 단가 정정", exact: true });
    const detailAmount = info.getByRole("button", { name: "재고 금액 정정", exact: true });
    await detailPrice.click();
    await expect(price).toHaveValue("200");
    await dialog.getByRole("button", { name: "재고 금액 수정 닫기" }).click();
    await detailAmount.click();
    await expect(total).toHaveValue("1600");
    expect(api.attempts).toHaveLength(0);
    await total.fill("2400");
    await expect(price).toHaveValue("300");
    await dialog.getByLabel("정정 사유", { exact: true }).fill("합성 전표의 마지막 행 확인");
    await total.fill("2401");
    await expect(save).toBeDisabled();
    await total.fill("2400");
    await save.click();
    await expect(dialog).toBeHidden();
    await expect(first.locator('[data-sheet-column="amount"]')).toContainText("2,400원");
    await expect(detailAmount).toContainText("2,400원");
    await expect(detailPrice).toContainText("300원");
    expect(api.attempts).toEqual([{ type: "correctTransactionLine", entity: "purchase", id: purchase.id, expectedRevision: 1,
      lineIndex: 2, itemId: reviewItems[0], quantity: 3, unitPrice: 300, reason: "합성 전표의 마지막 행 확인" }]);
    const second = stock.locator(`tbody[data-item-id="${reviewItems[1]}"]`);
    await expect(second.locator('[data-sheet-column="amount"]')).toContainText("미기재");
    await second.getByRole("button", { name: reviewNames[1] + " 재고 금액 수정", exact: true }).click();
    await expect(price).toHaveValue("");
    await price.fill("0");
    await dialog.getByLabel("정정 사유", { exact: true }).fill("합성 무상 입고 확인");
    await save.click();
    await expect(dialog).toBeHidden();
    await expect(second.locator('[data-sheet-column="amount"]')).toContainText("0원");
    expect(api.attempts[1]).toMatchObject({ type: "correctTransactionLine", id: purchase.id, expectedRevision: 2,
      lineIndex: 1, itemId: reviewItems[1], quantity: 8, unitPrice: 0 });
    expect(state.operations.purchases).toHaveLength(1);
    expect(state.operations.purchases[0].data.lines).toEqual([original[0], original[1], { ...original[2], unitPrice: 300 }]);
    expect(reviewItems.map(id => reviewStock(state, id))).toEqual([8, 8, 0]);
    expect(api.unexpected()).toEqual([]);
  });

  test("keeps spending and purpose independent and formalizes quick stock without another receipt", async ({ page }) => {
    const api = await mockInventoryReview(page);
    const state = api.data.get(projects.first)!;
    const originalOperations = structuredClone(state.operations);
    const originalSpending = structuredClone(state.itemMetadata);
    state.itemPurposes.push({ itemId: reviewItems[0], purposeId: null, quickPurchaseId: state.operations.purchases[0].id, formalizedAt: null });
    await openInventoryReview(page);
    const ledger = page.locator(".si-stock-browser");
    const spending = ledger.getByRole("button", { name: "지출분류별", exact: true });
    const purpose = ledger.getByRole("button", { name: "용도분류별", exact: true });
    const quick = ledger.getByRole("checkbox", { name: "간단 등록만", exact: true });
    const first = ledger.locator(`tbody[data-item-id="${reviewItems[0]}"]`);
    await spending.click();
    await expect(ledger.locator(".si-stock-gwan > summary")).toContainText(["교육", "행정"]);
    await purpose.click();
    const unassigned = ledger.locator("details").filter({ has: page.locator(":scope > summary", { hasText: "기타(용도지정없음)" }) });
    await expect(unassigned).toHaveCount(1);
    await expect(unassigned.locator("tbody[data-item-id]")).toHaveCount(3);
    await expect(first.locator(".si-stock-quick-badge")).toHaveText("간단");
    await quick.check();
    await expect(ledger.locator("tbody[data-item-id]")).toHaveCount(1);
    await quick.uncheck();
    await ledger.getByRole("tab", { name: "수정", exact: true }).click();
    await ledger.getByRole("button", { name: "용도분류 추가", exact: true }).click();
    const form = page.getByRole("dialog", { name: "용도분류 추가", exact: true });
    await form.getByLabel("용도분류 이름", { exact: true }).fill("합성 미술수업");
    await form.getByRole("button", { name: "용도분류 저장", exact: true }).click();
    await expect(form).toBeHidden();
    await purpose.click();
    await ledger.getByRole("checkbox", { name: reviewNames[0] + " 선택", exact: true }).check();
    await ledger.getByRole("combobox", { name: "이동 기준", exact: true }).selectOption("purpose");
    await ledger.getByRole("combobox", { name: "지정할 용도분류", exact: true }).selectOption({ label: "합성 미술수업" });
    await ledger.getByRole("button", { name: "용도 지정", exact: true }).click();
    const assigned = ledger.locator("details").filter({ has: page.locator(":scope > summary", { hasText: "합성 미술수업" }) });
    await expect(assigned.locator("tbody[data-item-id]")).toHaveCount(1);
    await expect(assigned).toContainText(reviewNames[0]);
    await expect(unassigned.locator("tbody[data-item-id]")).toHaveCount(2);
    await quick.check();
    await first.locator("summary").click();
    await first.getByRole("button", { name: "정식 등록", exact: true }).click();
    const review = page.getByRole("dialog", { name: "정식 등록", exact: true });
    await expect(review).toContainText(reviewNames[0]);
    await review.getByRole("button", { name: "정식 등록 확정", exact: true }).click();
    await expect(review).toBeHidden();
    await expect(ledger.locator("tbody[data-item-id]")).toHaveCount(0);
    expect(api.attempts.map(row => row.type)).toEqual(["createPurposeGroup", "assignItemPurpose", "formalizeQuickItem"]);
    expect(state.itemPurposes[0].formalizedAt).toBeTruthy();
    expect(state.itemPurposes[0].quickPurchaseId).toBe(state.operations.purchases[0].id);

    await page.reload();
    await page.getByLabel("프로젝트 선택").selectOption(projects.first);
    await expect(ledger).toBeVisible();
    await purpose.click();
    await expect(assigned.locator(":scope > summary")).toContainText("1종");
    if (await assigned.getAttribute("open") === null) await assigned.locator(":scope > summary").click();
    await expect(assigned).toContainText(reviewNames[0]);
    await expect(first.locator(".si-stock-quick-badge")).toHaveCount(0);
    await quick.check();
    await expect(ledger.locator("tbody[data-item-id]")).toHaveCount(0);
    await quick.uncheck();
    await spending.click();
    await expect(ledger.locator(".si-stock-gwan").filter({ has: page.locator(":scope > summary", { hasText: "교육" }) })).toContainText(reviewNames[0]);
    expect(state.operations).toEqual(originalOperations);
    expect(state.itemMetadata).toEqual(originalSpending);
    expect(state.operations.items.map(row => reviewStock(state, row.id))).toEqual([5, 8, 0]);
    expect(api.unexpected()).toEqual([]);
  });

  test("stock dashboard counts active item types and opens matching stock without writes", async ({ page }) => {
    const fixture = await mockInventoryReview(page, false);
    const snapshot = fixture.data.get(projects.first)!;
    snapshot.operations.items[0].data.minimumQuantity = 6;
    snapshot.operations.items[1].data.unit = "상자";
    const archived = structuredClone(snapshot.operations.items[2]);
    archived.id = "81000000-0000-4000-8000-000000000004";
    archived.data = { ...archived.data, name: "합성 보관 종료", active: false };
    snapshot.operations.items.push(archived);
    snapshot.itemRegistrations.push({ itemId: archived.id, registeredAt: null });
    snapshot.itemNumbers.push({ itemId: archived.id, serial: 44, productCode: "26110044" });
    snapshot.itemMetadata.push({ itemId: archived.id, category: "" });

    await openInventoryReview(page);
    const stock = page.locator(".si-stock-browser");
    const dashboard = stock.getByRole("group", { name: "재고 요약 · 사용 중인 물품 기준" });
    const rows = stock.locator("tbody.si-stock-row");
    await expect(dashboard.locator("button strong")).toHaveText(["3종", "1종", "1종", "1종"]);
    await dashboard.getByRole("button", { name: /잔량 부족/ }).click();
    await expect(rows).toHaveCount(1);
    await expect(rows.first()).toContainText(reviewNames[0]);
    await dashboard.getByRole("button", { name: /품절/ }).click();
    await expect(rows).toHaveCount(1);
    await expect(rows.first()).toContainText(reviewNames[2]);
    await dashboard.getByRole("button", { name: /위치 미지정/ }).click();
    await expect(rows).toHaveCount(1);
    await expect(rows.first()).toContainText("기타 위치");

    const locationsButton = stock.getByRole("button", { name: "보관 위치 요약" });
    await locationsButton.click();
    const locations = page.getByRole("dialog", { name: "보관 위치별 재고 요약" });
    const shelf = locations.getByRole("row", { name: /합성 선반 A/ });
    await expect(shelf.getByRole("cell")).toHaveText(["2종", "0종", "1종"]);
    await page.keyboard.press("Escape");
    await expect(locations).toHaveCount(0);
    await expect(locationsButton).toBeFocused();
    await locationsButton.click();
    await locations.getByRole("button", { name: "합성 선반 A 물품 보기" }).click();
    await expect(locations).toHaveCount(0);
    await expect(rows).toHaveCount(2);
    await expect(stock.locator(".si-stock-applied")).toContainText("합성 선반 A");
    await stock.getByRole("button", { name: "조건 해제" }).click();
    await expect(rows).toHaveCount(3);
    await stock.getByRole("checkbox", { name: "보관 이력 포함" }).check();
    await expect(rows).toHaveCount(4);
    await expect(dashboard.locator("button strong")).toHaveText(["3종", "1종", "1종", "1종"]);
    await expect(stock.getByRole("tab", { name: "수정", exact: true })).toHaveCount(0);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(true);
    expect(fixture.attempts).toHaveLength(0);
  });

  test("folds each 목 independently and shows its matching item count throughout review and edit", async ({ page }) => {
    const fixture = await mockInventoryReview(page);
    const state = fixture.data.get(projects.first)!;
    state.itemMetadata[2].category = "교육 > 수업 > 비품";
    await openInventoryReview(page);
    const stock = page.locator(".si-stock-browser");
    const leaf = stock.locator(".si-stock-leaf").filter({ has: page.locator(":scope > summary strong", { hasText: "소모품" }) });
    const title = leaf.locator(":scope > summary");
    const other = stock.locator(".si-stock-leaf").filter({ has: page.locator(":scope > summary strong", { hasText: "비품" }) });
    await expect(title.locator("span")).toHaveText("2종");
    await expect(other.locator(":scope > summary > span")).toHaveText("1종");
    await expect(leaf.getByRole("table").getByText(reviewNames[0])).toBeVisible();
    await title.focus();
    await page.keyboard.press("Enter");
    await expect(leaf).not.toHaveAttribute("open", "");
    await expect(title.locator("span")).toBeVisible();
    await expect(leaf.getByRole("table")).toHaveCount(0);
    await expect(other.getByRole("table").getByText(reviewNames[2])).toBeVisible();
    const parent = stock.locator(".si-stock-hang > summary").filter({ hasText: "수업" });
    await parent.click();
    await parent.click();
    await expect(title).toBeVisible();
    await expect(leaf).not.toHaveAttribute("open", "");
    const search = stock.getByRole("searchbox", { name: "물품 찾기" });
    await search.fill(reviewNames[0]);
    await expect(title.locator("span")).toHaveText("1종");
    await expect(leaf.getByRole("table").getByText(reviewNames[0])).toBeVisible();
    await search.fill("");
    await expect(title.locator("span")).toHaveText("2종");
    await expect(leaf).not.toHaveAttribute("open", "");
    await stock.getByRole("tab", { name: "수정", exact: true }).click();
    await other.getByRole("checkbox", { name: reviewNames[2] + " 선택", exact: true }).check();
    await stock.getByRole("combobox", { name: "옮길 분류", exact: true }).selectOption({ label: "교육 › 수업 › 소모품" });
    await stock.getByRole("button", { name: "분류 이동", exact: true }).click();
    await expect(title.locator("span")).toHaveText("3종");
    await expect(leaf.getByRole("table").getByText(reviewNames[2])).toBeVisible();
    expect(fixture.attempts).toHaveLength(1);
  });

  test("selects multiple actual rows and moves only their locations", async ({ page }) => {
    const fixture = await mockInventoryReview(page); await openInventoryReview(page);
    const stock = page.locator(".si-stock-browser");
    await stock.getByRole("button", { name: "전체 목록", exact: true }).click();
    await expect(stock.locator('[draggable="true"], .si-stock-rename, .si-stock-select')).toHaveCount(0);
    await stock.locator(".si-stock-item > summary").first().click();
    await expect(stock.getByRole("button", { name: "물품 정보 수정" })).toHaveCount(0);
    await stock.getByRole("tab", { name: "수정", exact: true }).click();
    for (const name of reviewNames.slice(0, 2)) {
      if (mode.name === "desktop") await stock.locator(".si-stock-item > summary").filter({ hasText: name }).click({ modifiers: ["Control"] });
      else await stock.getByRole("checkbox", { name: name + " 선택", exact: true }).check();
    }
    await expect(stock.getByText("선택 2종", { exact: true })).toBeVisible();
    await expect(stock.getByRole("checkbox", { name: reviewNames[2] + " 선택", exact: true })).not.toBeChecked();
    await stock.getByRole("combobox", { name: "옮길 보관 위치", exact: true }).selectOption({ label: "합성 새 선반" });
    await stock.getByRole("button", { name: "위치 이동", exact: true }).click();
    await expect(stock.locator(".si-stock-bulk")).toHaveCount(0);
    expect(fixture.attempts).toHaveLength(1);
    expect(fixture.attempts[0]).toMatchObject({ type: "moveItems", kind: "location", value: "합성 새 선반", expectedInventoryRevision: 1,
      items: reviewItems.slice(0, 2).map(itemId => ({ itemId, expectedItemRevision: 1 })) });
    const snapshot = fixture.data.get(projects.first)!;
    expect(snapshot.operations.items.map(item => item.data.location)).toEqual(["합성 새 선반", "합성 새 선반", ""]);
    expect(reviewStock(snapshot, reviewItems[0])).toBe(5); expect(reviewStock(snapshot, reviewItems[1])).toBe(8);
    expect(snapshot.operations.items.map(item => item.revision)).toEqual([2, 2, 1]);
    await page.locator("#oi-refresh").click();
    await stock.getByRole("button", { name: "전체 목록", exact: true }).click();
    for (const [index, registered] of [[0, "2026-11-18"], [2, "미확인"]] as const) {
      const item = stock.locator(`tbody.si-stock-row[data-item-id="${reviewItems[index]}"]`);
      if (index === 0) await expect(item).toContainText("합성 새 선반");
      if (!await item.locator(".si-stock-detail").isVisible()) await item.locator("summary").click();
      await expect(item.locator(".si-stock-detail dt").filter({ hasText: /^등록일$/ }).locator("+ dd")).toHaveText(registered);
    }
    expect(fixture.educationReads).toEqual([]); expect(fixture.unexpected()).toEqual([]);
  });

  test("creates and renames empty location and category groups without changing stock", async ({ page }) => {
    const fixture = await mockInventoryReview(page); await openInventoryReview(page);
    const stock = page.locator(".si-stock-browser");
    await stock.getByRole("tab", { name: "수정", exact: true }).click();
    await stock.getByRole("button", { name: "위치 추가", exact: true }).click();
    await stock.getByLabel("위치 이름", { exact: true }).fill("합성 빈 위치");
    await stock.getByRole("button", { name: "위치 저장", exact: true }).click();
    const emptyLocation = stock.locator(".si-stock-location").filter({ has: page.locator("summary strong", { hasText: "합성 빈 위치" }) });
    await expect(emptyLocation.locator(":scope > summary")).toContainText("0종");
    await stock.getByRole("button", { name: "위치 이름 수정: 합성 빈 위치", exact: true }).click();
    await stock.getByLabel("새 이름", { exact: true }).fill("합성 빈 위치 수정");
    await stock.getByRole("button", { name: "이름 저장", exact: true }).click();
    await expect(stock.getByRole("button", { name: "위치 이름 수정: 합성 빈 위치 수정", exact: true })).toBeVisible();
    await stock.getByRole("button", { name: "관 추가", exact: true }).click();
    const form = stock.locator(".si-stock-group-editor");
    await form.getByLabel("관 이름", { exact: true }).fill("합성 빈 관");
    await form.getByRole("button", { name: "분류 저장", exact: true }).click();
    await stock.getByRole("button", { name: "합성 빈 관 하위 항 추가" }).click();
    await form.getByLabel("항 이름", { exact: true }).fill("합성 빈 항");
    await form.getByRole("button", { name: "분류 저장", exact: true }).click();
    await stock.getByRole("button", { name: "합성 빈 항 하위 목 추가" }).click();
    await form.getByLabel("목 이름", { exact: true }).fill("합성 빈 목");
    await form.getByRole("button", { name: "분류 저장", exact: true }).dblclick();
    const group = stock.locator(".si-stock-gwan").filter({ has: page.locator(":scope > summary strong", { hasText: "합성 빈 관" }) });
    await expect(form).toBeHidden();
    await expect(group.getByRole("button", { name: "목 이름 수정: 합성 빈 목", exact: true })).toBeVisible();
    await expect(group.locator(":scope > summary")).toContainText("0종");
    await expect(group.locator(".si-stock-leaf > summary > span")).toHaveText("0종");
    if (mode.name === "desktop") await group.locator(":scope > summary strong").dblclick();
    else await group.getByRole("button", { name: "관 이름 수정: 합성 빈 관", exact: true }).click();
    await stock.getByLabel("새 이름", { exact: true }).fill("합성 새 관");
    await stock.getByRole("button", { name: "이름 저장", exact: true }).click();
    await expect(stock.getByRole("button", { name: "관 이름 수정: 합성 새 관", exact: true })).toBeVisible();
    await page.locator("#oi-refresh").click();
    await expect(stock.getByRole("button", { name: "관 이름 수정: 합성 새 관", exact: true })).toBeVisible();
    await stock.getByRole("button", { name: "보관 위치별", exact: true }).click();
    await expect(stock.getByRole("button", { name: "위치 이름 수정: 합성 빈 위치 수정", exact: true })).toBeVisible();
    expect(fixture.attempts.map(command => command.type)).toEqual(["createGroup", "renameGroup", "createGroup", "createGroup", "createGroup", "renameGroup"]);
    const snapshot = fixture.data.get(projects.first)!;
    expect(snapshot.groups.map(group => group.value)).toEqual(["합성 새 선반", "합성 빈 위치 수정", "합성 새 관 >", "합성 새 관 > 합성 빈 항", "합성 새 관 > 합성 빈 항 > 합성 빈 목"]);
    expect(snapshot.operations.items.map(item => item.revision)).toEqual([1, 1, 1]);
    expect(snapshot.operations.movements).toEqual([]); expect(fixture.unexpected()).toEqual([]);
  });

  test("moves selected stock to a category without changing location, and closes the editor", async ({ page }) => {
    const fixture = await mockInventoryReview(page); await openInventoryReview(page);
    const stock = page.locator(".si-stock-browser");
    await stock.getByRole("tab", { name: "수정", exact: true }).click();
    for (const name of reviewNames.slice(0, 2)) await stock.getByRole("checkbox", { name: name + " 선택", exact: true }).check();
    const target = stock.locator(".si-stock-gwan > summary").filter({ hasText: "행정" });
    if (mode.name === "desktop") {
      // Chromium must see pointer movement before scrolling moves the pressed source away.
      await target.scrollIntoViewIfNeeded();
      await stock.locator(".si-stock-item > summary").filter({ hasText: reviewNames[0] }).dragTo(target);
    } else {
      await stock.getByRole("combobox", { name: "이동 기준", exact: true }).selectOption("category");
      await stock.getByRole("combobox", { name: "옮길 분류", exact: true }).selectOption({ label: "행정" });
      await stock.getByRole("button", { name: "분류 이동", exact: true }).click();
    }
    await expect.poll(() => fixture.attempts.length).toBe(1);
    expect(fixture.attempts[0]).toMatchObject({ type: "moveItems", kind: "category", value: "행정 >",
      items: reviewItems.slice(0, 2).map(itemId => ({ itemId, expectedItemRevision: 1 })) });
    const snapshot = fixture.data.get(projects.first)!;
    expect(snapshot.operations.items.map(row => row.data.location)).toEqual(["합성 선반 A", "합성 선반 A", ""]);
    expect(snapshot.itemMetadata.map(row => row.category)).toEqual(["행정 >", "행정 >", "행정 > 공통 > 비품"]);
    await stock.getByRole("tab", { name: "조회", exact: true }).click();
    await expect(stock.getByRole("tab", { name: "수정", exact: true })).toBeVisible();
    await expect(stock.locator('[draggable="true"], .si-stock-rename, .si-stock-select')).toHaveCount(0);
  });

  test("keeps the same ledger fields while moving a subcategory, its children and only their stock", async ({ page }) => {
    const api = await mockInventoryReview(page), state = api.data.get(projects.first)!;
    state.closedOrders = [];
    state.canMoveCategoryGroup = true;
    state.groups.push({ id: "87000000-0000-4000-8000-000000000002", revision: 1, kind: "category", value: "교육 > 수업" });
    state.groups.push({ id: "87000000-0000-4000-8000-000000000003", revision: 1, kind: "category", value: "교육 > 수업 > 수업교재" });
    const balances = reviewItems.map(id => reviewStock(state, id));
    const purchaseCount = state.operations.purchases.length;
    await openInventoryReview(page);
    const stock = page.locator(".si-stock-browser");
    await stock.getByRole("button", { name: "전체 목록", exact: true }).click();
    const table = stock.getByRole("table");
    const visibleFields = (await table.getByRole("columnheader").allTextContents()).filter(text => text !== "선택");
    await stock.getByRole("tab", { name: "수정", exact: true }).click();
    expect((await table.getByRole("columnheader").allTextContents()).filter(text => text !== "선택")).toEqual(visibleFields);
    await stock.getByRole("button", { name: "지출분류별", exact: true }).click();
    await stock.getByRole("button", { name: "수업 상위 분류 변경", exact: true }).click();
    const dialog = page.getByRole("dialog", { name: "상위 분류 변경", exact: true });
    await dialog.getByRole("combobox", { name: "옮길 상위 관", exact: true }).selectOption({ label: "행정" });
    await dialog.getByRole("button", { name: "분류 이동 저장", exact: true }).click();
    await expect(dialog).toHaveCount(0);
    expect(api.attempts).toHaveLength(1);
    expect(api.attempts[0]).toMatchObject({ type: "moveCategoryGroup", level: "hang", value: "교육 > 수업", newValue: "행정 > 수업", expectedInventoryRevision: 1 });
    expect(state.groups.map(group => group.value)).toContain("행정 > 수업 > 수업교재");
    expect(state.itemMetadata.map(item => item.category)).toEqual(["행정 > 수업 > 소모품", "행정 > 수업 > 소모품", "행정 > 공통 > 비품"]);
    await stock.getByRole("searchbox", { name: "물품 찾기" }).fill("소모품");
    await stock.getByRole("button", { name: "소모품 상위 분류 변경", exact: true }).click();
    await dialog.getByRole("combobox", { name: "옮길 상위 항", exact: true }).selectOption({ label: "행정 › 공통" });
    await dialog.getByRole("button", { name: "분류 이동 저장", exact: true }).click();
    await expect(dialog).toHaveCount(0);
    expect(api.attempts[1]).toMatchObject({ type: "moveCategoryGroup", level: "mok", value: "행정 > 수업 > 소모품", newValue: "행정 > 공통 > 소모품" });
    expect(state.itemMetadata.map(item => item.category)).toEqual(["행정 > 공통 > 소모품", "행정 > 공통 > 소모품", "행정 > 공통 > 비품"]);
    expect(state.groups.map(group => group.value)).toContain("행정 > 수업 > 수업교재");
    expect(reviewItems.map(id => reviewStock(state, id))).toEqual(balances);
    expect(state.operations.purchases.length).toBe(purchaseCount);
    expect(state.operations.movements).toHaveLength(0);
    expect(api.unexpected()).toEqual([]);
  });

  test("records a zero count then a same-quarter recheck as separate adjustments and history", async ({ page }) => {
    const fixture = await mockInventoryReview(page); await openInventoryReview(page);
    await page.locator("#si-tab-quarterly").click();
    const panel = page.locator("#si-quarterly"), row = panel.locator(`[data-quarterly-item="${reviewItems[0]}"]`);
    const [year, quarter] = (await panel.locator("#si-quarterly-period").inputValue()).split("-Q").map(Number);
    await row.locator("[data-quarterly-edit]").click();
    await panel.locator("#si-quarterly-count").fill("0");
    await expect(panel.locator("#si-quarterly-confirm")).toBeDisabled();
    await panel.locator("#si-quarterly-location").fill("합성 검수 선반");
    await panel.locator("#si-quarterly-reason").fill("합성 전수 실사 차이");
    await panel.locator("#si-quarterly-confirm").click();
    await expect(row.locator("[data-quarterly-history]")).toContainText("검수 이력 1건");
    await expect(row).toContainText("0개");
    await row.locator("[data-quarterly-edit]").click();
    await panel.locator("#si-quarterly-count").fill("3");
    await panel.locator("#si-quarterly-reason").fill("합성 재검수 추가 발견");
    await panel.locator("#si-quarterly-confirm").click();
    await expect(row.locator("[data-quarterly-history]")).toContainText("검수 이력 2건");
    const history = row.locator("[data-quarterly-history]");
    await history.locator(":scope > summary").click();
    await expect(history).toContainText("장부 5개 → 실사 0개");
    await expect(history).toContainText("장부 0개 → 실사 3개");
    await expect(history).toContainText("합성 전수 실사 차이");
    await expect(history).toContainText("합성 재검수 추가 발견");
    const snapshot = fixture.data.get(projects.first)!;
    expect(snapshot.quarterlyAudits).toHaveLength(2);
    expect(snapshot.quarterlyAudits.map(audit => [audit.year, audit.quarter, audit.bookQuantity, audit.countedQuantity])).toEqual([[year, quarter, 5, 0], [year, quarter, 0, 3]]);
    expect(snapshot.quarterlyAudits[0].id).not.toBe(snapshot.quarterlyAudits[1].id);
    expect(snapshot.operations.movements.map(movement => movement.data.quantity)).toEqual([-5, 3]);
    expect(reviewStock(snapshot, reviewItems[0])).toBe(3);
    expect(snapshot.operations.items[0].data.location).toBe("합성 검수 선반");
    await page.locator("#oi-refresh").click();
    await expect(row.locator("[data-quarterly-history]")).toContainText("검수 이력 2건");
    expect(fixture.attempts).toHaveLength(2); expect(fixture.educationReads).toEqual([]); expect(fixture.unexpected()).toEqual([]);
  });

  test("keeps stock and quarterly history readable without offering writes", async ({ page }) => {
    const fixture = await mockInventoryReview(page, false);
    const state = fixture.data.get(projects.first)!;
    state.lineCorrections = true;
    await openInventoryReview(page);
    const stock = page.locator(".si-stock-browser");
    await stock.getByRole("button", { name: "전체 목록", exact: true }).click();
    await expect(stock.locator(".si-stock-item > summary")).toHaveCount(3);
    await expect(stock.getByRole("checkbox", { name: reviewNames[0] + " 선택", exact: true })).toHaveCount(0);
    await expect(stock.getByRole("tab", { name: "수정", exact: true })).toHaveCount(0);
    await expect(stock.getByRole("button", { name: "위치 추가", exact: true })).toHaveCount(0);
    const first = stock.locator(`tbody[data-item-id="${reviewItems[0]}"]`);
    await first.locator(".si-stock-item > summary").click();
    await expect(first.locator(".si-stock-detail")).toContainText("26110041");
    await expect(first.locator(".si-stock-item-form")).toHaveCount(0);
    await expect(stock.getByRole("button", { name: /재고 금액 (수정|정정)|최근 입고 단가 정정/, includeHidden: true })).toHaveCount(0);
    await page.locator("#si-tab-quarterly").click();
    await expect(page.locator("#si-quarterly [data-quarterly-item]")).toHaveCount(3);
    await expect(page.locator("[data-quarterly-edit]")).toHaveCount(0);
    const [year, quarter] = (await page.locator("#si-quarterly-period").inputValue()).split("-Q").map(Number);
    state.quarterlyAudits.push({ id: "89000000-0000-4000-8000-000000000001", itemId: reviewItems[0], year, quarter: quarter as 1 | 2 | 3 | 4,
      bookQuantity: 5, countedQuantity: 5, previousLocation: "합성 선반 A", location: "합성 선반 A", reason: "합성 기존 검수 이력", actorId: actors.b, at: "2026-11-18T02:00:00.000Z" });
    state.revision++; await page.locator("#oi-refresh").click();
    const history = page.locator(`[data-quarterly-item="${reviewItems[0]}"] [data-quarterly-history]`);
    await history.locator(":scope > summary").click();
    await expect(history).toContainText("합성 기존 검수 이력");
    expect(fixture.attempts).toEqual([]); expect(fixture.unexpected()).toEqual([]);
  });

  test("shows stable item numbers and shares a saved reorder decision with another read-only account", async ({ page, browser }) => {
    const fixture = await mockInventoryReview(page); await openInventoryReview(page);
    const stock = page.locator(".si-stock-browser");
    await stock.getByRole("button", { name: "전체 목록", exact: true }).click();
    const item = stock.locator(`tbody.si-stock-row[data-item-id="${reviewItems[2]}"]`);
    await expect(item.locator('[data-sheet-column="serial"]')).toHaveText("43");
    await expect(item.locator('[data-sheet-column="productCode"]')).toHaveCount(0);
    await item.locator("summary").click();
    await expect(item.locator(".si-stock-detail")).toContainText("고유번호");
    await expect(item.locator(".si-stock-detail")).toContainText("26110043");
    await stock.locator("#si-stock-search").fill("26110043");
    await expect(stock.locator(".si-stock-item > summary")).toHaveCount(1);
    await expect(stock.locator(".si-stock-item > summary")).toContainText(reviewNames[2]);
    await page.locator("#si-tab-items").click();
    const tableRow = page.getByRole("row").filter({ has: page.getByRole("rowheader", { name: reviewNames[2], exact: false }) });
    await expect(tableRow.locator('[data-sheet-column="serial"]')).toHaveText("43");
    await expect(tableRow.locator('[data-sheet-column="productCode"]')).toHaveCount(0);
    await page.locator("#si-items-columns").click();
    await expect(tableRow.locator('[data-sheet-column="productCode"]')).toHaveText("26110043");
    await page.locator("#si-tab-orders").click();
    await page.locator(".si-shortage-orders > summary").click();
    const shortage = page.locator("#si-shortage"), row = shortage.locator(`[data-shortage-item="${reviewItems[2]}"]`);
    await expect(row).toContainText("현재 0개");
    await expect(row).toContainText("주문 여부 미결정");
    await row.locator("[data-reorder-edit]").click();
    await shortage.locator("#si-reorder-status").selectOption("planned");
    await shortage.locator("#si-reorder-note").fill("합성 공용 주문 검토 메모");
    await shortage.locator("#si-reorder-save").click();
    await expect(row).toContainText("주문 예정");
    await expect(row).toContainText("합성 공용 주문 검토 메모");
    await page.locator("#oi-refresh").click();
    await expect(row).toContainText("합성 공용 주문 검토 메모");
    expect(fixture.attempts).toEqual([{ type: "saveReorderIntent", id: reviewItems[2], expectedRevision: 0, status: "planned", note: "합성 공용 주문 검토 메모" }]);
    const shared = fixture.data.get(projects.first)!;
    expect(reviewStock(shared, reviewItems[2])).toBe(0);
    expect(shared.operations.items[2].revision).toBe(1);
    expect(shared.operations.movements).toEqual([]);
    const reviewerPage = await browser.newPage({ baseURL: new URL(page.url()).origin, viewport: mode.viewport });
    try {
      const reviewer = await mockInventoryReview(reviewerPage, false, { actorId: actors.b, data: fixture.data });
      await openInventoryReview(reviewerPage, "b");
      await reviewerPage.locator("#si-tab-orders").click();
      await reviewerPage.locator(".si-shortage-orders > summary").click();
      const reviewed = reviewerPage.locator(`[data-shortage-item="${reviewItems[2]}"]`);
      await expect(reviewed).toContainText("주문 예정");
      await expect(reviewed).toContainText("합성 공용 주문 검토 메모");
      await expect(reviewed.locator("[data-reorder-edit], [data-shortage-restock]")).toHaveCount(0);
      expect(reviewer.attempts).toEqual([]); expect(reviewer.unexpected()).toEqual([]);
    } finally { await reviewerPage.close(); }
    expect(fixture.educationReads).toEqual([]); expect(fixture.unexpected()).toEqual([]);
  });

  test("clears pending private selection and audit draft after permission denial", async ({ page }) => {
    const fixture = await mockInventoryReview(page); await openInventoryReview(page);
    const stock = page.locator(".si-stock-browser");
    await stock.getByRole("tab", { name: "수정", exact: true }).click();
    await stock.getByRole("button", { name: "전체 목록", exact: true }).click();
    await stock.getByRole("checkbox", { name: reviewNames[0] + " 선택", exact: true }).check();
    await expect(stock.locator(".si-stock-bulk")).toBeVisible();
    await page.locator("#si-tab-quarterly").click();
    await page.locator(`[data-quarterly-item="${reviewItems[0]}"] [data-quarterly-edit]`).click();
    await page.locator("#si-quarterly-count").fill("4");
    await page.locator("#si-quarterly-reason").fill("합성 비공개 미저장 초안");
    fixture.deny(); await page.locator("#oi-refresh").click();
    await expect(page.getByRole("heading", { name: "물품 접근 권한을 확인해 주세요", exact: true })).toBeVisible();
    await expect(page.locator("#si-quarterly")).toHaveCount(0);
    await expect(page.locator(".si-stock-bulk")).toHaveCount(0);
    for (const name of reviewNames) await expect(page.getByText(name, { exact: true })).toHaveCount(0);
    await expect(page.locator('input[value="합성 비공개 미저장 초안"]')).toHaveCount(0);
    expect(fixture.attempts).toEqual([]); expect(fixture.unexpected()).toEqual([]);
  });
});
