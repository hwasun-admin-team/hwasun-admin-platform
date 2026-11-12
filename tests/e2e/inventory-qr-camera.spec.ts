import { expect, test, type Page } from "@playwright/test";
import QRCode from "qrcode";

const itemCode = "hwasun:inventory:v1:item:10000000-0000-4000-8000-000000000001:20000000-0000-4000-8000-000000000001";
const recipientCode = "hwasun:inventory:v1:recipient:10000000-0000-4000-8000-000000000001:30000000-0000-4000-8000-000000000001";

async function localCamera(page: Page) {
  // A plain local document isolates camera decoding from unrelated app/HMR work.
  await page.route("**/inventory-camera-harness", route => route.fulfill({ contentType: "text/html", body: "<!doctype html><html lang='ko'><head><meta charset='utf-8'><title>합성 QR 카메라 검사</title></head><body></body></html>" }));
  await page.goto("/inventory-camera-harness");
  await page.evaluate(async () => {
    const path = "/src/inventory-qr-camera.ts";
    const { InventoryQrCamera } = await import(/* @vite-ignore */ path);
    const root = document.createElement("section");
    const source = document.createElement("canvas");
    source.width = 512; source.height = 512; source.style.width = "128px";
    const video = document.createElement("video"); video.style.width = "256px";
    root.append(source, video); document.body.replaceChildren(root);
    const context = source.getContext("2d")!;
    let picture: HTMLImageElement | null = null, frame = 0;
    const draw = () => {
      context.fillStyle = "white"; context.fillRect(0, 0, 512, 512);
      if (picture) context.drawImage(picture, 0, 0, 512, 512);
      frame = requestAnimationFrame(draw);
    };
    draw();
    const streams: MediaStream[] = [], values: string[] = [], phases: string[] = [];
    // Synthetic pixels replace hardware acquisition only in this isolated test.
    // Production start uses the browser getUserMedia implementation unchanged.
    const camera = new InventoryQrCamera({ getUserMedia: async () => {
      const stream = source.captureStream(10); streams.push(stream); return stream;
    } });
    (window as any).__inventoryCamera = {
      camera, video, streams, values, phases,
      async show(url: string | null) {
        picture = null;
        if (url) { const image = new Image(); image.src = url; await image.decode(); picture = image; }
      },
      start: () => camera.start(video, (value: string) => values.push(value), (status: { phase: string }) => phases.push(status.phase)),
      close() { camera.dispose(); cancelAnimationFrame(frame); },
    };
  });
}

test("real QR pixels pass through local video and ZXing once per explicitly started stage", async ({ page }) => {
  const uploads: string[] = [];
  page.on("request", request => { if (request.method() !== "GET") uploads.push(request.method() + " " + new URL(request.url()).pathname); });
  await localCamera(page);
  await page.evaluate(() => (window as any).__inventoryCamera.start());
  await page.waitForFunction(() => {
    const harness = (window as any).__inventoryCamera;
    return harness.video.currentTime > 0.45;
  });
  expect(await page.evaluate(() => ({ status: (window as any).__inventoryCamera.camera.status.phase, values: (window as any).__inventoryCamera.values }))).toEqual({ status: "scanning", values: [] });
  const first = await QRCode.toDataURL(itemCode, { margin: 4, width: 512, errorCorrectionLevel: "M" });
  await page.evaluate(url => (window as any).__inventoryCamera.show(url), first);
  await expect.poll(() => page.evaluate(() => (window as any).__inventoryCamera.values)).toEqual([itemCode]);
  expect(await page.evaluate(() => (window as any).__inventoryCamera.streams[0].getTracks().map((track: MediaStreamTrack) => track.readyState))).toEqual(["ended"]);
  expect(await page.evaluate(() => (window as any).__inventoryCamera.video.srcObject)).toBeNull();
  expect(await page.evaluate(() => (window as any).__inventoryCamera.phases.at(-1))).toBe("idle");

  const second = await QRCode.toDataURL(recipientCode, { margin: 4, width: 512, errorCorrectionLevel: "M" });
  await page.evaluate(url => (window as any).__inventoryCamera.show(url), second);
  // Changing a visible QR cannot restart a stopped camera or dispatch again.
  expect(await page.evaluate(() => (window as any).__inventoryCamera.values)).toEqual([itemCode]);
  await page.evaluate(() => (window as any).__inventoryCamera.start());
  await expect.poll(() => page.evaluate(() => (window as any).__inventoryCamera.values)).toEqual([itemCode, recipientCode]);
  expect(await page.evaluate(() => (window as any).__inventoryCamera.streams.every((stream: MediaStream) => stream.getTracks().every(track => track.readyState === "ended")))).toBe(true);
  await page.evaluate(() => (window as any).__inventoryCamera.close());
  expect(uploads).toEqual([]);
});

test("removing an active video releases the real browser media track", async ({ page }) => {
  await localCamera(page);
  await page.evaluate(() => (window as any).__inventoryCamera.start());
  await expect.poll(() => page.evaluate(() => (window as any).__inventoryCamera.camera.status.phase)).toBe("scanning");
  await page.evaluate(() => (window as any).__inventoryCamera.video.remove());
  await expect.poll(() => page.evaluate(() => (window as any).__inventoryCamera.streams[0].getTracks().every((track: MediaStreamTrack) => track.readyState === "ended"))).toBe(true);
  expect(await page.evaluate(() => (window as any).__inventoryCamera.values)).toEqual([]);
  expect(await page.evaluate(() => (window as any).__inventoryCamera.camera.status.phase)).toBe("idle");
  await page.evaluate(() => (window as any).__inventoryCamera.close());
});
