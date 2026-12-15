import { expect, test, type Page } from "@playwright/test";
import type { EvidenceWindow } from "../document-support/inventory-evidence-harness";
import { downloadedBytes } from "../document-support/files";
import { goToReceiptConfirmation, openInventoryEvidence, openReceiptCellScan, openReceiptWarning, showOriginalComparison, useEntireReceiptPage } from "../document-support/open-inventory-evidence";

type Product = { name: string; price: number; quantity: number; code?: string; spec?: string };
type Receipt = { kind: "restaurant" | "retail"; filename: string; products: Product[]; discount?: number };
type PhotoWindow = EvidenceWindow & { printedReceiptText: string };

const restaurant: Receipt = {
  kind: "restaurant", filename: "합성-식사.jpg", discount: 300,
  products: [
    { name: "비빔밥", price: 8500, quantity: 4 }, { name: "김치찌개", price: 7500, quantity: 3 },
    { name: "된장국", price: 4000, quantity: 2 }, { name: "생수", price: 1000, quantity: 5 },
  ],
};
const packs: Receipt = {
  kind: "retail", filename: "합성-포장용품.jpg",
  products: [
    { name: "커피믹스", spec: "280개", code: "8851234500017", price: 4200, quantity: 3 },
    { name: "위생봉투", spec: "20장(x5)", code: "8851234500024", price: 3600, quantity: 4 },
  ],
};
const singlePack: Receipt = {
  ...packs, filename: "합성-포장용품-한묶음.jpg",
  products: [{ ...packs.products[0], quantity: 1 }, packs.products[1]],
};
const office: Receipt = {
  kind: "retail", filename: "합성-문구.jpg",
  products: ["색연필", "검정 볼펜", "파란 연필", "스케치북", "사인펜", "필통", "종이컵", "색종이", "수첩", "지우개", "형광펜", "메모지", "붓", "가위", "테이프", "연습장"].map((name, index) => ({
    name, code: index >= 13 ? "03" : String(8851234500100 + index), price: 1200 + index * 100, quantity: 2 + index % 3,
  })),
};

async function mountReader(page: Page) {
  await openInventoryEvidence(page);
  await page.evaluate(async () => {
    const { BrowserReceiptOCR } = await import("/src/receipt-ocr.ts" as string);
    const { createInventoryEvidenceReader, createInventoryRegionReader } = await import("/src/inventory-evidence-reader.ts" as string);
    const ocr = new BrowserReceiptOCR();
    const h = (window as unknown as PhotoWindow).evidenceHarness;
    const read = createInventoryEvidenceReader({
      recognize: async (...args: Parameters<typeof ocr.recognize>) => {
        const result = await ocr.recognize(...args);
        (window as unknown as PhotoWindow).printedReceiptText = result.rawText;
        return result;
      },
    });
    h.workspace.options.readEvidence = async (file, progress, signal) => {
      const preview = await read(file, progress, signal);
      h.previews.push(preview);
      return preview;
    };
    h.workspace.options.readEvidenceRegion = createInventoryRegionReader(ocr);
    h.workspace.options.readEvidenceCell = (file, region, progress, signal) => ocr.recognizeCellRegion(file, region, progress, signal);
  });
}

async function thermalPhoto(page: Page, receipt: Receipt) {
  const photo = await page.evaluate(async receipt => {
    const face = await new FontFace("ReceiptPrintFixture", "url(/vendor/rhwp/rhwp-studio/public/fonts/NotoSansKR-Regular.woff2)").load();
    (document.fonts as FontFaceSet & { add(font: FontFace): void }).add(face);
    const restaurant = receipt.kind === "restaurant";
    const width = restaurant ? 1370 : 1100, step = restaurant ? 80 : 126;
    const start = 550, height = Math.max(1500, start + receipt.products.length * step + 425);
    const canvas = document.createElement("canvas");
    canvas.width = width; canvas.height = height;
    const c = canvas.getContext("2d")!;
    c.fillStyle = "#6d706d";
    c.fillRect(0, 0, width, height);
    c.fillStyle = "#fffef9";
    c.fillRect(45, 24, 1010, height - 48);
    function print(value: string, x: number, y: number, size = 37) {
      c.fillStyle = "#151515"; c.font = size + "px ReceiptPrintFixture"; c.fillText(value, x, y);
    }
    const won = (value: number) => value.toLocaleString("en-US");
    print("영수증", 390, 121, 50);
    print("거래일자  2031-04-09", 100, 220);
    print("거래처  예시 매장", 100, 288);
    if (restaurant) {
      print("상품명", 100, 445); print("단가", 570, 445); print("수량", 757, 445);
    } else {
      print("번호 코드 품명 및 규격", 100, 445, 32); print("수량", 560, 445); print("단가", 714, 445);
    }
    print("금액", 890, 445);
    c.strokeStyle = "#bbb"; c.beginPath(); c.moveTo(95, 470); c.lineTo(1010, 470); c.stroke();
    let total = 0;
    const boxes: { name: number[]; spec: number[] }[] = [];
    function bounds(left: number, y: number, textWidth: number) {
      return [(left - 4) * 100 / width, (y - 44) * 100 / height,
        (left + textWidth + 4) * 100 / width, (y + 10) * 100 / height].map(n => Math.round(n * 10) / 10);
    }
    receipt.products.forEach((item, index) => {
      const y = start + index * step;
      const prefix = restaurant ? "" : String(index + 1).padStart(2, "0") + "   ";
      print(prefix + item.name + (item.spec ? "  " + item.spec : ""), 100, y);
      boxes.push({
        name: bounds(100 + c.measureText(prefix).width, y, c.measureText(item.name).width),
        spec: bounds(100 + c.measureText(prefix + item.name + "  ").width, y, c.measureText(item.spec || "").width),
      });
      const numbersY = restaurant ? y : y + 53;
      if (restaurant) {
        print(won(item.price), 570, numbersY); print(String(item.quantity), 769, numbersY);
      } else {
        print((receipt.products.length === 2 ? "* " : "") + item.code, 100, numbersY, 30);
        print(String(item.quantity), 575, numbersY); print(won(item.price), 714, numbersY);
      }
      print(won(item.price * item.quantity), 890, numbersY);
      total += item.price * item.quantity;
    });
    let y = start + receipt.products.length * step + 25;
    print("상품합계", 100, y); print(won(total), 815, y); y += 64;
    if (receipt.discount) {
      print("D/C", 100, y); print("-" + won(receipt.discount), 815, y); y += 64;
      print("할인금액", 100, y); print("-" + won(receipt.discount), 815, y); y += 64;
    }
    print("결제금액", 100, y); print(won(total - (receipt.discount || 0)), 815, y);
    if (restaurant) {
      // Only the left edge of the neighbouring copy is inside the camera frame.
      c.drawImage(canvas, 45, 24, 245, height - 94, 1125, 70, 245, height - 94);
    }
    return {
      bytes: canvas.toDataURL("image/jpeg", .93).split(",")[1],
      boxes,
    };
  }, receipt);
  return { file: { name: receipt.filename, mimeType: "image/jpeg", buffer: Buffer.from(photo.bytes, "base64") }, boxes: photo.boxes };
}

async function readCell(page: Page, index: number, label: string, bounds: number[]) {
  await openReceiptCellScan(page.locator(".si-receipt-line").nth(index), (index + 1) + "번 " + label);
  if (await page.getByRole("region", { name: "표 범위 지정", exact: true }).count()) await useEntireReceiptPage(page);
  const panel = page.getByRole("region", { name: "표 셀 원본 스캔" });
  await expect(panel.locator(".rre-surface canvas")).toBeVisible({ timeout: 20000 });
  const coordinates = panel.locator(".rre-coordinates");
  if (await coordinates.getAttribute("open") === null) await coordinates.locator("summary").click();
  await coordinates.getByRole("spinbutton", { name: "오른쪽" }).fill("100");
  await coordinates.getByRole("spinbutton", { name: "아래쪽" }).fill("100");
  for (const [i, name] of ["왼쪽", "위쪽", "오른쪽", "아래쪽"].entries()) {
    await coordinates.getByRole("spinbutton", { name }).fill(String(bounds[i]));
  }
  await panel.getByRole("button", { name: "선택 영역 글자 읽기" }).click();
  await expect(panel.getByLabel("판독값 수정")).toBeVisible({ timeout: 30000 });
  return panel;
}

async function verifyPackReceipt(page: Page, quantity: number) {
  const name = "커피믹스 280개입";
  const draft = page.locator(".si-receipt-line").first();
  await expect(draft.getByRole("textbox", { name: "물품명", exact: true })).toHaveValue(name);
  await expect(draft.getByRole("spinbutton", { name: "수량", exact: true })).toHaveValue(String(quantity));

  // The grouped amount may have been read twice from its printed cell.
  // Accept only the exact original amounts, separately from the stock check.
  const recheck = page.getByRole("region", { name: "3차 원본 대조", exact: true });
  await showOriginalComparison(page);
  for (const [index, total] of [quantity * 4200, 4 * 3600].entries()) {
    if (await recheck.locator(".si-ocr-pair strong").filter({ hasText: new RegExp("^" + (index + 1) + "행 금액") }).isVisible()) {
      await expect(page.getByRole("button", { name: "입고 확정 단계로" })).toBeDisabled();
      await recheck.getByRole("button", { name: new RegExp("^" + total + " 확인") }).click();
    }
  }

  // Use the real download implemented by the workspace instead of the fixture's label callback.
  await page.evaluate(() => { delete (window as unknown as PhotoWindow).evidenceHarness.workspace.options.downloadLabels; });
  await goToReceiptConfirmation(page);
  await expect(page.locator("#oi-purchase-confirm")).toBeDisabled();
  for (const row of [1, 2]) {
    const units = page.getByRole("group", { name: row + "행 실제 단위 선택", exact: true });
    await units.getByRole("button", { name: "개", exact: true }).click();
    if (row === 1) await expect(page.locator("#oi-purchase-confirm")).toBeDisabled();
  }
  await page.locator("#oi-purchase-confirm").check();
  await page.locator("#si-receive-product-option").check();
  const register = page.getByRole("button", { name: "등록 · QR 라벨 받기" });
  await expect(register).toBeEnabled();
  const [download] = await Promise.all([page.waitForEvent("download", { timeout: 30000 }), register.click()]);
  const bytes = await downloadedBytes(download);
  const { getDocument } = await import("pdfjs-dist/legacy/build/pdf.mjs");
  const task = getDocument({ data: new Uint8Array(bytes), useSystemFonts: false, disableFontFace: true });
  try {
    const pdf = await task.promise;
    expect(pdf.numPages).toBe(2);
    for (const [index, quantityText] of [quantity + "개확정입고수량", "확정입고수량" + quantity + "개"].entries()) {
      const sheet = await pdf.getPage(index + 1);
      const { items } = await sheet.getTextContent();
      const text = items.map(item => "str" in item ? item.str : "").join("").replace(/\s/gu, "");
      expect(text).toContain("커피믹스280개입");
      expect(text).toContain(quantityText);
    }
  } finally {
    await task.destroy();
  }
  const recorded = await page.evaluate(() => {
    const { calls, uploads } = (window as unknown as PhotoWindow).evidenceHarness;
    return { commands: calls.map(call => call.command), uploads: uploads.length };
  });
  expect(recorded.commands).toHaveLength(1);
  expect(recorded.uploads).toBe(1);
  expect(recorded.commands[0]).toMatchObject({ type: "receive", lines: [
    { item: { name, spec: "280개" }, quantity, unitPrice: 4200 },
    { quantity: 4, unitPrice: 3600 },
  ] });
  const labels = page.locator("#si-panel-items");
  const row = labels.getByRole("row").filter({ has: page.getByRole("checkbox", { name: name + " 라벨 선택" }) });
  await expect(row.getByRole("checkbox")).toBeChecked();
  await expect(row.locator('[data-sheet-column="quantity"]')).toContainText(new RegExp("^" + quantity + "\\s*개", "u"));
  await page.locator("#si-tab-stock").click();
  const stock = page.locator("tbody.si-stock-row").filter({ has: page.getByText(name, { exact: true }) });
  await expect(stock.locator('[data-sheet-column="quantity"]')).toContainText(new RegExp("^" + quantity + "\\s*개", "u"));
}

for (const receipt of [restaurant, packs, singlePack, office]) {
  const packaged = receipt === packs || receipt === singlePack;
  test(`full receipt photo review and ${packaged ? "packaged-stock registration" : "read-only correction"} · ${receipt.filename}`, async ({ page }) => {
    test.setTimeout(150000);
    await mountReader(page);
    const { file, boxes } = await thermalPhoto(page, receipt);
    await page.locator("#oi-receipt-file").setInputFiles(file);
    await expect.poll(() => page.evaluate(() => {
      const doc = (window as unknown as PhotoWindow).evidenceHarness.workspace.ui.documents[0];
      return doc?.status;
    }), { timeout: 125000 }).toMatch(/^(?:ready|error)$/);
    const scan = await page.evaluate(() => {
      const host = window as unknown as PhotoWindow, h = host.evidenceHarness;
      return { preview: h.previews[0], text: host.printedReceiptText, commands: h.calls.length, uploads: h.uploads.length };
    });
    expect(scan.commands).toBe(0);
    expect(scan.uploads).toBe(0);
    const expected = receipt.products.map(p => [p.quantity, p.price, p.quantity * p.price]);
    const proposed = scan.preview?.lines ?? [];
    expect(proposed, scan.text).toHaveLength(receipt.products.length);
    expect(proposed.map(p => [p.quantity, p.unitPrice]), scan.text).toEqual(expected.map(([quantity, price]) => [quantity, price]));
    for (const [index, line] of proposed.entries()) {
      if (receipt === office && index >= 13 && line.evidence?.lineAmount === null) {
        expect(line.evidence.unconfirmedFields).toContain("lineAmount");
        expect(line.evidence.source.printedNumber).toBe(String(index + 1));
      } else {
        expect(line.evidence?.lineAmount, scan.text).toBe(expected[index][2]);
      }
    }
    if (receipt === packs) {
      expect(scan.preview?.lines[1].name.replace(/\s|×/gu, match => match === "×" ? "x" : "")).toBe("위생봉투20장(x5)");
      expect(scan.preview?.lines[1].evidence?.warnings).toEqual(expect.arrayContaining([expect.stringContaining("품명 글자 확인 필요")]));
    }
    if (receipt === office) {
      expect(scan.preview?.lines[1].name).toBe("검정 볼펜");
      // The isolated copy is still reviewable if the short title cannot be read.
      const shortTitle = scan.preview!.lines[12];
      expect(shortTitle.name === "붓" || shortTitle.name === "").toBe(true);
      if (!shortTitle.name) {
        expect(shortTitle.evidence?.unconfirmedFields).toContain("name");
        expect(scan.preview!.ocrReview?.join(" ")).toContain("이름");
      }
      expect(shortTitle.evidence?.productCode).toBe(receipt.products[12].code);
    }
    const total = expected.reduce((sum, line) => sum + line[2], 0);
    let evidence = scan.preview!.evidence;
    if (receipt === restaurant) {
      // The camera also sees a fragment of a second copy. Let the operator isolate
      // the full receipt rather than inferring a payment from the line total.
      if (evidence?.reconciliation === "matched") expect(evidence.documentAmount).toBe(total - receipt.discount!);
      else expect(evidence?.documentAmount).toBeNull();
      await page.locator("#si-read-table").click();
      const selection = page.getByRole("region", { name: "품목 영역 선택", exact: true });
      await expect(selection.locator(".rre-surface canvas")).toBeVisible({ timeout: 20000 });
      const coords = selection.locator(".rre-coordinates");
      await coords.locator("summary").click();
      for (const [edge, value] of [["왼쪽", "4"], ["위쪽", "3"], ["오른쪽", "76"], ["아래쪽", "97"]]) {
        await coords.getByRole("spinbutton", { name: edge }).fill(value);
      }
      await selection.getByRole("button", { name: "선택 영역 다시 읽기" }).click();
      const result = page.locator("#si-region-result");
      await expect(result.getByRole("heading")).toContainText("4행", { timeout: 90000 });
      const displayedTotals = result.getByLabel("선택 영역 원문 금액");
      await expect(displayedTotals).toContainText("할인 300원");
      await expect(displayedTotals).toContainText("결제 합계 69,200원");
      const region = await page.evaluate(() => (window as unknown as PhotoWindow).evidenceHarness.workspace.ui.documents[0].regionResult!.preview);
      expect(region.lines.map(p => [p.quantity, p.unitPrice, p.evidence?.lineAmount])).toEqual(expected);
      evidence = region.evidence;
      await result.locator("#si-region-replace").click();
    }
    const hasUnreadAmounts = receipt === office && proposed.some(line => line.evidence?.lineAmount === null);
    expect(evidence, scan.text).toMatchObject({
      itemAmount: hasUnreadAmounts ? null : total,
      documentAmount: total - (receipt.discount || 0),
      reconciliation: hasUnreadAmounts ? "unavailable" : "matched",
    });
    if (receipt.discount) expect(evidence?.discountAmount).toBe(receipt.discount);
    if (receipt === office) {
      expect(scan.preview!.lines.slice(-3).map(line => line.evidence?.productCode)).toEqual(["03", "03", "03"]);
      expect(new Set(scan.preview!.lines.slice(-3).map(line => line.name)).size).toBe(3);
    }
    const rows = page.locator(".si-receipt-line");
    await expect(rows).toHaveCount(receipt.products.length);
    const index = receipt === restaurant ? 0 : packaged ? 1 : 12;
    const item = receipt.products[index];
    const name = rows.nth(index).getByRole("textbox", { name: "물품명", exact: true });
    await expect(rows.nth(index).getByRole("spinbutton", { name: "수량", exact: true })).toHaveValue(String(item.quantity));
    if (receipt === restaurant) await name.fill("원본 대조 전");
    const before = await name.inputValue();
    const spec = rows.nth(index).getByRole("textbox", { name: "규격(선택)", exact: true });
    const initialSpec = await spec.inputValue();
    if (!before) {
      await expect(page.getByRole("button", { name: "입고 확정 단계로" })).toBeDisabled();
      await expect(page.getByRole("button", { name: "등록 · QR 라벨 받기" })).toHaveCount(0);
    }
    const panel = await readCell(page, index, "물품명", boxes[index].name);
    const candidate = panel.getByLabel("판독값 수정");
    if (receipt === restaurant) await expect(candidate).toHaveValue(/^비\s*빔\s*밥$/u);
    else {
      await expect(candidate).not.toHaveValue(/\d{2,}|[,₩]/u);
      // A reviewer may transcribe the visible word when a short thermal label is uncertain.
      if ((await candidate.inputValue()).replace(/\s+/gu, "") !== item.name.replace(/\s+/gu, "")) await candidate.fill(item.name);
    }
    await expect(name).toHaveValue(before);
    await panel.getByRole("button", { name: "표에 반영", exact: true }).click();
    if (packaged) expect(initialSpec.replace(/×/gu, "x")).toBe(item.spec);
    const expectedTitle = packaged ? item.name + " " + initialSpec : item.name;
    expect((await name.inputValue()).replace(/\s+/gu, "")).toBe(expectedTitle.replace(/\s+/gu, ""));
    await expect(spec).toHaveValue(initialSpec);
    await expect(rows.nth(index).getByRole("spinbutton", { name: "수량", exact: true })).toHaveValue(String(item.quantity));
    if (packaged) {
      expect(scan.preview!.lines[0], scan.text).toMatchObject({ name: "커피믹스 280개입", spec: "280개", quantity: receipt.products[0].quantity });
      const specPanel = await readCell(page, index, "규격", boxes[index].spec);
      await specPanel.getByLabel("판독값 수정").fill(item.spec!);
      await specPanel.getByRole("button", { name: "표에 반영", exact: true }).click();
      await expect(name).toHaveValue(item.name + " " + item.spec);
      await expect(rows.nth(index).getByRole("textbox", { name: "규격(선택)" })).toHaveValue(item.spec!);
      await expect(rows.nth(index).getByRole("spinbutton", { name: "수량", exact: true })).toHaveValue("4");
      await specPanel.getByRole("button", { name: "셀 스캔 닫기" }).click();
    }
    const writes = await page.evaluate(() => {
      const { calls, uploads } = (window as unknown as PhotoWindow).evidenceHarness;
      return { commands: calls.length, uploads: uploads.length };
    });
    expect(writes).toEqual({ commands: 0, uploads: 0 });
    if (packaged) await verifyPackReceipt(page, receipt.products[0].quantity);
  });
}

test("a misread initial and a run of symbols never silently shift the adjacent till rows", async ({ page }) => {
  test.setTimeout(125000);
  await mountReader(page);
  const labels = ["끈", "천", "젓", "귤", "돌", "잣", "솔", "쌈", "국", "면", "북", "닭", "햄", "틀", "상", "줄"];
  const products = office.products.map((item, index) => ({ ...item, name: labels[index], code: String(8851234500100 + index) }));
  const { file } = await thermalPhoto(page, { ...office, filename: "합성-한글자.jpg", products });
  await page.locator("#oi-receipt-file").setInputFiles(file);
  await expect.poll(() => page.evaluate(() => (window as unknown as PhotoWindow).evidenceHarness.previews.length),
    { timeout: 105000 }).toBe(1);
  const scan = await page.evaluate(() => {
    const { previews, calls, uploads } = (window as unknown as PhotoWindow).evidenceHarness;
    return { lines: previews[0].lines, commands: calls.length, uploads: uploads.length };
  });
  expect([scan.commands, scan.uploads]).toEqual([0, 0]);
  expect(scan.lines).toHaveLength(products.length);
  for (const [i, line] of scan.lines.entries()) {
    const item = products[i];
    // A placeholder with no readable letter must not use up a later crop's attempt.
    if ([11, 12, 13, 14].includes(i)) expect(line.name).toBe(item.name);
    expect([line.evidence?.productCode, line.quantity, line.unitPrice]).toEqual([item.code, item.quantity, item.price]);
    const ordinal = line.evidence?.source.printedNumber;
    // A damaged final title lacks a following anchor. Its code and figures still stand alone.
    if (i < products.length - 1 || ordinal) expect(ordinal).toBe(String(i + 1).padStart(2, "0"));
    if (line.name === item.name) continue;
    expect(line.name).not.toMatch(/^[A-Za-z]$/u);
    if (ordinal) {
      expect(line.cellSources?.name?.region.page).toBe(1);
      expect(line.cellSources?.name?.weak).toBe(true);
    }
    if (!line.name) expect(line.evidence?.unconfirmedFields).toContain("name");
  }
});

test("keeps mixed store codes separate from names and quantities on the first local photo reading", async ({ page }) => {
  test.setTimeout(125000);
  await mountReader(page);
  const products = [
    { name: "3M WP-5700 펜", code: "PEN-X510", price: 2500, quantity: 3 },
    { name: "A4 복사용지", spec: "500매", code: "A4-75G-B", price: 4500, quantity: 2 },
    { name: "라벨 테이프", code: "TAPE24Y", price: 3900, quantity: 4 },
  ];
  const { file } = await thermalPhoto(page, { kind: "retail", filename: "합성-혼합코드.jpg", products });
  await page.locator("#oi-receipt-file").setInputFiles(file);
  await expect.poll(() => page.evaluate(() => (window as unknown as PhotoWindow).evidenceHarness.previews.length),
    { timeout: 105000 }).toBe(1);
  const scan = await page.evaluate(() => {
    const host = window as unknown as PhotoWindow;
    const { previews, calls, uploads } = host.evidenceHarness;
    return { first: previews[0], text: host.printedReceiptText, commands: calls.length, uploads: uploads.length };
  });
  expect([scan.commands, scan.uploads]).toEqual([0, 0]);
  expect(scan.first.evidence?.documentAmount).toBe(32100);
  expect(scan.first.lines.map(line => [line.evidence?.productCode, line.quantity, line.unitPrice, line.evidence?.lineAmount]))
    .toEqual(products.map(item => [item.code, item.quantity, item.price, item.quantity * item.price]));
  const first = scan.first.lines[0];
  if (!first.name) {
    expect(first.evidence?.unconfirmedFields).toContain("name");
    expect(first.raw).not.toMatch(/WP[\s-]*5700/iu);
    const printed = scan.text.split(/\r?\n/u).find(line => /3\s*M\s*WP[\s\u2010-\u2015-]*5700/iu.test(line));
    expect(printed, scan.text).toBeDefined();
    expect(printed).not.toContain(products[0].code);
  } else {
    expect(first.name).toContain("3M WP-5700");
  }
  if (first.name.replace(/\s/gu, "") !== "3MWP-5700펜") {
    expect(first.evidence?.warnings).toEqual(expect.arrayContaining([expect.stringContaining("품명 글자 확인 필요")]));
  }
  expect(scan.first.lines[2].name.replace(/\s/gu, "")).toBe("라벨테이프");
  const second = scan.first.lines[1];
  if (!second.name) expect(second.evidence?.unconfirmedFields).toContain("name");
  if (second.name.replace(/\s/gu, "") !== "A4복사용지500매") {
    expect(second.evidence?.warnings).toEqual(expect.arrayContaining([expect.stringContaining("품명 글자 확인 필요")]));
  }
  for (const line of scan.first.lines) expect(line.name).not.toContain(line.evidence!.productCode!);
});

for (const angle of [3.5, -4]) {
  test("deskews faint receipt rows and links their original pixels at " + angle + " degrees", async ({ page }) => {
    test.setTimeout(75000);
    await mountReader(page);
    const products = angle > 0 ? ["볼펜", "노트", "색종이"] : ["물감", "연필", "지우개"];
    const bytes = await page.evaluate(async ({ products, angle }) => {
      const font = await new FontFace("RotatedReceipt", "url(/vendor/rhwp/rhwp-studio/public/fonts/NotoSansKR-Regular.woff2)").load();
      (document.fonts as FontFaceSet & { add(f: FontFace): void }).add(font);
      const sheet = document.createElement("canvas");
      sheet.width = 1350; sheet.height = 820;
      const ctx = sheet.getContext("2d")!;
      ctx.fillStyle = "white"; ctx.fillRect(0, 0, sheet.width, sheet.height);
      ctx.fillStyle = "#888"; ctx.font = "43px RotatedReceipt";
      ["거래명세서", "상호: 검수문구", "2026-11-18"].forEach((s, i) => ctx.fillText(s, 70, 75 + i * 70));
      const rows = [["품명", "수량", "단가", "금액"], [products[0], "3", "1200", "3600"],
        [products[1], "2", "2500", "5000"], [products[2], "4", "800", "3200"]];
      rows.forEach((row, i) => row.forEach((s, j) => ctx.fillText(s, [70, 580, 790, 1040][j], 305 + i * 95)));
      ctx.fillText("합계 11800", 710, 720);
      const image = document.createElement("canvas");
      image.width = 675; image.height = 410;
      const c = image.getContext("2d")!;
      c.fillStyle = "white"; c.fillRect(0, 0, 675, 410);
      c.translate(337.5, 205); c.rotate(angle * Math.PI / 180); c.drawImage(sheet, -337.5, -205, 675, 410);
      const blob = await new Promise<Blob>(r => image.toBlob(b => r(b!), "image/jpeg", .7));
      return Array.from(new Uint8Array(await blob.arrayBuffer()));
    }, { products, angle });
    await page.locator("#oi-receipt-file").setInputFiles({ name: "합성-회전.jpg", mimeType: "image/jpeg", buffer: Buffer.from(bytes) });
    const next = page.getByRole("button", { name: "입고 확정 단계로" });
    await expect(page.getByRole("button", { name: /^\d+행 원본 확인$/u })).toHaveCount(3, { timeout: 60000 });
    await expect(page.locator('[id^="si-not-printed-"]')).toHaveCount(0);
    const read = await page.evaluate(() => (window as unknown as PhotoWindow).evidenceHarness.previews[0].lines);
    expect(read.map(l => [l.name, l.quantity, l.unitPrice])).toEqual([[products[0], 3, 1200], [products[1], 2, 2500], [products[2], 4, 800]]);
    const radians = angle * Math.PI / 180;
    // The first word and the last printed amount belong to the same rotated row.
    for (const [index, line] of read.entries()) {
      const rect = line.evidence!.source.region!;
      const center = 383 + index * 95 - 410;
      const previous = (410 + (center - 95) * Math.cos(radians)) / 820;
      const following = (410 + (center + 95) * Math.cos(radians)) / 820;
      expect(rect.y).toBeGreaterThan(previous);
      expect(rect.y + rect.height).toBeLessThan(following);
      for (const x of [94, 1066]) {
        const dx = x - 675, dy = 383 + index * 95 - 410;
        const origX = (675 + dx * Math.cos(radians) - dy * Math.sin(radians)) / 1350;
        const origY = (410 + dx * Math.sin(radians) + dy * Math.cos(radians)) / 820;
        expect(origX).toBeGreaterThan(rect.x); expect(origX).toBeLessThan(rect.x + rect.width);
        expect(origY).toBeGreaterThan(rect.y); expect(origY).toBeLessThan(rect.y + rect.height);
      }
    }
    const bulk = page.getByRole("checkbox", { name: /원본에 규격 열 없음/ });
    await expect(next).toBeDisabled();
    await bulk.check();
    await showOriginalComparison(page);
    const heading = page.getByRole("button", { name: /원문에서 .*열 제목 확인/ });
    if (await heading.isVisible()) {
      await expect(next).toBeDisabled();
      await expect(heading).toContainText(/단가|수량|금액|품명/);
      await heading.click();
    }
    await expect(next).toBeEnabled();
    const first = page.getByRole("checkbox", { name: /1행.*원본에도 규격 미기재/ });
    await bulk.uncheck();
    await expect(next).toBeDisabled();
    await openReceiptWarning(page, 1);
    await first.click();
    await expect(page.getByRole("button", { name: "1행 원본 확인" })).toHaveCount(0);
    await expect(next).toBeDisabled();
    await expect(bulk).toHaveJSProperty("indeterminate", true);
    await page.getByLabel("규격(선택)", { exact: true }).first().fill("1상자");
    await bulk.check();
    await expect(first).toHaveCount(0); await expect(next).toBeEnabled();
    expect(await page.evaluate(() => (window as unknown as PhotoWindow).evidenceHarness.calls.length)).toBe(0);
  });
}
