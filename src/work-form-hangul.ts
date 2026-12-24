import type { HwpDocument } from "@rhwp/core";
import { createOfficialHangulDocument } from "./official-hangul-core";
import type { WorkTemplate } from "./work-forms-catalog";

const institution = "화순장애인평생교육원";
const paper = {
  width: 59528, height: 84186, landscape: false, marginLeft: 3969, marginRight: 3969,
  marginTop: 3969, marginBottom: 3969, marginHeader: 0, marginFooter: 0, marginGutter: 0,
};
// 100 HWP units per point. Leave 1 mm at either edge for Hancom's outer table margins.
const width = paper.width - paper.marginLeft - paper.marginRight - 2 * 283;
const border = { type: 1, width: 1, color: "#849D96" };
const borders = { borderLeft: border, borderRight: border, borderTop: border, borderBottom: border };
const emphasis = (fontSize: number, textColor: string, bold = true) =>
  JSON.stringify({ fontIds: Array(7).fill(0), fontSize, bold, textColor });
const centered = JSON.stringify({ alignment: "center", lineSpacing: 130 });
const caption = emphasis(950, "#194C42"), heading = emphasis(950, "#103F38");

function titleBlock(doc: HwpDocument, t: WorkTemplate, titleSize: number) {
  const parts = [
    [institution, emphasis(1050, "#117264")],
    [t.title, emphasis(titleSize, "#152F33")],
    [t.description, emphasis(900, "#40595A", false)],
  ];
  parts.forEach(([text, format], i) => {
    doc.insertText(0, i, 0, text);
    // Split first so blank input cells don't inherit the title's size or colour.
    doc.splitParagraph(0, i, text.length);
    doc.applyCharFormat(0, i, 0, text.length, format);
    doc.applyParaFormat(0, i, JSON.stringify({ alignment: "center", lineSpacing: i === 1 ? 150 : 160 }));
  });
}

function columnWidths(headers: string[]) {
  const needed = headers.map(label => {
    const letters = Array.from(label).reduce((n, c) => n + (/[ -~·]/.test(c) ? 550 : 1000), 0);
    const min = /일자|기간|일시|날짜|기한|일$/.test(label) ? 6400 : 4200;
    return Math.max(min, letters + 900);
  });
  const weights = headers.map(label => /내용|결과|사유|의견|제목|조치|근거|항목|활동|준비물/.test(label) ? 2 : 1);
  const extra = width - needed.reduce((a,b) => a+b, 0);
  const unit = extra / weights.reduce((a,b) => a+b, 0);
  const widths = needed.map((v,i) => v + Math.floor(unit * weights[i]));
  widths[widths.length - 1] += width - widths.reduce((a,b) => a+b, 0);
  return widths;
}

function table(doc: HwpDocument, para: number, widths: number[], lines: string[][], heights: number[], grid = false) {
  const { paraIdx, controlIdx } = JSON.parse(doc.createTable(0, para, 0, lines.length, widths.length));
  doc.setTableProperties(0, paraIdx, controlIdx, JSON.stringify({
    treatAsChar: true, pageBreak: 1, repeatHeader: grid, paddingLeft: 320, paddingRight: 320,
    paddingTop: 140, paddingBottom: 140,
  }));
  lines.forEach((line, row) => widths.forEach((cellWidth, col) => {
    const index = row * widths.length + col;
    const label = line[col], header = grid && row === 0;
    const fill = header ? "#CFE9DF" : label ? "#EAF4F0" : "";
    doc.setCellProperties(0, paraIdx, controlIdx, index, JSON.stringify({
      ...borders, width: cellWidth, height: heights[row], isHeader: header, verticalAlign: 1,
      ...(fill ? { fillType: "solid", fillColor: fill } : {}),
    }));
    if (!label) return;
    doc.insertTextInCell(0, paraIdx, controlIdx, index, 0, 0, label);
    doc.applyCharFormatInCell(0, paraIdx, controlIdx, index, 0, 0, label.length, header ? heading : caption);
    doc.applyParaFormatInCell(0, paraIdx, controlIdx, index, 0, centered);
  }));
}

function layout(doc: HwpDocument, t: WorkTemplate) {
  const fields: string[][] = [];
  for (let i = 0; i < t.fields.length; i += 2) fields.push([t.fields[i], "", t.fields[i+1] ?? "", ""]);
  const pairs = [9500, width / 2 - 9500, 9500, width / 2 - 9500];
  const fieldHeight = 3100, signHeight = 4100, headerHeight = 3300;
  // Administrators can rename a built-in form with up to 120 Korean characters.
  // Reserve the additional title lines before sizing the writable rows.
  const titleSize = t.title.length > 48 ? 1450 : 1950;
  const titleLines = Math.ceil(t.title.length / Math.floor(width / titleSize));
  const extra = Math.max(0, titleLines * titleSize * 1.5 - 5000);
  const room = 62400 - extra - fieldHeight * fields.length - signHeight - headerHeight;
  const rowHeight = Math.min(5400, Math.floor((room - 5900 * t.notes.length) / t.rows));
  const noteHeight = Math.floor((room - rowHeight * t.rows) / t.notes.length);
  titleBlock(doc, t, titleSize);
  table(doc, 3, pairs, fields, fields.map(() => fieldHeight));
  table(doc, 4, columnWidths(t.columns), [t.columns, ...Array.from({ length: t.rows }, () => [])],
    [headerHeight, ...Array(t.rows).fill(rowHeight)], true);
  table(doc, 5, [16500, width-16500], t.notes.map(label => [label, ""]), t.notes.map(() => noteHeight));
  table(doc, 6, pairs, [t.sign.flatMap(label => [label, ""])], [signHeight]);
}

/** Only the blank catalogue is used. HWPX tables remain native, editable cells. */
export async function hangulTemplateFile(t: WorkTemplate): Promise<File> {
  const doc = await createOfficialHangulDocument();
  try {
    doc.createBlankDocument();
    doc.setPageDef(0, JSON.stringify(paper));
    doc.beginBatch();
    layout(doc, t);
    doc.endBatch();
    const bytes = doc.exportHwpx();
    return new File([new Uint8Array(bytes)], t.title + ".hwpx", { type: "application/vnd.hancom.hwpx" });
  } finally {
    doc.free();
  }
}
