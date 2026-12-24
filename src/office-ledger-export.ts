import { strToU8, zipSync } from "fflate";
import { opsDate } from "./operations-model";
import { dueDate, isDone, ledgerReference, validateLedger, volunteerMinutes, type LedgerKind, type LedgerRecord, type LedgerValues } from "./office-ledger-model";

const mime = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
const ns = "http://schemas.openxmlformats.org/spreadsheetml/2006/main";
const rel = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
const part = (xml: string) => strToU8('<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' + xml);
const col = (i: number) => String.fromCharCode(65 + i);
const esc = (s: string) => s.replace(/[\x00-\x08\x0b\x0c\x0e-\x1f\ufffe\uffff]/g, "")
  .replace(/_(?=x[0-9a-f]{4}_)/gi, "_x005F_").replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");

type Cell = string | number | undefined;
type Sheet = { name: string; title: string; columns: string[]; widths: number[]; notice: string };
const sheets: Record<LedgerKind, Sheet> = {
  official: {
    name: "공문수발", title: "공문 수발신·회신 관리대장",
    columns: ["대장번호", "처리번호", "구분", "문서번호", "상대 기관", "제목", "담당자", "수발일", "처리 상태", "회신 기한", "회신 번호", "전달 일시", "전달·회신 근거", "기한 대조"],
    widths: [17, 12, 7, 15, 15, 22, 11, 13, 12, 13, 14, 14, 30, 11],
    notice: "기한은 회신이 남은 공문에만 표시합니다. 발신 준비·부분 발송·반송은 발송 완료에 포함하지 않습니다.",
  },
  safety: {
    name: "시설점검", title: "시설 점검·조치대장",
    columns: ["대장번호", "시설 번호·명", "장소·구역", "점검 항목", "점검일·예정일", "진행 상태", "담당자", "조치 기한", "조치 내용", "조치일", "재점검자", "재점검일", "다음 점검일", "확인 근거", "기한 대조"],
    widths: [17, 14, 12, 18, 13, 13, 11, 13, 28, 13, 11, 13, 13, 30, 11],
    notice: "조치일과 현장 재점검일을 구분합니다. 재점검 대기·보완은 조치가 끝난 기록에 포함하지 않습니다.",
  },
  volunteer: {
    name: "봉사시간", title: "자원봉사 배치·활동 확인대장",
    // Keep C:H compatible with the six-column volunteer time review.
    columns: ["대장번호", "예정 시간", "관리번호", "활동일", "상태", "시작", "종료", "제외(분)", "활동 내용", "장소", "담당자", "확인일", "확인 근거", "발급 처리번호", "집계 구분", "집계(분)"],
    widths: [17, 14, 14, 13, 8, 8, 8, 10, 24, 14, 12, 13, 30, 15, 12, 10],
    notice: "시작·종료는 실제 활동 시각입니다. 확인한 시간에서 휴게를 뺀 분만 집계합니다. 증명은 기관의 발급 절차를 따릅니다.",
  },
};

// A defensive check for combined exports. Hold every confirmed row involved in a
// collision, including nested slots; comparing adjacent rows alone is insufficient.
function overlapping(rows: LedgerValues[]) {
  const groups = new Map<string, LedgerValues[]>();
  const held = new Set<LedgerValues>();
  for (const v of rows) {
    if (!volunteerMinutes(v)) continue;
    const key = v.code.toUpperCase().replace("-", "") + "/" + v.date;
    const slots = groups.get(key) ?? [];
    slots.push(v);
    groups.set(key, slots);
  }
  for (const slots of groups.values()) {
    slots.sort((a, b) => a.start.localeCompare(b.start));
    let last: LedgerValues | undefined;
    for (const slot of slots) {
      if (last && slot.start < last.end) { held.add(last); held.add(slot); }
      if (!last || slot.end > last.end) last = slot;
    }
  }
  return held;
}

function ledgerRows(kind: LedgerKind, records: LedgerRecord[], today: string) {
  const values = records.map(r=>r.values);
  const held = kind === "volunteer" ? overlapping(values) : new Set<LedgerValues>();
  let included = 0, minutes = 0, late = 0, dueNow = 0, waiting = 0, incomplete = 0;
  const rows: Cell[][] = values.map((v, index) => {
    const serial = ledgerReference(kind,records[index].id);
    if (kind === "volunteer") {
      const overlap = held.has(v);
      const counted = overlap ? 0 : volunteerMinutes(v);
      const state = overlap || v.status === "확인 보류" ? "보류" : counted ? "확인" : v.status === "취소" ? "취소" : "예정";
      if (counted) { included++; minutes += counted; }
      if (overlap) incomplete++;
      const excluded = v.rest ? Number(v.rest) : undefined;
      return [serial, v.planStart && v.planStart + "–" + v.planEnd, v.code, v.date, state, v.start, v.end, excluded,
        v.title, v.place, v.owner, v.checked, v.evidence, v.certificate, overlap ? "중복 보류" : counted ? "포함" : "제외", counted];
    }
    const due = dueDate(kind, v);
    const check = !due ? (isDone(kind, v) ? (v.status === "취소" ? "취소" : "종결") : "") :
      due < today ? "기한 경과" : due === today ? "오늘까지" : "기한 전";
    if (due && due < today) late++;
    if (due === today) dueNow++;
    if (kind === "official") {
      if (["부분 발송", "반송"].includes(v.status)) incomplete++;
      return [serial, v.receipt, v.direction, v.number, v.agency, v.title, v.owner, v.date, v.status, v.due,
        v.reply, v.sentDate && v.sentDate + " " + v.sentTime, v.evidence, check];
    }
    if (v.status === "재점검 대기") waiting++;
    if (v.status === "재점검 보완") incomplete++;
    return [serial, v.facility, v.place, v.title, v.date, v.status, v.owner, v.due, v.action,
      v.actionDate, v.reviewer, v.checked, v.next, v.evidence, check];
  });
  const detail = kind === "volunteer" ? `포함 ${included}건    ·    중복 보류 ${incomplete}건    ·    합계 ${minutes}분` :
    kind === "safety" ? `기한 경과 ${late}건    ·    재점검 대기 ${waiting}건    ·    보완 ${incomplete}건` :
    `기한 경과 ${late}건    ·    오늘 기한 ${dueNow}건    ·    부분 발송·반송 ${incomplete}건`;
  return { rows, summary: `기준일 ${today}    ·    내보낸 기록 ${values.length}건    ·    ${detail}` };
}

// All user strings are inline text. Only controlled counters become numeric cells.
function cell(ref: string, value: Cell, style: number) {
  const attr = `r="${ref}" s="${style}"`;
  if (value === undefined || value === "") return `<c ${attr}/>`;
  if (typeof value === "number") return `<c ${attr} t="n"><v>${value}</v></c>`;
  return `<c ${attr} t="inlineStr"><is><t xml:space="preserve">${esc(value)}</t></is></c>`;
}

function height(row: Cell[], widths: number[]) {
  let lines = 1;
  row.forEach((text, i) => {
    if (typeof text !== "string") return;
    const estimate = text.split("\n").reduce((sum, line) => sum + Math.max(1,
      Math.ceil(line.replace(/[^\x00-\x7f]/gu, "aa").length / (widths[i] - 1))), 0);
    lines = Math.max(lines, estimate);
  });
  return Math.min(400, 12 + 16 * lines);
}

function styles() {
  const font = (size: number, color: string, bold = false) =>
    `<font><name val="맑은 고딕"/>${bold ? "<b/>" : ""}<color rgb="FF${color}"/><sz val="${size}"/></font>`;
  const fill = (color: string) =>
    `<fill><patternFill patternType="solid"><fgColor rgb="FF${color}"/><bgColor indexed="64"/></patternFill></fill>`;
  const edge = ["left", "right", "top", "bottom"].map(side =>
    `<${side} style="thin"><color rgb="FFB5C7C2"/></${side}>`).join("");
  const xf = (fontId: number, fillId: number, borderId: number, horizontal = "center") =>
    `<xf xfId="0" fontId="${fontId}" fillId="${fillId}" borderId="${borderId}" numFmtId="0"
       applyFont="1" applyFill="1" applyAlignment="1" applyBorder="1">
       <alignment horizontal="${horizontal}" vertical="center" wrapText="1"/></xf>`;
  const formats = [xf(0, 0, 0), xf(1, 0, 0), xf(2, 2, 0), xf(0, 0, 0), xf(3, 3, 1), xf(0, 0, 1), xf(0, 4, 1),
    xf(0, 0, 1, "left"), xf(0, 4, 1, "left"), xf(4, 5, 1)];
  return part(`<styleSheet xmlns="${ns}">
    <fonts count="5">${font(11, "223943")}${font(18, "105947", true)}${font(11, "174C40", true)}${font(11, "FFFFFF", true)}${font(11, "8E351A", true)}</fonts>
    <fills count="6"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill>
      ${fill("E6F2EE")}${fill("126653")}${fill("F3F9F6")}${fill("FFF1DF")}</fills>
    <borders count="2"><border/><border>${edge}</border></borders>
    <cellStyleXfs count="1"><xf fontId="0" fillId="0" borderId="0" numFmtId="0"/></cellStyleXfs>
    <cellXfs count="${formats.length}">${formats.join("")}</cellXfs>
    <cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles>
  </styleSheet>`);
}

function worksheet(info: Sheet, rows: Cell[][], summary: string) {
  const end = col(info.columns.length - 1);
  const count = rows.length + 4;
  const cols = info.widths.map((w, i) => `<col min="${i + 1}" max="${i + 1}" width="${w}" customWidth="1"/>`).join("");
  const row = (n: number, ht: number, xml: string) => `<row r="${n}" ht="${ht}" customHeight="1">${xml}</row>`;
  const titles = [info.title, summary, info.notice].map((text, i) => row(i + 1, i === 0 ? 36 : 25, cell("A" + (i + 1), text, i + 1)));
  const header = row(4, 36, info.columns.map((name, i) => cell(col(i) + "4", name, 4)).join(""));
  const body = rows.map((items, i) => row(i + 5, height(items, info.widths), items.map((v, j) => {
    const warn = v === "기한 경과" || v === "재점검 보완" || v === "중복 보류" || v === "반송";
    return cell(col(j) + (i + 5), v, warn ? 9 : (info.widths[j] >= 18 ? 7 : 5) + i % 2);
  }).join(""))).join("");
  return { end, count, xml: part(`<worksheet xmlns="${ns}">
    <sheetPr><pageSetUpPr fitToPage="1"/></sheetPr>
    <dimension ref="A1:${end}${count}"/>
    <sheetViews><sheetView showGridLines="0" workbookViewId="0">
      <pane ySplit="4" topLeftCell="A5" activePane="bottomLeft" state="frozen"/>
    </sheetView></sheetViews>
    <sheetFormatPr defaultRowHeight="26"/><cols>${cols}</cols>
    <sheetData>${titles.join("")}${header}${body}</sheetData>
    ${rows.length ? `<autoFilter ref="A4:${end}${count}"/>` : ""}
    <mergeCells count="3">${titles.map((_, i) => `<mergeCell ref="A${i + 1}:${end}${i + 1}"/>`).join("")}</mergeCells>
    <printOptions horizontalCentered="1"/>
    <pageMargins left="0.25" right="0.25" top="0.4" bottom="0.45" header="0.2" footer="0.2"/>
    <pageSetup paperSize="9" orientation="landscape" fitToWidth="1" fitToHeight="0"/>
    <headerFooter><oddFooter>&amp;L${info.name}&amp;R&amp;P / &amp;N</oddFooter></headerFooter>
  </worksheet>`) };
}

function relationships(rows: string[][]) {
  return part(`<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${rows.map(
    ([type, target], i) => `<Relationship Id="rId${i + 1}" Type="${rel}/${type}" Target="${target}"/>`
  ).join("")}</Relationships>`);
}

/** Export the verified selection only. Omit private notes, identities, audit reasons and row keys. */
export function ledgerFile(kind: LedgerKind, records: LedgerRecord[], today: string): File {
  if (!opsDate(today) || records.length > 1048572 || records.some(row => Object.keys(validateLedger(kind, row.values, today, [])).length))
    throw Error("기준 날짜와 대장 기록을 확인한 뒤 다시 시도하세요.");
  const info = sheets[kind];
  const { rows, summary } = ledgerRows(kind, records, today);
  const { end, count, xml } = worksheet(info, rows, summary);
  const bytes = zipSync({
    "[Content_Types].xml": part(`<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
      <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
      <Default Extension="xml" ContentType="application/xml"/>
      <Override PartName="/xl/workbook.xml" ContentType="${mime}.main+xml"/>
      <Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>
      <Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>
    </Types>`),
    "_rels/.rels": relationships([["officeDocument", "xl/workbook.xml"]]),
    "xl/_rels/workbook.xml.rels": relationships([["worksheet", "worksheets/sheet1.xml"], ["styles", "styles.xml"]]),
    "xl/workbook.xml": part(`<workbook xmlns="${ns}" xmlns:r="${rel}">
      <sheets><sheet name="${info.name}" sheetId="1" r:id="rId1"/></sheets>
      <definedNames>
        <definedName name="_xlnm.Print_Area" localSheetId="0">'${info.name}'!$A$1:$${end}$${count}</definedName>
        <definedName name="_xlnm.Print_Titles" localSheetId="0">'${info.name}'!$1:$4</definedName>
      </definedNames>
    </workbook>`),
    "xl/worksheets/sheet1.xml": xml,
    "xl/styles.xml": styles(),
  });
  return new File([new Uint8Array(bytes)], info.name + "_" + today + ".xlsx", { type: mime });
}
