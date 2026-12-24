import { describe, expect, it } from "vitest";
import { strToU8, zipSync } from "fflate";
import { workTemplates } from "../src/work-forms-catalog";
import { templateFile } from "../src/work-forms-export";
import { readFormSheets } from "../src/work-form-preview-sheet";

const read = (file: File) => readFormSheets(file, new AbortController().signal);

function xlsx(external = false) {
  const sheet = (label: string) => strToU8(`<worksheet><cols><col min="3" max="3" hidden="1"/></cols><sheetData>
    <row r="1"><c r="A1" t="inlineStr"><is><t>${label}</t></is></c></row>
    <row r="2"><c r="B2"><f>HYPERLINK("https://example.invalid/")</f><v>42</v></c></row>
    <row hidden="1" r="3"><c r="A3"><v>17</v></c></row>
    </sheetData><mergeCells><mergeCell ref="A1:B1"/></mergeCells></worksheet>`);
  const bytes = zipSync({
    "[Content_Types].xml": strToU8("<Types/>"),
    "xl/workbook.xml": strToU8(`<workbook><sheets><sheet name="신청" r:id="r1"/>
      <sheet name="내부용" r:id="r2" state="veryHidden"/><sheet name="결재" r:id="r3"/></sheets></workbook>`),
    "xl/_rels/workbook.xml.rels": strToU8("<Relationships>" + [1, 2, 3].map(i =>
      `<Relationship Id="r${i}" Type="rels/worksheet" Target="worksheets/s${i}.xml" ${external ? 'TargetMode="External"' : ""}/>`
    ).join("") + "</Relationships>"),
    "xl/worksheets/s1.xml": sheet("교육 신청서"),
    "xl/worksheets/s2.xml": sheet("숨김"),
    "xl/worksheets/s3.xml": sheet("승인"),
  });
  return new File([new Uint8Array(bytes)], "업무.XLSX");
}

// A synthetic BIFF8 file with a split Korean shared string, a numeric cell
// and an optional malformed sector chain. No real staff records are used.
function legacy(cycle = false) {
  const b = Buffer.alloc(512 * 11);
  b.set([0xd0,0xcf,0x11,0xe0,0xa1,0xb1,0x1a,0xe1]);
  b.writeUInt16LE(9, 30); b.writeUInt16LE(6, 32);
  b.writeUInt32LE(1, 44); b.writeUInt32LE(1, 48); b.writeUInt32LE(4096, 56);
  b.writeUInt32LE(0, 76);
  b.writeUInt32LE(0xfffffffd, 512); b.writeUInt32LE(cycle ? 1 : 0xfffffffe, 516);
  for (let i = 2; i <= 9; i++) b.writeUInt32LE(i === 9 ? 0xfffffffe : i + 1, 512 + i * 4);
  b[1024 + 66] = 5; b.writeUInt32LE(1, 1024 + 76);
  const d = 1024 + 128;
  b.write("Workbook", d, "utf16le"); b.writeUInt16LE(18, d + 64); b[d + 66] = 2;
  b.writeUInt32LE(2, d + 116); b.writeUInt32LE(4096, d + 120);
  let index = 1536;
  const record = (id: number, bytes: number[] = []) => {
    b.writeUInt16LE(id, index); b.writeUInt16LE(bytes.length, index + 2);
    b.set(bytes, index + 4); index += 4 + bytes.length;
  };
  record(0x809,[0,6,5,0]);
  record(0x85,[128,0,0,0,0,0,2,1,...Buffer.from("서식","utf16le")]);
  record(0xfc,[1,0,0,0,1,0,0,0,4,0,1,...Buffer.from("업무","utf16le")]);
  record(0x3c,[1,...Buffer.from("대장","utf16le")]);
  record(0xa);
  index = 1536 + 128;
  record(0x809,[0,6,16,0]);
  record(0xfd,[0,0,0,0,0,0,0,0,0,0]);
  record(0x27e,[1,0,1,0,0,0,4 * 34 + 2,0,0,0]);
  record(0xa);
  return new File([new Uint8Array(b)],"구형 서식.xls");
}

describe("서식 보관함의 표 미리보기", () => {
  it("교육원 서식의 실제 제목과 가로 병합 영역을 읽는다", async () => {
    for (const template of workTemplates) {
      const [grid] = await read(templateFile(template));
      expect(grid.cells.get(0)).toBe(template.title);
      expect(grid.spans.get(0)).toEqual([1, Math.max(template.columns.length, 4)]);
    }
  });
  it("표시된 시트 순서, 숨김 영역과 수식의 저장된 값만 사용한다", async () => {
    const grids = await read(xlsx());
    expect(grids.map(g => g.title)).toEqual(["신청", "결재"]);
    expect(grids[0].spans.get(0)).toEqual([1, 2]);
    expect(grids[0].hiddenRows.has(2)).toBe(true);
    expect(grids[0].hiddenCols.has(2)).toBe(true);
    expect(grids[0].cells.get(31)).toBe("42");
    expect(grids[1].cells.get(0)).toBe("승인");
  });
  it("구형 XLS의 한국어 시트와 문자·숫자 셀을 읽는다", async () => {
    const [grid] = await read(legacy());
    expect(grid.title).toBe("서식");
    expect(grid.cells.get(0)).toBe("업무대장");
    expect(grid.cells.get(31)).toBe("34");
  });
  it("CSV 인용부호와 수식 모양의 문자열을 보존하고 출력량을 제한한다", async () => {
    const csv = "업무명,비고\r\n\"정산,보고\",=A1\n" + "한".repeat(1024) + ",확인\n" + "자료,1\n".repeat(250);
    const [grid] = await read(new File([csv], "제출.csv"));
    expect(grid.cells.get(30)).toBe("정산,보고");
    expect(grid.cells.get(31)).toBe("=A1");
    expect(grid.cells.get(60)?.length).toBe(513);
    expect(grid.rows).toBe(120);
    expect(grid.clipped).toBe(true);
  });
  it("외부 시트, 손상된 XLS와 중단된 읽기를 거부한다", async () => {
    await expect(read(xlsx(true))).rejects.toThrow();
    await expect(read(legacy(true))).rejects.toThrow();
    await expect(readFormSheets(xlsx(), AbortSignal.abort())).rejects.toMatchObject({ name: "AbortError" });
  });
});
