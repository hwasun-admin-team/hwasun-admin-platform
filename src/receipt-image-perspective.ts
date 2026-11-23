import { receiptOCRLimits } from "./receipt-image";

import type { ReceiptPaperPerspective } from "./operations-types";

const perspectiveByCanvas = new WeakMap<HTMLCanvasElement, ReceiptPaperPerspective>();
export const receiptPaperPerspective = (canvas: HTMLCanvasElement) => perspectiveByCanvas.get(canvas);

type Edge = { x: number; slope: number };

/** Estimate a straight, light paper edge from repeated color transitions in a small thumbnail.
 * A text stroke crossing a few scanlines cannot meet the coverage threshold. */
function findPaperEdge(data: Uint8ClampedArray, width: number, height: number, right: boolean): Edge | null {
  const sampleCount = 40, direction = right ? -1 : 1;
  const rows = Array.from({ length: sampleCount }, (_, i) => Math.round(height * (.17 + .55 * i / (sampleCount - 1))));
  let bestScore = 0;
  let best: Edge | null = null;
  for (let slopeStep = -24; slopeStep <= 24; slopeStep++) {
    const slope = slopeStep / 100;
    for (let margin = 2; margin < width * .40; margin++) {
      const x = right ? width - 1 - margin : margin;
      let covered = 0, sum = 0;
      for (const y of rows) {
        const edge = Math.round(x + (y - height / 2) * slope);
        if (edge < 4 || edge + 4 >= width) continue;
        const k = 4 * (y * width + edge);
        let squared = 0, insideLight = 0, outsideLight = 0;
        for (let channel = 0; channel < 3; channel++) {
          const index = k + channel;
          const inside = (data[index + 8 * direction] + data[index + 12 * direction]) / 2;
          const outside = (data[index - 8 * direction] + data[index - 12 * direction]) / 2;
          squared += (inside - outside) ** 2;
          insideLight += inside;
          outsideLight += outside;
        }
        const contrast = Math.sqrt(squared / 3);
        if (contrast < 8 || insideLight < 115 * 3 || insideLight >= 248 * 3 || insideLight + 6 < outsideLight) continue;
        sum += Math.min(28, contrast);
        covered++;
      }
      if (covered < sampleCount * .82) continue;
      const score = (sum / sampleCount) * (covered / sampleCount) ** 2;
      if (score > bestScore && score >= 7) {
        best = { x, slope };
        bestScore = score;
      }
    }
  }
  return best;
}

/** Rectify horizontal perspective only when two long boundaries enclose the photograph's
 * center. The output includes the full transformed frame, even outside the inferred sheet.
 * The caller owns the derived canvas and must release it after OCR. */
export function deskewReceiptPhoto(canvas: HTMLCanvasElement): HTMLCanvasElement | null {
  const { width, height } = canvas;
  if (Math.min(width, height) < 200 || width > height * 1.3) return null;

  const sample = document.createElement("canvas");
  const ratio = Math.min(1, 360 / Math.max(width, height));
  sample.width = Math.round(width * ratio);
  sample.height = Math.round(height * ratio);
  if (sample.width < 64) return null;
  const sw = sample.width, sh = sample.height;
  let left: Edge | null, right: Edge | null;
  try {
    const context = sample.getContext("2d", { willReadFrequently: true });
    if (!context) return null;
    context.imageSmoothingQuality = "high";
    context.drawImage(canvas, 0, 0, sw, sh);
    const pixels = context.getImageData(0, 0, sw, sh).data;
    left = findPaperEdge(pixels, sw, sh, false);
    right = findPaperEdge(pixels, sw, sh, true);
  } finally {
    sample.width = sample.height = 0;
  }
  if (!left || !right || (right.x - left.x) < sw * .50 || Math.max(Math.abs(left.slope), Math.abs(right.slope)) < .035) return null;

  const at = (edge: Edge, y: number) => (edge.x + (y - .5) * sh * edge.slope) * width / sw;
  const paperWidth = (right.x - left.x) * width / sw;
  // Each scanline maps the two estimated sides to the same pair of x positions.
  const scaleAt = (y: number) => paperWidth / (at(right, y) - at(left, y));
  const topScale = scaleAt(0), bottomScale = scaleAt(1);
  if (!(topScale >= .72 && topScale <= 1.35 && bottomScale >= .72 && bottomScale <= 1.35)) return null;
  const projectedX = (x: number, y: number) => (x - at(left, y)) * scaleAt(y);
  const xmin = Math.min(projectedX(0, 0), projectedX(0, 1));
  const xmax = Math.max(projectedX(width, 0), projectedX(width, 1));
  const expandedWidth = xmax - xmin;
  if (expandedWidth > width * 1.65) return null;
  const outputScale = Math.min(1, Math.sqrt(receiptOCRLimits.renderPixels / (expandedWidth * height)), 6000 / Math.max(expandedWidth, height));
  const result = document.createElement("canvas");
  result.width = Math.max(1, Math.floor(expandedWidth * outputScale));
  result.height = Math.max(1, Math.floor(height * outputScale));
  const ctx = result.getContext("2d", { willReadFrequently: true });
  if (!ctx) { result.width = result.height = 0; return null; }
  ctx.fillStyle = "white";
  ctx.fillRect(0, 0, result.width, result.height);
  const scaleX = result.width / expandedWidth;
  for (let row = 0; row < result.height; row++) {
    const y = (row + .5) / result.height;
    const x = (projectedX(0, y) - xmin) * scaleX;
    ctx.drawImage(canvas, 0, row * height / result.height, width, height / result.height,
      x, row, width * scaleAt(y) * scaleX, 1);
  }
  perspectiveByCanvas.set(result, {
    leftTop: at(left, 0) / width, leftBottom: at(left, 1) / width, rightTop: at(right, 0) / width,
    rightBottom: at(right, 1) / width, start: xmin / paperWidth, span: expandedWidth / paperWidth,
  });
  return result;
}

/** Remove broad shadows on a photographed receipt while preserving pale ink.
 * Estimate the Gaussian background on a reduced grid, then divide each pixel by
 * its local background. The returned image is a second OCR candidate. */
export function normalizeReceiptPhoto(source: HTMLCanvasElement): HTMLCanvasElement {
  const ratio = Math.min(1, 1200 / source.width);
  const result = document.createElement("canvas");
  result.width = Math.max(1, Math.round(source.width * ratio));
  result.height = Math.max(1, Math.round(source.height * ratio));
  const ctx = result.getContext("2d", { willReadFrequently: true })!;
  ctx.imageSmoothingQuality = "high";
  ctx.drawImage(source, 0, 0, result.width, result.height);
  const grid = document.createElement("canvas");
  const cols = grid.width = Math.ceil(result.width / 8);
  const rows = grid.height = Math.ceil(result.height / 8);
  const sample = grid.getContext("2d", { willReadFrequently: true })!;
  sample.imageSmoothingQuality = "high";
  sample.drawImage(result, 0, 0, cols, rows);
  const rgb = sample.getImageData(0, 0, cols, rows).data;
  grid.width = grid.height = 0;
  const gray = (data: Uint8ClampedArray, i: number) =>
    (data[i] * 77 + data[i + 1] * 150 + data[i + 2] * 29) / 256;
  const brightness = Float32Array.from({ length: cols * rows }, (_, i) => gray(rgb, i * 4));
  const sigma = Math.max(1, cols * .0183);
  const radius = Math.ceil(3 * sigma);
  const weights = Array.from({ length: 2 * radius + 1 }, (_, index) =>
    Math.exp(-((index - radius) ** 2) / (2 * sigma ** 2)));
  const weightSum = weights.reduce((sum, weight) => sum + weight, 0);
  const gaussian = weights.map(weight => weight / weightSum);
  const horizontal = new Float32Array(cols * rows);
  const background = new Float32Array(cols * rows);
  const clamp = (value: number, max: number) => Math.max(0, Math.min(max, value));
  for (let row = 0; row < rows; row++) {
    for (let col = 0; col < cols; col++) {
      for (let k = -radius; k <= radius; k++)
        horizontal[row * cols + col] += gaussian[k + radius] * brightness[row * cols + clamp(col + k, cols - 1)];
    }
  }
  for (let row = 0; row < rows; row++) {
    for (let col = 0; col < cols; col++) {
      for (let k = -radius; k <= radius; k++)
        background[row * cols + col] += gaussian[k + radius] * horizontal[clamp(row + k, rows - 1) * cols + col];
    }
  }
  const frame = ctx.getImageData(0, 0, result.width, result.height);
  for (let y = 0; y < result.height; y++) {
    const fy = clamp((y + .5) * rows / result.height - .5, rows - 1);
    const top = Math.floor(fy), bottom = Math.min(rows - 1, top + 1), dy = fy - top;
    for (let x = 0; x < result.width; x++) {
      const fx = clamp((x + .5) * cols / result.width - .5, cols - 1);
      const left = Math.floor(fx), right = Math.min(cols - 1, left + 1), dx = fx - left;
      const light = (1 - dy) * ((1 - dx) * background[top * cols + left] + dx * background[top * cols + right]) +
        dy * ((1 - dx) * background[bottom * cols + left] + dx * background[bottom * cols + right]);
      const i = 4 * (y * result.width + x);
      const value = 255 * gray(frame.data, i) / Math.max(1, light);
      frame.data[i] = frame.data[i + 1] = frame.data[i + 2] = value;
    }
  }
  ctx.putImageData(frame, 0, 0);
  return result;
}
