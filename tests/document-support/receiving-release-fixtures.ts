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

async function koreanTextPdf() {
  const document = await PDFDocument.create();
  document.registerFontkit(fontkit);
  const font = await document.embedFont(await readFile(fontPath), { subset: true });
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
