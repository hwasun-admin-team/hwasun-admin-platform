import type { Page } from "@playwright/test";

type Product = { name: string; price: number; quantity: number; code?: string; spec?: string };
export type Receipt = { kind: "restaurant" | "retail"; filename: string; products: Product[]; discount?: number };

export const office: Receipt = {
  kind: "retail", filename: "합성-문구.jpg",
  products: ["색연필", "검정 볼펜", "파란 연필", "스케치북", "사인펜", "필통", "종이컵", "색종이", "수첩", "지우개", "형광펜", "메모지", "붓", "가위", "테이프", "연습장"].map((name, index) => ({
    name, code: index >= 13 ? "03" : String(8851234500100 + index), price: 1200 + index * 100, quantity: 2 + index % 3,
  })),
};

export async function thermalPhoto(page: Page, receipt: Receipt) {
  const photo = await page.evaluate(async receipt => {
    const face = await new FontFace("ReceiptPrintFixture", "url(/document-editor/fonts/NotoSansKR-Regular.woff2)").load();
    (document.fonts as FontFaceSet & { add(font: FontFace): void }).add(face);
    const restaurant = receipt.kind === "restaurant";
    const width = restaurant ? 1370 : 1100, step = restaurant ? 80 : 126;
    const start = 550, height = Math.max(1500, start + receipt.products.length * step + 425);
    const canvas = document.createElement("canvas");
    canvas.width = width; canvas.height = height;
    const c = canvas.getContext("2d")!;
    c.fillStyle = "#6d706d";
    c.fillRect(0, 0, width, height);
    c.fillStyle = "#fffef9";
    c.fillRect(45, 24, 1010, height - 48);
    function print(value: string, x: number, y: number, size = 37) {
      c.fillStyle = "#151515"; c.font = size + "px ReceiptPrintFixture"; c.fillText(value, x, y);
    }
    const won = (value: number) => value.toLocaleString("en-US");
    print("영수증", 390, 121, 50);
    print("거래일자  2031-04-09", 100, 220);
    print("거래처  예시 매장", 100, 288);
    if (restaurant) {
      print("상품명", 100, 445); print("단가", 570, 445); print("수량", 757, 445);
    } else {
      print("번호 코드 품명 및 규격", 100, 445, 32); print("수량", 560, 445); print("단가", 714, 445);
    }
    print("금액", 890, 445);
    c.strokeStyle = "#bbb"; c.beginPath(); c.moveTo(95, 470); c.lineTo(1010, 470); c.stroke();
    let total = 0;
    const boxes: { name: number[]; spec: number[] }[] = [];
    function bounds(left: number, y: number, textWidth: number) {
      return [(left - 4) * 100 / width, (y - 44) * 100 / height,
        (left + textWidth + 4) * 100 / width, (y + 10) * 100 / height].map(n => Math.round(n * 10) / 10);
    }
    receipt.products.forEach((item, index) => {
      const y = start + index * step;
      const prefix = restaurant ? "" : String(index + 1).padStart(2, "0") + "   ";
      print(prefix + item.name + (item.spec ? "  " + item.spec : ""), 100, y);
      boxes.push({
        name: bounds(100 + c.measureText(prefix).width, y, c.measureText(item.name).width),
        spec: bounds(100 + c.measureText(prefix + item.name + "  ").width, y, c.measureText(item.spec || "").width),
      });
      const numbersY = restaurant ? y : y + 53;
      if (restaurant) {
        print(won(item.price), 570, numbersY); print(String(item.quantity), 769, numbersY);
      } else {
        print((receipt.products.length === 2 ? "* " : "") + item.code, 100, numbersY, 30);
        print(String(item.quantity), 575, numbersY); print(won(item.price), 714, numbersY);
      }
      print(won(item.price * item.quantity), 890, numbersY);
      total += item.price * item.quantity;
    });
    let y = start + receipt.products.length * step + 25;
    print("상품합계", 100, y); print(won(total), 815, y); y += 64;
    if (receipt.discount) {
      print("D/C", 100, y); print("-" + won(receipt.discount), 815, y); y += 64;
      print("할인금액", 100, y); print("-" + won(receipt.discount), 815, y); y += 64;
    }
    print("결제금액", 100, y); print(won(total - (receipt.discount || 0)), 815, y);
    if (restaurant) {
      // Only the left edge of the neighbouring copy is inside the camera frame.
      c.drawImage(canvas, 45, 24, 245, height - 94, 1125, 70, 245, height - 94);
    }
    return {
      bytes: canvas.toDataURL("image/jpeg", .93).split(",")[1],
      boxes,
    };
  }, receipt);
  return { file: { name: receipt.filename, mimeType: "image/jpeg", buffer: Buffer.from(photo.bytes, "base64") }, boxes: photo.boxes };
}
