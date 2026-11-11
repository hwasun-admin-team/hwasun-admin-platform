const previewBytes = 2 * 1024 * 1024;
const originalBytes = 20 * 1024 * 1024;
const previewRows = 200;
const previewColumns = 30;
const previewCellCharacters = 4096;
const controls = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f]/;

/** Decode plain text only. No formula evaluation, HTML parsing, or remote conversion. */
export function decodeFoundationText(bytes: Uint8Array, maxBytes = previewBytes): { text: string; encoding: string } {
  if (!(bytes instanceof Uint8Array) || !Number.isSafeInteger(maxBytes) || maxBytes < 1 || maxBytes > originalBytes)
    throw new Error("표 자료의 허용 크기를 확인해 주세요.");
  if (!bytes.byteLength) throw new Error("내용이 없는 표 자료입니다.");
  if (bytes.byteLength > maxBytes) throw new Error("표 미리보기의 허용 크기를 초과했습니다. 원본 파일을 내려받아 확인해 주세요.");
  let value: string;
  let encoding: string;
  try {
    if (bytes[0] === 0xff && bytes[1] === 0xfe) {
      value = new TextDecoder("utf-16le", { fatal: true }).decode(bytes); encoding = "UTF-16LE";
    } else if (bytes[0] === 0xfe && bytes[1] === 0xff) {
      value = new TextDecoder("utf-16be", { fatal: true }).decode(bytes); encoding = "UTF-16BE";
    } else {
      try { value = new TextDecoder("utf-8", { fatal: true }).decode(bytes); encoding = "UTF-8"; }
      catch { value = new TextDecoder("euc-kr", { fatal: true }).decode(bytes); encoding = "EUC-KR"; }
    }
  } catch {
    throw new Error("표의 문자 인코딩을 읽지 못했습니다. UTF-8 CSV로 저장한 원본을 사용해 주세요.");
  }
  value = value.replace(/^\uFEFF/, "");
  if (!value.trim() || controls.test(value))
    throw new Error("일반 표 텍스트가 아니거나 읽을 수 없는 제어 문자가 포함되어 있습니다.");
  return { text: value, encoding };
}

export type FoundationCSVPreview = {
  kind: "table";
  columns: string[];
  rows: string[][];
  truncated: boolean;
  note: string;
};

/** Scan the entire bounded CSV so malformed later rows cannot hide beyond the displayed preview. */
export function previewFoundationCSV(bytes: Uint8Array): FoundationCSVPreview {
  const { text, encoding } = decodeFoundationText(bytes);
  let mode: "start" | "plain" | "quoted" | "closed" = "start";
  let field = "";
  let fields: string[] = [];
  let fieldCount = 0;
  let rowStarted = false;
  let rowNonBlank = false;
  let header: string[] | null = null;
  let headerCount = 0;
  let maxColumns = 0;
  let dataRows = 0;
  let truncated = false;
  let uneven = false;
  const rows: string[][] = [];

  const append = (character: string) => {
    rowStarted = true;
    if (character.trim()) rowNonBlank = true;
    if (field.length < previewCellCharacters) field += character;
    else truncated = true;
  };
  const finishField = () => {
    fieldCount++;
    if (fieldCount <= previewColumns) fields.push(field);
    else truncated = true;
    field = ""; mode = "start";
  };
  const finishRow = () => {
    if (rowNonBlank) {
      maxColumns = Math.max(maxColumns, Math.min(fieldCount, previewColumns));
      if (header === null) { header = fields; headerCount = fieldCount; }
      else {
        if (fieldCount !== headerCount) uneven = true;
        dataRows++;
        if (dataRows <= previewRows) rows.push(fields);
        else truncated = true;
      }
    }
    fields = []; fieldCount = 0; rowStarted = false; rowNonBlank = false;
  };
  const malformed = () => { throw new Error("CSV의 따옴표나 열 구분이 올바르지 않습니다. 원본 표를 CSV로 다시 저장해 주세요."); };

  for (let index = 0; index < text.length; index++) {
    const character = text[index];
    if (mode === "quoted") {
      if (character === '"') {
        if (text[index + 1] === '"') { append('"'); index++; }
        else mode = "closed";
      } else append(character);
      continue;
    }
    if (character === ",") {
      rowStarted = true; finishField(); continue;
    }
    if (character === "\n" || character === "\r") {
      finishField(); finishRow();
      if (character === "\r" && text[index + 1] === "\n") index++;
      continue;
    }
    if (mode === "closed") malformed();
    if (character === '"') {
      if (mode !== "start") malformed();
      mode = "quoted"; rowStarted = true;
    } else { append(character); mode = "plain"; }
  }
  if (mode === "quoted") malformed();
  if (rowStarted || fieldCount || mode !== "start") { finishField(); finishRow(); }
  if (header === null) throw new Error("미리 볼 수 있는 표 내용이 없습니다.");
  const columns: string[] = Array.from({ length: maxColumns }, (_, index) => {
    const title = header![index] || "";
    return title.trim() ? title : `열${index + 1}`;
  });
  return {
    kind: "table", columns,
    rows: rows.map(row => Array.from({ length: maxColumns }, (_, index) => row[index] ?? "")),
    truncated,
    note: `${encoding} CSV의 첫 행을 열 이름으로 표시합니다. 수식은 실행하지 않는 읽기 전용 미리보기입니다.${truncated ? " 최대 200행·30열과 긴 셀의 일부만 표시하며 원본은 보존합니다." : ""}${uneven ? " 행마다 열 수가 달라 원본 대조가 필요합니다." : ""}`,
  };
}
