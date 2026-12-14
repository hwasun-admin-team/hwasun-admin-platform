import { expect, it, vi } from "vitest";
import { statementGrid } from "../src/receipt-ruled-grid";
import { verifiedFigure, readRuledStatement } from "../src/receipt-ruled-statement";
import { parseInventoryEvidenceTables } from "../src/inventory-evidence-parser";

function synthetic(scale = 1, count = 14, parts = [0, 22, 38, 53, 359, 401, 479, 538], broken = false) {
  const width = Math.round(650 * scale), height = Math.round(900 * scale);
  const data = new Uint8ClampedArray(width * height * 4).fill(255);
  const mark = (x: number, y: number) => {
    const i = (y * width + x) * 4;
    data[i] = data[i + 1] = data[i + 2] = 148;
  };
  const columns = parts.map(n => Math.round((n + 68) * scale));
  const headerTop = Math.round(187 * scale);
  const rows = [Math.round(213 * scale)];
  for (let i = 0; i < count; i++) rows.push(rows.at(-1)! + Math.round((i % 4 === 1 ? 32.5 : 23) * scale));
  const footerRows = Array.from({length:5}, (_, i) => rows.at(-1)! + Math.round(23 * i * scale));
  const thickness = Math.floor(scale) >= 2 ? 1 : 0;
  for (const y of [headerTop - 35, headerTop, ...rows, ...footerRows.slice(1)]) {
    for (let x = columns[0]; x <= columns[7]; x++) for (let j = -thickness; j <= thickness; j++) mark(x, y + j);
  }
  columns.forEach((x, index) => {
    const top = index === 1 || index === 2 ? rows[0] : headerTop;
    const bottom = index >= 1 && index <= 3 ? rows.at(-1)! : footerRows.at(-1)!;
    for (let y = top; y <= bottom; y++) {
      if (broken && index === 5 && y > rows[4] && y < rows[5]) continue;
      for (let j = -thickness; j <= thickness; j++) mark(x + j, y);
    }
  });
  for (let y = rows[0] + 2; y < rows[1] - 1; y++) mark(columns[3] + 4, y);
  for (const y of rows.slice(0, -2)) {
    for (let x = columns[3] + 7; x < columns[4] - 30; x += 5) for (let j = 4; j < 13; j++) mark(x, y + j);
  }
  const canvas = { width, height, getContext: () => ({ getImageData: () => ({data}) }) } as unknown as HTMLCanvasElement;
  return { canvas, grid: {columns, headerTop, rows, footerRows} };
}

it("separates the merged header, wrapped items, last empty row and four footer rows", () => {
  const {canvas,grid} = synthetic();
  expect(statementGrid(canvas)).toEqual(grid);
});

it("tracks shifted boundaries, a different scale and as few as three items", () => {
  const {canvas,grid} = synthetic(2.3, 3, [0, 24, 40, 56, 351, 397, 474, 537]);
  expect(statementGrid(canvas)).toEqual(grid);
});

it("does not truncate a broken grid or guess the roles of unrelated columns", () => {
  expect(statementGrid(synthetic(1, 2).canvas)).toBeNull();
  expect(statementGrid(synthetic(1, 6, [0, 23, 40, 53, 288, 351, 478, 538]).canvas)).toBeNull();
  expect(statementGrid(synthetic(1, 9, undefined, true).canvas)).toBeNull();
});

it("keeps unread, contradictory and signed figures out of price calculations", () => {
  expect(verifiedFigure("1,200", "1200")).toBe("1200");
  for (const value of ["", "10,00", "-1200", "12.00", "₩1,200", "1200원", "l200"]) {
    expect(verifiedFigure(value, value)).toBe("");
  }
  expect(verifiedFigure("1200", "1,700")).toBe("");
  expect(verifiedFigure("0", "0", true)).toBe("");
});

it("checks column titles, preserves a wrapped name and holds a disputed quantity on its own row", async () => {
  const { canvas, grid } = synthetic(1, 3);
  const context = { fillRect() {}, drawImage() {}, getImageData: () => ({ data: new Uint8ClampedArray([0,0,0,255]) }) };
  vi.stubGlobal("document", { createElement: () => ({ getContext: () => context }) });
  try {
    const frame = { x: .1, y: .05, width: .85, height: .9 };
    expect(await readRuledStatement(canvas, grid, 1, frame, async () => "다른문서")).toBeNull();
    const input = ["상품명", "수량", "거래액", "합성 공책", "2", "2", "4,000", "4000", "2026", "01", "02",
      "합성\n연필", "3", "8", "6000", "6000", "2026", "01", "02",
      "5,000원", "1", "1", "5000", "5000", "2026", "01", "02", "총 거래액 합계", "15000", "15000"];
    const page = await readRuledStatement(canvas, grid, 1, frame, async () => input.shift() ?? "");
    const table = page!.statementTable;
    const preview = parseInventoryEvidenceTables([table], { format: "table" });
    expect(preview.lines).toHaveLength(3);
    expect(preview.lines[0]).toMatchObject({ name: "합성 공책", quantity: 2, unitPrice: 2000 });
    expect(preview.lines[1]).toMatchObject({ name: "합성 연필", quantity: null, unitPrice: null });
    expect(preview.lines[2].evidence?.unconfirmedFields).toContain("name");
    expect(table.rows[2].region!.y).toBeGreaterThan(table.rows[1].region!.y);
    expect(preview.evidence?.itemAmount).toBe(15000);
  } finally { vi.unstubAllGlobals(); }
});
