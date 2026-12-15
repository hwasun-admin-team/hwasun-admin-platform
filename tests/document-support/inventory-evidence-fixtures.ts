import { PDFDocument, PageSizes, StandardFonts } from "pdf-lib";

/** Invented test evidence, generated in memory and never uploaded as user data. */
export async function syntheticStatementPdf({ omitSpec = false, omitPrice = false } = {}): Promise<Uint8Array> {
  const document = await PDFDocument.create();
  const fixedDate = new Date("2031-04-09T00:00:00.000Z");
  document.setTitle("SYNTHETIC INVENTORY STATEMENT");
  document.setAuthor("SYNTHETIC_TEST_FIXTURE");
  document.setCreator("SYNTHETIC_TEST_FIXTURE");
  document.setProducer("SYNTHETIC_TEST_FIXTURE");
  document.setCreationDate(fixedDate);
  document.setModificationDate(fixedDate);
  const page = document.addPage(PageSizes.A4);
  const font = await document.embedFont(StandardFonts.Helvetica);
  const metadata = [
    "SYNTHETIC INVENTORY STATEMENT",
    "date: 2031-04-09",
    "vendor: SYNTHETIC_VENDOR",
  ];
  metadata.forEach((text, index) => {
    page.drawText(text, { x: 48, y: 780 - index * 26, size: 11, font });
  });
  const columns = [
    { x: 48, header: "name", value: "SYNTHETIC_PDF_ITEM" },
    { x: 250, header: "spec", value: "A4" },
    { x: 320, header: "quantity", value: "3" },
    { x: 400, header: "unitprice", value: "1200" },
    { x: 485, header: "amount", value: "3600" },
  ];
  for (const column of columns) {
    if (omitSpec && column.header === "spec" || omitPrice && ["unitprice", "amount"].includes(column.header)) continue;
    page.drawText(column.header, { x: column.x, y: 702, size: 11, font });
    page.drawText(column.value, { x: column.x, y: 676, size: 11, font });
  }
  if (!omitPrice) page.drawText("total: 3600", { x: 48, y: 650, size: 11, font });
  return document.save({ useObjectStreams: false });
}

const encoder = new TextEncoder();

function crc32(bytes: Uint8Array): number {
  let checksum = 0xffffffff;
  for (const byte of bytes) {
    checksum ^= byte;
    for (let bit = 0; bit < 8; bit++) {
      checksum = (checksum >>> 1) ^ ((checksum & 1) ? 0xedb88320 : 0);
    }
  }
  return (checksum ^ 0xffffffff) >>> 0;
}

function concatenate(parts: Uint8Array[]): Uint8Array {
  const bytes = new Uint8Array(parts.reduce((total, part) => total + part.length, 0));
  let offset = 0;
  for (const part of parts) {
    bytes.set(part, offset);
    offset += part.length;
  }
  return bytes;
}

/** A complete stored ZIP, including local entries, CRCs, and its central directory. */
function zipEntries(entries: [string, string][]): Uint8Array {
  const localParts: Uint8Array[] = [];
  const centralParts: Uint8Array[] = [];
  let localOffset = 0;
  for (const [path, content] of entries) {
    const name = encoder.encode(path);
    const body = encoder.encode(content);
    const checksum = crc32(body);
    const local = new Uint8Array(30 + name.length);
    const localView = new DataView(local.buffer);
    localView.setUint32(0, 0x04034b50, true);
    localView.setUint16(4, 20, true);
    localView.setUint16(6, 0x0800, true);
    localView.setUint16(12, 0x0021, true); // Deterministic DOS date: 1980-01-01.
    localView.setUint32(14, checksum, true);
    localView.setUint32(18, body.length, true);
    localView.setUint32(22, body.length, true);
    localView.setUint16(26, name.length, true);
    local.set(name, 30);
    localParts.push(local, body);

    const central = new Uint8Array(46 + name.length);
    const centralView = new DataView(central.buffer);
    centralView.setUint32(0, 0x02014b50, true);
    centralView.setUint16(4, 20, true);
    centralView.setUint16(6, 20, true);
    centralView.setUint16(8, 0x0800, true);
    centralView.setUint16(14, 0x0021, true);
    centralView.setUint32(16, checksum, true);
    centralView.setUint32(20, body.length, true);
    centralView.setUint32(24, body.length, true);
    centralView.setUint16(28, name.length, true);
    centralView.setUint32(42, localOffset, true);
    central.set(name, 46);
    centralParts.push(central);
    localOffset += local.length + body.length;
  }
  const central = concatenate(centralParts);
  const end = new Uint8Array(22);
  const endView = new DataView(end.buffer);
  endView.setUint32(0, 0x06054b50, true);
  endView.setUint16(8, entries.length, true);
  endView.setUint16(10, entries.length, true);
  endView.setUint32(12, central.length, true);
  endView.setUint32(16, localOffset, true);
  return concatenate([...localParts, central, end]);
}

/** Synthetic purchase sheet; formula strings have cached values and must never be evaluated. */
export function syntheticStatementXlsx(): Uint8Array {
  const xml = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>';
  const main = "http://schemas.openxmlformats.org/spreadsheetml/2006/main";
  const relationships = "http://schemas.openxmlformats.org/package/2006/relationships";
  const documentRelationships = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
  const strings = [
    "SYNTHETIC STATEMENT", "상호", "SYNTHETIC_VENDOR", "2500원",
    "코드", "품명", "규격", "단위", "수량", "단가", "금액", "비고",
    "001", "SYNTHETIC_XLSX_ITEM", "A4", "개", "SYNTHETIC_ONLY", "합계", "거래일", "공급자", "합계금액",
  ];
  const sharedCell = (reference: string, index: number) => `<c r="${reference}" t="s"><v>${index}</v></c>`;
  const serialDate = (Date.UTC(2031, 3, 9) - Date.UTC(1899, 11, 30)) / 86_400_000;
  return zipEntries([
    ["[Content_Types].xml", `${xml}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/><Override PartName="/xl/sharedStrings.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sharedStrings+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/></Types>`],
    ["_rels/.rels", `${xml}<Relationships xmlns="${relationships}"><Relationship Id="rId1" Type="${documentRelationships}/officeDocument" Target="xl/workbook.xml"/></Relationships>`],
    ["xl/workbook.xml", `${xml}<workbook xmlns="${main}" xmlns:r="${documentRelationships}"><bookViews><workbookView/></bookViews><sheets><sheet name="SYNTHETIC_STATEMENT" sheetId="1" r:id="rId1"/></sheets><calcPr calcId="191029" fullCalcOnLoad="0"/></workbook>`],
    ["xl/_rels/workbook.xml.rels", `${xml}<Relationships xmlns="${relationships}"><Relationship Id="rId1" Type="${documentRelationships}/worksheet" Target="worksheets/sheet1.xml"/><Relationship Id="rId2" Type="${documentRelationships}/styles" Target="styles.xml"/><Relationship Id="rId3" Type="${documentRelationships}/sharedStrings" Target="sharedStrings.xml"/></Relationships>`],
    ["xl/sharedStrings.xml", `${xml}<sst xmlns="${main}" count="${strings.length}" uniqueCount="${strings.length}">${strings.map(value => `<si><t>${value}</t></si>`).join("")}</sst>`],
    ["xl/styles.xml", `${xml}<styleSheet xmlns="${main}"><fonts count="1"><font><sz val="11"/><name val="Calibri"/></font></fonts><fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills><borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="2"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/><xf numFmtId="14" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/></cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>`],
    ["xl/worksheets/sheet1.xml", `${xml}<worksheet xmlns="${main}"><dimension ref="A1:H12"/><sheetViews><sheetView workbookViewId="0"/></sheetViews><sheetFormatPr defaultRowHeight="15"/><sheetData><row r="1">${sharedCell("A1", 0)}</row><row r="2">${sharedCell("C2", 19)}</row><row r="3">${sharedCell("A3", 18)}<c r="B3" s="1"><v>${serialDate}</v></c></row><row r="4">${sharedCell("C4", 1)}${sharedCell("D4", 2)}</row><row r="9">${sharedCell("A9", 20)}${sharedCell("B9", 3)}</row><row r="10">${["A", "B", "C", "D", "E", "F", "G", "H"].map((column, index) => sharedCell(`${column}10`, index + 4)).join("")}</row><row r="11">${sharedCell("A11", 12)}${sharedCell("B11", 13)}${sharedCell("C11", 14)}${sharedCell("D11", 15)}<c r="E11"><v>2</v></c><c r="F11"><v>1250</v></c><c r="G11"><f>SUM(E11*F11)</f><v>2500</v></c>${sharedCell("H11", 16)}</row><row r="12">${sharedCell("B12", 17)}<c r="G12"><f>SUM(G11:G11)</f><v>2500</v></c></row></sheetData></worksheet>`],
  ]);
}
