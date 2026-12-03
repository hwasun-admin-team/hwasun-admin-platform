import { opsDate, opsUUID } from "./operations-model";
import { SharedDutyError } from "./shared-staff-duty-api";

export function malformed(): never {
  throw new SharedDutyError("unavailable", "보관함의 저장 또는 조회 결과를 확인하지 못했습니다.");
}
export function record(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) return malformed();
  return value as Record<string, unknown>;
}
export function string(value: unknown) { return typeof value === "string" ? value : malformed(); }
export function uuid(value: unknown) { return opsUUID(value) ? value : malformed(); }
export function nullableUuid(value: unknown) { return value === null ? null : uuid(value); }
export function date(value: unknown) { return value === null ? null : opsDate(value) ? value : malformed(); }
export function bool(value: unknown) { return typeof value === "boolean" ? value : malformed(); }
export function array(value: unknown) { return Array.isArray(value) ? value : malformed(); }
export function integer(value: unknown, min: number, max: number) {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= min && value <= max ? value : malformed();
}
export function timestamp(value: unknown) {
  const text = string(value);
  return Number.isFinite(Date.parse(text)) ? text : malformed();
}
export function member<T extends object>(value: unknown, labels: T): Extract<keyof T, string> {
  return typeof value === "string" && Object.hasOwn(labels, value) ? value as Extract<keyof T, string> : malformed();
}
