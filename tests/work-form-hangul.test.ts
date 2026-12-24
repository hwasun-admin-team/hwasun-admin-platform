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
