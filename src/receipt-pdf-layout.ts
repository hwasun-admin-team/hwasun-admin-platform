import type { PDFPageProxy } from "pdfjs-dist";
import { receiptTextLimit } from "./receipt-parser";
import { selectedReceiptTable } from "./receipt-layout-table";
import { suggestedRegionSelection } from "./receipt-source-selection";
import type { ReceiptLayoutPage, ReceiptLayoutToken } from "./operations-types";
import type { ReceiptImageRegion } from "./receipt-image";

type Viewport = ReturnType<PDFPageProxy["getViewport"]>;
type Contents = Awaited<ReturnType<PDFPageProxy["getTextContent"]>>;

/** PDF.js reports the origin at the text baseline. Convert the glyph bounds
 * to the upright viewport, including page rotation, crop-box offset and scale. */
export function pdfReceiptLayoutPage(
  items: Contents["items"], view: Viewport, page: number,
  limits: { bytes: number; cell?: number } = { bytes: receiptTextLimit },
): ReceiptLayoutPage & { text: string } {
  if (items.length > 20000) throw new Error("PDF 문자 항목이 너무 많습니다. 파일을 나누어 주세요.");
  const tokens: ReceiptLayoutToken[] = [];
  let textLength = 0;
  for (const item of items) {
    if (!("str" in item) || !item.str.trim()) continue;
    textLength += item.str.length;
    if (textLength > limits.bytes || (limits.cell !== undefined && item.str.length > limits.cell))
      throw new Error("PDF 문자량이 검수 한도를 넘습니다.");
    const [a, b, , , e, f] = item.transform;
    const norm = Math.hypot(a, b);
    if (!norm || ![a, b, e, f, item.width, item.height].every(Number.isFinite))
      throw new Error("PDF 문자 좌표를 확인하지 못했습니다.");
    const horizontalX = a / norm, horizontalY = b / norm;
    const width = Math.abs(item.width), height = Math.abs(item.height) || norm;
    const right = [e + width * horizontalX, f + width * horizontalY];
    const top = [e - height * horizontalY, f + height * horizontalX];
    const corners = [
      view.convertToViewportPoint(e, f), view.convertToViewportPoint(right[0], right[1]),
      view.convertToViewportPoint(top[0], top[1]),
      view.convertToViewportPoint(right[0] - height * horizontalY, right[1] + height * horizontalX),
    ];
    const xs = corners.map(point => point[0]), ys = corners.map(point => point[1]);
    const left = Math.min(...xs), low = Math.min(...ys), high = Math.max(...ys);
    tokens.push({ text: item.str, x: left, y: (high + low) / 2, width: Math.max(...xs) - left, height: high - low });
  }
  const text = pdfRowText(tokens, view.scale);
  return { page, width: view.width, height: view.height, tokens, text, sourceFrame: { x: 0, y: 0, width: 1, height: 1 } };
}

function pdfRowText(tokens: ReceiptLayoutToken[], scale: number) {
  const rows: ReceiptLayoutToken[][] = [];
  for (const token of tokens.sort((a, b) => a.y - b.y || a.x - b.x)) {
    const row = rows.at(-1);
    if (!row || Math.abs(row[0].y - token.y) > 2.5 * scale) rows.push([token]);
    else row.push(token);
  }
  return rows.map(row => {
    row.sort((a, b) => a.x - b.x);
    return row.map((cell, i) => {
      const previous = row[i - 1];
      return (previous && cell.x - previous.x - previous.width > 12 * scale ? "  " : " ") + cell.text;
    }).join("").trim();
  }).join("\n");
}

/** Use only whole text boxes in the selected part of the upright PDF. A box
 * crossing the boundary requires OCR of the cropped pixels instead. */
export function selectedPdfLayout(page: ReceiptLayoutPage, region: ReceiptImageRegion, image: ImageData) {
  if (page.page !== region.page) return;
  const left = region.x * page.width, top = region.y * page.height;
  const width = region.width * page.width, height = region.height * page.height;
  const tokens: ReceiptLayoutToken[] = [];
  const covered = new Uint8Array(image.height);
  for (const token of page.tokens) {
    const x = token.x - left, y = token.y - top, h = (token.height ?? 0) / 2;
    if (x + token.width <= 0 || x >= width || y + h <= 0 || y - h >= height) continue;
    if (x < 0 || x + token.width > width || y - h < 0 || y + h > height) return;
    // Blank/covered words in a PDF text layer must not supply a printed title.
    const x1 = Math.floor(x / width * image.width), x2 = Math.ceil((x + token.width) / width * image.width);
    const y1 = Math.floor((y - h) / height * image.height), y2 = Math.ceil((y + h) / height * image.height);
    let dark = 255, light = 0;
    for (let row = y1; row < y2 && light - dark < 12; row++) {
      for (let col = x1; col < x2 && light - dark < 12; col++) {
        const sample = image.data[4 * (row * image.width + col)];
        dark = Math.min(dark, sample);
        light = Math.max(light, sample);
      }
    }
    if (light - dark < 12) return;
    const pad = Math.ceil((y2 - y1) / 4);
    covered.fill(1, Math.max(0, y1 - pad), y2 + pad);
    tokens.push({ ...token, x, y });
  }
  const text = pdfRowText(tokens, 1);
  if (!/\p{L}/u.test(text)) return;
  const selected = { page: page.page, width, height, tokens, text, sourceFrame: region };
  // Some PDFs overlay searchable headings and order numbers on a scan.
  // Only use the text layer when it supplies item rows in this very crop.
  if (!suggestedRegionSelection(selectedReceiptTable(selected)).indices.length) return;
  // Detect additional strokes outside the text lines, including scans below
  // an unrecognised title. Closely spaced strokes in three consecutive
  // scanlines distinguish text from specks and isolated table rules.
  const spacing = Math.max(3, ...tokens.map(token => (token.height ?? 0) / height * image.height * 1.5));
  let streak = 0;
  for (let row = 0; row < image.height; row++) {
    if (covered[row]) { streak = 0; continue; }
    let strokes = 0, prior = -Infinity;
    for (let col = 1; col < image.width && strokes < 3; col++) {
      const i = (row * image.width + col) * 4;
      if (image.data[i] >= 180 || image.data[i - 4] < 180) continue;
      strokes = col - prior <= spacing ? strokes + 1 : 1;
      prior = col;
    }
    streak = strokes >= 3 ? streak + 1 : 0;
    if (streak >= 3) return;
  }
  return selected;
}
