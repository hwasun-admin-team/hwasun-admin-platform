import { PDFDocument, PrintScaling, TextRenderingMode, popGraphicsState, pushGraphicsState, rgb, setLineWidth, setStrokingRgbColor, setTextRenderingMode, type PDFFont } from "pdf-lib";
import fontkit from "@pdf-lib/fontkit";
import fontUrl from "./assets/inventory/NotoSansKR-Regular.ttf?url";

type Cell = { text: string; colSpan: number; rowSpan: number; color: string; header: boolean; course?: boolean; instructor?: boolean };
export type PreliminaryPrintTable = { title: string; rows: Cell[][] };
export type PreliminaryPrintData = { learner: string; tables: PreliminaryPrintTable[]; notes: string[] };

const mm = (value: number) => value * 72 / 25.4;
const paper = [mm(364), mm(257)] as const;
const margin = mm(7);
const tableGap = mm(10);
const ink = rgb(0, 0, 0);
const line = rgb(.48, .55, .57);
const dayBoundary = rgb(.19, .29, .32);
const paperColor = rgb(1, 1, 1);
const historyFill = rgb(.92, .96, .995);
const accent = rgb(.03, .30, .25);
const deadlineInk = rgb(.69, .06, .09);
const fills = [rgb(.97, .87, .86), rgb(.86, .94, .97), rgb(1, .94, .74)];

function courseLines(title: string) {
  const parts = title.match(/뜨개질|스마트|컴퓨터|디지털|놀이|체육|생활|배움|문해|교실|기초|영어|영상|교양|문화|예술|활용|창의|미술|음악|기기|상담|특화|독서|실용|서예|중급|심화|자조|모임|바리|스타|[가-힣]{1,2}|[A-Za-z0-9]+|[^\s]/gu) ?? [];
  const lines: string[] = [];
  for (const part of parts) {
    if (/^[A-Za-z0-9]+$/.test(part) && lines.length) lines[lines.length - 1] += " " + part;
    else lines.push(part);
  }
  return lines.join("\n");
}

function textWidth(text: string, font: PDFFont, size: number) {
  const words = text.trim().split(/\s+/);
  return words.reduce((width, word) => width + font.widthOfTextAtSize(word, size), 0) + (words.length - 1) * size * .27;
}

function wrap(text: string, font: PDFFont, size: number, width: number) {
  return text.split("\n").flatMap(part => {
    const lines: string[] = [];
    let current = "";
    for (const word of part.trim().split(/\s+/)) {
      const combined = current ? current + " " + word : word;
      if (textWidth(combined, font, size) <= width) {
        current = combined;
        continue;
      }
      if (current) {
        lines.push(current);
        current = "";
      }
      for (const char of word) {
        if (current && textWidth(current + char, font, size) > width) {
          lines.push(current);
          current = "";
        }
        current += char;
      }
    }
    lines.push(current);
    return lines;
  });
}

export async function buildPreliminaryPdf(learners: readonly PreliminaryPrintData[], fontBytes: ArrayBuffer) {
  const document = await PDFDocument.create();
  document.registerFontkit(fontkit);
  const font = await document.embedFont(fontBytes);
  document.catalog.getOrCreateViewerPreferences().setPrintScaling(PrintScaling.None);
  for (const data of learners) drawPreliminaryPage(document, font, data);
  return document.save();
}

function drawPreliminaryPage(document: PDFDocument, font: PDFFont, data: PreliminaryPrintData) {
  const page = document.addPage([...paper]);
  // Position words explicitly so embedded-font spacing matches wrapping.
  const drawText = (text: string, x: number, y: number, size: number, color = ink) => {
    page.pushOperators(pushGraphicsState(), setLineWidth(.25),
      setStrokingRgbColor(color.red, color.green, color.blue), setTextRenderingMode(TextRenderingMode.FillAndOutline));
    for (const word of text.trim().split(/\s+/)) {
      if (!word) continue;
      page.drawText(word, { x, y, font, size, color });
      x += font.widthOfTextAtSize(word, size) + size * .27;
    }
    page.pushOperators(popGraphicsState());
  };
  const width = page.getWidth() - 2 * margin;
  const labelWidth = mm(19);
  const columnWidth = (width - labelWidth) / 15;
  const layoutTable = ({ rows }: PreliminaryPrintTable, fontSize: number) => {
    const occupied = new Set<string>();
    const heights = rows.map<number>(row => row[0]?.text.startsWith("오전") || row[0]?.text.startsWith("오후") ? 65 : row[0]?.text === "희망순위" ? 24 : row[0]?.text === "강사명" ? 16 : 19);
    const cells = rows.flatMap((row, rowIndex) => {
      let column = 0;
      return row.map(cell => {
        while (occupied.has(rowIndex + ":" + column)) column++;
        const first = column;
        for (let offset = 1; offset < cell.rowSpan; offset++) {
          for (let i = 0; i < cell.colSpan; i++) occupied.add((rowIndex + offset) + ":" + (column + i));
        }
        column += cell.colSpan;
        const x = first ? labelWidth + (first - 1) * columnWidth : 0;
        const cellWidth = first ? cell.colSpan * columnWidth : labelWidth + (cell.colSpan - 1) * columnWidth;
        let size = cell.header ? Math.min(fontSize, 9.5) : fontSize;
        if (/^강의실 [123]$/.test(cell.text)) size = Math.min(size, size * (cellWidth - 5) / textWidth(cell.text, font, size));
        const content = cell.course ? cell.text.split("\n").map(courseLines).join("\n") : cell.text;
        if (cell.instructor) {
          const longest = Math.max(1, ...content.split("\n").map(name => textWidth(name, font, size)));
          size = Math.min(size, size * (cellWidth - 5) / longest);
        }
        const textLines = cell.instructor ? content.split("\n") : wrap(content, font, size, cellWidth - 5);
        const needed = textLines.length * (size + 2) + 7;
        heights[rowIndex] = Math.max(heights[rowIndex], needed / cell.rowSpan);
        return { cell, rowIndex, first, x, cellWidth, size, textLines };
      });
    });
    return { cells, heights, height: heights.reduce((sum, height) => sum + height, 0) };
  };
  const notesAt = (size: number) => data.notes.flatMap(note => {
    const deadline = note.startsWith("정식 수강신청 기간");
    return wrap("• " + note, font, size, width).map(text => ({ text, deadline }));
  });
  let fontSize = 12;
  let tables = data.tables.map(table => layoutTable(table, fontSize));
  const tableSpace = page.getHeight() - 2 * margin - 48 - data.tables.length * 44 - tableGap;
  const available = tableSpace - notesAt(10).length * 13;
  while (fontSize > 6 && tables.reduce((sum, table) => sum + table.height, 0) > available) {
    fontSize -= .5;
    tables = data.tables.map(table => layoutTable(table, fontSize));
  }
  if (tables.reduce((sum, table) => sum + table.height, 0) > available) {
    throw new Error("시간표 분량이 B4 한 장에 들어가지 않습니다.");
  }

  let top = page.getHeight() - margin;
  drawText(data.learner, margin + width - textWidth(data.learner, font, 18), top - 18, 18);
  top -= 27;
  for (const [index, table] of tables.entries()) {
    const title = data.tables[index].title;
    if (index > 0) {
      top -= tableGap;
    }
    page.drawRectangle({ x: margin, y: top - 24, width, height: 24,
      color: index === 0 ? historyFill : rgb(.88, .95, .91), borderColor: line, borderWidth: .7 });
    const titleSize = index > 0 ? 17 : 15;
    let titleX = margin + (width - textWidth(title, font, titleSize)) / 2;
    for (const word of title.split(/\s+/)) {
      drawText(word, titleX, top - 17, titleSize, word === "예비" ? deadlineInk : ink);
      titleX += textWidth(word, font, titleSize) + titleSize * .27;
    }
    top -= 26;
    const boundaries = [top];
    for (const height of table.heights) boundaries.push(boundaries[boundaries.length - 1] - height);
    for (const { cell, rowIndex, x, cellWidth, size, textLines } of table.cells) {
      const bottom = boundaries[rowIndex + cell.rowSpan];
      const height = boundaries[rowIndex] - bottom;
      const room = Number(cell.color.slice(-1));
      const color = fills[room - 1] ?? (cell.header ? rgb(.9, .94, .94) : paperColor);
      page.drawRectangle({ x: margin + x, y: bottom, width: cellWidth, height, color, borderColor: line, borderWidth: .5 });
      for (const [i, text] of textLines.entries()) {
        if (!text) continue;
        const y = bottom + (height + (textLines.length - 1) * (size + 2) - size) / 2 - i * (size + 2);
        drawText(text, margin + x + (cellWidth - textWidth(text, font, size)) / 2, y, size);
      }
    }
    for (const { cell, rowIndex, first, x } of table.cells) {
      if (first < 1 || (first - 1) % 3 !== 0 || cell.colSpan > 3) continue;
      page.drawLine({
        start: { x: margin + x, y: boundaries[rowIndex] },
        end: { x: margin + x, y: boundaries[rowIndex + cell.rowSpan] },
        color: dayBoundary,
        thickness: 1.35,
      });
    }
    top -= table.height + 10;
  }
  let noteSize = 14;
  while (noteSize > 10 && notesAt(noteSize).length * (noteSize + 3) > top - margin - 19) noteSize--;
  drawText("유의사항", margin, top - 13, 13);
  top -= 19;
  for (const { text, deadline } of notesAt(noteSize)) {
    drawText(text, margin, top - noteSize, noteSize, deadline ? deadlineInk : ink);
    top -= noteSize + 3;
  }
}

function readPrintSheet(sheet: HTMLElement): PreliminaryPrintData {
  return {
    learner: sheet.querySelector(".preliminary-print-learner")?.textContent?.trim() ?? "",
    tables: Array.from(sheet.querySelectorAll<HTMLTableElement>(".oe-weekly-table"), table => ({
      title: table.caption?.textContent?.trim() ?? "",
      rows: Array.from(table.rows, row => Array.from(row.cells, cell => {
        const instructor = row.classList.contains("oe-preliminary-instructor");
        const ranks = Array.from(cell.querySelectorAll(".preliminary-print-rank"), rank => rank.textContent?.trim() ?? "");
        const courses = Array.from(cell.querySelectorAll(".oe-weekly-program strong"), course => course.getAttribute("aria-label") ?? "");
        const times = cell.classList.contains("oe-weekly-period") ? cell.querySelector("span") : null;
        const text = instructor && cell.tagName === "TD" ? Array.from(cell.children, child => child.textContent?.trim() ?? "").join("\n") : ranks.length ? ranks.join("\n") : courses.length ? courses.join("\n") : times
          ? (cell.firstChild?.textContent?.trim() ?? "") + "\n" + (times.textContent?.trim() ?? "").replace("~", "\n~")
          : cell.textContent?.trim() ?? "";
        return { text, colSpan: cell.colSpan, rowSpan: cell.rowSpan, course: courses.length > 0, instructor,
          color: cell.className.match(/oe-weekly-room-[123]/)?.[0] ?? "", header: cell.tagName === "TH" };
      })),
    })),
    notes: Array.from(sheet.querySelectorAll(".preliminary-notes li, .oe-footnote"), note => {
      const term = note.closest(".preliminary-history") ? "2026-2학기 " : note.closest(".preliminary-current") ? "2027-1학기 " : "";
      return term + (note.textContent?.trim() ?? "");
    }),
  };
}

export async function createPreliminaryPdf(sheets: readonly HTMLElement[]) {
  const learners = sheets.map(readPrintSheet);
  const response = await fetch(fontUrl);
  if (!response.ok) throw new Error("PDF용 한글 글꼴을 불러오지 못했습니다.");
  const bytes = await buildPreliminaryPdf(learners, await response.arrayBuffer());
  return new Blob([new Uint8Array(bytes)], { type: "application/pdf" });
}
