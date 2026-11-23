import type { PDFPageProxy } from "pdfjs-dist";
import { receiptTextLimit } from "./receipt-parser";
import type { ReceiptLayoutPage, ReceiptLayoutToken } from "./operations-types";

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
  const rows: ReceiptLayoutToken[][] = [];
  for (const token of tokens.sort((a, b) => a.y - b.y || a.x - b.x)) {
    const row = rows.at(-1);
    if (!row || Math.abs(row[0].y - token.y) > 2.5 * view.scale) rows.push([token]);
    else row.push(token);
  }
  const text = rows.map(row => {
    row.sort((a, b) => a.x - b.x);
    return row.map((cell, i) => {
      const previous = row[i - 1];
      return (previous && cell.x - previous.x - previous.width > 12 * view.scale ? "  " : " ") + cell.text;
    }).join("").trim();
  }).join("\n");
  return { page, width: view.width, height: view.height, tokens, text, sourceFrame: { x: 0, y: 0, width: 1, height: 1 } };
}
