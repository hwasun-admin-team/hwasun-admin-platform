import { expect, test, type Locator, type Page } from "@playwright/test";
import type { EvidenceWindow } from "../document-support/inventory-evidence-harness";
import { openInventoryEvidence, openReceiptCellScan } from "../document-support/open-inventory-evidence";

test.use({ hasTouch: true });

async function phoneReceipt(page: Page) {
  const jpeg = await page.evaluate(() => {
    const upright = document.createElement("canvas");
    upright.width = 960;
    upright.height = 1600;
    const ctx = upright.getContext("2d")!;
    ctx.fillStyle = "#65605e";
    ctx.fillRect(0, 0, 960, 1600);
    ctx.fillStyle = "white";
    ctx.fillRect(70, 50, 820, 1500);
    ctx.font = "36px Arial";
    function line(text: string, x: number, y: number) {
      ctx.fillStyle = "#131313";
      ctx.fillText(text, x, y);
    }
    line("SUPPLIER", 140, 290);
    line("ITEM", 140, 555);
    line("QTY", 640, 555);
    ctx.fillStyle = "#c2f2a4";
    ctx.fillRect(244, 615, 200, 65);
    line("ERASER", 260, 660);
    line("12", 650, 660);
    // A unique pale-blue swatch bounds the exact word a person will select.
    ctx.fillStyle = "#b5f2fd";
    ctx.fillRect(245, 922, 180, 66);
    line("PENCIL", 261, 966);
    line("35", 650, 966);
    // A visually distinct footer must never enter either stage-two image.
    ctx.fillStyle = "#fe90df";
    ctx.fillRect(130, 1260, 435, 70);
    line("SUBTOTAL", 150, 1310);
    const stored = document.createElement("canvas");
    stored.width = upright.height;
    stored.height = upright.width;
    const raw = stored.getContext("2d")!;
    raw.translate(0, stored.height);
    raw.rotate(-Math.PI / 2);
    raw.drawImage(upright, 0, 0);
    return stored.toDataURL("image/jpeg", .97).split(",")[1];
  });
  const bytes = Buffer.from(jpeg, "base64");
  // Camera orientation 6: landscape JPEG storage, portrait visible page.
  const exif = Buffer.from("ffe100224578696600004d4d002a00000008000101120003000000010006000000000000", "hex");
  return { name: "portrait-receipt.jpg", mimeType: "image/jpeg", buffer: Buffer.concat([bytes.subarray(0, 2), exif, bytes.subarray(2)]) };
}

type Area = { x: number; y: number; width: number; height: number };

async function landmarks(canvas: Locator, swatch: "blue" | "green" = "blue") {
  return canvas.evaluate((element, swatch) => {
    const image = element as HTMLCanvasElement;
    const { data } = image.getContext("2d")!.getImageData(0, 0, image.width, image.height);
    let left = image.width, top = image.height, right = -1, bottom = -1;
    let footer = 0;
    for (let i = 0; i < data.length; i += 4) {
      const [r, g, b] = [data[i], data[i + 1], data[i + 2]];
      if (r > 230 && g < 175 && b > 195) footer++;
      const match = swatch === "blue" ? r > 155 && r < 205 && g > 222 && b > 231
        : r > 177 && r < 211 && g > 225 && b > 142 && b < 182;
      if (match) {
        const x = i / 4 % image.width, y = Math.floor(i / 4 / image.width);
        left = Math.min(left, x); top = Math.min(top, y);
        right = Math.max(right, x); bottom = Math.max(bottom, y);
      }
    }
    if (right <= left || bottom <= top) throw new Error("품명에 표시한 색상을 찾을 수 없습니다.");
    return { footer, area: { x: left / image.width, y: top / image.height,
      width: (right - left + 1) / image.width, height: (bottom - top + 1) / image.height } };
  }, swatch);
}

async function dragImageArea(page: Page, editor: Locator, area: Area) {
  const view = editor.locator(".rre-view");
  const mobile = test.info().project.name === "mobile";
  if (mobile && await view.getAttribute("data-enlarged") === "true") {
    const toggle = editor.getByRole("button", { name: "터치로 영역 그리기" });
    if (await toggle.getAttribute("aria-pressed") !== "true") await toggle.click();
  }
  await view.scrollIntoViewIfNeeded();
  const points = await view.evaluate((node, selected) => {
    const canvas = node.querySelector("canvas")!;
    const bounds = canvas.getBoundingClientRect();
    const windowBounds = node.getBoundingClientRect();
    node.scrollLeft += bounds.left + (selected.x + selected.width / 2) * bounds.width - windowBounds.left - node.clientWidth / 2;
    node.scrollTop += bounds.top + (selected.y + selected.height / 2) * bounds.height - windowBounds.top - node.clientHeight / 2;
    const visible = canvas.getBoundingClientRect();
    return {
      x: visible.left + selected.x * visible.width, y: visible.top + selected.y * visible.height,
      right: visible.left + (selected.x + selected.width) * visible.width,
      bottom: visible.top + (selected.y + selected.height) * visible.height,
      scrollTop: node.scrollTop,
    };
  }, area);
  if (mobile) {
    const session = await page.context().newCDPSession(page);
    try {
      await session.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x: points.x, y: points.y }] });
      await session.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [{ x: points.right, y: points.bottom }] });
      await session.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
    } finally { await session.detach(); }
  } else {
    await page.mouse.move(points.x, points.y);
    await page.mouse.down();
    await page.mouse.move(points.right, points.bottom, { steps: 7 });
    await page.mouse.up();
  }
  return points.scrollTop;
}

test("a portrait phone receipt keeps the selected table, visible word, OCR and applied cell aligned after zoom and scroll", async ({ page }) => {
  test.setTimeout(90000);
  await openInventoryEvidence(page);
  await page.evaluate(async () => {
    const { parseInventoryReceiptSheet } = await import("/src/inventory-receipt.ts" as string);
    const { BrowserReceiptOCR } = await import("/src/receipt-ocr.ts" as string);
    const options = (window as unknown as EvidenceWindow).evidenceHarness.workspace.options;
    options.readEvidence = async () => parseInventoryReceiptSheet(
      "물품명\t수량\t단가\t취득일\t거래처\n첫째 품목\t12\t100\t2031-04-09\t문구점\n검수할 품목\t35\t250\t2031-04-09\t문구점");
    const reader = new BrowserReceiptOCR();
    options.readEvidenceCell = (...args) => reader.recognizeCellRegion(...args);
  });
  await page.locator("#oi-receipt-file").setInputFiles(await phoneReceipt(page));
  const reviewRow = page.locator(".si-receipt-line").nth(1);
  await openReceiptCellScan(reviewRow, "2번 물품명");
  const table = page.getByRole("region", { name: "표 범위 지정", exact: true });
  const firstImage = table.locator(".rre-view canvas");
  await expect(firstImage).toBeVisible();
  const fullPage = await landmarks(firstImage);
  expect(fullPage.footer).toBeGreaterThan(100);
  expect(fullPage.area.y).toBeCloseTo(922 / 1600, 2);
  await dragImageArea(page, table, { x: .12, y: .31, width: .67, height: .40 });
  await table.getByRole("button", { name: "표 범위 확정", exact: true }).click();
  const cell = page.getByRole("region", { name: "표 셀 원본 스캔" });
  const read = cell.getByRole("button", { name: "선택 영역 글자 읽기" });
  await cell.getByRole("button", { name: "원본 확대" }).click();
  const cellImage = cell.locator(".rre-view canvas");
  const target = await landmarks(cellImage);
  const scroll = await dragImageArea(page, cell, target.area);
  expect(scroll).toBeGreaterThan(0);
  const candidate = cell.getByLabel("판독값 수정");
  const excerpt = cell.getByRole("figure", { name: "1쪽에서 선택한 원본 영역" }).locator("canvas");
  await expect(excerpt).toBeVisible();
  const selected = await landmarks(excerpt);
  expect(selected.footer).toBe(0);
  expect(selected.area.width).toBeGreaterThan(.94);
  expect(selected.area.height).toBeGreaterThan(.94);
  const beforeRead = await excerpt.evaluate(element => (element as HTMLCanvasElement).toDataURL());
  await read.click();
  await expect(candidate).toHaveValue("PENCIL", { timeout: 40000 });
  expect(await excerpt.evaluate(element => (element as HTMLCanvasElement).toDataURL())).toBe(beforeRead);

  // Correct the box in the same row before accepting. Both review pixels and
  // the subsequent OCR must now use the upper name, even after scrolling back.
  const secondWord = await landmarks(cellImage, "green");
  await dragImageArea(page, cell, secondWord.area);
  await expect(candidate).toHaveCount(0);
  await expect(cell.getByRole("button", { name: "표에 반영", exact: true })).toHaveCount(0);
  await expect.poll(async () => (await landmarks(excerpt, "green")).area.height).toBeGreaterThan(.94);
  await read.click();
  await expect(candidate).toHaveValue("ERASER", { timeout: 40000 });
  await cell.getByRole("button", { name: "표에 반영", exact: true }).click();
  await expect(reviewRow.getByRole("textbox", { name: "물품명", exact: true })).toHaveValue("ERASER");
  await expect(page.locator(".si-receipt-line").first().getByRole("textbox", { name: "물품명", exact: true })).toHaveValue("첫째 품목");
  expect(target.footer, "셀 선택 화면 자체도 확정한 표 범위에 한정합니다.").toBe(0);
});
