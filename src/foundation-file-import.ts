import { decodeFoundationText, previewFoundationCSV } from "./foundation-csv-preview";

export const foundationFileLimit = 20 * 1024 * 1024;
export const foundationLocalLimit = 100 * 1024 * 1024;
export const foundationFileAccept = ".hwp,.hwpx,.pdf,.xlsx,.xls,.csv,.png,.jpg,.jpeg,.webp,.heic";
export type FoundationFileKind = "hwp" | "hwpx" | "pdf" | "xlsx" | "xls" | "csv" | "image" | "heic";
export type FoundationAcceptedFile = {
  filename: string; mime: string; bytes: Uint8Array; sha256: string; kind: FoundationFileKind;
};
export type FoundationImportIssue = { filename: string; reason: string };
export type FoundationFilePreview =
  | { kind: "table"; columns: string[]; rows: string[][]; truncated: boolean; note: string }
  | { kind: "image"; mime: string; note: string }
  | { kind: "download"; note: string };

const fileTypes: Record<string, { mime: string; kind: FoundationFileKind }> = {
  hwp: { mime: "application/x-hwp", kind: "hwp" },
  hwpx: { mime: "application/vnd.hancom.hwpx", kind: "hwpx" },
  pdf: { mime: "application/pdf", kind: "pdf" },
  xlsx: { mime: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", kind: "xlsx" },
  xls: { mime: "application/vnd.ms-excel", kind: "xls" },
  csv: { mime: "text/csv", kind: "csv" },
  png: { mime: "image/png", kind: "image" },
  jpg: { mime: "image/jpeg", kind: "image" },
  jpeg: { mime: "image/jpeg", kind: "image" },
  webp: { mime: "image/webp", kind: "image" },
  heic: { mime: "image/heic", kind: "heic" },
};
const fail = (message: string): never => { throw new Error(message); };
const signatureError = () => fail("확장자와 파일 형식이 일치하지 않습니다. 원본 파일을 확인하세요.");
const starts = (bytes: Uint8Array, ...values: number[]) => values.every((value, index) => bytes[index] === value);
const ascii = (bytes: Uint8Array, start: number, end: number) => String.fromCharCode(...bytes.subarray(start, end));
const crcTable = Uint32Array.from({ length: 256 }, (_, index) => {
  let value = index;
  for (let bit = 0; bit < 8; bit++) value = value & 1 ? 0xedb88320 ^ value >>> 1 : value >>> 1;
  return value >>> 0;
});
function crc32(bytes: Uint8Array) {
  let value = 0xffffffff;
  for (const byte of bytes) value = crcTable[(value ^ byte) & 255] ^ value >>> 8;
  return (value ^ 0xffffffff) >>> 0;
}
function filenameType(filename: string) {
  if (typeof filename !== "string" || filename.length < 1 || filename.length > 200 || /[/\\\u0000-\u001f\u007f]/.test(filename))
    return fail("파일 이름을 확인하세요. 경로가 아닌 원본 파일을 선택해 주세요.");
  const extension = /\.([a-z0-9]+)$/i.exec(filename)?.[1].toLowerCase();
  const type = extension && fileTypes[extension];
  if (!type) return fail("HWP·HWPX·PDF·Excel·CSV·PNG·JPEG·WebP·HEIC 원본을 선택해 주세요.");
  return { ...type, extension };
}
function imageSize(width: number, height: number) {
  if (!width || !height || width > 20000 || height > 20000 || width * height > 60000000)
    fail("이미지의 가로·세로 크기가 미리보기 한도를 넘습니다. 크기를 줄이거나 PDF로 준비해 주세요.");
}
type ZipEntry = { name: string; method: number; compressed: number; size: number; crc: number; start: number };
const zipEntryLimit = 1000, zipPartLimit = 8 * 1024 * 1024, zipTotalLimit = 32 * 1024 * 1024;
const zipError = () => fail("압축 문서 구조를 확인하지 못했습니다. 암호가 없는 정상 원본을 선택해 주세요.");
function zipName(bytes: Uint8Array) {
  let name: string;
  try { name = new TextDecoder("utf-8", { fatal: true }).decode(bytes); } catch { return zipError(); }
  if (!name || name.length > 1024 || /[\\:\u0000-\u001f\u007f]/.test(name) || name.startsWith("/") ||
      name.split("/").some((part, index, all) => part === "." || part === ".." || !part && index !== all.length - 1))
    return zipError();
  return name;
}
/** Central and local headers are checked without extracting files or trusting inflated sizes. */
function zipEntries(bytes: Uint8Array): Map<string, ZipEntry> {
  if (bytes.length < 22 || !starts(bytes, 0x50, 0x4b, 3, 4)) return zipError();
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let end = -1;
  for (let offset = bytes.length - 22; offset >= Math.max(0, bytes.length - 65557); offset--) {
    if (view.getUint32(offset, true) === 0x06054b50 && offset + 22 + view.getUint16(offset + 20, true) === bytes.length) {
      end = offset; break;
    }
  }
  if (end < 0 || view.getUint16(end + 4, true) || view.getUint16(end + 6, true)) return zipError();
  const count = view.getUint16(end + 10, true), directorySize = view.getUint32(end + 12, true), directory = view.getUint32(end + 16, true);
  if (!count || count > zipEntryLimit || count !== view.getUint16(end + 8, true) ||
      directory === 0xffffffff || directorySize === 0xffffffff || directory + directorySize !== end) return zipError();
  const entries = new Map<string, ZipEntry>(), ranges: [number, number][] = [];
  let offset = directory, total = 0;
  for (let index = 0; index < count; index++) {
    if (offset + 46 > end || view.getUint32(offset, true) !== 0x02014b50) return zipError();
    const flags = view.getUint16(offset + 8, true), method = view.getUint16(offset + 10, true);
    const compressed = view.getUint32(offset + 20, true), size = view.getUint32(offset + 24, true);
    const nameSize = view.getUint16(offset + 28, true), extraSize = view.getUint16(offset + 30, true), commentSize = view.getUint16(offset + 32, true);
    const local = view.getUint32(offset + 42, true), crc = view.getUint32(offset + 16, true);
    if (flags & 0x2041 || ![0, 8].includes(method) || view.getUint16(offset + 34, true) ||
        compressed === 0xffffffff || size === 0xffffffff || local === 0xffffffff ||
        offset + 46 + nameSize + extraSize + commentSize > end || !nameSize ||
        (view.getUint32(offset + 38, true) >>> 16 & 0xf000) === 0xa000)
      return zipError();
    if (size > zipPartLimit || (total += size) > zipTotalLimit)
      return fail("압축 문서의 내부 크기가 미리보기 한도를 넘습니다. 작은 파일이나 PDF로 준비해 주세요.");
    for (let extra = offset + 46 + nameSize; extra < offset + 46 + nameSize + extraSize;) {
      if (extra + 4 > offset + 46 + nameSize + extraSize) return zipError();
      const code = view.getUint16(extra, true), length = view.getUint16(extra + 2, true);
      if (code === 1 || extra + 4 + length > offset + 46 + nameSize + extraSize) return zipError();
      extra += 4 + length;
    }
    const name = zipName(bytes.subarray(offset + 46, offset + 46 + nameSize));
    if (entries.has(name) || local + 30 > directory || view.getUint32(local, true) !== 0x04034b50 ||
        view.getUint16(local + 8, true) !== method || view.getUint16(local + 6, true) !== flags) return zipError();
    const localNameSize = view.getUint16(local + 26, true), localExtraSize = view.getUint16(local + 28, true);
    const start = local + 30 + localNameSize + localExtraSize;
    if (start + compressed > directory || zipName(bytes.subarray(local + 30, local + 30 + localNameSize)) !== name ||
        method === 0 && compressed !== size) return zipError();
    if (!(flags & 8) && (view.getUint32(local + 14, true) !== crc || view.getUint32(local + 18, true) !== compressed || view.getUint32(local + 22, true) !== size))
      return zipError();
    entries.set(name, { name, method, compressed, size, crc, start });
    if (compressed) ranges.push([local, start + compressed]);
    offset += 46 + nameSize + extraSize + commentSize;
  }
  if (offset !== end) return zipError();
  ranges.sort((a, b) => a[0] - b[0]);
  if (ranges.some((range, index) => index > 0 && range[0] < ranges[index - 1][1])) return zipError();
  return entries;
}

export function inspectFoundationFile(filename: string, bytes: Uint8Array): { mime: string; kind: FoundationFileKind } {
  const type = filenameType(filename);
  if (!bytes.length || bytes.length > foundationFileLimit) return fail("빈 파일 또는 20 MB를 넘는 파일은 추가할 수 없습니다.");
  if (type.extension === "pdf") { if (!starts(bytes, 37, 80, 68, 70, 45)) return signatureError(); }
  else if (type.extension === "hwp" || type.extension === "xls") {
    if (!starts(bytes, 0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1)) return signatureError();
  } else if (type.extension === "xlsx" || type.extension === "hwpx") {
    const entries = zipEntries(bytes);
    const has = (name: string) => entries.has(name);
    if (type.extension === "xlsx" ? !has("[Content_Types].xml") || !has("xl/workbook.xml") || ![...entries.keys()].some(name => /^xl\/worksheets\/[^/]+\.xml$/.test(name))
      : !has("Contents/header.xml") || ![...entries.keys()].some(name => /^Contents\/section\d+\.xml$/.test(name))) return signatureError();
  } else if (type.extension === "csv") {
    if (starts(bytes, 0x4d, 0x5a) || starts(bytes, 0x7f, 0x45, 0x4c, 0x46) || starts(bytes, 0x50, 0x4b) ||
        starts(bytes, 0xd0, 0xcf) || starts(bytes, 0x25, 0x50, 0x44, 0x46)) return signatureError();
    decodeFoundationText(bytes, foundationFileLimit);
  } else if (type.extension === "png") {
    if (!starts(bytes, 137, 80, 78, 71, 13, 10, 26, 10)) return signatureError();
    if (bytes.length >= 24) {
      if (ascii(bytes, 12, 16) !== "IHDR") return signatureError();
      const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
      imageSize(view.getUint32(16), view.getUint32(20));
    }
  } else if (type.extension === "jpg" || type.extension === "jpeg") {
    if (!starts(bytes, 255, 216, 255)) return signatureError();
    // Frame dimensions can be inspected without decoding potentially huge images.
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    for (let offset = 2; offset + 4 < Math.min(bytes.length, 262144);) {
      if (bytes[offset] !== 255) break;
      const marker = bytes[offset + 1]; offset += 2;
      if (marker === 255 || marker === 0 || marker === 216 || marker >= 208 && marker <= 217) continue;
      if (offset + 2 > bytes.length) break;
      const size = view.getUint16(offset);
      if (size < 2 || offset + size > bytes.length) break;
      if ([192, 193, 194, 195, 197, 198, 199, 201, 202, 203, 205, 206, 207].includes(marker) && size >= 7) {
        imageSize(view.getUint16(offset + 5), view.getUint16(offset + 3)); break;
      }
      offset += size;
    }
  } else if (type.extension === "webp") {
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    if (bytes.length < 16 || ascii(bytes, 0, 4) !== "RIFF" || ascii(bytes, 8, 12) !== "WEBP" ||
        view.getUint32(4, true) + 8 !== bytes.length || !["VP8 ", "VP8L", "VP8X"].includes(ascii(bytes, 12, 16))) return signatureError();
    if (bytes.length >= 30 && ascii(bytes, 12, 16) === "VP8X") {
      imageSize(1 + bytes[24] + (bytes[25] << 8) + (bytes[26] << 16), 1 + bytes[27] + (bytes[28] << 8) + (bytes[29] << 16));
    }
  } else if (type.extension === "heic") {
    if (bytes.length < 16 || ascii(bytes, 4, 8) !== "ftyp") return signatureError();
    const size = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength).getUint32(0);
    if (size < 16 || size > bytes.length || size > 1024) return signatureError();
    const brands = [ascii(bytes, 8, 12)];
    for (let offset = 16; offset + 4 <= size; offset += 4) brands.push(ascii(bytes, offset, offset + 4));
    if (!brands.some(brand => ["heic", "heix", "hevc", "hevx", "mif1"].includes(brand))) return signatureError();
  }
  return { mime: type.mime, kind: type.kind };
}

export async function readFoundationFiles(files: readonly File[], remainingBytes: number, isCurrent: () => boolean) {
  if (!isCurrent()) return null;
  const accepted: FoundationAcceptedFile[] = [], issues: FoundationImportIssue[] = [];
  if (files.length > 100) return { accepted, issues: [{ filename: "선택한 파일", reason: "한 번에 최대 100개 파일을 추가할 수 있습니다." }] };
  let remaining = Math.max(0, Math.min(foundationLocalLimit, Number.isFinite(remainingBytes) ? remainingBytes : 0));
  for (const file of files) {
    if (!isCurrent()) return null;
    try {
      filenameType(file.name);
      if (!Number.isSafeInteger(file.size) || file.size <= 0) throw new Error("빈 파일은 추가할 수 없습니다.");
      if (file.size > foundationFileLimit) throw new Error("파일당 최대 20 MB까지 추가할 수 있습니다.");
      if (file.size > remaining) throw new Error("이 창의 선택 파일 합계는 100 MB까지입니다. 파일을 나누어 준비하세요.");
      let bytes: Uint8Array;
      try { bytes = new Uint8Array(await file.arrayBuffer()); } catch { throw new Error("파일을 읽지 못했습니다. 원본을 다시 선택해 주세요."); }
      if (!isCurrent()) return null;
      if (bytes.length !== file.size) throw new Error("파일 크기가 달라졌습니다. 원본을 다시 선택해 주세요.");
      const type = inspectFoundationFile(file.name, bytes);
      const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", new Uint8Array(bytes).buffer));
      if (!isCurrent()) return null;
      const sha256 = Array.from(digest, byte => byte.toString(16).padStart(2, "0")).join("");
      accepted.push({ filename: file.name, ...type, bytes, sha256 }); remaining -= bytes.length;
    } catch (error) {
      if (!isCurrent()) return null;
      issues.push({ filename: typeof file.name === "string" ? file.name.slice(0, 200) : "선택한 파일", reason: error instanceof Error ? error.message : "파일을 확인하지 못했습니다." });
    }
  }
  return isCurrent() ? { accepted, issues } : null;
}

async function zipText(bytes: Uint8Array, entry: ZipEntry, isCurrent: () => boolean) {
  if (!isCurrent()) return null;
  const input = bytes.subarray(entry.start, entry.start + entry.compressed);
  let output: Uint8Array;
  if (entry.method === 0) output = new Uint8Array(input);
  else {
    if (typeof DecompressionStream === "undefined") return fail("이 브라우저에서 Excel 압축을 읽지 못합니다. 원본을 내려받아 Excel에서 확인해 주세요.");
    let reader: ReadableStreamDefaultReader<Uint8Array> | undefined;
    try {
      reader = new Blob([new Uint8Array(input).buffer]).stream().pipeThrough(new DecompressionStream("deflate-raw")).getReader();
      const chunks: Uint8Array[] = []; let size = 0;
      while (true) {
        const chunk = await reader.read();
        if (!isCurrent()) { await reader.cancel(); return null; }
        if (chunk.done) break;
        size += chunk.value.length;
        if (size > entry.size || size > zipPartLimit) { await reader.cancel(); return zipError(); }
        chunks.push(chunk.value);
      }
      output = new Uint8Array(size); let offset = 0;
      for (const chunk of chunks) { output.set(chunk, offset); offset += chunk.length; }
    } catch { return fail("Excel 압축 데이터를 확인하지 못했습니다. 원본 파일을 확인하세요."); }
    finally { reader?.releaseLock(); }
  }
  if (!isCurrent()) return null;
  if (output.length !== entry.size || crc32(output) !== entry.crc) return zipError();
  try { return new TextDecoder("utf-8", { fatal: true }).decode(output); } catch { return zipError(); }
}

type XmlHandlers = { start(name: string, attributes: Record<string, string>): void; text(text: string): void; end(name: string): void };

/** Read-only access to the same bounded ZIP decoder used by foundation previews. */
export function openFoundationZip(bytes: Uint8Array) {
  if (!bytes.length || bytes.length > foundationFileLimit) return fail("빈 파일 또는 20 MB를 넘는 파일은 추가할 수 없습니다.");
  const snapshot = new Uint8Array(bytes), entries = zipEntries(snapshot);
  return {
    names: Object.freeze([...entries.keys()]) as readonly string[],
    readText(name: string, isCurrent: () => boolean = () => true): Promise<string | null> {
      const entry = entries.get(name);
      return entry ? zipText(snapshot, entry, isCurrent) : Promise.resolve(null);
    },
  };
}

/** XML callbacks expose strings only; DTDs, general entities and network access stay prohibited. */
export function walkFoundationXml(input: string, expectedRoot: string, handlers: XmlHandlers) {
  walkXml(input, expectedRoot, handlers);
}

function xmlValue(value: string) {
  let result = "", position = 0, count = 0;
  while (position < value.length) {
    const start = value.indexOf("&", position);
    if (start < 0) { result += value.slice(position); break; }
    const end = value.indexOf(";", start + 1);
    if (end < 0 || end - start > 32 || ++count > 100000) return fail("Excel XML에 잘못된 엔터티가 있습니다.");
    const entity = value.slice(start + 1, end);
    let decoded: string;
    if (entity === "amp") decoded = "&";
    else if (entity === "lt") decoded = "<";
    else if (entity === "gt") decoded = ">";
    else if (entity === "quot") decoded = '"';
    else if (entity === "apos") decoded = "'";
    else {
    let code: number;
    if (/^#x[0-9a-f]+$/i.test(entity)) code = Number.parseInt(entity.slice(2), 16);
    else if (/^#\d+$/.test(entity)) code = Number.parseInt(entity.slice(1), 10);
    else return fail("Excel XML에 지원하지 않는 엔터티가 있습니다.");
    if (!(code === 9 || code === 10 || code === 13 || code >= 32 && code <= 0x10ffff && !(code >= 0xd800 && code <= 0xdfff)))
      return fail("Excel XML에 잘못된 문자가 있습니다.");
      decoded = String.fromCodePoint(code);
    }
    result += value.slice(position, start) + decoded;
    position = end + 1;
  }
  return result;
}
/** Small bounded event parser: no DTD, entities, network access, or general XML object tree. */
function walkXml(input: string, expectedRoot: string, handlers: XmlHandlers) {
  if (input.length > zipPartLimit || /<!DOCTYPE|<!ENTITY/i.test(input) || /[\u0000-\u0008\u000b\u000c\u000e-\u001f]/.test(input))
    return fail("Excel XML에 허용되지 않는 내용이 있습니다.");
  const stack: string[] = []; let offset = 0, roots = 0, events = 0;
  while (offset < input.length) {
    if (++events > 400000) return fail("Excel 구조가 미리보기 한도를 넘습니다.");
    if (input[offset] !== "<") {
      let end = input.indexOf("<", offset); if (end < 0) end = input.length;
      const value = input.slice(offset, end);
      if (!stack.length && value.trim()) return zipError();
      handlers.text(xmlValue(value)); offset = end; continue;
    }
    if (input.startsWith("<!--", offset)) {
      const end = input.indexOf("-->", offset + 4); if (end < 0) return zipError(); offset = end + 3; continue;
    }
    if (input.startsWith("<?", offset)) {
      const end = input.indexOf("?>", offset + 2); if (end < 0) return zipError(); offset = end + 2; continue;
    }
    if (input.startsWith("<![CDATA[", offset)) {
      const end = input.indexOf("]]>", offset + 9); if (end < 0 || !stack.length) return zipError();
      handlers.text(input.slice(offset + 9, end)); offset = end + 3; continue;
    }
    if (input.startsWith("<!", offset)) return zipError();
    let end = offset + 1, quote = "";
    for (; end < input.length && end - offset <= 8192; end++) {
      const character = input[end];
      if (quote) { if (character === quote) quote = ""; }
      else if (character === '"' || character === "'") quote = character;
      else if (character === ">") break;
    }
    if (end >= input.length || end - offset > 8192) return zipError();
    const tag = input.slice(offset + 1, end);
    if (tag.startsWith("/")) {
      const name = tag.slice(1).trim();
      if (stack.pop() !== name) return zipError();
      handlers.end(name.split(":").pop()!);
    } else {
      const selfClosing = /\/\s*$/.test(tag), content = selfClosing ? tag.replace(/\/\s*$/, "") : tag;
      const match = /^([A-Za-z_][\w:.-]*)([\s\S]*)$/.exec(content); if (!match) return zipError();
      const name = match[1], local = name.split(":").pop()!, attributes: Record<string, string> = Object.create(null);
      if (!stack.length && (++roots !== 1 || local !== expectedRoot)) return zipError();
      let rest = match[2], count = 0;
      while (rest.trim()) {
        const attribute = /^\s+([A-Za-z_][\w:.-]*)\s*=\s*(?:"([^"]*)"|'([^']*)')/.exec(rest);
        if (!attribute || ++count > 64 || Object.hasOwn(attributes, attribute[1])) return zipError();
        attributes[attribute[1]] = xmlValue(attribute[2] ?? attribute[3]); rest = rest.slice(attribute[0].length);
      }
      if (stack.length >= 64) return fail("Excel XML 중첩이 미리보기 한도를 넘습니다.");
      handlers.start(local, attributes);
      if (selfClosing) handlers.end(local); else stack.push(name);
    }
    offset = end + 1;
  }
  if (stack.length || roots !== 1) return zipError();
}
async function firstWorksheet(bytes: Uint8Array, entries: Map<string, ZipEntry>, isCurrent: () => boolean) {
  const workbook = entries.get("xl/workbook.xml"), relationships = entries.get("xl/_rels/workbook.xml.rels");
  if (!workbook || !relationships) return zipError();
  const xml = await zipText(bytes, workbook, isCurrent); if (xml === null) return null;
  let selected = "";
  walkXml(xml, "workbook", {
    start(name, attributes) {
      if (name !== "sheet" || selected || ["hidden", "veryHidden"].includes(attributes.state)) return;
      selected = attributes["r:id"] || Object.entries(attributes).find(([key]) => key.endsWith(":id"))?.[1] || "";
      if (!selected) return zipError();
    },
    text() {}, end() {},
  });
  if (!selected) return fail("Excel에 미리볼 표시 시트가 없습니다.");
  const links = await zipText(bytes, relationships, isCurrent); if (links === null) return null;
  let target = "", matches = 0;
  walkXml(links, "Relationships", {
    start(name, attributes) {
      if (name !== "Relationship" || attributes.Id !== selected) return;
      if (++matches !== 1 || !attributes.Type?.endsWith("/worksheet") || attributes.TargetMode === "External" ||
          !attributes.Target || /[:\\%?#\u0000-\u001f]/.test(attributes.Target))
        return fail("외부 연결이나 지원하지 않는 Excel 시트는 미리보지 않습니다.");
      const path = attributes.Target.startsWith("/") ? attributes.Target.slice(1) : "xl/" + attributes.Target;
      const segments: string[] = [];
      for (const part of path.split("/")) {
        if (part === ".") continue;
        if (part === "..") { if (!segments.length) return zipError(); segments.pop(); }
        else if (!part) return zipError();
        else segments.push(part);
      }
      target = segments.join("/");
      if (!/^xl\/worksheets\/[^/]+\.xml$/.test(target)) return zipError();
    },
    text() {}, end() {},
  });
  const sheet = entries.get(target);
  if (!sheet || matches !== 1) return zipError();
  return sheet;
}
async function previewXlsx(bytes: Uint8Array, isCurrent: () => boolean): Promise<FoundationFilePreview | null> {
  const entries = zipEntries(bytes);
  const sheet = await firstWorksheet(bytes, entries, isCurrent);
  if (sheet === null) return null;
  const shared: string[] = []; let stringValue = "", stringOpen = false, textOpen = false, sharedSize = 0, truncated = false;
  const strings = entries.get("xl/sharedStrings.xml");
  if (strings) {
    const xml = await zipText(bytes, strings, isCurrent); if (xml === null) return null;
    walkXml(xml, "sst", {
      start(name) { if (name === "si") { stringOpen = true; stringValue = ""; } if (name === "t") textOpen = true; },
      text(value) { if (stringOpen && textOpen) { if (stringValue.length + value.length > 4096) truncated = true; stringValue = (stringValue + value).slice(0, 4096); } },
      end(name) {
        if (name === "t") textOpen = false;
        if (name === "si") {
          if (shared.length >= 50000 || (sharedSize += stringValue.length) > 2 * 1024 * 1024) return fail("Excel 문자열이 미리보기 한도를 넘습니다.");
          shared.push(stringValue); stringOpen = false;
        }
      },
    });
  }
  const xml = await zipText(bytes, sheet, isCurrent); if (xml === null) return null;
  const rows: string[][] = []; let row: string[] | null = null, rowNumber = 0, nextColumn = 0, column = 0;
  let cellType = "", cellOpen = false, value = "", inline = "", formula = "", capture = "", formulaFound = false;
  function cellText(text: string) {
    if (capture === "v") value = (value + text).slice(0, 4096);
    if (capture === "t") inline = (inline + text).slice(0, 4096);
    if (capture === "f") formula = (formula + text).slice(0, 4095);
  }
  walkXml(xml, "worksheet", {
    start(name, attributes) {
      if (name === "row") {
        rowNumber++; row = rowNumber <= 201 ? [] : null; nextColumn = 0;
        if (!row) truncated = true;
      }
      if (name === "c" && rowNumber) {
        cellOpen = true; cellType = attributes.t || ""; value = ""; inline = ""; formula = ""; formulaFound = false;
        const reference = attributes.r;
        if (reference) {
          const match = /^([A-Z]{1,3})[1-9]\d{0,6}$/.exec(reference); if (!match) return zipError();
          column = [...match[1]].reduce((number, character) => number * 26 + character.charCodeAt(0) - 64, 0) - 1;
        } else column = nextColumn;
        if (column < nextColumn) return zipError();
        nextColumn = column + 1;
        if (column >= 30) truncated = true;
      }
      if (cellOpen && ["v", "t", "f"].includes(name)) {
        capture = name; if (name === "f") formulaFound = true;
      }
    },
    text(text) { if (cellOpen) { if (text.length > 4096) truncated = true; cellText(text); } },
    end(name) {
      if (name === capture) capture = "";
      if (name === "c") {
        let result = formulaFound ? "=" + formula : cellType === "inlineStr" ? inline : value;
        if (!formulaFound && cellType === "s") {
          if (!/^\d+$/.test(value) || Number(value) >= shared.length) return zipError();
          result = shared[Number(value)];
        }
        if (row && column < 30) { while (row.length <= column) row.push(""); row[column] = result; }
        cellOpen = false;
      }
      if (name === "row") { if (row) rows.push(row); row = null; }
    },
  });
  if (!isCurrent()) return null;
  if (!rows.length) return fail("첫 Excel 시트에 표시할 표가 없습니다.");
  const width = Math.min(30, Math.max(...rows.map(row => row.length), 1));
  const columns = Array.from({ length: width }, (_, index) => rows[0][index] || "열 " + (index + 1));
  return { kind: "table", columns, rows: rows.slice(1).map(row => Array.from({ length: width }, (_, index) => row[index] || "")), truncated,
    note: "통합문서의 첫 표시 워크시트 앞 200행·30열을 읽기 전용으로 표시합니다. 수식은 실행하지 않으며 날짜·서식은 원본 Excel에서 확인하세요." };
}

/** Preview never uploads, edits, evaluates a formula, follows a link, or runs OCR. */
export async function foundationFilePreview(file: File, isCurrent: () => boolean = () => true): Promise<FoundationFilePreview | null> {
  if (!isCurrent()) return null;
  filenameType(file.name);
  if (!file.size || file.size > foundationFileLimit) return fail("20 MB 이하 원본 파일을 선택해 주세요.");
  let bytes: Uint8Array;
  try { bytes = new Uint8Array(await file.arrayBuffer()); } catch { return fail("미리볼 원본 파일을 읽지 못했습니다."); }
  if (!isCurrent()) return null;
  if (bytes.length !== file.size) return fail("파일 크기가 달라졌습니다. 원본을 다시 선택하세요.");
  const { kind, mime } = inspectFoundationFile(file.name, bytes);
  if (kind === "csv") return previewFoundationCSV(bytes);
  if (kind === "xlsx") return previewXlsx(bytes, isCurrent);
  if (kind === "image") return { kind: "image", mime, note: "선택한 원본 이미지입니다. 글자 인식이나 업무 자료 등록을 수행하지 않습니다." };
  return { kind: "download", note: kind === "xls" ? "이전 Excel 형식은 원본 내려받기를 지원합니다. 표 미리보기는 XLSX·CSV로 준비해 주세요."
    : kind === "heic" ? "HEIC 원본 보관·내려받기를 지원합니다. 이미지 미리보기는 JPEG·PNG로 준비해 주세요."
      : "문서 작업실에서 원본 양식을 열거나 원본 파일을 내려받을 수 있습니다." };
}
