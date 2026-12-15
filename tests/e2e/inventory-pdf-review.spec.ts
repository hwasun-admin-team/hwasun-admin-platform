import { expect, test, type Page } from "@playwright/test";
import { openInventoryEvidence, goToReceiptConfirmation } from "../document-support/open-inventory-evidence";
import { plainRow, paperRow, reading, mockPdfService, probePdf, scanFixture, setReader } from "../document-support/receipt-pdf-fixture";
import { statementItems, syntheticReleaseStatement } from "../document-support/receiving-release-fixtures";
import type { EvidenceWindow } from "../document-support/inventory-evidence-harness";
import type { PdfRow } from "../../src/receipt-pdf-reader";

test.use({ serviceWorkers: "block" });
const action = (page: Page) => page.locator("#si-gpt-request-open");
const lines = (page: Page) => page.locator(".si-receipt-line");
const status = (page: Page) => page.locator(".si-pdf-action");
const receive = (page: Page) => page.getByRole("button", { name: "라벨 없이 입고 확정", exact: true });
const activity = (page: Page) => page.evaluate(() => {
  const h = (window as unknown as EvidenceWindow).evidenceHarness;
  return { reads: h.reads.length, writes: h.calls.length, uploads: h.uploads.length, purchases: h.snapshot.operations.purchases.length,
    saved: h.snapshot.operations.purchases.at(-1)?.data.lines.map(l => l.quantity) ?? [],
    items: h.snapshot.operations.items.map(i => [i.data.name, i.data.unit]), command: h.calls[0]?.command.type,
    confirmed: h.workspace.ui.receive.confirmed, selected: h.workspace.ui.file?.name };
});

async function start(page: Page, rows: PdfRow[], local: "empty" | "complete" = "empty") {
  await page.context().route(/^https?:\/\/(?!127\.0\.0\.1[:/]|localhost[:/])/i, route => route.abort());
  const file = await scanFixture(rows);
  const control = await mockPdfService(page, file, reading(...rows));
  await openInventoryEvidence(page);
  await setReader(page, local);
  await page.locator("#si-gpt-file").setInputFiles(file);
  await expect(status(page)).toContainText(file.name);
  await expect(status(page)).toContainText("외부로 보내지 않습니다");
  await expect(action(page)).toBeEnabled();
  expect(control.count).toBe(0);
  return control;
}

test("one action reads a scanned PDF, preserves both pages and posts only one reviewed receipt", async ({ page, context }, info) => {
  const service = await start(page, [plainRow, paperRow]);
  await page.screenshot({ path: info.outputPath("ready.png") });
  await action(page).click();
  await expect(lines(page)).toHaveCount(2);
  await expect(lines(page).first().getByLabel("단위", { exact: true })).toHaveValue("개");
  await expect(lines(page).first()).toContainText("기본값");
  await expect(lines(page).last().getByLabel("단위", { exact: true })).toHaveValue("BOX");
  const source = await page.evaluate(() => (window as unknown as EvidenceWindow).evidenceHarness.workspace.ui.receive.lines.map(line => ({
    page: line.evidence?.source.page, number: line.evidence?.source.printedNumber, raw: line.raw, originalUnit: line.reviewOriginal?.unit,
  })));
  expect(source).toEqual([{ page: 1, number: "1", raw: plainRow.quote, originalUnit: "" },
    { page: 2, number: "3", raw: paperRow.quote, originalUnit: "BOX" }]);
  await expect(page.locator("#si-receipt-heading")).toBeInViewport();
  await expect(lines(page).last()).toContainText("2쪽 1행");
  await expect(lines(page).last()).toContainText("원문 연번 3");
  expect(service.count).toBe(1);
  expect(context.pages()).toHaveLength(1);
  expect(await probePdf(page)).toEqual({ clicks: 1, clipboard: 0, pastes: 0, fileChoices: 1, submits: 0 });
  expect(await activity(page)).toMatchObject({ reads: 1, writes: 0, uploads: 0, purchases: 0, confirmed: false });
  await lines(page).first().scrollIntoViewIfNeeded();
  await page.screenshot({ path: info.outputPath("draft.png") });
  await goToReceiptConfirmation(page);
  await expect(receive(page)).toBeDisabled();
  await expect(page.getByLabel(/실수령 단위$/)).toHaveCount(0);
  await page.locator("#oi-purchase-confirm").check();
  expect((await activity(page)).writes).toBe(0);
  await receive(page).evaluate((el: HTMLButtonElement) => { el.click(); el.click(); });
  await expect.poll(() => activity(page)).toMatchObject({ command: "receive", writes: 1, uploads: 1, purchases: 1, saved: [2, 2],
    items: [["합성 색연필", "개"], ["합성 복사용지", "BOX"]] });
  await page.locator("#si-tab-stock").click();
  await expect(page.locator(".si-stock-browser")).toContainText("합성 색연필");
  await expect(page.locator(".si-stock-browser")).toContainText("합성 복사용지");
  await expect(page.locator(".si-stock-browser")).toContainText(/2\s*BOX/);
  expect(service.count).toBe(1);
  await page.screenshot({ path: info.outputPath("stock.png") });
});

test("an adequate local result skips the service and the suggested unit remains editable", async ({ page }) => {
  const service = await start(page, [plainRow], "complete");
  await action(page).click();
  const unit = lines(page).first().getByLabel("단위", { exact: true });
  await expect(unit).toHaveValue("개");
  await unit.fill("권");
  await expect(unit).toHaveValue("권");
  await expect(lines(page).first()).not.toContainText("기본값");
  expect(service.count).toBe(0);
  expect(await activity(page)).toMatchObject({ reads: 1, uploads: 0, writes: 0 });
});

async function seedCatalogBox(page: Page) {
  await page.evaluate(() => {
    const h = (window as unknown as EvidenceWindow).evidenceHarness;
    h.snapshot.operations.items.push({ id: crypto.randomUUID(), revision: 3, updatedBy: h.snapshot.actorId, updatedAt: "2031-04-09T01:00:00Z",
      data: { name: "합성 색연필", spec: "빨강", unit: "BOX", kind: "consumable", location: "교실", active: true, notes: "", minimumQuantity: 0 } });
    h.state.snapshot = structuredClone(h.snapshot); h.emit();
  });
}

test("an unprinted unit uses the active matching catalogue BOX without changing the catalogue", async ({ page }) => {
  const service = await start(page, [plainRow]);
  await seedCatalogBox(page);
  await action(page).click();
  await expect(lines(page).first()).toContainText("BOX · 대장");
  expect(service.count).toBe(1);
  expect(await activity(page)).toMatchObject({ writes: 0, items: [["합성 색연필", "BOX"]] });
});

test("disputed numbers stay blank, the original warning remains and stock is untouched", async ({ page }) => {
  await start(page, [{ ...plainRow, uncertain: ["quantity", "unitPrice"] }]);
  await action(page).click();
  await expect(lines(page).first().getByLabel("수량", { exact: true })).toHaveValue("");
  await expect(lines(page).first().getByLabel("단가(선택)", { exact: true })).toHaveValue("");
  await expect(page.locator(".si-gpt-notices")).toContainText("1쪽 1행");
  await expect(page.locator("#si-gpt-reviewed")).not.toBeChecked();
  await expect(page.getByRole("button", { name: "입고 확정 단계로" })).toBeDisabled();
  expect(await activity(page)).toMatchObject({ confirmed: false, purchases: 0, writes: 0 });
});

test("a payment slip yields no items and cannot progress to posting", async ({ page }) => {
  const service = await start(page, []);
  await action(page).click();
  await expect(status(page)).toContainText("품목 내역이 없습니다");
  await expect(lines(page)).toHaveCount(0);
  await expect(receive(page)).toHaveCount(0);
  expect(service.count).toBe(1);
  expect(await activity(page)).toMatchObject({ writes: 0, uploads: 0 });
});

test("double click, failure and explicit retry keep one request identity", async ({ page }) => {
  const file = await scanFixture([plainRow]);
  const service = await mockPdfService(page, file, reading(plainRow));
  await openInventoryEvidence(page);
  await setReader(page);
  await page.locator("#oi-receipt-file").setInputFiles(file);
  await expect(page.locator("#oi-run-ocr")).toHaveCount(1);
  service.fail = service.wait = true;
  await expect(action(page)).toHaveText("모의 판독 요청");
  await action(page).dblclick();
  await expect.poll(() => service.count).toBe(1);
  await expect(page.locator("#si-pdf-cancel")).toBeFocused();
  await expect(page.locator("#oi-run-ocr")).toBeDisabled();
  await expect(page.locator("#si-cancel-evidence")).toHaveCount(0);
  service.wait = false;
  service.release();
  await expect(action(page)).toHaveText("다시 판독");
  await expect(action(page)).toBeFocused();
  expect(service.count).toBe(1);
  const item = lines(page).getByLabel("물품명", { exact: true });
  // The regular chooser keeps one empty edit row after a failed local pass.
  await expect(item).toHaveValue("");
  expect(await activity(page)).toMatchObject({ writes: 0, uploads: 0, purchases: 0 });
  service.fail = false;
  await action(page).click();
  await expect(item).toHaveValue(plainRow.name);
  await expect(page.locator(".si-read-status")).toContainText("모의 판독 결과");
  expect(service.count).toBe(2);
  expect(service.calls[1]).toEqual(service.calls[0]);
  expect(await probePdf(page)).toMatchObject({ fileChoices: 1, clipboard: 0, pastes: 0 });
  expect(await activity(page)).toMatchObject({ writes: 0, uploads: 0, reads: 1 });
});

test("switching the PDF ignores a late response and never mixes or posts either document", async ({ page }) => {
  const service = await start(page, [plainRow]);
  service.wait = true;
  await action(page).click();
  await expect.poll(() => service.count).toBe(1);
  await expect(status(page)).toContainText("모의 판독 중");
  await page.locator("#si-gpt-file").setInputFiles(await scanFixture([paperRow], "합성-교체.pdf"));
  await expect(status(page)).toContainText("합성-교체.pdf");
  service.release();
  await page.getByRole("button", { name: "합성-검수.pdf 문서 선택" }).click();
  await expect(lines(page)).toHaveCount(0);
  expect(await page.evaluate(() => {
    const docs = (window as unknown as EvidenceWindow).evidenceHarness.workspace.ui.documents;
    return docs.map(d => [!!d.gptApplied, d.draft.lines.filter(l => l.name).length]);
  })).toEqual([[false, 0], [false, 0]]);
  expect(await activity(page)).toMatchObject({ writes: 0, uploads: 0, purchases: 0, selected: "합성-검수.pdf" });
});

test("a revoked session clears the document and discards a pending response", async ({ page }) => {
  const service = await start(page, [plainRow]);
  service.wait = true;
  await action(page).click();
  await expect.poll(() => service.count).toBe(1);
  await page.evaluate(() => {
    const h = (window as unknown as EvidenceWindow).evidenceHarness;
    h.state.phase = "denied"; h.state.snapshot = null; h.emit();
  });
  service.release();
  await expect(page.locator("body")).not.toContainText("합성-검수.pdf");
  await expect(lines(page)).toHaveCount(0);
  expect(await activity(page)).toMatchObject({ writes: 0, uploads: 0, purchases: 0 });
});

test("the regular file chooser reuses its first pass and never sends a complete 13-row statement", async ({ page }) => {
  const file = await syntheticReleaseStatement();
  await openInventoryEvidence(page);
  await setReader(page, "normal");
  await page.evaluate(() => {
    const h = (window as unknown as EvidenceWindow).evidenceHarness;
    h.workspace.options.receiptPdfReader!.read = async () => { h.reads.push("forbidden"); throw new Error(); };
  });
  await page.locator("#oi-receipt-file").setInputFiles(file);
  await expect(lines(page)).toHaveCount(13);
  await expect(action(page)).toBeDisabled();
  await expect(status(page)).toContainText("외부 전송 없이 검수");
  const names = await lines(page).getByLabel("물품명", { exact: true }).evaluateAll(items =>
    items.map(item => (item as HTMLInputElement).value));
  expect(names).toEqual(statementItems.map(i => i.name));
  await expect(lines(page).getByText("기본값 · 수정 가능", { exact: true })).toHaveCount(13);
  expect(await activity(page)).toMatchObject({ reads: 1, uploads: 0, writes: 0 });
});

test("one fallback after automatic OCR uses the same selected PDF at 320px and explains the destination", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 680 });
  const file = await scanFixture([plainRow]);
  const service = await mockPdfService(page, file, reading(plainRow));
  await openInventoryEvidence(page);
  await setReader(page);
  await page.evaluate(() => {
    const h = (window as unknown as EvidenceWindow).evidenceHarness;
    const reader = h.workspace.options.receiptPdfReader!;
    h.workspace.options.receiptPdfReader = { ...reader, mode: "institution", service: "기관 모의 서비스" };
  });
  await page.locator("#oi-receipt-file").setInputFiles(file);
  await expect(action(page)).toBeEnabled();
  await expect(status(page)).toContainText("기관 모의 서비스");
  await expect(status(page)).toContainText("PDF 한 건의 전체 내용");
  await expect(status(page)).toContainText(file.name);
  expect(service.count).toBe(0);
  expect((await action(page).boundingBox())!.height).toBeGreaterThanOrEqual(44);
  await action(page).click();
  await expect(lines(page).getByLabel("단위", { exact: true })).toHaveValue("개");
  expect(await activity(page)).toMatchObject({ reads: 1, writes: 0, uploads: 0, selected: file.name });
  expect(await probePdf(page)).toMatchObject({ clicks: 1, clipboard: 0, pastes: 0, fileChoices: 1 });
  expect(service.count).toBe(1);
});

test("read access alone cannot request a PDF and manual cancellation never posts a delayed result", async ({ page }) => {
  const service = await start(page, [plainRow]);
  service.wait = true;
  await action(page).click();
  await expect.poll(() => service.count).toBe(1);
  await page.getByRole("button", { name: "판독 취소", exact: true }).click();
  service.release();
  await expect(action(page)).toBeEnabled();
  await expect(lines(page)).toHaveCount(0);
  await page.evaluate(() => {
    const h = (window as unknown as EvidenceWindow).evidenceHarness;
    for (const snapshot of [h.state.snapshot!, h.snapshot]) {
      snapshot.permissions.write = false;
      delete snapshot.permissions.receive;
    }
    h.emit();
  });
  await expect(action(page)).toBeDisabled();
  await expect(status(page)).toContainText("판독 권한이 없습니다");
  await page.evaluate(() => {
    const h = (window as unknown as EvidenceWindow).evidenceHarness;
    h.state.snapshot!.permissions.receive = h.snapshot.permissions.receive = false;
    h.emit();
  });
  await expect(page.locator("#si-tab-home")).toHaveAttribute("aria-selected", "true");
  await expect(action(page)).toHaveCount(0);
  await expect(page.locator("body")).not.toContainText("합성-검수.pdf");
  expect(service.count).toBe(1);
  expect(await activity(page)).toMatchObject({ uploads: 0, writes: 0, purchases: 0 });
});

test("a printed 팩 conflicting with catalogue BOX needs explicit review, not a new default", async ({ page }) => {
  await start(page, [{ ...plainRow, unit: "팩", quote: "합성 색연필 빨강 2 팩 3,000 6,000" }]);
  await seedCatalogBox(page);
  await action(page).click();
  const row = lines(page).first();
  await expect(row.getByLabel("단위", { exact: true })).toHaveValue("팩");
  await expect(row).toContainText("단위 확인 필요 · 원문 팩 / 대장 BOX");
  await expect(row).not.toContainText("기본값");
  await expect(page.getByRole("button", { name: "입고 확정 단계로" })).toBeDisabled();
  await row.getByRole("button", { name: "1행 단위 확인", exact: true }).click();
  await expect(row).not.toContainText("단위 확인 필요");
  expect(await activity(page)).toMatchObject({ writes: 0, uploads: 0, items: [["합성 색연필", "BOX"]] });
});

test("a delayed reading cannot replace a unit entered during review of the first pass", async ({ page }) => {
  const service = await start(page, [plainRow], "complete");
  service.wait = true;
  await page.evaluate(() => {
    const options = (window as unknown as EvidenceWindow).evidenceHarness.workspace.options;
    const local = options.readEvidence!;
    options.readEvidence = async (...args) => {
      const result = await local(...args);
      result.lines[0].quantity = null;
      return result;
    };
  });
  await action(page).click();
  await expect.poll(() => service.count).toBe(1);
  const row = lines(page).first();
  const unit = row.getByLabel("단위", { exact: true });
  await expect(unit).toHaveValue("개");
  await unit.fill("권");
  service.release();
  await expect(status(page)).toContainText("수정 중인 검수표를 유지");
  await expect(unit).toHaveValue("권");
  await expect(row.getByLabel("수량", { exact: true })).toHaveValue("");
  await expect(action(page)).toBeDisabled();
  expect(await activity(page)).toMatchObject({ uploads: 0, writes: 0, purchases: 0 });
});
