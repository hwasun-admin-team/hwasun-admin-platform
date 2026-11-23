import { receiptOCRLimits } from "./receipt-image";
import type { ReceiptSourceTransform } from "./operations-types";

/** Text baselines concentrate the upper edges of letters into horizontal bands.
 * Search a thumbnail for the angle that best aligns those edges across the page. */
function textAngle(canvas: HTMLCanvasElement) {
  const sample = document.createElement("canvas");
  const scale = Math.min(1, 620 / Math.max(canvas.width, canvas.height));
  const width = sample.width = Math.round(canvas.width * scale);
  const height = sample.height = Math.round(canvas.height * scale);
  if (width < 95 || height < 80) return 0;
  const ctx = sample.getContext("2d", { willReadFrequently: true })!;
  ctx.drawImage(canvas, 0, 0, width, height);
  const px = ctx.getImageData(0, 0, width, height).data;
  sample.width = sample.height = 0;
  const xs: number[] = [], ys: number[] = [];
  // Use local darkening, so smooth shadows and the blank margin do not vote.
  for (let y = 3; y < height - 2; y++) {
    for (let x = 2; x < width - 2; x += 2) {
      const i = 4 * (y * width + x);
      const delta = px[i - width * 8 + 1] - px[i + 1];
      if (delta > 28) { xs.push(x - width / 2); ys.push(y); }
    }
  }
  if (xs.length < 200) return 0;
  const pad = Math.ceil(width * .10) + 2;
  const histogram = new Float64Array(height + 2 * pad);
  function alignment(degrees: number) {
    histogram.fill(0);
    const slope = Math.tan(degrees * Math.PI / 180);
    for (let i = 0; i < xs.length; i++) {
      const pos = ys[i] - xs[i] * slope + pad, bin = Math.floor(pos), fraction = pos - bin;
      histogram[bin] += 1 - fraction;
      histogram[bin + 1] += fraction;
    }
    let score = 0;
    for (let i = 1; i < histogram.length; i++) {
      const band = histogram[i] + histogram[i - 1];
      score += band * band;
    }
    return score;
  }
  const upright = alignment(0);
  let best = upright, degrees = 0;
  for (let half = -16; half <= 16; half++) {
    const score = alignment(half / 2);
    if (score > best) { degrees = half / 2; best = score; }
  }
  if (Math.abs(degrees) < .5 || best < upright * 1.12) return 0;
  const coarse = degrees;
  for (let step = -4; step <= 4; step++) {
    const trial = coarse + step / 10;
    const score = alignment(trial);
    if (score > best) { best = score; degrees = trial; }
  }
  return Math.abs(degrees) >= .6 ? degrees * Math.PI / 180 : 0;
}

/** Rotate a working copy. Preserve the inverse affine mapping for source excerpts. */
export function alignReceiptText(source: HTMLCanvasElement) {
  const angle = textAngle(source);
  if (!angle) return null;
  const { width, height } = source;
  const absSin = Math.abs(Math.sin(angle)), cos = Math.cos(angle);
  const spanX = width * cos + height * absSin, spanY = height * cos + width * absSin;
  const scale = Math.min(Math.max(1, Math.min(2, 1200 / width)),
    Math.sqrt(receiptOCRLimits.renderPixels / ((spanX + 1) * (spanY + 1))), 6000 / (Math.max(spanX, spanY) + 1));
  const canvas = document.createElement("canvas");
  canvas.width = Math.ceil(spanX * scale); canvas.height = Math.ceil(spanY * scale);
  const ctx = canvas.getContext("2d", { willReadFrequently: true })!;
  ctx.fillStyle = "#fff"; ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.translate(canvas.width / 2, canvas.height / 2);
  ctx.scale(scale, scale); ctx.rotate(-angle); ctx.translate(-width / 2, -height / 2);
  ctx.imageSmoothingQuality = "high";
  ctx.drawImage(source, 0, 0);
  const m = ctx.getTransform().inverse();
  const toSource: ReceiptSourceTransform = [m.a * canvas.width / width, m.b * canvas.width / height,
    m.c * canvas.height / width, m.d * canvas.height / height, m.e / width, m.f / height];
  return { canvas, toSource };
}
