import { describe, expect, test, vi } from "vitest";
import { deflateRawSync } from "node:zlib";
import { foundationFilePreview, readFoundationFiles } from "../src/foundation-file-import";

const encode = (value: string) => new TextEncoder().encode(value);
function crc(bytes: Uint8Array) {
  let value = 0xffffffff;
  for (const byte of bytes) {
    value ^= byte;
    for (let bit = 0; bit < 8; bit++) value = value & 1 ? 0xedb88320 ^ value >>> 1 : value >>> 1;
  }
  return (value ^ 0xffffffff) >>> 0;
}
type Part = { name: string; text: string; deflate?: boolean; declaredSize?: number; wrongCrc?: boolean; flags?: number; unixMode?: number };
function zip(parts: Part[]) {
  const locals: Uint8Array[] = [], central: Uint8Array[] = [];
  let offset = 0;
  for (const part of parts) {
    const name = encode(part.name), bytes = encode(part.text), content = part.deflate ? new Uint8Array(deflateRawSync(bytes)) : bytes;
    const size = part.declaredSize ?? bytes.length, checksum = part.wrongCrc ? crc(bytes) ^ 1 : crc(bytes);
    const local = new Uint8Array(30 + name.length + content.length), l = new DataView(local.buffer);
    l.setUint32(0, 0x04034b50, true); l.setUint16(4, 20, true); l.setUint16(6, part.flags ?? 0, true);
    l.setUint16(8, part.deflate ? 8 : 0, true); l.setUint32(14, checksum, true);
    l.setUint32(18, content.length, true); l.setUint32(22, size, true); l.setUint16(26, name.length, true);
    local.set(name, 30); local.set(content, 30 + name.length); locals.push(local);
    const directory = new Uint8Array(46 + name.length), d = new DataView(directory.buffer);
    d.setUint32(0, 0x02014b50, true); d.setUint16(4, 3 << 8 | 20, true); d.setUint16(6, 20, true);
    d.setUint16(8, part.flags ?? 0, true); d.setUint16(10, part.deflate ? 8 : 0, true); d.setUint32(16, checksum, true);
    d.setUint32(20, content.length, true); d.setUint32(24, size, true); d.setUint16(28, name.length, true);
    d.setUint32(38, (part.unixMode ?? 0o100644) << 16, true); d.setUint32(42, offset, true);
    directory.set(name, 46); central.push(directory); offset += local.length;
  }
  const centralSize = central.reduce((sum, part) => sum + part.length, 0), end = new Uint8Array(22), e = new DataView(end.buffer);
  e.setUint32(0, 0x06054b50, true); e.setUint16(8, parts.length, true); e.setUint16(10, parts.length, true);
  e.setUint32(12, centralSize, true); e.setUint32(16, offset, true);
  const result = new Uint8Array(offset + centralSize + end.length); let position = 0;
  for (const part of [...locals, ...central, end]) { result.set(part, position); position += part.length; }
  return result;
}
const sheet = '<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData><row r="1"><c r="A1" t="s"><v>0</v></c><c r="B1" t="inlineStr"><is><t>요일</t></is></c></row><row r="2"><c r="A2" t="s"><v>1</v></c><c r="B2"><v>1</v></c><c r="C2"><f>SUM(1,2)</f><v>3</v></c></row></sheetData></worksheet>';
const strings = '<sst xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><si><t>프로그램</t></si><si><r><t>공예 &amp; </t></r><r><t>&lt;자료&gt;</t></r></si></sst>';
function parts(xml = sheet, deflate = false): Part[] {
  return [
    { name: "[Content_Types].xml", text: '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"/>' },
    { name: "xl/workbook.xml", text: '<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="기준" sheetId="1" r:id="rId1"/></sheets></workbook>' },
    { name: "xl/_rels/workbook.xml.rels", text: '<Relationships><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/></Relationships>' },
    { name: "xl/sharedStrings.xml", text: strings, deflate },
    { name: "xl/worksheets/sheet1.xml", text: xml, deflate },
  ];
}
const workbook = (items = parts()) => new File([zip(items).buffer], "기관 기준표.xlsx");

describe("bounded actual XLSX preview", () => {
  test.each([false, true])("reads inline/shared strings and keeps formulas literal (deflate=%s)", async deflate => {
    const result = await foundationFilePreview(workbook(parts(sheet, deflate)));
    expect(result?.kind).toBe("table");
    if (result?.kind !== "table") throw new Error("Expected a real worksheet table");
    expect(result.columns).toEqual(["프로그램", "요일", "열 3"]);
    expect(result.rows).toEqual([["공예 & <자료>", "1", "=SUM(1,2)"]]);
    expect(result.note).toContain("실행하지");
    expect(result.truncated).toBe(false);
  });

  test("keeps worksheet cells as plain text and never follows an external relationship", async () => {
    const request = vi.spyOn(globalThis, "fetch").mockRejectedValue(new Error("No network permitted"));
    try {
      const items = parts();
      items[2].text = items[2].text.replace("</Relationships>", '<Relationship Id="external" TargetMode="External" Target="https://example.invalid/private"/></Relationships>');
      const result = await foundationFilePreview(workbook(items));
      expect(result?.kind).toBe("table");
      expect(request).not.toHaveBeenCalled();
    } finally { request.mockRestore(); }
  });

  test("caps displayed rows and columns without expanding a sparse far-right cell", async () => {
    const rows = Array.from({ length: 230 }, (_, index) => '<row r="' + (index + 1) + '"><c r="A' + (index + 1) + '" t="inlineStr"><is><t>자료 ' + index + '</t></is></c><c r="XFD' + (index + 1) + '"><v>7</v></c></row>').join("");
    const result = await foundationFilePreview(workbook(parts("<worksheet><sheetData>" + rows + "</sheetData></worksheet>")));
    if (result?.kind !== "table") throw new Error("Expected bounded preview");
    expect(result.rows).toHaveLength(200);
    expect(result.columns.length).toBeLessThanOrEqual(30);
    expect(result.rows.every(row => row.length <= 30)).toBe(true);
    expect(result.truncated).toBe(true);
  });

  test.each([
    { name: "../outside.xml", text: "outside" },
    { name: "xl/workbook.xml", text: "<duplicate/>" },
    { name: "private-link", text: "target", unixMode: 0o120777 },
    { name: "encrypted.bin", text: "cipher", flags: 1 },
  ])("rejects unsafe archive member $name", async unsafe => {
    await expect(foundationFilePreview(workbook([...parts(), unsafe]))).rejects.toThrow();
  });

  test("rejects declared and real expansion beyond the bounded XML part size", async () => {
    const oversized = parts(); oversized[4].declaredSize = 9 * 1024 * 1024;
    await expect(foundationFilePreview(workbook(oversized))).rejects.toThrow();
    const forged = parts(); forged[4] = { name: "xl/worksheets/sheet1.xml", text: "<worksheet>" + "x".repeat(1024 * 1024) + "</worksheet>", deflate: true, declaredSize: 1024 };
    await expect(foundationFilePreview(workbook(forged))).rejects.toThrow();
  });

  test("rejects CRC failures, external XML entities, and excessive XML nesting", async () => {
    const damaged = parts(); damaged[4].wrongCrc = true;
    await expect(foundationFilePreview(workbook(damaged))).rejects.toThrow();
    await expect(foundationFilePreview(workbook(parts('<!DOCTYPE worksheet [<!ENTITY hidden SYSTEM "https://example.invalid/private">]><worksheet>&hidden;</worksheet>')))).rejects.toThrow();
    await expect(foundationFilePreview(workbook(parts("<worksheet>" + "<x>".repeat(70) + "</x>".repeat(70) + "</worksheet>")))).rejects.toThrow();
    await expect(foundationFilePreview(workbook(parts("<worksheet><sheetData><row><c><v>" + "&".repeat(65536) + "</v></c></row></sheetData></worksheet>")))).rejects.toThrow();
  });

  test("distinguishes OOXML Excel from an arbitrary ZIP and preserves a real HWPX container", async () => {
    const invalid = new File([zip([{ name: "notes.txt", text: "Not a workbook" }]).buffer], "renamed.xlsx");
    const hwpx = new File([zip([{ name: "Contents/header.xml", text: "<head/>" }, { name: "Contents/section0.xml", text: "<section/>" }]).buffer], "원본.hwpx");
    const result = await readFoundationFiles([invalid, hwpx], 1024 * 1024, () => true);
    expect(result?.accepted.map(file => file.kind)).toEqual(["hwpx"]);
    expect(result?.issues).toHaveLength(1);
  });

  test("uses workbook sheet order and skips hidden sheets rather than assuming sheet1", async () => {
    const items = parts();
    items[1].text = items[1].text.replace('<sheet name="기준"', '<sheet name="먼저" sheetId="2" r:id="rId2"/><sheet name="기준"');
    items[2].text = items[2].text.replace("</Relationships>", '<Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="/xl/worksheets/sheet2.xml"/></Relationships>');
    items.push({ name: "xl/worksheets/sheet2.xml", text: '<worksheet><sheetData><row r="1"><c r="A1" t="inlineStr"><is><t>먼저 표시할 표</t></is></c></row></sheetData></worksheet>' });
    const ordered = await foundationFilePreview(workbook(items));
    if (ordered?.kind !== "table") throw new Error("Expected ordered worksheet");
    expect(ordered.columns).toEqual(["먼저 표시할 표"]);
    items[1].text = items[1].text.replace('name="먼저"', 'state="hidden" name="먼저"');
    const visible = await foundationFilePreview(workbook(items));
    if (visible?.kind !== "table") throw new Error("Expected first visible worksheet");
    expect(visible.columns[0]).toBe("프로그램");
  });
});
