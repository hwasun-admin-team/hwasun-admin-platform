import { expect, test } from "@playwright/test";
import { PDFDocument } from "pdf-lib";

test("receipt photo PDF honors phone orientation and uploaded PDFs keep their original pages and bytes", async ({ page }) => {
  const original = await PDFDocument.create();
  original.addPage([300, 420]);
  original.addPage([420, 300]);
  const bytes = Array.from(await original.save());
  await page.goto("/");
  const result = await page.evaluate(async originalBytes => {
    const { receiptScanPdf } = await import("/src/receipt-scan-pdf.ts" as string);
    const file = new File([new Uint8Array(originalBytes)], "원본.pdf", { type: "application/pdf" });
    const pdf = await receiptScanPdf(file);

    const canvas = document.createElement("canvas");
    canvas.width = 120;
    canvas.height = 60;
    const context = canvas.getContext("2d")!;
    context.fillStyle = "white";
    context.fillRect(0, 0, 120, 60);
    context.fillStyle = "black";
    context.fillText("item 123", 5, 20);
    const jpeg = await new Promise<Blob>(resolve => canvas.toBlob(blob => resolve(blob!), "image/jpeg"));
    // Mobile camera rotation 6 (90° clockwise), stored in the JPEG EXIF segment.
    const orientation = new Uint8Array([
      0xff, 0xe1, 0, 34, 69, 120, 105, 102, 0, 0,
      73, 73, 42, 0, 8, 0, 0, 0, 1, 0, 18, 1, 3, 0, 1, 0, 0, 0, 6, 0, 0, 0, 0, 0, 0, 0,
    ]);
    const camera = new File([jpeg.slice(0, 2), orientation, jpeg.slice(2)], "촬영.jpg", { type: "image/jpeg" });
    const converted = await receiptScanPdf(camera);
    return {
      original: Array.from(new Uint8Array(await pdf.arrayBuffer())),
      converted: Array.from(new Uint8Array(await converted.arrayBuffer())),
      mime: converted.type,
    };
  }, bytes);
  expect(result.original).toEqual(bytes);
  expect(result.mime).toBe("application/pdf");
  const output = await PDFDocument.load(new Uint8Array(result.converted));
  expect(output.getPageCount()).toBe(1);
  const pageSize = output.getPages()[0].getSize();
  expect(pageSize.height / pageSize.width).toBeCloseTo(2);
});
