import type { InventoryReceiptLine } from "./inventory-receipt";
import { inventoryPackageConflict, inventoryPackageSuffix } from "./inventory-package-name";
import { receiptSkuKey } from "./inventory-intake-proposals";

type Product = { name: string; spec: string; unit: string };
type UnitSource = Pick<InventoryReceiptLine, "name" | "spec" | "unit" | "raw" | "cellSources" | "evidence">;
const productKey = (item: Product) => receiptSkuKey({ ...item, unit: "" });
const key = (value: string) => value.trim().normalize("NFKC").toUpperCase().replace(/\s+/gu, "");
const packing = /(?:^|[^A-Z])(?:BOX|PACK|PK|SET)(?:$|[^A-Z])|박스|묶음|세트|개입|매입|상자|포장|(?:\d|\/)\s*(?:팩|갑|권|매|봉|입|롤|장|개|병|통)(?![가-힣])/iu;

// A recognisable unit separated by whitespace can survive in the source even when its column was lost.
const looseUnit = /(?:^|[\s/|,(])(?:팩|갑|권|매|봉|롤|장|개|병|통|포)(?=$|[\s/|,)])/u;
const unknown = /^(?:미확인|판독불가|불명|확인필요|미정|알수없음|불확실|N\/A|NULL)$/u;

export function receiptUnitResolver(items: readonly Product[]) {
  const known = new Map<string, Set<string>>();
  const byName = new Map<string, Set<string>>();
  for (const product of items) {
    if (!product.unit.trim()) continue;
    const id = productKey(product), group = known.get(id) ?? new Set<string>();
    group.add(product.unit.trim());
    known.set(id, group);
    const name = key(product.name), options = byName.get(name) ?? new Set<string>();
    options.add(product.unit.trim());
    byName.set(name, options);
  }
  return (line: UnitSource) => {
    const unit = key(line.unit) === "미기재" ? "" : line.unit.trim();
    const units = [...(known.get(productKey(line)) ?? [])];
    // OCR occasionally shifts a price or line total into the unit column.
    // Never accept a digit-only token as a unit or silently turn it into 개.
    if (unit && (!/\p{L}/u.test(unit) || /^[₩￦]?\s*[\d,.]+\s*(?:원|KRW)$/iu.test(unit) ||
        unknown.test(key(unit))))
      return { unit: "", concern: "단위 확인 필요 · 금액 또는 미확인 값을 단위로 쓸 수 없습니다." };
    const source = line.name + " " + line.spec;
    const original = source + " " + line.raw;
    const packagingUnit = original.match(/(?:\d\s*(?:매|장|개|권|입)\s*)\/\s*(BOX|PACK|팩|박스|묶음|갑|세트)/iu)?.[1];
    const held = line.evidence?.unconfirmedFields?.includes("unit") || line.cellSources?.unit?.ambiguous ||
      line.cellSources?.unit?.weak || line.cellSources?.unit?.otherReading;
    const conflict = inventoryPackageConflict(line.name, line.spec);
    // A name/spec discrepancy is validated live as the specification changes.
    // It blocks a new default, but must not leave a stale concern on an explicit unit.
    if (held || (!unit && conflict))
      return { unit, concern: "단위 확인 필요 · 원본의 단위 또는 포장이 불분명합니다." };
    if (unit) {
      if (packagingUnit && key(packagingUnit) !== key(unit))
        return { unit, concern: "단위 확인 필요 · 포장 " + packagingUnit + " / 원문 " + unit };
      if (units.length && !units.some(value => key(value) === key(unit)))
        return { unit, concern: "단위 확인 필요 · 원문 " + unit + " / 대장 " + units.join(", ") };
      return { unit };
    }
    // A name without a specification does not identify the linked item. Do not silently apply 개.
    const alternatives = !units.length && !line.spec.trim() ? byName.get(key(line.name)) : undefined;
    if (alternatives?.size)
      return { unit: "", concern: "단위 확인 필요 · 같은 이름의 대장 단위 " + [...alternatives].join(", ") + " · 규격을 대조하세요." };
    const pack = packing.test(original) || looseUnit.test(original) || inventoryPackageSuffix(line.name) || inventoryPackageSuffix(line.spec);
    if (units.length === 1) {
      if (pack && (!packagingUnit || key(packagingUnit) !== key(units[0]))) {
        return { unit: units[0], catalog: true, concern: "단위 확인 필요 · 대장 단위와 원본의 포장을 대조하세요." };
      }
      return { unit: units[0], catalog: true };
    }
    if (units.length || pack)
      return { unit: "", concern: "단위 확인 필요 · " + (units.length ? "대장 " + units.join(", ") : "포장 수와 실수령 단위를 구분하세요.") };
    return { unit: "개", suggested: true };
  };
}
