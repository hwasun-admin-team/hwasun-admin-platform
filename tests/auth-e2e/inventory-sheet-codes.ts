import { createCanvas } from "@napi-rs/canvas";
import { BrowserQRCodeReader } from "@zxing/browser";
import { DecodeHintType } from "@zxing/library";

/** Decode the actual printed marks, including both halves of each detachable rack row. */
export async function readInventorySheetCodes(bytes: Uint8Array) {
  const { getDocument, OPS, Util } = await import("pdfjs-dist/legacy/build/pdf.mjs");
  const task = getDocument({ data: new Uint8Array(bytes), useSystemFonts: false, disableFontFace: true });
  const pages: string[][] = [];
  const reader = new BrowserQRCodeReader(new Map([[DecodeHintType.PURE_BARCODE, true]]));
  try {
    const pdf = await task.promise;
    for (let number = 1; number <= pdf.numPages; number++) {
      const page = await pdf.getPage(number);
      const viewport = page.getViewport({ scale: 300 / 72 });
      const canvas = createCanvas(Math.ceil(viewport.width), Math.ceil(viewport.height));
      const printed = canvas.getContext("2d");
      await page.render({ viewport, canvas: canvas as unknown as HTMLCanvasElement,
        canvasContext: printed as unknown as CanvasRenderingContext2D }).promise;
      const { fnArray, argsArray } = await page.getOperatorList();
      const stack: number[][] = [], codes: string[] = [];
      let matrix = [1, 0, 0, 1, 0, 0];
      for (const [index, op] of fnArray.entries()) {
        const args = argsArray[index];
        if (op === OPS.save) stack.push(matrix);
        else if (op === OPS.restore || op === OPS.paintFormXObjectEnd) matrix = stack.pop()!;
        else if (op === OPS.transform) matrix = Util.transform(matrix, args);
        else if (op === OPS.paintFormXObjectBegin) {
          // Sheet codes are vector forms. Logos are images, so do not appear here.
          stack.push(matrix);
          if (args[0]) matrix = Util.transform(matrix, args[0]);
          const [left, bottom, right, top] = args[1];
          // Each unit of an upright QR form is one module, including its quiet zone.
          // Sample the printed pixels at module centers to remove fractional-pixel
          // edges before decoding an isolated symbol. Its pitch then stays exact.
          const modules = right - left;
          if (!Number.isInteger(modules) || modules !== top - bottom || modules < 29 || matrix[1] || matrix[2] ||
            matrix[0] <= 0 || matrix[3] <= 0) throw new Error("Expected an upright square QR form");
          const [x, y] = viewport.convertToViewportPoint(matrix[4] + left * matrix[0], matrix[5] + top * matrix[3]);
          const dx = matrix[0] * viewport.scale, dy = matrix[3] * viewport.scale;
          const originX = Math.floor(x), originY = Math.floor(y);
          const width = Math.ceil(x + modules * dx) - originX, height = Math.ceil(y + modules * dy) - originY;
          const pixels = printed.getImageData(originX, originY, width, height).data;
          const pitch = 6;
          const crop = createCanvas(modules * pitch, modules * pitch);
          const sample = crop.getContext("2d");
          sample.fillStyle = "#fff";
          sample.fillRect(0, 0, crop.width, crop.height);
          sample.fillStyle = "#000";
          for (let row = 0; row < modules; row++) {
            const py = Math.floor(y + (row + .5) * dy) - originY;
            for (let column = 0; column < modules; column++) {
              const px = Math.floor(x + (column + .5) * dx) - originX;
              if (pixels[4 * (py * width + px) + 1] < 128) sample.fillRect(column * pitch, row * pitch, pitch, pitch);
            }
          }
          codes.push(reader.decodeFromCanvas(crop as unknown as HTMLCanvasElement).getText());
        }
      }
      pages.push(codes.sort());
      page.cleanup();
    }
    return pages;
  } finally {
    await task.destroy();
  }
}
