import { expect, it } from "vitest";
import { inventoryPackageConflict, inventoryPackageName, inventoryPackageSuffix } from "../src/inventory-package-name";
import { adaptReceiptDraft, parseInventoryReceiptSheet } from "../src/inventory-receipt";
import { parseInventoryEvidenceText } from "../src/inventory-evidence-parser";
import { parseInventoryPaste } from "../src/inventory-paste-intake";
import { parseReceiptText } from "../src/receipt-parser";

it.each([
  ["커피믹스", "280개", "커피믹스 280개입"],
  ["커피믹스280개", "280개입", "커피믹스 280개입"],
  ["커피믹스 280개입", "280입", "커피믹스 280개입"],
  ["커피믹스 280개", "280개 x5", "커피믹스 280개입 x5"],
  ["커피믹스", "갈색 · 280개입", "커피믹스 280개입"],
  ["합성 봉투 50L 10장", "10장(X10)", "합성 봉투 50L 10장(X10)"],
  ["합성 봉투 50L 10장(×10)", "50l 10장 X10", "합성 봉투 50L 10장(×10)"],
  ["합성 봉투", "20장(5)", "합성 봉투 20장(5)"],
  ["생수 500ml", "0.5L x 6", "생수 500ml x 6"],
  ["생수 1L 오리지널", "1000ml", "생수 1L 오리지널"],
  ["원두 500g", "0.5kg", "원두 500g"],
  ["커피믹스 280개입 오리지널", "100개입", "커피믹스 280개입 오리지널"],
  ["커피믹스", "오리지널 / 280개 / 갈색", "커피믹스 280개입"],
  ["소모품", "A4 · 10장 · 흰색", "소모품 10장"],
  ["소모품", "A52G", "소모품"],
  ["단말기 A52G", "", "단말기 A52G"],
  ["소모품", "A4 (5)", "소모품"],
  ["물", "1Lx6", "물 1Lx6"],
  ["물 1L", "1Lx6", "물 1L x6"],
  ["생수", "500ml × 20", "생수 500ml × 20"],
  ["종이컵(180개)", "180개", "종이컵(180개입)"],
  ["합성 포장 280개입", "80개", "합성 포장 280개입"],
  ["볼펜", "0.7mm", "볼펜"], ["연필", "12색", "연필"],
  ["복사지", "A4 80g", "복사지"], ["복사지", "A4 80g 500매", "복사지 500매"],
  ["복사지", "A4", "복사지"], ["", "280개", ""],
])("포장 표시를 중복 없이 유지한다 (%s / %s)", (name, spec, expected) => {
  expect(inventoryPackageName(name, spec)).toBe(expected);
  expect(inventoryPackageName(expected, spec)).toBe(expected);
});

it("규격에 있는 280개를 CSV·붙여넣기·OCR에서 한 상자의 내용 수로 보존한다", () => {
  const text = "품명\t규격\t수량\t단가\t금액\n커피믹스\t280개\t3\t12,000\t36,000";
  for (const preview of [
    parseInventoryReceiptSheet(text), parseInventoryPaste(text),
    parseInventoryEvidenceText(text, { format: "receipt" }), adaptReceiptDraft(parseReceiptText(text)),
  ]) {
    expect(preview.lines[0]).toMatchObject({ name: "커피믹스 280개입", spec: "280개", quantity: 3, unitPrice: 12000 });
    expect(preview.lines[0].raw).toContain("280개");
  }
  expect(inventoryPackageSuffix("커피믹스280개")).toBe("280개");
  expect(inventoryPackageSuffix("HB")).toBe("");
});

it.each([
  ["물품 280개입", "100개입", true],
  ["물품 1L", "100ml", true],
  ["원두 1kg", "100g", true],
  ["상품 12장(×5)", "12매 X10", true],
  ["12개입 오리지널", "12입", false],
  ["500ML", "0.5리터", false],
  ["1킬로그램", "1,000그램", false],
  ["묶음 20장", "X 5", false],
  ["연령 3개월", "2개입", false],
  ["", "2봉", false],
] as const)("같은 단위에서 서로 다른 포장만 검수한다 (%s / %s)", (name, spec, expected) => {
  expect(inventoryPackageConflict(name, spec)).toBe(expected);
  expect(inventoryPackageConflict(spec, name)).toBe(expected);
});
