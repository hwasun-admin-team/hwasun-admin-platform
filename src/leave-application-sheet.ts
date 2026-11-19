import type { LeaveAllocation, LeaveApproval, LeaveProfile } from "./leave-types";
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
const choices = [
  ["annual", "연차(1일)"], ["half", "반차(0.5일)"], ["quarter", "반반차(0.25일)"],
  ["hourly", "시차(0.125일)"], ["sick", "병가(진단서 제출)"], ["family", "경조휴가"], ["other", "기타"],
] as const;
const unitsText = (units: number | null, suffix = "") => units === null ? "—" : formatLeaveDays(units) + suffix;
export const formatLeaveSheetDate = (date: string) => date.replace(/^(\d{4})-(\d{2})-(\d{2})$/, "$1. $2. $3.");
const displayDate = (date: string) => escape(formatLeaveSheetDate(date));
const disabledUnless = (condition: boolean) => condition ? "" : " disabled";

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
    const range = [data.start, data.end === data.start ? "" : data.end].filter(Boolean).map(displayDate).join(" ~ ");
    // When saved time segments differ, show each one with its date, including split shifts.
    const rows = data.allocations ?? [];
    const first = rows[0];
    const uniform = first && rows.every((row, index) =>
      row.startTime === first.startTime && row.endTime === first.endTime &&
      (index === 0 || Date.parse(row.date) - Date.parse(rows[index - 1].date) === 86_400_000));
    const coversRange = first && first.date === data.start && rows.at(-1)?.date === data.end;
    const timeRange = (row: LeaveAllocation) => row.startTime && row.endTime ? `${escape(row.startTime)} ~ ${escape(row.endTime)}` : "시각 미기재";
    if (uniform && coversRange) return `${range}　${timeRange(first)}`;
    return rows.length ? rows.map(row => `${displayDate(row.date)}　${timeRange(row)}`).join("<br>") : range;
  }
  const expanded = data.rangeExpanded ?? (!!data.end && data.start !== data.end);
  const hours = (first: number, last: number, selected: string) => Array.from({ length: last - first + 1 }, (_, index) => {
    const hour = first + index, value = `${String(hour).padStart(2, "0")}:00`;
    return `<option value="${value}"${value === selected ? " selected" : ""}>${hour}시</option>`;
  }).join("");
  return `<div class="leave-sheet-range">
    <div class="leave-sheet-dates">
      <label><span data-sheet-start-label>${expanded ? "시작 날짜" : "날짜"}</span><input name="start" id="leave-sheet-start" type="date" min="1900-01-01" max="2200-12-31" value="${escape(data.start)}"></label>
      <div class="leave-sheet-end-date"${expanded ? "" : " hidden"}>
        <span aria-hidden="true">~</span>
        <label>종료 날짜<input name="end" id="leave-sheet-end" type="date" min="${escape(data.start || "1900-01-01")}" max="2200-12-31" value="${escape(data.end || data.start)}"></label>
      </div>
      <button type="button" id="leave-sheet-toggle-range" data-leave-action="toggle-sheet-range" aria-expanded="${expanded}">${expanded ? "하루만 사용" : "＋ 날짜 추가"}</button>
    </div>
    <div class="leave-sheet-times"${data.start ? "" : " hidden"}>
      <label>시작 시간<select id="leave-sheet-start-time" name="sheetStartTime" aria-label="시작 시간">${hours(9, 16, data.startTime || "09:00")}</select></label>
      <span aria-hidden="true">~</span>
      <label>종료 시간<select id="leave-sheet-end-time" name="sheetEndTime" aria-label="종료 시간">${hours(10, 17, data.endTime || "17:00")}</select></label>
    </div>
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
  const typeChoices = choices.map(([value, label]) => data.readonly
    ? `<span>${data.category === value ? "☑" : "☐"} ${label}</span>`
    : `<label><input type="radio" name="sheetCategory" value="${value}"${data.category === value ? " checked" : ""}>${label}</label>`
  ).join("");
  const requestDays = data.readonly ? escape(data.days) : `<input type="number" name="requestedDays" aria-label="신청일수" min="0.125" step="0.125" readonly title="선택한 날짜와 시간으로 자동 계산합니다." value="${escape(data.days)}">`;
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
      <div class="leave-sheet-written">${data.readonly ? displayDate(data.appliedOn) : `<input type="date" aria-label="작성일자" name="appliedOn" value="${escape(data.appliedOn)}" required>`}</div>
      <strong>화순장애인평생교육원장 귀하</strong></footer>
    </div>${approvalHistory(data.approvals)}
  </article>`;
}

export function renderLeaveSheetPrint(data: LeaveSheetData) {
  return `<!doctype html><html lang="ko"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
    <title>연차 사용 신청서</title><style>${sheetStyles}</style></head><body class="leave-sheet-print">
    ${renderLeaveApplicationSheet({ ...data, readonly: true })}</body></html>`;
}
