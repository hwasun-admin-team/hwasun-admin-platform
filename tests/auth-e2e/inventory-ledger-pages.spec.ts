import { expect, test } from "@playwright/test";
import { projects } from "./education-shared-fixture";
import { mockInventoryReview, openInventoryReview, reviewNames } from "./inventory-review-fixture";

test.use({ viewport: { width: 390, height: 844 } });

test("searches all ledger pages, prints a selection across pages and exports the entire result", async ({ page }) => {
  test.slow();
  const api = await mockInventoryReview(page, false);
  const state = api.data.get(projects.first)!;
  const source = state.operations.items[0];
  for (let i = 1; i <= 60; i++) {
    const id = "81100000-0000-4000-8000-" + String(i).padStart(12, "0");
    state.operations.items.push({ ...source, id, data: { ...source.data, name: "추가 문구 " + i } });
    state.itemMetadata.push({ itemId: id, category: state.itemMetadata[0].category });
    state.itemNumbers.push({ itemId: id, serial: 100 + i, productCode: "2611" + String(100 + i).padStart(4, "0") });
    state.itemRegistrations.push({ itemId: id, registeredAt: new Date().toISOString() });
  }
  await openInventoryReview(page);
  const ledger = page.locator(".si-stock-browser");
  await ledger.getByRole("button", { name: "지출분류별", exact: true }).click();
  const group = ledger.locator(".si-stock-leaf").filter({ hasText: "소모품" });
  const rows = group.locator("tbody.si-stock-row");
  await expect(rows).toHaveCount(30);
  await expect(group.locator(":scope > summary")).toContainText("62종");
  const table = group.getByRole("region", { name: /표$/ });
  expect(await table.evaluate(el => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
  const summary = group.locator(".si-stock-item > summary").first();
  await expect(summary).not.toHaveAttribute("aria-controls");
  await summary.click();
  await expect(summary).toHaveAttribute("aria-controls", /^si-stock-detail-/);
  const id = await summary.getAttribute("aria-controls");
  await expect(page.locator("#" + id)).toBeVisible();
  const more = ledger.getByRole("button", { name: "더보기", exact: true });
  await more.click();
  const exported = page.waitForEvent("download");
  await ledger.getByRole("button", { name: "엑셀용 목록 내려받기" }).click();
  const csv = await (await exported).createReadStream();
  let data = "";
  for await (const part of csv!) data += part.toString();
  expect(data).toContain("추가 문구 60");
  await ledger.getByRole("button", { name: "라벨 선택", exact: true }).click();
  await rows.first().getByRole("checkbox").check();
  await group.getByRole("button", { name: "다음", exact: true }).click();
  await expect(group.getByText("62종 중 31–60")).toBeVisible();
  await rows.first().getByRole("checkbox").check();
  await group.getByRole("combobox", { name: /페이지 선택/ }).selectOption("2");
  await expect(rows).toHaveCount(2);
  await expect(rows.last()).toContainText("추가 문구 60");
  const search = ledger.getByRole("searchbox");
  await search.fill("가위 선반");
  await expect(rows).toHaveCount(1);
  await expect(rows.first()).toContainText(reviewNames[0]);
  await expect(rows.first().getByRole("checkbox")).toBeChecked();
  await search.fill("");
  await ledger.getByRole("button", { name: "출력 대상 확인 · 2종" }).click();
  const dialog = page.getByRole("dialog", { name: "라벨 출력 대상 확인" });
  await expect(dialog.locator("tbody tr")).toHaveCount(2);
  await expect(dialog).toContainText(reviewNames[0]);
  await page.keyboard.press("Escape");
  await expect(ledger.getByRole("button", { name: "출력 대상 확인 · 2종" })).toBeFocused();
  await expect(rows.first().getByRole("checkbox")).toBeChecked();
  await page.locator("#si-tab-items").click();
  const labels = page.locator("#si-panel-items");
  await labels.getByRole("searchbox").fill("가위 선반");
  await expect(labels.locator(".si-label-catalog caption")).toHaveText("검색 결과 1종");
  await expect(labels.getByRole("checkbox", { name: reviewNames[0] + " 라벨 선택", exact: true })).toBeChecked();
  expect(api.attempts).toHaveLength(0);
});

test("the ledger and label directory return the same products for twenty cross-field searches", async ({ page }) => {
  test.slow();
  await mockInventoryReview(page, false);
  await openInventoryReview(page);
  const cases: [string, number[]][] = [
    ["가위 선반", [0]], ["선반 가위", [0]], ["26110041 규격", [0]], ["규격 26110042", [1]],
    ["부재 선반", []], ["B 26110042", [1]], ["b 선반", [1]], ["합성 26110043", [2]],
    ["공통 기타", [2]], ["비품 보관", [2]], ["문구 비품", []], ["기타 위치", [2]],
    ["규격 수업", [0, 1]], ["교육 소모품", [0, 1]], ["교육 > 수업", [0, 1]], ["  가위    A ", [0]],
    ["합성 규격", [0, 1, 2]], ["선반 Z", []], ["41 42", []], ["보관 C", [2]],
  ];
  for (const mode of ["stock", "items"]) {
    await page.locator("#si-tab-" + mode).click();
    const panel = page.locator("#si-panel-" + mode);
    const rows = mode === "stock" ? panel.locator("tbody.si-stock-row th[scope=row]") : panel.locator(".si-label-catalog tbody th[scope=row]");
    for (const [query, matches] of cases) {
      await panel.getByRole("searchbox").fill(query);
      const expected = matches.map(index => reviewNames[index]).sort();
      await expect.poll(() => rows.evaluateAll(nodes => nodes.map(node => node.getAttribute("aria-label")).sort()),
        { message: mode + " · " + query }).toEqual(expected);
    }
  }
});

test("finds and reclassifies a product in the last category group page", async ({ page }) => {
  const api = await mockInventoryReview(page);
  const state = api.data.get(projects.first)!;
  for (let i = 1; i <= 18; i++) {
    state.groups.push({ id: "87100000-0000-4000-8000-" + String(i).padStart(12, "0"),
      kind: "category", value: "분류" + String(i).padStart(2, "0") + " > 1항 > 1목", revision: 1 });
  }
  await openInventoryReview(page);
  const stock = page.locator(".si-stock-browser");
  await stock.getByRole("button", { name: "지출분류별", exact: true }).click();
  await expect(stock.locator(".si-stock-gwan")).toHaveCount(12);
  await stock.getByRole("button", { name: "정보 수정", exact: true }).click();
  await stock.getByRole("checkbox", { name: reviewNames[0] + " 선택", exact: true }).check();
  await stock.getByRole("combobox", { name: "옮길 분류", exact: true }).selectOption({ label: "분류18 › 1항 › 1목" });
  await stock.getByRole("button", { name: "분류 이동", exact: true }).click();
  await expect(stock.getByRole("combobox", { name: "관 페이지 선택", exact: true })).toHaveValue("1");
  await expect(stock.locator("tbody.si-stock-row[data-move-arrived=true]")).toContainText(reviewNames[0]);
  expect(api.attempts).toHaveLength(1);
});

test("shows unassigned stock before empty shelves when opening the location view", async ({ page }) => {
  const api = await mockInventoryReview(page);
  for (const item of api.data.get(projects.first)!.operations.items) item.data.location = "";
  await openInventoryReview(page);
  const ledger = page.locator(".si-stock-browser");
  await ledger.getByRole("button", { name: "보관 위치별", exact: true }).click();
  const first = ledger.locator(".si-stock-location").first();
  await expect(first.locator(":scope > summary")).toContainText("기타 위치");
  await expect(first.locator("tbody.si-stock-row")).toHaveCount(3);
});
