import { createCanvas } from "@napi-rs/canvas";
import { BrowserQRCodeReader } from "@zxing/browser";

/** Decode the actual printed marks, including both halves of each detachable rack row. */
export async function readInventorySheetCodes(bytes: Uint8Array) {
  const { getDocument, OPS, Util } = await import("pdfjs-dist/legacy/build/pdf.mjs");
  const task = getDocument({ data: new Uint8Array(bytes), useSystemFonts: false, disableFontFace: true });
  const pages: string[][] = [];
  try {
    const pdf = await task.promise;
    for (let number = 1; number <= pdf.numPages; number++) {
      const page = await pdf.getPage(number);
      const viewport = page.getViewport({ scale: 300 / 72 });
      const canvas = createCanvas(Math.ceil(viewport.width), Math.ceil(viewport.height));
      await page.render({ viewport, canvas: canvas as unknown as HTMLCanvasElement,
        canvasContext: canvas.getContext("2d") as unknown as CanvasRenderingContext2D }).promise;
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
          const [x, y] = viewport.convertToViewportPoint(matrix[4] + left * matrix[0], matrix[5] + top * matrix[3]);
          const crop = createCanvas(Math.ceil((right - left) * matrix[0] * viewport.scale) + 4,
            Math.ceil((top - bottom) * matrix[3] * viewport.scale) + 4);
          crop.getContext("2d").drawImage(canvas, 2 - Math.floor(x), 2 - Math.floor(y));
          codes.push(new BrowserQRCodeReader().decodeFromCanvas(crop as unknown as HTMLCanvasElement).getText());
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
