const kdcNumberPattern = /^[0-9]{3}(?:\.[0-9]{1,16})?$/u;

export function isLibraryKdcNumber(value: unknown): value is string {
  return typeof value === "string" && value === value.trim() && kdcNumberPattern.test(value);
}

export function isLibraryKdcClassification(value: unknown): value is string {
  return value === "기타1" || value === "기타2" || isLibraryKdcNumber(value);
}
