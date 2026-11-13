import { openFoundationZip, walkFoundationXml } from "./foundation-file-import";
import type { InventoryEvidenceTable, InventoryEvidenceTableRow } from "./inventory-evidence-parser";

export const inventoryWorkbookLimits = { sheets: 10, rows: 1000, columns: 40, cells: 20000, cellText: 4096, sharedStrings: 50000, text: 2 * 1024 * 1024 } as const;
const fail = (message = "Excel 문서의 표 구조를 확인하지 못했습니다. 암호가 없는 XLSX 원본을 확인하세요."): never => { throw new Error(message); };
const aborted = () => new DOMException("문서 읽기를 취소했습니다.", "AbortError");
const check = (signal?: AbortSignal) => { if (signal?.aborted) throw aborted(); };
const integer = (value: string | undefined, minimum: number, maximum: number): number => {
  if (value === undefined || !/^\d+$/.test(value)) return fail();
  const number = Number(value);
  if (!Number.isSafeInteger(number) || number < minimum || number > maximum) return fail();
  return number;
};
const civilDate = (value: string) => /^\d{4}-\d\d-\d\d$/.test(value) && value >= "1900-01-01" && value <= "2200-12-31" && Number.isFinite(Date.parse(value + "T00:00:00Z")) && new Date(value + "T00:00:00Z").toISOString().slice(0, 10) === value;
function excelDate(value: string, date1904: boolean): string {
  if (!/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?$/.test(value)) return fail("Excel 날짜 셀의 값을 확인하세요.");
  const number = Number(value), days = Math.floor(number);
  if (!Number.isFinite(number) || days < 0 || days > 200000 || !date1904 && days === 60) return fail("Excel 날짜 셀을 확인하세요. 지원 범위 밖이거나 실제 달력에 없는 날짜입니다.");
  const timestamp = date1904 ? Date.UTC(1904, 0, 1) + days * 86400000 : Date.UTC(1899, 11, 31) + (days > 60 ? days - 1 : days) * 86400000;
  const result = new Date(timestamp).toISOString().slice(0, 10);
  return civilDate(result) ? result : fail("입고 검수 날짜는 1900~2200년의 실제 날짜여야 합니다.");
}
function dateFormat(id: number, format: string | undefined): boolean {
  if ([14, 15, 16, 17, 22].includes(id) || id >= 27 && id <= 36 || id >= 50 && id <= 58) return true;
  if (!format) return false;
  const plain = format.replace(/"[^"]*"|\\.|\[[^\]]*\]/g, "").toLowerCase();
  return /y/.test(plain) || /d.*m|m.*d/.test(plain);
}
function displayNumber(value: string, style: number, formats: number[], custom: Map<number, string>, date1904: boolean) {
  const id = formats[style];
  if (id === undefined) return fail("Excel 셀의 표시 형식을 확인하세요.");
  if (dateFormat(id, custom.get(id))) return excelDate(value, date1904);
  const zero = /^(?:"([^"]*)")?(0{2,30})(?:"([^"]*)")?$/.exec(custom.get(id) || "");
  const digits = /^(-?)(\d+)$/.exec(value);
  if (zero && digits) return digits[1] + (zero[1] || "") + digits[2].padStart(zero[2].length, "0") + (zero[3] || "");
  return value;
}
function worksheetTarget(value: string): string {
  if (!value || /[:\\%?#\u0000-\u001f]/.test(value)) return fail("외부 연결 시트는 입고 표로 읽지 않습니다.");
  const segments: string[] = [];
  for (const part of (value.startsWith("/") ? value.slice(1) : "xl/" + value).split("/")) {
    if (part === ".") continue;
    if (part === "..") { if (!segments.length) return fail(); segments.pop(); }
    else { if (!part) return fail(); segments.push(part); }
  }
  const target = segments.join("/");
  return /^xl\/worksheets\/[^/]+\.xml$/.test(target) ? target : fail("지원하지 않는 Excel 시트 경로입니다.");
}

type FormulaReference = { column: number; row: number; columnAbsolute: boolean; rowAbsolute: boolean };
type SharedFormulaCell = { row: InventoryEvidenceTableRow; column: number; id: string; expression: string; range: string };
function formulaReference(value: string): FormulaReference | null {
  const match = /^(\$?)([A-Z]{1,3})(\$?)([1-9]\d{0,6})$/.exec(value);
  if (!match) return null;
  const column = [...match[2]].reduce((n, c) => n * 26 + c.charCodeAt(0) - 64, 0) - 1, row = Number(match[4]);
  return column < 16384 && row <= 1048576 ? { column, row, columnAbsolute: !!match[1], rowAbsolute: !!match[3] } : null;
}
function referenceText(reference: FormulaReference): string {
  let column = reference.column + 1, name = "";
  while (column) { name = String.fromCharCode(65 + (column - 1) % 26) + name; column = Math.floor((column - 1) / 26); }
  return (reference.columnAbsolute ? "$" : "") + name + (reference.rowAbsolute ? "$" : "") + reference.row;
}
/** Translate only two same-row references; this is not a spreadsheet formula evaluator. */
function resolveSharedFormulas(pending: SharedFormulaCell[]): number {
  const groups = new Map<string, SharedFormulaCell[]>();
  for (const entry of pending) {
    if (!/^\d{1,7}$/.test(entry.id) || Number(entry.id) > 1000000) continue;
    const key = String(Number(entry.id)), group = groups.get(key);
    if (group) group.push(entry); else groups.set(key, [entry]);
  }
  let extraText = 0;
  for (const cells of groups.values()) {
    const anchors = cells.filter(cell => cell.expression.trim());
    if (anchors.length !== 1) continue;
    const anchor = anchors[0], rangeParts = anchor.range.split(":"), start = formulaReference(rangeParts[0] || ""), end = formulaReference(rangeParts[1] || rangeParts[0] || "");
    if (rangeParts.length > 2 || !start || !end || start.column > end.column || start.row > end.row ||
        end.row - start.row + 1 > inventoryWorkbookLimits.rows || end.column - start.column + 1 > inventoryWorkbookLimits.columns ||
        (end.row - start.row + 1) * (end.column - start.column + 1) > inventoryWorkbookLimits.cells ||
        anchor.column < start.column || anchor.column > end.column || anchor.row.row < start.row || anchor.row.row > end.row ||
        cells.some(cell => cell !== anchor && cell.range)) continue;
    let body = anchor.expression.trim().replace(/^=/, "").replace(/\s/g, "").toUpperCase();
    const sum = body.startsWith("SUM(") && body.endsWith(")");
    if (sum) body = body.slice(4, -1);
    const operands = body.split("*");
    if (operands.length !== 2) continue;
    const first = formulaReference(operands[0]), second = formulaReference(operands[1]);
    if (!first || !second || first.row !== anchor.row.row || second.row !== anchor.row.row) continue;
    for (const cell of cells) {
      if (cell.column < start.column || cell.column > end.column || cell.row.row < start.row || cell.row.row > end.row) continue;
      const shift = (reference: FormulaReference): FormulaReference | null => {
        const translated = { ...reference, column: reference.columnAbsolute ? reference.column : reference.column + cell.column - anchor.column, row: reference.rowAbsolute ? reference.row : reference.row + cell.row.row - anchor.row.row };
        return translated.column >= 0 && translated.column < 16384 && translated.row >= 1 && translated.row <= 1048576 ? translated : null;
      };
      const left = shift(first), right = shift(second);
      if (!left || !right) continue;
      const translated = referenceText(left) + "*" + referenceText(right), expression = sum ? "SUM(" + translated + ")" : translated;
      cell.row.formulaCells![cell.column].expression = expression;
      extraText += Math.max(0, expression.length - cell.expression.length);
    }
  }
  return extraText;
}

/** No formula is evaluated. Source cells, source coordinates and formula caches remain distinct. */
export async function readInventoryWorkbook(bytes: Uint8Array, signal?: AbortSignal): Promise<InventoryEvidenceTable[]> {
  check(signal);
  const zip = openFoundationZip(bytes), current = () => !signal?.aborted;
  if (!["[Content_Types].xml", "xl/workbook.xml", "xl/_rels/workbook.xml.rels"].every(name => zip.names.includes(name))) return fail();
  const xml = async (name: string) => { const value = await zip.readText(name, current); check(signal); if (value === null) return fail(); return value; };
  let date1904 = false;
  const sheets: { name: string; id: string }[] = [];
  walkFoundationXml(await xml("xl/workbook.xml"), "workbook", {
    start(name, a) {
      check(signal);
      if (name === "workbookPr" && a.date1904 !== undefined) {
        if (!["1", "0", "true", "false"].includes(a.date1904)) return fail();
        date1904 = a.date1904 === "1" || a.date1904 === "true";
      }
      if (name === "sheet") {
        const id = a["r:id"] || Object.entries(a).find(([key]) => key.endsWith(":id"))?.[1];
        if (!id || !a.name || a.name.length > 120 || id.length > 200 || sheets.some(s => s.id === id || s.name.toLowerCase() === a.name.toLowerCase())) return fail();
        if (sheets.length >= inventoryWorkbookLimits.sheets) return fail("Excel은 한 번에 10개 시트까지 읽습니다. 나누어 저장한 뒤 다시 추가하세요.");
        sheets.push({ name: a.name, id });
      }
    }, text() {}, end() {},
  });
  if (!sheets.length) return fail("Excel에 읽을 시트가 없습니다.");
  const targets = new Map<string, string>();
  walkFoundationXml(await xml("xl/_rels/workbook.xml.rels"), "Relationships", {
    start(name, a) {
      if (name !== "Relationship" || !sheets.some(s => s.id === a.Id)) return;
      if (targets.has(a.Id) || !a.Type?.endsWith("/worksheet") || a.TargetMode !== undefined && a.TargetMode !== "Internal") return fail("외부 연결이나 지원하지 않는 Excel 시트는 입고 표로 읽지 않습니다.");
      const path = worksheetTarget(a.Target);
      if (!zip.names.includes(path) || [...targets.values()].includes(path)) return fail();
      targets.set(a.Id, path);
    }, text() {}, end() {},
  });
  if (targets.size !== sheets.length) return fail();
  const shared: string[] = [];
  let sharedSize = 0;
  if (zip.names.includes("xl/sharedStrings.xml")) {
    let open = false, text = false, value = "";
    walkFoundationXml(await xml("xl/sharedStrings.xml"), "sst", {
      start(name) { if (name === "si") { open = true; value = ""; } if (name === "t") text = true; },
      text(part) { if (open && text) { value += part; if (value.length > inventoryWorkbookLimits.cellText) return fail("Excel 셀의 글자 수가 한도를 넘습니다."); } },
      end(name) {
        if (name === "t") text = false;
        if (name === "si") {
          if (shared.length >= inventoryWorkbookLimits.sharedStrings || (sharedSize += value.length) > inventoryWorkbookLimits.text) return fail("Excel 문자열이 읽기 한도를 넘습니다.");
          shared.push(value); open = false;
        }
      },
    });
  }
  const formats = [0], custom = new Map<number, string>();
  if (zip.names.includes("xl/styles.xml")) {
    let cells = false; formats.length = 0;
    walkFoundationXml(await xml("xl/styles.xml"), "styleSheet", {
      start(name, a) {
        if (name === "numFmt") { const id = integer(a.numFmtId, 0, 65535); if (custom.has(id) || typeof a.formatCode !== "string" || a.formatCode.length > inventoryWorkbookLimits.cellText) return fail(); custom.set(id, a.formatCode); }
        if (name === "cellXfs") cells = true;
        if (name === "xf" && cells) { if (formats.length >= 4096) return fail("Excel 표시 형식이 한도를 넘습니다."); formats.push(integer(a.numFmtId ?? "0", 0, 65535)); }
      }, text() {}, end(name) { if (name === "cellXfs") cells = false; },
    });
    if (!formats.length) formats.push(0);
  }
  const tables: InventoryEvidenceTable[] = [];
  let cellCount = 0, textSize = 0;
  for (const sheet of sheets) {
    check(signal);
    const rows: InventoryEvidenceTableRow[] = [];
    const sharedFormulas: SharedFormulaCell[] = [];
    let row: InventoryEvidenceTableRow | null = null, rowCount = 0, lastRow = 0, nextColumn = 0;
    let cell = false, column = 0, style = 0, type = "", value = "", inline = "", expression = "", formula = false, capture = "", sharedId: string | null = null, sharedRange = "";
    walkFoundationXml(await xml(targets.get(sheet.id)!), "worksheet", {
      start(name, a) {
        check(signal);
        if (name === "row") {
          if (row || ++rowCount > inventoryWorkbookLimits.rows) return fail("Excel은 시트마다 1,000행까지 읽습니다. 파일을 나누어 추가하세요.");
          const number = a.r === undefined ? lastRow + 1 : integer(a.r, 1, 1048576);
          if (number <= lastRow) return fail();
          lastRow = number; nextColumn = 0; row = { row: number, cells: [] };
        }
        if (name === "c") {
          if (!row || cell || ++cellCount > inventoryWorkbookLimits.cells) return fail("Excel 셀 수가 읽기 한도를 넘습니다.");
          if (a.r) {
            const match = /^([A-Z]{1,3})([1-9]\d{0,6})$/.exec(a.r);
            if (!match || Number(match[2]) !== row.row) return fail();
            column = [...match[1]].reduce((n, c) => n * 26 + c.charCodeAt(0) - 64, 0) - 1;
          } else column = nextColumn;
          if (column < nextColumn || column >= inventoryWorkbookLimits.columns) return fail("Excel은 40개 열까지 읽습니다. 필요한 표 영역만 새 파일로 저장하세요.");
          nextColumn = column + 1; cell = true; style = integer(a.s ?? "0", 0, 4095); type = a.t || "n";
          if (!["n", "s", "str", "inlineStr", "b", "e", "d"].includes(type)) return fail();
          value = ""; inline = ""; expression = ""; formula = false; sharedId = null; sharedRange = "";
        }
        if (cell && ["v", "t", "f"].includes(name)) {
          capture = name;
          if (name === "f") { formula = true; if (a.t === "shared") { sharedId = a.si ?? ""; sharedRange = a.ref || ""; } }
        }
      },
      text(part) {
        if (!cell) return;
        if (capture === "v") value += part;
        if (capture === "t") inline += part;
        if (capture === "f") expression += part;
        if ([value, inline, expression].some(v => v.length > inventoryWorkbookLimits.cellText)) return fail("Excel 셀의 글자 수가 한도를 넘습니다.");
      },
      end(name) {
        if (name === capture) capture = "";
        if (name === "c") {
          if (!row || !cell) return fail();
          let result = "";
          if (formula) {
            row.formulaCells ??= {};
            row.formulaCells[column] = { expression: sharedId === null ? expression : "", cachedValue: value };
            if (sharedId !== null) sharedFormulas.push({ row, column, id: sharedId, expression, range: sharedRange });
          } else if (type === "s") result = shared[integer(value, 0, Math.max(0, shared.length - 1))] ?? fail();
          else if (type === "inlineStr") result = inline;
          else if (type === "b") { if (!["0", "1"].includes(value)) return fail(); result = value === "1" ? "TRUE" : "FALSE"; }
          else if (type === "e") result = "";
          else if (type === "d") {
            const date = value.slice(0, 10);
            if (!civilDate(date) || !/^\d{4}-\d\d-\d\d(?:T\d\d:\d\d:\d\d(?:\.\d+)?Z?)?$/.test(value)) return fail("Excel 날짜 셀의 값을 확인하세요.");
            result = date;
          } else result = type === "n" && value ? displayNumber(value, style, formats, custom, date1904) : value;
          if ((textSize += result.length + expression.length + (formula ? value.length : 0)) > inventoryWorkbookLimits.text) return fail("Excel 표의 글자 수가 읽기 한도를 넘습니다.");
          while (row.cells.length <= column) row.cells.push("");
          row.cells[column] = result; cell = false; capture = "";
        }
        if (name === "row") { if (!row || cell) return fail(); if (row.cells.some(Boolean) || row.formulaCells) rows.push(row); row = null; }
      },
    });
    if (row || cell) return fail();
    if ((textSize += resolveSharedFormulas(sharedFormulas)) > inventoryWorkbookLimits.text) return fail("Excel 표의 글자 수가 읽기 한도를 넘습니다.");
    tables.push({ sheet: sheet.name, rows });
  }
  check(signal);
  return tables;
}
