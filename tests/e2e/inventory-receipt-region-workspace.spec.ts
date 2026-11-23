import { expect, test, type Page } from "@playwright/test";
import { PDFDocument } from "pdf-lib";
import type { ReceiptRegion } from "../../src/receipt-region-editor";
import type { EvidenceWindow } from "../document-support/inventory-evidence-harness";
import { openEvidenceFileManager, openInventoryEvidence, openReceiptSourceTools } from "../document-support/open-inventory-evidence";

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

async function receiptImage(page: Page, name = "receipt-region.png", mimeType = "image/png") {
  const encoded = await page.evaluate(type => {
    const canvas = document.createElement("canvas");
    canvas.width = 240;
    canvas.height = 120;
    const context = canvas.getContext("2d")!;
    context.fillStyle = "white";
    context.fillRect(0, 0, 240, 120);
    context.fillStyle = "black";
    context.fillText("SYNTHETIC ITEM   2   250", 16, 48);
    return canvas.toDataURL(type).split(",")[1];
  }, mimeType);
  return { name, mimeType, buffer: Buffer.from(encoded, "base64") };
}
async function chooseImage(page: Page) {
  await page.locator("#oi-receipt-file").setInputFiles(await receiptImage(page));
}

const result = (page: Page) => page.locator("#si-region-result");
const rows = (page: Page) => page.locator(".si-receipt-line");
const itemNames = (page: Page) => rows(page).getByRole("textbox", { name: "물품명", exact: true });
const read = (page: Page) => page.getByRole("button", { name: "선택 영역 다시 읽기", exact: true });
const regionEditor = (page: Page) => page.getByRole("region", { name: "품목 영역 선택", exact: true });

async function openRegion(page: Page) {
  await openReceiptSourceTools(page);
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
  await regionEditor(page).getByRole("button", { name: "전체 영역 선택", exact: true }).click();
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
  await regionEditor(page).getByRole("button", { name: "전체 영역 선택", exact: true }).click();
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
  await regionEditor(page).getByRole("button", { name: "전체 영역 선택", exact: true }).click();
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
  await regionEditor(page).getByRole("spinbutton", { name: "오른쪽" }).fill("100");
  await regionEditor(page).getByRole("spinbutton", { name: "아래쪽" }).fill("75");
  await read(page).click();
  const calls = await page.evaluate(() => (window as unknown as RegionWindow).regionProbe.calls.map(({ file, region }) => ({ file, region })));
  expect(calls).toEqual([{ file: "two-pages.pdf", region: { page: 2, x: 0.1, y: 0.2, width: 0.9, height: 0.55 } }]);
  await expect(result(page)).toContainText("영역 판독 품목");
  await expect(itemNames(page)).toHaveValue("");
  await page.locator("#si-region-replace").click();
  await expect(rows(page)).toHaveCount(1);
  await expect(itemNames(page)).toHaveValue("영역 판독 품목");
  await expect(regionEditor(page)).toHaveCount(0);
});

test("a late crop after an institution switch cannot show or apply the previous institution's evidence", async ({ page }) => {
  await mount(page);
  await chooseImage(page);
  await openRegion(page);
  await regionEditor(page).getByRole("button", { name: "전체 영역 선택", exact: true }).click();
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
  await expect(page.locator("#oi-purchase-form")).not.toBeVisible();
  await expect(itemNames(page)).toHaveCount(0);
  await expect(page.locator("body")).not.toContainText("receipt-region.png");
  await expect(result(page)).toHaveCount(0);
  expect(await page.evaluate(() => (window as unknown as RegionWindow).evidenceHarness.calls)).toEqual([]);
});

test.describe("tablet receipt picker", () => {
  test.use({ hasTouch: true, viewport: { width: 1024, height: 768 } });

  test("album and document pickers return to the same evidence queue and cancellation leaves it empty", async ({ page }) => {
    await mount(page);
    const launch = page.getByRole("button", { name: "증빙 가져오기", exact: true });
    const dialog = page.getByRole("dialog", { name: "증빙 가져오기" });
    await launch.tap();
    await dialog.getByRole("button", { name: "증빙 가져오기 닫기" }).tap();
    await expect(page.locator(".si-receive")).toHaveAttribute("data-intake-stage", "upload");

    await launch.tap();
    const [picker] = await Promise.all([page.waitForEvent("filechooser"), dialog.getByLabel("앨범에서 선택").tap()]);
    expect(picker.isMultiple()).toBe(true);
    expect(await picker.element().getAttribute("capture")).toBeNull();
    const photo = await receiptImage(page, "album.HEIC", "image/jpeg");
    await picker.setFiles([]);
    await expect(page.locator(".si-receive")).toHaveAttribute("data-intake-stage", "upload");
    if (!(await dialog.isVisible())) await launch.tap();
    const raw = dialog.getByLabel("앨범에서 선택");
    await raw.setInputFiles({ name: "original.heif", mimeType: "image/heif", buffer: Buffer.from("00000018667479706865696300000000686569636d696631", "hex") });
    await expect(page.getByText(/앨범에서 JPG로 내보낸 뒤/)).toBeVisible();
    await expect(page.locator(".si-receive")).toHaveAttribute("data-intake-stage", "upload");
    await launch.tap();
    const [album] = await Promise.all([page.waitForEvent("filechooser"), dialog.getByLabel("앨범에서 선택").tap()]);
    await album.setFiles([photo, await receiptImage(page, "second.png")]);
    await expect(dialog).toHaveCount(0);
    await expect(page.getByRole("button", { name: "album.jpg 문서 선택" })).toBeVisible();
    const queuedBytes = await page.evaluate(async () => {
      const file = (window as unknown as EvidenceWindow).evidenceHarness.workspace.ui.documents[0].file;
      return Array.from(new Uint8Array(await file.arrayBuffer()));
    });
    expect(Buffer.from(queuedBytes)).toEqual(photo.buffer);
    await expect(page.getByRole("button", { name: "second.png 문서 선택" })).toBeVisible();
    await launch.tap();
    const [documents] = await Promise.all([page.waitForEvent("filechooser"), dialog.getByLabel("문서 파일 선택").tap()]);
    expect(await documents.element().getAttribute("accept")).toContain(".xlsx");
    await documents.setFiles({ name: "statement.csv", mimeType: "text/csv", buffer: Buffer.from("물품명,수량\n사인펜,2") });
    await expect(page.getByRole("button", { name: "statement.csv 문서 선택" })).toBeVisible();
    await expect(page.locator(".si-receive")).toHaveAttribute("data-intake-stage", "review");
  });
});

test.describe("touch camera intake", () => {
  test.use({ hasTouch: true, viewport: { width: 390, height: 844 } });

  test("a camera file opens in the original queue and its whole frame can be selected and resized", async ({ page }) => {
    await mount(page);
    const launch = page.getByRole("button", { name: "증빙 가져오기", exact: true });
    await expect(page.locator("#oi-receipt-file")).toBeHidden();
    await launch.tap();
    const dialog = page.getByRole("dialog", { name: "증빙 가져오기" });
    const [camera] = await Promise.all([page.waitForEvent("filechooser"), dialog.getByLabel("사진 촬영").tap()]);
    expect(camera.isMultiple()).toBe(false);
    expect(await camera.element().getAttribute("capture")).toBe("environment");
    await camera.setFiles(await receiptImage(page, "camera-capture"));
    await expect(dialog).toHaveCount(0);
    await openEvidenceFileManager(page);
    await expect(page.getByRole("button", { name: "camera-capture.png 문서 선택" })).toBeVisible();

    await openRegion(page);
    const editor = regionEditor(page);
    await expect(read(page)).toBeDisabled();
    await editor.getByRole("button", { name: "전체 영역 선택", exact: true }).click();
    const handles = editor.locator("[data-corner]");
    await expect(handles).toHaveCount(4);
    const border = editor.locator(".rre-selection");
    expect(await border.evaluate(el => [el.style.left, el.style.top, el.style.width, el.style.height])).toEqual(["0%", "0%", "100%", "100%"]);
    const topLeft = editor.getByRole("button", { name: "왼쪽 위 모서리 조정" });
    await topLeft.scrollIntoViewIfNeeded();
    const box = (await topLeft.boundingBox())!;
    const frame = (await editor.locator(".rre-surface").boundingBox())!;
    expect(box.width).toBeGreaterThanOrEqual(44);
    const start = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
    const end = { x: start.x + frame.width * .2, y: start.y + frame.height * .15 };
    const touch = await page.context().newCDPSession(page);
    try {
      await touch.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [start] });
      await touch.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [end] });
      await touch.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
    } finally { await touch.detach(); }
    const left = await border.evaluate(el => parseFloat(el.style.left));
    const top = await border.evaluate(el => parseFloat(el.style.top));
    expect(left).toBeCloseTo(20, 0);
    expect(top).toBeCloseTo(15, 0);

    await editor.getByRole("button", { name: "원본 확대" }).click();
    await expect(editor.getByRole("button", { name: "원본 확대" })).toHaveAttribute("aria-pressed", "true");
    const bottomRight = editor.getByRole("button", { name: "오른쪽 아래 모서리 조정" });
    await bottomRight.press("Shift+ArrowLeft");
    await bottomRight.press("ArrowUp");
    await read(page).click();
    const region = await page.evaluate(() => (window as unknown as RegionWindow).regionProbe.calls.at(-1)!.region);
    expect(region.page).toBe(1);
    expect(region.x + region.width).toBeCloseTo(.95);
    expect(region.y + region.height).toBeCloseTo(.99);
    await expect(result(page).locator(".receipt-region-excerpt canvas")).toBeVisible();
  });
});

test("keeps unmapped crop cells, exports only that crop and stages corrections before adding to the receipt", async ({ page }) => {
  await mount(page);
  await page.locator("#oi-receipt-file").setInputFiles([
    await receiptImage(page), await receiptImage(page, "another.png"),
  ]);
  await openEvidenceFileManager(page);
  await page.getByRole("button", { name: "receipt-region.png 문서 선택", exact: true }).click();
  await expect(itemNames(page)).toHaveValue("첫 판독 품목");
  await page.evaluate(() => {
    const { workspace } = (window as unknown as RegionWindow).evidenceHarness;
    workspace.options.readEvidenceRegion = async () => ({
      date: "2031-04-09", vendor: "", reference: "", rawText: "", warnings: [], lines: [],
      sourceTables: [{ sheet: "1쪽", rows: [
        { page: 1, row: 4, cells: ["교육용 연필", "3", "500", "1500", "8개", "=TEST()"] },
      ] }],
    });
  });
  await openRegion(page);
  await regionEditor(page).getByRole("button", { name: "전체 영역 선택", exact: true }).click();
  await read(page).click();
  const panel = result(page);
  const raw = panel.getByRole("region", { name: "선택 영역 원문 셀" });
  await expect(raw).toContainText("교육용 연필");
  await expect(panel.locator("#si-region-append")).toBeDisabled();
  for (const [letter, field] of [["A", "name"], ["B", "quantity"], ["C", "unitPrice"], ["D", "amount"], ["E", "spec"]]) {
    await raw.getByLabel(letter + "열 항목").selectOption(field);
  }
  await raw.getByLabel("1쪽 4행 품목 선택").check();
  await panel.getByRole("button", { name: "셀 수정", exact: true }).click();
  await raw.getByLabel("1쪽 4행 B열 수정").fill("4");
  await raw.getByLabel("1쪽 4행 D열 수정").fill("2000");
  await expect(raw).toContainText("인식값 1500");
  await page.getByRole("button", { name: "another.png 문서 선택", exact: true }).click();
  await expect(panel).toHaveCount(0);
  await page.getByRole("button", { name: "receipt-region.png 문서 선택", exact: true }).click();
  await openReceiptSourceTools(page);
  await expect(raw.getByLabel("1쪽 4행 D열 수정")).toHaveValue("2000");
  await expect(panel.locator("#si-region-append")).toBeDisabled();
  const download = page.waitForEvent("download");
  await panel.getByRole("button", { name: "이 영역 표 CSV 받기" }).click();
  const stream = await (await download).createReadStream();
  const chunks: Buffer[] = [];
  for await (const chunk of stream!) chunks.push(Buffer.from(chunk));
  const csv = Buffer.concat(chunks).toString("utf8");
  expect(csv).toContain('"교육용 연필","4","500","2000","8개","\'=TEST()"');
  expect(csv).not.toContain("첫 판독 품목");
  await panel.getByRole("button", { name: "선택한 1행 임시 품목표에 적용" }).click();
  await expect(panel.getByRole("spinbutton", { name: "1행 수량", exact: true })).toHaveValue("4");
  await expect(itemNames(page)).toHaveValue("첫 판독 품목");
  await expect(panel.locator("#si-region-append")).toBeEnabled();
  await raw.getByLabel("1쪽 4행 B열 수정").fill("6");
  await expect(panel.locator("#si-region-append")).toBeDisabled();
  await panel.getByRole("button", { name: "원문 표 수정 취소" }).click();
  await expect(panel.getByRole("spinbutton", { name: "1행 수량", exact: true })).toHaveValue("4");
  await panel.locator("#si-region-append").click();
  await expect(itemNames(page).nth(0)).toHaveValue("첫 판독 품목");
  await expect(itemNames(page).nth(1)).toHaveValue("교육용 연필 8개입");
});
