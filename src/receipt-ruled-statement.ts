import type { InventoryEvidenceTable, InventoryEvidenceTableRow } from "./inventory-evidence-parser";
import type { ReceiptLayoutPage } from "./operations-types";
import type { statementGrid } from "./receipt-ruled-grid";

type Grid = NonNullable<ReturnType<typeof statementGrid>>;
type Read = (crop: HTMLCanvasElement, digits: boolean) => Promise<string>;
const compact = (s: string) => s.normalize("NFKC").replace(/\s+/gu, "");
const money = /^(?:\d+|\d{1,3}(?:,\d{3})+)$/u;

// Conflicting readings and figures in the wrong column never supply a price.
export function verifiedFigure(first: string, second: string, quantity = false) {
  const value = compact(first);
  if (!money.test(value) || !money.test(compact(second))) return "";
  const digits = value.replaceAll(",", "");
  if (digits !== compact(second).replaceAll(",", "") || quantity && (!Number(digits) || Number(digits) > 1000000)) return "";
  return digits;
}

export type StatementPage = ReceiptLayoutPage & { text: string; statementTable: InventoryEvidenceTable };

/** The item name may span several lines, but each numeric crop must stay inside
 * one printed cell. Never derive quantities from merchandise totals or packs. */
export async function readRuledStatement(canvas: HTMLCanvasElement, grid: Grid, page: number,
  frame: NonNullable<ReceiptLayoutPage["sourceFrame"]>, read: Read): Promise<StatementPage | null> {
  const { rows, columns: x, headerTop } = grid;
  const crop = document.createElement("canvas");
  const inset = Math.ceil((x[7] - x[0]) * .002);
  let hasInk = false;
  const cell = async (left: number, right: number, top: number, bottom: number, numeric = false, scale = 1) => {
    const w = right - left - 2 * inset, h = bottom - top - 2 * inset;
    if (w < 4 || h < 4) return "";
    crop.width = Math.round(w * scale) + 24;
    crop.height = Math.round(h * scale) + 24;
    const ctx = crop.getContext("2d", { willReadFrequently: true })!;
    ctx.fillStyle = "white";
    ctx.fillRect(0, 0, crop.width, crop.height);
    ctx.drawImage(canvas, left + inset, top + inset, w, h, 12, 12, crop.width - 24, crop.height - 24);
    const pixels = ctx.getImageData(12, 12, crop.width - 24, crop.height - 24).data;
    if (!pixels.some((v, i) => i % 4 === 0 && v < 165)) return "";
    hasInk = true;
    return (await read(crop, numeric)).trim().replace(/\s+/gu, " ");
  };
  try {
    const heading = async (i: number) => compact(await cell(x[i], x[i+1], headerTop, rows[0]));
    const nameHeading = await heading(3), countHeading = await heading(4), amountHeading = await heading(5);
    if (!/^(상품명|물품명|품명|제품명)$/u.test(nameHeading) || countHeading !== "수량" || !/^거래액/u.test(amountHeading)) return null;
    const table: InventoryEvidenceTable = { sheet: page + "쪽", headerRow: 1, rows: [
      { row: 1, page, cells: ["거래일시", nameHeading, "수량", /VAT포함|부가세포함/iu.test(amountHeading) ? "거래액(VAT포함 원화)" : "거래액"] },
    ] };
    const figure = async (i: number, a: number, b: number) => {
      const first = await cell(x[i], x[i+1], a, b, true);
      if (!first) return "";
      return verifiedFigure(first, await cell(x[i], x[i+1], a, b, true, 1.35), i === 4);
    };
    for (let i = 1; i < rows.length; i++) {
      const top = rows[i-1], bottom = rows[i];
      hasInk = false;
      const name = await cell(x[3], x[4], top, bottom);
      const quantity = await figure(4, top, bottom);
      const amount = await figure(5, top, bottom);
      const parts = [];
      for (let k = 0; k < 3; k++) parts.push(await cell(x[k], x[k+1], top, bottom, true));
      if (!hasInk) continue;
      const date = parts.join("-");
      const row: InventoryEvidenceTableRow = { row: table.rows.length + 1, page,
        cells: [date, name, quantity, amount], nameRoleNeedsReview: true,
        region: { page, x: frame.x + frame.width * x[0] / canvas.width, width: frame.width * (x[7] - x[0]) / canvas.width,
          y: frame.y + frame.height * top / canvas.height, height: frame.height * (bottom - top) / canvas.height } };
      if (!/\p{L}/u.test(name) || /^[₩￦]?[\d,]+원?$/u.test(compact(name))) {
        row.uncertainCells = [1];
        row.unreadableName = true;
      }
      table.rows.push(row);
    }
    const footer = grid.footerRows ?? [];
    for (let i = 1; i < footer.length; i++) {
      const a = footer[i-1], b = footer[i];
      const label = compact(await cell(x[0], x[4], a, b));
      if (!/^(총거래액합계|배송비합계|할인금액|실제총결제금액)$/u.test(label)) continue;
      const amount = await figure(5, a, b);
      if (amount) table.rows.push({ row: table.rows.length + 1, page, cells: [label, amount] });
    }
    return { page, width: canvas.width, height: canvas.height, sourceFrame: frame, tokens: [],
      text: table.rows.map(row => row.cells.join("\t")).join("\n"), statementTable: table };
  } finally { crop.width = crop.height = 0; }
}
