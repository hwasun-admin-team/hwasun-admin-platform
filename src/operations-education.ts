import { PreliminaryEnrollment, type PreliminaryLearner } from "./preliminary-enrollment";
import {plannedProgramSessions,programNotesWithoutPlan,withProgramSessionPlan} from "./program-session-plan";
import { educationSearchText } from "./education-order";
import { educationProgramTitle } from "./education-order";
import { compareEducationPrograms } from "./education-order";
import { EnrollmentDraft } from "./enrollment-draft";
import type { OpsCommand, OpsEnrollment, OpsEntityMap, OpsLearner, OpsProgram, OpsRecord, OpsSnapshot, OpsViewState, OpsWorkspacePort } from "./operations-types";
import { enrolledCount, parseOpsCommand, sourcePrograms } from "./operations-model";
import { providedProgramSource } from "./foundation-program-source";
import type { AccessPermissions } from "./account-access-types";
import { defaultClassCapacity, timetableRooms, weeklyTimetable } from "./operations-timetable";
import { spring2027Timetable } from "./timetable-2027-spring";
import { curriculumDashboard, specialProgram, programVenue, timeBand, type Engagement } from "./curriculum-presentation";
import "./operations-education.css";

export type EducationOperationsPage = "교육과정" | "교육생" | "수강배정" | "예비수강신청" | "시간표";
type EducationEntity = "program" | "learner" | "enrollment";
type Draft = { [K in EducationEntity]: { entity: K; id: string; expectedRevision: number; data: OpsEntityMap[K]; initial: string; requestId: string; submitted: string; comparison?: OpsRecord<K> } }[EducationEntity];
type DisplayProgram = { id: string; revision: number; data: OpsProgram; preview: boolean };
const escape = (value: unknown): string => String(value ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
const weekdays = ["", "월", "화", "수", "목", "금"];
const timetableControls = '<label>강의실별 공지<select id="oe-room"><option value="">전체 · B4</option><option>강의실 1</option><option>강의실 2</option><option>강의실 3</option></select></label><button type="button" id="oe-print-timetable">시간표 인쇄</button>';
const enrollmentLabels = { active: "배정", waitlisted: "대기", withdrawn: "철회" };
const clone = <T>(value: T): T => structuredClone(value);
const entityForPage = (page: EducationOperationsPage): EducationEntity => page === "교육생" ? "learner" : page === "수강배정" ? "enrollment" : "program";
const labelForEntity = { program: "프로그램", learner: "교육생", enrollment: "수강배정" };

/** One education editor over the shared server snapshot. It never persists personal drafts to browser storage. */
export class EducationOperationsWorkspace {
  private root: HTMLElement | null = null;
  private preliminary = new PreliminaryEnrollment();
  private enrollmentDraft = new EnrollmentDraft();
  private page: EducationOperationsPage = "교육과정";
  private drafts = new Map<string, Draft>();
  private selected: Partial<Record<EducationEntity, string>> = {};
  private generation = 0;
  private saving = false;
  private focusMemory: { id: string; name: string; start: number | null; end: number | null } | null = null;
  private notice = "";
  private search = "";
  private composingSearch = false;
  private searchTimer: ReturnType<typeof setTimeout> | null = null;
  private year = "2026";
  private semester = "2";
  private day = "";
  private room = "";
  private active = "all";
  private lastProject = "";
  constructor(private readonly port: OpsWorkspacePort, private readonly options?: { permissions?: () => AccessPermissions | null; canManagePlan?:()=>boolean; preliminaryLearners?: (projectId: string) => PreliminaryLearner[] | null; engagement?: () => ReadonlyMap<string, Engagement> | null }) {
    port.subscribe(() => {
      const state = port.state();
      if (state.snapshot && this.lastProject && state.snapshot.projectId !== this.lastProject) this.resetPrivate();
      if (state.snapshot) this.lastProject = state.snapshot.projectId;
      if (state.phase === "denied" || state.phase === "disconnected") {
        if (this.lastProject) this.resetPrivate();
        this.lastProject = "";
      }
      this.paint();
    });
  }
  get mounted(): boolean { return !!this.root?.isConnected; }
  get hasPendingWork(): boolean { return this.saving || [...this.drafts.values()].some(draft => JSON.stringify(draft.data) !== draft.initial || !!draft.submitted); }
  leave(): boolean {
    const { busy, pendingRequestId } = this.port.state();
    if (this.saving || (busy && pendingRequestId)) { this.notice = "저장 결과를 확인한 뒤 화면을 이동해 주세요."; this.paint(); return false; }
    this.root = null; this.focusMemory = null;
    return true;
  }
  clearPrivate() { this.resetPrivate(); this.lastProject = ""; this.paint(); }
  refreshPermissions() { this.paint(); }
  private resetPrivate() { this.preliminary.clear(); this.composingSearch=false;if(this.searchTimer)clearTimeout(this.searchTimer);this.searchTimer=null;this.generation++; this.drafts.clear(); this.selected = {}; this.saving = false; this.notice = ""; this.search = ""; this.focusMemory = null; }
  private get showingSpring2027(): boolean {
    if (this.page !== "시간표" || typeof location === "undefined") return false;
    const params = new URLSearchParams(location.search);
    return params.get("term") === "2027-1" && params.get("tool") !== "browser";
  }
  view(page: EducationOperationsPage): string {
    this.page = page;
    const label = this.showingSpring2027 ? "2027년 1학기 예정 시간표" : `${page} 공동 원장`;
    return `<section id="operations-education" class="operations-education" aria-label="${label}">${this.content()}</section>`;
  }
  mount(host: HTMLElement, page: EducationOperationsPage) { this.root = host; this.page = page; host.classList.add("operations-education"); this.paint(); }
  private verified(state = this.port.state()): state is OpsViewState & { snapshot: OpsSnapshot } { return state.phase === "ready" && !!state.snapshot; }
  private currentDraft(): Draft | undefined { const key = this.selected[entityForPage(this.page)]; return key ? this.drafts.get(key) : undefined; }
  private records<K extends EducationEntity>(entity: K): OpsRecord<K>[] {
    const snapshot = this.port.state().snapshot;
    return (snapshot ? entity === "program" ? snapshot.programs : entity === "learner" ? snapshot.learners : snapshot.enrollments : []) as OpsRecord<K>[];
  }
  private outcome(): string { return String((this.port.state() as OpsViewState & { mutationOutcome?: string }).mutationOutcome || ""); }
  private frozen(): boolean {
    const category = this.page === "교육생" ? "learners" : this.page === "수강배정" ? "enrollments" : "programs";
    return this.saving || this.port.state().busy || this.outcome() === "uncertain" || !!this.options?.permissions && !this.options.permissions()?.[category].write;
  }
  private programRows(): DisplayProgram[] {
    const state = this.port.state();
    return this.verified(state) ? state.snapshot.programs.map(row => ({ ...row, preview: false })) : sourcePrograms().map((data, index) => ({ id: data.sourceId || `source-${index}`, revision: 0, data, preview: true }));
  }
  private selectedPrograms(): DisplayProgram[] {
    const year = Number(this.year), semester = Number(this.semester), search = educationSearchText(this.search);
    return this.programRows().filter(row => (!this.year || row.data.academicYear === year) && (!this.semester || row.data.semester === semester)
      && (!this.day || row.data.weekday === Number(this.day))
      && (this.page === "시간표" ? row.data.active : this.active === "all" || row.data.active === (this.active === "active"))
      && (!search || educationSearchText([educationProgramTitle(row.data.title), row.data.category, row.data.room, row.data.instructorName, row.data.sourceId || ""].join(" ")).includes(search)))
      .sort((a, b) => Number(specialProgram(a.data)) - Number(specialProgram(b.data)) || compareEducationPrograms(a,b));
  }
  private content(): string {
    if (this.page === "예비수강신청") {
      const access = this.options?.permissions?.();
      const state = this.port.state();
      const snapshot = access?.learners.read && access.programs.read && access.enrollments.read && this.verified(state) ? state.snapshot : null;
      return this.preliminary.view(snapshot, state.message, snapshot ? this.options?.preliminaryLearners?.(snapshot.projectId) ?? null : null);
    }
    if (this.showingSpring2027) {
      const title = `2027-1학기 ${this.room || "전체"} 시간표 (예정)`;
      const rows = this.room ? spring2027Timetable
        .filter(row => timetableRooms(row.data.room).includes(this.room))
        .map(row => ({ ...row, data: { ...row.data, room: this.room } })) : spring2027Timetable;
      return `<header class="oe-heading"><div><h1>2027학년도 1학기 시간표</h1><p>2026년 12월 14일자 예정 편성 · 공동 원장과 별도</p></div></header>
        <section class="oe-card"><div class="oe-filters">${timetableControls}</div>
        ${weeklyTimetable(rows, "", title, this.room)}</section>`;
    }
    const state = this.port.state(), ready = this.verified(state), draft = this.currentDraft();
    const description = this.page === "교육과정" ? "프로그램을 한 줄씩 확인하고 수정합니다. 이 표와 시간표·수강배정은 같은 공동 저장값을 사용합니다."
      : this.page === "시간표" ? "교육과정의 활성 프로그램 편성과 실제 수강배정을 함께 확인합니다. 편성을 수정하면 교육과정에도 반영됩니다."
      : this.page === "교육생" ? "교육생을 등록하고 수정합니다. 기관 번호는 최초 저장할 때 부여되며 이름이 같아도 번호로 구분합니다."
      : "등록된 교육생과 프로그램을 연결하고 배정 기간·상태를 수정합니다. 이수 판정은 별도로 보류합니다.";
    const draftCount = [...this.drafts.values()].filter(value => JSON.stringify(value.data) !== value.initial || value.submitted).length;
    const addLabel = this.page === "시간표" ? "프로그램 추가" : `${labelForEntity[entityForPage(this.page)]} 등록`;
    return `<header class="oe-heading"><div><p class="eyebrow">EDUCATION OPERATIONS</p><h1>${this.page}</h1><p>${description}</p></div><div class="oe-actions"><button type="button" id="oe-refresh" ${state.busy || this.saving || state.phase === "disconnected" ? "disabled" : ""}>공동 저장값 다시 읽기</button>${ready ? `<button type="button" id="oe-new" class="primary" ${this.frozen() ? "disabled" : ""}>${addLabel}</button>` : '<button type="button" data-go="내 계정">로그인·프로젝트 확인</button>'}</div></header>
      <p class="oe-status" role="status" aria-live="polite">${escape(this.notice || state.message || "로그인과 운영자 권한을 확인해 주세요.")}</p>
      ${ready ? '<p class="oe-scope-note">현재 프로젝트의 공동 원장입니다. 저장 완료는 서버 확인 후 표시하며, 다른 운영자의 수정과 충돌하면 현재 입력을 보존합니다. 교육생 QR 발급·출결 스캔은 아직 활성화하지 않았습니다.</p>' : `<aside class="oe-callout">${state.phase === "loading" ? "운영 권한을 확인하고 있습니다. 개인 자료는 확인 전 표시하지 않습니다." : "교육생·수강배정은 로그인과 운영자 권한 확인 후 이용합니다."}${["교육과정", "시간표"].includes(this.page) ? " 아래 목록은 제공된 비개인 원본 대조용이며, 공동 원장 등록·수정 결과가 아닙니다." : ""}</aside>`}
      ${draftCount && ready ? `<details class="oe-drafts"><summary>이 창에서 보관 중인 편집 ${draftCount}개</summary><p>페이지를 이동해도 입력은 이 창에 남습니다. 계정·프로젝트를 바꾸거나 창을 닫으면 지워집니다. 다른 업무의 입력은 해당 화면에서 이어서 열 수 있습니다.</p>${[...this.drafts.entries()].filter(([, value]) => value.entity === entityForPage(this.page) && (JSON.stringify(value.data) !== value.initial || value.submitted)).map(([key, value]) => `<button type="button" data-oe-draft="${escape(key)}" ${this.frozen() ? "disabled" : ""}>${labelForEntity[value.entity]} · ${escape(this.draftLabel(value))}</button>`).join("")}</details>` : ""}
      ${!ready && draft?.submitted && this.outcome() === "uncertain" ? '<aside class="oe-callout"><p>저장 결과가 미확인입니다. 보호된 입력은 이 창에 숨겨 보관하고 있습니다.</p><button type="button" id="oe-retry">같은 저장 요청으로 결과 확인</button></aside>' : ""}
      ${ready && draft ? this.form(draft) : ""}
      ${this.page === "수강배정" ? this.enrollmentDraft.render(this.programRows()) : ""}
      ${this.page === "교육과정" || this.page === "시간표" ? this.programTable(ready) : !ready ? '<div class="oe-empty">보호된 교육생·배정 자료를 불러오지 않았습니다.</div>' : this.page === "교육생" ? this.learnerTable(state.snapshot!) : this.enrollmentTable(state.snapshot!)}
      <p class="oe-footnote">시간표의 요일·시간은 프로그램 편성입니다. 승인된 학사일정 확인 전 실제 수업 회차를 생성하지 않으며 출석 인정·이수·강사료를 자동 계산하지 않습니다.</p>${["교육과정", "시간표"].includes(this.page) ? `<p class="oe-footnote"><a href="?view=${this.page === "시간표" ? "timetable" : "curriculum"}&amp;tool=browser">기존 강의 서식·브라우저 도구 열기</a> · 별도 브라우저 저장 도구이며 공동 원장으로 자동 이동하지 않습니다.</p>` : ""}`;
  }
  private filters(status = false): string {
    return `<div class="oe-filters">${["교육과정", "시간표"].includes(this.page) ? `<label>학년도<input id="oe-year" type="number" min="1900" max="2200" value="${escape(this.year)}"></label><label>학기<select id="oe-semester"><option value="">전체</option><option value="1" ${this.semester === "1" ? "selected" : ""}>1학기</option><option value="2" ${this.semester === "2" ? "selected" : ""}>2학기</option></select></label><label>요일<select id="oe-day"><option value="">전체</option>${weekdays.slice(1).map((day, index) => `<option value="${index + 1}" ${this.day === String(index + 1) ? "selected" : ""}>${day}요일</option>`).join("")}</select></label>${status ? `<label>활성 설정<select id="oe-active"><option value="all" ${this.active === "all" ? "selected" : ""}>전체</option><option value="active" ${this.active === "active" ? "selected" : ""}>활성</option><option value="inactive" ${this.active === "inactive" ? "selected" : ""}>비활성 이력</option></select></label>` : ""}` : ""}${status ? `<label class="oe-search-filter">목록 검색<input id="oe-search" type="search" value="${escape(this.search)}" placeholder="${["교육과정", "시간표"].includes(this.page) ? "과목명·분야·강사 검색" : "이름·프로그램 검색"}"></label>` : ""}${this.page === "시간표" ? timetableControls : ""}${!status ? `<label class="oe-search-filter">목록 검색<input id="oe-search" type="search" value="${escape(this.search)}" placeholder="${["교육과정", "시간표"].includes(this.page) ? "과목명·분야·강사 검색" : "이름·프로그램 검색"}"></label>` : ""}</div>`;
  }
  private programTable(ready: boolean): string {
    const rows = this.selectedPrograms(), all = this.programRows(), snapshot = this.port.state().snapshot;
    const timetable = this.page === "시간표";
    const engagement = ready ? this.options?.engagement?.() ?? null : null;
    const showTerm = !this.year || !this.semester;
    const columnCount = 7 + (showTerm ? 1 : 0) + (ready ? 1 : 0);
    const provenance = !ready ? `<p class="oe-provenance">* ${escape(providedProgramSource.provenance.label)} · 전체 ${all.length}개 · 활성 ${all.filter(row => row.data.active).length}개 · 비활성 ${all.filter(row => !row.data.active).length}개. 배정 인원과 담당 강사는 공동 원장 조회 후 확인합니다.</p>` : "";
    const timetableTitle = this.year && this.semester ? `${this.year}-${this.semester}학기 전체 시간표` : `${this.year ? this.year + "학년도 " : ""}${this.semester ? this.semester + "학기 " : ""}전체 시간표`;
    const matrix = timetable ? weeklyTimetable(rows.map(row => ({
      id: row.id, data: row.data,
      editable: ready && !this.frozen(),
    })), this.day, this.room ? timetableTitle.replace("전체 시간표", this.room + " 시간표") : timetableTitle, this.room) : "";
    const detailsOpen = timetable ? '<details class="oe-timetable-list"><summary>과목별 목록·수정</summary>' : "";
    return `<section class="oe-card"><div class="oe-list-heading">${timetable ? "" : `<h2>${escape(this.year ? this.year + "학년도 " : "전체 학년도 ")}${escape(this.semester ? this.semester + "학기 " : "전체 학기 ")}${ready ? "등록된 교육프로그램" : "교육프로그램"}</h2>`}<span>${rows.length}개 표시 / ${all.length}개 ${ready ? "등록" : "제공"}</span></div>
      ${this.filters(this.page === "교육과정")}${!timetable ? curriculumDashboard(rows, engagement) : ""}${matrix}${detailsOpen}
      <div class="oe-table-scroll" tabindex="0" aria-label="교육프로그램 요약 표"><table class="oe-program-table">
        <caption class="oe-visually-hidden">${timetable ? "시간표 과목 목록" : "교육과정"}</caption>
        <thead><tr><th scope="col">프로그램·분야</th>${showTerm ? '<th scope="col">학기</th>' : ""}<th scope="col">요일·지정일<br>시간</th><th scope="col" class="oe-band-column">시간대</th><th scope="col" class="oe-room-column">강의 장소</th><th scope="col">담당 강사</th><th scope="col">배정 / 정원</th><th scope="col">활성 설정</th>${ready ? '<th scope="col">수정</th>' : ""}</tr></thead>
        <tbody>${rows.map((row, index) => `${specialProgram(row.data) && (index === 0 || !specialProgram(rows[index - 1].data)) ? `<tr class="oe-special-divider"><th colspan="${columnCount}">외부·특강 / 기타 연계 프로그램</th></tr>` : ""}<tr data-oe-program="${escape(row.id)}" ${row.preview ? 'data-source-preview="true"' : ""}>
          <th scope="row">${escape(educationProgramTitle(row.data.title))}<small>${escape(row.data.category || "분야 미입력")}</small></th>
          ${showTerm ? `<td>${row.data.academicYear}년 ${row.data.semester}학기</td>` : ""}
          <td>${weekdays[row.data.weekday]}요일<small class="oe-program-time">${escape(row.data.startTime)}–${escape(row.data.endTime)}</small>${row.data.scheduleMode === "specific_dates" ? `<small>지정 날짜만 · ${escape(row.data.sessionDates.join(", "))}</small>` : ""}</td>
          <td class="oe-time-band">${timeBand(row.data)}</td><td class="oe-room-column"><span class="${specialProgram(row.data) ? "oe-venue-name" : "oe-room-name"}">${escape(programVenue(row.data))}</span></td><td>${escape(row.data.instructorName || "강사 배정 전")}<small>${engagement?.get(row.id) === "internal" ? "내부강사" : engagement?.get(row.id) === "external" ? "외부강사" : "강사 구분 미확인"}</small></td>
          <td>${ready && snapshot ? enrolledCount(snapshot, row.id) : "확인 전"} / ${row.data.capacity ?? (specialProgram(row.data) ? 21 : defaultClassCapacity)}명${row.data.capacity === null ? " (기본)" : ""}</td>
          <td>${row.data.active ? "활성" : "비활성"}</td>
          ${ready ? `<td><button type="button" data-oe-edit="program" data-oe-id="${escape(row.id)}" ${this.frozen() ? "disabled" : ""}>수정</button><small>저장 버전 ${row.revision}</small></td>` : ""}
        </tr>`).join("") || `<tr><td colspan="${columnCount}">조건에 맞는 프로그램이 없습니다.</td></tr>`}</tbody>
      </table></div>${timetable ? "</details>" : ""}
      ${rows.some(row => row.data.capacity === null) ? '<p class="oe-footnote">정원 미입력 과목은 정규 7명, 특강 21명으로 표시합니다. 과목의 정원은 교육과정 수정 저장 시 적용됩니다.</p>' : ""}
      ${provenance}
    </section>`;
  }
  private learnerTable(snapshot: OpsSnapshot): string {
    const search = this.search.trim().toLocaleLowerCase("ko-KR");
    const rows = snapshot.learners.filter(row => !search || [row.data.name, row.data.institutionNumber, row.data.phone].join(" ").toLocaleLowerCase("ko-KR").includes(search)).sort((a, b) => a.data.name.localeCompare(b.data.name, "ko") || a.data.institutionNumber.localeCompare(b.data.institutionNumber));
    return `<section class="oe-card"><div class="oe-list-heading"><h2>등록 교육생</h2><span>${rows.length}명 표시 / ${snapshot.learners.length}명 등록</span></div>${this.filters()}<div class="oe-table-scroll" tabindex="0" aria-label="교육생 표"><table><caption>기관 번호로 구분하는 교육생</caption><thead><tr><th>교육생</th><th>연락처</th><th>보호자·연락처</th><th>현재 배정</th><th>상태</th><th>수정</th></tr></thead><tbody>${rows.map(row => `<tr data-oe-learner="${escape(row.id)}"><th scope="row">${escape(row.data.name)}<code>${escape(row.data.institutionNumber)}</code></th><td>${escape(row.data.phone || "미입력")}</td><td>${escape(row.data.guardianName || "미입력")}<small>${escape(row.data.guardianPhone)}</small></td><td>${snapshot.enrollments.filter(e => e.data.learnerId === row.id && e.data.status === "active").length}개</td><td>${row.data.status === "active" ? "재원" : "비활성"}</td><td><button type="button" data-oe-edit="learner" data-oe-id="${escape(row.id)}" ${this.frozen() ? "disabled" : ""}>수정</button><small>저장 버전 ${row.revision}</small></td></tr>`).join("") || '<tr><td colspan="6">등록된 실제 교육생이 없습니다. 교육생 등록으로 시작하세요.</td></tr>'}</tbody></table></div><p class="oe-footnote">기관 번호를 발급하며 QR 이미지는 생성하지 않습니다. 주민등록번호·계좌·건강 기록은 이 명부에 입력하지 마세요.</p></section>`;
  }
  private enrollmentTable(snapshot: OpsSnapshot): string {
    const search = this.search.trim().toLocaleLowerCase("ko-KR");
    const rows = snapshot.enrollments.map(row => ({ row, learner: snapshot.learners.find(l => l.id === row.data.learnerId), program: snapshot.programs.find(p => p.id === row.data.programId) })).filter(({ row, learner, program }) => !search || [learner?.data.name, learner?.data.institutionNumber, program?.data.title, row.data.notes].join(" ").toLocaleLowerCase("ko-KR").includes(search));
    const learners = [...new Map(rows.filter(r=>r.learner).map(r=>[r.learner!.id,r.learner!])).values()].sort((a,b)=>a.data.name.localeCompare(b.data.name,"ko"));
    return `<section class="oe-card"><h2>교육생별 수강배정</h2>${this.filters()}${learners.map(learner=>`<details class="oe-learner-courses"><summary>${escape(learner.data.name)} · ${rows.filter(r=>r.learner?.id===learner.id).length}개 과목</summary><div class="oe-table-scroll"><table><thead><tr><th>과목</th><th>요일·시간</th><th>학기</th><th>상태</th><th>특이사항·장애인일자리 근로 등</th><th>수정</th></tr></thead><tbody>${rows.filter(r=>r.learner?.id===learner.id).map(({row,program})=>`<tr data-oe-enrollment="${escape(row.id)}"><th scope="row"><span class="oe-visually-hidden">${escape(learner.data.name)} · </span>${escape(educationProgramTitle(program?.data.title||"과목 확인 필요"))}</th><td>${program?`${weekdays[program.data.weekday]} ${escape(program.data.startTime)}–${escape(program.data.endTime)}`:"미확인"}</td><td>${program?`${program.data.academicYear}년 ${program.data.semester}학기`:"미확인"}</td><td>${enrollmentLabels[row.data.status]}</td><td>${escape(row.data.notes)}</td><td><button data-oe-edit="enrollment" data-oe-id="${escape(row.id)}" ${this.frozen()?"disabled":""}>수정</button></td></tr>`).join("")}</tbody></table></div></details>`).join("")||"<p>조건에 맞는 수강배정이 없습니다.</p>"}</section>`;
  }
  private draftLabel(draft: Draft): string { return draft.entity === "program" ? draft.data.title || "새 프로그램" : draft.entity === "learner" ? draft.data.name || "새 교육생" : this.port.state().snapshot?.programs.find(p => p.id === draft.data.programId)?.data.title || "새 수강배정"; }
  private input(name: string, label: string, value: string | number, type = "text", attrs = ""): string { return `<label>${label}<input name="${name}" data-oe-field="${name}" type="${type}" value="${escape(value)}" ${attrs}></label>`; }
  private textArea(name: string, label: string, value: string, attrs = ""): string { return `<label class="oe-wide">${label}<textarea name="${name}" data-oe-field="${name}" rows="3" ${attrs}>${escape(value)}</textarea></label>`; }
  private form(draft: Draft): string {
    const snapshot = this.port.state().snapshot!, disabled = this.frozen();
    let fields = "";
    if (draft.entity === "program") {
      const p = draft.data;
      fields = this.input("title", "프로그램명", educationProgramTitle(p.title), "text", 'required maxlength="200"') + this.input("category", "분야", p.category, "text", 'maxlength="100"')
        + this.input("academicYear", "학년도", p.academicYear, "number", 'required min="1900" max="2200" step="1"')
        + `<label>학기<select name="semester" data-oe-field="semester"><option value="1" ${p.semester === 1 ? "selected" : ""}>1학기</option><option value="2" ${p.semester === 2 ? "selected" : ""}>2학기</option></select></label><label>요일<select name="weekday" data-oe-field="weekday">${weekdays.slice(1).map((day, i) => `<option value="${i + 1}" ${p.weekday === i + 1 ? "selected" : ""}>${day}요일</option>`).join("")}</select></label>`
        + this.input("startTime", "시작 시간", p.startTime, "time", "required") + this.input("endTime", "종료 시간", p.endTime, "time", "required") + this.input("room", "강의실", p.room, "text", 'maxlength="120"')
        + this.input("instructorName", "연결된 담당 강사", p.instructorName, "text", 'readonly placeholder="강사 명부에서 연결"')
        + '<p class="oe-wide oe-footnote">담당 강사는 명부의 고유번호로 연결합니다. 새 프로그램은 먼저 저장한 뒤 연결하세요. <button type="button" data-go="강사·계약">담당 강사 배정·변경</button></p>'
        + this.input("plannedSessionCount", "학기 계획 강의 수 · 교육일지 연동", plannedProgramSessions(p)??"", "number", `min="1" max="500" step="1" ${this.options?.canManagePlan?.()?"":"readonly"} placeholder="관리자가 최초 학기 계획에서 입력"`)
        + this.input("capacity", `정원 (기본 ${specialProgram(p) ? 21 : 7}명)`, p.capacity ?? (specialProgram(p) ? 21 : defaultClassCapacity), "number", 'min="0" max="1000000" step="1" placeholder="미확정은 비워두기"')
        + `<label>편성 방식<select name="scheduleMode" data-oe-field="scheduleMode"><option value="weekly" ${p.scheduleMode === "weekly" ? "selected" : ""}>요일 편성</option><option value="specific_dates" ${p.scheduleMode === "specific_dates" ? "selected" : ""}>지정 날짜만</option></select></label><label>활성 설정<select name="active" data-oe-field="active"><option value="true" ${p.active ? "selected" : ""}>활성</option><option value="false" ${!p.active ? "selected" : ""}>비활성 이력</option></select></label>`
        + this.textArea("sessionDates", "비정기 수업일 · YYYY-MM-DD를 한 줄에 하나씩", p.sessionDates.join("\n"), 'placeholder="예: 2026-11-20. ‘지정 날짜만’ 선택 시 입력한 날짜에만 운영합니다." maxlength="11000"')
        + this.textArea("notes", "편성 메모", programNotesWithoutPlan(p.notes), 'maxlength="2000"') + '<p class="oe-wide oe-footnote">매주 수업은 요일 편성, 특강·비정기 수업은 지정 날짜만을 선택합니다. 지정 날짜는 입력한 날에만 수업을 편성하는 기능이며 실제 출석·지급 회차를 자동 생성하지 않습니다.</p>';
    } else if (draft.entity === "learner") {
      const l = draft.data;
      fields = `<p class="oe-wide"><strong>기관 번호:</strong> ${escape(l.institutionNumber || "최초 저장 후 자동 부여")}</p>` + this.input("name", "교육생 이름", l.name, "text", 'required maxlength="100" autocomplete="off"')
        + this.input("phone", "연락처", l.phone, "tel", 'maxlength="50" autocomplete="off"') + this.input("guardianName", "보호자 이름", l.guardianName, "text", 'maxlength="100" autocomplete="off"')
        + this.input("guardianPhone", "보호자 연락처", l.guardianPhone, "tel", 'maxlength="50" autocomplete="off"')
        + `<label>재원 상태<select name="status" data-oe-field="status"><option value="active" ${l.status === "active" ? "selected" : ""}>재원</option><option value="inactive" ${l.status === "inactive" ? "selected" : ""}>비활성</option></select></label>`
        + this.textArea("notes", "운영 메모 · 주민등록번호·건강 기록 제외", l.notes, 'maxlength="2000"');
    } else {
      const e = draft.data;
      fields = `<label class="oe-wide">교육생<select name="learnerId" data-oe-field="learnerId" required><option value="">교육생 선택</option>${[...snapshot.learners].sort((a,b)=>a.data.name.localeCompare(b.data.name,"ko")||a.id.localeCompare(b.id)).map(l => `<option value="${escape(l.id)}" ${e.learnerId === l.id ? "selected" : ""} ${l.data.status !== "active" && e.learnerId !== l.id ? "disabled" : ""}>${escape(l.data.name)} · ${escape(l.data.institutionNumber)}${l.data.status !== "active" ? " · 비활성" : ""}</option>`).join("")}</select></label><label class="oe-wide">프로그램<select name="programId" data-oe-field="programId" required><option value="">프로그램 선택</option>${[...snapshot.programs].sort(compareEducationPrograms).map(p => `<option value="${escape(p.id)}" ${e.programId === p.id ? "selected" : ""} ${!p.data.active && e.programId !== p.id ? "disabled" : ""}>${escape(educationProgramTitle(p.data.title))} · ${p.data.academicYear}-${p.data.semester} · ${weekdays[p.data.weekday]} ${escape(p.data.startTime)} · ${escape(p.data.room || "강의실 미입력")}${p.data.active ? "" : " · 비활성"}</option>`).join("")}</select></label>`
        + this.input("assignedFrom", "배정 시작일", e.assignedFrom, "date", 'min="1900-01-01" max="2200-12-31"') + this.input("assignedTo", "배정 종료일", e.assignedTo, "date", 'min="1900-01-01" max="2200-12-31"')
        + `<label>배정 상태<select name="status" data-oe-field="status">${Object.entries(enrollmentLabels).map(([value, label]) => `<option value="${value}" ${e.status === value ? "selected" : ""}>${label}</option>`).join("")}</select></label>`
        + this.textArea("notes", "배정·변경 근거 메모", e.notes, 'maxlength="2000"') + '<p class="oe-wide oe-footnote">정원이 입력된 프로그램은 서버에서 중복 배정과 정원을 확인합니다. 배정은 출석·이수 확정이 아닙니다.</p>';
    }
    const comparison = draft.comparison ? `<aside class="oe-comparison"><h3>최신 저장값과 비교</h3><p>최신 저장 버전 ${draft.comparison.revision} · ${escape(this.recordLabel(draft.entity, draft.comparison))}</p><p>현재 입력: ${escape(this.draftLabel(draft))}</p><p>표의 최신값과 입력 내용을 확인한 뒤 이어 저장할 버전을 선택하세요.</p><button type="button" id="oe-rebase" ${disabled ? "disabled" : ""}>현재 입력을 최신 버전에 이어서 저장 준비</button></aside>` : "";
    return `<section class="oe-editor" aria-label="${labelForEntity[draft.entity]} 편집"><div class="oe-list-heading"><h2>${labelForEntity[draft.entity]} ${draft.expectedRevision ? "수정" : "등록"}</h2><span>${draft.expectedRevision ? `기준 저장 버전 ${draft.expectedRevision}` : "새 기록"}</span></div><form id="oe-edit-form" autocomplete="off"><fieldset class="oe-fields" ${disabled ? "disabled" : ""}>${fields}</fieldset><div class="oe-actions"><button type="submit" class="primary" ${disabled ? "disabled" : ""}>${draft.expectedRevision ? "수정 저장" : "등록 저장"}</button>${this.outcome() === "uncertain" && draft.submitted ? '<button type="button" id="oe-retry">같은 저장 요청으로 결과 확인</button>' : ""}<button type="button" id="oe-close" ${disabled ? "disabled" : ""}>편집 보관하고 닫기</button><button type="button" id="oe-discard" ${disabled ? "disabled" : ""}>이 입력 취소</button>${draft.expectedRevision ? `<button type="button" id="oe-compare" ${disabled ? "disabled" : ""}>최신 저장값과 비교</button>` : ""}</div></form>${comparison}<p class="oe-footnote">수정 내용은 저장 버튼을 눌러 서버가 확인한 뒤 반영됩니다. 입력 취소는 공동 저장값을 삭제하지 않습니다.</p></section>`;
  }
  private recordLabel(entity: EducationEntity, record: OpsRecord<EducationEntity>): string {
    if (entity === "program") { const p = record.data as OpsProgram; return `${p.title} · ${weekdays[p.weekday]} ${p.startTime}–${p.endTime} · ${p.room || "강의실 미입력"}`; }
    if (entity === "learner") { const l = record.data as OpsLearner; return `${l.name} · ${l.institutionNumber}`; }
    const e = record.data as OpsEnrollment, snapshot = this.port.state().snapshot;
    return `${snapshot?.learners.find(l => l.id === e.learnerId)?.data.name || "교육생"} → ${snapshot?.programs.find(p => p.id === e.programId)?.data.title || "프로그램"} · ${enrollmentLabels[e.status]}`;
  }
  private begin(entity: EducationEntity, id = "") {
    if (!this.verified() || this.frozen()) return;
    const key = `${entity}:${id || "new"}`;
    if (!this.drafts.has(key)) {
      const record = id ? this.records(entity).find(value => value.id === id) : undefined;
      if (id && !record) return;
      const data: OpsProgram | OpsLearner | OpsEnrollment = record ? clone(record.data) : entity === "program"
        ? { sourceId: null, title: "", category: "", academicYear: Number(this.year) || 2026, semester: this.semester === "1" ? 1 : 2, weekday: 1, startTime: "", endTime: "", room: "", active: true, scheduleMode: "weekly", sessionDates: [], capacity: defaultClassCapacity, instructorName: "", notes: "" }
        : entity === "learner" ? { institutionNumber: "", name: "", phone: "", guardianName: "", guardianPhone: "", status: "active", notes: "" }
        : { learnerId: "", programId: "", assignedFrom: "", assignedTo: "", status: "active", notes: "" };
      this.drafts.set(key, { entity, id: id || crypto.randomUUID(), expectedRevision: record?.revision || 0, data, initial: JSON.stringify(data), requestId: "", submitted: "" } as Draft);
    }
    this.selected[entity] = key; this.notice = "입력은 이 창에 보관합니다. 저장 버튼으로 공동 원장에 반영하세요."; this.paint();
    this.root?.querySelector<HTMLElement>("#oe-edit-form input:not([readonly]), #oe-edit-form select")?.focus();
  }
  private updateDraft(form: HTMLFormElement, draft: Draft) {
    const values = new FormData(form), string = (key: string) => String(values.get(key) ?? "");
    if (draft.entity === "program") {
      const rawCount=string("plannedSessionCount"),requestedCount=rawCount===""?null:Number(rawCount);
      const count=this.options?.canManagePlan?.()?requestedCount:plannedProgramSessions(draft.data);
      let plannedNotes:string;try{plannedNotes=withProgramSessionPlan(string("notes"),count);}catch(error){this.notice=error instanceof Error?error.message:"계획 강의 수를 확인하세요.";return;}
      draft.data = { ...draft.data, title: string("title"), category: string("category"), academicYear: Number(string("academicYear")), semester: Number(string("semester")) as 1 | 2, weekday: Number(string("weekday")), startTime: string("startTime"), endTime: string("endTime"), room: string("room"), instructorName: string("instructorName"), capacity: string("capacity") === "" ? null : Number(string("capacity")), scheduleMode: string("scheduleMode") as OpsProgram["scheduleMode"], active: string("active") === "true", sessionDates: string("sessionDates").split(/[\n,]/).map(value => value.trim()).filter(Boolean), notes: plannedNotes };
    } else if (draft.entity === "learner") draft.data = { ...draft.data, name: string("name"), phone: string("phone"), guardianName: string("guardianName"), guardianPhone: string("guardianPhone"), status: string("status") as OpsLearner["status"], notes: string("notes") };
    else draft.data = { ...draft.data, learnerId: string("learnerId"), programId: string("programId"), assignedFrom: string("assignedFrom"), assignedTo: string("assignedTo"), status: string("status") as OpsEnrollment["status"], notes: string("notes") };
  }
  private async save() {
    const draft = this.currentDraft(); if (!draft || !this.verified() && !(this.outcome() === "uncertain" && !!draft.submitted) || this.saving || this.port.state().busy) return;
    const generation = this.generation, key = this.selected[draft.entity]!, signature = JSON.stringify({ entity: draft.entity, id: draft.id, expectedRevision: draft.expectedRevision, data: draft.data });
    let command: OpsCommand;
    try { command = parseOpsCommand({ type: "save", entity: draft.entity, id: draft.id, expectedRevision: draft.expectedRevision, data: draft.data }); }
    catch (error) { this.notice = error instanceof Error ? error.message : "입력값을 확인해 주세요."; this.paint(); return; }
    if (draft.submitted !== signature) {
      if (this.outcome() === "uncertain" && draft.submitted) { this.notice = "먼저 같은 저장 요청의 결과를 확인해 주세요."; this.paint(); return; }
      draft.requestId = crypto.randomUUID(); draft.submitted = signature;
    }
    this.saving = true; this.notice = "서버에서 저장 결과를 확인하고 있습니다."; this.paint();
    const saved = await this.port.execute(command, draft.requestId);
    if (generation !== this.generation) return;
    this.saving = false;
    if (saved) { this.drafts.delete(key); delete this.selected[draft.entity]; this.notice = "서버에서 저장 완료를 확인했습니다. 공동 저장값을 기준으로 표를 표시합니다."; }
    else {
      this.notice = this.port.state().message || "저장 결과를 확인하지 못했습니다. 현재 입력은 유지했습니다.";
      if (["conflict", "invalid", "access"].includes(this.outcome())) { draft.submitted = ""; draft.requestId = ""; }
    }
    this.paint();
  }
  private async compare() {
    const draft = this.currentDraft(); if (!draft || this.frozen() || !draft.expectedRevision) return;
    const generation = this.generation;
    if (!await this.port.refresh() || generation !== this.generation || !this.verified()) return;
    const record = this.records(draft.entity).find(row => row.id === draft.id);
    if (!record) { this.notice = "최신 자료를 찾지 못했습니다. 입력은 유지했습니다."; this.paint(); return; }
    draft.comparison = clone(record) as never;
    this.notice = "표의 최신 저장값과 현재 입력을 비교해 주세요. 입력 내용을 자동으로 덮지 않았습니다."; this.paint();
  }
  private paint() {
    const root = this.root; if (!root?.isConnected || this.composingSearch) return;
    const active = root.contains(document.activeElement) ? document.activeElement as HTMLInputElement | HTMLTextAreaElement : null;
    if (active && (active.id || active.name)) this.focusMemory = { id: active.id, name: active.name, start: active.selectionStart ?? null, end: active.selectionEnd ?? null };
    else if (document.activeElement && document.activeElement !== document.body && !root.contains(document.activeElement)) this.focusMemory = null;
    const focus = this.focusMemory;
    root.innerHTML = this.content(); this.bind();
    if (focus) {
      const field = focus.id ? root.querySelector<HTMLInputElement | HTMLTextAreaElement>(`#${CSS.escape(focus.id)}`) : focus.name ? root.querySelector<HTMLInputElement | HTMLTextAreaElement>(`[name="${CSS.escape(focus.name)}"]`) : null;
      if (field && !field.matches(":disabled")) { field.focus({ preventScroll: true }); try { if (focus.start !== null) field.setSelectionRange(focus.start, focus.end); } catch { /* Date/number controls have no selection range. */ } this.focusMemory = null; }
      else if (!field && this.verified() && !this.frozen()) this.focusMemory = null;
    }
  }
  private bind() {
    if (this.page === "예비수강신청" && this.root) { this.preliminary.bind(this.root, () => this.paint()); return; }
    const root = this.root!;
    this.enrollmentDraft.bind(root, () => this.paint());
    const room = root.querySelector<HTMLSelectElement>("#oe-room");
    if (room) { room.value = this.room; room.onchange = () => { this.room = room.value; this.paint(); }; }
    const printTimetable=root.querySelector<HTMLButtonElement>("#oe-print-timetable"); if(printTimetable)printTimetable.textContent=this.room?"A4 인쇄":"B4 인쇄";
    root.querySelector<HTMLButtonElement>("#oe-print-timetable")?.addEventListener("click", () => {
      document.body.classList.toggle("oe-room-print", !!this.room);
      window.addEventListener("afterprint", () => document.body.classList.remove("oe-room-print"), { once: true });
      window.print();
    });
    root.querySelector<HTMLButtonElement>("#oe-refresh")?.addEventListener("click", () => { this.notice = ""; void this.port.refresh(); });
    root.querySelector<HTMLButtonElement>("#oe-new")?.addEventListener("click", () => this.begin(entityForPage(this.page)));
    root.querySelectorAll<HTMLButtonElement>("[data-oe-edit]").forEach(button => button.onclick = () => this.begin(button.dataset.oeEdit as EducationEntity, button.dataset.oeId));
    root.querySelectorAll<HTMLButtonElement>("[data-oe-draft]").forEach(button => button.onclick = () => { const key = button.dataset.oeDraft!, draft = this.drafts.get(key); if (!draft || this.frozen()) return; if (draft.entity !== entityForPage(this.page)) return; this.selected[draft.entity] = key; this.paint(); });
    for (const [id, property] of [["oe-search", "search"], ["oe-year", "year"], ["oe-semester", "semester"], ["oe-day", "day"], ["oe-active", "active"]] as const) {
      const input = root.querySelector<HTMLInputElement | HTMLSelectElement>(`#${id}`);
      if(input && id === "oe-search") {
        const apply = () => { this.search=input.value.normalize("NFC"); if(this.searchTimer)clearTimeout(this.searchTimer);this.searchTimer=setTimeout(()=>{this.searchTimer=null;if(!this.composingSearch)this.paint();},120); };
        input.addEventListener("compositionstart",()=>{this.composingSearch=true;if(this.searchTimer)clearTimeout(this.searchTimer);this.searchTimer=null;});
        input.addEventListener("compositionend",()=>{this.composingSearch=false;apply();});
        input.addEventListener("input",event=>{if(this.composingSearch||(event as InputEvent).isComposing)return;apply();});
      } else if (input) input.addEventListener(input instanceof HTMLInputElement ? "input" : "change", () => { this[property] = input.value; this.paint(); });
    }
    const form = root.querySelector<HTMLFormElement>("#oe-edit-form");
    if (form) {
      form.addEventListener("input", () => { const draft = this.currentDraft(); if (draft && !this.frozen()) this.updateDraft(form, draft); });
      form.addEventListener("change", () => { const draft = this.currentDraft(); if (draft && !this.frozen()) this.updateDraft(form, draft); });
      form.onsubmit = event => { event.preventDefault(); const draft = this.currentDraft(); if (draft && !this.frozen()) { this.updateDraft(form, draft); void this.save(); } };
    }
    root.querySelector<HTMLButtonElement>("#oe-retry")?.addEventListener("click", () => void this.save());
    root.querySelector<HTMLButtonElement>("#oe-close")?.addEventListener("click", () => { const entity = entityForPage(this.page); delete this.selected[entity]; this.notice = "편집을 이 창에 보관했습니다. 보관 중인 편집에서 다시 열 수 있습니다."; this.paint(); });
    root.querySelector<HTMLButtonElement>("#oe-discard")?.addEventListener("click", () => { const entity = entityForPage(this.page), key = this.selected[entity]; if (key) this.drafts.delete(key); delete this.selected[entity]; this.notice = "이 입력을 취소했습니다. 공동 저장값은 유지합니다."; this.paint(); });
    root.querySelector<HTMLButtonElement>("#oe-compare")?.addEventListener("click", () => void this.compare());
    root.querySelector<HTMLButtonElement>("#oe-rebase")?.addEventListener("click", () => { const draft = this.currentDraft(); if (!draft?.comparison || this.frozen()) return; draft.expectedRevision = draft.comparison.revision; draft.comparison = undefined; draft.submitted = ""; draft.requestId = ""; this.notice = "현재 입력을 유지하고 최신 버전에 이어 저장할 준비를 했습니다. 저장 버튼으로 확인하세요."; this.paint(); });
  }
}
