import type { InventoryEvidenceTableRow } from "./inventory-evidence-parser";
import { inventoryReceiptLimits } from "./inventory-receipt";
import { extractReceiptMetadata } from "./receipt-metadata";
import { isPosFooter } from "./receipt-parser";

const compact = (value: string) => value.replace(/\s+/gu, "");
const isHeading = (line: string) => /^(?:번호|순번)?(?:상품|품목)?코드(?:품명|상품명|물품명)(?:및|[/·])?규격수량단가금액$/u.test(compact(line));
const separator = /^[-=―─—*·_\s]+$/u;
const number = /^(?:\d+|\d{1,3}(?:,\d{3})+)$/u;
const code = /^\d{1,14}$/u;
const pack = String.raw`\d+(?:[.,]\d+)?\s*(?:개입|매입|kg|mg|ml|mm|cm|g|l|m|개|매|장|입|권|롤|봉|병|팩|통|세트)`;
const specification = new RegExp(String.raw`(?:규격\s*[:：]?\s*)?(${pack}(?:\s*${pack})*(?:\s*(?:\(?\s*[x×*]\s*\d+(?:\s*(?:개|매|장|입|팩))?\s*\)?|\(\s*\d+\s*\)))?)$`, "iu");
const endOfItems = (line: string) => isPosFooter(line) || /^(?:합계|총합계|상품합계|상품금액합계|물품금액합계|총판매금액|판매합계|과세(?:물품|상품|금액|매출)|면세(?:물품|상품|금액|매출|합계)|부가(?:가치)?세액?|세액|받을금액|받은금액|거스름돈)/u.test(compact(line));
const privateLine = /^(?:주소|연락처|전화|휴대전화|사업자번호|등록번호|카드번호|승인번호|수령인|구매자|주문자|배송지|공급받는자|대표자)(?:\s|[:：]|$)/u;

function itemTitle(line: string) {
  const match = /^(\d{1,3})(?:[.)]\s*|\s+)(.+)$/u.exec(line);
  if (!match || !Number(match[1])) return null;
  const name = match[2].trim();
  if (name.length > inventoryReceiptLimits.cell) throw new Error("전표의 품목 줄은 2,000자 이내로 나누어 준비하세요.");
  if (!/\p{L}/u.test(name) || privateLine.test(name) || endOfItems(name)) return null;
  // A complete single-line table already has its own reader.
  if (/(?:\s+[\d,]+){3}$/u.test(name)) return null;
  const spec = specification.exec(name);
  const prefix = spec ? name.slice(0, spec.index).trim() : "";
  if (spec && /\p{L}/u.test(prefix)) return { ordinal: Number(match[1]), name: prefix, spec: spec[1] };
  return { ordinal: Number(match[1]), name, spec: "" };
}

function itemNumbers(line: string) {
  const tokens = line.replace(/^[*＊]\s*/u, "").split(/\s+/u);
  if (!code.test(tokens[0]) || tokens.length !== 4) return null;
  const [productCode, qty, price, amount] = tokens;
  const values = [qty, price, amount].map(value => value.replace(/^[₩￦]|원$/gu, ""));
  if (!values.every(value => /^[\d,.?*|IlOㅇㅣ-]+$/u.test(value)) || values.filter(value => number.test(value)).length < 2) return null;
  return { productCode, values };
}

/** A numbered product title is followed by a separate code, ordered quantity,
 * unit price and amount. A printed code is evidence only, never a grouping key. */
export function numberedPosTable(text: string) {
  if (!/^\s*[*＊]?\s*\d{1,14}[.)\s]/mu.test(text)) return null;
  const lines = text.replace(/\r\n?/gu, "\n").split("\n").map(line =>
    line.normalize("NFKC").trim().replace(/(\d),\s+(?=\d{3}(?:\D|$))/gu, "$1,"));
  const heading = lines.findIndex(isHeading);
  const body = heading < 0 ? 0 : heading + 1;
  const rows: InventoryEvidenceTableRow[] = [];
  const fiscal = { supplyAmount: new Set<number>(), exemptAmount: new Set<number>(), taxAmount: new Set<number>() };
  let firstTitle = -1, previousOrdinal = 0, closed = false, unclear = false, verifiedPairs = 0, longCode = false;
  for (let index = body; index < lines.length; index++) {
    const line = lines[index];
    if (!line || separator.test(line)) continue;
    if (/^코드앞에[*＊]/u.test(compact(line))) continue;
    if (isHeading(line)) {
      if (closed) throw new Error("한 문서에 여러 전표가 있습니다. 한 전표의 품목 영역씩 선택해 읽으세요.");
      continue;
    }
    if (endOfItems(line) && (heading >= 0 || firstTitle >= 0)) closed = true;
    if (closed) {
      const fact = /^([^\d:：=₩￦-]{1,48}?)\s*[:：=]?\s*[₩￦]?\s*([\d,]+)\s*원?$/u.exec(line);
      if (!fact || !number.test(fact[2])) continue;
      const label = compact(fact[1]), amount = Number(fact[2].replace(/,/gu, ""));
      if (amount > 10_000_000_000) continue;
      if (/^(?:합계(?:금액)?|총합계|총판매금액|판매합계|받을금액|결제금액|총결제금액)$/u.test(label)) rows.push({ row: index + 1, cells: ["합계", fact[2]] });
      else if (/^(?:상품합계|상품금액합계|물품금액합계)$/u.test(label)) rows.push({ row: index + 1, cells: ["상품합계", fact[2]] });
      else if (/^(?:과세금액|과세공급가액|공급가액)$/u.test(label)) fiscal.supplyAmount.add(amount);
      else if (/^(?:면세금액|면세합계)$/u.test(label)) fiscal.exemptAmount.add(amount);
      else if (/^(?:부가(?:가치)?세(?:액)?|세액)$/u.test(label)) fiscal.taxAmount.add(amount);
      continue;
    }
    const orphan = itemNumbers(line);
    if (orphan && (heading >= 0 || firstTitle >= 0)) {
      if (firstTitle < 0) firstTitle = index;
      rows.push({ row: index + 1, cells: ["", "", ...orphan.values, orphan.productCode], unreadableName: true });
      unclear = true;
      continue;
    }
    const item = itemTitle(line);
    if (!item) { if (firstTitle >= 0) unclear = true; continue; }
    const data = itemNumbers(lines[index + 1] ?? "");
    if (heading < 0 && firstTitle < 0 && !data) continue;
    if (firstTitle < 0) firstTitle = index;
    if (previousOrdinal && item.ordinal !== previousOrdinal + 1) unclear = true;
    previousOrdinal = item.ordinal;
    const [qty, price, amount] = data?.values ?? ["", "", ""];
    rows.push({ row: index + 1, cells: [item.name, item.spec, qty, price, amount, data?.productCode ?? ""] });
    if (!data || ![qty, price, amount].every(value => number.test(value))) unclear = true;
    if (data) {
      const digits = (value: string) => Number(value.replace(/,/gu, ""));
      if ([qty, price, amount].every(value => number.test(value)) && digits(qty) > 0 && digits(qty) * digits(price) === digits(amount)) {
        verifiedPairs++;
        if (data.productCode.length >= 8) longCode = true;
      }
      index++;
    }
  }
  if (firstTitle < 0 || (heading < 0 && !(verifiedPairs >= 2 || longCode))) return null;
  const headerRow = { row: (heading >= 0 ? heading : firstTitle) + 1, cells: ["품명", "규격", "수량", "단가", "금액", "상품코드"] };
  const preamble = lines.slice(0, heading >= 0 ? heading : firstTitle);
  const metadata = extractReceiptMetadata(preamble.join("\n"));
  const prefix: InventoryEvidenceTableRow[] = [];
  if (metadata.date) prefix.push({ row: 1, cells: ["거래일자", metadata.date] });
  if (metadata.vendor) prefix.push({ row: 1, cells: ["거래처", metadata.vendor] });
  return { rows: [...prefix, headerRow, ...rows], unclear, fiscal };
}
