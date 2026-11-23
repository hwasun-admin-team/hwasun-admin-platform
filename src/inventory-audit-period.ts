import type { InventoryQuarterlyAudit } from "./smart-inventory-types";

export const auditScopes = {
  annual: "연간 총검수",
  quarter: "분기 점검",
  semester: "학기 점검",
  spot: "수시 점검",
} as const;
export type AuditScope = keyof typeof auditScopes;

export function auditPeriod(scope: AuditScope, year: number, quarter: number, day: string) {
  switch (scope) {
    case "annual": return String(year);
    case "semester": return year + "-H" + Math.ceil(quarter / 2);
    case "quarter": return year + "-Q" + quarter;
    case "spot": return day;
  }
}

export function periodName(period: string) {
  if (period.includes("-Q")) return period.slice(0, 4) + "년 " + period.slice(-1) + "분기";
  if (period.includes("-H")) return period.slice(0, 4) + "년 " + (period.endsWith("1") ? "1학기 (1~6월)" : "2학기 (7~12월)");
  if (period.length === 4) return period + "년";
  return period;
}

const localDate = new Intl.DateTimeFormat("sv-SE", { timeZone: "Asia/Seoul", year: "numeric", month: "2-digit", day: "2-digit" });

export function recordPeriod(audit: InventoryQuarterlyAudit) {
  return auditPeriod(audit.auditScope ?? "quarter", audit.year, audit.quarter, audit.auditScope === "spot" ? localDate.format(new Date(audit.at)) : "");
}

export function methodName(audit: InventoryQuarterlyAudit) {
  if (audit.method === "scan") return "QR·바코드 확인";
  if (audit.method === "manual") return "관리자 수동 승인";
  return "확인 방법 미기록";
}

// Records are ordered newest first. A later presence check cannot replace a physical count.
export function auditFinding(records: readonly InventoryQuarterlyAudit[]) {
  const latest = records[0];
  const count = records.find(record => !record.presenceOnly);
  const presence = !latest ? "unknown" : latest.presenceOnly || latest.countedQuantity > 0 ? "present" : "absent";
  const changed = records.some(record => record.bookQuantity !== record.countedQuantity || record.location !== record.previousLocation);
  return { latest, count, presence, changed } as const;
}

export const presenceNames = { unknown: "실물 미확인", present: "실물 존재 확인", absent: "실물 없음" } as const;
