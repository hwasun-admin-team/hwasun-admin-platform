import { strToU8, zipSync } from "fflate";
import type { WorkTemplate } from "./work-forms-catalog";

const mime = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
const ns = "http://schemas.openxmlformats.org/spreadsheetml/2006/main";
const rel = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
const part = (xml: string) => strToU8('<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' + xml);
const escapeXml = (text: string) => text.replace(/[\x00-\x08\x0b\x0c\x0e-\x1f]/g, "")
  .replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
const col = (index: number) => String.fromCharCode(65 + index);

const style = { title: 1, description: 2, label: 3, entry: 4, heading: 5, numeric: 6, derived: 7, total: 8, memo: 9 };

function styles() {
  const font = (size: number, color: string, bold = false) =>
    `<font><name val="맑은 고딕"/>${bold ? "<b/>" : ""}<color rgb="FF${color}"/><sz val="${size}"/></font>`;
  const fill = (color: string) =>
    `<fill><patternFill patternType="solid"><fgColor rgb="FF${color}"/><bgColor indexed="64"/></patternFill></fill>`;
  const edge = ["left", "right", "top", "bottom"].map(side =>
    `<${side} style="thin"><color rgb="FFB5C7C2"/></${side}>`).join("");
  const xf = (fontId: number, fillId: number, align: string, border = 1, numeric = false) =>
    `<xf xfId="0" fontId="${fontId}" fillId="${fillId}" borderId="${border}" numFmtId="${numeric ? 164 : 0}"
       applyFont="1" applyFill="1" applyAlignment="1" applyBorder="1" applyNumberFormat="1">
       <alignment horizontal="${align}" vertical="center" ${numeric ? 'shrinkToFit="1"' : 'wrapText="1"'}/></xf>`;
  const formats = [
    '<xf xfId="0" fontId="0" fillId="0" borderId="0" numFmtId="0"/>',
    xf(1, 0, "center", 0), xf(0, 0, "center", 0), xf(2, 2, "center"), xf(0, 0, "center"),
    xf(3, 3, "center"), xf(0, 0, "right", 1, true), xf(2, 4, "right", 1, true),
    xf(2, 2, "right", 1, true), xf(0, 0, "left"),
  ];
  return part(`<styleSheet xmlns="${ns}">
    <numFmts count="1"><numFmt numFmtId="164" formatCode="#,##0;[Red](#,##0);0;@"/></numFmts>
    <fonts count="4">${font(10, "223943")}${font(17, "105947", true)}${font(10, "174C40", true)}${font(10, "FFFFFF", true)}</fonts>
    <fills count="5"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill>
      ${fill("E6F2EE")}${fill("126653")}${fill("F4F9F7")}</fills>
    <borders count="2"><border/><border>${edge}</border></borders>
    <cellStyleXfs count="1"><xf fontId="0" fillId="0" borderId="0" numFmtId="0"/></cellStyleXfs>
    <cellXfs count="${formats.length}">${formats.join("")}</cellXfs>
    <cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles>
  </styleSheet>`);
}

// Formulas are fixed here. Text in the catalog never becomes executable spreadsheet content.
function calculation(template: WorkTemplate) {
  const labels = template.columns.join("|");
  if (template.id === "supplies" && labels === "품명|규격|수량|단가(원)|예상금액(원)|구입처") {
    return { result: 4, firstTotal: 4, expression: (r: number) => `C${r}*D${r}` };
  }
  if (template.id === "expense" && labels === "항목|기간·구간|청구액(원)|공제액(원)|정산액(원)|증빙 번호") {
    return { result: 4, firstTotal: 2, expression: (r: number) => `C${r}-D${r}` };
  }
  if (template.id === "budget" && labels === "사업·항목|재원|예산액(원)|기집행(원)|이번 집행(원)|잔액(원)") {
    return { result: 5, firstTotal: 2, expression: (r: number) => `C${r}-D${r}-E${r}` };
  }
}

function sheet(template: WorkTemplate) {
  const { fields, columns, rows, notes, sign, title, description } = template;
  const calc = calculation(template);
  const width = Math.max(columns.length, 4);
  const end = col(width - 1);
  const split = Math.floor(width / 2);
  const lines: string[] = [], merges: string[] = [];
  const row = (height: number, cells = "") =>
    lines.push(`<row r="${lines.length + 1}" ht="${height}" customHeight="1">${cells}</row>`);
  const cell = (index: number, format: number, label = "", span = 1, formula?: string) => {
    const number = lines.length + 1;
    const ref = col(index) + number;
    if (span > 1) merges.push(`<mergeCell ref="${ref}:${col(index + span - 1)}${number}"/>`);
    const address = `r="${ref}" s="${format}"`;
    if (formula) return `<c ${address} t="str"><f>${escapeXml(formula)}</f><v/></c>`;
    return label ? `<c ${address} t="inlineStr"><is><t>${escapeXml(label)}</t></is></c>` : `<c ${address}/>`;
  };
  const pairs = (labels: string[], height: number) => {
    for (let i = 0; i < labels.length; i += 2) {
      const second = labels[i + 1];
      row(height, cell(0, style.label, labels[i]) + cell(1, style.entry, "", (second ? split : width) - 1)
        + (second ? cell(split, style.label, second) + cell(split + 1, style.entry, "", width - split - 1) : ""));
    }
  };
  row(35, cell(0, style.title, title, width));
  row(28, cell(0, style.description, description, width));
  pairs(fields, 32);
  row(10);
  row(30, columns.map((label, i) => cell(i, style.heading, label, i === columns.length - 1 ? width - i : 1)).join(""));
  const first = lines.length + 1, last = first + rows - 1;
  const fixed = 35 + 28 + 32 * Math.ceil(fields.length / 2) + 10 + 30 + (calc ? 50 : 0)
    + notes.length * 78 + 10 + 44 * Math.ceil(sign.length / 2);
  const lineHeight = Math.max(22, Math.min(54, Math.floor((737 - fixed) / rows)));
  for (let r = first; r <= last; r++) {
    row(lineHeight, columns.map((label, i) => {
      if (calc && i === calc.result) {
        const right = col(i - 1);
        const formula = `IF(COUNTA(A${r}:${right}${r})=0,"",IF(COUNT(C${r}:${right}${r})=${i - 2},${calc.expression(r)},"입력 확인"))`;
        return cell(i, style.derived, "", 1, formula);
      }
      const amount = label.endsWith("(원)") || !!calc && i === 2;
      return cell(i, amount ? style.numeric : style.entry, "", i === columns.length - 1 ? width - i : 1);
    }).join(""));
  }
  if (calc) {
    const range = (index: number) => `${col(index)}${first}:${col(index)}${last}`;
    const result = range(calc.result);
    let cells = cell(0, style.label, "합계", calc.firstTotal);
    for (let i = calc.firstTotal; i <= calc.result; i++) {
      const total = `IF(COUNTIF(${result},"입력 확인")>0,"입력 확인",IF(COUNT(${result})=0,"",SUM(${range(i)})))`;
      cells += cell(i, style.total, "", 1, total);
    }
    if (calc.result + 1 < width) cells += cell(calc.result + 1, style.label);
    row(28, cells);
    const hint = template.id === "supplies" ? "수량과 단가를 입력하면 예상금액과 합계가 계산됩니다."
      : "해당하는 금액이 없으면 0을 입력하세요. 계산에 필요한 금액이 빠지면 ‘입력 확인’으로 표시됩니다.";
    row(22, cell(0, style.description, hint, width));
  }
  for (const label of notes) {
    row(24, cell(0, style.label, label, width));
    row(54, cell(0, style.memo, "", width));
  }
  row(10);
  pairs(sign, 44);
  const widths = width === 4 ? [18, 31, 18, 31] : width === 5 ? [18, 27, 17, 18, 18]
    : width === 7 ? [14, 16, 13, 14, 16, 13, 12] : Array(width).fill(98 / width);
  const cols = widths.map((w, i) => `<col min="${i + 1}" max="${i + 1}" width="${w.toFixed(2)}" customWidth="1"/>`).join("");
  return { end, count: lines.length, xml: part(`<worksheet xmlns="${ns}">
    <sheetPr><pageSetUpPr fitToPage="1"/></sheetPr>
    <dimension ref="A1:${end}${lines.length}"/>
    <sheetViews><sheetView showGridLines="0" workbookViewId="0"/></sheetViews>
    <sheetFormatPr defaultRowHeight="18"/><cols>${cols}</cols><sheetData>${lines.join("")}</sheetData>
    <mergeCells count="${merges.length}">${merges.join("")}</mergeCells>
    <printOptions horizontalCentered="1"/>
    <pageMargins left="0.35" right="0.35" top="0.42" bottom="0.42" header="0.2" footer="0.2"/>
    <pageSetup paperSize="9" orientation="portrait" fitToWidth="1" fitToHeight="1"/>
  </worksheet>`) };
}

function relationships(rows: string[][]) {
  return part(`<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${rows.map(
    ([type, target], i) => `<Relationship Id="rId${i + 1}" Type="${rel}/${type}" Target="${target}"/>`
  ).join("")}</Relationships>`);
}

export function templateFile(template: WorkTemplate): File {
  const { end, count, xml } = sheet(template);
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
      <sheets><sheet name="업무서식" sheetId="1" r:id="rId1"/></sheets>
      <definedNames><definedName name="_xlnm.Print_Area" localSheetId="0">'업무서식'!$A$1:$${end}$${count}</definedName></definedNames>
      <calcPr calcId="0" fullCalcOnLoad="1" calcMode="auto"/>
    </workbook>`),
    "xl/worksheets/sheet1.xml": xml,
    "xl/styles.xml": styles(),
  });
  return new File([new Uint8Array(bytes)], template.title.replace(/[\\/:*?"<>|]/g, "_") + ".xlsx", { type: mime });
}
