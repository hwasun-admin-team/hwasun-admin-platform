import { seoulToday } from "./directory-presentation";
import type { JournalSnapshot } from "./journal-model";
import { byArea, defaults, journalReportRows, journalReportStats, undated,
  type Group, type Measure, type ReportFilters, type Totals } from "./journal-report-data";
import { escapeText as esc } from "./practical-workspace";
import "./journal-report.css";

type Stats = ReturnType<typeof journalReportStats>;
const measures = { count: "수업 회차", minutes: "수업 시간", attendance: "출석 연인원" };
const groups = { area: "교육 분야", month: "수업 월", day: "요일", course: "프로그램" };
const units = { count: "회", minutes: "분", attendance: "명" };
const basisLabels = { filed: "제출분 전체", approved: "최종 승인분", planned: "계획 회차" };
const defaultTitle = "교육 프로그램 운영 보고서";
const palette = ["#08715f", "#398bc3", "#d78d29", "#8a69b5", "#4e9061", "#cb6451", "#647d88"];
const fmt = (n: number) => n.toLocaleString("ko-KR");
const percent = (n: number, total: number) => total ? (n * 100 / total).toFixed(1) + "%" : "—";
const minutes = (s: Totals) => s.timed ? [s.minutes >= 60 ? fmt(Math.floor(s.minutes / 60)) + "시간" : "",
  s.minutes % 60 ? s.minutes % 60 + "분" : ""].filter(Boolean).join(" ") : "—";
const monthLabel = (key: string) => key === undated ? key : key.slice(0, 4) + "년 " + Number(key.slice(-2)) + "월";
const metric = (s: Totals, key: Measure) =>
  key === "attendance" && !s.registers || key === "minutes" && !s.timed ? "—" : fmt(s[key]) + units[key];

function metrics(s: Totals, f: ReportFilters, attendance: boolean) {
  const card = (name: string, value: string, note: string) =>
    `<div><span>${name}</span><strong>${value}</strong><small>${note}</small></div>`;
  const planned = f.basis === "planned";
  return `<div class="jr-metrics">
    ${card(planned ? "계획된 수업" : f.basis === "filed" ? "제출된 일지" : "최종 승인 일지", fmt(s.count) + "회",
      planned ? "학기 계획·지정일 기준" : "직원 대리 제출 " + fmt(s.staff) + "회 포함")}
    ${card("교육 프로그램", fmt(s.included) + "개", "전체 편성 " + fmt(s.courses) + "개 중")}
    ${card("시간표 기준 수업 시간", minutes(s), "시각 확인 " + fmt(s.timed) + " / " + fmt(s.count) + "회")}
    ${attendance ? card("출석 연인원", metric(s, "attendance"), "확정 출석부 " + fmt(s.registers) + "건 기준") : ""}
  </div>`;
}

function progress(s: Totals) {
  const statuses = [
    ["승인 완료", s.approved, "#086957"], ["검토 완료", s.reviewed, "#339580"],
    ["검토 대기", s.submitted, "#398bc3"], ["보완 요청", s.returned, "#cb6451"], ["미제출", s.missing, "#d6a448"],
  ] as const;
  return `<section class="jr-progress">
    <div class="jr-line"><h3>일지 제출률 <strong>${percent(s.sent, s.due)}</strong></h3>
      <span>대상 ${fmt(s.due)}회 중 ${fmt(s.sent)}회 제출</span></div>
    <div class="jr-stack" aria-hidden="true">${statuses.map(([, value, color]) => value ?
      `<i style="width:${value * 100 / s.due}%;background:${color}"></i>` : "").join("")}</div>
    <div class="jr-legend">${statuses.map(([name, value, color]) =>
      `<span><i style="background:${color}"></i>${name} <b>${fmt(value)}</b></span>`).join("")}</div>
    <p>계획 ${fmt(s.planned)}회 · 수업 예정 ${fmt(s.future)}회 · 일정 미정 ${fmt(s.undated)}회${s.unplanned ? " · 계획 미등록 "+fmt(s.unplanned)+"과목" : ""} · 작성 중 ${fmt(s.drafts)}회는 미제출에 포함</p>
  </section>`;
}

function distribution(stats: Stats, key: Measure) {
  const all = stats.totals[key];
  const rows = stats.areas.filter(row => row.totals[key]).sort((a, b) => b.totals[key] - a.totals[key]);
  const parts = rows.map(row => ({ label: row.label, value: row.totals[key] }));
  if (parts.length > palette.length) {
    const rest = parts.splice(palette.length - 1);
    parts.push({ label: "그 외 " + fmt(rest.length) + "개 분야", value: rest.reduce((a, b) => a + b.value, 0) });
  }
  let offset = 0;
  const segments = parts.map(({ value }, i) => {
    const size = 100 * value / all;
    const segment = `<circle cx="60" cy="60" r="48" pathLength="100" stroke="${palette[i]}"
      stroke-dasharray="${size} ${100 - size}" stroke-dashoffset="${-offset}"/>`;
    offset += size;
    return segment;
  }).join("");
  return `<section class="jr-graphic"><h3>분야별 교육 비중</h3>
    ${all ? `<div class="jr-ring-layout">
      <div class="jr-ring" aria-hidden="true"><svg viewBox="0 0 120 120" fill="none" stroke-width="19">${segments}</svg>
      <b>${fmt(rows.length)}개 분야</b></div>
      <ul>${parts.map(({ label, value }, i) => `<li><span><i style="background:${palette[i]}"></i>${esc(label)}</span>
        <strong>${fmt(value)}${units[key]}</strong><span>${percent(value, all)}</span></li>`).join("")}</ul>
    </div>` : `<p class="jr-blank">비중을 계산할 ${measures[key]} 자료가 없습니다.</p>`}
  </section>`;
}

function timeline(stats: Stats, key: Measure) {
  const dated = stats.months.filter(row => row.label !== undated);
  const peak = Math.max(...dated.map(row => row.totals[key]), 1);
  const omitted = stats.months.find(row => row.label === undated);
  return `<section class="jr-graphic"><h3>월별 ${measures[key]}</h3>
    ${dated.length ? `<ol class="jr-months">${dated.map(({ label, totals }) =>
      `<li><span>${esc(monthLabel(label))}</span><span class="jr-track" aria-hidden="true"><i style="width:${100 * totals[key] / peak}%"></i></span>
      <b>${metric(totals, key)}</b></li>`).join("")}</ol>` : '<p class="jr-blank">수업일이 확인된 회차가 없습니다.</p>'}
    ${omitted?.totals.count ? `<small>월별 집계에서 날짜 미정 ${fmt(omitted.totals.count)}회 제외</small>` : ""}
  </section>`;
}

function detailTable(stats: Stats, group: Group, attendance: boolean) {
  const columns = ["편성", "계획", "제출 대상", "제출", "승인", "제출률", "수업 시간", ...(attendance ? ["출석 연인원"] : [])];
  function row(label: string, s: Totals) {
    const cells = [fmt(s.courses), fmt(s.planned), fmt(s.due), fmt(s.sent), fmt(s.approved), percent(s.sent, s.due), minutes(s)];
    if (attendance) cells.push(metric(s, "attendance"));
    return `<tr><th scope="row">${esc(label)}</th>${cells.map((text, i) => `<td data-label="${columns[i]}">${text}</td>`).join("")}</tr>`;
  }
  return `<section class="jr-detail"><h3>${groups[group]}별 집계</h3>
    <table aria-label="${groups[group]}별 교육 통계">
      <thead><tr><th scope="col">${groups[group]}</th>${columns.map(c => `<th scope="col">${c}</th>`).join("")}</tr></thead>
      <tbody>${stats.details.map(({ label, totals }) => row(group === "month" ? monthLabel(label) : label, totals)).join("")}
        ${row("전체", stats.totals)}</tbody>
    </table>
    <small>편성은 중복 없이 세고, 시간은 선택한 집계 대상의 시간표를 기준으로 계산합니다.${attendance ? " 출석은 확정된 과목별 출석부를 수업일마다 한 번씩 합산합니다." : ""}</small>
  </section>`;
}

function summary(stats: Stats, f: ReportFilters, attendance: boolean) {
  if (!stats.totals.records) return '<p class="jr-blank">선택한 조건에 해당하는 회차가 없습니다. 조회 조건을 바꾸거나 초기화하세요.</p>';
  return `<div class="jr-overline"><b>${basisLabels[f.basis]} 기준</b><span>도표 단위 · ${measures[f.measure]}</span></div>
    ${metrics(stats.totals, f, attendance)}
    <div class="jr-charts">${distribution(stats, f.measure)}${timeline(stats, f.measure)}</div>
    ${progress(stats.totals)}
    ${detailTable(stats, f.group, attendance)}
    <p class="jr-definition">정규 일지만 집계합니다. 특강·활동 일지는 중복 방지를 위해 제외합니다. 계획은 학기 계획 또는 지정된 수업일 기준입니다. 제출률은 검토 대기·검토 완료·승인 완료를 합한 제출 건수를 제출 대상 회차로 나눕니다. 수업 예정·일정 미정은 대상에서 제외하고 보완 요청은 재제출 전까지 미제출과 별도로 셉니다. 일지를 작성한 회차는 계획이 바뀌어도 포함합니다.</p>`;
}

function select(key: keyof ReportFilters, label: string, value: string, entries: [string, string][]) {
  return `<label>${label}<select data-jr-filter="${key}">${entries.map(([v, title]) =>
    `<option value="${esc(v)}"${value === v ? " selected" : ""}>${esc(title)}</option>`).join("")}</select></label>`;
}

export class JournalReport {
  private scope = "";
  private filters = defaults();
  private title = defaultTitle;
  private observation = "";
  private panel?: HTMLElement;
  private output?: HTMLElement;

  private closePrint = () => {
    this.output?.remove();
    this.output = undefined;
    window.removeEventListener("afterprint", this.closePrint);
  };

  reset() {
    if (this.output) this.closePrint();
    this.panel?.querySelector(".journal-report")?.remove();
    this.panel = undefined;
    this.scope = "";
    this.filters = defaults();
    this.title = defaultTitle;
    this.observation = "";
  }

  render(panel: HTMLElement, data: JournalSnapshot) {
    if (!(data.canManage || data.overviewOnly) || !data.actorId || !data.projectId) {
      this.reset();
      panel.replaceChildren();
      return;
    }
    const scope = JSON.stringify([data.projectId, data.actorId, !!data.overviewOnly]);
    if (scope !== this.scope) this.reset();
    this.scope = scope;
    this.panel = panel;
    const today = seoulToday();
    const rows = journalReportRows(data, today);
    const attendance = this.filters.basis !== "planned" && rows.some(row => row.attendance !== null);
    const terms = [...new Set(rows.map(r => r.term))].sort().reverse();
    const areas = [...new Set(rows.map(r => r.area))].sort(byArea);
    const months = [...new Set(rows.map(r => r.month))].sort();
    const f = this.filters;
    if (!attendance && f.measure === "attendance") f.measure = "count";
    const stats = journalReportStats(rows, f);
    const body = summary(stats, f, attendance);
    const options = (values: string[], current: string, label: string, format = (value: string) => value): [string, string][] =>
      [["", label], ...(current && !values.includes(current) ? [current, ...values] : values)
        .map((v): [string, string] => [v, format(v)])];
    panel.innerHTML = `<section class="journal-report" aria-label="교육 통계">
      <div class="jr-header"><div><h2>교육 통계</h2><small>교육일지 제출 현황 · ${today} 기준</small></div>
        <button class="jw-primary" type="button" data-jr-print${stats.totals.records ? "" : " disabled"}>
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" width="20" height="20" aria-hidden="true">
            <path d="M6 8V3h12v5M6 17H3V8h18v9h-3M6 13h12v8H6zM16 11h2"/></svg>A4 인쇄·PDF 저장</button></div>
      <div class="jr-filters">
        ${select("term", "학기", f.term, options(terms, f.term, "전체 학기"))}
        ${select("month", "수업 월", f.month, options(months, f.month, "전체 기간", monthLabel))}
        ${select("area", "교육 분야", f.area, options(areas, f.area, "전체 분야"))}
        ${select("basis", "집계 대상", f.basis, Object.entries(basisLabels))}
        ${select("measure", "도표 단위", f.measure, Object.entries(measures).filter(([k]) => attendance || k !== "attendance"))}
        ${select("group", "표 구분", f.group, Object.entries(groups))}
        <button type="button" data-jr-clear>조건 초기화</button>
      </div>
      <span class="jr-feedback" role="status" aria-live="polite"></span>
      <div class="jr-body">${body}</div>
      <section class="jr-draft">
        <div class="jr-line"><h3>보고서 작성</h3><small>입력 내용은 이 화면에서만 유지됩니다.</small></div>
        <label>보고서 제목<input type="text" data-jr-title maxlength="100" autocomplete="off" placeholder="${defaultTitle}"></label>
        <label>분석 의견<textarea data-jr-note rows="4" maxlength="1500" placeholder="두드러진 변화와 다음 학기에 반영할 사항을 적어 주세요."></textarea></label>
        <button class="jw-primary" type="button" data-jr-print${stats.totals.records ? "" : " disabled"}>보고서 인쇄</button>
        <p data-jr-error role="alert"></p>
      </section>
    </section>`;
    const title = panel.querySelector<HTMLInputElement>("[data-jr-title]")!;
    const note = panel.querySelector<HTMLTextAreaElement>("[data-jr-note]")!;
    title.value = this.title;
    note.value = this.observation;
    title.oninput = () => { this.title = title.value; };
    note.oninput = () => { this.observation = note.value; };
    const update = (selector: string) => {
      this.render(panel, data);
      panel.querySelector<HTMLElement>(selector)?.focus({ preventScroll: true });
    };
    panel.querySelectorAll<HTMLSelectElement>("[data-jr-filter]").forEach(control => {
      control.onchange = () => {
        const key = control.dataset.jrFilter!;
        this.filters = { ...f, [key]: control.value };
        update(`[data-jr-filter="${key}"]`);
      };
    });
    panel.querySelector<HTMLButtonElement>("[data-jr-clear]")!.onclick = () => {
      this.filters = defaults();
      update("[data-jr-clear]");
    };
    panel.querySelector<HTMLElement>(".jr-feedback")!.textContent =
      `${basisLabels[f.basis]} ${fmt(stats.totals.count)}회, 제출 대상 ${fmt(stats.totals.due)}회`;
    panel.querySelectorAll<HTMLButtonElement>("[data-jr-print]").forEach(button => {
      button.onclick = () => {
        if (this.scope !== scope || !button.isConnected || !stats.totals.records) return;
        this.closePrint();
        const print = document.createElement("article");
        print.className = "jr-printout";
        print.setAttribute("lang", "ko");
        const filters = [f.term || "전체 학기", f.month ? monthLabel(f.month) : "전체 기간", f.area || "전체 분야"];
        print.innerHTML = `<div class="jr-printhead"><div>화순장애인평생교육원 · 교육일지 <span>${today} 기준</span></div>
          <h1>${esc(this.title.trim() || defaultTitle)}</h1><p>${esc(filters.join("　/　"))}</p></div>
          ${body}${this.observation.trim() ? `<section class="jr-comments"><h3>분석 의견</h3><p>${esc(this.observation.trim())}</p></section>` : ""}`;
        this.output = print;
        document.body.append(print);
        window.addEventListener("afterprint", this.closePrint, { once: true });
        try { window.print(); } catch {
          this.closePrint();
          panel.querySelector<HTMLElement>("[data-jr-error]")!.textContent = "인쇄 창을 열 수 없습니다. 브라우저에서 인쇄를 허용한 뒤 다시 시도하세요.";
        }
      };
    });
  }
}
