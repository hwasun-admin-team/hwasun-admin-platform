import {
  PDFDocument,
  PDFName,
  PDFRawStream,
  decodePDFRawStream,
  pushGraphicsState,
  popGraphicsState,
  rectangle,
  clip,
  endPath,
  rgb,
  type PDFPage,
} from "pdf-lib";
import fontkit from "@pdf-lib/fontkit";
import fontURL from "./assets/inventory/NotoSansKR-Regular.ttf?url";
import { strToU8, strFromU8 } from "fflate";
import {
  mealWeeks,
  mealTotals,
  parseMealState,
  type MealState,
  type MealTab,
} from "./meals-model";
export type MealPDFMedia = { id: string; preview: Uint8Array; mime: string };
export async function mealsPDF(
  state: MealState,
  tab: MealTab,
  media: MealPDFMedia[],
  archive?: object,
) {
  parseMealState(state);
  const doc = await PDFDocument.create();
  doc.registerFontkit(fontkit);
  const response = await fetch(fontURL);
  if (!response.ok) throw Error("출력 글꼴을 불러오지 못했습니다.");
  const font = await doc.embedFont(await response.arrayBuffer(), {
    subset: false,
  });
  const write = (p: PDFPage, t: string, x: number, y: number, size = 9) =>
    p.drawText(t.replace(/[\r\n\t]/g, " "), {
      x,
      y,
      font,
      size,
      color: rgb(0, 0, 0),
    });
  const wrap = (t: string, width: number, size: number) => {
    const lines: string[] = [];
    for (const paragraph of t.split("\n")) {
      let line = "";
      for (const ch of paragraph) {
        if (font.widthOfTextAtSize(line + ch, size) > width && line) {
          lines.push(line);
          line = "";
        }
        line += ch;
      }
      lines.push(line);
    }
    return lines;
  };
  const page = (title: string) => {
    const p = doc.addPage([595.28, 841.89]);
    write(p, title, (595 - font.widthOfTextAtSize(title, 18)) / 2, 794, 18);
    write(
      p,
      "화순장애인평생교육원",
      (595 - font.widthOfTextAtSize("화순장애인평생교육원", 12)) / 2,
      27,
      12,
    );
    return p;
  };
  const box = (
    p: PDFPage,
    x: number,
    y: number,
    w: number,
    h: number,
    fill = false,
  ) =>
    p.drawRectangle({
      x,
      y,
      width: w,
      height: h,
      color: fill ? rgb(0.92, 0.95, 0.91) : rgb(1, 1, 1),
      borderColor: rgb(0.2, 0.2, 0.2),
      borderWidth: 0.5,
    });
  const drawImage = async (
    p: PDFPage,
    id: string,
    x: number,
    y: number,
    w: number,
    h: number,
  ) => {
    const m = media.find((m) => m.id === id);
    if (!m) return;
    const img = await doc.embedJpg(m.preview),
      scale =
        state.fit === "cover"
          ? Math.max(w / img.width, h / img.height)
          : Math.min(w / img.width, h / img.height),
      size = { width: img.width * scale, height: img.height * scale };
    p.pushOperators(
      pushGraphicsState(),
      rectangle(x, y, w, h),
      clip(),
      endPath(),
    );
    p.drawImage(img, {
      x: x + (w - size.width) / 2,
      y: y + (h - size.height) / 2,
      width: size.width,
      height: size.height,
    });
    p.pushOperators(popGraphicsState());
  };
  if (tab === "applications") {
    const rows = state.applicants
      .slice()
      .sort(
        (a, b) =>
          ({ existing: 0, new: 1, unconfirmed: 2 })[a.group] -
            { existing: 0, new: 1, unconfirmed: 2 }[b.group] ||
          a.name.localeCompare(b.name, "ko"),
      );
    const chunks = Math.max(1, Math.ceil(rows.length / 32));
    for (let part = 0; part < chunks; part++) {
      const p = page(
        state.academicYear + "년 " + state.semester + "학기 급간식 신청 현황",
      );
      write(p, state.asOf + " 기준", 450, 767, 9);
      let y = 746;
      const widths = [44, 30, 75, 35, 35, 35, 35, 35, 45, 110],
        headers = [
          "구분",
          "연번",
          "성명",
          "월",
          "화",
          "수",
          "목",
          "금",
          "동의서",
          "비고",
        ];
      const tableRow = (values: string[], header = false) => {
        let x = 38;
        values.forEach((v, i) => {
          box(p, x, y - 20, widths[i], 20, header);
          const lines = wrap(v, widths[i] - 6, 8);
          if (lines.length > 2)
            throw Error(
              "비고 또는 이름이 출력 칸을 넘습니다. 내용을 줄여 주세요.",
            );
          lines.forEach((l, n) => write(p, l, x + 3, y - 8 - n * 8, 8));
          x += widths[i];
        });
        y -= 20;
      };
      tableRow(headers, true);
      rows
        .slice(part * 32, (part + 1) * 32)
        .forEach((r, i) =>
          tableRow([
            { existing: "기존", new: "신규", unconfirmed: "확인 전" }[r.group],
            String(part * 32 + i + 1),
            r.name,
            ...r.days.map((d) => (d ? "○" : "")),
            { yes: "○", no: "×", unconfirmed: "확인 전" }[r.consent],
            r.note,
          ]),
        );
      const totals = mealTotals(
        part === chunks - 1 ? rows : rows.slice(part * 32, (part + 1) * 32),
      );
      tableRow(
        [
          part === chunks - 1 ? "전체합계" : "쪽 합계",
          "",
          "",
          ...totals.map(String),
          "",
          "",
        ],
        true,
      );
      write(
        p,
        "신청인원 기준 · 실제 제공 인원 및 동의 확인은 별도입니다.",
        38,
        58,
        8,
      );
      write(p, part + 1 + " / " + chunks + "쪽", 510, 58, 8);
    }
  } else {
    const title =
        Number(state.month.slice(5)) +
        "월 " +
        (tab === "photos" ? "급식 사진" : "식단표"),
      p = page(title),
      weeks = mealWeeks(state.month, state.serviceDays),
      width = 519 / state.serviceDays.length,
      rowHeight = Math.min(135, 690 / weeks.length),
      top = 751;
    state.serviceDays.forEach((day, i) => {
      box(p, 38 + i * width, top, width, 22, true);
      write(
        p,
        ["", "월", "화", "수", "목", "금"][day],
        38 + i * width + width / 2 - 4,
        top + 7,
        9,
      );
    });
    for (let row = 0; row < weeks.length; row++)
      for (let col = 0; col < state.serviceDays.length; col++) {
        const date = weeks[row][col],
          x = 38 + col * width,
          y = top - (row + 1) * rowHeight;
        box(p, x, y, width, rowHeight);
        if (!date) continue;
        const d = state.days[date];
        write(p, String(Number(date.slice(-2))), x + 4, y + rowHeight - 12, 8);
        if (!d) continue;
        if (d.closed) {
          wrap(d.note || "미제공", width - 10, 9).forEach((line, i) =>
            write(p, line, x + 5, y + rowHeight / 2 - i * 12, 9),
          );
          continue;
        }
        if (tab === "photos") {
          const photos = d.photos.filter(Boolean);
          for (let i = 0; i < photos.length; i++)
            await drawImage(
              p,
              photos[i],
              x + 2 + (i * (width - 4)) / Math.max(1, photos.length),
              y + 18,
              (width - 4) / Math.max(1, photos.length) - 2,
              rowHeight - 34,
            );
        } else {
          const image = d.menuMode !== "text" && d.menuImage,
            text = d.menuMode !== "photo" ? d.menuText : "";
          const imageW = text ? width * 0.5 - 4 : width - 6;
          if (image)
            await drawImage(
              p,
              d.menuImage,
              x + 3,
              y + 10,
              imageW,
              rowHeight - 28,
            );
          if (text) {
            const tx = image ? x + width * 0.5 : x + 4,
              tw = image ? width * 0.5 - 6 : width - 8;
            let size = 9,
              lines = wrap(text, tw, size);
            while (lines.length * size * 1.15 > rowHeight - 28 && size > 6) {
              size -= 0.5;
              lines = wrap(text, tw, size);
            }
            if (lines.length * size * 1.15 > rowHeight - 28)
              throw Error(date + " 식단 글자가 칸을 넘습니다. 줄여 주세요.");
            lines.forEach((line, i) =>
              write(p, line, tx, y + rowHeight - 26 - i * size * 1.15, size),
            );
          }
        }
        if (d.note)
          write(
            p,
            d.note.length > 20 ? d.note.slice(0, 18) + "…" : d.note,
            x + 4,
            y + 4,
            7,
          );
      }
  }
  if (archive)
    doc.catalog.set(
      PDFName.of("HwasunMealArchive"),
      doc.context.register(
        doc.context.flateStream(strToU8(JSON.stringify(archive))),
      ),
    );
  return doc.save();
}
export async function readMealsPDFArchive(bytes: Uint8Array) {
  const doc = await PDFDocument.load(bytes),
    stream = doc.catalog.lookup(PDFName.of("HwasunMealArchive"));
  if (!(stream instanceof PDFRawStream))
    throw Error("이 앱에서 저장한 급간식 편집 보관본이 아닙니다.");
  const data = decodePDFRawStream(stream).decode();
  if (data.byteLength > 4 * 1024 * 1024)
    throw Error("보관 정보가 너무 큽니다.");
  return JSON.parse(strFromU8(data));
}
