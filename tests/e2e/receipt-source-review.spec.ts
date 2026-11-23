import { expect, test } from "@playwright/test";
import type { EvidenceWindow } from "../document-support/inventory-evidence-harness";
import { openInventoryEvidence, openReceiptSourceTools, openEvidenceFileManager } from "../document-support/open-inventory-evidence";

test("original receipt rows can be checked, edited and applied once while preserving the source text", async ({ page }) => {
  await openInventoryEvidence(page);
  const csv = "\uFEFF상호,연습 문구\n거래일자,2031-04-09\n코드,품명,규격,수량,단 가,금 액\n00018,바인더,청색,3,1200,3600\n80000,봉투,소,1,200,200\n합계,,,,,3800";
  await page.locator("#oi-receipt-file").setInputFiles({ name: "문구.csv", mimeType: "text/csv", buffer: Buffer.from(csv) });
  await openReceiptSourceTools(page);
  const summary = page.getByText("영수증 원문 표 · 열 직접 지정", { exact: true });
  await summary.click();
  const grid = page.getByRole("region", { name: "영수증 원문 표", exact: true });
  await expect(grid).toBeVisible();
  if ((page.viewportSize()?.width ?? 0) < 500) {
    expect(await grid.evaluate(element => element.clientWidth <= window.innerWidth && element.scrollWidth > element.clientWidth)).toBe(true);
  }
  await expect(grid.getByText("연습 문구", { exact: true })).toBeVisible();
  await expect(grid.getByRole("checkbox", { name: "1행 품목 선택" })).toBeDisabled();
  await expect(grid.getByRole("checkbox", { name: "6행 품목 선택" })).toBeDisabled();
  await expect(grid.getByRole("checkbox", { name: "4행 품목 선택" })).toBeChecked();
  await grid.getByRole("checkbox", { name: "5행 품목 선택" }).uncheck();
  await expect(grid.getByLabel("E열 항목")).toHaveValue("unitPrice");
  await expect(grid.getByLabel("F열 항목")).toHaveValue("amount");
  await page.getByRole("button", { name: "셀 수정", exact: true }).click();
  await grid.getByLabel("4행 C열 수정").fill("청색 A4");
  await expect(grid.getByText("인식값 청색", { exact: true })).toBeVisible();
  await summary.click();
  await summary.click();
  await expect(grid.getByLabel("4행 C열 수정")).toHaveValue("청색 A4");
  await page.getByRole("button", { name: "선택한 1행 검수표에 적용" }).click();
  const review = page.getByRole("region", { name: "증빙 품목 검수표" });
  await expect(review.getByLabel("물품명", { exact: true })).toHaveValue("바인더");
  await expect(review.getByLabel("규격(선택)", { exact: true })).toHaveValue("청색 A4");
  await expect(review.getByText("코드 00018")).toBeVisible();
  await expect(review.getByLabel("수량", { exact: true })).toHaveValue("3");
  await openReceiptSourceTools(page);
  if (!await grid.isVisible()) await summary.click();
  await page.getByRole("button", { name: "선택한 1행 검수표에 적용" }).click();
  expect(await page.evaluate(() => {
    const fixture = (window as unknown as EvidenceWindow).evidenceHarness;
    const lines = fixture.workspace.ui.receive.lines;
    return [lines.length, lines[0].evidence?.lineAmount, lines[0].raw, fixture.calls.length, fixture.uploads.length];
  })).toEqual([1, 3600, "00018\t바인더\t청색\t3\t1200\t3600", 0, 0]);
});

test("a one-column receipt can be split manually, and in-progress edits survive switching documents", async ({ page }) => {
  await openInventoryEvidence(page);
  await page.locator("#oi-receipt-file").setInputFiles(["first.csv", "second.csv"].map(name => ({
    name, mimeType: "text/csv", buffer: Buffer.from("\uFEFF상호: 연습 문구점\n포장끈 검정 3 200 600\n합계 600"),
  })));
  await openReceiptSourceTools(page);
  const grid = page.getByRole("region", { name: "영수증 원문 표", exact: true });
  await expect(grid).toBeVisible();
  await expect(grid.getByRole("checkbox", { name: "1행 품목 선택" })).toBeDisabled();
  await page.getByRole("button", { name: "셀 수정", exact: true }).click();
  const addColumn = page.getByRole("button", { name: "빈 열 추가" });
  for (let n = 0; n < 4; n++) await addColumn.click();
  const roles = ["name", "spec", "quantity", "unitPrice", "amount"];
  const values = ["포장끈", "검정색", "3", "200", "600"];
  for (const [i, letter] of ["A", "B", "C", "D", "E"].entries()) {
    await grid.getByLabel(letter + "열 항목").selectOption(roles[i]);
    await grid.getByLabel("2행 " + letter + "열 수정").fill(values[i]);
  }
  await grid.getByRole("checkbox", { name: "2행 품목 선택" }).check();
  await openEvidenceFileManager(page);
  await page.getByRole("button", { name: "second.csv 문서 선택" }).click();
  await page.getByRole("button", { name: "first.csv 문서 선택" }).click();
  await openReceiptSourceTools(page);
  await expect(grid.getByLabel("2행 B열 수정")).toHaveValue("검정색");
  await page.getByRole("button", { name: "선택한 1행 검수표에 적용" }).click();
  const review = page.getByRole("region", { name: "증빙 품목 검수표" });
  await expect(review.getByLabel("규격(선택)", { exact: true })).toHaveValue("검정색");
  await expect(review.getByLabel("단가(선택)", { exact: true })).toHaveValue("200");
  expect(await page.evaluate(() => {
    const fixture = (window as unknown as EvidenceWindow).evidenceHarness;
    const [line] = fixture.workspace.ui.receive.lines;
    return [line.evidence?.source.filename, line.evidence?.source.row, line.evidence?.lineAmount, fixture.calls.length];
  })).toEqual(["first.csv", 2, 600, 0]);
});

test("a supplier layout is remembered by choice and reads fresh values from the next document", async ({ page }) => {
  await openInventoryEvidence(page);
  const receipt = (name: string, item: string, qty: number) => ({
    name, mimeType: "text/csv",
    buffer: Buffer.from(`\uFEFF상호: 연습문구\n거래일자: 2031-04-09\n내역,모델,수량,단가,금액\n${item},A4,${qty},900,${qty * 900}\n합계,,,,${qty * 900}`),
  });
  await page.locator("#oi-receipt-file").setInputFiles(receipt("첫번째.csv", "색지", 2));
  await openReceiptSourceTools(page);
  const grid = page.getByRole("region", { name: "영수증 원문 표", exact: true });
  await expect(grid).toBeVisible();
  await grid.getByLabel("A열 항목").selectOption("name");
  await grid.getByLabel("B열 항목").selectOption("spec");
  const remember = page.getByRole("checkbox", { name: "이 거래처의 열 배치 기억" });
  await expect(remember).not.toBeChecked();
  await remember.check();
  await page.getByRole("button", { name: "선택한 1행 검수표에 적용" }).click();
  await openReceiptSourceTools(page);
  await expect(page.getByText(/이 브라우저에 열 배치를 기억했습니다/u)).toBeVisible();
  await openEvidenceFileManager(page);
  await page.locator("#oi-receipt-file").setInputFiles(receipt("두번째.csv", "도화지", 5));
  await page.getByRole("button", { name: "두번째.csv 문서 선택" }).click();
  const review = page.getByRole("region", { name: "증빙 품목 검수표" });
  await expect(review.getByLabel("물품명", { exact: true })).toHaveValue("도화지");
  await expect(review.getByLabel("수량", { exact: true })).toHaveValue("5");
  await expect(review.getByLabel("규격(선택)", { exact: true })).toHaveValue("A4");
  expect(await page.evaluate(() => (window as unknown as EvidenceWindow).evidenceHarness.calls)).toEqual([]);
});
