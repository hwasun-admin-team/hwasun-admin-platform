import { useEffect, useState } from "react";
import { previewFoundationCSV } from "./foundation-csv-preview";
import { foundationFileLimit, inspectFoundationFile, openFoundationZip, walkFoundationXml } from "./foundation-file-import";
import { readInventoryWorkbook } from "./inventory-evidence-workbook";
import "./work-form-preview-sheet.css";

const maxRows = 120, maxCols = 30, maxText = 512;
const invalid = (): never => { throw new Error("지원되는 표 형식이 아닙니다."); };
const letter = (n: number) => (n >= 26 ? "A" : "") + String.fromCharCode(65 + n % 26);
const column = (name: string) => [...name].reduce((n, c) => n * 26 + c.charCodeAt(0) - 64, 0) - 1;

// Keep sparse or malformed cell references from allocating a sheet-sized array.
class Grid {
  readonly cells = new Map<number, string>();
  readonly hiddenRows = new Set<number>();
  readonly hiddenCols = new Set<number>();
  readonly spans = new Map<number, [number, number] | null>();
  rows = 0;
  cols = 0;
  clipped = false;
  constructor(readonly title: string) {}
  put(r: number, c: number, value: string) {
    if (r < 0 || c < 0 || r >= maxRows || c >= maxCols) { this.clipped = true; return; }
    this.rows = Math.max(this.rows, r + 1);
    this.cols = Math.max(this.cols, c + 1);
    if (value.length > maxText) this.clipped = true;
    this.cells.set(r * maxCols + c, value.length > maxText ? value.slice(0, maxText) + "…" : value);
  }
  hideCols(first: number, last: number) {
    for (let c = Math.max(0, first); c <= Math.min(maxCols - 1, last); c++) this.hiddenCols.add(c);
  }
  merge(top: number, bottom: number, left: number, right: number) {
    if (top < 0 || left < 0 || bottom < top || right < left || top >= maxRows || left >= maxCols) return;
    if (bottom >= maxRows || right >= maxCols) this.clipped = true;
    bottom = Math.min(bottom, maxRows - 1); right = Math.min(right, maxCols - 1);
    if (this.hiddenRows.has(top) || this.hiddenCols.has(left)) return;
    let height = 0, width = 0;
    for (let r = top; r <= bottom; r++) {
      if (!this.hiddenRows.has(r)) height++;
      for (let c = left; c <= right; c++) {
        if (r === top && !this.hiddenCols.has(c)) width++;
        if (this.spans.has(r * maxCols + c)) return invalid();
        this.spans.set(r * maxCols + c, null);
      }
    }
    this.spans.set(top * maxCols + left, [height, width]);
    this.rows = Math.max(this.rows, bottom + 1);
    this.cols = Math.max(this.cols, right + 1);
  }
}

// The inventory reader already checks workbook relationships, types, limits,
// shared strings and date formats. Supplement its values with layout metadata.
async function excelSheets(bytes: Uint8Array, signal: AbortSignal) {
  const tables = await readInventoryWorkbook(bytes, signal);
  const zip = openFoundationZip(bytes);
  async function walk(path: string, root: string, start: (key: string, a: Record<string, string>) => void) {
    const xml = await zip.readText(path, () => !signal.aborted);
    signal.throwIfAborted();
    if (!xml) return invalid();
    walkFoundationXml(xml, root, { start, text() {}, end() {} });
  }
  const paths = new Map<string, string>(), selected = new Map<string, string>();
  await walk("xl/_rels/workbook.xml.rels", "Relationships", (key, a) => {
    if (key === "Relationship" && a.Type?.endsWith("/worksheet")) {
      const path = a.Target.startsWith("/") ? a.Target.slice(1) : "xl/" + a.Target.replace(/^\.\//, "");
      if (/^xl\/worksheets\/[^/]+\.xml$/.test(path)) paths.set(a.Id, path);
    }
  });
  await walk("xl/workbook.xml", "workbook", (key, a) => {
    if (key !== "sheet" || (a.state && a.state !== "visible")) return;
    const id = a["r:id"] ?? Object.entries(a).find(([k]) => k.endsWith(":id"))?.[1];
    selected.set(a.name, (id && paths.get(id)) || invalid());
  });
  const result: Grid[] = [];
  for (const { sheet, rows } of tables) {
    const path = selected.get(sheet);
    if (!path) continue;
    const grid = new Grid(sheet);
    let row = 0;
    await walk(path, "worksheet", (key, a) => {
      const hidden = a.hidden === "1" || a.hidden === "true";
      if (key === "row") {
        row = a.r ? Number(a.r) : row + 1;
        if (hidden && row <= maxRows) grid.hiddenRows.add(row - 1);
      }
      if (key === "col" && hidden) grid.hideCols(Number(a.min) - 1, Number(a.max) - 1);
      if (key === "mergeCell") {
        const ref = /^([A-Z]{1,3})(\d{1,7}):([A-Z]{1,3})(\d{1,7})$/.exec(a.ref);
        if (ref) grid.merge(+ref[2] - 1, +ref[4] - 1, column(ref[1]), column(ref[3]));
      }
    });
    for (const entry of rows) {
      entry.cells.forEach((value, c) => {
        const formula = entry.formulaCells?.[c];
        grid.put(entry.row - 1, c, formula ? formula.cachedValue || "수식" : value);
      });
    }
    result.push(grid);
  }
  return result;
}

// Excel 97–2003 stores the BIFF8 workbook in an OLE container. Follow only
// the root workbook stream, never embedded objects, links or macro streams.
const view = (b: Uint8Array) => new DataView(b.buffer, b.byteOffset, b.byteLength);
const utf16 = new TextDecoder("utf-16le", { fatal: true });
const endOfChain = 0xfffffffe;
function workbookStream(source: Uint8Array) {
  const header = view(source);
  const u32 = (n: number) => header.getUint32(n, true);
  const size = 2 ** header.getUint16(30, true);
  if (![512, 4096].includes(size) || header.getUint16(32, true) !== 6 || u32(56) !== 4096 || source.length % size) return invalid();
  const count = source.length / size - 1, perSector = size / 4;
  const sector = (id: number) => id < count ? source.subarray((id + 1) * size, (id + 2) * size) : invalid();
  const fatCount = u32(44), fat: DataView[] = [];
  if (fatCount > Math.ceil(count / perSector) + 1 || u32(72) > Math.ceil(fatCount / (perSector - 1))) return invalid();
  for (let i = 0; i < Math.min(109, fatCount); i++) fat.push(view(sector(u32(76 + i * 4))));
  let next = u32(68);
  for (let i = 0; i < u32(72); i++) {
    const item = view(sector(next));
    for (let j = 0; j < perSector - 1 && fat.length < fatCount; j++) fat.push(view(sector(item.getUint32(4 * j, true))));
    next = item.getUint32(size - 4, true);
  }
  const chain = (id: number, limit: number, mini?: { data: Uint8Array; fat: DataView }) => {
    if (limit > source.length) return invalid();
    const stride = mini ? 64 : size;
    const seen = new Set<number>(), chunks: Uint8Array[] = [];
    while (id !== endOfChain) {
      if (seen.has(id) || seen.size * stride >= limit) return invalid();
      seen.add(id);
      if (mini) {
        if ((id + 1) * 64 > mini.data.length) return invalid();
        chunks.push(mini.data.subarray(id * 64, (id + 1) * 64));
        id = mini.fat.getUint32(id * 4, true);
      } else {
        chunks.push(sector(id));
        id = fat[Math.floor(id / perSector)].getUint32((id % perSector) * 4, true);
      }
    }
    const result = new Uint8Array(chunks.length * stride);
    chunks.forEach((chunk, i) => result.set(chunk, i * stride));
    return result;
  };
  const directory = chain(u32(48), Math.min(source.length, 1024 * 1024)), dir = view(directory);
  if (directory[66] !== 5) return invalid();
  const queue = [dir.getUint32(76, true)], entries = new Set<number>();
  while (queue.length) {
    const index = queue.pop()!;
    if (index === 0xffffffff) continue;
    const at = index * 128;
    if (at + 128 > directory.length || entries.has(index)) return invalid();
    entries.add(index);
    queue.push(dir.getUint32(at + 68, true), dir.getUint32(at + 72, true));
    const length = dir.getUint16(at + 64, true);
    if (directory[at + 66] !== 2 || length !== 18 || utf16.decode(directory.subarray(at, at + 16)).toLowerCase() !== "workbook") continue;
    const n = Number(dir.getBigUint64(at + 120, true));
    const mini = n < 4096 ? { data: chain(dir.getUint32(116, true), source.length), fat: view(chain(u32(60), source.length)) } : undefined;
    const data = chain(dir.getUint32(at + 116, true), n, mini);
    if (data.length < n) return invalid();
    return data.subarray(0, n);
  }
  return invalid();
}

// BIFF strings can switch character widths across CONTINUE records.
function legacyStrings(parts: Uint8Array[], count: number, offset: number) {
  let part = 0, cursor = offset, chars = 0;
  const byte = () => {
    while (cursor === parts[part].length) { part++; cursor = 0; }
    return parts[part][cursor++];
  };
  const word = () => byte() + 256 * byte();
  const skip = (length: number) => {
    while (length) {
      const amount = Math.min(parts[part].length - cursor, length);
      length -= amount; cursor += amount;
      if (length) { part++; cursor = 0; }
    }
  };
  if (count > 50000) return invalid();
  const texts: string[] = [];
  for (let i = 0; i < count; i++) {
    const length = word(), flags = byte();
    const runs = flags & 8 ? word() : 0, extra = flags & 4 ? word() + 65536 * word() : 0;
    if ((chars += length) > 2 * 1024 * 1024) return invalid();
    let wide = flags & 1, value = "";
    for (let j = 0; j < length; j++) {
      if (cursor === parts[part].length) wide = byte() & 1;
      const code = wide ? word() : byte();
      if (j <= maxText) value += String.fromCharCode(code);
    }
    skip(runs * 4 + extra);
    texts.push(value);
  }
  return texts;
}

function legacySheets(bytes: Uint8Array) {
  const source = workbookStream(bytes), data = view(source);
  let budget = 150000;
  function* records(start: number) {
    if (data.getUint16(start, true) !== 0x0809 || data.getUint16(start + 4, true) !== 0x0600 ||
        data.getUint16(start + 6, true) !== (start === 0 ? 5 : 16)) return invalid();
    let pos = start;
    while (pos + 4 <= source.length && --budget > 0) {
      const type = data.getUint16(pos, true), length = data.getUint16(pos + 2, true);
      pos += 4;
      if (type === 0x000a) return;
      if (length > 8224 || pos + length > source.length || type === 0x002f) return invalid();
      const chunk = source.subarray(pos, pos + length);
      yield { type, chunk, cell: view(chunk) };
      pos += length;
    }
    return invalid();
  }
  const sheets = new Map<number, Grid>(), strings: Uint8Array[] = [];
  let collecting = false;
  for (const { type, chunk, cell } of records(0)) {
    if (type === 0x0085 && chunk[4] === 0 && chunk[5] === 0) {
      const start = cell.getUint32(0, true);
      if (!start || sheets.size >= 10 || sheets.has(start) || !chunk[6] || chunk[6] > 31) return invalid();
      const text = Uint8Array.of(chunk[6], 0, ...chunk.subarray(7));
      sheets.set(start, new Grid(legacyStrings([text], 1, 0)[0]));
    }
    collecting = type === 0x00fc || (collecting && type === 0x003c);
    if (collecting) strings.push(chunk);
  }
  const shared = strings.length ? legacyStrings(strings, view(strings[0]).getUint32(4, true), 8) : [];
  const unpack = new DataView(new ArrayBuffer(8));
  const rk = (n: number) => {
    unpack.setInt32(4, n & ~3, true);
    const amount = n & 2 ? n >> 2 : unpack.getFloat64(0, true);
    return String(n & 1 ? amount / 100 : amount);
  };
  for (const [start, grid] of sheets) {
    for (const { type, chunk, cell } of records(start)) {
      const word = (offset: number) => cell.getUint16(offset, true);
      if (type === 0x0208 && word(12) & 32) grid.hiddenRows.add(word(0));
      if (type === 0x007d && word(8) & 1) grid.hideCols(word(0), word(2));
      if (type === 0x00e5) {
        for (let i = 2; i < 2 + word(0) * 8; i += 8) grid.merge(word(i), word(i + 2), word(i + 4), word(i + 6));
      }
      if (![0x00fd, 0x0204, 0x0203, 0x027e, 0x00bd, 0x0205, 0x0006].includes(type)) continue;
      const r = word(0), c = word(2);
      if (type === 0x00fd) grid.put(r, c, shared[cell.getUint32(6, true)] ?? invalid());
      if (type === 0x0204) grid.put(r, c, legacyStrings([chunk], 1, 6)[0]);
      if (type === 0x0203) grid.put(r, c, String(cell.getFloat64(6, true)));
      if (type === 0x027e) grid.put(r, c, rk(cell.getInt32(6, true)));
      if (type === 0x00bd) {
        for (let i = 6; i < chunk.length - 2; i += 6) grid.put(r, c + (i - 6) / 6, rk(cell.getInt32(i, true)));
      }
      if (type === 0x0205) grid.put(r, c, chunk[7] ? "오류" : chunk[6] ? "TRUE" : "FALSE");
      if (type === 0x0006) grid.put(r, c, word(12) === 65535 ? "수식" : String(cell.getFloat64(6, true)));
    }
  }
  return [...sheets.values()];
}

export async function readFormSheets(file: File, signal: AbortSignal): Promise<Grid[]> {
  if (!file.size || file.size > foundationFileLimit) return invalid();
  signal.throwIfAborted();
  const bytes = new Uint8Array(await file.arrayBuffer());
  signal.throwIfAborted();
  const { kind } = inspectFoundationFile(file.name, bytes);
  if (kind === "csv") {
    const { columns, rows, truncated } = previewFoundationCSV(bytes);
    const grid = new Grid("CSV");
    grid.clipped = truncated;
    [columns, ...rows].forEach((row, r) => row.forEach((cell, c) => grid.put(r, c, cell)));
    return [grid];
  }
  return kind === "xlsx" ? excelSheets(bytes, signal) : kind === "xls" ? legacySheets(bytes) : invalid();
}

function SheetTable({ grid }: { grid: Grid }) {
  const rows = Array.from({ length: grid.rows }, (_, i) => i).filter(r => !grid.hiddenRows.has(r));
  const cols = Array.from({ length: grid.cols }, (_, i) => i).filter(c => !grid.hiddenCols.has(c));
  if (!rows.length || !cols.length) return <p role="status">이 시트에는 표시할 셀이 없습니다.</p>;
  return <>
    <div className="wf-cell-view" tabIndex={0} role="region" aria-label={grid.title + " 표 스크롤"}>
      <table aria-label={grid.title + " 미리보기"}>
        <thead><tr><th aria-label="행 번호"/>{cols.map(c => <th key={c} scope="col">{letter(c)}</th>)}</tr></thead>
        <tbody>{rows.map(r => <tr key={r}>
          <th scope="row">{r + 1}</th>
          {cols.map(c => {
            const key = r * maxCols + c, span = grid.spans.get(key);
            if (span === null) return null;
            const text = grid.cells.get(key);
            return <td key={c} rowSpan={span?.[0]} colSpan={span?.[1]}>
              {span && span[1] > 1 ? <span>{text}</span> : text}
            </td>;
          })}
        </tr>)}</tbody>
      </table>
    </div>
    <small>{grid.clipped && `최대 ${maxRows}행·${maxCols}열과 셀당 ${maxText}자까지 표시합니다. `}
      셀의 내용만 표시합니다. 수식은 계산하지 않으며 표시 형식은 원본과 다를 수 있습니다.</small>
  </>;
}

export function SheetPreview({ file }: { file: File }) {
  const [result, setResult] = useState<{ file: File; sheets: Grid[] }>();
  const [selected, setSelected] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    setSelected(0);
    setResult(undefined);
    readFormSheets(file, controller.signal).then(sheets => {
      if (!controller.signal.aborted) setResult({ file, sheets });
    }).catch(() => {
      if (!controller.signal.aborted) setResult({ file, sheets: [] });
    });
    return () => controller.abort();
  }, [file]);
  if (result?.file !== file) return <p role="status">표를 불러오는 중입니다.</p>;
  const sheets = result.sheets;
  if (!sheets.length) return <p role="alert">표를 미리 볼 수 없습니다. 암호가 걸렸거나 크기·형식이 지원 범위를 벗어난 파일은 원본을 확인해 주세요.</p>;
  return <div className="wf-table-preview">
    {sheets.length > 1 ? <label>시트 선택
      <select value={selected} onChange={e => setSelected(Number(e.target.value))}>
        {sheets.map(({ title }, i) => <option key={i} value={i}>{title}</option>)}
      </select>
    </label> : <b>{sheets[0].title}</b>}
    <SheetTable key={selected} grid={sheets[selected] ?? sheets[0]} />
  </div>;
}
