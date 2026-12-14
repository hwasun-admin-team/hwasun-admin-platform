import { expect, test, type Page } from "@playwright/test";
import { PDFDocument } from "pdf-lib";
import type { ReceiptRegion } from "../../src/receipt-region-editor";
import type { EvidenceWindow } from "../document-support/inventory-evidence-harness";
import { nameOnlyItems as printedNames, syntheticNameOnlyPdf } from "../document-support/receiving-release-fixtures";
import { openEvidenceFileManager, openInventoryEvidence, openReceiptSourceTools, openReceiptWarning } from "../document-support/open-inventory-evidence";

type RegionWindow = EvidenceWindow & {
  regionProbe: {
    outcome: "success" | "fail" | "hold";
    calls: { file: string; region: ReceiptRegion; signal?: AbortSignal }[];
    release?: () => void;
  };
};

async function mount(page: Page, firstPass: "success" | "fail" | "empty" = "success") {
  await openInventoryEvidence(page);
  await page.evaluate(async outcome => {
    const receiptModule = "/src/inventory-receipt.ts";
    const { parseInventoryReceiptSheet } = await import(/* @vite-ignore */ receiptModule);
    const target = window as unknown as RegionWindow;
    const probe = target.regionProbe = { outcome: "success", calls: [] } as RegionWindow["regionProbe"];
    const options = target.evidenceHarness.workspace.options;
    const preview = (item: string) => parseInventoryReceiptSheet("물품명\t수량\t단가\t취득일\t거래처\n" + item + "\t2\t250\t2031-04-09\tSYNTHETIC_VENDOR");
    options.readEvidence = async () => {
      if (outcome === "fail") throw new Error("합성 증빙 자동 판독 실패");
      const result = preview("첫 판독 품목");
      return outcome === "empty" ? {
        ...result,
        lines: [],
        sourceTables: [{ sheet: "합성 카드 전표", rows: [{ row: 1, cells: ["합성 카드 매출전표"] }, { row: 2, cells: ["결제금액", "15000"] }] }],
      } : result;
    };
    options.readEvidenceRegion = async (file, region, _progress, signal) => {
      probe.calls.push({ file: file.name, region, signal });
      if (probe.outcome === "fail") throw new Error("영역에 품목이 없습니다.");
      if (probe.outcome === "hold") await new Promise<void>(resolve => { probe.release = resolve; });
      return preview("영역 판독 품목");
    };
  }, firstPass);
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
  await page.locator("#si-read-table").click();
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
  const progress = page.getByRole("status", { name: "문서 판독·검수 상태" });
  const name = page.locator(".si-receipt-line").getByRole("textbox", { name: "물품명", exact: true });
  await name.fill("담당자가 고친 품목");
  await page.locator("#oi-purchase-vendor").fill("담당자가 고친 거래처");
  await openRegion(page);
  await regionEditor(page).getByRole("button", { name: "전체 영역 선택", exact: true }).click();
  await setOutcome(page, "fail");
  await read(page).click();
  await expect(page.locator("#si-notice")).toContainText("영역에 품목이 없습니다");
  await expect(progress).toContainText("2차 선택 영역 재판독 실패");
  await expect(result(page)).toHaveCount(0);
  await expect(name).toHaveValue("담당자가 고친 품목");
  await setOutcome(page, "hold");
  await read(page).click();
  await expect.poll(() => page.evaluate(() => !!(window as unknown as RegionWindow).regionProbe.release)).toBe(true);
  await expect(progress).toContainText("2차 선택 영역 재판독 중");
  await regionEditor(page).getByRole("button", { name: "닫기", exact: true }).click();
  const aborted = await page.evaluate(() => {
    const probe = (window as unknown as RegionWindow).regionProbe;
    probe.release!();
    return probe.calls.at(-1)?.signal?.aborted;
  });
  expect(aborted).toBe(true);
  await expect(progress).toContainText("2차 선택 영역 재판독 취소");
  await expect(regionEditor(page)).toHaveCount(0);
  await expect(name).toHaveValue("담당자가 고친 품목");
  await openRegion(page);
  await regionEditor(page).getByRole("button", { name: "전체 영역 선택", exact: true }).click();
  await setOutcome(page, "success");
  await read(page).click();
  await expect(result(page)).toContainText("영역 판독 품목");
  await expect(progress).toContainText("2차 선택 영역 재판독 완료");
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
  await expect(progress).toContainText("검수표 2품목");
  await expect(page.locator("#oi-purchase-vendor")).toHaveValue("담당자가 고친 거래처");
  await expect(regionEditor(page)).toHaveCount(0);
  expect(await page.evaluate(() => (window as unknown as RegionWindow).evidenceHarness.calls)).toEqual([]);
});

test("a failed automatic read of a two-page PDF can be recovered from a chosen page and keyboard-adjusted range", async ({ page }) => {
  await mount(page, "fail");
  const document = await PDFDocument.create();
  document.addPage([300, 440]).drawText("SYNTHETIC COVER");
  document.addPage([300, 440]).drawText("SYNTHETIC ITEM  2   250");
  await page.locator("#oi-receipt-file").setInputFiles({
    name: "two-pages.pdf", mimeType: "application/pdf", buffer: Buffer.from(await document.save()),
  });
  await expect(page.locator("#si-notice")).toContainText("자동 판독 실패");
  const progress = page.getByRole("status", { name: "문서 판독·검수 상태" });
  await expect(progress).toContainText("품목 미산정");
  await expect(progress).not.toContainText("품목 후보 0행");
  await expect(page.getByLabel("수량 판독 보완")).toHaveCount(0);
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
  await expect(progress).toContainText("1차 판독 실패 · 2차 선택 영역 재판독 완료");
  await expect(progress).toContainText("검수표 1품목");
  await expect(regionEditor(page)).toHaveCount(0);
});

for (const { nameOnlyItems, wide } of [
  { nameOnlyItems: printedNames, wide: false },
  { nameOnlyItems: printedNames.map(name => name.replace(/ /gu, "")), wide: false },
  { nameOnlyItems: printedNames, wide: true },
]) {
  test(`a Korean PDF crop (${wide ? "including order number and total" : nameOnlyItems[0]}) fills the review grid once, then posts only the corrected rows`, async ({ page }) => {
    test.setTimeout(60_000);
    await openInventoryEvidence(page);
    await page.evaluate(async () => {
      const { BrowserReceiptOCR } = await import("/src/receipt-ocr.ts" as string);
      const { createInventoryEvidenceReader, createInventoryRegionReader } = await import("/src/inventory-evidence-reader.ts" as string);
      const { options } = (window as unknown as EvidenceWindow).evidenceHarness.workspace;
      const ocr = new BrowserReceiptOCR();
      options.readEvidence = createInventoryEvidenceReader(ocr);
      options.readEvidenceRegion = createInventoryRegionReader(ocr);
    });
    await page.locator("#oi-receipt-file").setInputFiles(await syntheticNameOnlyPdf(nameOnlyItems));
    await page.locator("#si-read-table").click();
    const editor = regionEditor(page);
    await expect(editor.locator("canvas")).toBeVisible();
    await editor.getByRole("button", { name: "전체 영역 선택" }).click();
    await editor.locator(".rre-coordinates summary").click();
    // Only name cells are required. A wider crop must exclude order and total rows automatically.
    const bounds = wide ? [1, 18, 65, 82] : [8, 35, 55, 72];
    for (const [index, edge] of ["왼쪽", "위쪽", "오른쪽", "아래쪽"].entries()) {
      await editor.getByRole("spinbutton", { name: edge, exact: true }).fill(String(bounds[index]));
    }
    await read(page).click();
    const panel = result(page);
    const source = panel.getByRole("region", { name: "선택 영역 원문 셀" });
    await expect(source.getByLabel("A열 항목")).toHaveValue("name", { timeout: 15000 });
    await expect(source.getByRole("checkbox", { checked: true })).toHaveCount(4);
    for (const name of nameOnlyItems) {
      await expect(source.getByRole("row").filter({ hasText: name }).getByRole("checkbox")).toBeChecked();
    }
    const firstNeedsReview = await source.getByRole("row").filter({ hasText: nameOnlyItems[0] })
      .filter({ hasText: "인식 불확실" }).isVisible();
    await source.getByRole("row").filter({ hasText: nameOnlyItems[3] }).getByRole("checkbox").uncheck();
    const apply = panel.getByRole("button", { name: "선택한 3행 임시 품목표에 적용", exact: true });
    await apply.click();
    await expect(panel).toHaveCount(0);
    await expect(rows(page)).toHaveCount(3);
    for (const [i, name] of nameOnlyItems.slice(0, 3).entries()) {
      await expect(itemNames(page).nth(i)).toHaveValue(name);
      await expect(rows(page).nth(i).getByLabel("수량", { exact: true })).toHaveValue("");
      await expect(rows(page).nth(i).getByLabel("단가(선택)", { exact: true })).toHaveValue("");
    }
    const warning = rows(page).first().locator('[data-field="category"]').getByRole("button", { name: "1행 원본 확인" });
    await expect(warning).toHaveText("!");
    const check = page.getByRole("checkbox", { name: /1행.*원본에도 규격 미기재/u });
    await expect(check).toHaveCount(0);
    await warning.press("Enter");
    await expect(check).toBeVisible();
    await check.check();
    await rows(page).nth(1).getByRole("button", { name: "2행 삭제", exact: true }).click();
    await expect(rows(page)).toHaveCount(2);
    await expect(itemNames(page).nth(1)).toHaveValue(nameOnlyItems[2]);
    await page.getByRole("button", { name: "삭제 취소", exact: true }).click();
    await expect(rows(page)).toHaveCount(3);
    await expect(itemNames(page).nth(1)).toHaveValue(nameOnlyItems[1]);
    await expect(itemNames(page).nth(2)).toHaveValue(nameOnlyItems[2]);
    await rows(page).nth(1).getByRole("button", { name: "2행 삭제", exact: true }).click();
    await expect(rows(page)).toHaveCount(2);
    await itemNames(page).nth(1).fill("갈색 종이 봉투");
    await rows(page).nth(1).getByRole("button", { name: "2행 원본 확인" }).click();
    await page.getByRole("checkbox", { name: /2행.*원본에도 규격 미기재/u }).check();
    await rows(page).first().getByLabel("수량", { exact: true }).fill("2");
    await rows(page).nth(1).getByLabel("수량", { exact: true }).fill("5");
    await page.locator("#oi-purchase-date").fill("2031-04-09");
    const next = page.getByRole("button", { name: "입고 확정 단계로", exact: true });
    if (firstNeedsReview) {
      await expect(next).toBeDisabled();
      await openReceiptWarning(page, 1);
      const review = page.getByRole("region", { name: "원본 대조가 필요한 셀" }).getByRole("listitem").filter({ hasText: "1행 물품명" });
      await expect(review).toContainText(nameOnlyItems[0]);
      await review.getByRole("button", { name: "원본과 일치", exact: true }).click();
    }
    const units = rows(page).getByLabel("단위", { exact: true });
    await expect(units).toHaveCount(2);
    await expect(units.first()).toHaveValue("개");
    await expect(units.last()).toHaveValue("개");
    if (wide) {
      // If the reviewer clears defaults the actual unit is mandatory again.
      await units.first().fill("");
      await units.last().fill("");
    }
    await next.click();
    const acknowledged = page.locator("#oi-purchase-confirm");
    const common = page.locator("#si-actual-unit-all");
    if (wide) {
      await expect(acknowledged).toBeDisabled();
      await common.getByRole("button", { name: "개", exact: true }).click();
      await common.getByRole("button", { name: /2행 실수령 단위/u }).click();
    } else {
      await expect(common).toHaveCount(0);
      await expect(page.getByText("기본 단위 · 검수표에서 수정 가능", { exact: true })).toHaveCount(2);
    }
    await expect(acknowledged).toBeEnabled();
    await expect(acknowledged).not.toBeChecked();
    await acknowledged.check();
    const writes = () => page.evaluate(() => (window as unknown as EvidenceWindow).evidenceHarness.calls.map(({ command }) => command));
    expect(await writes()).toEqual([]);
    await page.getByRole("button", { name: "라벨 없이 입고 확정", exact: true }).click();
    await expect.poll(writes).toMatchObject([{ type: "receive", lines: [
      { item: { name: nameOnlyItems[0], unit: "개" }, quantity: 2, unitPrice: null },
      { item: { name: "갈색 종이 봉투", unit: "개" }, quantity: 5, unitPrice: null },
    ] }]);
  });
}

test("a document read successfully without an item table directs staff to order details", async ({ page }) => {
  await mount(page, "empty");
  await chooseImage(page);
  const progress = page.getByRole("status", { name: "문서 판독·검수 상태" });
  await expect(progress).toContainText("1차 판독 완료");
  await expect(progress).toContainText("품목 후보 0행 · 주문 상세");
  await expect(progress).not.toContainText("품목 미산정");
  await expect(page.getByLabel("수량 판독 보완")).toHaveCount(0);
  await expect(page.getByRole("button", { name: "입고 확정 단계로" })).toBeDisabled();
  expect(await page.evaluate(() => (window as unknown as RegionWindow).evidenceHarness.calls)).toEqual([]);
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

async function checkEvidenceActions(page: Page) {
  const group = page.getByRole("group", { name: "증빙 가져오기", exact: true });
  for (const label of ["사진 찍기", "앨범에서 가져오기", "문서 파일 선택"]) {
    const button = group.getByRole("button", { name: label, exact: true });
    await expect(button).toBeVisible();
    await expect(button.locator('[aria-hidden="true"]')).toBeVisible();
  }
  return group;
}

type WebcamWindow = Window & { cameraTest: { stream?: MediaStream; release?: () => void } };

async function useSyntheticWebcam(page: Page, hold = false) {
  await page.evaluate(hold => {
    const probe: WebcamWindow["cameraTest"] = {};
    (window as unknown as WebcamWindow).cameraTest = probe;
    Object.defineProperty(navigator.mediaDevices, "getUserMedia", { configurable: true, value: async () => {
      const source = document.createElement("canvas");
      source.width = 320;
      source.height = 240;
      const context = source.getContext("2d")!;
      const stream = source.captureStream(10);
      probe.stream = stream;
      function paint() {
        if (stream.getTracks()[0].readyState === "ended") return;
        context.fillStyle = "red";
        context.fillRect(0, 0, source.width, source.height);
        context.fillStyle = "white";
        context.fillText("SYNTHETIC RECEIPT", 20, 100);
        requestAnimationFrame(paint);
      }
      paint();
      if (hold) await new Promise<void>(resolve => { probe.release = resolve; });
      return stream;
    } });
  }, hold);
}

const captureDialog = (page: Page) => page.getByRole("dialog", { name: "사진 찍기", exact: true });

test.describe("desktop receipt webcam", () => {
  test.use({ hasTouch: false, viewport: { width: 1109, height: 901 } });

  test("visible source actions take an actual preview frame into photo review and release the webcam", async ({ page }) => {
    await openInventoryEvidence(page);
    const sources = await checkEvidenceActions(page);
    await useSyntheticWebcam(page);
    await sources.getByRole("button", { name: "사진 찍기" }).press("Enter");
    const dialog = captureDialog(page);
    await expect(dialog.locator("video")).toBeVisible();
    await dialog.getByRole("button", { name: "촬영해서 가져오기" }).click();
    await expect(dialog).toHaveCount(0);
    await expect(page.locator(".si-receive")).toHaveAttribute("data-intake-stage", "review");
    await expect(itemNames(page)).toHaveValue("SYNTHETIC_IMAGE_ITEM");
    const captured = await page.evaluate(async () => {
      const fixture = (window as unknown as EvidenceWindow).evidenceHarness;
      const file = fixture.workspace.ui.documents[0].file;
      const frame = await createImageBitmap(file);
      const canvas = document.createElement("canvas");
      canvas.width = frame.width;
      canvas.height = frame.height;
      const context = canvas.getContext("2d")!;
      context.drawImage(frame, 0, 0);
      const pixel = Array.from(context.getImageData(10, 10, 1, 1).data);
      frame.close();
      return { name: file.name, type: file.type, size: [canvas.width, canvas.height], pixel,
        reads: fixture.ocrCalls, writes: fixture.calls.length, webcamState: (window as unknown as WebcamWindow).cameraTest.stream!.getTracks()[0].readyState };
    });
    expect(captured.type).toBe("image/jpeg");
    expect(captured.size).toEqual([320, 240]);
    expect(captured.pixel[0]).toBeGreaterThan(240);
    expect(captured.pixel[1]).toBeLessThan(15);
    expect(captured.reads).toEqual([captured.name]);
    expect(captured.writes).toBe(0);
    expect(captured.webcamState).toBe("ended");
  });

  test("closing before camera permission resolves releases the late stream and keeps the queue empty", async ({ page }) => {
    await openInventoryEvidence(page);
    await useSyntheticWebcam(page, true);
    await page.getByRole("button", { name: "사진 찍기", exact: true }).click();
    await expect.poll(() => page.evaluate(() => !!(window as unknown as WebcamWindow).cameraTest.release)).toBe(true);
    await page.keyboard.press("Escape");
    await expect(captureDialog(page)).toHaveCount(0);
    await page.evaluate(() => (window as unknown as WebcamWindow).cameraTest.release!());
    await expect.poll(() => page.evaluate(() => (window as unknown as WebcamWindow).cameraTest.stream!.getTracks()[0].readyState)).toBe("ended");
    await expect(page.locator(".si-receive")).toHaveAttribute("data-intake-stage", "upload");
  });

  test("reopens the camera in place after access is restored", async ({ page }) => {
    await openInventoryEvidence(page);
    await page.evaluate(() => Object.defineProperty(navigator.mediaDevices, "getUserMedia", { configurable: true,
      value: async () => { throw new DOMException("Synthetic permission", "NotAllowedError"); } }));
    await page.getByRole("button", { name: "사진 찍기", exact: true }).click();
    const dialog = captureDialog(page);
    await expect(dialog.getByRole("alert")).toBeVisible();
    await useSyntheticWebcam(page);
    await dialog.getByRole("button", { name: "카메라 다시 열기" }).click();
    await expect(dialog.getByRole("button", { name: "촬영해서 가져오기" })).toBeEnabled();
    await expect(dialog.getByRole("alert")).toHaveCount(0);
    await page.keyboard.press("Escape");
    await expect.poll(() => page.evaluate(() => (window as unknown as WebcamWindow).cameraTest.stream!.getTracks()[0].readyState)).toBe("ended");
  });

  for (const failure of ["NotAllowedError", "NotFoundError"]) {
    test(failure + " opens the album picker directly from the camera dialog", async ({ page }) => {
      await mount(page);
      await page.evaluate(reason => {
        Object.defineProperty(navigator.mediaDevices, "getUserMedia", { value: async () => { throw new DOMException("Synthetic camera failure", reason); } });
      }, failure);
      await page.getByRole("button", { name: "사진 찍기", exact: true }).click();
      const dialog = captureDialog(page);
      await expect(dialog).toContainText(failure === "NotAllowedError" ? /권한|허용/ : /연결|찾을|없/);
      const [album] = await Promise.all([page.waitForEvent("filechooser"), dialog.getByRole("button", { name: "앨범에서 가져오기" }).click()]);
      expect(album.isMultiple()).toBe(true);
      await album.setFiles(await receiptImage(page, "fallback.png"));
      await expect(dialog).toHaveCount(0);
      await expect(itemNames(page)).toHaveValue("첫 판독 품목");
    });
  }
});

test.describe("tablet receipt picker", () => {
  test.use({ hasTouch: true, viewport: { width: 1024, height: 768 } });

  test("album and document pickers return to the same evidence queue and cancellation leaves it empty", async ({ page }) => {
    // iPadOS may report the same desktop platform and user agent as a Mac.
    await page.addInitScript(() => {
      Object.defineProperty(navigator, "platform", { value: "MacIntel" });
      Object.defineProperty(navigator, "maxTouchPoints", { value: 5 });
    });
    await mount(page);
    const sources = await checkEvidenceActions(page);
    const [nativeCamera] = await Promise.all([page.waitForEvent("filechooser"), sources.getByRole("button", { name: "사진 찍기" }).tap()]);
    expect(await nativeCamera.element().getAttribute("capture")).toBe("environment");
    await nativeCamera.setFiles([]);
    const albumButton = sources.getByRole("button", { name: "앨범에서 가져오기" });
    const [picker] = await Promise.all([page.waitForEvent("filechooser"), albumButton.tap()]);
    expect(picker.isMultiple()).toBe(true);
    expect(await picker.element().getAttribute("capture")).toBeNull();
    const photo = await receiptImage(page, "album.HEIC", "image/jpeg");
    await picker.setFiles([]);
    await expect(page.locator(".si-receive")).toHaveAttribute("data-intake-stage", "upload");
    const [raw] = await Promise.all([page.waitForEvent("filechooser"), albumButton.tap()]);
    await raw.setFiles({ name: "original.heif", mimeType: "image/heif", buffer: Buffer.from("00000018667479706865696300000000686569636d696631", "hex") });
    await expect(page.getByText(/앨범에서 JPG로 내보낸 뒤/)).toBeVisible();
    await expect(page.locator(".si-receive")).toHaveAttribute("data-intake-stage", "upload");
    const [album] = await Promise.all([page.waitForEvent("filechooser"), albumButton.tap()]);
    await album.setFiles([photo, await receiptImage(page, "second.png")]);
    await expect(page.getByRole("button", { name: "album.jpg 문서 선택" })).toBeVisible();
    const queuedBytes = await page.evaluate(async () => {
      const file = (window as unknown as EvidenceWindow).evidenceHarness.workspace.ui.documents[0].file;
      return Array.from(new Uint8Array(await file.arrayBuffer()));
    });
    expect(Buffer.from(queuedBytes)).toEqual(photo.buffer);
    await expect(page.getByRole("button", { name: "second.png 문서 선택" })).toBeVisible();
    const [documents] = await Promise.all([page.waitForEvent("filechooser"), sources.getByRole("button", { name: "문서 파일 선택" }).tap()]);
    expect(await documents.element().getAttribute("accept")).toContain(".xlsx");
    await documents.setFiles({ name: "statement.csv", mimeType: "text/csv", buffer: Buffer.from("물품명,수량\n사인펜,2") });
    await expect(page.getByRole("button", { name: "statement.csv 문서 선택" })).toBeVisible();
    await expect(page.locator(".si-receive")).toHaveAttribute("data-intake-stage", "review");
  });
});

test.describe("touch camera intake", () => {
  test.use({ hasTouch: true, userAgent: "Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 Chrome/131.0 Mobile Safari/537.36", viewport: { width: 390, height: 844 } });

  test("a camera file opens in the original queue and its whole frame can be selected and resized", async ({ page }) => {
    await mount(page);
    const sources = await checkEvidenceActions(page);
    const [camera] = await Promise.all([page.waitForEvent("filechooser"), sources.getByRole("button", { name: "사진 찍기" }).tap()]);
    expect(camera.isMultiple()).toBe(false);
    expect(await camera.element().getAttribute("capture")).toBe("environment");
    await camera.setFiles(await receiptImage(page, "camera-capture"));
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

test("keeps unmapped crop cells, exports only that crop and adds corrected values in one action", async ({ page }) => {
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
  await expect(panel.locator("#si-region-append")).toHaveCount(0);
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
  await expect(itemNames(page)).toHaveValue("첫 판독 품목");
  const download = page.waitForEvent("download");
  await panel.getByRole("button", { name: "이 영역 표 CSV 받기" }).click();
  const stream = await (await download).createReadStream();
  const chunks: Buffer[] = [];
  for await (const chunk of stream!) chunks.push(Buffer.from(chunk));
  const csv = Buffer.concat(chunks).toString("utf8");
  expect(csv).toContain('"교육용 연필","4","500","2000","8개","\'=TEST()"');
  expect(csv).not.toContain("첫 판독 품목");
  await panel.getByRole("button", { name: "선택한 1행 임시 품목표에 적용" }).click();
  await expect(panel).toHaveCount(0);
  await expect(rows(page)).toHaveCount(2);
  await expect(rows(page).nth(1).getByLabel("수량", { exact: true })).toHaveValue("4");
  await expect(rows(page).nth(1).getByLabel("단가(선택)", { exact: true })).toHaveValue("500");
  await expect(itemNames(page).nth(0)).toHaveValue("첫 판독 품목");
  await expect(itemNames(page).nth(1)).toHaveValue("교육용 연필 8개입");
  expect(await page.evaluate(() => (window as unknown as RegionWindow).evidenceHarness.calls)).toEqual([]);
});
