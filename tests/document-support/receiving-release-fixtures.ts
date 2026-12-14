import { readFile } from "node:fs/promises";
import type { Page } from "@playwright/test";
import fontkit from "@pdf-lib/fontkit";
import { PDFDocument } from "pdf-lib";

const fontPath = new URL("../../src/assets/inventory/NotoSansKR-Regular.ttf", import.meta.url);
const scanFontPath = new URL("../../vendor/rhwp/rhwp-studio/public/fonts/NotoSansKR-Regular.woff2", import.meta.url);

export const statementItems = [
  "검정 볼펜", "색연필", "공책", "스케치북", "서류 파일", "종이테이프", "색종이",
  "지우개", "수첩", "서류봉투", "풀", "그림붓", "종이컵",
].map((name, index) => ({ name, quantity: 2 + index % 3, unitPrice: 1_000 + index * 100 }));

async function koreanTextPdf(subset = true) {
  const document = await PDFDocument.create();
  document.registerFontkit(fontkit);
  const font = await document.embedFont(await readFile(fontPath), { subset });
  const paper = document.addPage([700, 690]);
  const put = (text: string, x: number, y: number, size = 12) => paper.drawText(text, { x, y, size, font });
  return { document, put };
}

export async function syntheticReleaseStatement() {
  const { document, put } = await koreanTextPdf();
  put("합성 거래명세표", 40, 645, 20);
  put("상호", 42, 610);
  put("합성공급상점", 104, 610);
  put("성명", 274, 610);
  const columns = [40, 165, 405, 510, 635];
  ["거래일시", "상품명", "수량", "거래액(VAT포함 원화)", "비고"].forEach((label, index) => put(label, columns[index], 563));
  statementItems.forEach(({ name, quantity, unitPrice }, index) => {
    const y = 531 - index * 31;
    put("2031-04-09", columns[0], y);
    put(name, columns[1], y);
    put(String(quantity), columns[2] + 8, y);
    put((quantity * unitPrice).toLocaleString("en-US"), columns[3], y);
  });
  const total = statementItems.reduce((sum, line) => sum + line.quantity * line.unitPrice, 0);
  put("총 거래액 합계", 420, 98);
  put(total.toLocaleString("en-US"), columns[3], 98);
  put("실제 총 결제 금액", 400, 73);
  put(total.toLocaleString("en-US"), columns[3], 73);
  return { name: "synthetic-13-item-statement.pdf", mimeType: "application/pdf", buffer: Buffer.from(await document.save()) };
}

export async function syntheticReleaseCardSlip() {
  const { document, put } = await koreanTextPdf();
  [
    "합성 카드 매출전표", "거래일자 2031-04-09", "상호 합성카드전표예시", "결제금액 19,900",
    "공급가액 18,091", "부가세 1,809", "승인번호 SYNTHETIC-CARD-TEST", "승인 구분 국내 카드 일시불",
  ].forEach((line, index) => put(line, 45, 632 - index * 37));
  return { name: "synthetic-card-slip.pdf", mimeType: "application/pdf", buffer: Buffer.from(await document.save()) };
}

export const nameOnlyItems = ["흰색 복사지", "수성 사인펜", "종이 봉투", "파란 색연필"];
export async function syntheticNameOnlyPdf(names = nameOnlyItems) {
  // Include the complete print font. Subsetting this font drops strokes when the page is rasterized.
  const { document, put } = await koreanTextPdf(false);
  put("합성 교육용품 배송 안내서", 42, 643, 20);
  put("거래일자 2031-04-09", 42, 602);
  put("상호 합성 교육용품 상점", 42, 570);
  put("주문번호 TEST-ORDER-001", 42, 538);
  put("제품명", 100, 470, 16);
  names.forEach((name, index) => put(name, 100, 412 - index * 60, 18));
  put("합계", 100, 154);
  put("15,000", 360, 154);
  return { name: "synthetic-item-names.pdf", mimeType: "application/pdf", buffer: Buffer.from(await document.save()) };
}

export const scanPanels = [
  ["PENCIL", "PAPER", "NOTEBOOK", "FOLDER", "TAPE", "MARKER", "CLIPS", "ERASER", "RULER", "LABEL", "CRAYON", "BRUSH"],
  ["PAINT", "GLUE", "SHEETS", "BINDER", "SCISSORS", "STAMPS", "ENVELOPES", "CARDS", "CUPS", "BOOKS", "PADS"],
];
export const scanBounds = [[0, 5, 47, 89], [53, 5, 100, 89]] as const;

export async function syntheticReleaseTwoPanelScan(page: Page) {
  const font = (await readFile(scanFontPath)).toString("base64");
  const encoded = await page.evaluate(async ({ panels, font }) => {
    const receiptFont = await new FontFace("ReceiptReleaseFixture", `url(data:font/woff2;base64,${font})`).load();
    (document.fonts as FontFaceSet & { add(font: FontFace): void }).add(receiptFont);
    const canvas = document.createElement("canvas");
    canvas.width = 2280;
    canvas.height = 1300;
    const context = canvas.getContext("2d")!;
    context.fillStyle = "white";
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.fillStyle = "#171717";
    context.font = "42px ReceiptReleaseFixture";

    for (const [panelIndex, names] of panels.entries()) {
      const x = panelIndex ? 1220 : 36;
      const columns = [x + 34, x + 388, x + 585, x + 770];
      ["상품명", "수량", "단가", "금액"].forEach((heading, column) => context.fillText(heading, columns[column], 150));
      for (const [index, name] of names.entries()) {
        const y = 225 + index * 71;
        context.fillText(name, columns[0], y);
        if (panelIndex === 1 && index === 0) {
          // Deliberately unreadable quantity; the rest of the row is still legible.
          context.fillStyle = "#b3b3b3";
          context.fillRect(columns[1] + 3, y - 29, 26, 22);
          context.fillStyle = "#171717";
        } else context.fillText("2", columns[1] + 12, y);
        context.fillText("500", columns[2], y);
        context.fillText("1000", columns[3], y);
      }
    }
    return canvas.toDataURL("image/png").split(",")[1];
  }, { panels: scanPanels, font });
  return { name: "synthetic-two-panel-scan.png", mimeType: "image/png", buffer: Buffer.from(encoded, "base64") };
}

// Synthetic paper only. Text and foreground levels are fixed for repeated OCR comparisons.
export const fadingTitles = ["합성 클립 세트", "종이 색테이프", "검정 유성펜", "학습용 카드", "인덱스 플래그", "크레파스"];
export const wrappedTitles = ["투명 서류봉투", "색연필", "교육용 모서리 보호대 대형", "스케치북", "메모지", "종이컵"];
export async function syntheticThermalTable(page: Page, variant: "fading" | "wrapped") {
  const font = (await readFile(scanFontPath)).toString("base64");
  const data = await page.evaluate(async ({ font, titles, fading }) => {
    const face = new FontFace("ThermalFixture", "url(data:font/woff2;base64," + font + ")");
    (document.fonts as FontFaceSet & { add(font: FontFace): void }).add(await face.load());
    await document.fonts.ready;
    const paper = document.createElement("canvas");
    paper.width = 1540; paper.height = 1140;
    const g = paper.getContext("2d")!;
    g.fillStyle = "#fbfaf5"; g.fillRect(0, 0, paper.width, paper.height);
    g.fillStyle = "#4a4947"; g.font = "40px ThermalFixture";
    g.fillText("합성 교육문구점", 570, 94);
    g.fillText("거래 명세  2031-04-09", 84, 178);
    const columns = [70, 258, 836, 992, 1135, 1335];
    ["연번", "물품명", "수량", "단위", "단가", "금액"].forEach((t, j) => g.fillText(t, columns[j], 287));
    let y = 380;
    titles.forEach((name, index) => {
      const wrapped = !fading && index === 2;
      const row = [String(index + 1), wrapped ? "교육용 모서리" : name, "2", "개", "500", "1000"];
      row.forEach((text, col) => {
        g.save();
        if (fading && col === 1 && index > 0) {
          g.fillStyle = ["#484746", "#65635f", "#7a7974", "#8a8784", "#938f8c", "#a8a5a3"][index];
          g.font = "37px ThermalFixture"; g.filter = "blur(1.7px)";
        }
        g.fillText(text, columns[col] + (col === 0 || col === 2 ? 20 : 0), y);
        g.restore();
      });
      if (wrapped) { g.fillText("보호대 대형", columns[1], y + 52); y += 52; }
      y += 83;
    });
    g.fillText("합계", 80, 1020); g.fillText("6,000", 1328, 1020);
    const copy = document.createElement("canvas");
    copy.width = paper.width; copy.height = paper.height;
    const h = copy.getContext("2d")!;
    h.fillStyle = "#fbfaf5"; h.fillRect(0, 0, copy.width, copy.height);
    h.translate(copy.width / 2, copy.height / 2);
    h.rotate((fading ? -.6 : -1.4) * Math.PI / 180);
    h.filter = "blur(1.1px)";
    h.drawImage(paper, -paper.width / 2, -paper.height / 2);
    return copy.toDataURL("image/png").split(",")[1];
  }, { font, fading: variant === "fading", titles: variant === "fading" ? fadingTitles : wrappedTitles });
  return { name: "synthetic-thermal-" + variant + ".png", mimeType: "image/png", buffer: Buffer.from(data, "base64") };
}

export const multipageTitles = ["방수 네임펜", "흰색 도화지", "인쇄용지", "자석 클립", "천연 지우개", "교육용 퍼즐"];
export async function syntheticNumberedPages(fontSize = 15) {
  const document = await PDFDocument.create();
  document.registerFontkit(fontkit);
  // The full training font has an ambiguous word separator in the text map.
  // The printed shapes on both pages are the independent reference.
  const font = await document.embedFont(await readFile(fontPath), { subset: false });
  for (let index = 0; index < 2; index++) {
    const p = document.addPage([710, 530]);
    const put = (text: string, x: number, y: number) => p.drawText(text, { x, y, size: fontSize, font });
    put("합성 비품표", 40, 492); put("2031-04-09", 440, 492);
    const x = [44, 125, 356, 428, 504, 595];
    ["연번", "물품명", "수량", "단위", "단가", "금액"].forEach((text, j) => put(text, x[j], 415));
    multipageTitles.slice(index * 3, index * 3 + 3).forEach((name, i) => {
      [String([1, 2, 4, 5, 6, 7][index * 3 + i]), name, "2", "개", "500", "1000"]
        .forEach((s, j) => put(s, x[j], 350 - i * 75));
    });
  }
  return { name: "synthetic-numbered.pdf", mimeType: "application/pdf", buffer: Buffer.from(await document.save()) };
}
