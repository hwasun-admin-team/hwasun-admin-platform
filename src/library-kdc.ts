const kdcNumberPattern = /^[0-9]{3}$/u;

export function isLibraryKdcNumber(value: unknown): value is string {
  return typeof value === "string" && value === value.trim() && kdcNumberPattern.test(value);
}

export function isLibraryKdcClassification(value: unknown): value is string {
  return value === "기타1" || value === "기타2" || isLibraryKdcNumber(value);
}

export function libraryKdcLabel(value: string): string {
  if (value === "기타1") return "기타(주제 분명)";
  if (value === "기타2") return "기타2(주제 모호)";
  return value;
}
