import {
  formatInstructorPhone,
  withholdingNote,
  type IncomeType,
} from "./instructor-payment-model";
import type { PeopleSnapshot } from "./people-types";
import type { OpsProgram, OpsSnapshot } from "./operations-types";
import { timetablePeriodLabels } from "./operations-timetable";
import {
  paymentLines,
  paymentTotals,
  type Contract,
  type Session,
  type VaultRecord,
} from "./instructor-payment-model";
import {
  educationProgramTitle,
  compareEducationPrograms,
} from "./education-order";
import { specialProgram } from "./curriculum-presentation";
const esc = (v: unknown) =>
  String(v ?? "").replace(
    /[&<>"']/g,
    (c) =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[
        c
      ]!,
  );
const mask = (v: string) =>
  v
    ? v.slice(0, Math.min(3, v.length)) +
      " •••• " +
      (v.length > 6 ? v.slice(-3) : "")
    : "미등록";
const won = (n: number) => n.toLocaleString("ko-KR");
const scheduleMinutes = (time: string) => Number(time.slice(0, 2)) * 60 + Number(time.slice(3, 5));
const hours = (minutes: number) => `${Math.floor(minutes / 60)}시간${minutes % 60 ? ` ${minutes % 60}분` : ""}`;
const ledgerDate = (date?: string) => date ? date.slice(5).replace("-", ".") : "—";
const weekdayNames = ["", "월", "화", "수", "목", "금", "토", "일"];

function rosterSchedule(program: OpsProgram, sessions: Session[]) {
  const planned = program.scheduleMode === "specific_dates" ? [...new Set(program.sessionDates)].sort() : [];
  const attended = sessions.filter(session => session.confirmed).sort((a, b) => a.date.localeCompare(b.date));
  const duration = scheduleMinutes(program.endTime) - scheduleMinutes(program.startTime);
  return {
    planned: planned.length ? `${planned.length}회` : "—",
    plannedHours: planned.length && duration > 0 ? hours(planned.length * duration) : "—",
    actual: attended.length ? `${attended.length}회` : "—",
    actualHours: attended.length ? hours(attended.reduce((total, session) => total + session.minutes, 0)) : "—",
    first: ledgerDate(planned[0]), last: ledgerDate(planned.at(-1)),
    seventh: ledgerDate(attended[6]?.date), fourteenth: ledgerDate(attended[13]?.date),
  };
}
export function instructorLedgerView(
  mode: string,
  people: PeopleSnapshot | null,
  ops: OpsSnapshot | null,
  records: VaultRecord[],
  year: number,
  semester: number,
  selectedProgramId = "",
  previewIncomeType?: IncomeType,
): string {
  const programs = (ops?.programs || [])
    .filter(
      (p) =>
        p.data.academicYear === year &&
        p.data.semester === semester &&
        p.data.active &&
        people?.assignments.some(
          (a) =>
            a.programId === p.id &&
            a.instructorId &&
            people.people.some(
              (t) =>
                t.id === a.instructorId &&
                t.kind === "instructor" &&
                t.data.engagementType === "external",
            ),
        ),
    )
    .sort(compareEducationPrograms);
  const rows = programs.flatMap((program) => {
    const links =
      people?.assignments.filter(
        (a) =>
          a.programId === program.id &&
          a.instructorId &&
          people.people.some(
            (t) =>
              t.id === a.instructorId && t.data.engagementType === "external",
          ),
      ) || [];
    return (links.length ? links : [null]).map((link) => {
      const person = people?.people.find(
        (p) => p.id === link?.instructorId && p.kind === "instructor",
      );
      const own = records.filter(
        (r) =>
          r.instructor_id === person?.id &&
          r.data.year === year &&
          r.data.semester === semester,
      );
      const contract = own.find(
        (r) =>
          r.kind === "contract" &&
          (r.data as Contract).programIds.includes(program.id),
      )?.data as Contract | undefined;
      const sessions = own.filter(
        (r) =>
          r.kind === "session" && (r.data as Session).programId === program.id,
      );
      let lines: ReturnType<typeof paymentLines> = [];
      let warning = "출강·계약 연결 전";
      if (contract && sessions.length) {
        try {
          lines = paymentLines(
            mode === "form" && previewIncomeType
              ? {
                  ...contract,
                  incomeType: previewIncomeType,
                  taxMode: "automatic",
                }
              : contract,
            sessions.map((r) => r.data as Session),
            sessions.map((r) => r.id),
          );
          warning = "산출 초안 · 지급기간 검토 필요";
        } catch (e) {
          warning = e instanceof Error ? e.message : "확인 필요";
        }
      }
      return { program, person, contract, lines, warning, sessions };
    });
  });
  const blank =
    '<tr><td colspan="15">강사·수업 원장 연결 후 실제 과목과 담당 강사를 표시합니다. 가상 강사나 지급액은 만들지 않습니다.</td></tr>';
  const unknown =
    people?.people.filter(
      (p) =>
        p.kind === "instructor" &&
        p.data.engagementType !== "external" &&
        p.data.engagementType !== "internal",
    ).length || 0;
  const heading = `<p class="il-classification">내부강사 과목은 지급 대상에서 제외합니다.${unknown ? ` 강사 구분 미확인 ${unknown}명도 자동 지급에서 제외합니다. <button type="button" data-go="강사·계약">강사 구분 확인</button>` : ""}</p><div class="il-title"><h2>${year}년 ${semester}학기 ${mode === "ledger" ? "외부강사현황 관리대장" : mode === "payledger" ? "강사비 전체 지급대장" : "과목별 A4 서식"}</h2><span>${programs.length}과목 조회 · 외부 확인 과목만 표시</span></div>`;
  if (mode === "form") {
    const row = rows.find((r) => r.program.id === selectedProgramId) || rows[0],
      p = row?.person,
      c = row?.contract,
      lines = row?.lines || [],
      t = lines.length ? paymentTotals(lines) : null;
    return (
      heading +
      `<button type="button" id="il-batch-output">전체 과목 A4 일괄 출력 준비</button><label>미리볼 과목<select id="il-program">${programs.map((p) => `<option value="${p.id}" ${p.id === row?.program.id ? "selected" : ""}>${esc(educationProgramTitle(p.data.title))}</option>`).join("")}</select></label><label>공제 유형 미리보기<select id="il-income-type"><option value="business" ${(previewIncomeType || c?.incomeType || "business") === "business" ? "selected" : ""}>사업소득 3.3% (기본)</option><option value="other" ${(previewIncomeType || c?.incomeType) === "other" ? "selected" : ""}>기타소득 8.8%</option></select></label><p>한 과목당 지급내역서와 강의확인서가 같은 A4 한 장에 들어갑니다. 아래는 첫 조회 과목의 서식 미리보기이며 실제 지급 차수 확정본과 구분합니다.</p><div class="il-a4-scroll"><article class="il-a4"><header><small>[${year}-${semester}학기] 화순장애인평생교육원 · 외부강사용</small><div class="il-document-heading"><h2>강사비 지급내역서</h2><table class="il-approval" aria-label="결재란"><thead><tr><th rowspan="2">결재</th><th>부원장</th><th>교육원장</th></tr><tr><td></td><td></td></tr></thead></table></div><p>프로그램: ${esc(row ? educationProgramTitle(row.program.data.title) : "과목 연결 전")}　강사: ${esc(p?.data.name || "강사 연결 전")}</p></header><table><thead><tr><th>일자·시간</th><th>회차</th><th>계(A)</th><th>최초분</th><th>초과분</th><th>공제(B)</th><th>소득세</th><th>지방세</th><th>실지급액</th></tr></thead><tbody><tr class="il-total"><th>합계</th><td>${lines.length || "—"}</td><td>${t ? won(t.gross) : "—"}</td><td>${lines.length ? won(lines.reduce((a, l) => a + l.first, 0)) : "—"}</td><td>${lines.length ? won(lines.reduce((a, l) => a + l.extra, 0)) : "—"}</td><td>${t ? won(t.tax) : "—"}</td><td>${lines.length ? won(lines.reduce((a, l) => a + l.incomeTax, 0)) : "—"}</td><td>${lines.length ? won(lines.reduce((a, l) => a + l.localTax, 0)) : "—"}</td><td>${t ? won(t.net) : "—"}</td></tr>${Array.from(
        { length: 10 },
        (_, i) => {
          const l = lines[i];
          return `<tr><td>${l ? l.date + " / " + l.minutes + "분" : "&nbsp;"}</td><td>${l ? i + 1 : ""}</td><td>${l ? won(l.gross) : ""}</td><td>${l ? won(l.first) : ""}</td><td>${l ? won(l.extra) : ""}</td><td>${l ? won(l.incomeTax + l.localTax) : ""}</td><td>${l ? won(l.incomeTax) : ""}</td><td>${l ? won(l.localTax) : ""}</td><td>${l ? won(l.net) : ""}</td></tr>`;
        },
      ).join(
        "",
      )}</tbody></table><section class="il-confirm"><h2>강 의 확 인 서</h2><dl><dt>사업명</dt><dd>사업 원장 연결 후 표시</dd><dt>일시</dt><dd>${lines.length ? lines[0].date + " ~ " + lines.at(-1)!.date + " (총 " + t!.minutes + "분)" : "지급 대상 기간·인정시간 확인 후 표시"}</dd><dt>장소</dt><dd>${esc(row?.program.data.room || "장소 연결 전")}</dd><dt>프로그램명</dt><dd>${esc(row ? educationProgramTitle(row.program.data.title) : "과목 연결 전")}</dd><dt>강사</dt><dd>${esc(p?.data.name || "강사 연결 전")}</dd><dt>생년월일</dt><dd>${esc(p?.data.birthDate || "미입력")}</dd><dt>연락처</dt><dd>${esc(formatInstructorPhone(p?.data.phone || "미입력"))}</dd><dt>강사비</dt><dd>${t ? won(t.gross) + "원" : "확인 전"}</dd><dt>입금계좌</dt><dd>${esc(c ? c.bank + " " + mask(c.account) + " (" + c.holder + ")" : "계좌 확인 전")}</dd></dl><p>위 내역과 같이 강의하였음을 확인합니다.</p><p class="il-sign">확인일: ______________　강사: ${esc(p?.data.name || "____________")}　(서명 또는 인)</p><p class="il-tax-note">${esc(withholdingNote(previewIncomeType || c?.incomeType || "business", !previewIncomeType && c?.taxMode === "manual"))}</p><h3>화순장애인평생교육원</h3></section></article></div>`
    );
  }
  if (mode === "ledger")
    return (
      heading +
      `<p>계획 횟수와 수업시간은 날짜가 등록된 시간표에서, 실제 횟수와 인정시간은 확인된 출강 기록에서 가져옵니다. 계좌번호는 끝 네 자리만 표시합니다.</p>
      <div class="il-scroll" tabindex="0" aria-label="과목별 외부강사현황과 지급계좌">
        <table class="il-ledger il-roster"><thead><tr><th>연번</th><th>강의명</th><th>강사·구분</th><th>휴대폰</th><th>강의요일·교시·시간</th><th>계획 횟수·시간</th><th>실제 횟수·인정시간</th><th>기간·진행</th><th>지급은행·계좌번호</th><th>관리</th></tr></thead>
        <tbody>${rows.map(({ program, person, contract, sessions }, index) => {
          const data = program.data;
          const schedule = rosterSchedule(data, sessions.map(record => record.data as Session));
          const account = contract?.account.replace(/[^0-9]/g, "") ?? "";
          return `<tr><td>${index + 1}</td><th scope="row">${esc(educationProgramTitle(data.title))}</th>
            <td>${esc(person?.data.name || "담당 연결 전")}<small>외부</small></td><td>${esc(formatInstructorPhone(person?.data.phone || "미입력"))}</td>
            <td>${esc(weekdayNames[data.weekday] || "—")} · ${esc(timetablePeriodLabels(data) || "—")}<small>${esc(data.startTime)}–${esc(data.endTime)}</small></td>
            <td>${schedule.planned}<small>${schedule.plannedHours}</small></td><td>${schedule.actual}<small>${schedule.actualHours}</small></td>
            <td>${schedule.first}–${schedule.last}<small>7강 ${schedule.seventh} · 14강 ${schedule.fourteenth}</small>
              <details><summary>일정 상세</summary><p>결강일·보강계획: 대장 연계 전</p>${contract ? `<p>계약 기간: ${esc(contract.start)} ~ ${esc(contract.end)}</p>` : ""}</details></td>
            <td>${esc(contract?.bank || "미등록")}<small>${account.length > 4 ? `•••• ${esc(account.slice(-4))}` : account ? "등록 · 마스킹" : "계좌 미등록"}</small>${contract?.holder ? `<small>예금주 ${esc(contract.holder)}</small>` : ""}</td>
            <td>${person ? `<button type="button" data-il-edit="${esc(person.id)}">계약·계좌 입력</button>` : "강사 배정 필요"}
              ${person ? `<details><summary>추가 정보</summary><p>주민등록번호 ••••••-••••••• · 보호 연결 대기</p><p>주소 ${esc(person.data.address || "미입력")}</p><p>1·2차 지급일: 지급 원장 연결 전</p></details>` : ""}</td></tr>`;
        }).join("") || '<tr><td colspan="10">이 학기에 강사·수업 원장에서 확인된 외부강사 과목이 없습니다.</td></tr>'}</tbody></table></div>`
    );
  const totals = paymentTotals(rows.flatMap((r) => r.lines));
  return (
    heading +
    `<p>전체 과목의 산출 현황입니다. 차수별 확정·실제 지급과 구분하며, 지급 대상 기간과 차수는 ‘지급자료·출력’에서 검토합니다.</p><div class="il-scroll"><table class="il-ledger il-payments"><thead><tr><th>연번</th><th>프로그램명</th><th>강사명</th><th>강의횟수</th><th>강사비 계(A)</th><th>최초분 합계</th><th>초과분 합계</th><th>공제 계(B)</th><th>소득세</th><th>지방소득세</th><th>실지급액 A-B</th><th>은행명</th><th>계좌번호</th><th>예금주</th><th>상태</th></tr></thead><tbody>${
      rows
        .map((r, i) => {
          const l = r.lines,
            t = l.length ? paymentTotals(l) : null;
          return `<tr><td>${i + 1}</td><th>${esc(educationProgramTitle(r.program.data.title))}</th><td>${esc(r.person?.data.name || "담당 연결 전")}</td><td>${l.length || "—"}</td><td>${t ? won(t.gross) : "—"}</td><td>${l.length ? won(l.reduce((a, x) => a + x.first, 0)) : "—"}</td><td>${l.length ? won(l.reduce((a, x) => a + x.extra, 0)) : "—"}</td><td>${t ? won(t.tax) : "—"}</td><td>${l.length ? won(l.reduce((a, x) => a + x.incomeTax, 0)) : "—"}</td><td>${l.length ? won(l.reduce((a, x) => a + x.localTax, 0)) : "—"}</td><td>${t ? won(t.net) : "—"}</td><td>${esc(r.contract?.bank || "미등록")}</td><td>${esc(mask(r.contract?.account || ""))}</td><td>${esc(r.contract?.holder || "미등록")}</td><td>${esc(r.warning)}</td></tr>`;
        })
        .join("") || blank
    }</tbody><tfoot><tr><th colspan="4">산출된 항목 합계</th><td>${rows.some((r) => r.lines.length) ? won(totals.gross) : "—"}</td><td colspan="2"></td><td>${rows.some((r) => r.lines.length) ? won(totals.tax) : "—"}</td><td colspan="2"></td><td>${rows.some((r) => r.lines.length) ? won(totals.net) : "—"}</td><td colspan="4">미확정·미연결 항목 제외, 최종 지급합계 아님</td></tr></tfoot></table></div>`
  );
}

