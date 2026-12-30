import { readFileSync } from "node:fs";
import { beforeAll, expect, it } from "vitest";
import { HwpDocument, initSync } from "@rhwp/core";
import { strFromU8, unzipSync } from "fflate";
import { hangulTemplateFile } from "../src/work-form-hangul";
import { workTemplates } from "../src/work-forms-catalog";
import { inspectFoundationFile } from "../src/foundation-file-import";

beforeAll(() => {
  initSync({ module: readFileSync("node_modules/@rhwp/core/rhwp_bg.wasm") });
});

it("2학기 원본 운영계획서의 병합 구조와 18개 강의 행이 한 페이지에 들어간다", () => {
  const data = readFileSync("public/forms/course-plan-18.hwpx");
  const doc = new HwpDocument(data);
  try {
    const table = [0, 0, 2] as const;
    expect(doc.pageCount()).toBe(1);
    expect(JSON.parse(doc.getTableDimensions(...table))).toMatchObject({ rowCount: 27, colCount: 9 });
    const cells: {row:number; colSpan:number}[] = JSON.parse(doc.getTableCellBboxes(...table));
    for (let lesson = 1; lesson <= 18; lesson++) {
      const cell = 27 + (lesson - 1) * 4;
      expect(doc.getTextInCell(...table, cell, 0, 0, String(lesson).length)).toBe(String(lesson));
      expect(JSON.parse(doc.getCellProperties(...table, cell))).toMatchObject({
        fillType: "solid", fillColor: "#d9d9d9",
      });
      expect(cells.filter(item => item.row === 7 + lesson).map(item => item.colSpan)).toEqual([1,2,4,2]);
      expect(JSON.parse(doc.getCellProperties(...table, cell + 3))).toMatchObject({
        width: 12838, borderRight: { type: 1, color: "#000000" },
      });
    }
    expect(doc.getTextInCell(...table, 99, 0, 0, 5)).toBe("기대효과:");
    doc.insertTextInCell(...table, 97, 0, 0, "마지막 회차");
    expect(doc.getCellParagraphLength(...table, 97, 0)).toBe(6);
  } finally { doc.free(); }
});

const longTitles = [48, 120].map(size => ({
  ...workTemplates.find(t => t.rows === 14)!,
  title: "교육활동운영지원".repeat(15).slice(0, size),
}));

it.each([...workTemplates, ...longTitles])("$title · 한글에서 수정할 수 있는 A4 빈 서식", async t => {
  const file = await hangulTemplateFile(t);
  expect(file.name).toBe(t.title + ".hwpx");
  const data = new Uint8Array(await file.arrayBuffer());
  expect(file.type).toBe("application/vnd.hancom.hwpx");
  expect(inspectFoundationFile(file.name, data).mime).toBe(file.type);
  const parts = unzipSync(data);
  expect(strFromU8(parts.mimetype)).toBe("application/hwp+zip");
  const section = strFromU8(parts["Contents/section0.xml"]);
  for (const label of ["화순장애인평생교육원", t.title, t.description, ...t.fields, ...t.columns, ...t.notes, ...t.sign])
    expect(section).toContain(label);
  const doc = new HwpDocument(data);
  try {
    expect(doc.pageCount()).toBe(1);
    expect(JSON.parse(doc.getPageDef(0))).toMatchObject({ width:59528, height:84186, landscape:false });
    const shapes = [[t.fields.length/2, 4], [t.rows+1, t.columns.length], [t.notes.length, 2], [1, t.sign.length*2]];
    let bottom = 0;
    shapes.forEach(([rowCount,colCount], i) => {
      const p = i + 3;
      expect(JSON.parse(doc.getTableDimensions(0, p, 0))).toMatchObject({rowCount,colCount});
      const bounds = JSON.parse(doc.getTableBBox(0, p, 0));
      expect(bounds.pageIndex).toBe(0);
      expect(bounds.y).toBeGreaterThanOrEqual(bottom);
      expect(bounds.x).toBeGreaterThan(45);
      expect(bounds.x+ bounds.width).toBeLessThan(750);
      bottom = bounds.y + bounds.height;
      const index = i === 1 ? colCount : 1;
      expect(doc.getCellParagraphLength(0, p, 0, index, 0)).toBe(0);
      expect(JSON.parse(doc.getCellProperties(0, p, 0, index))).toMatchObject({cellProtect:false});
    });
    expect(bottom).toBeLessThan(1070);
    doc.insertTextInCell(0, 4, 0, t.columns.length, 0, 0, "시험");
    const reopened = new HwpDocument(doc.exportHwpx());
    try {
      expect(reopened.getCellParagraphLength(0, 4, 0, t.columns.length, 0)).toBe(2);
      expect(reopened.pageCount()).toBe(1);
    } finally { reopened.free(); }
  } finally { doc.free(); }
});
