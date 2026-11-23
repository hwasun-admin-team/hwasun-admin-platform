import { splitInventoryPrintedTitle } from "./inventory-package-name";
import type { OpsRecord } from "./operations-types";

export type OfficeChecklistItem = {
  id: string;
  name: string;
  aliases?: readonly string[];
  volumeMl?: number;
  paperSize?: "a4" | "b4";
  sizes?: readonly string[];
};

const bagSizes = ["소", "중", "대"];

// Row order and display labels follow the weekly office supplies register.
// Counts, purchasing decisions and pack units come from the current ledger.
export const officeChecklistItems: readonly OfficeChecklistItem[] = [
  { id: "mix-coffee", name: "믹스 커피", aliases: ["커피믹스"] },
  { id: "black-coffee", name: "블랙 커피" },
  { id: "rice-tea", name: "누룽지차" },
  { id: "rooibos-tea", name: "루이보스차", aliases: ["루이보스티"] },
  { id: "paper-cup", name: "종이컵" },
  { id: "plastic-glove", name: "비닐장갑" },
  { id: "disposable-plate", name: "일회용접시(큰,작)", aliases: ["일회용접시"], sizes: ["큰", "작", "소", "대"] },
  { id: "disposable-bowl", name: "일회용그릇" },
  { id: "water-300ml", name: "생수300ml", aliases: ["생수"], volumeMl: 300 },
  { id: "water-500ml", name: "생수500ml", aliases: ["생수"], volumeMl: 500 },
  { id: "water-18-9l", name: "생수통18.9L", aliases: ["생수통", "생수"], volumeMl: 18900 },
  { id: "paper-towel", name: "페이퍼타월", aliases: ["페이퍼타올", "핸드타월", "핸드타올"] },
  { id: "toilet-paper", name: "두루마리휴지", aliases: ["롤화장지", "두루마리화장지"] },
  { id: "facial-tissue", name: "각티슈", aliases: ["곽티슈"] },
  { id: "wet-wipes", name: "물티슈" },
  { id: "bleach", name: "락스세제", aliases: ["락스"] },
  { id: "apron", name: "앞치마" },
  { id: "waste-bag-50l", name: "종량제봉투50L", aliases: ["종량제봉투", "종량제쓰레기봉투", "쓰레기봉투"], volumeMl: 50000 },
  { id: "black-bag", name: "검은비닐봉투", aliases: ["검정비닐봉투", "검은색비닐봉투", "검정색비닐봉투"] },
  { id: "zip-bag", name: "지퍼백(소,중,대)", aliases: ["지퍼백"], sizes: bagSizes },
  { id: "clean-bag", name: "크린백(소,중,대)", aliases: ["크린백", "클린백"], sizes: bagSizes },
  { id: "laminating-film", name: "코팅필름", aliases: ["코팅필름지"] },
  { id: "paper-a4", name: "A4 용지", aliases: ["복사용지", "복사지"], paperSize: "a4" },
  { id: "paper-b4", name: "B4 용지", aliases: ["복사용지", "복사지"], paperSize: "b4" },
];

function normalize(value: string) {
  return value.normalize("NFKC").toLowerCase().trim();
}

const compact = (value: string) => normalize(value).replace(/\s+/gu, "");
const paperPattern = /(?<![a-z\d])[ab]\s?\d{1,2}(?!\d)/giu;
const volumePattern = /(\d+(?:\.\d+)?)\s*(밀리리터|리터|ml|l)(?![a-z])/giu;

function matchesOfficeItem(entry: OfficeChecklistItem, printedName: string, spec: string): boolean {
  const name = normalize(printedName);
  const description = name + " " + normalize(spec);
  let base = normalize(splitInventoryPrintedTitle(name).name);
  if (entry.paperSize) {
    const sizes = Array.from(description.matchAll(paperPattern), match => compact(match[0]));
    if (!sizes.length || sizes.some(size => size !== entry.paperSize)) return false;
    base = base.replace(paperPattern, "").trim();
    // A generic 용지 is eligible only when the whole title identifies plain paper.
    if (base.replace(/^\[[^\]]+\]\s*/u, "") === "용지") return true;
  }
  if (entry.volumeMl) {
    const volumes = Array.from(description.matchAll(volumePattern), match =>
      Number(match[1]) * (["리터", "l"].includes(match[2]) ? 1000 : 1));
    if (!volumes.length || volumes.some(volume => volume !== entry.volumeMl)) return false;
    base = base.replace(volumePattern, "");
  }
  const allowedSizes = entry.sizes;
  if (allowedSizes) {
    const printedSizes = normalize(spec).matchAll(/(?<![가-힣])(소|중|대|큰|작)형?(?![가-힣])/gu);
    if (Array.from(printedSizes).some(match => !allowedSizes.includes(match[1]))) return false;
    // E.g. 지퍼백(중), 일회용 접시 대형 or the original combined template label.
    const variant = /\s*\(?((?:소|중|대|큰|작)(?:형)?(?:\s*[,·/]\s*(?:소|중|대|큰|작)(?:형)?)*)\)?$/u.exec(base);
    if (variant) {
      if (variant[1].split(/\s*[,·/]\s*/u).some(size => !allowedSizes.includes(size.replace(/형$/u, "")))) return false;
      base = base.slice(0, variant.index);
    }
  }
  const product = compact(base);
  return [entry.name, ...(entry.aliases ?? [])].some(alias => product.endsWith(compact(alias)));
}

/** Return candidate SKUs separately so the purchaser can choose the actual package and unit. */
export function officeChecklistMatches(entry: OfficeChecklistItem, items: readonly OpsRecord<"item">[]): OpsRecord<"item">[] {
  return items.filter(item => item.data.active && matchesOfficeItem(entry, item.data.name, item.data.spec));
}
