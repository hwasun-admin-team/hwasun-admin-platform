import { describe, expect, it } from "vitest";
import { strFromU8, unzipSync } from "fflate";
import { workTemplates } from "../src/work-forms-catalog";
import { templateFile } from "../src/work-forms-export";

async function read(file: File) {
  const zip = unzipSync(new Uint8Array(await file.arrayBuffer()));
  return {
    paths: Object.keys(zip),
    book: strFromU8(zip["xl/workbook.xml"]),
    sheet: strFromU8(zip["xl/worksheets/sheet1.xml"]),
  };
}

describe("blank XLSX work forms", () => {
  for (const template of workTemplates) {
    it(`exports an editable A4 page for ${template.id}`, async () => {
      const file = templateFile(template);
      expect(file.name).toBe(template.title + ".xlsx");
      expect(file.type).toBe("application/vnd.openxmlformats-officedocument.spreadsheetml.sheet");
      const { paths, book, sheet } = await read(file);
      expect(paths.sort()).toEqual([
        "[Content_Types].xml", "_rels/.rels", "xl/_rels/workbook.xml.rels", "xl/styles.xml",
        "xl/workbook.xml", "xl/worksheets/sheet1.xml",
      ]);
      expect(sheet).toContain('paperSize="9" orientation="portrait" fitToWidth="1" fitToHeight="1"');
      expect(sheet).toContain('<pageSetUpPr fitToPage="1"/>');
      expect(sheet).not.toMatch(/sheetProtection|hyperlink|<v>.+?<\/v>/);
      const width = String.fromCharCode(64 + Math.max(template.columns.length, 4));
      const rows = [...sheet.matchAll(/<row r="(\d+)" ht="(\d+)"/g)];
      expect(rows.reduce((sum, row) => sum + Number(row[2]), 0)).toBeLessThanOrEqual(740);
      expect(book).toContain(`'업무서식'!$A$1:$${width}$${rows.length}`);
      const labels = [...sheet.matchAll(/<t>(.*?)<\/t>/g)].map(m => m[1]);
      const calculations = ["expense", "budget", "supplies"].includes(template.id);
      expect(labels).toEqual([template.title, template.description, ...template.fields, ...template.columns,
        ...(calculations ? ["합계", expect.any(String)] : []), ...template.notes, ...template.sign]);
      if (!calculations) expect(sheet).not.toContain("<f>");
      const first = 5 + Math.ceil(template.fields.length / 2);
      for (let r = first; r < first + template.rows; r++) {
        expect(sheet).toContain(`<c r="A${r}" s="4"/>`);
        expect(sheet).toContain(`<c r="${width}${r}" `);
      }
    });
  }

  it.each([
    ["supplies", "E", "C8*D8", "E8:E15"],
    ["budget", "F", "C7-D7-E7", "F7:F16"],
    ["expense", "E", "C8-D8", "E8:E13"],
  ])("guards incomplete amounts and totals only data rows for %s", async (id, col, expression, range) => {
    const form = workTemplates.find(t => t.id === id)!;
    const { sheet } = await read(templateFile(form));
    expect(sheet).toContain(`<c r="${range.split(":")[0]}" s="7" t="str"><f>IF(COUNTA(`);
    expect(sheet).toContain(`,${expression},"입력 확인"))</f>`);
    expect(sheet.match(/IF\(COUNTA\(/g)).toHaveLength(form.rows);
    expect(sheet).toContain(`IF(COUNTIF(${range},"입력 확인")&gt;0,"입력 확인",IF(COUNT(${range})=0,"",SUM(${range})))`);
    expect(sheet).not.toContain(`SUM(${col}:${col})`);
  });

  it("keeps catalog text literal and never applies a financial formula to reordered columns", async () => {
    const original = workTemplates.find(t => t.id === "budget")!;
    const swapped = { ...original, title: "=1+2<&>", columns: [...original.columns].reverse() };
    const { sheet } = await read(templateFile(swapped));
    expect(sheet).toContain("<t>=1+2&lt;&amp;&gt;</t>");
    expect(sheet).not.toContain("<f>");
  });
});
