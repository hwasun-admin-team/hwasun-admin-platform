import { opsDate } from "./operations-model";

export interface ReceiptMetadata {
  date: string;
  vendor: string;
}

// OCR can put spaces inside printed Korean field labels, e.g. "상 호".
function field(labels: string[]) {
  const alternatives = labels.map(label => Array.from(label).join("\\s*"));
  return new RegExp(`^(?:${alternatives.join("|")})(?:\\s*[:=]\\s*|\\s+|$)(.*)$`, "iu");
}
const saleDate = field(["거래일시", "거래일자", "거래일", "구매일시", "구매일자", "구매일", "결제일시", "결제일자", "결제일",
  "영수증발행일", "영수증일자", "판매일자", "주문일시", "주문일자", "발행일시", "발행일자", "발행일", "transactiondate", "purchasedate", "receiptdate", "date"]);
const merchant = field(["공급자상호", "공급자상호명", "공급처명", "판매처명", "가맹점명", "사업장명", "점포명", "상호명", "상호",
  "판매처", "거래처", "공급처", "storename", "merchantname", "vendor", "merchant", "store"]);
const buyer = /^(?:공급받는[자분]|공급받을자|매입자|구매자|주문자|수령인|배송지|청구처|고객정보|buyer|billto|shipto)/iu;
const supplier = /^(?:공급자|공급처|판매처|판매자|가맹점|supplier|merchant|vendor)/iu;
const unrelatedDate = /(?:유효기간|생년월일|만료일|보증기한|소비기한|배송(?:예정)?일|발급기한|납기일|expiry|expiration|birthdate|deliverydate)/iu;
const privateField = /(?:대표자|성명|담당자|계좌|은행|카드|예금주|수취인|수령인|가맹점번호|사업자등록|전화|연락처|주소|구매자|공급받는|고객명|승인번호|bank|account|cardnumber|beneficiary|holder|phone|address|billto|shipto|e-?mail)/iu;
const unique = (values: Set<string>) => values.size === 1 ? Array.from(values)[0] : "";

function readDate(value: string, labeled: boolean): string {
  const stamp = value.replace(/\s+(?:오전|오후|AM|PM)?\s*(?:[01]?\d|2[0-3]):[0-5]\d(?::[0-5]\d)?$/iu, "").trim();
  const parts = stamp.match(/^(\d{4})\s*([-./])\s*(\d{1,2})\s*\2\s*(\d{1,2})\.?$/u)
    || stamp.match(/^(\d{4})\s*(년)\s*(\d{1,2})\s*월\s*(\d{1,2})\s*일$/u)
    || (labeled ? stamp.match(/^(\d{4})()(\d{2})(\d{2})$/u) : null);
  if (!parts) return "";
  const iso = `${parts[1]}-${parts[3].padStart(2, "0")}-${parts[4].padStart(2, "0")}`;
  return opsDate(iso) ? iso : "";
}

function readVendor(value: string): string {
  const name = value.trim().replace(/ +/gu, " ");
  if (!name || name.length > 100 || !/\p{L}/u.test(name)) return "";
  if (/^(?:품명|상품명|품목명|수량|단가|금액|합계|거래명세서|영수증|공급자|판매자|상호명?|가맹점명|merchant|vendor|date)(?:\s|$)/iu.test(name)) return "";
  if (!/^[\p{L}\p{N} _.·&(),’'-]+$/u.test(name) || privateField.test(name.replace(/\s/gu, ""))) return "";
  // Masked identifiers or split phone/account digits can survive OCR as ordinary text.
  if (/(?:\d[\s.-]*){5}|[xX]{3,}/u.test(name)) return "";
  return name;
}

/** Only use labels and standalone dates within the supplied OCR text/region. */
export function extractReceiptMetadata(text: string): ReceiptMetadata {
  const dates = new Set<string>(), standalone = new Set<string>(), vendors = new Set<string>();
  let buyerSection = false, previous = "", labeledDateSeen = false;
  for (const raw of text.split(/\r?\n/u)) {
    const line = raw.normalize("NFKC").trim();
    if (!line) continue;
    const compact = line.replace(/\s/gu, "");
    if (buyer.test(compact)) buyerSection = true;
    else if (supplier.test(compact)) buyerSection = false;

    const dateLabel = saleDate.exec(line);
    const afterDateLabel = saleDate.exec(previous)?.[1] === "";
    if (dateLabel || afterDateLabel) {
      labeledDateSeen = true;
      const date = readDate(dateLabel ? dateLabel[1] : line, true);
      if (date) dates.add(date);
    } else if (!unrelatedDate.test(previous.replace(/\s/gu, "")) && !buyerSection) {
      const date = readDate(line, false);
      if (date) standalone.add(date);
    }

    if (!buyerSection) {
      const label = merchant.exec(line);
      const followsLabel = merchant.exec(previous)?.[1] === "";
      const vendor = readVendor(label ? label[1] : followsLabel ? line : "");
      if (vendor) vendors.add(vendor);
    }
    previous = line;
  }
  return { date: unique(labeledDateSeen ? dates : standalone), vendor: unique(vendors) };
}


/** The operator explicitly selected this field. Permit one unlabeled value
 * while applying the same date and merchant validation as the document parser. */
export function extractSelectedReceiptMetadata(text: string, field: keyof ReceiptMetadata): ReceiptMetadata {
  const known = extractReceiptMetadata(text)[field];
  const lines = text.split(/\r?\n/u).map(line => line.normalize("NFKC").trim()).filter(Boolean);
  const raw = lines.length === 1 ? lines[0] : "";
  const value = known || (field === "date" ? readDate(raw, true) : readVendor(raw));
  return field === "date" ? { date: value, vendor: "" } : { date: "", vendor: value };
}
