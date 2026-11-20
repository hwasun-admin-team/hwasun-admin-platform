import { describe, expect, it, vi } from "vitest";
import { deflateRawSync } from "node:zlib";
import { readInventoryWorkbook } from "../src/inventory-evidence-workbook";
import { parseInventoryEvidenceTables } from "../src/inventory-evidence-parser";

const encode = (value: string) => new TextEncoder().encode(value);
function crc(bytes: Uint8Array) {
  let value = 0xffffffff;
  for (const byte of bytes) { value ^= byte; for (let bit = 0; bit < 8; bit++) value = value & 1 ? 0xedb88320 ^ value >>> 1 : value >>> 1; }
  return (value ^ 0xffffffff) >>> 0;
}
type Part = { name: string; text: string; deflate?: boolean; wrongCrc?: boolean };
function zip(parts: Part[]) {
  const localParts: Uint8Array[] = [], centralParts: Uint8Array[] = [];
  let offset = 0;
  for (const part of parts) {
    const name = encode(part.name), bytes = encode(part.text), packed = part.deflate ? new Uint8Array(deflateRawSync(bytes)) : bytes, checksum = part.wrongCrc ? crc(bytes) ^ 1 : crc(bytes);
    const local = new Uint8Array(30 + name.length + packed.length), l = new DataView(local.buffer);
    l.setUint32(0, 0x04034b50, true); l.setUint16(4, 20, true); l.setUint16(8, part.deflate ? 8 : 0, true); l.setUint32(14, checksum, true);
    l.setUint32(18, packed.length, true); l.setUint32(22, bytes.length, true); l.setUint16(26, name.length, true); local.set(name, 30); local.set(packed, 30 + name.length);
    const central = new Uint8Array(46 + name.length), c = new DataView(central.buffer);
    c.setUint32(0, 0x02014b50, true); c.setUint16(4, 20, true); c.setUint16(6, 20, true); c.setUint16(10, part.deflate ? 8 : 0, true); c.setUint32(16, checksum, true);
    c.setUint32(20, packed.length, true); c.setUint32(24, bytes.length, true); c.setUint16(28, name.length, true); c.setUint32(42, offset, true); central.set(name, 46);
    localParts.push(local); centralParts.push(central); offset += local.length;
  }
  const size = centralParts.reduce((sum, p) => sum + p.length, 0), end = new Uint8Array(22), e = new DataView(end.buffer);
  e.setUint32(0, 0x06054b50, true); e.setUint16(8, parts.length, true); e.setUint16(10, parts.length, true); e.setUint32(12, size, true); e.setUint32(16, offset, true);
  const out = new Uint8Array(offset + size + end.length); let at = 0;
  for (const part of [...localParts, ...centralParts, end]) { out.set(part, at); at += part.length; }
  return out;
}
const sheet = (rows: string) => '<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>' + rows + "</sheetData></worksheet>";
const cell = (ref: string, value: string) => `<c r="${ref}" t="inlineStr"><is><t>${value}</t></is></c>`;
function parts(sheets = [sheet('<row r="1">' + cell("A1", "합성 품목") + "</row>")], options: { date1904?: boolean; styles?: string; strings?: string; links?: string; deflate?: boolean } = {}): Part[] {
  return [
    { name: "[Content_Types].xml", text: '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"/>' },
    { name: "xl/workbook.xml", text: '<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">' + (options.date1904 ? '<workbookPr date1904="1"/>' : "") + "<sheets>" + sheets.map((_, index) => `<sheet name="합성 표 ${index + 1}" sheetId="${index + 1}" r:id="rId${index + 1}"/>`).join("") + "</sheets></workbook>" },
    { name: "xl/_rels/workbook.xml.rels", text: "<Relationships>" + sheets.map((_, index) => `<Relationship Id="rId${index + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${index + 1}.xml"/>`).join("") + (options.links || "") + "</Relationships>" },
    ...sheets.map((text, index) => ({ name: `xl/worksheets/sheet${index + 1}.xml`, text, deflate: options.deflate })),
    ...(options.styles ? [{ name: "xl/styles.xml", text: options.styles }] : []),
    ...(options.strings ? [{ name: "xl/sharedStrings.xml", text: options.strings }] : []),
  ];
}
const styles = '<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><numFmts count="2"><numFmt numFmtId="165" formatCode="000000"/><numFmt numFmtId="166" formatCode="yyyy-mm-dd"/></numFmts><cellXfs count="4"><xf numFmtId="0"/><xf numFmtId="14"/><xf numFmtId="165"/><xf numFmtId="166"/></cellXfs></styleSheet>';

describe("bounded inventory evidence workbook", () => {
  it("maps the inventory template through the workbook reader to reviewable source facts", async () => {
    const headers = ["연번", "고유번호", "물품명", "규격", "수량", "단가", "금액", "보관 위치", "구분(물품분류)"];
    const values = ["41", "00110041a", "색연필", "12색", "3", "150", "450", "교육실 1", "교육 > 수업 재료"];
    const xml = sheet([headers, values].map((fields, index) => {
      const row = index + 1;
      return '<row r="' + row + '">' + fields.map((value, col) => cell(String.fromCharCode(65 + col) + row, value)).join("") + "</row>";
    }).join(""));
    const preview = parseInventoryEvidenceTables(await readInventoryWorkbook(zip(parts([xml]))));
    expect(preview.lines[0]).toMatchObject({ name: "색연필", spec: "12색", quantity: 3, unitPrice: 150,
      category: "교육 > 수업 재료", categorySource: "explicit", location: "교육실 1",
      evidence: { source: { sheet: "합성 표 1", row: 2 }, productCode: "00110041a", lineAmount: 450 } });
    expect(preview.lines[0]).not.toHaveProperty("serial");
    expect(preview.lines[0]).not.toHaveProperty("productCode");
  });

  it.each([false, true])("reads every source sheet and preserves sparse coordinates (deflate=%s)", async deflate => {
    const first = sheet('<row r="3">' + cell("A3", "품명") + cell("C3", "수량") + '</row><row r="11"><c r="A11" t="s"><v>0</v></c><c r="C11"><v>2</v></c><c r="F11"><v>500</v></c><c r="G11"><f>SUM(C11*F11)</f><v>1000</v></c></row>');
    const second = sheet('<row r="10000">' + cell("B10000", "다른 합성 품목") + "</row>");
    const result = await readInventoryWorkbook(zip(parts([first, second], { deflate, strings: '<sst xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><si><r><t>합성 </t></r><r><t>&lt;물품&gt;</t></r></si></sst>' })));
    expect(result).toHaveLength(2);
    expect(result[0].rows[0]).toEqual({ row: 3, cells: ["품명", "", "수량"] });
    expect(result[0].rows[1]).toEqual({ row: 11, cells: ["합성 <물품>", "", "2", "", "", "500", ""], formulaCells: { 6: { expression: "SUM(C11*F11)", cachedValue: "1000" } } });
    expect(result[1].rows).toEqual([{ row: 10000, cells: ["", "다른 합성 품목"] }]);
  });

  it("uses explicit Excel date formats and preserves zero-formatted source codes", async () => {
    const xml = sheet('<row r="1"><c r="A1" s="1"><v>1</v></c><c r="B1" s="3"><v>61.75</v></c><c r="C1" s="2"><v>19</v></c><c r="D1"><v>61</v></c><c r="E1" t="d"><v>2031-04-09T12:30:00Z</v></c></row>');
    const result = await readInventoryWorkbook(zip(parts([xml], { styles })));
    expect(result[0].rows[0].cells).toEqual(["1900-01-01", "1900-03-01", "000019", "61", "2031-04-09"]);
    const mac = await readInventoryWorkbook(zip(parts([sheet('<row r="1"><c r="A1" s="1"><v>0</v></c></row>')], { styles, date1904: true })));
    expect(mac[0].rows[0].cells[0]).toBe("1904-01-01");
  });

  it("refuses Excel's fictitious 1900 leap day rather than inventing a date", async () => {
    await expect(readInventoryWorkbook(zip(parts([sheet('<row r="1"><c r="A1" s="1"><v>60</v></c></row>')], { styles })))).rejects.toThrow("실제 달력");
  });

  it("keeps arbitrary formula caches distinct and never follows external relationships", async () => {
    const request = vi.spyOn(globalThis, "fetch").mockRejectedValue(new Error("No external requests"));
    try {
      const source = sheet('<row r="4"><c r="A4"><f>WEBSERVICE(&quot;https://example.invalid/source&quot;)</f><v>9000</v></c><c r="B4"><f t="shared" si="0"/><v>1000</v></c></row>');
      const result = await readInventoryWorkbook(zip(parts([source], { links: '<Relationship Id="external" Type="externalLink" TargetMode="External" Target="https://example.invalid/private"/>' })));
      expect(result[0].rows[0].cells).toEqual(["", ""]);
      expect(result[0].rows[0].formulaCells?.[0]).toEqual({ expression: 'WEBSERVICE("https://example.invalid/source")', cachedValue: "9000" });
      expect(result[0].rows[0].formulaCells?.[1]).toEqual({ expression: "", cachedValue: "1000" });
      expect(request).not.toHaveBeenCalled();
    } finally { request.mockRestore(); }
  });

  it("snapshots input bytes and cancels before returning private workbook contents", async () => {
    const bytes = zip(parts()), reading = readInventoryWorkbook(bytes); bytes.fill(0);
    expect((await reading)[0].rows[0].cells[0]).toBe("합성 품목");
    const stop = new AbortController(), pending = readInventoryWorkbook(zip(parts()), stop.signal); stop.abort();
    await expect(pending).rejects.toMatchObject({ name: "AbortError" });
    await expect(readInventoryWorkbook(zip(parts()), stop.signal)).rejects.toMatchObject({ name: "AbortError" });
  });

  it("resolves same-row shared multiplication candidates and revalidates every cached amount", async () => {
    const header = '<row r="6">' + ["코드", "품명", "규격", "단위", "수량", "단가", "금액"].map((v, i) => cell(String.fromCharCode(65 + i) + "6", v)).join("") + "</row>";
    const values = [[3, 500, 1500], [2, 700, 1400], [1, 800, 800]];
    const rows = values.map(([quantity, price, amount], index) => {
      const row = index + 7;
      return `<row r="${row}">` + cell(`A${row}`, String(index + 1)) + cell(`B${row}`, "합성 공유 수식 품목 " + index) + cell(`D${row}`, "개") + `<c r="E${row}"><v>${quantity}</v></c><c r="F${row}"><v>${price}</v></c><c r="G${row}">` + (index === 0 ? '<f t="shared" si="2" ref="G7:G9">SUM(E7*F7)</f>' : '<f t="shared" si="2"/>') + `<v>${amount}</v></c></row>`;
    }).join("");
    const tables = await readInventoryWorkbook(zip(parts([sheet(header + rows)])));
    expect(tables[0].rows.slice(1).map(row => row.formulaCells?.[6]?.expression)).toEqual(["SUM(E7*F7)", "SUM(E8*F8)", "SUM(E9*F9)"]);
    expect(tables[0].rows.slice(1).map(row => row.cells[6])).toEqual(["", "", ""]);
    const preview = parseInventoryEvidenceTables(tables, { format: "barozon" });
    expect(preview.lines.map(line => line.evidence?.lineAmount)).toEqual([1500, 1400, 800]);
    tables[0].rows[2].formulaCells![6].cachedValue = "1500";
    expect(parseInventoryEvidenceTables(tables, { format: "barozon" }).lines[1].evidence?.lineAmount).toBeNull();
  });

  it("preserves absolute row and column references rather than treating them as relative operands", async () => {
    const xml = sheet('<row r="4"><c r="G4"><f t="shared" si="0" ref="G4:H5">SUM($E4*F$4)</f><v>1</v></c></row><row r="5"><c r="G5"><f t="shared" si="0"/><v>2</v></c><c r="H5"><f t="shared" si="0"/><v>3</v></c></row>');
    const result = await readInventoryWorkbook(zip(parts([xml])));
    expect(result[0].rows[1].formulaCells?.[6].expression).toBe("SUM($E5*F$4)");
    expect(result[0].rows[1].formulaCells?.[7].expression).toBe("SUM($E5*G$4)");
  });

  it.each([
    ['SUM(E4:F4)', 'G4:G5'],
    ['WEBSERVICE(&quot;https://example.invalid/source&quot;)', 'G4:G5'],
    ['SUM(E4*F4)', 'G9:G10'],
    ['SUM(E4*F4)', 'G5:G4'],
  ])("leaves unsupported shared expressions or invalid ranges unverified: %s / %s", async (expression, range) => {
    const xml = sheet(`<row r="4"><c r="G4"><f t="shared" si="0" ref="${range}">${expression}</f><v>1</v></c></row><row r="5"><c r="G5"><f t="shared" si="0"/><v>2</v></c></row>`);
    const tables = await readInventoryWorkbook(zip(parts([xml])));
    expect(tables[0].rows.map(row => row.formulaCells?.[6].expression)).toEqual(["", ""]);
  });

  it("does not resolve out-of-range followers, ambiguous anchors or another sheet's shared index", async () => {
    const outside = sheet('<row r="4"><c r="G4"><f t="shared" si="0" ref="G4:G5">E4*F4</f><v>1</v></c></row><row r="6"><c r="G6"><f t="shared" si="0"/><v>2</v></c></row>');
    const foreign = sheet('<row r="5"><c r="G5"><f t="shared" si="0"/><v>3</v></c></row>');
    const tables = await readInventoryWorkbook(zip(parts([outside, foreign])));
    expect(tables[0].rows[0].formulaCells?.[6].expression).toBe("E4*F4");
    expect(tables[0].rows[1].formulaCells?.[6].expression).toBe("");
    expect(tables[1].rows[0].formulaCells?.[6].expression).toBe("");
    const duplicates = sheet('<row r="4"><c r="G4"><f t="shared" si="0" ref="G4:G5">E4*F4</f><v>1</v></c></row><row r="5"><c r="G5"><f t="shared" si="0" ref="G4:G5">E5*F5</f><v>2</v></c></row>');
    expect((await readInventoryWorkbook(zip(parts([duplicates]))))[0].rows.map(row => row.formulaCells?.[6].expression)).toEqual(["", ""]);
  });

  it("rejects corrupt CRC, external worksheets and untrusted XML entities", async () => {
    const badCrc = parts(); badCrc[3].wrongCrc = true;
    await expect(readInventoryWorkbook(zip(badCrc))).rejects.toThrow();
    const external = parts(); external[2].text = external[2].text.replace('Target="worksheets/sheet1.xml"', 'TargetMode="External" Target="https://example.invalid/private"');
    await expect(readInventoryWorkbook(zip(external))).rejects.toThrow("외부 연결");
    await expect(readInventoryWorkbook(zip(parts(['<!DOCTYPE worksheet [<!ENTITY local "unsafe">]>' + sheet('<row r="1">' + cell("A1", "&local;") + "</row>")])))).rejects.toThrow("허용되지");
  });

  it("fails on sheet, row and column limits without returning a partial workbook", async () => {
    await expect(readInventoryWorkbook(zip(parts(Array.from({ length: 11 }, () => sheet("")))))).rejects.toThrow("10개 시트");
    await expect(readInventoryWorkbook(zip(parts([sheet(Array.from({ length: 1001 }, (_, i) => `<row r="${i + 1}"/>`).join(""))])))).rejects.toThrow("1,000행");
    await expect(readInventoryWorkbook(zip(parts([sheet('<row r="1">' + cell("AO1", "범위 밖 합성 품목") + "</row>")])))).rejects.toThrow("40개 열");
  });

  it("rejects text over the cell budget and malformed source coordinates", async () => {
    await expect(readInventoryWorkbook(zip(parts([sheet('<row r="1">' + cell("A1", "x".repeat(4097)) + "</row>")])))).rejects.toThrow("글자 수");
    await expect(readInventoryWorkbook(zip(parts([sheet('<row r="2">' + cell("A3", "불일치 합성 자료") + "</row>")])))).rejects.toThrow();
  });

  it("enforces the populated-workbook budget across different sheets", async () => {
    const column = (index: number) => index < 26 ? String.fromCharCode(65 + index) : "A" + String.fromCharCode(65 + index - 26);
    const grid = (count: number) => sheet(Array.from({ length: count }, (_, row) => `<row r="${row + 1}">` + Array.from({ length: 40 }, (_, col) => cell(column(col) + String(row + 1), "합성")).join("") + "</row>").join(""));
    await expect(readInventoryWorkbook(zip(parts([grid(250), grid(251)])))).rejects.toThrow("셀 수");
  });
});
