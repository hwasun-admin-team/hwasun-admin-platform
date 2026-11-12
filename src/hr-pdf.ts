import { PDFDocument, rgb, type PDFFont, type PDFPage } from "pdf-lib";
import fontkit from "@pdf-lib/fontkit";
import {
  formatHrDate,
  leaveKinds,
  monthlyUsage,
  type Leave,
  type Trip,
  type Grant,
} from "./hr-model";
async function createPDF() {
  const pdf = await PDFDocument.create();
  pdf.registerFontkit(fontkit);
  const response = await fetch(
    "/document-editor/fonts/NotoSansKR-Regular.woff2",
  );
  if (!response.ok) throw new Error("인쇄용 한글 글꼴을 불러오지 못했습니다.");
  const font = await pdf.embedFont(await response.arrayBuffer(), {
    subset: true,
  });
  return { pdf, font };
}
function painter(page: PDFPage, font: PDFFont) {
  const text = (value: string, x: number, y: number, size = 10, max = 510) => {
    let line = "",
      row = 0;
    for (const c of value) {
      if (c === "\n" || font.widthOfTextAtSize(line + c, size) > max) {
        page.drawText(line, {
          x,
          y: y - row * 15,
          size,
          font,
          color: rgb(0, 0, 0),
        });
        row++;
        line = c === "\n" ? "" : c;
      } else line += c;
    }
    page.drawText(line, {
      x,
      y: y - row * 15,
      size,
      font,
      color: rgb(0, 0, 0),
    });
    return (row + 1) * 15;
  };
  const box = (x: number, y: number, w: number, h: number) =>
    page.drawRectangle({
      x,
      y: y - h,
      width: w,
      height: h,
      borderColor: rgb(0.25, 0.25, 0.25),
      borderWidth: 0.6,
    });
  const cell = (
    value: string,
    x: number,
    y: number,
    w: number,
    h: number,
    size = 10,
  ) => {
    box(x, y, w, h);
    text(value, x + 7, y - 20, size, w - 14);
  };
  return { text, box, cell };
}
export async function leavePDF(
  leave: Leave,
  leaves: Leave[],
  grant?: Grant,
): Promise<Uint8Array> {
  const { pdf, font } = await createPDF();
  const page = pdf.addPage([595.28, 841.89]);
  const { text, cell } = painter(page, font);
  const p = leave.profile;
  text("연차 사용 신청서", 36, 772, 24);
  cell("결\n재", 337, 803, 26, 70);
  ["신청자", "부원장", "교육원장"].forEach((v, i) => {
    cell(v, 363 + i * 65, 803, 65, 25, 9);
    cell(
      i === 0 ? p.name : leave.status === "approved" ? "승인" : "",
      363 + i * 65,
      778,
      65,
      45,
      9,
    );
  });
  const row = (y: number, items: string[]) =>
    items.forEach((v, i) => cell(v, 36 + i * 87, y, 87, 42, 10));
  row(711, ["소 속", p.department, "직 위", p.position, "성 명", p.name]);
  row(669, [
    "입사일",
    p.hireDate.replaceAll("-", ". "),
    "총 연차",
    grant ? `${grant.days}일` : "미등록",
    "잔여 연차",
    grant
      ? `${grant.days - monthlyUsage(leaves, leave.userId, Number(leave.start.slice(0, 4)), leave.status === "submitted" ? leave : undefined).reduce((a, b) => a + b, 0)}일`
      : "미등록",
  ]);
  cell("연차구분", 36, 627, 87, 155);
  cell("", 123, 627, 435, 155);
  Object.entries(leaveKinds).forEach(([k, v], i) =>
    text(
      `${k === leave.kind ? "■" : "□"} ${k === "other" ? `기타(사유: ${leave.otherReason})` : v}`,
      135,
      608 - i * 19,
      10,
      410,
    ),
  );
  cell("연차일시", 36, 472, 87, 47);
  cell(
    `${formatHrDate(leave.start)} ~ ${formatHrDate(leave.end)}`,
    123,
    472,
    435,
    47,
    10,
  );
  cell("신청일수", 36, 425, 87, 35);
  cell(`${leave.days}일`, 123, 425, 435, 35);
  cell("연차사유", 36, 390, 87, 35);
  cell("개인사유", 123, 390, 435, 35);
  text(
    "월별 연차 사용 현황 (연차: 1, 반차: 0.5, 반반차: 0.25, 시차: 0.125)",
    48,
    333,
    10,
  );
  text("※ 연차 사용 합계는 당일 신청하는 연차를 포함", 135, 313, 10);
  const months = monthlyUsage(
    leaves,
    leave.userId,
    Number(leave.start.slice(0, 4)),
    leave.status === "submitted" ? leave : undefined,
  );
  const width = 522 / 13;
  [...months, months.reduce((a, b) => a + b, 0)].forEach((v, i) => {
    cell(
      i === 12 ? "사용 합계" : `${i + 1}월`,
      36 + i * width,
      295,
      width,
      37,
      8,
    );
    cell(String(v), 36 + i * width, 258, width, 45, 9);
  });
  cell("긴급 연락처\n(본인 휴대폰)", 36, 199, 170, 48);
  cell(p.phone, 206, 199, 352, 48);
  text("위와 같이 연차를 신청합니다.", 205, 117, 12);
  text(
    `${formatHrDate(leave.createdDate)}  신청인: ${p.name}`,
    280,
    77,
    11,
    280,
  );
  text("화순장애인평생교육원장 귀하", 36, 38, 15);
  return pdf.save();
}
export async function tripPDF(
  trip: Trip,
  attachments: Uint8Array[] = [],
): Promise<Uint8Array> {
  const { pdf, font } = await createPDF();
  let page = pdf.addPage([595.28, 841.89]);
  let draw = painter(page, font);
  draw.text("출장 신청서", 225, 785, 24);
  const x = [36, 104, 155, 206, 318, 418, 500],
    w = [68, 51, 51, 112, 100, 82, 59];
  const header = (y: number) =>
    [
      "소속",
      "직위",
      "성명",
      "출장내용",
      "출장기간",
      "출장지",
      "여비지급\n대상여부",
    ].forEach((v, i) => draw.cell(v, x[i], y, w[i], 45, 9));
  let y = 750;
  header(y);
  y -= 45;
  for (const p of trip.people) {
    const content = [
      p.department,
      p.position,
      p.name,
      trip.content,
      `${formatHrDate(trip.start)}\n~\n${formatHrDate(trip.end)}`,
      trip.destination,
      p.eligible ? "예" : "아니오",
    ];
    const wrap = (value: string, width: number, size: number) => {
      const result: string[] = [];
      let line = "";
      for (const c of value) {
        if (c === "\n" || font.widthOfTextAtSize(line + c, size) > width) {
          result.push(line);
          line = c === "\n" ? "" : c;
        } else line += c;
      }
      result.push(line);
      return result;
    };
    const columns = content.map((v, i) => wrap(v, w[i] - 14, 9));
    let remaining = Math.max(...columns.map((c) => c.length));
    let offset = 0;
    while (remaining > 0) {
      if (y < 150) {
        page = pdf.addPage([595.28, 841.89]);
        draw = painter(page, font);
        y = 790;
        header(y);
        y -= 45;
      }
      const count = Math.min(remaining, Math.floor((y - 80) / 15));
      const height = Math.max(75, count * 15 + 15);
      columns.forEach((lines, i) =>
        draw.cell(
          lines.slice(offset, offset + count).join("\n"),
          x[i],
          y,
          w[i],
          height,
          9,
        ),
      );
      y -= height;
      remaining -= count;
      offset += count;
    }
  }
  let notes = trip.notes || " ";
  let noteLines: string[] = [];
  let line = "";
  for (const c of notes) {
    if (c === "\n" || font.widthOfTextAtSize(line + c, 10) > 390) {
      noteLines.push(line);
      line = c === "\n" ? "" : c;
    } else line += c;
  }
  noteLines.push(line);
  while (noteLines.length) {
    if (y < 150) {
      page = pdf.addPage([595.28, 841.89]);
      draw = painter(page, font);
      y = 790;
    }
    const count = Math.max(
      1,
      Math.min(noteLines.length, Math.floor((y - 80) / 15)),
    );
    const height = Math.max(75, count * 15 + 15);
    draw.cell("이동사항 및\n출장비고", 36, y, 119, height, 10);
    draw.cell(noteLines.splice(0, count).join("\n"), 155, y, 404, height, 10);
    y -= height;
  }
  draw.text(
    `신청일: ${formatHrDate(trip.createdDate)}`,
    36,
    Math.max(40, y - 25),
    10,
  );
  for (const bytes of attachments) {
    let source;
    try {
      source = await PDFDocument.load(bytes);
    } catch {
      throw new Error(
        "암호화되었거나 손상된 첨부 PDF는 합칠 수 없습니다. 원본을 확인하세요.",
      );
    }
    const pages = await pdf.copyPages(source, source.getPageIndices());
    pages.forEach((p) => pdf.addPage(p));
  }
  return pdf.save();
}
export function downloadPDF(bytes: Uint8Array, name: string) {
  const url = URL.createObjectURL(
    new Blob([new Uint8Array(bytes)], { type: "application/pdf" }),
  );
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 60000);
}
export function decodePDF(base64: string): Uint8Array {
  return Uint8Array.from(atob(base64.replace(/\s/g, "")), (c) =>
    c.charCodeAt(0),
  );
}
