import { expect, test, type Page } from "@playwright/test";
import { PDFDocument } from "pdf-lib";
import type { ReceiptRegion } from "../../src/receipt-region-editor";
import type { EvidenceWindow } from "../document-support/inventory-evidence-harness";
import { openInventoryEvidence } from "../document-support/open-inventory-evidence";

type RegionWindow = EvidenceWindow & {
  regionProbe: {
    outcome: "success" | "fail" | "hold";
    calls: { file: string; region: ReceiptRegion; signal?: AbortSignal }[];
    release?: () => void;
  };
};

async function mount(page: Page, failFirstPass = false) {
  await openInventoryEvidence(page);
  await page.evaluate(async fail => {
    const receiptModule = "/src/inventory-receipt.ts";
    const { parseInventoryReceiptSheet } = await import(/* @vite-ignore */ receiptModule);
    const target = window as unknown as RegionWindow;
    const probe = target.regionProbe = { outcome: "success", calls: [] } as RegionWindow["regionProbe"];
    const options = target.evidenceHarness.workspace.options;
    const preview = (item: string) => parseInventoryReceiptSheet("물품명\t수량\t단가\t취득일\t거래처\n" + item + "\t2\t250\t2031-04-09\tSYNTHETIC_VENDOR");
    options.readEvidence = async () => {
      if (fail) throw new Error("합성 증빙 자동 판독 실패");
      return preview("첫 판독 품목");
    };
    options.readEvidenceRegion = async (file, region, _progress, signal) => {
      probe.calls.push({ file: file.name, region, signal });
      if (probe.outcome === "fail") throw new Error("영역에 품목이 없습니다.");
      if (probe.outcome === "hold") await new Promise<void>(resolve => { probe.release = resolve; });
      return preview("영역 판독 품목");
    };
  }, failFirstPass);
  await expect(page.locator("#si-tab-receive")).toHaveAttribute("aria-selected", "true");
}

async function chooseImage(page: Page) {
  const encoded = await page.evaluate(() => {
    const canvas = document.createElement("canvas");
    canvas.width = 240;
    canvas.height = 120;
    const context = canvas.getContext("2d")!;
    context.fillStyle = "white";
    context.fillRect(0, 0, 240, 120);
    context.fillStyle = "black";
    context.fillText("SYNTHETIC ITEM   2   250", 16, 48);
    return canvas.toDataURL("image/png").split(",")[1];
  });
  await page.locator("#oi-receipt-file").setInputFiles({
    name: "receipt-region.png", mimeType: "image/png", buffer: Buffer.from(encoded, "base64"),
  });
}

const result = (page: Page) => page.locator("#si-region-result");
const rows = (page: Page) => page.locator(".si-receipt-line");
const itemNames = (page: Page) => rows(page).getByRole("textbox", { name: "물품명", exact: true });
const read = (page: Page) => page.getByRole("button", { name: "선택 영역 다시 읽기", exact: true });
const regionEditor = (page: Page) => page.getByRole("region", { name: "품목 영역 선택", exact: true });

async function openRegion(page: Page) {
  await page.locator("#si-region-open").click();
  await expect(regionEditor(page).locator("canvas")).toBeVisible();
}

async function setOutcome(page: Page, outcome: RegionWindow["regionProbe"]["outcome"]) {
  await page.evaluate(value => { (window as unknown as RegionWindow).regionProbe.outcome = value; }, outcome);
}

async function correctCandidateName(page: Page, value: string) {
  await result(page).getByRole("button", { name: /^1행 품명 수정/ }).click();
  const edit = result(page).getByRole("textbox", { name: "1행 품명 수정", exact: true });
  await edit.fill(value);
  await edit.press("Enter");
  await expect(result(page).getByRole("button", { name: /^1행 품명 수정/ })).toHaveText(value);
}

test("failed and discarded crops preserve reviewed values; append changes only the item rows", async ({ page }) => {
  await mount(page);
  await chooseImage(page);
  const name = page.locator(".si-receipt-line").getByRole("textbox", { name: "물품명", exact: true });
  await name.fill("담당자가 고친 품목");
  await page.locator("#oi-purchase-vendor").fill("담당자가 고친 거래처");
  await openRegion(page);
  await setOutcome(page, "fail");
  await read(page).click();
  await expect(page.locator("#si-notice")).toContainText("영역에 품목이 없습니다");
  await expect(result(page)).toHaveCount(0);
  await expect(name).toHaveValue("담당자가 고친 품목");
  await setOutcome(page, "hold");
  await read(page).click();
  await expect.poll(() => page.evaluate(() => !!(window as unknown as RegionWindow).regionProbe.release)).toBe(true);
  await regionEditor(page).getByRole("button", { name: "닫기", exact: true }).click();
  const aborted = await page.evaluate(() => {
    const probe = (window as unknown as RegionWindow).regionProbe;
    probe.release!();
    return probe.calls.at(-1)?.signal?.aborted;
  });
  expect(aborted).toBe(true);
  await expect(regionEditor(page)).toHaveCount(0);
  await expect(name).toHaveValue("담당자가 고친 품목");
  await openRegion(page);
  await setOutcome(page, "success");
  await read(page).click();
  await expect(result(page)).toContainText("영역 판독 품목");
  await correctCandidateName(page, "폐기할 품명");
  await expect(rows(page)).toHaveCount(1);
  await expect(itemNames(page)).toHaveValue("담당자가 고친 품목");
  await expect(itemNames(page)).not.toHaveValue("폐기할 품명");
  await page.locator("#si-region-discard").click();
  await expect(result(page)).toHaveCount(0);
  await expect(name).toHaveValue("담당자가 고친 품목");
  if (!await regionEditor(page).isVisible()) await openRegion(page);
  await read(page).click();
  await expect(result(page)).toContainText("영역 판독 품목");
  await correctCandidateName(page, "원본 대조 후 고친 품명");
  await expect(rows(page)).toHaveCount(1);
  await expect(itemNames(page)).not.toHaveValue("원본 대조 후 고친 품명");
  await page.locator("#si-region-append").click();
  await expect(rows(page)).toHaveCount(2);
  await expect(itemNames(page).nth(0)).toHaveValue("담당자가 고친 품목");
  await expect(itemNames(page).nth(1)).toHaveValue("원본 대조 후 고친 품명");
  await expect(page.locator("#oi-purchase-vendor")).toHaveValue("담당자가 고친 거래처");
  await expect(regionEditor(page)).toHaveCount(0);
  expect(await page.evaluate(() => (window as unknown as RegionWindow).evidenceHarness.calls)).toEqual([]);
});

test("a failed automatic read of a two-page PDF can be recovered from a chosen page and keyboard-adjusted range", async ({ page }) => {
  await mount(page, true);
  const document = await PDFDocument.create();
  document.addPage([300, 440]).drawText("SYNTHETIC COVER");
  document.addPage([300, 440]).drawText("SYNTHETIC ITEM  2   250");
  await page.locator("#oi-receipt-file").setInputFiles({
    name: "two-pages.pdf", mimeType: "application/pdf", buffer: Buffer.from(await document.save()),
  });
  await expect(page.locator("#si-notice")).toContainText("자동 판독 실패");
  await openRegion(page);
  await regionEditor(page).getByLabel("문서 페이지").selectOption("2");
  await expect(page.getByRole("group", { name: "2쪽 원본과 품목 선택 범위" }).locator("canvas")).toBeVisible();
  await regionEditor(page).getByText("선택 범위 조정 (%)", { exact: true }).click();
  await regionEditor(page).getByRole("spinbutton", { name: "왼쪽" }).fill("10");
  await regionEditor(page).getByRole("spinbutton", { name: "위쪽" }).fill("20");
  await regionEditor(page).getByRole("spinbutton", { name: "아래쪽" }).fill("75");
  await read(page).click();
  const calls = await page.evaluate(() => (window as unknown as RegionWindow).regionProbe.calls.map(({ file, region }) => ({ file, region })));
  expect(calls).toEqual([{ file: "two-pages.pdf", region: { page: 2, x: 0.1, y: 0.2, width: 0.9, height: 0.55 } }]);
  await expect(result(page)).toContainText("영역 판독 품목");
  await expect(itemNames(page).filter({ visible: true })).toHaveCount(0);
  await page.locator("#si-region-replace").click();
  await expect(rows(page)).toHaveCount(1);
  await expect(itemNames(page)).toHaveValue("영역 판독 품목");
  await expect(regionEditor(page)).toHaveCount(0);
});

test("a late crop after an institution switch cannot show or apply the previous institution's evidence", async ({ page }) => {
  await mount(page);
  await chooseImage(page);
  await openRegion(page);
  await setOutcome(page, "hold");
  await read(page).click();
  await expect.poll(() => page.evaluate(() => !!(window as unknown as RegionWindow).regionProbe.release)).toBe(true);
  const aborted = await page.evaluate(() => {
    const target = window as unknown as RegionWindow;
    target.evidenceHarness.scope = { userId: target.evidenceHarness.scope!.userId, projectId: "f1200000-0000-4000-8000-000000000099" };
    target.evidenceHarness.workspace.refreshPermissions();
    target.regionProbe.release!();
    return target.regionProbe.calls[0].signal?.aborted;
  });
  expect(aborted).toBe(true);
  await page.locator("#si-tab-receive").click();
  await expect(page.locator("#si-evidence-dropzone")).toBeVisible();
  await expect(page.locator("#oi-purchase-form")).toBeHidden();
  await expect(page.locator("body")).not.toContainText("receipt-region.png");
  await expect(result(page)).toHaveCount(0);
  expect(await page.evaluate(() => (window as unknown as RegionWindow).evidenceHarness.calls)).toEqual([]);
});
