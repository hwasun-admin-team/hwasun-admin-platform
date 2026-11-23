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

/** A transaction or identity field cannot supply a product title even when
 * a wrapped SKU and otherwise plausible numbers follow it. */
export function isReceiptIdentityLine(raw: string): boolean {
  const line = raw.normalize("NFKC").trim();
  return /^(?:[12]\d{3}[-./]\d{1,2}[-./]\d{1,2}(?:[ T]|$)|\d{3}-\d{2}-\d{5}(?:\s|$)|(?:0\d{1,2}-)?\d{3,4}-\d{4}$)/u.test(line)
    || /^(?:영수증|거래명세서|전표)(?:\s*[#:=：\d]|$)/u.test(line)
    || /^(?:주소|연락처|전화(?:번호)?|휴대전화|사업자(?:등록)?번호|등록번호|카드번호|승인번호|수령인|구매자|주문자|담당자?|배송지|공급받는자|대표자?|거래처|상호|거래(?:일시|일자|일|번호)|발행(?:일시|일자|일)|구매일자|매장명|일시|포스(?:\s*ID)?|테이블|공급자|판매자|합계|결제|카드승인|total|subtotal|tax|vat|merchant|vendor|supplier|receipt|invoice|date|card|approval|payment|phone|address)(?:\s|[:：=#]|$)/iu.test(line)
    || isReceiptPaymentSection(line);
}

/** Recognize payment, identity and fiscal lines even when POS OCR splits the Korean label. */
export function isPosFooter(line: string) {
  if (isReceiptPaymentSection(line)) return true;
  const compact = line.normalize("NFKC").replace(/\s+/gu, "").replace(/^[>•*_=|:〈《]+/u, "");
  return /^(?:주문합계|할인(?:금액|액)|총할인(?:금액|액)?|합계(?:금액|액)?|결제(?:방법|수단|금액|내역)|(?:신용|체크)카드(?:결제|승인|정보|번호)?|카드(?:결제|승인|정보|번호|종류|사명)|가맹점(?:번호|명)|단말기(?:번호|명)|승인(?:일시|번호|금액)|거래(?:일시|번호)|매입사|발급사|공급가(?:액)?|부가(?:가치)?세|현금(?:결제|영수증)|받을금액|받은금액|거스름돈|총결제금액|사업자(?:등록)?번호|대표자|전화번호|연락처|휴대전화|배송주소|수령인|구매자)(?:[\d#*()[\]:：=+₩￦.,-]|$)/u.test(compact)
    || /(?:주문합계공급가|공급가(?:액)?(?:부가세|세액))/u.test(compact)
    || /^<?<?\d+(?:[.,]\d+)?%(?:D\/C|할인)/iu.test(compact);
}
