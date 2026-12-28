import {
  formatInstructorPhone,
  withholdingNote,
} from "./instructor-payment-model";
import { PDFDocument, rgb, type PDFFont, type PDFPage } from "pdf-lib";
import fontkit from "@pdf-lib/fontkit";
import fontURL from "./assets/inventory/NotoSansKR-Regular.ttf?url";
import {
  paymentTotals,
  type PaymentLine,
  type Contract,
} from "./instructor-payment-model";
export type PaymentSheet = {
  instructorId: string;
  instructorName: string;
  birthDate: string;
  phone: string;
  address: string;
  programId: string;
  programTitle: string;
  contract: Contract;
  lines: PaymentLine[];
};
const won = (n: number) => n.toLocaleString("ko-KR");
export async function createPaymentPDF(
  sheets: PaymentSheet[],
  journals: Uint8Array[],
  term: string,
  date: string,
  courseOnly = false,
): Promise<Uint8Array> {
  if (sheets.some((s) => s.lines.length > 10))
    throw Error(
      "한 과목 A4 한 페이지에 10회차까지 출력할 수 있습니다. 지급 기간을 나누어 주세요.",
    );
  if (!sheets.length) throw Error("지급 대상이 없습니다.");
  const doc = await PDFDocument.create();
  doc.registerFontkit(fontkit);
  const response = await fetch(fontURL);
  if (!response.ok) throw Error("출력 글꼴을 불러올 수 없습니다.");
  const font = await doc.embedFont(await response.arrayBuffer(), {
    subset: false,
  });
  const page = () => doc.addPage([595.28, 841.89]);
  const text = (p: PDFPage, value: string, x: number, y: number, size = 10) =>
    p.drawText(value.replace(/[\r\n\t]/g, " "), {
      x,
      y,
      size,
      font,
      color: rgb(0, 0, 0),
    });
  const fit = (value: string, width: number, size: number) => {
    let v = value;
    while (v && font.widthOfTextAtSize(v, size) > width) v = v.slice(0, -1);
    return v === value ? v : v.slice(0, -1) + "…";
  };
  const center = (p: PDFPage, v: string, y: number, size = 18) =>
    text(p, v, (595 - font.widthOfTextAtSize(v, size)) / 2, y, size);
  function table(
    p: PDFPage,
    headers: string[],
    rows: string[][],
    widths: number[],
    y: number,
    size = 9,
  ) {
    let x = 38;
    const height = 25;
    for (const row of [headers, ...rows]) {
      x = 38;
      row.forEach((v, i) => {
        p.drawRectangle({
          x,
          y: y - height,
          width: widths[i],
          height,
          borderWidth: 0.5,
          borderColor: rgb(0.3, 0.3, 0.3),
        });
        text(p, fit(v, widths[i] - 8, size), x + 4, y - 17, size);
        x += widths[i];
      });
      y -= height;
    }
    return y;
  }
  const all = sheets.flatMap((s) => s.lines),
    totals = paymentTotals(all);
  let p: PDFPage;
  if (!courseOnly) {
    p = page();
    center(p, "강사비 집행요청", 785);
    text(
      p,
      "내부결재 초안 · 문서번호 및 결재는 기안 원장에서 별도 처리",
      38,
      755,
      10,
    );
    text(p, "수신: 내부결재", 38, 728);
    text(p, "제목: " + term + " 강사비 집행 요청", 38, 705, 12);
    text(
      p,
      "확인된 출강과 계약 조건에 따라 다음과 같이 강사비 집행을 요청합니다.",
      38,
      674,
    );
    text(
      p,
      "지급 총액: " +
        won(totals.gross) +
        "원 / 공제액: " +
        won(totals.tax) +
        "원 / 실지급액: " +
        won(totals.net) +
        "원",
      38,
      648,
    );
    text(
      p,
      "대상: " +
        new Set(sheets.map((s) => s.instructorId)).size +
        "명, " +
        sheets.length +
        "개 강좌, " +
        all.length +
        "회차",
      38,
      625,
    );
    text(
      p,
      "붙임 1. 강사비 지급내역서 및 강의확인서 " + sheets.length + "건.",
      38,
      590,
    );
    text(p, "       2. 강사출강부 " + sheets.length + "건.", 38, 567);
    text(p, "       3. 교육일지 " + journals.length + "개 원본.  끝.", 38, 544);
    center(p, "화순장애인평생교육원장", 445, 16);
    text(p, "작성일: " + date, 38, 410);
    text(
      p,
      "이 문서 생성은 집행 승인·실제 송금·외부 발송이 아닙니다.",
      38,
      382,
    );
    // Summary is split instead of shrinking rows or truncating recipients.
    for (let offset = 0; offset < sheets.length; offset += 20) {
      p = page();
      center(p, term + " 강사비 지급내역", 785, 16);
      const subset = sheets.slice(offset, offset + 20);
      table(
        p,
        ["강사명", "강좌명", "강사비", "공제액", "실지급액"],
        subset.map((s) => {
          const t = paymentTotals(s.lines);
          return [
            s.instructorName,
            s.programTitle,
            won(t.gross),
            won(t.tax),
            won(t.net),
          ];
        }),
        [85, 170, 88, 88, 88],
        748,
      );
      text(
        p,
        "전체 합계: 강사비 " +
          won(totals.gross) +
          "원 / 공제 " +
          won(totals.tax) +
          "원 / 실지급 " +
          won(totals.net) +
          "원",
        38,
        175,
      );
    }
  }
  for (const s of sheets) {
    const total = paymentTotals(s.lines);

    p = page();
    text(p, term + " · 화순장애인평생교육원 / 외부강사용", 38, 802, 9);
    text(p, "강사비 지급내역서", 130, 766, 18);
    for (const [i, title] of ["결재", "부원장", "교육원장"].entries()) {
      p.drawRectangle({
        x: 400 + i * 50,
        y: 752,
        width: 50,
        height: 48,
        color: rgb(1, 1, 1),
        borderWidth: 0.5,
      });
      text(p, title, 405 + i * 50, 786, 8);
      p.drawLine({
        start: { x: 400 + i * 50, y: 780 },
        end: { x: 450 + i * 50, y: 780 },
        thickness: 0.5,
      });
    }
    text(
      p,
      "프로그램: " + s.programTitle + " / 강사: " + s.instructorName,
      38,
      739,
      11,
    );
    const sumFirst = s.lines.reduce((a, l) => a + l.first, 0),
      sumExtra = s.lines.reduce((a, l) => a + l.extra, 0),
      sumIncome = s.lines.reduce((a, l) => a + l.incomeTax, 0),
      sumLocal = s.lines.reduce((a, l) => a + l.localTax, 0);
    table(
      p,
      [
        "일자·분",
        "회차",
        "계(A)",
        "최초분",
        "초과분",
        "공제(B)",
        "소득세",
        "지방세",
        "실지급액",
      ],
      [
        [
          "합계",
          String(s.lines.length),
          won(total.gross),
          won(sumFirst),
          won(sumExtra),
          won(total.tax),
          won(sumIncome),
          won(sumLocal),
          won(total.net),
        ],
        ...s.lines.map((l, i) => [
          l.date + " / " + l.minutes,
          String(i + 1),
          won(l.gross),
          won(l.first),
          won(l.extra),
          won(l.incomeTax + l.localTax),
          won(l.incomeTax),
          won(l.localTax),
          won(l.net),
        ]),
        ...Array.from({ length: 10 - s.lines.length }, () => Array(9).fill("")),
      ],
      [85, 26, 61, 55, 55, 55, 52, 52, 60],
      717,
      7,
    );
    p.drawRectangle({
      x: 38,
      y: 53,
      width: 519,
      height: 330,
      borderWidth: 0.7,
      borderColor: rgb(0.2, 0.2, 0.2),
    });
    center(p, "강 의 확 인 서", 356, 18);
    text(p, "사업명: " + term + " 교육운영", 60, 328, 10);
    text(
      p,
      "일시: " +
        s.lines[0].date +
        " ~ " +
        s.lines.at(-1)!.date +
        " (총 " +
        total.minutes +
        "분)",
      60,
      305,
      10,
    );
    text(p, "프로그램명: " + s.programTitle, 60, 282, 10);
    text(p, "강사: " + s.instructorName, 60, 259, 10);
    text(
      p,
      "생년월일: " +
        (s.birthDate || "미입력") +
        " / 연락처: " +
        formatInstructorPhone(s.phone || "미입력"),
      60,
      236,
      10,
    );
    text(p, "강사비: " + won(total.gross) + "원 (공제 전)", 60, 213, 10);
    text(
      p,
      "입금계좌: " +
        fit(
          s.contract.bank +
            " " +
            s.contract.account +
            " (" +
            s.contract.holder +
            ")",
          470,
          10,
        ),
      60,
      190,
      10,
    );
    text(p, "위 내역과 같이 강의하였음을 확인합니다.", 60, 159, 10);
    text(
      p,
      "확인일: " +
        date +
        "     강사: " +
        s.instructorName +
        "   (서명 또는 인) __________________",
      60,
      125,
      10,
    );
    const note = withholdingNote(
      s.contract.incomeType || "business",
      s.contract.taxMode === "manual",
    );
    let currentNote = "",
      noteY = 101;
    for (const char of note) {
      if (font.widthOfTextAtSize(currentNote + char, 7) > 475) {
        text(p, currentNote, 60, noteY, 7);
        currentNote = "";
        noteY -= 11;
      }
      currentNote += char;
    }
    if (currentNote) text(p, currentNote, 60, noteY, 7);
    center(p, "화순장애인평생교육원", 70, 15);
    if (!courseOnly)
      for (let offset = 0; offset < s.lines.length; offset += 20) {
        p = page();
        center(p, "강사출강부", 785);
        text(
          p,
          "강좌명: " + s.programTitle + " / 강사: " + s.instructorName,
          38,
          750,
          12,
        );
        table(
          p,
          ["회차", "출강일", "시간(분)", "강의내용", "서명"],
          s.lines
            .slice(offset, offset + 20)
            .map((l, i) => [
              String(offset + i + 1),
              l.date,
              String(l.minutes),
              l.content,
              "",
            ]),
          [40, 90, 65, 244, 80],
          720,
          9,
        );
        text(p, "실제 출강 확인 기록 기준 · 학습자 출석부와 별도", 38, 145);
      }
  }
  // Append original approved journals without fabricating or rewriting their contents.
  for (const bytes of courseOnly ? [] : journals) {
    const original = await PDFDocument.load(bytes);
    const pages = await doc.copyPages(original, original.getPageIndices());
    for (const p of pages) doc.addPage(p);
  }
  return doc.save();
}
