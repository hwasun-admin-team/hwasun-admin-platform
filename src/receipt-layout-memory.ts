import { sha256 } from "@noble/hashes/sha2.js";
import { bytesToHex } from "@noble/hashes/utils.js";
import { inventoryEvidenceColumn } from "./inventory-evidence-parser";

const layoutFields = ["code", "name", "spec", "unit", "quantity", "unitPrice", "amount"] as const;
export type ReceiptLayoutField = (typeof layoutFields)[number];
export type ReceiptLayoutMapping = (ReceiptLayoutField | undefined)[];
export type ReceiptLayoutScope = { userId: string; projectId: string };
type LayoutStorage = Pick<Storage, "getItem" | "setItem">;

const keyPrefix = "hwasun.receipt.layout.v1:";
const keyPattern = /^hwasun\.receipt\.layout\.v1:([1-9]|[1-3]\d|40):[a-f0-9]{64}$/u;
const controls = /[\u0000-\u001f\u007f]/u;

/** A signature describes the ordered header, including its empty columns. */
export function receiptLayoutKey(scope: ReceiptLayoutScope | null, merchant: string, headerCells: readonly string[], columnCount: number): string | null {
  if (!scope || ![scope.userId, scope.projectId].every(id => !!id && id.length <= 128 && !controls.test(id))) return null;
  if (!Number.isInteger(columnCount) || columnCount < 3 || columnCount > 40 || headerCells.length > columnCount) return null;
  const vendor = merchant.normalize("NFKC").trim().replace(/\s+/gu, " ");
  if (!vendor || vendor.length > 200 || controls.test(merchant) || !/\p{L}/u.test(vendor)) return null;
  if (headerCells.some(cell => typeof cell !== "string" || cell.length > 120 || controls.test(cell.trim()))) return null;
  const labels = Array.from({ length: columnCount }, (_, i) =>
    (headerCells[i] ?? "").normalize("NFKC").trim().replace(/\s+/gu, "").toLowerCase());
  const knownFields = new Set(labels.map(inventoryEvidenceColumn).filter(Boolean));
  if (knownFields.size < 2) return null;
  const signature = JSON.stringify([scope.projectId, scope.userId, vendor, labels]);
  const digest = bytesToHex(sha256(new TextEncoder().encode(signature)));
  return keyPrefix + columnCount + ":" + digest;
}

function validMapping(key: string, value: unknown): value is (ReceiptLayoutField | null | undefined)[] {
  const width = key.match(keyPattern)?.[1];
  if (!width || !Array.isArray(value) || value.length !== Number(width)) return false;
  const selected = value.filter(field => field != null);
  return selected.every(field => layoutFields.some(allowed => allowed === field)) &&
    new Set(selected).size === selected.length && selected.includes("name") && selected.includes("quantity") &&
    (selected.includes("amount") || selected.includes("unitPrice"));
}

export function recallReceiptLayout(key: string | null, storage?: LayoutStorage): ReceiptLayoutMapping | null {
  if (!key || !keyPattern.test(key)) return null;
  try {
    const raw = (storage ?? window.localStorage).getItem(key);
    if (!raw || raw.length > 512) return null;
    const mapping: unknown = JSON.parse(raw);
    return validMapping(key, mapping) ? mapping.map(field => field ?? undefined) : null;
  } catch {
    return null;
  }
}

/** One independent atomic write per explicitly confirmed column layout. */
export function rememberReceiptLayout(key: string | null, mapping: readonly (ReceiptLayoutField | undefined)[], storage?: LayoutStorage): boolean {
  if (!key || !validMapping(key, mapping)) return false;
  try {
    (storage ?? window.localStorage).setItem(key, JSON.stringify(mapping));
    return true;
  } catch {
    return false;
  }
}
