import { expect, test, type Page } from "@playwright/test";
import type { EvidenceWindow } from "../document-support/inventory-evidence-harness";
import { syntheticStatementPdf } from "../document-support/inventory-evidence-fixtures";
import {
  goToReceiptConfirmation, openEvidenceFileManager, openInventoryEvidence, openReceiptWarning, pasteInventoryEvidence,
} from "../document-support/open-inventory-evidence";
import { syntheticReleaseStatement } from "../document-support/receiving-release-fixtures";

const heading = "물품명\t규격\t수량\t단위\t단가\t금액";
const firstTable = [heading, "검정 볼팬\t\t1\t개\t1000\t2000", "색연필\t12색\t3\t세트\t1100\t3300"].join("\n");
const secondTable = [heading, "공책\tA5\t4\t권\t1200\t4800"].join("\n");
const rows = (page: Page) => page.locator(".si-receipt-line");
const item = (page: Page, index = 0) => rows(page).nth(index).getByLabel("물품명", { exact: true });
const quantity = (page: Page, index = 0) => rows(page).nth(index).getByLabel("수량", { exact: true });
const result = (page: Page) => page.locator("#si-gpt-result");
const apply = (page: Page) => page.locator("#si-gpt-apply");
const activeId = (page: Page) => page.evaluate(() => (window as unknown as EvidenceWindow).evidenceHarness.workspace.ui.activeDocumentId);

async function activity(page: Page) {
  return page.evaluate(() => {
    const h = (window as unknown as EvidenceWindow).evidenceHarness;
    return { reads: h.reads, ocr: h.ocrCalls, uploads: h.uploads.length, commands: h.calls.length, purchases: h.snapshot.operations.purchases.length };
  });
}
const idle = { reads: [], ocr: [], uploads: 0, commands: 0, purchases: 0 };

async function openResult(page: Page, filename: string) {
  if (!await result(page).isVisible()) await page.locator("#si-gpt-open").click();
  await expect(result(page)).toBeEditable();
  await expect(page.locator("#si-gpt-source")).toContainText(filename);
}

async function selectDocument(page: Page, filename: string) {
  const file = page.getByRole("button", { name: filename + " 문서 선택", exact: true });
  if (!await file.isVisible()) await openEvidenceFileManager(page);
  await file.click();
  await expect.poll(() => page.evaluate(() => (window as unknown as EvidenceWindow).evidenceHarness.workspace.ui.file?.name)).toBe(filename);
}

test("a pasted GPT table stays with its original PDF through review and one idempotent receipt", async ({ page }) => {
  await openInventoryEvidence(page);
  const file = await syntheticReleaseStatement();
  await page.locator("#si-gpt-file").setInputFiles(file);
  await expect(page.locator(".si-receive")).toHaveAttribute("data-intake-stage", "upload");
  await expect(rows(page)).toHaveCount(0);
  const id = await activeId(page);
  expect(id).toBeTruthy();
  const original = await page.evaluateHandle(() => (window as unknown as EvidenceWindow).evidenceHarness.workspace.ui.file);
  expect(await activity(page)).toEqual(idle);

  await page.evaluate(() => {
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: {
      writeText: async (text: string) => { (window as Window & { copiedRequest?: string }).copiedRequest = text; },
    } });
  });
  await page.locator("#si-gpt-copy").click();
  const copied = await page.evaluate(() => (window as Window & { copiedRequest?: string }).copiedRequest);
  expect(copied).toContain(heading);
  expect(copied).toContain("https://hwasun-admin-review-20261103.parkjuha.chatgpt.site/?view=operations-inventory&inventory=receive");
  expect(copied).not.toContain(file.name);
  expect(copied).not.toContain("합성공급상점");

  await openResult(page, file.name);
  await expect(apply(page)).toBeDisabled();
  for (const invalid of ["표가 없는 답변입니다.", firstTable + "\n" + secondTable]) {
    await result(page).fill(invalid);
    await apply(page).click();
    await expect(page.locator("#si-gpt-error")).toBeVisible();
    await expect(result(page)).toHaveValue(invalid);
    await expect(rows(page)).toHaveCount(0);
    expect(await activeId(page)).toBe(id);
  }
  // Native paste into this editor must not also start the general spreadsheet import.
  await result(page).fill("");
  const acceptsPaste = await result(page).evaluate((element, text) => {
    const data = new DataTransfer();
    data.setData("text/plain", text);
    return element.dispatchEvent(new ClipboardEvent("paste", { clipboardData: data, bubbles: true, cancelable: true }));
  }, firstTable);
  if (acceptsPaste) await page.keyboard.insertText(firstTable);
  await expect(result(page)).toHaveValue(firstTable);
  await expect(page.locator("#si-gpt-error")).toHaveCount(0);
  await expect(rows(page)).toHaveCount(0);
  await apply(page).click();
  await expect(page.locator(".si-receive")).toHaveAttribute("data-intake-stage", "review");
  await expect(rows(page)).toHaveCount(2);
  expect(await activeId(page)).toBe(id);
  expect(await page.evaluate(file => {
    const ui = (window as unknown as EvidenceWindow).evidenceHarness.workspace.ui;
    return ui.documents.length === 1 && ui.file === file && ui.documents[0].file === file;
  }, original)).toBe(true);
  await original.dispose();
  await expect(item(page)).toHaveValue("검정 볼팬");
  await expect(item(page, 1)).toHaveValue("색연필");
  await expect(quantity(page)).toHaveValue("1");
  await item(page).fill("검정 볼펜");
  await quantity(page).fill("2");
  await page.locator("#oi-purchase-date").fill("2031-04-09");
  await page.locator("#oi-purchase-vendor").fill("합성공급상점");
  await expect(page.getByRole("button", { name: "입고 확정 단계로" })).toBeDisabled();
  await expect(rows(page).first().locator('[data-field="category"]').getByRole("button", { name: "1행 원본 확인" })).toHaveText("!");
  await openReceiptWarning(page, 1);
  await page.getByRole("checkbox", { name: /1행.*원본에도 규격 미기재/u }).click();
  await goToReceiptConfirmation(page);
  const post = page.getByRole("button", { name: "라벨 없이 입고 확정", exact: true });
  await expect(post).toBeDisabled();
  await page.locator("#oi-purchase-confirm").check();
  expect(await activity(page)).toEqual(idle);

  // A lost acknowledgement must not store a second file or create a second receipt.
  await page.evaluate(() => { (window as unknown as EvidenceWindow).evidenceHarness.flags.uncertain = true; });
  await post.click();
  await page.getByRole("button", { name: "같은 요청 결과 다시 확인" }).click();
  await expect(page.locator("#si-notice")).toContainText("입고를 확정했습니다");
  const saved = await page.evaluate(() => {
    const h = (window as unknown as EvidenceWindow).evidenceHarness;
    return { calls: h.calls, upload: h.uploads[0], purchases: h.snapshot.operations.purchases, labels: h.pdfs.length };
  });
  expect(saved.calls).toHaveLength(2);
  expect(saved.calls[1]).toEqual(saved.calls[0]);
  expect(saved.calls[0].command).toMatchObject({
    type: "receive", date: "2031-04-09", vendor: "합성공급상점", evidenceId: "b3000000-0000-4000-8000-000000000001",
    lines: [
      { item: { name: "검정 볼펜", unit: "개" }, quantity: 2, unitPrice: 1000 },
      { item: { name: "색연필", unit: "세트", spec: "12색" }, quantity: 3, unitPrice: 1100 },
    ],
  });
  expect(saved.upload.name).toBe(file.name);
  expect(Buffer.from(saved.upload.bytes).equals(file.buffer)).toBe(true);
  expect(saved.purchases).toHaveLength(1);
  expect(saved.labels).toBe(0);
  await selectDocument(page, file.name);
  await expect(post).toHaveCount(0);
  await expect(page.locator("#si-gpt-apply:enabled")).toHaveCount(0);
  expect(await activity(page)).toEqual({ ...idle, uploads: 1, commands: 2, purchases: 1 });
});

test("switching PDFs isolates GPT drafts and cancelling a replacement preserves reviewed cells", async ({ page }) => {
  await openInventoryEvidence(page);
  const first = await syntheticReleaseStatement();
  const second = { name: "다른-합성-명세.pdf", mimeType: "application/pdf", buffer: Buffer.from(await syntheticStatementPdf()) };
  await page.locator("#si-gpt-file").setInputFiles(first);
  await openResult(page, first.name);
  await result(page).fill(firstTable);
  const firstId = await activeId(page);
  await page.locator("#si-gpt-file").setInputFiles(second);
  await selectDocument(page, second.name);
  await openResult(page, second.name);
  await expect(result(page)).toHaveValue("");
  const secondId = await activeId(page);
  expect(secondId).not.toBe(firstId);
  await result(page).fill(secondTable);
  await apply(page).click();
  await expect(item(page)).toHaveValue("공책");
  await item(page).fill("수정한 공책");
  await quantity(page).fill("7");
  await openResult(page, second.name);
  await result(page).fill(secondTable);
  await apply(page).click();
  await expect(page.locator("#si-notice")).toContainText("이미 적용한 GPT 표");
  await expect(item(page)).toHaveValue("수정한 공책");
  await expect(quantity(page)).toHaveValue("7");
  await openResult(page, second.name);
  await result(page).fill(firstTable);
  const cancel = page.waitForEvent("dialog").then(async dialog => {
    const type = dialog.type();
    await dialog.dismiss();
    return type;
  });
  await apply(page).click();
  expect(await cancel).toBe("confirm");
  await expect(rows(page)).toHaveCount(1);
  await expect(item(page)).toHaveValue("수정한 공책");
  await expect(quantity(page)).toHaveValue("7");
  expect(await activeId(page)).toBe(secondId);

  await selectDocument(page, first.name);
  await openResult(page, first.name);
  await expect(result(page)).toHaveValue(firstTable);
  expect(await activeId(page)).toBe(firstId);
  await apply(page).click();
  await expect(rows(page)).toHaveCount(2);
  await selectDocument(page, second.name);
  await expect(item(page)).toHaveValue("수정한 공책");
  await expect(quantity(page)).toHaveValue("7");
  expect(await activeId(page)).toBe(secondId);
  expect(await activity(page)).toEqual(idle);
});

test("the optional automatic reader and a GPT draft keep separate files, text and review rows", async ({ page }) => {
  await openInventoryEvidence(page);
  const file = await syntheticReleaseStatement();
  const automatic = { name: "자동판독-합성.pdf", mimeType: "application/pdf", buffer: Buffer.from(await syntheticStatementPdf()) };
  await page.locator("#oi-receipt-file").setInputFiles(automatic);
  await expect(item(page)).toHaveValue("SYNTHETIC_PDF_ITEM", { timeout: 15000 });
  const originalId = await activeId(page);
  await item(page).fill("자동판독 후 수정");
  await page.getByRole("button", { name: "1단계 증빙 준비", exact: true }).click();
  await page.locator("#si-gpt-file").setInputFiles(file);
  await openResult(page, file.name);
  await result(page).fill(secondTable);
  await apply(page).click();
  await expect(item(page)).toHaveValue("공책");
  await selectDocument(page, automatic.name);
  expect(await activeId(page)).toBe(originalId);
  await expect(item(page)).toHaveValue("자동판독 후 수정");
  await expect(quantity(page)).toHaveValue("3");
  await selectDocument(page, file.name);
  await expect(item(page)).toHaveValue("공책");
  expect(await activity(page)).toEqual({ ...idle, reads: [automatic.name] });
});

test("a table entered first cannot post without evidence and a page paste cannot overwrite pending input", async ({ page }) => {
  await openInventoryEvidence(page);
  await page.locator("#si-gpt-open").click();
  await result(page).fill(firstTable);
  await expect(apply(page)).toBeDisabled();
  const file = await syntheticReleaseStatement();
  await page.locator("#si-gpt-file").setInputFiles(file);
  const id = await activeId(page);
  await openResult(page, file.name);
  await expect(result(page)).toHaveValue(firstTable);
  await pasteInventoryEvidence(page, secondTable);
  await expect(result(page)).toHaveValue(firstTable);
  await expect(rows(page)).toHaveCount(0);
  await page.locator("#si-gpt-clear").click();
  await expect(apply(page)).toBeDisabled();
  await page.locator("#si-gpt-open").click();
  await pasteInventoryEvidence(page, secondTable);
  await expect(item(page)).toHaveValue("공책");
  expect(await activeId(page)).toBe(id);
  expect(await activity(page)).toEqual(idle);
});

test("explicit OCR on an attached original can be replaced and restored without changing its file or metadata", async ({ page }) => {
  await openInventoryEvidence(page);
  const file = { name: "추가-판독.pdf", mimeType: "application/pdf", buffer: Buffer.from(await syntheticStatementPdf()) };
  await page.locator("#si-gpt-file").setInputFiles(file);
  const id = await activeId(page);
  expect(await activity(page)).toEqual(idle);
  await page.locator("#si-gpt-ocr").click();
  await expect(item(page)).toHaveValue("SYNTHETIC_PDF_ITEM", { timeout: 15000 });
  await page.locator("#oi-purchase-vendor").fill("편집한 공급처");
  await page.locator("#oi-purchase-date").fill("2031-04-12");
  await quantity(page).fill("6");
  await openResult(page, file.name);
  await result(page).fill(secondTable);
  await expect(page.getByRole("button", { name: "입고 확정 단계로" })).toBeDisabled();
  page.once("dialog", dialog => dialog.accept());
  await apply(page).click();
  await expect(item(page)).toHaveValue("공책");
  await expect(quantity(page)).toHaveValue("4");
  await expect(page.locator("#oi-purchase-vendor")).toHaveValue("편집한 공급처");
  await expect(page.locator("#oi-purchase-date")).toHaveValue("2031-04-12");
  expect(await activeId(page)).toBe(id);
  page.once("dialog", dialog => dialog.accept());
  await page.locator("#si-restore").click();
  await expect(item(page)).toHaveValue("SYNTHETIC_PDF_ITEM");
  await expect(quantity(page)).toHaveValue("6");
  expect(await activeId(page)).toBe(id);
  expect(await activity(page)).toEqual({ ...idle, reads: [file.name] });
});

test("blocked clipboard access offers a manual request and switching institutions clears the unsubmitted response", async ({ page }) => {
  await openInventoryEvidence(page);
  const file = await syntheticReleaseStatement();
  await page.locator("#si-gpt-file").setInputFiles(file);
  await page.evaluate(() => { Object.defineProperty(navigator, "clipboard", { value: undefined, configurable: true }); });
  await page.locator("#si-gpt-copy").click();
  const template = page.locator("#si-gpt-request textarea");
  await expect(template).toHaveValue(new RegExp(heading));
  await expect(template).not.toBeEditable();
  await openResult(page, file.name);
  await result(page).fill(firstTable);
  await page.evaluate(() => {
    const h = (window as unknown as EvidenceWindow).evidenceHarness;
    h.scope = { ...h.scope!, projectId: "b1000000-0000-4000-8000-000000000002" };
    h.workspace.refreshPermissions();
  });
  await page.locator("#si-tab-receive").click();
  await page.locator("#si-gpt-open").click();
  await expect(result(page)).toHaveValue("");
  await expect(apply(page)).toBeDisabled();
  await expect(page.locator("body")).not.toContainText(file.name);
  expect(await activeId(page)).toBeNull();
  expect(await activity(page)).toEqual(idle);
});
