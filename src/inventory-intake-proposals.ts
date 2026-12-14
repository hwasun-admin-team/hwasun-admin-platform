import { inventoryPackageName, inventoryPackageSuffix } from "./inventory-package-name";
import { inventoryCategorySuggestion, type InventoryCategoryProposal, type InventoryReceiptPreview } from "./inventory-receipt";

const additionalCategories = [
  { value: "도서", pattern: /(?:^|\s)(?:도서|교재|그림책)(?=\s|$)|\d+\s*[~～-]\s*\d+\s*권\s*(?:세트|전집)/u },
  { value: "식품·급간식", pattern: /생수(?![가-힣])|음료|주스|우유|두유|과자|비스킷|쿠키|라면|즉석밥|식빵|사탕|초콜릿|커피|녹차|보리차/u },
  { value: "교육·미술재료", pattern: /색종이|도화지|물감|붓|클레이|점토|찰흙|색연필|크레파스|크레용|교육교구|학습교구|보드게임/u },
  { value: "문구·사무용품", pattern: /스티커|테이프|가위|스테이플러|호치키스|클립|바인더|포스트잇|메모지|문서파일/u },
  { value: "생활·주방용품", pattern: /종이컵|일회용컵|접시|수저|숟가락|젓가락|주방장갑|위생장갑|밀폐용기|도마|냄비|프라이팬|지퍼백|비닐봉투/u },
  { value: "시설·공구", pattern: /드라이버|망치|렌치|니퍼|펜치|전동드릴|못세트|나사세트|공구함|자물쇠/u },
  { value: "비품·가구", pattern: /책상|의자|책장|수납장|캐비닛|접이식테이블|접이식 테이블|서랍장/u },
] as const;

export function categoryProposal(name: string, raw: string): InventoryCategoryProposal {
  const existing = inventoryCategorySuggestion(name, raw);
  if (existing.source !== "missing") return existing;
  const normalizedName = name.normalize("NFKC");
  for (const rule of additionalCategories) {
    const keyword = normalizedName.match(rule.pattern)?.[0];
    if (keyword) return { value: rule.value, source: "suggested", reason: `물품명 ‘${keyword}’에 따른 분류 제안 · 수정 가능` };
  }
  return { value: "기타", source: "suggested", reason: "원문 분류를 확인하지 못해 ‘기타’를 기본 분류로 제안 · 수정 가능" };
}

type ReceiptSku = Pick<InventoryReceiptPreview["lines"][number], "name" | "spec" | "unit">;

function packKey(pack: string): string {
  return inventoryPackageName(pack).normalize("NFKC").toLowerCase()
    .replace(/[\s()[\]]/gu, "").replace(/[×*]/gu, "x");
}

/** Keep the product part while the user edits the specification in the review table.
 * Strip only the previously displayed size, never digits from a larger pack or model. */
export function receiptNameBeforeSpecEdit(name: string, spec: string): string {
  const previous = inventoryPackageSuffix(spec), current = inventoryPackageSuffix(name);
  if (!previous || !current) return name;
  const previousKey = packKey(previous);
  // Whole-size equality also covers a parenthesised package at the end of the name.
  const sizes = [inventoryPackageName(previous), previous];
  if (packKey(current) === previousKey) sizes.unshift(current);
  for (const size of sizes) {
    for (const ending of [size, `(${size})`, `[${size}]`]) {
      if (!name.endsWith(ending)) continue;
      const prefix = name.slice(0, -ending.length).trimEnd();
      if (prefix && !(/^\d/u.test(ending) && /[\d.,]$/u.test(name.slice(0, -ending.length)))) return prefix;
    }
  }
  return name;
}

function receiptPackageSize({ name, spec }: Pick<ReceiptSku, "name" | "spec">): string {
  return inventoryPackageSuffix(inventoryPackageName(name, spec));
}

/** Old catalogues can hold the same package in the specification instead of the name.
 * Other specification text, the unit and any conflicting package sizes still distinguish SKUs. */
export function receiptSkuKey({ name, spec, unit }: ReceiptSku): string {
  const title = inventoryPackageName(name, spec).trim(), pack = inventoryPackageSuffix(title);
  const specPack = inventoryPackageSuffix(spec);
  const redundant = !!specPack && packKey(spec) === packKey(specPack) && packKey(specPack) === packKey(pack);
  const base = pack && title.endsWith(pack) ? title.slice(0, -pack.length).trimEnd() : title;
  return JSON.stringify([base, packKey(pack), redundant ? "" : spec.trim(), unit.trim()]);
}

export function receiptPackageDiffers(source: ReceiptSku, target: ReceiptSku): boolean {
  const sourcePack = receiptPackageSize(source);
  return !!sourcePack && (packKey(sourcePack) !== packKey(receiptPackageSize(target)) || source.unit !== target.unit);
}

/** Prepare editable defaults without turning them into original document facts. */
export function prepareInventoryIntakePreview(preview: InventoryReceiptPreview, requirePrintedUnit = false): InventoryReceiptPreview {
  const prepared = structuredClone(preview);
  let defaultUnits = 0, fallbackCategories = 0;
  for (const line of prepared.lines) {
    line.name = inventoryPackageName(line.name, line.spec);
    if (!line.category.trim()) {
      const category = categoryProposal(line.name, line.raw);
      line.category = category.value;
      line.categorySource = category.source;
      line.categoryReason = category.reason;
      if (category.value === "기타" && category.source === "suggested") fallbackCategories++;
    }
    if (!requirePrintedUnit && !line.unit.trim() && !line.evidence?.unconfirmedFields?.includes("unit")) {
      line.unit = "개";
      line.unitSuggested = true;
      defaultUnits++;
    }
  }
  const warnings = new Set(prepared.warnings.filter(warning => warning !== "구분을 확인하지 못한 행은 비워 두었습니다."));
  if (prepared.lines.some(line => line.categorySource === "suggested")) warnings.add("자동 분류는 수정 가능한 제안입니다. 등록 전 기관의 분류 기준과 대조하세요.");
  if (fallbackCategories) warnings.add(`분류를 식별하지 못한 ${fallbackCategories}개 품목은 ‘기타’로 제안했습니다. 필요한 경우 분류를 바꾸세요.`);
  if (defaultUnits) warnings.add(`원문 단위가 없는 ${defaultUnits}개 품목에 ‘개’를 기본 단위로 제안했습니다. 실제 포장·묶음·세트 단위를 확인하고 수정하세요.`);
  prepared.warnings = [...warnings];
  return prepared;
}
