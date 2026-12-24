import { expect, test, type Page } from "@playwright/test";
import { projects } from "./education-shared-fixture";
import { mockInventoryReview, openInventoryReview, reviewItems, reviewNames, reviewStock } from "./inventory-review-fixture";

const purpose = { id: "87000000-0000-4000-8000-000000000012", name: "합성 만들기 수업" };
const basic = ["연번", "물품명", "규격", "수량", "위치"];

async function ledgerFixture(page: Page) {
  const api = await mockInventoryReview(page);
  const state = api.data.get(projects.first)!;
  state.purposeGroups.push(purpose);
  state.itemPurposes.push({ itemId: reviewItems[0], purposeId: purpose.id, quickPurchaseId: null, formalizedAt: null });
  const ledger = page.locator(".si-stock-browser");
  const button = (name: string) => ledger.getByRole("button", { name, exact: true });
  return { api, state, ledger, button };
}

for (const width of [1149, 390]) {
  test(`ledger fits five basic columns and expands the same rows with separate classifications at ${width}px`, async ({ page }, info) => {
    await page.setViewportSize({ width, height: width === 390 ? 844 : 909 });
    const { api, ledger, button } = await ledgerFixture(page);
    await openInventoryReview(page);
    await expect(button("전체 목록")).toHaveAttribute("aria-pressed", "true");
    const headings = ledger.locator("thead [data-sheet-column]");
    const first = ledger.locator(`tbody[data-item-id="${reviewItems[0]}"]`);
    const scroller = ledger.locator(".si-ledger-sheet-scroll");
    await expect(headings).toHaveText(basic);
    await expect(first.locator('[data-sheet-column="name"]')).toContainText(reviewNames[0]);
    await expect(first.locator('[data-sheet-column="location"]')).toHaveText("합성 선반 A");
    expect(await scroller.evaluate(el => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
    if (width === 390) await ledger.locator(".si-stock-filters").evaluate(el => el.scrollIntoView({ block: "start" }));
    await page.screenshot({ path: info.outputPath("ledger-basic.png") });
    await button("상세 열 보기").click();
    await expect(headings).toHaveText([...basic, "단가", "금액", "고유번호", "지출분류", "용도분류"]);
    await expect(first.locator('[data-sheet-column="unitPrice"]')).toHaveText("100원");
    await expect(first.locator('[data-sheet-column="amount"]')).toContainText("500원");
    await expect(first.locator('[data-sheet-column="productCode"]')).toHaveText("26110041");
    await expect(first.locator('[data-sheet-column="category"]')).toHaveText("교육 > 수업 > 소모품");
    await expect(first.locator('[data-sheet-column="purpose"]')).toHaveText(purpose.name);
    await first.locator('[data-sheet-column="purpose"]').scrollIntoViewIfNeeded();
    if (width === 390) expect(await scroller.evaluate(el => el.scrollLeft)).toBeGreaterThan(0);
    expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(1);
    await page.screenshot({ path: info.outputPath("ledger-details.png") });
    await button("상세 열 숨기기").click();
    await expect(headings).toHaveText(basic);
    await expect(ledger.locator("tbody.si-stock-row")).toHaveCount(3);
    expect(api.attempts).toEqual([]);
    expect(api.unexpected()).toEqual([]);
  });
}

test("manual classification starts from the current path and a new purpose requires explicit confirmation", async ({ page }) => {
  const { api, state, ledger } = await ledgerFixture(page);
  const original = structuredClone(state.operations);
  await openInventoryReview(page);
  const item = ledger.locator(`tbody[data-item-id="${reviewItems[1]}"]`);
  await item.locator(".si-stock-item > summary").click();
  await item.getByRole("button", { name: "지출분류 새로 입력" }).click();
  for (const [field, value] of [["관", "교육"], ["항", "수업"], ["목", "소모품"]]) {
    await expect(item.getByRole("textbox", { name: field + " 직접 입력" })).toHaveValue(value);
  }
  await item.getByRole("button", { name: "용도분류 새로 입력" }).click();
  const manual = item.getByRole("textbox", { name: "용도분류 직접 입력" });
  const save = item.getByRole("button", { name: "변경 저장" });
  const confirm = page.getByRole("dialog", { name: "저장하시겠습니까?" });
  await manual.fill(purpose.name);
  await expect(item).toContainText("기존 용도분류를 선택했습니다.");
  await save.click();
  await expect(confirm).toContainText(purpose.name);
  await expect(confirm).not.toContainText("용도분류 신규 추가");
  await confirm.getByRole("button", { name: "취소" }).click();
  const newPurpose = "합성 체육 활동";
  await manual.fill(newPurpose);
  await save.click();
  await expect(confirm).toContainText("용도분류 신규 추가");
  await expect(confirm).toContainText(newPurpose);
  expect(api.attempts).toEqual([]);
  await confirm.getByRole("button", { name: "저장", exact: true }).click();
  await expect.poll(() => state.itemPurposes.length).toBe(2);
  const group = state.purposeGroups.find(current => current.name === newPurpose)!;
  expect(state.purposeGroups).toEqual([purpose, group]);
  expect(api.attempts).toEqual([
    { type: "createPurposeGroup", id: group.id, name: newPurpose, expectedInventoryRevision: 1 },
    { type: "assignItemPurpose", id: expect.any(String), itemIds: [reviewItems[1]], purposeId: group.id, expectedInventoryRevision: 2 },
  ]);
  expect(state.operations).toEqual(original);
  expect(api.unexpected()).toEqual([]);
});

test("ledger remembers the chosen grouping when revisited but does not retain a temporary filter", async ({ page }) => {
  const { api, ledger, button } = await ledgerFixture(page);
  await openInventoryReview(page);
  const shortage = ledger.getByRole("checkbox", { name: "수량 부족만" });
  await expect(shortage).toBeHidden();
  await button("필터").click();
  await shortage.check();
  await expect(ledger.locator("tbody.si-stock-row")).toHaveCount(1);
  await expect(ledger.locator("tbody.si-stock-row")).toContainText(reviewNames[2]);
  await button("보관 위치별").click();
  await page.getByRole("tab", { name: "최근 입출고", exact: true }).click();
  await expect(ledger).toBeHidden();
  await page.getByRole("tab", { name: "물품 대장", exact: true }).click();
  await expect(button("보관 위치별")).toHaveAttribute("aria-pressed", "true");
  await button("전체 목록").click();
  await expect(ledger.locator("tbody.si-stock-row")).toHaveCount(3);
  expect(api.attempts).toEqual([]);
  expect(api.unexpected()).toEqual([]);
});

for (const [kind, title, query, target, action] of [
  ["category", "지출분류", "소모품", "교육 › 수업 › 소모품", "분류 이동"],
  ["location", "보관 위치", "새 선반", "합성 새 선반", "위치 이동"],
  ["purpose", "용도분류", "만들기", purpose.name, "용도 지정"],
] as const) {
  test(`fill missing ${kind} using the filtered selection and search, preserving existing entries and quantities`, async ({ page }, info) => {
    const { api, state, ledger, button } = await ledgerFixture(page);
    if (kind === "category") {
      state.itemMetadata[1].category = "교육 > 수업";
      state.itemMetadata[2].category = "";
    }
    if (kind === "location") state.operations.items[1].data.location = "";
    const before = reviewItems.map(id => reviewStock(state, id));
    await openInventoryReview(page);
    const missing = ledger.getByRole("combobox", { name: "미입력 항목" });
    await missing.selectOption(kind);
    await expect(ledger.locator("tbody.si-stock-row")).toHaveCount(2);
    await expect(ledger.locator(`tbody[data-item-id="${reviewItems[0]}"]`)).toHaveCount(0);
    await button("모아서 입력").click();
    await button("목록 전체 선택 2종").click();
    await button("전체 선택 해제").click();
    await expect(ledger.locator("tbody.si-stock-row input:checked")).toHaveCount(0);
    await button("목록 전체 선택 2종").click();
    await button("상세 열 보기").click();
    await button("상세 열 숨기기").click();
    await expect(ledger.locator("tbody.si-stock-row input:checked")).toHaveCount(2);
    await expect(ledger.getByRole("combobox", { name: "이동 기준" })).toHaveValue(kind);
    await button(title + " 검색").click();
    await ledger.getByRole("searchbox", { name: title + " 검색" }).fill(query);
    const choices = ledger.getByRole("group", { name: title + " 검색 결과" });
    await expect(choices.getByRole("button")).toHaveCount(1);
    await page.screenshot({ path: info.outputPath("ledger-" + kind + "-selection.png"), fullPage: true });
    await choices.getByRole("button", { name: target, exact: true }).click();
    expect(api.attempts).toEqual([]);
    await button(action).click();
    await expect(ledger.locator(".portal-status-toast")).toContainText("이동 완료 · 2종");
    expect(api.attempts).toHaveLength(1);
    if (kind === "purpose") {
      expect(api.attempts[0]).toMatchObject({ type: "assignItemPurpose", purposeId: purpose.id, itemIds: reviewItems.slice(1) });
      expect(state.itemPurposes.map(item => item.purposeId)).toEqual([purpose.id, purpose.id, purpose.id]);
    } else {
      const value = kind === "location" ? target : "교육 > 수업 > 소모품";
      expect(api.attempts[0]).toMatchObject({ type: "moveItems", kind, value,
        items: reviewItems.slice(1).map(itemId => ({ itemId, expectedItemRevision: 1 })) });
      if (kind === "location") expect(state.operations.items.map(item => item.data.location)).toEqual(["합성 선반 A", value, value]);
      else expect(state.itemMetadata.map(item => item.category)).toEqual([value, value, value]);
    }
    await button("수정 마치기").click();
    await button("전체 목록").click();
    await expect(missing.locator(`option[value="${kind}"]`)).toHaveText(title + " · 0종");
    await expect(ledger.locator("tbody.si-stock-row")).toHaveCount(3);
    expect(reviewItems.map(id => reviewStock(state, id))).toEqual(before);
    expect(api.unexpected()).toEqual([]);
  });
}
