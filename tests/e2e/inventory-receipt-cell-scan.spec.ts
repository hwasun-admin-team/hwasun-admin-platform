import { expect, test, type Locator, type Page } from "@playwright/test";
import { PDFDocument } from "pdf-lib";
import type { ReceiptRegion } from "../../src/receipt-region-editor";
import type { EvidenceWindow } from "../document-support/inventory-evidence-harness";
import { openInventoryEvidence } from "../document-support/open-inventory-evidence";

type ScanProbe = {
  outcome: "read" | "fail" | "hold";
  text: string;
  calls: { file: string; region: ReceiptRegion; signal?: AbortSignal }[];
  release?: () => void;
};
type CellWindow = EvidenceWindow & { cellProbe: ScanProbe };

async function mount(page: Page) {
  await openInventoryEvidence(page);
  await page.evaluate(async () => {
    const { parseInventoryReceiptSheet } = await import("/src/inventory-receipt.ts" as string);
    const host = window as unknown as CellWindow;
    const options = host.evidenceHarness.workspace.options;
    const probe: ScanProbe = { outcome: "read", text: "판독 연필", calls: [] };
    host.cellProbe = probe;
    options.readEvidence = async file => parseInventoryReceiptSheet([
      "물품명\t수량\t단가\t취득일\t거래처",
      file.name + " 첫 품목\t2\t250\t2031-04-09\t합성 문구점",
      file.name + " 둘째 품목\t3\t500\t2031-04-09\t합성 문구점",
    ].join("\n"));
    options.readEvidenceCell = async (file, region, _progress, signal) => {
      probe.calls.push({ file: file.name, region, signal });
      if (probe.outcome === "fail") throw new Error("선택 영역에 글자가 없습니다.");
      if (probe.outcome === "hold") await new Promise<void>(resolve => { probe.release = resolve; });
      return probe.text;
    };
  });
}

async function receiptPdf(name: string) {
  const pdf = await PDFDocument.create();
  pdf.addPage([400, 400]).drawText("UNRELATED COVER", { x: 35, y: 280 });
  const page = pdf.addPage([400, 400]);
  page.drawText("BLUE PENCIL", { x: 50, y: 290, size: 20 });
  page.drawText("GREEN PEN", { x: 50, y: 180, size: 20 });
  page.drawText("7", { x: 320, y: 180, size: 20 });
  page.drawText("90", { x: 374, y: 180, size: 20 });
  return { name, mimeType: "application/pdf", buffer: Buffer.from(await pdf.save()) };
}

async function useLocalOcr(page: Page) {
  await page.evaluate(async () => {
    const { BrowserReceiptOCR } = await import("/src/receipt-ocr.ts" as string);
    const host = window as unknown as CellWindow;
    const reader = new BrowserReceiptOCR();
    host.evidenceHarness.workspace.options.readEvidenceCell = (file, region, progress, signal) => {
      host.cellProbe.calls.push({ file: file.name, region });
      return reader.recognizeCellRegion(file, region, progress, signal);
    };
  });
}

const editor = (page: Page) => page.getByRole("region", { name: "표 셀 원본 스캔" });
const readButton = (page: Page) => editor(page).getByRole("button", { name: "선택 영역 글자 읽기" });
const row = (page: Page, index: number) => page.locator(".si-receipt-line").nth(index);
const nameIn = (line: Locator) => line.getByRole("textbox", { name: "물품명", exact: true });
const quantityIn = (line: Locator) => line.getByRole("spinbutton", { name: "수량", exact: true });

async function setCoordinates(panel: Locator, values: [number, number, number, number]) {
  await expect(panel.locator(".rre-surface canvas")).toBeVisible({ timeout: 20000 });
  const controls = panel.locator(".rre-coordinates");
  if (await controls.getAttribute("open") === null) await controls.locator("summary").click();
  // Expand the old rectangle first so the intermediate coordinates remain valid.
  await controls.getByRole("spinbutton", { name: "오른쪽" }).fill("100");
  await controls.getByRole("spinbutton", { name: "아래쪽" }).fill("100");
  for (const [index, label] of ["왼쪽", "위쪽", "오른쪽", "아래쪽"].entries()) {
    await controls.getByRole("spinbutton", { name: label }).fill(String(values[index]));
  }
}

async function selectRegion(page: Page, values: [number, number, number, number]) {
  const panel = editor(page);
  await panel.getByLabel("문서 페이지").selectOption("2");
  await setCoordinates(panel, values);
}

function regionFor(panel: Locator, label: string) {
  return panel.locator("[data-region-key]").filter({ has: panel.page().getByText(label, { exact: true }) });
}

async function geometry(box: Locator) {
  return box.evaluate(element => {
    const style = (element as HTMLElement).style;
    return [style.left, style.top, style.width, style.height].map(value => Number.parseFloat(value));
  });
}

async function touchDrag(page: Page, from: { x: number; y: number }, to: { x: number; y: number }) {
  const session = await page.context().newCDPSession(page);
  try {
    await session.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [from] });
    await session.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [to] });
    await session.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
  } finally { await session.detach(); }
}

test.describe("multi-item box gestures", () => {
  test.use({ hasTouch: true });

  test("toolbar and review cells keep several unapproved boxes and an appended row attached to their document", async ({ page }) => {
    test.setTimeout(60000);
    await mount(page);
    await page.locator("#oi-receipt-file").setInputFiles([await receiptPdf("layout.pdf"), await receiptPdf("other.pdf")]);
    await page.getByRole("button", { name: "layout.pdf 문서 선택" }).click();
    await page.locator("#si-open-cell-regions").click();
    const panel = editor(page);
    const first = regionFor(panel, "1번 물품명");
    const second = regionFor(panel, "2번 물품명");
    const firstShortcut = panel.getByRole("button", { name: "1번 물품명", exact: true });
    const secondShortcut = panel.getByRole("button", { name: "2번 물품명", exact: true });
    await expect(firstShortcut).toHaveAttribute("aria-pressed", "true");
    await expect(row(page, 0).getByRole("button", { name: "1번 물품명 스캔" })).toHaveAttribute("aria-pressed", "true");
    await expect(first).toBeVisible({ timeout: 20000 });
    const pageOneBounds = await geometry(first);
    await panel.getByLabel("문서 페이지").selectOption("2");
    await expect(first).toHaveCount(0);
    await firstShortcut.click();
    await expect(panel.getByLabel("문서 페이지")).toHaveValue("1");
    await expect(first).toBeVisible({ timeout: 20000 });
    expect(await geometry(first)).toEqual(pageOneBounds);
    await selectRegion(page, [8, 20, 62, 32]);
    const firstBounds = await geometry(first);

    await secondShortcut.click();
    await expect(second).toHaveAttribute("data-active", "true");
    await expect(first).toHaveAttribute("data-active", "false");
    await expect(panel.getByLabel("문서 페이지")).toHaveValue("2");
    await setCoordinates(panel, [8, 47, 62, 60]);
    const secondBounds = await geometry(second);
    await expect(row(page, 1).getByRole("button", { name: "2번 물품명 스캔" })).toHaveAttribute("aria-pressed", "true");
    expect(await geometry(first)).toEqual(firstBounds);

    // Drag the upper edge of the inactive box once. Both selection and translation
    // must take place in this gesture while the other row stays where it was.
    const topEdge = first.locator('[data-edge="top"]');
    await topEdge.scrollIntoViewIfNeeded();
    const edge = await topEdge.boundingBox();
    const surface = await panel.locator(".rre-surface").boundingBox();
    if (!edge || !surface) throw new Error("The receipt box is unavailable.");
    const x = edge.x + edge.width / 2, y = edge.y + edge.height / 2;
    const end = { x: x + surface.width * .05, y: y + surface.height * .04 };
    if (test.info().project.name === "mobile") {
      await touchDrag(page, { x, y }, end);
    } else {
      await page.mouse.move(x, y);
      await page.mouse.down();
      await page.mouse.move(end.x, end.y, { steps: 6 });
      await page.mouse.up();
    }
    await expect(firstShortcut).toHaveAttribute("aria-pressed", "true");
    await expect(first).toHaveAttribute("data-active", "true");
    const moved = await geometry(first);
    expect(moved[0]).toBeCloseTo(firstBounds[0] + 5, 0);
    expect(moved[1]).toBeCloseTo(firstBounds[1] + 4, 0);
    expect(moved.slice(2)).toEqual(firstBounds.slice(2));
    expect(await geometry(second)).toEqual(secondBounds);

    const corner = first.locator('[data-corner="bottom-right"]');
    if (test.info().project.name === "mobile") {
      await corner.scrollIntoViewIfNeeded();
      const handle = await corner.boundingBox();
      if (!handle) throw new Error("The resize corner is unavailable.");
      const start = { x: handle.x + handle.width / 2, y: handle.y + handle.height / 2 };
      await touchDrag(page, start, { x: start.x + surface.width * .05, y: start.y + surface.height * .04 });
    } else {
      await corner.focus();
      await corner.press("Shift+ArrowRight");
    }
    const resized = await geometry(first);
    expect(resized[2]).toBeCloseTo(moved[2] + 5, 0);
    expect(resized[3]).toBeCloseTo(moved[3] + (test.info().project.name === "mobile" ? 4 : 0), 0);
    expect(resized.slice(0, 2)).toEqual(moved.slice(0, 2));
    await panel.getByRole("button", { name: "물품명 박스 추가", exact: true }).click();
    await expect(page.locator(".si-receipt-line")).toHaveCount(3);
    await expect(nameIn(row(page, 2))).toHaveValue("");
    await expect(regionFor(panel, "3번 물품명")).toHaveAttribute("data-active", "true");
    await expect(row(page, 2).getByRole("button", { name: "3번 물품명 스캔" })).toHaveAttribute("aria-pressed", "true");
    await expect(panel.locator("[data-region-key]")).toHaveCount(3);

    await row(page, 1).getByRole("button", { name: "2번 수량 스캔" }).click();
    await expect(regionFor(panel, "2번 수량")).toHaveAttribute("data-active", "true");
    await setCoordinates(panel, [74, 48, 92, 60]);
    const quantityBounds = await geometry(regionFor(panel, "2번 수량"));
    await expect(secondShortcut).toHaveAttribute("aria-pressed", "false");
    await expect(nameIn(row(page, 0))).toHaveValue("layout.pdf 첫 품목");
    await expect(nameIn(row(page, 1))).toHaveValue("layout.pdf 둘째 품목");
    expect(await page.evaluate(() => (window as unknown as CellWindow).cellProbe.calls)).toEqual([]);

    await page.getByRole("button", { name: "other.pdf 문서 선택" }).click();
    await page.locator("#si-open-cell-regions").click();
    await expect(page.locator(".si-receipt-line")).toHaveCount(2);
    await expect(panel.locator("[data-region-key]")).toHaveCount(1);
    await page.getByRole("button", { name: "layout.pdf 문서 선택" }).click();
    await row(page, 1).getByRole("button", { name: "2번 수량 스캔" }).click();
    await expect(panel.locator("[data-region-key]")).toHaveCount(4);
    expect(await geometry(regionFor(panel, "2번 수량"))).toEqual(quantityBounds);
    expect(await geometry(first)).toEqual(resized);
    expect(await geometry(second)).toEqual(secondBounds);
    await expect(nameIn(row(page, 2))).toHaveValue("");
    expect(await page.evaluate(() => (window as unknown as CellWindow).evidenceHarness.calls)).toEqual([]);
  });
});

test("two crops on a PDF retain their distinct line and field and change the draft only on approval", async ({ page }) => {
  await mount(page);
  await page.locator("#oi-receipt-file").setInputFiles(await receiptPdf("two-items.pdf"));
  const first = row(page, 0), second = row(page, 1);
  await first.getByRole("button", { name: "1번 물품명 스캔" }).click();
  await selectRegion(page, [8, 20, 62, 32]);
  await expect(editor(page).locator(".rre-cell-selection .rre-caption")).toHaveText("1번 물품명");
  await readButton(page).click();
  const proposed = editor(page).getByLabel("판독값 수정");
  await expect(proposed).toHaveValue("판독 연필");
  await proposed.fill("파란 연필");
  await expect(nameIn(first)).toHaveValue("two-items.pdf 첫 품목");
  await editor(page).getByRole("button", { name: "표에 반영" }).click();
  await expect(nameIn(first)).toHaveValue("파란 연필");

  await editor(page).getByLabel("대상 행").selectOption({ index: 1 });
  await editor(page).getByLabel("대상 항목").selectOption("quantity");
  await selectRegion(page, [74, 48, 92, 60]);
  await expect(regionFor(editor(page), "1번 물품명")).toHaveAttribute("data-active", "false");
  await expect(editor(page).locator(".rre-cell-selection .rre-caption")).toHaveText("2번 수량");
  await page.evaluate(() => { (window as unknown as CellWindow).cellProbe.text = "7"; });
  await readButton(page).click();
  await expect(proposed).toHaveValue("7");
  await expect(quantityIn(second)).toHaveValue("3");
  const apply = editor(page).getByRole("button", { name: "표에 반영" });
  await proposed.fill("7 500");
  await expect(apply).toBeDisabled();
  await proposed.fill("7개");
  await apply.click();
  await expect(quantityIn(second)).toHaveValue("7");
  await expect(quantityIn(first)).toHaveValue("2");
  await expect(nameIn(second)).toHaveValue("two-items.pdf 둘째 품목");

  const reads = await page.evaluate(() => (window as unknown as CellWindow).cellProbe.calls.map(call => [call.file, call.region]));
  expect(reads).toEqual([
    ["two-items.pdf", { page: 2, x: .08, y: .20, width: .54, height: .12 }],
    ["two-items.pdf", { page: 2, x: .74, y: .48, width: .18, height: .12 }],
  ]);
  expect(await page.evaluate(() => (window as unknown as CellWindow).evidenceHarness.calls)).toEqual([]);
});

test("failed and late field reads cannot overwrite reviewed values or cross to another receipt", async ({ page }) => {
  await mount(page);
  await page.locator("#oi-receipt-file").setInputFiles([await receiptPdf("first.pdf"), await receiptPdf("second.pdf")]);
  await page.getByRole("button", { name: "first.pdf 문서 선택" }).click();
  const firstName = nameIn(row(page, 0));
  await firstName.fill("먼저 검수한 품목");
  await row(page, 0).getByRole("button", { name: "1번 물품명 스캔" }).click();
  await selectRegion(page, [8, 20, 62, 32]);
  await page.evaluate(() => { (window as unknown as CellWindow).cellProbe.outcome = "fail"; });
  await readButton(page).click();
  await expect(editor(page)).toContainText("선택 영역에 글자가 없습니다.");
  await expect(editor(page).getByRole("button", { name: "표에 반영" })).toBeDisabled();
  await expect(firstName).toHaveValue("먼저 검수한 품목");
  await page.evaluate(() => { (window as unknown as CellWindow).cellProbe.outcome = "read"; });
  await readButton(page).click();
  await expect(editor(page).getByLabel("판독값 수정")).toHaveValue("판독 연필");
  const left = editor(page).getByRole("spinbutton", { name: "왼쪽" });
  await left.fill("");
  await expect(editor(page).getByLabel("판독값 수정")).toHaveCount(0);
  await expect(readButton(page)).toBeDisabled();
  await expect(firstName).toHaveValue("먼저 검수한 품목");
  await left.fill("8");
  await readButton(page).click();
  await expect(editor(page).getByLabel("판독값 수정")).toHaveValue("판독 연필");
  await firstName.fill("직접 고친 최종 품목명");
  await expect(editor(page).getByRole("button", { name: "표에 반영" })).toBeDisabled();
  await expect(editor(page)).toContainText("검수표 값이 바뀌었습니다.");

  await page.evaluate(() => {
    const probe = (window as unknown as CellWindow).cellProbe;
    probe.outcome = "hold";
    probe.text = "이전 증빙의 늦은 결과";
  });
  await readButton(page).click();
  await expect.poll(() => page.evaluate(() => !!(window as unknown as CellWindow).cellProbe.release)).toBe(true);
  await page.getByRole("button", { name: "second.pdf 문서 선택" }).click();
  await expect(editor(page)).toHaveCount(0);
  const aborted = await page.evaluate(() => {
    const probe = (window as unknown as CellWindow).cellProbe;
    probe.release!();
    return probe.calls.at(-1)!.signal?.aborted;
  });
  expect(aborted).toBe(true);
  await expect(firstName).toHaveValue("second.pdf 첫 품목");
  await expect(page.getByText("이전 증빙의 늦은 결과", { exact: true })).toHaveCount(0);
  await page.getByRole("button", { name: "first.pdf 문서 선택" }).click();
  await expect(firstName).toHaveValue("직접 고친 최종 품목명");
  expect(await page.evaluate(() => (window as unknown as CellWindow).evidenceHarness.calls)).toEqual([]);
});

test("a corrected linked name splits only the approved receipt row and preserves the catalog item", async ({ page }) => {
  await mount(page);
  const originalId = await page.evaluate(async () => {
    const store = (window as unknown as CellWindow).evidenceHarness;
    const id = crypto.randomUUID();
    store.snapshot.operations.items.push({
      id, revision: 1, updatedAt: "2031-04-01T00:00:00Z", updatedBy: store.snapshot.actorId,
      data: { name: "원장 연필", spec: "HB", unit: "개", kind: "consumable", location: "교구장", minimumQuantity: 1, active: true, notes: "" },
    });
    store.snapshot.itemMetadata.push({ itemId: id, category: "문구" });
    store.snapshot.itemNumbers!.push({ itemId: id, serial: 1, productCode: "31040001" });
    await store.service.refresh();
    return id;
  });
  await page.locator("#oi-receipt-file").setInputFiles(await receiptPdf("linked.pdf"));
  for (const index of [0, 1]) {
    const line = row(page, index);
    await line.getByRole("button", { name: (index + 1) + "행 상세 보기" }).click();
    await line.getByRole("combobox", { name: "등록 물품 연결" }).selectOption(originalId);
    await expect(nameIn(line)).toHaveCount(0);
  }
  const first = row(page, 0), second = row(page, 1);
  const linkedName = (line: Locator) => line.locator('[data-field="name"]').getByText("원장 연필", { exact: true });
  await page.locator("#si-open-cell-regions").click();
  await expect(first.getByRole("button", { name: "1번 물품명 스캔" })).toHaveAttribute("aria-pressed", "true");
  await selectRegion(page, [8, 20, 62, 32]);
  await readButton(page).click();
  const panel = editor(page);
  const proposed = panel.getByLabel("판독값 수정");
  const split = panel.getByRole("button", { name: "연결 해제 후 표에 반영", exact: true });
  await expect(proposed).toHaveValue("판독 연필");
  await expect(split).toBeVisible();
  await expect(linkedName(first)).toBeVisible();
  await expect(linkedName(second)).toBeVisible();

  await proposed.fill("원장 연필");
  await expect(split).toHaveCount(0);
  await panel.getByRole("button", { name: "표에 반영", exact: true }).click();
  await expect(linkedName(first)).toBeVisible();
  await readButton(page).click();
  await expect(split).toBeVisible();
  await split.click();
  await expect(nameIn(first)).toHaveValue("판독 연필");
  await expect(linkedName(second)).toBeVisible();
  await expect(quantityIn(first)).toHaveValue("2");
  await expect(quantityIn(second)).toHaveValue("3");
  expect(await page.evaluate(() => (window as unknown as CellWindow).evidenceHarness.calls)).toEqual([]);
  await panel.getByRole("button", { name: "셀 스캔 닫기" }).click();
  await page.locator("#oi-purchase-confirm").check();
  await page.getByRole("button", { name: "등록 · QR 라벨 받기" }).click();
  await expect(page.locator("#si-tab-items")).toHaveAttribute("aria-selected", "true");
  const { items, commands } = await page.evaluate(() => {
    const h = (window as unknown as CellWindow).evidenceHarness;
    return { items: h.snapshot.operations.items, commands: h.calls.map(call => call.command) };
  });
  expect(commands).toHaveLength(1);
  expect(commands[0]).toMatchObject({ type: "receive", lines: [
    { item: { name: "판독 연필" }, quantity: 2 },
    { itemId: originalId, quantity: 3 },
  ] });
  expect(items).toHaveLength(2);
  expect(items.find(item => item.id === originalId)).toMatchObject({ revision: 1, data: { name: "원장 연필", spec: "HB", location: "교구장" } });
  expect(items.find(item => item.id !== originalId)?.data.name).toBe("판독 연필");
});

test("deleting the row being scanned releases registration and discards its late result", async ({ page }) => {
  await mount(page);
  await page.locator("#oi-receipt-file").setInputFiles(await receiptPdf("remove-row.pdf"));
  const first = row(page, 0);
  const confirmed = page.locator("#oi-purchase-confirm");
  const register = page.getByRole("button", { name: "등록 · QR 라벨 받기", exact: true });
  await expect(nameIn(first)).toHaveValue("remove-row.pdf 첫 품목");
  await page.getByRole("checkbox", { name: /1행.*원본에도 규격 미기재/u }).check();
  await page.getByRole("checkbox", { name: /2행.*원본에도 규격 미기재/u }).check();
  await confirmed.check();
  await expect(register).toBeEnabled();
  await first.getByRole("button", { name: "1번 물품명 스캔" }).click();
  await selectRegion(page, [8, 20, 62, 32]);
  await page.evaluate(() => {
    const probe = (window as unknown as CellWindow).cellProbe;
    probe.outcome = "hold";
    probe.text = "삭제한 행의 늦은 판독값";
  });
  await readButton(page).click();
  await expect.poll(() => page.evaluate(() => !!(window as unknown as CellWindow).cellProbe.release)).toBe(true);
  await expect(register).toBeDisabled();
  await first.getByRole("button", { name: "1행 상세 보기" }).click();
  await page.getByRole("button", { name: "1행 삭제", exact: true }).click();
  await expect(editor(page)).toHaveCount(0);
  await expect(page.locator(".si-receipt-line")).toHaveCount(1);
  await expect(confirmed).not.toBeChecked();
  await confirmed.check();
  await expect(register).toBeEnabled();
  const aborted = await page.evaluate(() => {
    const probe = (window as unknown as CellWindow).cellProbe;
    probe.release!();
    return probe.calls.at(-1)!.signal?.aborted;
  });
  expect(aborted).toBe(true);
  await expect(nameIn(first)).toHaveValue("remove-row.pdf 둘째 품목");
  await register.click();
  await expect(page.locator("#si-tab-items")).toHaveAttribute("aria-selected", "true");
  const writes = await page.evaluate(() => (window as unknown as CellWindow).evidenceHarness.calls.map(call => call.command));
  expect(writes).toMatchObject([{ type: "receive", lines: [{ item: { name: "remove-row.pdf 둘째 품목" }, quantity: 3 }] }]);
});

for (const format of ["png", "pdf"] as const) test(`two named boxes read the correct Korean items on a borderless ${format} without neighbouring prices`, async ({ page }) => {
  test.setTimeout(90000);
  await mount(page);
  await useLocalOcr(page);
  const image = await page.evaluate(async format => {
    const font = await new FontFace("CellScanFixture", "url(/vendor/rhwp/rhwp-studio/public/fonts/NotoSansKR-Regular.woff2)").load();
    (document.fonts as FontFaceSet & { add(font: FontFace): void }).add(font);
    const canvas = document.createElement("canvas");
    canvas.width = 1200;
    canvas.height = 420;
    const c = canvas.getContext("2d")!;
    c.fillStyle = "white";
    c.fillRect(0, 0, canvas.width, canvas.height);
    c.font = "56px CellScanFixture";
    c.fillStyle = "black";
    c.fillText("검정 볼펜", 120, 165);
    c.fillText("23,000", 700, 165);
    c.fillText("파란 연필", 120, 320);
    c.fillText("4,300", 700, 320);
    return canvas.toDataURL(format === "pdf" ? "image/jpeg" : "image/png", .98).split(",")[1];
  }, format);
  const name = "synthetic-korean." + format;
  let buffer = Buffer.from(image, "base64");
  if (format === "pdf") {
    const pdf = await PDFDocument.create();
    // A 140 dpi raster scan. The PDF must preserve the same visual crop
    // without over-enlarging the strokes during cell recognition.
    const sheet = pdf.addPage([1200 * 72 / 140, 420 * 72 / 140]);
    sheet.drawImage(await pdf.embedJpg(buffer), { x: 0, y: 0, width: sheet.getWidth(), height: sheet.getHeight() });
    buffer = Buffer.from(await pdf.save());
  }
  await page.locator("#oi-receipt-file").setInputFiles({ name, mimeType: format === "pdf" ? "application/pdf" : "image/png", buffer });
  const first = row(page, 0);
  await page.locator("#si-open-cell-regions").click();
  const panel = editor(page);
  await setCoordinates(panel, [70, 8, 91, 16]);
  const surface = panel.locator(".rre-surface");
  await surface.scrollIntoViewIfNeeded();
  const bounds = await surface.boundingBox();
  if (!bounds) throw new Error("The original receipt preview is unavailable.");
  await page.mouse.move(bounds.x + bounds.width * .06, bounds.y + bounds.height * .20);
  await page.mouse.down();
  await page.mouse.move(bounds.x + bounds.width * .40, bounds.y + bounds.height * .46, { steps: 5 });
  await page.mouse.up();
  await expect(surface.locator(".rre-cell-selection .rre-caption")).toHaveText("1번 물품명");
  await readButton(page).click();
  const crop = await page.evaluate(() => (window as unknown as CellWindow).cellProbe.calls.at(-1)!.region);
  expect(crop.page).toBe(1);
  expect(crop.x).toBeCloseTo(.06, 2);
  expect(crop.y).toBeCloseTo(.20, 2);
  expect(crop.width).toBeCloseTo(.34, 2);
  expect(crop.height).toBeCloseTo(.26, 2);
  const candidate = panel.getByLabel("판독값 수정");
  await expect(candidate).toHaveValue(/^검\s*정\s*볼\s*펜$/u, { timeout: 35000 });
  await expect(nameIn(first)).toHaveValue(name + " 첫 품목");
  await panel.getByRole("button", { name: "표에 반영" }).click();
  await expect(nameIn(first)).toHaveValue(/^검\s*정\s*볼\s*펜$/u);
  await expect(quantityIn(first)).toHaveValue("2");

  await panel.getByRole("button", { name: "2번 물품명", exact: true }).click();
  await expect(regionFor(panel, "1번 물품명")).toHaveAttribute("data-active", "false");
  await setCoordinates(panel, [6, 60, 40, 81]);
  await readButton(page).click();
  const second = row(page, 1);
  await expect(candidate).toHaveValue(/^파\s*란\s*연\s*필$/u, { timeout: 35000 });
  await expect(nameIn(second)).toHaveValue(name + " 둘째 품목");
  await panel.getByRole("button", { name: "표에 반영" }).click();
  await expect(nameIn(second)).toHaveValue(/^파\s*란\s*연\s*필$/u);
  await expect(nameIn(first)).toHaveValue(/^검\s*정\s*볼\s*펜$/u);
  await expect(quantityIn(second)).toHaveValue("3");
  await expect.poll(() => page.workers().length).toBe(0);
});

test("the second PDF page yields the printed quantity without the adjacent number", async ({ page }) => {
  test.setTimeout(60000);
  await mount(page);
  await useLocalOcr(page);
  await page.locator("#oi-receipt-file").setInputFiles(await receiptPdf("printed-quantities.pdf"));
  const second = row(page, 1);
  await second.getByRole("button", { name: "2번 수량 스캔" }).click();
  await selectRegion(page, [74, 48, 92, 60]);
  await readButton(page).click();
  const panel = editor(page);
  await expect(panel.getByLabel("판독값 수정")).toHaveValue("7", { timeout: 35000 });
  await expect(quantityIn(second)).toHaveValue("3");
  await panel.getByRole("button", { name: "표에 반영" }).click();
  await expect(quantityIn(second)).toHaveValue("7");
  await expect(quantityIn(row(page, 0))).toHaveValue("2");
  await expect.poll(() => page.workers().length).toBe(0);
});
