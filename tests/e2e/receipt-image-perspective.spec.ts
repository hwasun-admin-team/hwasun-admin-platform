import { expect, test } from "@playwright/test";

test("perspective correction requires two paper edges and preserves pixels outside the sheet", async ({ page }) => {
  await page.goto("/");
  const result = await page.evaluate(async () => {
    const { deskewReceiptPhoto } = await import("/src/receipt-image-perspective.ts" as string);
    const source = document.createElement("canvas");
    source.width = 500;
    source.height = 800;
    const context = source.getContext("2d")!;
    const makeSheet = (right: number) => {
      context.fillStyle = "#76767d";
      context.fillRect(0, 0, source.width, source.height);
      context.fillStyle = "#daced0";
      context.beginPath();
      context.moveTo(125, 0);
      context.lineTo(right, 0);
      context.lineTo(right, source.height);
      context.lineTo(45, source.height);
      context.fill();
    };
    makeSheet(460);
    context.fillStyle = "#ff0000";
    context.fillRect(0, 2, 12, 12);
    context.fillStyle = "#0000ff";
    context.fillRect(488, 786, 12, 12);
    const corrected: HTMLCanvasElement = deskewReceiptPhoto(source);
    if (!corrected) throw new Error("Two straight, contrasting paper edges should be detected");
    const { width, height } = corrected;
    const pixels = corrected.getContext("2d")!.getImageData(0, 0, width, height).data;
    let red = 0, blue = 0;
    for (let i = 0; i < pixels.length; i += 4) {
      if (pixels[i] > 230 && pixels[i + 2] < 30) red++;
      if (pixels[i + 2] > 230 && pixels[i] < 30) blue++;
    }
    const firstPaperPixel = (row: number) => {
      const y = Math.floor(height * row);
      for (let x = 0; x < width; x++) {
        const red = pixels[(y * width + x) * 4];
        if (red > 205 && red < 230) return x;
      }
      return -1;
    };
    const top = firstPaperPixel(.23), bottom = firstPaperPixel(.77);
    makeSheet(550);
    const singleEdge = deskewReceiptPhoto(source);
    context.fillStyle = "white";
    context.fillRect(0, 0, source.width, source.height);
    const blank = deskewReceiptPhoto(source);
    return { red, blue, top, bottom, rejectedSingle: !singleEdge, rejectedBlank: !blank };
  });
  expect(result.red).toBeGreaterThan(50);
  expect(result.blue).toBeGreaterThan(50);
  expect(result.top).toBeGreaterThan(0);
  // The input edge moves 43px between these scanlines.
  expect(Math.abs(result.top - result.bottom)).toBeLessThan(10);
  expect(result.rejectedSingle).toBe(true);
  expect(result.rejectedBlank).toBe(true);
});
