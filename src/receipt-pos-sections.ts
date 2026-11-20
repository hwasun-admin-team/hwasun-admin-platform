/** Three column fiscal summary printed below the item block on a restaurant POS receipt. */
export function isPosTaxSummary(line: string): boolean {
  return /^주문합계공급가(?:액)?부가(?:가치)?세$/u.test(line.normalize("NFKC").replace(/[\s|]/gu, ""));
}

export type PosTaxAmounts = { order: number; supply: number; tax: number };

export function readPosTaxAmounts(lines: readonly string[], headingIndex: number, parseAmount: (token: string) => number | null) {
  let index = headingIndex + 1;
  while (index < lines.length && /^[\s=._–—-]*$/u.test(lines[index])) index++;
  const cells = (lines[index] ?? "").split(/\s+/u);
  if (cells.length !== 3) return null;
  const [order, supply, tax] = cells.map(parseAmount);
  if (order === null || supply === null || tax === null) return null;
  return { row: index + 1, amounts: { order, supply, tax } };
}

export function isReceiptPaymentSection(line: string): boolean {
  const text = line.normalize("NFKC").replace(/\s/gu, "").replace(/^[\[<(=*·]+|[\])>=*·]+$/gu, "");
  return /^(?:(?:신용|체크)?카드(?:결제|승인|정보|매출전표)(?:내역|정보)?|거래승인(?:내역)?|승인(?:번호|일시)|매출전표(?:사본)?|영수증사본|고객용사본|가맹점용사본)(?:$|[:：#=\d*(])/u.test(text);
}

// Only a printed signed amount is evidence. The percentage does not specify
// which product, pre-tax amount, or order subtotal it applies to.
export function posPromotionAmount(line: string): string | undefined {
  return /^<?<?\s*(?:\d+(?:[.,]\d+)?\s*%\s*)?(?:D\s*\/\s*C|할인(?:액|금액)?)\s*>?>?\s*[:：]?\s*([-−]\s*[₩￦]?\d[\d,]*(?:\s*원)?)$/iu.exec(line)?.[1];
}

export const overlappingReceiptWarning = "여러 전표의 품목이 겹쳤을 수 있습니다. 원본에서 한 장의 품목 영역만 선택해 다시 읽으세요.";
