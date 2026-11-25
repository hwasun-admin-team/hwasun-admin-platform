import { expect, type Download, type Page } from "@playwright/test";
import { createCanvas } from "@napi-rs/canvas";
import { BrowserQRCodeReader } from "@zxing/browser";
import { downloadedBytes } from "../document-support/files";

export async function decodePrintedLabel(download: Download) {
  const { getDocument } = await import("pdfjs-dist/legacy/build/pdf.mjs");
  const task = getDocument({ data: new Uint8Array(await downloadedBytes(download)), disableFontFace: true, useSystemFonts: false });
  try {
    const document = await task.promise;
    expect(document.numPages).toBe(1);
    const page = await document.getPage(1), viewport = page.getViewport({ scale: 3 });
    const canvas = createCanvas(Math.ceil(viewport.width), Math.ceil(viewport.height));
    await page.render({ viewport, canvas: canvas as unknown as HTMLCanvasElement, canvasContext: canvas.getContext("2d") as unknown as CanvasRenderingContext2D }).promise;
    // The single cut-out is in the top left of the A4 sheet. Rasterize the actual PDF before decoding.
    const label = createCanvas(Math.ceil(canvas.width / 2), Math.ceil(canvas.height / 4));
    label.getContext("2d").drawImage(canvas, 0, 0);
    return { value: new BrowserQRCodeReader().decodeFromCanvas(label as unknown as HTMLCanvasElement).getText(), png: label.toDataURL("image/png") };
  } finally { await task.destroy(); }
}

declare global {
  interface Window { shelfCameraProbe: { frame: number; paints: number; starts: number; stops: number } }
}

export async function installCameraFrames(page: Page, sources: string[]) {
  // Only the camera source is synthetic. Every frame passes through the real application decoder.
  await page.evaluate(async sources => {
    const images = await Promise.all(sources.map(async src => {
      const image = new Image(); image.src = src; await image.decode(); return image;
    }));
    const probe = window.shelfCameraProbe = { frame: 0, paints: 0, starts: 0, stops: 0 };
    Object.defineProperty(navigator.mediaDevices, "getUserMedia", { configurable: true, value: async () => {
      probe.starts++;
      const canvas = document.createElement("canvas");
      canvas.width = images[0].width; canvas.height = images[0].height;
      const draw = () => { canvas.getContext("2d")!.drawImage(images[probe.frame], 0, 0); probe.paints++; };
      draw();
      const stream = canvas.captureStream(12);
      const timer = window.setInterval(draw, 80);
      const track = stream.getVideoTracks()[0], stop = track.stop.bind(track);
      track.stop = () => { clearInterval(timer); probe.stops++; stop(); };
      return stream;
    } });
  }, sources);
}
