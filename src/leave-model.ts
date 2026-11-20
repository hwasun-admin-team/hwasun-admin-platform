import type { LeaveAllocation, LeaveForm, LeaveGrant, LeaveKind, LeaveRequest, LeaveStatus } from "./leave-types";

/** Attached employment rules, article 19 and its embedded tenure table. */
export const leavePolicyVersion = "employment-rules-2026-article19-hourly-confirmed";
export const leavePolicyTiers = [
  { minimumYears: 0, maximumYears: 1, days: 11, label: "1년차 · 월 개근 시 1일, 최대 11일" },
  { minimumYears: 1, maximumYears: 3, days: 15, label: "2~3년차 · 1년 이상 3년 미만" },
  { minimumYears: 3, maximumYears: 4, days: 16, label: "4년차 · 3년 이상 4년 미만" },
  { minimumYears: 4, maximumYears: 5, days: 17, label: "5년차 · 4년 이상 5년 미만" },
  { minimumYears: 5, maximumYears: 6, days: 20, label: "6년차 · 5년 이상 6년 미만" },
  { minimumYears: 6, maximumYears: null, days: 21, label: "7년차 이상 · 6년 이상" },
] as const;
export const kindLabels: Readonly<Record<LeaveKind, string>> = { annual: "연차", sick: "병가", family: "경조휴가", other: "기타 복무" };
export function allocationKind(form: Pick<LeaveForm, "kind">, row: LeaveAllocation): LeaveKind {
  const category = row.category ?? form.kind;
  return category === "half" || category === "quarter" || category === "hourly" ? "annual" : category;
}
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
  if (!Number.isSafeInteger(value * 2) || value < 0 || value > maximum) throw new Error("일수는 1시간(0.125일) 단위의 0 이상 값이어야 합니다.");
  return value;
}
export function formatLeaveDays(value: number): string {
  if (!Number.isSafeInteger(value * 2) || Math.abs(value) > 100_000) throw new Error("일수는 1시간(0.125일) 단위로 확인해 주세요.");
  return String(value / 4);
}
export function formatLeaveHours(value: number): string {
  formatLeaveDays(value);
  return String(value * 2);
}
export function formatLeaveDuration(value: number): string { return `${formatLeaveHours(value)}시간 (${formatLeaveDays(value)}일)`; }
export function leaveApprovalStageLabel(request: LeaveRequest): string {
  if (request.status !== "submitted") return statusLabels[request.status];
  return request.approval?.stage === "vice" ? "부원장 결재 대기" : request.approval?.stage === "director" ? "원장 결재 대기" : request.approval?.stage === "author" ? "작성자 확인 대기" : "승인 요청";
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

const workTime = /^(?:09|1[0-7]):00$/;
function timeMinutes(value: string): number { return +value.slice(0, 2) * 60; }
/** Historical rows may lack times. They remain readable and their existing amounts do not change. */
export function validateAllocations(value: readonly LeaveAllocation[]): LeaveAllocation[] {
  if (!Array.isArray(value) || !value.length || value.length > 2928) throw new Error("휴가 내역은 1~366일, 하루 최대 8개 시간대로 입력해 주세요.");
  const grouped = new Map<string, LeaveAllocation[]>();
  const result = value.map(item => {
    if (!item || !isLeaveDate(item.date) || !Number.isSafeInteger(item.units * 2) || item.units < 0.5 || item.units > 4) throw new Error("휴가 날짜와 일수(1시간~8시간)를 확인해 주세요.");
    const timed = item.startTime !== undefined || item.endTime !== undefined;
    let row: LeaveAllocation = { date: item.date, units: item.units };
    if (item.category !== undefined) {
      if (!["annual", "half", "quarter", "hourly", "sick", "family", "other"].includes(item.category)) throw new Error("날짜별 사용 구분을 확인해 주세요.");
      row.category = item.category;
    }
    if (timed) {
      if (typeof item.startTime !== "string" || typeof item.endTime !== "string" || !workTime.test(item.startTime) || !workTime.test(item.endTime)) throw new Error("시작·종료 시각은 09:00~17:00 사이의 정시로 입력해 주세요.");
      const start = timeMinutes(item.startTime), end = timeMinutes(item.endTime);
      if (end <= start) throw new Error("종료 시각은 시작 시각보다 늦어야 합니다.");
      if ((end - start) / 120 !== item.units) throw new Error("시간대와 신청일수가 일치하지 않습니다. 1시간은 0.125일입니다.");
      row = { ...row, startTime: item.startTime, endTime: item.endTime };
    }
    const rows = grouped.get(row.date) ?? [];
    rows.push(row); grouped.set(row.date, rows);
    return row;
  }).sort((a, b) => a.date.localeCompare(b.date) || (a.startTime ?? "").localeCompare(b.startTime ?? ""));
  if (grouped.size > 366) throw new Error("휴가일은 366일 이내로 선택해 주세요.");
  for (const rows of grouped.values()) {
    if (rows.reduce((sum, row) => sum + row.units, 0) > 4) throw new Error("하루 신청시간은 8시간(1일)을 넘을 수 없습니다.");
    if (rows.length > 1) {
      if (rows.some(row => row.startTime === undefined)) throw new Error("시각이 없는 과거 내역과 같은 날짜를 중복 등록할 수 없습니다. 시간대를 확인해 주세요.");
      const sorted = [...rows].sort((a, b) => a.startTime!.localeCompare(b.startTime!));
      for (let index = 1; index < sorted.length; index++) if (sorted[index].startTime! < sorted[index - 1].endTime!) throw new Error("같은 날짜의 휴가 시간대가 겹칩니다.");
    }
  }
  if (dateMillis(result.at(-1)!.date) - dateMillis(result[0].date) >= 366 * dayMs) throw new Error("한 신청의 기간은 366일 이내여야 합니다.");
  return result;
}
/** New writes require explicit, nonoverlapping hourly segments. */
export function validateScheduleAllocations(value: readonly LeaveAllocation[]): LeaveAllocation[] {
  const result = validateAllocations(value);
  if (result.some(row => row.startTime === undefined || row.endTime === undefined)) throw new Error("새 신청은 날짜별 시작·종료 시각을 입력해 주세요. 과거 시각은 자동으로 만들지 않습니다.");
  return result;
}
export function allocationUnits(value: readonly LeaveAllocation[]): number { return validateAllocations(value).reduce((sum, item) => sum + item.units, 0); }
export type LeaveAllocationPreset = "full" | "morning" | "afternoon" | "quarter" | "hour";
export function allocationForPreset(date: string, preset: LeaveAllocationPreset, startTime?: string): LeaveAllocation {
  requireDate(date);
  let start: string, end: string;
  if (preset === "full") { start = "09:00"; end = "17:00"; }
  else if (preset === "morning") { start = "09:00"; end = "13:00"; }
  else if (preset === "afternoon") { start = "13:00"; end = "17:00"; }
  else if (preset === "quarter" || preset === "hour") {
    start = startTime ?? "09:00";
    if (!workTime.test(start)) throw new Error("시작 시각은 09:00~17:00 사이의 정시로 입력해 주세요.");
    end = `${String(+start.slice(0, 2) + (preset === "quarter" ? 2 : 1)).padStart(2, "0")}:00`;
  } else throw new Error("사용할 휴가 시간대를 선택해 주세요.");
  return validateScheduleAllocations([{ date, startTime: start, endTime: end, units: (timeMinutes(end) - timeMinutes(start)) / 120 }])[0];
}
/** Builds an editable annual-leave draft; the institution must confirm other public holidays. */
export function workingAllocations(start: string, end: string, holidays: readonly string[] = []): LeaveAllocation[] {
  requireDate(start); requireDate(end);
  if (end < start || dateMillis(end) - dateMillis(start) >= 366 * dayMs) throw new Error("시작일과 종료일을 366일 이내로 확인해 주세요.");
  for (const holiday of holidays) requireDate(holiday);
  const excluded = new Set(holidays);
  const result: LeaveAllocation[] = [];
  for (let time = dateMillis(start); time <= dateMillis(end); time += dayMs) {
    const date = new Date(time), key = date.toISOString().slice(0, 10), weekday = date.getUTCDay();
    if (weekday !== 0 && weekday !== 6 && !["01-26", "05-01"].includes(key.slice(5)) && !excluded.has(key)) result.push(allocationForPreset(key, "full"));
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
    const amount = validateAllocations(request.allocations).filter(item => allocationKind(request.form, item) === "annual" && item.date >= grant.periodStart && item.date <= grant.periodEnd).reduce((sum, item) => sum + item.units, 0);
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
      const kind = allocationKind(request.form, allocation);
      if (!row || kind === "annual" && (!grant || allocation.date < grant.periodStart || allocation.date > grant.periodEnd)) continue;
      if (request.status === "submitted") { if (kind === "annual") row.pendingUnits += allocation.units; continue; }
      row.byKind[kind] += allocation.units;
      if (kind === "annual") {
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
type LeaveSheetRequest = Pick<LeaveRequest, "id" | "userId" | "status" | "revision" | "allocations" | "sheetProjection"> & {
  form: Pick<LeaveRequest["form"], "kind" | "grantId" | "appliedOn">;
};

export function leaveSheetProjection(
  request: LeaveSheetRequest,
  grant?: LeaveGrant,
  requests: readonly LeaveRequest[] = [],
  grants: readonly LeaveGrant[] = [],
) {
  const own = canonicalRequests(requests.filter(item => item.userId === request.userId));
  const saved = own.find(item => item.id === request.id);
  const current = saved && saved.revision > request.revision ? saved : request;
  const frozen = current.sheetProjection ?? (saved?.revision === current.revision ? saved.sheetProjection : undefined);
  if (frozen && current.status !== "draft" && current.status !== "rejected" && current.status !== "cancelled") {
    const rows = frozen.months.map(row => ({ month: row.month, annualUnits: row.units }));
    return {
      totalUnits: frozen.totalUnits, remainingUnits: frozen.remainingUnits,
      years: [...new Set(rows.map(row => Number(row.month.slice(0, 4))))],
      rows, projectedUnits: rows.reduce((sum, row) => sum + row.annualUnits, 0),
    };
  }
  const otherRequests = own.filter(item => item.id !== request.id);
  const annual = current.form.kind === "annual";
  const sameGrant = grant?.userId === current.userId && (!annual || !current.form.grantId || current.form.grantId === grant.id)
    ? grant : undefined;

  // An incomplete edit cannot change the projection until it describes a valid schedule.
  let allocations: LeaveAllocation[] = [];
  if (current.allocations.length) {
    try { allocations = validateAllocations(current.allocations); }
    catch { /* The editor reports schedule errors beside its date controls. */ }
  }
  const relevantYears = new Set(allocations.map(row => Number(row.date.slice(0, 4))));
  if (sameGrant) {
    for (let year = Number(sameGrant.periodStart.slice(0, 4)); year <= Number(sameGrant.periodEnd.slice(0, 4)); year++) relevantYears.add(year);
  }
  if (!relevantYears.size && isLeaveDate(current.form.appliedOn)) relevantYears.add(Number(current.form.appliedOn.slice(0, 4)));
  const years = [...relevantYears].sort((a, b) => a - b);
  const calendarGrants = sameGrant ? [...grants, sameGrant] : grants;
  const rows = years.flatMap(year => monthlyLeaveStatistics(calendarGrants, otherRequests, current.userId, year))
    .map(({ month, annualUnits }) => ({ month, annualUnits }));

  // The ledger provides all other uses. The open request is represented exactly once,
  // including when it is already approved or has subsequently been cancelled.
  const addCurrent = annual && current.status !== "cancelled" && current.status !== "rejected";
  let requestedUnits = 0;
  if (addCurrent) for (const allocation of allocations) {
    if (allocationKind(current.form, allocation) !== "annual") continue;
    const row = rows.find(item => item.month === allocation.date.slice(0, 7));
    if (row) row.annualUnits += allocation.units;
    requestedUnits += allocation.units;
  }
  const validPeriod = !annual || allocations.filter(row => allocationKind(current.form, row) === "annual").every(row => sameGrant && row.date >= sameGrant.periodStart && row.date <= sameGrant.periodEnd);
  const balance = leaveBalance(sameGrant, otherRequests);
  return {
    totalUnits: balance?.totalUnits ?? null,
    remainingUnits: balance && validPeriod && allocations.length === current.allocations.length ? balance.availableUnits - requestedUnits : null,
    years,
    rows,
    projectedUnits: rows.reduce((sum, row) => sum + row.annualUnits, 0),
  };
}

export function renderLeavePrint(request: LeaveRequest, grant?: LeaveGrant, requests: readonly LeaveRequest[] = [], grants: readonly LeaveGrant[] = []): string {
  const allocations = validateAllocations(request.allocations), amount = allocationUnits(allocations);
  const sameGrant = grant && grant.userId === request.userId && (request.form.kind !== "annual" || request.form.grantId === grant.id) ? grant : undefined;
  const { years, rows, projectedUnits, totalUnits, remainingUnits: projectedAvailable } = leaveSheetProjection(request, sameGrant, requests, grants);
  const labelDays = (value: number | null) => value === null ? "담당자 부여 확인 필요" : `${formatLeaveDays(value)}일`;
  const categories = request.form.sheetRange?.categories;
  const selected = (kind: LeaveKind) => (categories ? categories.includes(kind) : request.form.kind === kind) ? "☑" : "☐";
  const annualRows = allocations.filter(row => allocationKind(request.form, row) === "annual");
  const checked = (category: "annual" | "half" | "quarter" | "hourly", inferred: boolean) => (categories ? categories.includes(category) : inferred) ? "☑" : "☐";
  const annual = request.form.kind === "annual";
  const begin = allocations[0].date, end = allocations.at(-1)!.date;
  const startTime = allocations[0].startTime ?? request.form.startTime;
  const endTime = allocations.at(-1)!.endTime ?? request.form.endTime;
  const monthlyTables = years.map(year => {
    const yearRows = rows.filter(row => row.month.startsWith(String(year) + "-"));
    const yearUnits = yearRows.reduce((sum, row) => sum + row.annualUnits, 0);
    return `<h2>${year}년 월별 연차 사용 현황</h2><table class="monthly"><thead><tr>${yearRows.map(row => `<th>${+row.month.slice(5)}월</th>`).join("")}<th>연도 합계</th></tr></thead><tbody><tr>${yearRows.map(row => `<td data-print-month="${row.month}" data-print-units="${row.annualUnits}">${formatLeaveDays(row.annualUnits)}</td>`).join("")}<td>${formatLeaveDays(yearUnits)}일</td></tr></tbody></table>`;
  }).join("");
  const approvalStages = [{ key: "author", label: "작성자" }, { key: "vice", label: "부원장" }, { key: "director", label: "원장" }] as const;
  const approvalRecords = approvalStages.map(stage => {
    const record = request.approval?.[stage.key];
    return `<tr${record ? ` data-approval-stage="${stage.key}"` : ""}><th scope="row">${stage.label}</th><td>${record ? `<strong>${escape(record.displayName)}</strong><br><time datetime="${escape(record.at)}">${escape(record.at)}</time>${record.note ? `<br>${escape(record.note)}` : ""}` : "기록 없음"}</td></tr>`;
  }).join("");
  const segmentLines = allocations.map(row => `${escape(row.date)} ${row.startTime !== undefined ? `${escape(row.startTime)}~${escape(row.endTime)}` : "시각 미기록"} · ${formatLeaveDuration(row.units)}${categories ? ` · ${kindLabels[allocationKind(request.form,row)]}` : ""}`).join("<br>");
  const legacyTimes = allocations.some(row => row.startTime === undefined);
  return `<!doctype html>
<html lang="ko"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>연차 사용 신청서</title>
<style>@page{size:A4 portrait;margin:12mm}*{box-sizing:border-box}body{font:12px/1.5 sans-serif;color:#17211f;max-width:186mm;margin:16px auto;padding:0 8px}h1{text-align:center;font-size:25px;letter-spacing:4px;margin:12px 0}h2{font-size:14px;margin:14px 0 6px}table{width:100%;border-collapse:collapse;margin:10px 0}th,td{border:1px solid #444;padding:7px;vertical-align:top;overflow-wrap:anywhere}th{background:#f1f4f2}small{font-size:10px}.approvals{width:300px;margin-left:auto}.approvals td{height:54px}.approvals th{width:33.33%}.monthly{table-layout:fixed;font-size:10px}.monthly td,.monthly th{padding:5px 1px;text-align:center}.reason{white-space:pre-wrap;min-height:70px}.signature{text-align:center;margin-top:20px}.notice{border:1px solid #777;padding:8px}.server-approvals{font-size:10px}.server-approvals th{width:20%}@media print{body{margin:0;max-width:none;padding:0}button{display:none}tr{break-inside:avoid}th{print-color-adjust:exact}}</style></head>
<body><h1>연차 사용 신청서</h1>
<table class="approvals"><tr><th>작성자</th><th>부원장</th><th>원장</th></tr><tr><td aria-label="작성자 서명란"></td><td aria-label="부원장 결재란"></td><td aria-label="원장 결재란"></td></tr></table>
<table><tr><th>소속</th><td>${escape(request.applicant.affiliation)}</td><th>직위</th><td>${escape(request.applicant.jobTitle)}</td></tr>
<tr><th>성명</th><td>${escape(request.applicant.displayName)}</td><th>입사일</th><td>${escape(request.applicant.hiredOn)}</td></tr>
<tr><th>총 연차</th><td>${labelDays(totalUnits)}</td><th>신청 반영 잔여</th><td>${labelDays(projectedAvailable)}</td></tr>
<tr><th>연차구분</th><td colspan="3">${checked("annual", annual && annualRows.some(row => row.units === 4))} 연차(1일·8시간)　${checked("half", annual && annualRows.some(row => row.units >= 2 && row.units < 4))} 반차(0.5일·4시간)　${checked("quarter", annual && annualRows.some(row => row.units % 2 >= 1))} 반반차(0.25일·2시간)<br>${checked("hourly", annual && annualRows.some(row => row.units % 1 === 0.5))} 시차(0.125일·1시간)　${selected("sick")} 병가　${selected("family")} 경조휴가　${selected("other")} 기타</td></tr>
<tr><th>연차일시</th><td colspan="3">${escape(begin)} ${escape(startTime || "시각 미기재")} ~ ${escape(end)} ${escape(endTime || "시각 미기재")}</td></tr>
<tr><th>신청일수</th><td colspan="3">${formatLeaveDuration(amount)}</td></tr>
<tr><th>날짜별 시간대</th><td colspan="3">${segmentLines}${legacyTimes ? "<br><small>과거 내역의 시작·종료 시각은 기록된 값만 표시하며, 없는 시각을 자동으로 채우지 않습니다.</small>" : ""}</td></tr>
<tr><th>연차사유</th><td colspan="3" class="reason">${escape(request.form.reason)}</td></tr>
<tr><th>긴급 연락처</th><td colspan="3">${escape(request.form.contact)}</td></tr></table>
${monthlyTables}<p data-print-annual-total-units="${projectedUnits}">신청 반영 연차 누계: ${formatLeaveDuration(projectedUnits)}${sameGrant ? ` · 부여 기간 ${escape(sameGrant.periodStart)} ~ ${escape(sameGrant.periodEnd)}` : ""}</p>
<p><small>※ 연차 사용 합계는 당일 신청하는 연차를 포함합니다. 이관 사용량·사용 확정·승인 예약과 현재 신청을 각각 한 번 반영한 신청서용 누계입니다. 부원장 결재 중인 신청은 최종 승인 예약과 구분합니다. 부여 기간이 연도를 넘으면 연도별 표와 전체 누계를 함께 표시합니다. 이관 사용량에는 별도로 등록할 신청분을 중복 포함하지 않습니다.</small></p>
<p class="notice">원장 상태: ${escape(leaveApprovalStageLabel(request))} · ${annual && !sameGrant ? "확인된 연차 부여분이 없어 잔여를 확정하지 않았습니다." : ""} 확인된 근무 기준: 09:00~17:00, 1일 8시간, 오전 반차 09:00~13:00·오후 반차 13:00~17:00.</p>
<h2>앱에 저장된 결재 기록</h2><table class="server-approvals"><tbody>${approvalRecords}</tbody></table>
<p><small>위 기록은 서버가 반환한 작성·결재 내역입니다. 수기 서명란을 자동으로 채우지 않습니다.${request.approval?.stage === "legacy" || !request.approval ? " 이전 방식의 처리 내역을 부원장·원장의 결재 기록으로 바꾸어 표시하지 않습니다." : ""}</small></p>
<div class="signature"><p>작성일자 ${escape(request.form.appliedOn)}</p><p>교육원장 귀하</p></div></body></html>`;
}
