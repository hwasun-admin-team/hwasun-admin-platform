import type { LeaveAllocation, LeaveApproval, LeaveProfile, LeaveSheetCategory } from "./leave-types";
import { formatLeaveDays } from "./leave-model";
import sheetStyles from "./leave-application-sheet.css?inline";
import "./leave-application-sheet.css";

type Applicant = Pick<LeaveProfile, "affiliation" | "jobTitle" | "displayName" | "hiredOn">;
type SheetMonths = { year: number; units: (number | null)[] }[];
export type LeaveSheetData = {
  person: Applicant;
  localIdentity: boolean;
  readonly: boolean;
  category: string;
  categories?: readonly string[];
  start: string;
  end: string;
  rangeExpanded?: boolean;
  startTime?: string;
  endTime?: string;
  days: string;
  reason: string;
  contact: string;
  appliedOn: string;
  totalUnits: number | null;
  remainingUnits: number | null;
  months: SheetMonths;
  monthNote?: string;
  approvals?: LeaveApproval;
  allocations?: readonly LeaveAllocation[];
};

const escape = (value: string) => value.replace(/[&<>"']/g, char => ({
  "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
})[char]!);
export const leaveSheetChoices = [
  ["annual", "연차(1일)"], ["half", "반차(0.5일)"], ["quarter", "반반차(0.25일)"],
  ["hourly", "시차(0.125일)"], ["sick", "병가(진단서 제출)"], ["family", "경조휴가"], ["other", "기타"],
] as const;
const unitsText = (units: number | null, suffix = "") => units === null ? "—" : formatLeaveDays(units) + suffix;
export const formatLeaveSheetDate = (date: string) => date.replace(/^(\d{4})-(\d{2})-(\d{2})$/, "$1. $2. $3.");
export const parseLeaveSheetDate = (value: string) => {
  const match = /^(\d{4})\s*[.\/-]\s*(\d{1,2})\s*[.\/-]\s*(\d{1,2})\s*\.?$/.exec(value.trim());
  return match ? `${match[1]}-${match[2].padStart(2, "0")}-${match[3].padStart(2, "0")}` : value.trim();
};
const displayDate = (date: string) => escape(formatLeaveSheetDate(date));
export function leaveSheetWeekday(date: string): string {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return "";
  const value = new Date(`${date}T00:00:00Z`);
  return Number.isNaN(value.getTime()) || value.toISOString().slice(0, 10) !== date
    ? "" : ["일", "월", "화", "수", "목", "금", "토"][value.getUTCDay()];
}
const displayLeaveDate = (date: string) => {
  const weekday = leaveSheetWeekday(date);
  return displayDate(date) + (weekday ? `(${weekday})` : "");
};
const disabledUnless = (condition: boolean) => condition ? "" : " disabled";
function dateInput(name: string, label: string, value: string, id = "", min = "1900-01-01", required = false) {
  return `<span class="leave-sheet-date-control"><input type="text" inputmode="numeric" name="${name}"${id ? ` id="${id}"` : ""} aria-label="${label}" value="${displayDate(value)}" placeholder="연도. 월. 일."${required ? " required" : ""}>
    <span class="leave-sheet-calendar" aria-hidden="true">▦</span><input type="date" data-sheet-date-picker="${name}" aria-label="${label} 달력에서 선택" min="${escape(min)}" max="2200-12-31" value="${escape(value)}"></span>`;
}
const categoryLabel = (category: LeaveSheetCategory) => leaveSheetChoices.find(([value]) => value === category)?.[1] ?? "";

export function renderLeaveSheetAllocationCategories(rows: readonly LeaveAllocation[], categories: readonly string[]) {
  if (categories.length < 2 || !rows.length) return "";
  return `<div class="leave-sheet-allocation-categories"><span>날짜별 사용 구분</span>${rows.map((row, index) =>
    `<label>${displayLeaveDate(row.date)} ${escape(row.startTime ?? "")} ~ ${escape(row.endTime ?? "")}<select data-sheet-allocation-category="${index}" aria-label="${escape(row.date)} ${escape(row.startTime ?? "")} 사용 구분">${leaveSheetChoices.filter(([value]) => categories.includes(value)).map(([value, label]) => `<option value="${value}"${value === row.category ? " selected" : ""}>${label}</option>`).join("")}</select></label>`
  ).join("")}</div>`;
}

export function renderLeaveSheetToolbar(template: "pdf" | "detailed", canSubmit: boolean) {
  return `<div class="leave-sheet-toolbar">
    <label>서식 선택<select id="leave-template">
      <option value="pdf"${template === "pdf" ? " selected" : ""}>연차 사용 신청서 (2026. 1. 1. 기본 서식)</option>
      <option value="detailed"${template === "detailed" ? " selected" : ""}>상세 작성 서식</option>
    </select></label>
    <div class="leave-sheet-actions">
      <button type="button" class="admin-button" data-leave-action="print-draft">바로 인쇄</button>
      <button type="button" class="admin-button is-primary" data-leave-action="submit-draft"${disabledUnless(canSubmit)}>결재 올리기</button>
    </div>
  </div>`;
}

export function renderLeaveSheetMonths(years: SheetMonths, note = "연차 사용 합계는 이번 신청분을 포함합니다.") {
  const tables = years.map(({ year, units }) => {
    const months = Array.from({ length: 12 }, (_, i) => units[i] ?? null);
    const sum = months.every(value => value !== null) ? months.reduce<number>((n, value) => n + (value ?? 0), 0) : null;
    return `<table class="leave-sheet-monthly">
      <caption>${year}년 월별 연차 사용 현황
        <small>${escape(note)}</small>
      </caption><thead><tr>${months.map((_, i) => `<th scope="col">${i + 1}월</th>`).join("")}
        <th scope="col">연차<br>사용<br>합계</th></tr></thead>
      <tbody><tr>${months.map((units, i) => `<td data-sheet-month="${year}-${String(i + 1).padStart(2, "0")}">${unitsText(units)}</td>`).join("")}
        <td data-sheet-year-total="${year}">${unitsText(sum)}</td></tr></tbody></table>`;
  }).join("");
  if (years.length < 2) return tables;
  const all = years.flatMap(({ units }) => units);
  const total = all.length === years.length * 12 && all.every(value => value !== null)
    ? all.reduce<number>((sum, value) => sum + (value ?? 0), 0) : null;
  return `${tables}<p class="leave-sheet-overall">전체 기간 연차 사용 합계　<strong>${unitsText(total, "일")}</strong></p>`;
}

function field(data: LeaveSheetData, key: keyof Applicant, label: string, type = "text") {
  const value = data.person[key] || "";
  if (data.readonly || !data.localIdentity) return type === "date" ? displayDate(value) || "—" : escape(value) || "—";
  const limit = key === "affiliation" ? 150 : 100;
  return `<input type="${type}" aria-label="${label}" name="${key}" value="${escape(value)}" maxlength="${limit}">`;
}

function sheetDates(data: LeaveSheetData) {
  if (data.readonly) {
    const range = [data.start, data.end === data.start ? "" : data.end].filter(Boolean).map(displayLeaveDate).join(" ~ ");
    // When saved time segments differ, show each one with its date, including split shifts.
    const rows = data.allocations ?? [];
    const first = rows[0];
    const uniform = first && rows.every((row, index) => row.category === first.category &&
      row.startTime === first.startTime && row.endTime === first.endTime &&
      (index === 0 || Date.parse(row.date) - Date.parse(rows[index - 1].date) === 86_400_000));
    const coversRange = first && first.date === data.start && rows.at(-1)?.date === data.end;
    const timeRange = (row: LeaveAllocation) => row.startTime && row.endTime ? `${escape(row.startTime)} ~ ${escape(row.endTime)}` : "시각 미기재";
    const category = (row: LeaveAllocation) => (data.categories?.length ?? 0) > 1 && row.category ? `　${categoryLabel(row.category)}` : "";
    if (uniform && coversRange) return `${range}　${timeRange(first)}${category(first)}`;
    return rows.length ? rows.map(row => `${displayLeaveDate(row.date)}　${timeRange(row)}${category(row)}`).join("<br>") : range;
  }
  const expanded = data.rangeExpanded ?? (!!data.end && data.start !== data.end);
  const hours = (first: number, last: number, selected: string) => Array.from({ length: last - first + 1 }, (_, index) => {
    const hour = first + index, value = `${String(hour).padStart(2, "0")}:00`;
    return `<option value="${value}"${value === selected ? " selected" : ""}>${hour}시</option>`;
  }).join("");
  return `<div class="leave-sheet-range">
    <div class="leave-sheet-dates">
      <label><span data-sheet-start-label>${expanded ? "시작 날짜" : "날짜"}</span>${dateInput("start", expanded ? "시작 날짜" : "날짜", data.start, "leave-sheet-start")}</label>
      <span data-sheet-weekday="start" aria-live="polite">${leaveSheetWeekday(data.start) ? `(${leaveSheetWeekday(data.start)})` : ""}</span>
      <div class="leave-sheet-end-date"${expanded ? "" : " hidden"}>
        <span aria-hidden="true">~</span>
        <label>종료 날짜${dateInput("end", "종료 날짜", data.end || data.start, "leave-sheet-end", data.start || "1900-01-01")}</label>
        <span data-sheet-weekday="end" aria-live="polite">${leaveSheetWeekday(data.end || data.start) ? `(${leaveSheetWeekday(data.end || data.start)})` : ""}</span>
      </div>
      <button type="button" id="leave-sheet-toggle-range" data-leave-action="toggle-sheet-range" aria-expanded="${expanded}">${expanded ? "하루만 사용" : "＋ 날짜 추가"}</button>
    </div>
    <div class="leave-sheet-times"${data.start ? "" : " hidden"}>
      <label>시작 시간<select id="leave-sheet-start-time" name="sheetStartTime" aria-label="시작 시간">${hours(9, 16, data.startTime || "09:00")}</select></label>
      <span aria-hidden="true">~</span>
      <label>종료 시간<select id="leave-sheet-end-time" name="sheetEndTime" aria-label="종료 시간">${hours(10, 17, data.endTime || "17:00")}</select></label>
    </div>
    <div data-sheet-allocation-categories>${renderLeaveSheetAllocationCategories(data.allocations ?? [], data.categories ?? [data.category])}</div>
  </div>`;
}

const stages = [["author", "신청자"], ["vice", "부원장"], ["director", "교육원장"]] as const;

function sheetHeader(data: LeaveSheetData) {
  return `<header class="leave-sheet-header"><h2>연차 사용 신청서</h2>
    <table class="leave-sheet-signoff" aria-label="서명란"><tbody><tr>
      <th rowspan="2" class="leave-sheet-seal">결<br>재</th>
      ${stages.map(([,label]) => `<th scope="col">${label}</th>`).join("")}</tr>
      <tr>${stages.map(([stage,label]) => `<td aria-label="${label} 서명란"${stage === "author" ? ' data-sheet-applicant-signature' : ""}>${stage === "author" ? escape(data.approvals?.author?.displayName || data.person.displayName) || "—" : ""}</td>`).join("")}</tr></tbody></table></header>`;
}

function approvalHistory(approval?: LeaveApproval) {
  if (!approval) return "";
  const records = stages.flatMap(([key, label]) => {
    const record = approval[key];
    if (!record) return [];
    const at = new Date(record.at);
    const timestamp = Number.isNaN(at.getTime()) ? record.at : at.toLocaleString("ko-KR", { timeZone: "Asia/Seoul" });
    return [`<tr data-approval-stage="${key}"><th scope="row">${label}</th><td>${escape(record.displayName)}</td>
      <td><time datetime="${escape(record.at)}">${escape(timestamp)}</time></td><td>${escape(record.note)}</td></tr>`];
  });
  return records.length ? `<section class="leave-sheet-history"><h3>전자결재 기록</h3><table>
    <thead><tr><th scope="col">단계</th><th scope="col">처리자</th><th scope="col">처리 일시</th><th scope="col">의견</th></tr></thead>
    <tbody>${records.join("")}</tbody></table></section>` : "";
}

export function renderLeaveApplicationSheet(data: LeaveSheetData): string {
  const selected = data.categories ?? [data.category];
  const typeChoices = leaveSheetChoices.map(([value, label]) => data.readonly
    ? `<span>${selected.includes(value) ? "☑" : "☐"} ${label}</span>`
    : `<label><input type="checkbox" name="sheetCategory" value="${value}"${selected.includes(value) ? " checked" : ""}>${label}</label>`
  ).join("");
  const requestDays = data.readonly ? escape(data.days) : `<input type="number" name="requestedDays" aria-label="신청일수" min="0.125" step="0.125" title="날짜와 시간으로 자동 계산하며 직접 수정할 수 있습니다. 비우면 자동 계산합니다." value="${escape(data.days)}">`;
  return `<article class="leave-sheet" data-leave-sheet aria-label="연차 사용 신청서 기본 서식">
    <div class="leave-sheet-body">${sheetHeader(data)}
    <table class="leave-sheet-main"><colgroup><col><col><col><col><col><col></colgroup><tbody>
      <tr><th>소속</th><td>${field(data, "affiliation", "소속")}</td><th>직위</th><td>${field(data, "jobTitle", "직위")}</td><th>성명</th><td>${field(data, "displayName", "성명")}</td></tr>
      <tr><th>입사일</th><td>${field(data, "hiredOn", "입사일", "date")}</td><th>총 연차</th><td id="leave-sheet-total">${unitsText(data.totalUnits, "일")}</td><th>잔여 연차</th><td id="leave-sheet-remaining" title="이번 신청 반영 후 잔여 연차">${unitsText(data.remainingUnits, "일")}</td></tr>
      <tr><th scope="row">연차구분</th><td colspan="5"><div class="leave-sheet-choices" role="group" aria-label="연차구분">${typeChoices}</div></td></tr>
      <tr><th scope="row">연차일시</th><td colspan="5">${sheetDates(data)}</td></tr>
      <tr><th scope="row">신청일수</th><td colspan="5">${requestDays} 일<div data-sheet-date-error role="alert" class="leave-sheet-error"></div></td></tr>
      <tr><th scope="row">연차사유</th><td colspan="5" class="leave-sheet-reason">${data.readonly ? escape(data.reason) : `<textarea name="reason" aria-label="연차·복무 사유" maxlength="1000" rows="2" required>${escape(data.reason)}</textarea>`}</td></tr>
    </tbody></table>
    <div id="leave-sheet-months">${renderLeaveSheetMonths(data.months, data.monthNote)}</div>
    <table class="leave-sheet-contact"><tbody><tr><th scope="row">긴급 연락처<br><small>(본인 휴대폰)</small></th>
      <td>${data.readonly ? escape(data.contact) : `<input name="contact" aria-label="긴급 연락처 (이번 신청)" type="tel" maxlength="100" value="${escape(data.contact)}">`}</td></tr></tbody></table>
    <footer class="leave-sheet-footer"><p>위와 같이 연차를 신청합니다.</p>
      <div class="leave-sheet-written">${data.readonly ? displayDate(data.appliedOn) : dateInput("appliedOn", "작성일자", data.appliedOn, "", "1900-01-01", true)}</div>
      <strong>화순장애인평생교육원장 귀하</strong></footer>
    </div>${approvalHistory(data.approvals)}
  </article>`;
}

export function renderLeaveSheetPrint(data: LeaveSheetData) {
  return `<!doctype html><html lang="ko"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
    <title>연차 사용 신청서</title><style>${sheetStyles}</style></head><body class="leave-sheet-print">
    ${renderLeaveApplicationSheet({ ...data, readonly: true })}</body></html>`;
}
