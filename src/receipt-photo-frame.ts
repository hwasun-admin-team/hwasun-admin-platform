import { findReceiptContent, wholePage } from "./receipt-image";

type Frame = typeof wholePage;

/** A preview hint only. Crop a single connected, light sheet and leave a margin
 * around its sloping edges. Ambiguous backgrounds and multiple sheets keep the full view. */
export function receiptPaperFrame(data: Uint8ClampedArray, width: number, height: number): Frame | null {
  const count = width * height;
  if (width < 16 || height < 16 || count !== data.length / 4) return null;
  const light = new Uint8Array(count);
  for (let i = 0; i < count; i++) {
    const r = data[i * 4], g = data[i * 4 + 1], b = data[i * 4 + 2];
    const low = Math.min(r, g, b), high = Math.max(r, g, b);
    if (low >= 148 && high - low <= 34) light[i] = 1;
  }

  // Neighbours on an ink stroke may be dark; the paper surrounding it stays connected.
  const queue = new Int32Array(count);
  const sheets: Frame[] = [];
  for (let i = 0; i < count; i++) {
    if (!light[i]) continue;
    let size = 1, left = width, right = 0, top = height, bottom = 0;
    light[i] = 0;
    queue[0] = i;
    function add(next: number) {
      if (light[next]) { light[next] = 0; queue[size++] = next; }
    }
    for (let pos = 0; pos < size; pos++) {
      const p = queue[pos], x = p % width, y = Math.floor(p / width);
      left = Math.min(left, x); right = Math.max(right, x + 1);
      top = Math.min(top, y); bottom = Math.max(bottom, y + 1);
      if (x > 0) add(p - 1);
      if (x + 1 < width) add(p + 1);
      if (y > 0) add(p - width);
      if (y + 1 < height) add(p + width);
    }
    const box = (right - left) * (bottom - top);
    if (size < count * .09 || size < box * .62 || right - left < width * .16 || bottom - top < height * .18) continue;
    if (sheets.length) return null;
    const pad = Math.ceil(Math.min(width, height) * .035);
    const x = Math.max(0, left - pad), y = Math.max(0, top - pad);
    sheets.push({ x: x / width, y: y / height, width: (Math.min(width, right + pad) - x) / width,
      height: (Math.min(height, bottom + pad) - y) / height });
  }
  const sheet = sheets[0];
  return sheet && sheet.width * sheet.height < .94 ? sheet : null;
}

export function receiptPhotoFrame(source: HTMLCanvasElement): Frame {
  const sample = document.createElement("canvas");
  const scale = Math.min(1, 320 / Math.max(source.width, source.height));
  sample.width = Math.max(1, Math.round(source.width * scale));
  sample.height = Math.max(1, Math.round(source.height * scale));
  try {
    const ctx = sample.getContext("2d", { willReadFrequently: true });
    if (!ctx) return wholePage;
    ctx.drawImage(source, 0, 0, sample.width, sample.height);
    const paper = receiptPaperFrame(ctx.getImageData(0, 0, sample.width, sample.height).data, sample.width, sample.height);
    // On a flat white scan remove only the blank exterior around the printing.
    return paper ?? findReceiptContent(sample);
  } finally { sample.width = sample.height = 0; }
}
