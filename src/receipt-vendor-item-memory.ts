import { sha256 } from "@noble/hashes/sha2.js";
import { bytesToHex } from "@noble/hashes/utils.js";
import { inventoryPackageConflict, inventoryPackSpecKey } from "./inventory-package-name";
import type { ReceiptLayoutScope } from "./receipt-layout-memory";

type Sku = { name: string; spec: string; unit: string };
export type ReceiptVendorLine = Sku & { productCode?: string | null };
type CatalogItem = { id: string; data: Sku & { active: boolean } };
type CodeList = readonly (string | null | undefined)[];
type VendorStorage = Pick<Storage, "getItem" | "setItem" | "key" | "length">;

const prefix = "hwasun.receipt.vendor-item.v1:";
const controls = /[\u0000-\u001f\u007f]/u;
const digestPattern = /^[a-f0-9]{64}$/u;
function digest(fields: readonly string[]): string {
  return bytesToHex(sha256(new TextEncoder().encode(JSON.stringify(fields))));
}

function merchantCode(value?: string | null): string | null {
  if (!value || value.length > 64 || controls.test(value)) return null;
  // A leading asterisk marks a tax-exempt product on Korean register receipts.
  const code = value.normalize("NFKC").trim().replace(/^\*/u, "");
  if (!/^[A-Za-z0-9]+(?:[-._/][A-Za-z0-9]+)*$/u.test(code)) return null;
  const body = code.replace(/[-._/]/gu, "");
  if (/^(.)\1+$/iu.test(body)) return null;
  if (/^\d+$/u.test(body)) return body.length >= 8 && body.length <= 14 ? code : null;
  return body.length >= (/[0-9]/u.test(body) ? 5 : 6) ? code : null;
}

function uniqueCode(value: string | null | undefined, codes: CodeList): string | null {
  const code = merchantCode(value);
  if (!code) return null;
  // A merchant reusing a reference on several receipt lines cannot identify one particular SKU.
  let matched = false;
  for (const other of codes) {
    if (merchantCode(other) !== code) continue;
    if (matched) return null;
    matched = true;
  }
  return matched ? code : null;
}

export function isDistinctReceiptVendorCode(value: string | null | undefined, documentCodes: CodeList): boolean {
  return uniqueCode(value, documentCodes) !== null;
}

function vendorKey(scope: ReceiptLayoutScope | null, merchant: string, line: ReceiptVendorLine, codes: CodeList): string | null {
  const code = uniqueCode(line.productCode, codes);
  if (!scope || !code || ![scope.userId, scope.projectId].every(id => id.trim() && id.length <= 128 && !controls.test(id))) return null;
  const vendor = merchant.normalize("NFKC").trim().replace(/\s+/gu, " ");
  if (!/\p{L}/u.test(vendor) || vendor.length > 200 || controls.test(merchant)) return null;
  if (/^(?:(?:거래처|상호)\s*)?(?:미확인|미기재|미입력|미상|없음)$|^(?:거래처|상호|unknown)$/iu.test(vendor)) return null;
  return prefix + digest([scope.projectId, scope.userId, vendor, code]);
}

function packSignature(sku: Sku): string | null {
  const unit = sku.unit.normalize("NFKC").trim();
  if (!unit || inventoryPackageConflict(sku.name, sku.spec)) return null;
  // A shop may put stationery sizes in the title on one receipt and in the
  // specification on another. Preserve paper formats and printed dimensions.
  const dimensions = new Set<string>();
  const extract = (text: string) => text.normalize("NFKC").replace(
    /(?<![A-Za-z0-9.,])(?:[AB](?:10|[0-9])(?![A-Za-z0-9])|\d+(?:\.\d+)?(?:\s*[×x*]\s*\d+(?:\.\d+)?){0,2}\s*(?:mm|cm|m)(?![A-Za-z]))/giu,
    value => {
      // A number directly followed by a capital M is also a common brand/model token.
      if (/^\d+(?:\.\d+)?M$/u.test(value)) return value;
      dimensions.add(value.toLowerCase().replace(/\s/gu, "").replace(/[×*]/gu, "x"));
      return " ";
    },
  );
  const name = extract(sku.name), spec = extract(sku.spec);
  return JSON.stringify([inventoryPackSpecKey(name, spec), [...dimensions].sort(), unit]);
}

// Keep a distinct, write-once claim for each confirmed catalog item. Concurrent
// confirmations from separate tabs cannot overwrite evidence of a shared code.
function soleClaim(storage: VendorStorage, key: string): string | null {
  if (storage.getItem(key) !== "1") return null;
  let found: string | null = null;
  for (let index = 0; index < storage.length; index++) {
    const entry = storage.key(index);
    if (!entry?.startsWith(key + ":")) continue;
    const idHash = entry.slice(key.length + 1);
    if (found || !digestPattern.test(idHash)) return null;
    found = entry;
  }
  return found;
}

/** Suggest a currently active catalog item for human review. Reads never learn a mapping. */
export function receiptVendorCandidate(scope: ReceiptLayoutScope | null, merchant: string, line: ReceiptVendorLine,
  documentCodes: CodeList, items: readonly CatalogItem[], storage?: VendorStorage): string | null {
  const key = vendorKey(scope, merchant, line, documentCodes);
  if (!key) return null;
  try {
    const local = storage ?? window.localStorage;
    const claim = soleClaim(local, key);
    if (!claim) return null;
    const pack = packSignature(line);
    if (!pack || local.getItem(claim) !== digest([key, pack])) return null;
    const item = items.find(candidate => candidate.data.active &&
      key + ":" + digest([key, candidate.id]) === claim && packSignature(candidate.data) === pack);
    return item?.id ?? null;
  } catch {
    return null;
  }
}

function confirmation(scope: ReceiptLayoutScope | null, merchant: string, line: ReceiptVendorLine,
  documentCodes: CodeList, item: CatalogItem) {
  if (!item.id || !item.data.active) return null;
  const key = vendorKey(scope, merchant, line, documentCodes);
  if (!key) return null;
  const pack = packSignature(line);
  return pack && pack === packSignature(item.data) ? { key, pack } : null;
}

/** Test whether a manual choice can be remembered, without changing browser storage. */
export function receiptVendorCanRemember(scope: ReceiptLayoutScope | null, merchant: string, line: ReceiptVendorLine,
  documentCodes: CodeList, item: CatalogItem, storage?: VendorStorage): boolean {
  const approved = confirmation(scope, merchant, line, documentCodes, item);
  if (!approved) return false;
  try {
    const local = storage ?? window.localStorage;
    const marker = local.getItem(approved.key);
    return marker === null || (marker === "1" && soleClaim(local, approved.key) !== null);
  } catch {
    return false;
  }
}

/** Call only after a successful intake with an explicit operator choice of an existing item. */
export function rememberReceiptVendorItem(scope: ReceiptLayoutScope | null, merchant: string, line: ReceiptVendorLine,
  documentCodes: CodeList, item: CatalogItem, storage?: VendorStorage): boolean {
  const approved = confirmation(scope, merchant, line, documentCodes, item);
  if (!approved) return false;
  const { key, pack } = approved;
  try {
    const local = storage ?? window.localStorage;
    const claim = key + ":" + digest([key, item.id]);
    local.setItem(claim, digest([key, pack]));
    local.setItem(key, "1");
    return soleClaim(local, key) === claim;
  } catch {
    return false;
  }
}
