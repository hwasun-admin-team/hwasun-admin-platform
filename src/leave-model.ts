import type { LeaveAllocation, LeaveGrant, LeaveKind, LeaveRequest, LeaveStatus } from "./leave-types";

/** Attached employment rules, article 19 and its embedded tenure table. */
export const leavePolicyVersion = "employment-rules-2026-article19-form-2026-09-02";
export const leavePolicyTiers = [
  { minimumYears: 0, maximumYears: 1, days: 11, label: "1년차 · 월 개근 시 1일, 최대 11일" },
  { minimumYears: 1, maximumYears: 3, days: 15, label: "2~3년차 · 1년 이상 3년 미만" },
  { minimumYears: 3, maximumYears: 4, days: 16, label: "4년차 · 3년 이상 4년 미만" },
  { minimumYears: 4, maximumYears: 5, days: 17, label: "5년차 · 4년 이상 5년 미만" },
  { minimumYears: 5, maximumYears: 6, days: 20, label: "6년차 · 5년 이상 6년 미만" },
  { minimumYears: 6, maximumYears: null, days: 21, label: "7년차 이상 · 6년 이상" },
] as const;
export const kindLabels: Readonly<Record<LeaveKind, string>> = { annual: "연차", sick: "병가", family: "경조휴가", other: "기타 복무" };
export const statusLabels: Readonly<Record<LeaveStatus, string>> = { draft: "작성 중", submitted: "승인 요청", approved: "승인 · 사용 예정", rejected: "반려", cancelRequested: "취소 검토 중", cancelled: "취소", used: "사용 확정" };
export const leaveCalendarNotice = "주말·창립기념일(1/26)·근로자의 날(5/1)을 제외한 초안입니다. 관공서·대체공휴일과 실제 근무일은 제출 전에 확인하세요.";
export const leaveRuleNotice = "취업규칙 제19조의 참고 계산입니다. 출근율·월 개근, 적용 기간, 법령과의 관계를 담당자가 확인한 부여분만 잔여 연차에 반영합니다.";

const dayMs = 86_400_000;
function dateMillis(value: string): number { return Date.parse(value + "T00:00:00Z"); }
export function isLeaveDate(value: unknown): value is string {
  if (typeof value !== "string" || !/^\d{4}-\d\d-\d\d$/.test(value) || value < "1900-01-01" || value > "2200-12-31") return false;
  const time = dateMillis(value);
  return Number.isFinite(time) && new Date(time).toISOString().slice(0, 10) === value;
}
function requireDate(value: string): void { if (!isLeaveDate(value)) throw new Error("유효한 날짜를 입력해 주세요."); }
function units(value: number, maximum = 100_000): number {
  if (!Number.isSafeInteger(value) || value < 0 || value > maximum) throw new Error("일수는 0.25일 단위의 0 이상 값이어야 합니다.");
  return value;
}
export function formatLeaveDays(value: number): string {
  if (!Number.isSafeInteger(value) || Math.abs(value) > 100_000) throw new Error("일수는 0.25일 단위로 확인해 주세요.");
  return String(value / 4);
}
function anniversary(hiredOn: string, year: number, month: number): string {
  const hireDay = +hiredOn.slice(8, 10);
  const day = Math.min(hireDay, new Date(Date.UTC(year, month, 0)).getUTCDate());
  return `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}
export type LeaveEntitlementReference = { completedYears: number; completedMonths: number; referenceUnits: number | null; maxUnits: number; needsAttendanceConfirmation: boolean; basis: string };
/** A reference, never an automatic grant. A non-leap February anniversary is clamped to February's final day. */
export function referenceEntitlement(hiredOn: string, asOf: string, confirmedFullMonths?: number, attendance80?: boolean): LeaveEntitlementReference {
  requireDate(hiredOn); requireDate(asOf);
  if (asOf < hiredOn) throw new Error("계산 기준일은 입사일보다 빠를 수 없습니다.");
  const hireYear = +hiredOn.slice(0, 4), hireMonth = +hiredOn.slice(5, 7), asYear = +asOf.slice(0, 4), asMonth = +asOf.slice(5, 7);
  let completedMonths = (asYear - hireYear) * 12 + asMonth - hireMonth;
  if (asOf < anniversary(hiredOn, asYear, asMonth)) completedMonths--;
  let completedYears = asYear - hireYear;
  if (asOf < anniversary(hiredOn, asYear, hireMonth)) completedYears--;
  const firstYear = completedYears < 1;
  const monthlyLimit = firstYear ? Math.min(11, completedMonths) : 12;
  if (confirmedFullMonths !== undefined && (!Number.isInteger(confirmedFullMonths) || confirmedFullMonths < 0 || confirmedFullMonths > monthlyLimit)) throw new Error(`확인한 개근월은 0~${monthlyLimit}개월 범위여야 합니다.`);
  const tier = leavePolicyTiers.find(row => completedYears >= row.minimumYears && (row.maximumYears === null || completedYears < row.maximumYears))!;
  const monthly = firstYear || attendance80 === false;
  const known = monthly ? confirmedFullMonths !== undefined : attendance80 === true;
  return {
    completedYears, completedMonths, referenceUnits: known ? (monthly ? confirmedFullMonths! * 4 : tier.days * 4) : null,
    maxUnits: monthly ? monthlyLimit * 4 : tier.days * 4,
    needsAttendanceConfirmation: !known,
    basis: firstYear ? "제19조② · 확인된 월 개근 1개월당 1일, 첫해 최대 11일" : attendance80 === false ? "제19조② · 출근율 80% 미만은 확인된 월 개근 1개월당 1일" : "제19조①·재직기간별 표 · 연간 출근율 80% 이상 확인 필요",
  };
}

export function validateAllocations(value: readonly LeaveAllocation[]): LeaveAllocation[] {
  if (!Array.isArray(value) || !value.length || value.length > 366) throw new Error("휴가일을 1~366일 범위에서 선택해 주세요.");
  const seen = new Set<string>();
  const result = value.map(item => {
    if (!item || !isLeaveDate(item.date) || !Number.isInteger(item.units) || item.units < 1 || item.units > 4 || seen.has(item.date)) throw new Error("휴가 날짜의 중복과 일수(0.25~1일)를 확인해 주세요.");
    seen.add(item.date);
    return { date: item.date, units: item.units };
  }).sort((a, b) => a.date.localeCompare(b.date));
  if (dateMillis(result.at(-1)!.date) - dateMillis(result[0].date) >= 366 * dayMs) throw new Error("한 신청의 기간은 366일 이내여야 합니다.");
  return result;
}
export function allocationUnits(value: readonly LeaveAllocation[]): number { return validateAllocations(value).reduce((sum, item) => sum + item.units, 0); }
/** Builds an editable annual-leave draft; the institution must confirm other public holidays. */
export function workingAllocations(start: string, end: string, holidays: readonly string[] = []): LeaveAllocation[] {
  requireDate(start); requireDate(end);
  if (end < start || dateMillis(end) - dateMillis(start) >= 366 * dayMs) throw new Error("시작일과 종료일을 366일 이내로 확인해 주세요.");
  for (const holiday of holidays) requireDate(holiday);
  const excluded = new Set(holidays);
  const result: LeaveAllocation[] = [];
  for (let time = dateMillis(start); time <= dateMillis(end); time += dayMs) {
    const date = new Date(time), key = date.toISOString().slice(0, 10), weekday = date.getUTCDay();
    if (weekday !== 0 && weekday !== 6 && !["01-26", "05-01"].includes(key.slice(5)) && !excluded.has(key)) result.push({ date: key, units: 4 });
  }
  return result;
}

export type LeaveMonthStatistics = { month: string; openingUnits: number; usedUnits: number; reservedUnits: number; pendingUnits: number; annualUnits: number; otherUnits: number; byKind: Record<LeaveKind, number> };
const used = (request: LeaveRequest) => request.status === "used" || request.status === "cancelRequested" && request.cancellationFrom === "used";
const reserved = (request: LeaveRequest) => request.status === "approved" || request.status === "cancelRequested" && request.cancellationFrom !== "used";
const accounted = (request: LeaveRequest) => used(request) || reserved(request);
function canonicalRequests(requests: readonly LeaveRequest[]): LeaveRequest[] {
  // Repeated rows must never make the same application consume entitlement twice.
  const byId = new Map<string, LeaveRequest>();
  for (const request of requests) {
    const old = byId.get(request.id);
    if (!old || request.revision > old.revision) byId.set(request.id, request);
  }
  return [...byId.values()];
}
function canonicalGrants(grants: readonly LeaveGrant[]): LeaveGrant[] {
  const byId = new Map<string, LeaveGrant>();
  for (const grant of grants) {
    const old = byId.get(grant.id);
    if (!old || grant.revision > old.revision) byId.set(grant.id, grant);
  }
  return [...byId.values()];
}
function annualForGrant(request: LeaveRequest, grant: LeaveGrant): boolean {
  return request.userId === grant.userId && request.form.kind === "annual" && request.form.grantId === grant.id;
}
export type LeaveBalance = { totalUnits: number; openingUsedUnits: number; usedUnits: number; reservedUnits: number; pendingUnits: number; remainingUnits: number; availableUnits: number };
/** remaining excludes confirmed use; available additionally reserves approved future leave. Pending is shown separately. */
export function leaveBalance(grant: LeaveGrant, requests: readonly LeaveRequest[]): LeaveBalance;
export function leaveBalance(grant: undefined | null, requests: readonly LeaveRequest[]): null;
export function leaveBalance(grant: LeaveGrant | undefined | null, requests: readonly LeaveRequest[]): LeaveBalance | null;
export function leaveBalance(grant: LeaveGrant | undefined | null, requests: readonly LeaveRequest[]): LeaveBalance | null {
  if (!grant) return null;
  const totalUnits = units(grant.totalUnits), openingUsedUnits = grant.openingUsage.reduce((sum, row) => sum + units(row.units), 0);
  let usedUnits = openingUsedUnits, reservedUnits = 0, pendingUnits = 0;
  for (const request of canonicalRequests(requests).filter(request => annualForGrant(request, grant))) {
    // Allocation dates, rather than a client-supplied aggregate, are the source of each sum.
    const amount = validateAllocations(request.allocations).filter(item => item.date >= grant.periodStart && item.date <= grant.periodEnd).reduce((sum, item) => sum + item.units, 0);
    if (used(request)) usedUnits += amount;
    else if (reserved(request)) reservedUnits += amount;
    else if (request.status === "submitted") pendingUnits += amount;
  }
  return { totalUnits, openingUsedUnits, usedUnits, reservedUnits, pendingUnits, remainingUnits: totalUnits - usedUnits, availableUnits: totalUnits - usedUnits - reservedUnits };
}
/** Monthly totals keep usage, reservation and pending separate; reasons and contacts are never included. */
export function monthlyLeaveStatistics(grants: readonly LeaveGrant[], requests: readonly LeaveRequest[], userId: string, year: number): LeaveMonthStatistics[] {
  if (!Number.isInteger(year) || year < 1900 || year > 2200) throw new Error("통계 연도를 확인해 주세요.");
  const months = Array.from({ length: 12 }, (_, index): LeaveMonthStatistics => ({ month: `${year}-${String(index + 1).padStart(2, "0")}`, openingUnits: 0, usedUnits: 0, reservedUnits: 0, pendingUnits: 0, annualUnits: 0, otherUnits: 0, byKind: { annual: 0, sick: 0, family: 0, other: 0 } }));
  const ownGrants = canonicalGrants(grants).filter(grant => grant.userId === userId);
  for (const grant of ownGrants) for (const opening of grant.openingUsage) {
    const row = months.find(month => month.month === opening.month);
    if (!row) continue;
    row.openingUnits += units(opening.units); row.usedUnits += opening.units; row.annualUnits += opening.units; row.byKind.annual += opening.units;
  }
  for (const request of canonicalRequests(requests).filter(request => request.userId === userId)) {
    if (!accounted(request) && request.status !== "submitted") continue;
    const grant = ownGrants.find(item => item.id === request.form.grantId);
    for (const allocation of validateAllocations(request.allocations)) {
      const row = months.find(month => month.month === allocation.date.slice(0, 7));
      if (!row || request.form.kind === "annual" && (!grant || allocation.date < grant.periodStart || allocation.date > grant.periodEnd)) continue;
      if (request.status === "submitted") { if (request.form.kind === "annual") row.pendingUnits += allocation.units; continue; }
      row.byKind[request.form.kind] += allocation.units;
      if (request.form.kind === "annual") {
        row.annualUnits += allocation.units;
        if (used(request)) row.usedUnits += allocation.units;
        else row.reservedUnits += allocation.units;
      } else row.otherUnits += allocation.units;
    }
  }
  return months;
}

function escape(value: unknown): string { return String(value ?? "").replace(/[&<>"']/g, char => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[char]!); }
/** CSV quoting and formula neutralization are both required for spreadsheet exports. */
export function leaveCsvCell(value: unknown): string {
  let text = String(value ?? "");
  if (/^[\s\uFEFF]*[=+\-@]/.test(text) || /^[\t\r\n]/.test(text)) text = "'" + text;
  return '"' + text.replaceAll('"', '""') + '"';
}
export function renderLeavePrint(request: LeaveRequest, grant?: LeaveGrant, requests: readonly LeaveRequest[] = []): string {
  const allocations = validateAllocations(request.allocations), amount = allocationUnits(allocations);
  const sameGrant = grant && grant.userId === request.userId && (request.form.kind !== "annual" || request.form.grantId === grant.id) ? grant : undefined;
  const relevantYears = new Set(allocations.map(row => +row.date.slice(0, 4)));
  if (sameGrant) for (let year = +sameGrant.periodStart.slice(0, 4); year <= +sameGrant.periodEnd.slice(0, 4); year++) relevantYears.add(year);
  const years = [...relevantYears].sort((a, b) => a - b);
  const rows = years.flatMap(year => monthlyLeaveStatistics(sameGrant ? [sameGrant] : [], requests, request.userId, year));
  const already = canonicalRequests(requests).some(item => item.id === request.id && accounted(item));
  // The original form explicitly includes the current application. Add it only
  // when it has not already entered confirmed use/reservations in the ledger.
  if (request.form.kind === "annual" && !already && request.status !== "cancelled") for (const allocation of allocations) {
    const row = rows.find(item => item.month === allocation.date.slice(0, 7));
    if (row) row.annualUnits += allocation.units;
  }
  const projectedUnits = rows.reduce((sum, row) => sum + row.annualUnits, 0);
  const balance = sameGrant ? leaveBalance(sameGrant, requests) : null;
  const previewAdded = request.form.kind === "annual" && !already && request.status !== "cancelled" ? amount : 0;
  const projectedAvailable = balance ? balance.availableUnits - previewAdded : null;
  const labelDays = (value: number | null) => value === null ? "담당자 부여 확인 필요" : `${value / 4}일`;
  const selected = (kind: LeaveKind) => request.form.kind === kind ? "☑" : "☐";
  const portions = new Set(allocations.map(row => row.units));
  const begin = allocations[0].date, end = allocations.at(-1)!.date;
  const monthlyTables = years.map(year => {
    const yearRows = rows.filter(row => row.month.startsWith(String(year) + "-"));
    const yearUnits = yearRows.reduce((sum, row) => sum + row.annualUnits, 0);
    return `<h2>${year}년 월별 연차 사용 현황</h2><table><thead><tr>${yearRows.map(row => `<th>${+row.month.slice(5)}월</th>`).join("")}<th>연도 합계</th></tr></thead><tbody><tr>${yearRows.map(row => `<td data-print-month="${row.month}" data-print-units="${row.annualUnits}">${formatLeaveDays(row.annualUnits)}</td>`).join("")}<td>${formatLeaveDays(yearUnits)}일</td></tr></tbody></table>`;
  }).join("");
  return `<!doctype html><html lang="ko"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>연차 사용 신청서</title><style>body{font:14px/1.6 sans-serif;color:#17211f;max-width:900px;margin:24px auto;padding:0 18px}h1{text-align:center;font-size:28px}table{width:100%;border-collapse:collapse;margin:16px 0}th,td{border:1px solid #444;padding:9px;vertical-align:top}th{background:#f1f4f2}small{font-size:12px}.approvals{width:240px;margin-left:auto}.approvals td{height:56px}.reason{white-space:pre-wrap;overflow-wrap:anywhere;min-height:90px}.signature{text-align:right;margin-top:32px}.notice{border:1px solid #777;padding:10px} @media print{body{margin:0;max-width:none;padding:0}button{display:none}tr{break-inside:avoid}th{print-color-adjust:exact}}</style></head><body><h1>연차 사용 신청서</h1><table class="approvals"><tr><th>신청자</th><th>교육원장</th></tr><tr><td aria-label="신청자 서명란"></td><td aria-label="교육원장 결재란"></td></tr></table><table><tr><th>소속</th><td>${escape(request.applicant.affiliation)}</td><th>직위</th><td>${escape(request.applicant.jobTitle)}</td></tr><tr><th>성명</th><td>${escape(request.applicant.displayName)}</td><th>입사일</th><td>${escape(request.applicant.hiredOn)}</td></tr><tr><th>총 연차</th><td>${labelDays(sameGrant?.totalUnits ?? null)}</td><th>신청 반영 잔여</th><td>${labelDays(projectedAvailable)}</td></tr><tr><th>연차구분</th><td colspan="3">${request.form.kind === "annual" && portions.has(4) ? "☑" : "☐"} 연차(1일)　${request.form.kind === "annual" && (portions.has(2) || portions.has(3)) ? "☑" : "☐"} 반차(0.5일)　${request.form.kind === "annual" && (portions.has(1) || portions.has(3)) ? "☑" : "☐"} 반반차(0.25일)<br>${selected("sick")} 병가(진단서 제출 기준 별도 확인)　${selected("family")} 경조휴가　${selected("other")} 기타</td></tr><tr><th>연차일시</th><td colspan="3">${escape(begin)} ${escape(request.form.startTime || "시각 미기재")} ~ ${escape(end)} ${escape(request.form.endTime || "시각 미기재")}</td></tr><tr><th>신청일수</th><td colspan="3">${formatLeaveDays(amount)}일 · ${allocations.map(row => `${escape(row.date)} ${formatLeaveDays(row.units)}일`).join(" / ")}</td></tr><tr><th>연차사유</th><td colspan="3" class="reason">${escape(request.form.reason)}</td></tr><tr><th>긴급 연락처</th><td colspan="3">${escape(request.form.contact)}</td></tr></table>${monthlyTables}<p data-print-annual-total-units="${projectedUnits}">신청 반영 연차 누계: ${formatLeaveDays(projectedUnits)}일${sameGrant ? ` · 부여 기간 ${escape(sameGrant.periodStart)} ~ ${escape(sameGrant.periodEnd)}` : ""}</p><p><small>※ 연차 사용 합계는 당일 신청하는 연차를 포함합니다. 이 표는 이관 사용량·사용 확정·승인 예약과 현재 신청을 한 번씩 반영한 신청서용 누계이며, 승인 대기 전체 합계와 구분합니다. 부여 기간이 연도를 넘으면 연도별 표와 전체 누계를 함께 표시합니다. 이관 사용량에는 이 화면에 별도 등록할 신청분을 중복 포함하지 않습니다.</small></p><p class="notice">원장 상태: ${escape(statusLabels[request.status])} · ${request.form.kind === "annual" && !sameGrant ? "확인된 연차 부여분이 없어 잔여를 확정하지 않았습니다." : ""} 인쇄된 이름은 서명·전자결재를 대신하지 않습니다.${request.decidedAt ? ` 서버 처리 기록: ${escape(request.decidedAt.slice(0, 10))}.` : ""}</p><div class="signature"><p>신청일: ${escape(request.form.appliedOn)}</p><p>신청인: ${escape(request.applicant.displayName)}　(서명:　　　　　　　　　)</p><p>교육원장 귀하</p></div></body></html>`;
}
