import { expect, test, type Page } from "@playwright/test";
import QRCode from "qrcode";
import JsBarcode from "jsbarcode";

const itemCode = "hwasun:inventory:v1:item:10000000-0000-4000-8000-000000000001:20000000-0000-4000-8000-000000000001";
const recipientCode = "hwasun:inventory:v1:recipient:10000000-0000-4000-8000-000000000001:30000000-0000-4000-8000-000000000001";

function barcodeImage(value: string, format: "EAN13" | "EAN8" | "CODE128" | "CODE39") {
  const target: { encodings?: { data: string }[] } = {};
  JsBarcode(target as unknown as SVGElement, value, { format, displayValue: false });
  const bits = target.encodings!.map(row => row.data).join("");
  const width = (bits.length + 24) * 3;
  const bars = Array.from(bits).flatMap((bit, index) => bit === "1" ? [`<rect x="${(index + 12) * 3}" y="100" width="3" height="260"/>`] : []).join("");
  return "data:image/svg+xml;base64," + Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="460" viewBox="0 0 ${width} 460"><rect width="${width}" height="460" fill="white"/><g fill="black">${bars}</g></svg>`).toString("base64");
}

async function localCamera(page: Page, size = { width: 512, height: 512 }) {
  // A plain local document isolates camera decoding from unrelated app/HMR work.
  await page.route("**/inventory-camera-harness", route => route.fulfill({ contentType: "text/html", body: "<!doctype html><html lang='ko'><head><meta charset='utf-8'><title>합성 QR 카메라 검사</title></head><body></body></html>" }));
  await page.goto("/inventory-camera-harness");
  await page.evaluate(async size => {
    const path = "/src/inventory-qr-camera.ts";
    const { InventoryQrCamera } = await import(/* @vite-ignore */ path);
    const root = document.createElement("section");
    const source = document.createElement("canvas");
    source.width = size.width; source.height = size.height; source.style.width = "128px";
    const video = document.createElement("video"); video.style.width = "256px";
    root.append(source, video); document.body.replaceChildren(root);
    const context = source.getContext("2d")!;
    let picture: HTMLImageElement | null = null, frame = 0;
    let smallSupplierLabel = false;
    const draw = () => {
      context.fillStyle = "white"; context.fillRect(0, 0, source.width, source.height);
      if (picture && smallSupplierLabel) {
        const width = picture.naturalWidth * (1.65 / 3);
        context.save();
        context.translate(source.width / 2, source.height / 2);
        context.rotate(3.5 * Math.PI / 180);
        context.drawImage(picture, -width / 2, -65, width, 130);
        context.restore();
      } else if (picture) context.drawImage(picture, 0, 0, source.width, source.height);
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
      async show(url: string | null, smallLabel = false) {
        picture = null; smallSupplierLabel = smallLabel;
        if (url) { const image = new Image(); image.src = url; await image.decode(); picture = image; }
      },
      startReceiving: () => camera.start(video, (value: string) => { values.push(value); }, undefined, { productCodes: true, continuous: true }),
      start: () => camera.start(video, (value: string) => values.push(value), (status: { phase: string }) => phases.push(status.phase)),
      close() { camera.dispose(); cancelAnimationFrame(frame); },
    };
  }, size);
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

test("supplier EAN13/EAN8, CODE128 and CODE39 pixels preserve their complete identifiers through video", async ({ page }) => {
  const uploads: string[] = [];
  page.on("request", request => { if (request.method() !== "GET") uploads.push(request.method() + " " + new URL(request.url()).pathname); });
  await localCamera(page);
  const codes: { value: string; format: "EAN13" | "EAN8" | "CODE128" | "CODE39" }[] = [
    { value: "0123456789012", format: "EAN13" },
    { value: "01234565", format: "EAN8" },
    { value: "HWI1-00aB0012", format: "CODE128" },
    { value: "00AB-39", format: "CODE39" },
  ];
  const expected: string[] = [];
  for (const code of codes) {
    await page.evaluate(async url => {
      await (window as any).__inventoryCamera.show(url);
      await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    }, barcodeImage(code.value, code.format));
    await page.evaluate(() => (window as any).__inventoryCamera.start());
    expected.push(code.value);
    await expect.poll(() => page.evaluate(() => (window as any).__inventoryCamera.values)).toEqual(expected);
    expect(await page.evaluate(() => (window as any).__inventoryCamera.streams.every((stream: MediaStream) => stream.getTracks().every(track => track.readyState === "ended")))).toBe(true);
    expect(await page.evaluate(() => (window as any).__inventoryCamera.video.srcObject)).toBeNull();
  }
  await page.evaluate(() => (window as any).__inventoryCamera.close());
  expect(uploads).toEqual([]);
});

test("upright rack QR labels decode even when the first orientation misses their finder patterns", async ({ page }) => {
  await localCamera(page);
  const codes = ["000000000012", "000000000013"].map(id =>
    "hwasun:inventory:v1:item:20000000-0000-4000-8000-000000000001:81000000-0000-4000-8000-" + id
  );
  for (const [index, code] of codes.entries()) {
    const picture = await QRCode.toDataURL(code, { margin: 4, width: 512, errorCorrectionLevel: "M" });
    await page.evaluate(async url => {
      const harness = (window as any).__inventoryCamera;
      await harness.show(url);
      await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
      await harness.start();
    }, picture);
    await expect.poll(() => page.evaluate(() => (window as any).__inventoryCamera.values), { timeout: 4000 }).toEqual(codes.slice(0, index + 1));
    expect(await page.evaluate(() => (window as any).__inventoryCamera.video.srcObject)).toBeNull();
  }
  await page.evaluate(() => (window as any).__inventoryCamera.close());
});

test("receiving reads narrow angled EAN13 and CODE128 labels in one live camera session", async ({ page }) => {
  await localCamera(page, { width: 1280, height: 720 });
  await page.evaluate(() => (window as any).__inventoryCamera.startReceiving());
  const codes = [["0123456789012", "EAN13"], ["HW-042xB7-61", "CODE128"]] as const;
  for (const [value, format] of codes) {
    await page.evaluate(url => (window as any).__inventoryCamera.show(url, true), barcodeImage(value, format));
    await expect.poll(() => page.evaluate(() => (window as any).__inventoryCamera.values.at(-1)), { timeout: 2000 }).toBe(value);
  }
  expect(await page.evaluate(() => {
    const { streams, values } = (window as any).__inventoryCamera;
    return [streams.length, streams[0].getVideoTracks()[0].readyState, values];
  })).toEqual([1, "live", codes.map(([value]) => value)]);
  await page.evaluate(() => (window as any).__inventoryCamera.close());
});
