import { instructorDocumentsSummary } from "./instructor-documents";
import { educationAreas } from "./curriculum-presentation";
import { credentialSummary, instructorGender, residenceAddress } from "./instructor-evidence";
import { formatInstructorAssignment, instructorSubjectLabels, splitInstructorAssignment, type InstructorSubjectKey } from "./instructor-application";
import { compareEducationPrograms, educationProgramTitle } from "./education-order";
import { timetablePeriodLabels } from "./operations-timetable";
import { LearnerSupplementEditor } from "./learner-supplement-editor";
import { learnerDisability, learnerDashboard } from "./learner-dashboard";
import { renderLearnerBadge } from "./learner-badge";
import type { PeopleCommand, PeopleData, PeopleField, PeopleFieldData, PeopleImportPayload, PeopleKind, PeoplePort, PeopleState, PeopleValue, PersonRecord } from "./people-types";
import type { OpsWorkspacePort } from "./operations-types";
import type { AccessPermissions, LifecycleCommand, LifecyclePort } from "./account-access-types";
import { emptyPeopleData, parsePeopleCommand, parsePeopleImportJSON, validatePeopleValues } from "./people-model";
import { directoryAgeLabel, directorySortOptions, staffDirectorySortOptions, seoulToday, sortDirectoryRows, type DirectorySort } from "./directory-presentation";
import "./people-workspace.css";

const esc = (v: unknown) => String(v ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&#39;" })[c]!);
const kindName = (kind: PeopleKind) => kind === "instructor" ? "강사" : "교육생";
const springAssignmentId = "2f576707-7d41-4d34-bc9a-2f025350873a";
const fieldNames = { text: "짧은 글", multiline: "긴 글", number: "숫자", date: "날짜", choice: "선택 목록", boolean: "예·아니오" };
const dateLabel = (v: string) => { const date = new Date(v); return Number.isFinite(date.getTime()) ? date.toLocaleString("ko-KR", { timeZone: "Asia/Seoul" }) : v; };
const personLabels: Record<keyof Omit<PeopleData, "extraValues">, string> = { name: "성명", phone: "실제 전화번호", email: "이메일", gender: "성별", birthDate: "생년월일", address: "주소", status: "명부 상태", guardianName: "보호자 성명", guardianPhone: "보호자 연락처", guardianRelationship: "보호자 관계", specialty: "전문분야", qualifications: "자격·경력", engagementType: "강사 구분", startDate: "시작일", endDate: "종료일", notes: "업무 메모" };
type PersonDraft = { id: string; kind: PeopleKind; revision: number; baseRevision: number | null; data: PeopleData; initial: string; requestId: string; comparison?: PersonRecord };
type FieldDraft = { id: string; revision: number; data: PeopleFieldData; initial: string; requestId: string; comparison?: PeopleField };
type AssignmentDraft = { programId: string; instructorId: string; notes: string; revision: number; programRevision: number; requestId: string; comparison: boolean };
type Pending = { command: PeopleCommand; requestId: string; context: "person" | "field" | "assignment" | "import"; id: string };
type Focus = { id: string; start: number | null; end: number | null };
type LifecycleIntent = { command: LifecycleCommand; requestId: string };
type LifecycleDraft = LifecycleIntent & { confirmed: boolean; comparison?: LifecycleCommand };
export type PeopleWorkspaceOptions = { lifecycle?: LifecyclePort; permissions?: () => AccessPermissions | null };

/** A private, transient editor. Definitions and person values are saved only through checked RPCs. */
export class PeopleWorkspace {
  private root: HTMLElement | null = null;
  private supplement: LearnerSupplementEditor;
  private kind: PeopleKind = "instructor";
  private routedPrecontract: boolean | undefined;
  private instructorTerm = "";
  private mode: "precontract" | "directory" | "fields" | "import" | "trash" = "directory";
  private drafts = new Map<string, PersonDraft>();
  private selected: Partial<Record<PeopleKind, string>> = {};
  private fieldDraft: FieldDraft | null = null;
  private assignment: AssignmentDraft | null = null;
  private payload: PeopleImportPayload | null = null;
  private importConfirmed = false;
  private importRequestId = "";
  private pending: Pending | null = null;
  private lifecycleDraft: LifecycleDraft | null = null;
  private lifecyclePending: LifecycleIntent | null = null;
  private localBusy = false;
  private localUncertain = false;
  private generation = 0;
  private lastProject = "";
  private notice = "";
  private search = "";
  private status = "active";
  private disabilityFilter = "";
  private order: DirectorySort = "name-asc";
  private relatedPersonId: string | null = null;
  private focusMemory: Focus | null = null;
  private searchComposing = false;
  constructor(private readonly people: PeoplePort, private readonly operations: OpsWorkspacePort, private readonly options: PeopleWorkspaceOptions = {}) {
    this.supplement = new LearnerSupplementEditor(people,()=>this.canWrite("learner")&&this.ready()&&this.lifecycleKnown(),id=>this.deleted(id),()=>this.paint());
    this.lastProject = people.state().snapshot?.projectId || "";
    people.subscribe(() => {
      const state = people.state();
      if (state.snapshot && this.lastProject && state.snapshot.projectId !== this.lastProject) this.reset();
      if (state.snapshot) this.lastProject = state.snapshot.projectId;
      if (state.phase === "denied" || state.phase === "disconnected") { if (this.lastProject || this.drafts.size || this.payload || this.pending) this.reset(); this.lastProject = ""; }
      this.paint();
    });
    operations.subscribe(() => this.paint());
    options.lifecycle?.subscribe(() => {
      const state = options.lifecycle!.state();
      if (state.phase === "denied" || state.phase === "disconnected") this.reset();
      if (state.snapshot && state.snapshot.projectId === this.people.state().snapshot?.projectId) {
        for (const record of state.snapshot.records) if (record.deleted) {
          this.drafts.delete(record.id);
          if (this.relatedPersonId === record.id) this.relatedPersonId = null;
          if (this.selected[record.kind] === record.id) delete this.selected[record.kind];
          if (this.assignment?.instructorId === record.id) this.assignment = null;
        }
      }
      this.paint();
    });
  }
  get mounted() { return !!this.root?.isConnected; }
  get hasPendingWork() { return this.supplement.hasPending || this.localBusy || !!this.pending || !!this.lifecyclePending || !!this.lifecycleDraft || !!this.payload || !!this.assignment || !!this.fieldDraft && JSON.stringify(this.fieldDraft.data) !== this.fieldDraft.initial || [...this.drafts.values()].some(d => JSON.stringify(d.data) !== d.initial); }
  leave(): boolean { if (this.supplement.saving || this.localBusy || this.people.state().busy || this.options.lifecycle?.state().busy) { this.notice = "현재 요청이 끝난 뒤 화면을 이동해 주세요."; this.paint(); return false; } this.root = null; this.focusMemory = null; return true; }
  clearPrivate() { this.reset(); this.lastProject = ""; this.paint(); }
  refreshPermissions() {
    if (!this.allowed("read")) this.reset();
    else {
      for (const [id, draft] of this.drafts) if (!this.allowed("read", draft.kind)) { this.drafts.delete(id); delete this.selected[draft.kind]; }
      if (!this.canWrite("learner")) this.supplement.clear();
      if (!this.canImport()) { this.payload = null; this.importConfirmed = false; this.importRequestId = ""; }
    }
    this.paint();
  }
  private reset() { this.searchComposing = false; this.supplement.clear(); this.generation++; this.drafts.clear(); this.selected = {}; this.fieldDraft = null; this.assignment = null; this.payload = null; this.pending = null; this.lifecycleDraft = null; this.lifecyclePending = null; this.importConfirmed = false; this.importRequestId = ""; this.localBusy = false; this.localUncertain = false; this.notice = ""; this.search = ""; this.disabilityFilter = ""; this.order = "name-asc"; this.relatedPersonId = null; this.focusMemory = null; }
  private get sortOptions() { return this.kind === "learner" ? directorySortOptions : staffDirectorySortOptions; }
  private setDirectoryKind(kind: PeopleKind) {
    this.kind = kind;
    if (!this.sortOptions.some(option => option.value === this.order)) this.order = "name-asc";
  }
  view(kind: PeopleKind, precontract?: boolean) { if (kind !== this.kind) { this.setDirectoryKind(kind); this.mode = "directory"; this.search = ""; this.status = kind === "learner" ? "active" : "all"; this.relatedPersonId = null; } if (precontract !== this.routedPrecontract) { this.routedPrecontract = precontract; this.mode = kind === "instructor" && precontract ? "precontract" : "directory"; } return `<section id="people-workspace" class="people-workspace" aria-label="${kindName(kind)} 명부 공동 원장">${this.content()}</section>`; }
  mount(host: HTMLElement, kind: PeopleKind) { this.root = host; this.setDirectoryKind(kind); host.classList.add("people-workspace"); this.paint(); }
  private ready(state = this.people.state()): state is PeopleState & { snapshot: NonNullable<PeopleState["snapshot"]> } { return state.phase === "ready" && !!state.snapshot; }
  private frozen() { const state = this.people.state(), lifecycle = this.options.lifecycle?.state(); return this.supplement.saving || this.localBusy || state.busy || !!lifecycle?.busy || state.mutationOutcome === "uncertain" || lifecycle?.mutationOutcome === "uncertain" || !!this.pending || !!this.lifecyclePending; }
  private editingFrozen() { return this.frozen() || !!this.lifecycleDraft; }
  private allowed(action: "read" | "write" | "delete", kind = this.kind) { return this.options.permissions ? this.options.permissions()?.[kind === "instructor" ? "instructors" : "learners"]?.[action] === true : true; }
  private canReadCategory(category: keyof AccessPermissions) { return !this.options.permissions || this.options.permissions()?.[category].read === true; }
  private lifecycleReady() { const state = this.options.lifecycle?.state(); return !!state && state.phase === "ready" && !!state.snapshot && state.snapshot.projectId === this.people.state().snapshot?.projectId; }
  private lifecycleKnown() { return !this.options.lifecycle || this.lifecycleReady(); }
  private deleted(id: string) { return this.lifecycleReady() && this.options.lifecycle!.state().snapshot!.records.some(row => row.id === id && row.deleted); }
  private canWrite(kind = this.kind) { return this.allowed("read", kind) && this.allowed("write", kind) && this.lifecycleKnown(); }
  private canAssign() { return this.allowed("read", "instructor") && this.lifecycleKnown() && (!this.options.permissions || this.options.permissions()?.programs.write === true); }
  private canImport() { const permissions = this.options.permissions?.(); return this.canWrite("instructor") && this.canWrite("learner") && (!this.options.permissions || !!permissions?.programs.write && !!permissions.enrollments.write); }
  private uncertain() { return !!this.pending && (this.people.state().mutationOutcome === "uncertain" || this.localUncertain) || !!this.lifecyclePending && (this.options.lifecycle?.state().mutationOutcome === "uncertain" || this.localUncertain); }
  private current(token: number) { return token === this.generation; }
  private draft() { const id = this.selected[this.kind]; return id ? this.drafts.get(id) : undefined; }
  private springAssignmentField() {
    return this.people.state().snapshot?.fields.find(field => field.id === springAssignmentId && field.data.kind === "instructor" && field.data.type === "multiline" && field.data.active);
  }
  private setupSpringAssignment() {
    if (this.kind !== "instructor" || this.mode !== "precontract" || this.editingFrozen() || !this.canWrite() || !this.ready()) return;
    if (this.people.state().snapshot!.fields.some(field => field.id === springAssignmentId)) return;
    const data: PeopleFieldData = { kind: "instructor", label: "2027-1 구두 배정 내용", type: "multiline", choices: [], active: true };
    const command = parsePeopleCommand({ type: "saveField", id: springAssignmentId, expectedRevision: 0, data });
    void this.execute({ command, requestId: crypto.randomUUID(), context: "field", id: springAssignmentId });
  }
  private instructorLedger() {
    if (!this.programsVerified()) return '<section class="pw-card"><p>공동 시간표를 확인하면 학기별 강의와 강사 연락처가 표시됩니다.</p></section>';
    const snapshot = this.people.state().snapshot!;
    const programs = this.operations.state().snapshot!.programs.filter(program => program.data.active);
    const termOf = ({academicYear, semester}: (typeof programs)[number]["data"]) => `${academicYear}-${semester}`;
    const terms = [...new Set(programs.map(program => termOf(program.data)))].sort().reverse();
    const term = terms.includes(this.instructorTerm) ? this.instructorTerm : terms[0];
    const instructors = new Map(snapshot.people.filter(person => person.kind === "instructor" && !this.deleted(person.id)).map(person => [person.id, person]));
    const assignments = new Map(snapshot.assignments.map(assignment => [assignment.programId, assignment.instructorId]));
    const engagementOrder = {external:0, internal:1, unspecified:2};
    const rows = programs.filter(program => termOf(program.data) === term).map(program => {
      const linkedId = assignments.get(program.id);
      const person = linkedId ? instructors.get(linkedId) : undefined;
      const name = person?.data.name || (!linkedId ? program.data.instructorName : "");
      return {program, person, name, engagement: person?.data.engagementType ?? "unspecified" as const};
    }).sort((a, b) => engagementOrder[a.engagement] - engagementOrder[b.engagement]
      || Number(!a.name) - Number(!b.name)
      || a.name.localeCompare(b.name, "ko")
      || compareEducationPrograms(a.program, b.program));
    const headings = ["연번","강사 구분","강의명","강사명","생년월일","휴대폰","이메일","계획 횟수","계획 수업시간","실제 횟수·시간","강의요일","교시","시작 시간","종료 시간","시작일","종료 예정일","진행(강)","7강 완료일","14강 완료일","결강일","보강계획","관리"];
    const cell = (value?: string | number) => `<td>${esc(value || "—")}</td>`;
    return `<section class="pw-card"><div class="pw-list-heading"><h2>학기별 강사 대장</h2>
      ${term ? `<label>기준 학기<select id="pw-instructor-term">${terms.map(value => `<option value="${esc(value)}" ${value === term ? "selected" : ""}>${esc(value.replace("-", "년 "))}학기</option>`).join("")}</select></label>` : ""}</div>
      <p>공동 시간표와 강사 명부를 연결해 표시합니다. 출강 실적, 결강·보강 및 등록된 날짜가 없는 일정은 ‘—’로 표시합니다.</p>
      <div class="pw-table-scroll" tabindex="0" aria-label="학기별 강사 대장"><table class="pw-integrated-ledger"><thead><tr>${headings.map(label => `<th scope="col">${label}</th>`).join("")}</tr></thead><tbody>
      ${rows.map(({program: {data}, person, name}, index) => {
        const dates = data.scheduleMode === "specific_dates" ? [...new Set(data.sessionDates)].sort() : [];
        const minutesAt = (time: string) => Number(time.slice(0,2)) * 60 + Number(time.slice(3,5));
        const minutes = (minutesAt(data.endTime) - minutesAt(data.startTime)) * dates.length;
        const plannedHours = minutes > 0 ? `${Math.floor(minutes / 60)}시간${minutes % 60 ? ` ${minutes % 60}분` : ""}` : "";
        const category = person && {internal:"내부",external:"외부",unspecified:"미정"}[person.data.engagementType];
        return `<tr>${cell(index + 1)}${cell(category)}<th scope="row">${esc(educationProgramTitle(data.title))}</th>
          ${cell(name)}${cell(person?.data.birthDate)}${cell(person?.data.phone)}${cell(person?.data.email)}
          ${cell(dates.length)}${cell(plannedHours)}${cell()}${cell(["","월","화","수","목","금","토","일"][data.weekday])}${cell(timetablePeriodLabels(data))}${cell(data.startTime)}${cell(data.endTime)}
          ${cell(dates[0])}${cell(dates.at(-1))}${cell()}${cell()}${cell()}${cell()}${cell()}
          <td>${person ? `<button type="button" data-pw-edit="${esc(person.id)}" ${this.editingFrozen() ? "disabled" : ""}>${this.canWrite() ? "상세·수정" : "상세보기"}</button>` : "명부 연결 전"}</td></tr>`;
      }).join("") || `<tr><td colspan="${headings.length}">등록된 학기별 강의가 없습니다.</td></tr>`}</tbody></table></div></section>`;
  }
  private precontractView() {
    const snapshot = this.people.state().snapshot!;
    const field = this.springAssignmentField();
    const draft = this.draft();
    const editor = draft && !this.deleted(draft.id) ? this.personForm(draft) : "";
    if (!field) {
      const exists = snapshot.fields.some(item => item.id === springAssignmentId);
      const setup = !exists && this.canWrite() ? `<button type="button" id="pw-precontract-setup" ${this.editingFrozen() ? "disabled" : ""}>배정 예정 항목 만들기</button>` : "";
      return `${editor}${this.instructorLedger()}<details class="pw-card"><summary>2027-1 구두 배정 관리</summary><p>명부에 구두 협의 내용을 기록하려면 배정 예정 항목이 필요합니다.${exists ? " 추가 항목 관리에서 이 항목의 사용 상태와 긴 글 유형을 확인하세요." : ""}</p>${setup}</details>`;
    }
    const people = sortDirectoryRows(snapshot.people.filter(person => person.kind === "instructor" && !this.deleted(person.id)), "name-asc");
    const rows = people.filter(person => String(person.data.extraValues[field.id] ?? "").trim());
    const disabled = this.editingFrozen() ? "disabled" : "";
    return `${editor}${this.instructorLedger()}<details class="pw-card"${draft ? " open" : ""}><summary>2027-1 구두 배정 관리</summary><p>구두로 협의한 과목, 요일·시간, 협의일을 강사 명부에 기록합니다.</p>
      ${this.canWrite() ? `<div class="pw-actions"><label>기존 강사 선택<select id="pw-precontract-person" ${disabled}><option value="">선택</option>${people.map(person => `<option value="${esc(person.id)}">${esc(person.data.name)}${person.data.phone ? ` · ${esc(person.data.phone.slice(-4))}` : ""}</option>`).join("")}</select></label></div>` : ""}
      ${rows.length ? `<div class="pw-table-scroll"><table><thead><tr><th>강사</th><th>구두 배정 내용</th><th>관리</th></tr></thead><tbody>${rows.map(person => `<tr><th scope="row">${esc(person.data.name)}</th><td>${esc(person.data.extraValues[field.id])}</td><td><button type="button" data-pw-edit="${esc(person.id)}" ${disabled}>${this.canWrite() ? "상세·수정" : "상세보기"}</button></td></tr>`).join("")}</tbody></table></div>` : "<p>등록된 배정 예정 강사가 없습니다.</p>"}</details>`;
  }
  private content() {
    const precontract = this.mode === "precontract";
    const state = this.people.state(), allowed = this.allowed("read"), ready = this.ready(state) && allowed, title = precontract ? "강사 통합 관리 대장" : this.kind === "instructor" ? "강사·계약" : "교육생";
    const message = this.notice || (this.lifecyclePending ? this.options.lifecycle?.state().message : "") || state.message;
    return `<header class="pw-heading"><div><p class="eyebrow">PEOPLE DIRECTORY</p><h1>${title}</h1><p>원본의 기본정보를 확인하고, 필요한 항목을 추가해 함께 수정·저장합니다.</p></div><div class="pw-actions"><button id="pw-refresh" type="button" ${state.busy || this.localBusy || state.phase === "disconnected" || !allowed ? "disabled" : ""}>명부 새로고침</button>${ready ? `<button id="pw-new" type="button" class="primary" ${this.editingFrozen() || !this.canWrite() || precontract && !this.springAssignmentField() ? "disabled" : ""}>${precontract ? "새 예정 강사 등록" : kindName(this.kind) + " 등록"}</button>` : '<button type="button" data-go="내 계정">로그인·프로젝트 확인</button>'}</div></header><p id="pw-notice" class="pw-notice" role="status" aria-live="polite">${esc(message)}</p>${this.kind === "learner" ? '<section class="pw-learning-overview" aria-label="교육생 학습현황"><h2>학습현황</h2><div><span>출석률 <strong>출결 원장 연결 전</strong></span><span>이수율 <strong>출석 60% 이상 · 출결 연동 전</strong></span><span>중도탈락 <strong>근로·입원·개인사유 · 이력 연결 전</strong></span><span>수강 변경 <strong>배정 변경 이력 연결 예정</strong></span></div><p>명부 상태와 배정 종료만으로 중도탈락·이수를 판정하지 않습니다. 개인별·학기별 통계는 확인된 수강·출결 이력으로 연결합니다.</p><p>2027학년도 교육생 사진 전체 등록 예정 · 보호 보관과 교육생별 연결, 명찰 활용을 후속 반영합니다. 현재 사진 등록은 완료되지 않았습니다.</p></section>' : ""}
      ${this.kind === "instructor" && ready && !precontract ? instructorDocumentsSummary() : ""}
      ${!ready ? `<p class="pw-empty">${!allowed ? "이 분류의 명부 열람 권한이 없습니다. 계정·권한 담당자에게 확인해 주세요." : state.phase === "loading" ? "현재 프로젝트의 운영 권한을 확인하고 있습니다. 확인 전에는 명부를 표시하지 않습니다." : "로그인과 현재 프로젝트 운영 권한을 확인한 뒤 명부를 이용할 수 있습니다. 확인되지 않은 명부를 빈 목록으로 표시하지 않습니다."}</p>${allowed && this.uncertain() ? this.retryView() : ""}` : `<p class="pw-scope">명부 등록은 로그인 계정이나 권한을 생성하지 않습니다. 교육생은 업무 명부로만 관리하며 교육생 로그인 계정을 만들지 않습니다. 미입력 값은 추정하지 않습니다.</p>${!this.canWrite() ? '<p class="pw-permission-note">현재는 열람 권한으로 정보를 확인합니다. 등록·수정·추가 항목 관리는 수정 권한이 필요합니다.</p>' : ""}<nav class="pw-tabs" aria-label="명부 작업"><button type="button" data-pw-mode="directory" aria-pressed="${this.mode === "directory"}" ${this.editingFrozen() ? "disabled" : ""}>명부·정보 수정</button>${this.kind === "instructor" && this.routedPrecontract === undefined ? `<button type="button" data-pw-mode="precontract" aria-pressed="${precontract}" ${this.editingFrozen() ? "disabled" : ""}>2027-1 배정 예정</button>` : ""}<button type="button" data-pw-mode="fields" aria-pressed="${this.mode === "fields"}" ${this.editingFrozen() || !this.canWrite() ? "disabled" : ""}>추가 항목 관리</button><button type="button" data-pw-mode="import" aria-pressed="${this.mode === "import"}" ${this.editingFrozen() || !this.canImport() ? "disabled" : ""}>명부 가져오기</button>${this.options.lifecycle ? `<button type="button" data-pw-mode="trash" aria-pressed="${this.mode === "trash"}" ${this.editingFrozen() ? "disabled" : ""}>삭제함</button>` : ""}</nav>${this.uncertain() ? this.retryView() : ""}${!this.lifecycleKnown() ? `<aside class="pw-empty"><p>삭제 상태를 확인하기 전에는 명부 목록과 편집을 열지 않습니다. 삭제 상태 조회 실패를 빈 명부로 표시하지 않습니다.</p><button type="button" id="pw-lifecycle-refresh" ${this.options.lifecycle?.state().busy ? "disabled" : ""}>삭제 상태 다시 확인</button></aside>` : `${this.lifecycleForm()}${this.mode === "directory" ? this.directoryView() : precontract ? this.precontractView() : this.mode === "trash" ? this.trashView() : this.mode === "fields" ? this.fieldsView() : this.canImport() ? this.importView() : '<p class="pw-empty">가져오기에 필요한 강사·교육생·프로그램·수강배정 수정 권한을 확인해 주세요.</p>'}`}`}`;
  }
  private retryView() { return '<aside class="pw-retry"><p>이전 저장 결과가 미확인입니다. 입력은 이 창에 보관하며 같은 요청으로 먼저 확인합니다.</p><button id="pw-retry" type="button">같은 요청으로 결과 확인</button></aside>'; }
  private disability(person: PersonRecord) { return learnerDisability(person,this.people.state().snapshot?.fields||[]); }
  private disabilityTypes(person: PersonRecord) {
    return this.disability(person).split(/[,，·、;/\n]/u).map(value => value.trim()).filter(Boolean);
  }
  private matchesDisability(person: PersonRecord) {
    if (!this.disabilityFilter) return true;
    const types = this.disabilityTypes(person);
    return this.disabilityFilter === "missing" ? !types.length : types.includes(this.disabilityFilter.slice(5));
  }
  private disabilityFilterView(types: readonly string[]) {
    return `<label>장애유형<select id="pw-disability-filter"><option value="" ${!this.disabilityFilter ? "selected" : ""}>전체</option>${types.map(type => `<option value="type:${esc(type)}" ${this.disabilityFilter === `type:${type}` ? "selected" : ""}>${esc(type)}</option>`).join("")}<option value="missing" ${this.disabilityFilter === "missing" ? "selected" : ""}>미입력</option></select></label>`;
  }
  private matches(person: PersonRecord) { return !this.search.trim() || [person.data.name, person.data.phone, this.kind === "instructor" ? person.data.email : "", this.kind === "learner" ? this.disability(person) : person.institutionNumber || ""].join(" ").toLocaleLowerCase("ko-KR").includes(this.search.trim().toLocaleLowerCase("ko-KR")); }
  private filtersView(includeStatus: boolean, disabilityTypes?: readonly string[]) {
    return `<div class="pw-filters${disabilityTypes ? " pw-filters-learner" : includeStatus ? "" : " pw-filters-two"}"><label>${includeStatus ? "명부 검색" : "삭제함 검색"}<input id="pw-search" type="search" value="${esc(this.search)}" placeholder="이름·연락처·장애유형"></label>${includeStatus ? `<label>명부 상태<select id="pw-status"><option value="all" ${this.status === "all" ? "selected" : ""}>전체</option><option value="active" ${this.status === "active" ? "selected" : ""}>재원</option><option value="inactive" ${this.status === "inactive" ? "selected" : ""}>휴원</option></select></label>` : ""}${disabilityTypes ? this.disabilityFilterView(disabilityTypes) : ""}<label>목록 정렬<select id="pw-order">${this.sortOptions.map(option => `<option value="${option.value}" ${this.order === option.value ? "selected" : ""}>${option.label}</option>`).join("")}</select></label></div>${this.order.startsWith("imported-") ? '<p class="pw-help">원본 반입일은 함께배움에서 가져온 날짜입니다. 직접 등록한 명부의 등록일을 추정하지 않으며, 날짜가 없는 정보는 뒤에 표시합니다.</p>' : this.order.startsWith("age-") ? '<p class="pw-help">한국 시간의 오늘을 기준으로 만 나이를 표시합니다. 생년월일이 없거나 확인이 필요한 정보는 나이순에서 뒤에 표시합니다.</p>' : ""}`;
  }
  private programsVerified() {
    const state = this.operations.state();
    return this.canReadCategory("programs") && state.phase === "ready" && !!state.snapshot && state.snapshot.projectId === this.people.state().snapshot?.projectId;
  }
  private relatedInfoView() {
    const person = this.people.state().snapshot?.people.find(p => p.id === this.relatedPersonId && p.kind === this.kind);
    if (!person || this.deleted(person.id)) return "";
    const operations = this.operations.state(), valid = this.programsVerified(), programmes = valid ? operations.snapshot!.programs : [];
    let content = "";
    if (!valid || person.kind === "learner" && !this.canReadCategory("enrollments")) {
      content = `<p class="pw-empty">${!this.canReadCategory("programs") || person.kind === "learner" && !this.canReadCategory("enrollments") ? "연결 업무의 열람 권한이 없어 프로그램·수강 정보를 표시하지 않습니다." : "이 프로젝트의 연결 정보를 아직 확인하지 못했습니다. 미확인 연결을 0건으로 표시하지 않습니다."}</p>${this.canReadCategory("programs") && (person.kind === "instructor" || this.canReadCategory("enrollments")) ? `<button type="button" id="pw-related-refresh" ${operations.busy || this.localBusy ? "disabled" : ""}>연결 정보 다시 확인</button>` : ""}`;
    } else if (person.kind === "instructor") {
      const links = this.people.state().snapshot!.assignments.filter(link => link.instructorId === person.id), known = links.map(link => ({ link, program: programmes.find(p => p.id === link.programId) }));
      content = `<h3>담당 프로그램 ${links.length}개 연결</h3>${known.some(row => !row.program) ? '<p class="pw-help">일부 연결 프로그램의 세부정보를 확인하지 못했습니다.</p>' : ""}${links.length ? `<div class="pw-table-scroll"><table><caption>선택한 강사와 연결된 프로그램</caption><thead><tr><th>프로그램</th><th>학기·편성</th><th>장소</th><th>운영 상태</th></tr></thead><tbody>${known.map(({ program }) => program ? `<tr><th scope="row">${esc(educationProgramTitle(program.data.title))}</th><td>${program.data.academicYear}년 ${program.data.semester}학기<small>${["", "월", "화", "수", "목", "금", "토", "일"][program.data.weekday]}요일 ${esc(program.data.startTime)}–${esc(program.data.endTime)}</small></td><td>${esc(program.data.room || "미입력")}</td><td>${program.data.active ? "활성" : "비활성"}</td></tr>` : '<tr><td colspan="4">연결 프로그램 세부정보 미확인</td></tr>').join("")}</tbody></table></div>` : '<p>현재 확인된 담당 프로그램 연결이 없습니다.</p>'}`;
    } else {
      const enrollments = operations.snapshot!.enrollments.filter(row => row.data.learnerId === person.id), names = { active: "배정", waitlisted: "대기", withdrawn: "종료" };
      content = `<h3>수강배정 ${enrollments.length}건 확인</h3>${enrollments.length ? `<div class="pw-table-scroll"><table><caption>선택한 교육생의 프로그램별 수강배정</caption><thead><tr><th>프로그램</th><th>배정 상태</th><th>배정 기간</th></tr></thead><tbody>${enrollments.map(row => { const programme = programmes.find(p => p.id === row.data.programId); return `<tr><th scope="row">${esc(educationProgramTitle(programme?.data.title || "연결 프로그램 정보 미확인"))}</th><td>${names[row.data.status]}</td><td>${esc(row.data.assignedFrom || "시작일 미입력")} ~ ${esc(row.data.assignedTo || "종료일 미입력")}</td></tr>`; }).join("")}</tbody></table></div>` : '<p>현재 확인된 수강배정이 없습니다.</p>'}`;
    }
    return `<section class="pw-card pw-related" aria-label="선택한 명부 관련정보"><div class="pw-list-heading"><h2>${esc(person.data.name)} 관련정보</h2><button type="button" id="pw-related-close">관련정보 닫기</button></div>${person.kind === "learner" ? `<p>${esc(directoryAgeLabel(person.data.birthDate))}</p>` : ""}<p class="pw-help">현재 프로젝트에서 열람이 허용된 실제 연결을 확인합니다. 이름이 같은 사람의 정보를 합치지 않습니다.</p>${content}</section>`;
  }
  private directoryView() {
    const snapshot = this.people.state().snapshot!, draft = this.draft(), all = snapshot.people.filter(p => p.kind === this.kind && !this.deleted(p.id)), today = seoulToday(), learner = this.kind === "learner";
    const disabilityTypes = learner ? [...new Set(all.flatMap(person => this.disabilityTypes(person)))].sort((a, b) => a.localeCompare(b, "ko")) : undefined;
    const rows = sortDirectoryRows(all.filter(p => (this.status === "all" || p.data.status === this.status) && this.matches(p) && (!learner || this.matchesDisability(p))), this.order, today);
    const stored = [...this.drafts.values()].filter(d => d.kind === this.kind && !this.deleted(d.id) && d.id !== draft?.id && JSON.stringify(d.data) !== d.initial);
    return `${stored.length ? `<aside class="pw-retry"><p>이 창에 보관 중인 편집 ${stored.length}건</p><div class="pw-actions">${stored.map(d => `<button type="button" data-pw-resume="${esc(d.id)}" ${this.editingFrozen() ? "disabled" : ""}>${esc(d.data.name || "새 명부")} 편집 계속</button>`).join("")}</div></aside>` : ""}${draft && !this.deleted(draft.id) ? this.personForm(draft) : ""}${this.relatedInfoView()}${this.kind === "learner" ? this.supplement.view() : ""}<div id="pw-badge-host"></div><section class="pw-card"><div class="pw-list-heading"><h2>${kindName(this.kind)} 명부</h2><span>${rows.length}명 표시 / ${all.length}명 등록</span></div>${this.filtersView(true, disabilityTypes)}${this.kind === "learner" ? learnerDashboard(all,rows,snapshot.fields) : ""}<div class="pw-table-scroll" tabindex="0" aria-label="명부 요약 표"><table class="${this.kind === "instructor" ? "pw-instructor-table" : "pw-learner-table"}"><caption>${kindName(this.kind)} 정보와 보완 현황</caption><thead><tr><th>${this.kind === "learner" ? "이름" : "강사명"}</th>${learner ? "<th>장애유형</th>" : ""}${this.kind === "instructor" ? "<th>평생교육 영역·연결 프로그램</th>" : "<th>생년월일<br>만 나이</th>"}<th>연락처</th>${this.kind === "learner" ? "<th>보호자·첫 등록일</th>" : ""}<th>상태</th><th>관리</th></tr></thead><tbody>${rows.map(p => `<tr data-pw-person="${esc(p.id)}"><th scope="row">${esc(p.data.name)}</th>${learner ? `<td>${esc(this.disability(p) || "미입력")}</td>` : ""}${this.kind === "instructor" ? `<td>${esc(p.data.specialty || "영역 미선택")}<small>${this.programsVerified() ? `프로그램 ${snapshot.assignments.filter(a => a.instructorId === p.id).length}개 연결` : "프로그램 연결 미확인"}</small></td>` : `<td>${esc(p.data.birthDate || "생년월일 미입력")}${p.data.birthDate ? `<small>${esc(directoryAgeLabel(p.data.birthDate, today))}</small>` : ""}</td>`}<td>${esc(p.data.phone || "실제 연락처 미입력")}${this.kind === "instructor" ? `<small>${esc(p.data.email || "이메일 미입력")}</small>` : ""}${!p.data.phone && p.source?.maskedPhone ? `<small>원본 표시: ${esc(p.source.maskedPhone)} · 실제 번호 아님</small>` : ""}</td>${this.kind === "learner" ? `<td>${esc(p.data.guardianName || "보호자 미입력")}<small>${esc(p.data.startDate || "첫 등록일 미입력")}</small></td>` : ""}<td>${p.data.status === "active" ? "재원" : "휴원"}${this.kind === "instructor" ? `<small>강사 구분: ${{internal:"내부",external:"외부",unspecified:"미정"}[p.data.engagementType]}</small>` : ""}</td><td><div class="pw-actions"><button type="button" data-pw-edit="${esc(p.id)}" ${this.editingFrozen() ? "disabled" : ""}>${this.canWrite() ? "상세·수정" : "상세보기"}</button>${this.kind === "learner" && p.data.status === "active" ? `<button type="button" data-pw-badge="${esc(p.id)}">명찰·QR</button>` : ""}<button type="button" data-pw-related="${esc(p.id)}" ${this.editingFrozen() ? "disabled" : ""}>관련정보</button>${this.options.lifecycle ? `<button type="button" class="pw-danger" data-pw-delete="${esc(p.id)}" ${this.editingFrozen() || !this.lifecycleReady() || !this.allowed("delete") ? "disabled" : ""}>삭제</button>` : ""}</div><small>정보 버전 ${p.revision}${p.baseRevision !== null ? ` · 명부 버전 ${p.baseRevision}` : ""}</small></td></tr>`).join("") || `<tr><td colspan="${learner ? 7 : 5}">조회 범위와 조건에 맞는 등록 정보가 없습니다.</td></tr>`}</tbody></table></div></section>`;
  }
  private trashView() {
    if (!this.lifecycleReady()) return '<p class="pw-empty">삭제 상태를 확인한 뒤 삭제함을 열 수 있습니다.</p>';
    const snapshot = this.people.state().snapshot!, records = this.options.lifecycle!.state().snapshot!.records, rows = sortDirectoryRows(snapshot.people.filter(p => p.kind === this.kind && this.deleted(p.id) && this.matches(p)), this.order);
    return `<section class="pw-card pw-trash"><h2>${kindName(this.kind)} 삭제함</h2><p>일반 명부와 신규 배정에서 제외된 정보입니다. 기관 번호와 기존 업무 이력은 보존합니다. 복구해도 기존 배정이나 강사 계정 접근을 자동으로 되살리지 않습니다.</p>${this.filtersView(false)}<div class="pw-table-scroll"><table><caption>삭제한 ${kindName(this.kind)} 명부</caption><thead><tr><th>이름·장애유형</th><th>삭제 사유·시각</th><th>삭제 상태 버전</th><th>복구</th></tr></thead><tbody>${rows.map(p => { const r = records.find(r => r.id === p.id)!; return `<tr data-pw-person="${esc(p.id)}"><th scope="row">${esc(p.data.name)}</th><td>${esc(r.reason)}<small>${esc(dateLabel(r.changedAt))}</small></td><td>${r.revision}</td><td><button type="button" data-pw-restore="${esc(p.id)}" ${this.editingFrozen() || !this.allowed("delete") ? "disabled" : ""}>복구</button></td></tr>`; }).join("") || '<tr><td colspan="4">조회 조건에 맞는 삭제 정보가 없습니다.</td></tr>'}</tbody></table></div></section>`;
  }
  private lifecycleForm() {
    const draft = this.lifecycleDraft;
    if (!draft || draft.command.kind !== this.kind) return "";
    const row = this.people.state().snapshot?.people.find(p => p.id === draft.command.id), action = draft.command.type === "delete" ? "삭제" : "복구", frozen = this.frozen(), canSubmit = this.lifecycleReady() && this.allowed("delete", draft.command.kind) && draft.confirmed && !!draft.command.reason.trim() && !frozen;
    const detail = draft.command.kind === "learner" ? "삭제하면 진행 중인 수강배정은 종료하고 새 배정·배부 대상에서 제외합니다. 기관 번호와 기존 수강·물품·반납 이력은 보존합니다. 복구 후에는 필요한 수강배정을 별도로 확인해야 합니다." : "삭제하면 연결 계정의 프로그램 접근을 중지합니다. 강사 명부를 복구해도 계정 연결과 접근은 자동 복구되지 않으며 운영자의 재승인이 필요합니다.";
    return `<section class="pw-card pw-lifecycle" role="region" aria-label="명부 ${action} 확인"><h2>${esc(row?.data.name || "선택한 명부")} ${action} 확인</h2><p>${draft.command.type === "restore" ? "삭제 전의 명부 활성·비활성 상태로 복구합니다. 이전 수강배정과 계정 연결은 자동으로 복원하지 않습니다." : detail}</p><form id="pw-lifecycle-form"><fieldset ${frozen ? "disabled" : ""}><legend>${kindName(draft.command.kind)} ${action} 사유와 영향 확인</legend><label>${action} 사유<textarea id="pw-lifecycle-reason" required maxlength="1000" rows="3">${esc(draft.command.reason)}</textarea></label><label class="pw-check"><input type="checkbox" id="pw-lifecycle-confirm" ${draft.confirmed ? "checked" : ""}>${action} 대상과 업무 이력·접근권한에 미치는 영향을 확인했습니다.</label></fieldset><div class="pw-actions"><button type="submit" id="pw-lifecycle-save" class="${draft.command.type === "delete" ? "pw-danger" : "primary"}" ${canSubmit ? "" : "disabled"}>확인한 명부 ${action}</button><button type="button" id="pw-lifecycle-cancel" ${frozen ? "disabled" : ""}>취소</button>${this.options.lifecycle?.state().mutationOutcome === "conflict" ? '<button type="button" id="pw-lifecycle-compare">최신 명부·삭제 상태 대조</button>' : ""}</div></form>${draft.comparison ? `<aside class="pw-comparison"><p>현재 정보 버전 ${draft.comparison.expectedPersonRevision} · 명부 버전 ${draft.comparison.expectedBaseRevision ?? "해당 없음"} · 삭제 상태 버전 ${draft.comparison.expectedRevision}을 확인했습니다.</p><button type="button" id="pw-lifecycle-rebase">최신 상태 기준으로 사유 유지</button></aside>` : ""}</section>`;
  }
  private input(name: keyof PeopleData, label: string, value: string, type = "text", max = 120) { return `<label>${label}<input id="pw-person-${name}" name="${name}" data-pw-value="${name}" type="${type}" value="${esc(value)}" maxlength="${max}" ${name === "name" ? "required" : ""}></label>`; }
  private showBirthDate(kind: PeopleKind) { return kind === "learner" || this.canWrite(kind); }
  private instructorRegistrationFields(draft: PersonDraft) {
    const d = draft.data;
    const gender = instructorGender(d.gender);
    const knownArea = educationAreas.some(area => area === d.specialty);
    return `<legend>강사 식별·연락</legend><div class="pw-source" data-pw-application><label>강사지원서에서 읽기<input type="file" accept=".hwp,.hwpx"></label><output aria-live="polite"></output><div data-pw-application-preview hidden></div><button type="button" hidden>확인한 지원서 정보 반영</button></div><div class="pw-grid">
      ${this.input("name", "성명", d.name)}${this.input("phone", "실제 전화번호", d.phone, "tel", 80)}
      <label>성별<select id="pw-person-gender" name="gender" data-pw-value="gender" required><option value="" ${!gender ? "selected" : ""} disabled>선택</option><option value="남" ${gender === "남" ? "selected" : ""}>남</option><option value="여" ${gender === "여" ? "selected" : ""}>여</option></select></label>
      <label>강사 구분<select id="pw-person-engagementType" data-pw-value="engagementType"><option value="unspecified" ${d.engagementType === "unspecified" ? "selected" : ""}>미정</option><option value="internal" ${d.engagementType === "internal" ? "selected" : ""}>내부</option><option value="external" ${d.engagementType === "external" ? "selected" : ""}>외부</option></select></label>
      <label>명부 상태<select id="pw-person-status" data-pw-value="status" name="status"><option value="active" ${d.status === "active" ? "selected" : ""}>활동 중</option><option value="inactive" ${d.status === "inactive" ? "selected" : ""}>활동 종료</option></select></label>
      ${this.showBirthDate(draft.kind) ? this.input("birthDate", "생년월일 · 미입력 가능", d.birthDate, "date", 10) : ""}
      ${this.input("email", "이메일", d.email, "email", 254)}
      ${this.input("startDate", "명부 활동 시작일", d.startDate, "date", 10)}${this.input("endDate", "명부 활동 종료일", d.endDate, "date", 10)}
      <label>평생교육 6대 영역<select id="pw-person-specialty" name="specialty" data-pw-value="specialty"><option value="" ${!knownArea ? "selected" : ""}>영역 선택</option>${educationAreas.map(area => `<option value="${area}" ${d.specialty === area ? "selected" : ""}>${area}</option>`).join("")}</select>${d.specialty && !knownArea ? `<small>기존 전문분야: ${esc(d.specialty)}</small>` : ""}</label>
      </div><details class="pw-source"><summary>주소·자격·경력</summary>
      ${this.input("address", "주소", d.address, "text", 500)}${this.instructorEvidenceInput("address", "초본에서 주소 읽기")}
      <label>자격·경력 요약<textarea id="pw-person-qualifications" data-pw-value="qualifications" maxlength="2000" rows="3">${esc(d.qualifications)}</textarea></label>
      ${this.instructorEvidenceInput("qualifications", "자격증·경력증명서에서 요약 만들기")}</details>
      <label>기타 특이사항<textarea id="pw-person-notes" data-pw-value="notes" maxlength="1000" rows="2">${esc(d.notes)}</textarea></label>`;
  }
  private instructorAssignmentInputs(field: PeopleField, value: PeopleValue | undefined) {
    const assignment = splitInstructorAssignment(String(value ?? ""));
    return `${(Object.keys(instructorSubjectLabels) as InstructorSubjectKey[]).map(key =>
      `<label>${instructorSubjectLabels[key]}<input id="pw-instructor-${key}" data-pw-assignment-part="${key}" maxlength="120" value="${esc(assignment[key])}"></label>`).join("")}
      <label>${esc(field.data.label)}<textarea id="pw-extra-${esc(field.id)}" data-pw-assignment-part="notes" maxlength="4000" rows="3">${esc(assignment.notes)}</textarea></label>`;
  }
  private wireInstructorApplication(root: HTMLElement) {
    const subjects = {
      subject: root.querySelector<HTMLInputElement>("#pw-instructor-subject"),
      preferredSecond: root.querySelector<HTMLInputElement>("#pw-instructor-preferredSecond"),
      preferredThird: root.querySelector<HTMLInputElement>("#pw-instructor-preferredThird"),
    };
    const notes = root.querySelector<HTMLTextAreaElement>('[data-pw-assignment-part="notes"]');
    const writeAssignment = () => {
      const draft = this.draft();
      if (!notes || !draft || !this.canWrite(draft.kind) || this.editingFrozen()) return;
      draft.data.extraValues[springAssignmentId] = formatInstructorAssignment({
        subject: subjects.subject?.value ?? "", preferredSecond: subjects.preferredSecond?.value ?? "", preferredThird: subjects.preferredThird?.value ?? "",
      }, notes.value);
    };
    for (const input of [...Object.values(subjects), notes]) if (input) input.oninput = writeAssignment;
    const panel = root.querySelector<HTMLElement>("[data-pw-application]");
    if (!panel) return;
    const fileInput = panel.querySelector<HTMLInputElement>("input")!;
    const status = panel.querySelector<HTMLOutputElement>("output")!;
    const preview = panel.querySelector<HTMLElement>("[data-pw-application-preview]")!;
    const apply = panel.querySelector<HTMLButtonElement>("button")!;
    let sequence = 0;
    fileInput.onchange = async () => {
      const request = ++sequence;
      const draft = this.draft(), file = fileInput.files?.[0];
      fileInput.value = "";
      preview.replaceChildren();
      preview.hidden = apply.hidden = true;
      apply.onclick = null;
      if (!file || !draft || !this.canWrite(draft.kind) || this.editingFrozen()) return;
      const current = () => request === sequence && panel.isConnected && this.draft() === draft && this.canWrite(draft.kind);
      status.textContent = "강사지원서를 읽는 중입니다.";
      try {
        const { readInstructorApplicationHwp } = await import("./instructor-application-hwp");
        const values = await readInstructorApplicationHwp(file);
        if (!current()) return;
        const labels = { name: "성명", phone: "전화번호", gender: "성별", email: "이메일", ...instructorSubjectLabels } as const;
        type ApplicationKey = keyof typeof labels;
        const isSubject = (key: ApplicationKey): key is InstructorSubjectKey => Object.hasOwn(subjects, key);
        const fields = (Object.keys(labels) as ApplicationKey[]).filter(key => values[key] && (!isSubject(key) || subjects[key]));
        if (!fields.length) { status.textContent = "지원서에서 입력 항목을 확인하지 못했습니다. 직접 입력해 주세요."; return; }
        const choices = fields.map(key => {
          const option = document.createElement("label");
          option.className = "pw-check";
          const check = document.createElement("input");
          check.type = "checkbox";
          check.checked = isSubject(key) ? !subjects[key]?.value.trim() : !draft.data[key].trim();
          option.append(check, `${labels[key]}: ${values[key]}`);
          preview.append(option);
          return { key, check };
        });
        preview.hidden = apply.hidden = false;
        status.textContent = values.gender ? "원본과 대조한 항목을 선택해 주세요." : "원본과 대조한 항목을 선택해 주세요. 성별은 확인된 값이 없어 직접 선택해야 합니다.";
        apply.onclick = () => {
          if (!current() || this.editingFrozen()) return;
          const checked = choices.filter(({ check }) => check.checked);
          if (!checked.length) { status.textContent = "반영할 항목을 선택해 주세요."; return; }
          for (const { key } of checked) {
            const value = values[key]!;
            if (isSubject(key)) { const control = subjects[key]; if (control) control.value = value; writeAssignment(); continue; }
            const control = root.querySelector<HTMLInputElement | HTMLSelectElement>(`[data-pw-value="${key}"]`);
            if (control) draft.data[key] = control.value = value;
          }
          status.textContent = "선택한 항목을 입력칸에 반영했습니다. 확인한 뒤 명부를 저장하세요.";
          preview.replaceChildren();
          preview.hidden = apply.hidden = true;
        };
      } catch {
        if (current()) status.textContent = "지원서를 읽지 못했습니다. HWP·HWPX 파일을 다시 선택하거나 직접 입력해 주세요.";
      }
    };
  }
  private instructorEvidenceInput(field: "address" | "qualifications", label: string) {
    return `<div class="pw-source" data-pw-evidence="${field}"><label>${label}<input type="file" accept="application/pdf,image/png,image/jpeg,image/webp" ${field === "qualifications" ? "multiple" : ""}></label>
      <p class="pw-help">PDF·이미지는 이 브라우저에서 읽습니다. 판독 결과를 확인한 뒤 입력칸에 반영할 수 있습니다.</p><output aria-live="polite"></output><p data-pw-evidence-preview hidden></p><button type="button" hidden>확인한 내용 반영</button></div>`;
  }
  private wireInstructorEvidence(root: HTMLElement) {
    root.querySelectorAll<HTMLElement>("[data-pw-evidence]").forEach(panel => {
      const field = panel.dataset.pwEvidence === "address" ? "address" : "qualifications";
      const input = panel.querySelector<HTMLInputElement>("input")!;
      const status = panel.querySelector<HTMLOutputElement>("output")!;
      const preview = panel.querySelector<HTMLElement>("[data-pw-evidence-preview]")!;
      const apply = panel.querySelector<HTMLButtonElement>("button")!;
      let reading: AbortController | undefined;
      input.onchange = async () => {
        reading?.abort();
        preview.hidden = apply.hidden = true;
        preview.textContent = status.textContent = "";
        apply.onclick = null;
        const draft = this.draft();
        const files = Array.from(input.files ?? []);
        input.value = "";
        if (!draft || draft.kind !== "instructor" || !this.canWrite(draft.kind) || this.editingFrozen() || !files.length) return;
        if (files.length > 5) { status.textContent = "한 번에 최대 5개 파일을 선택해 주세요."; return; }
        const controller = new AbortController();
        reading = controller;
        const current = () => !controller.signal.aborted && panel.isConnected && this.draft() === draft && this.canWrite(draft.kind);
        status.textContent = "문서를 읽는 중입니다.";
        try {
          const { BrowserReceiptOCR } = await import("./receipt-ocr");
          const reader = new BrowserReceiptOCR();
          const values = [];
          for (const file of files) {
            if (!current()) return;
            const text = await reader.readDocumentText(file, controller.signal);
            values.push(field === "address" ? residenceAddress(text) : credentialSummary(text));
          }
          if (!current()) return;
          const result = [...new Set(values.flatMap(value => value.split("\n")).filter(Boolean))].join("\n");
          if (!result || result.length > (field === "address" ? 500 : 2000)) {
            status.textContent = "입력할 내용을 확인하지 못했습니다. 원본을 확인하고 직접 입력해 주세요.";
            return;
          }
          status.textContent = "아래 판독 결과를 원본과 대조해 주세요.";
          preview.textContent = result;
          preview.hidden = apply.hidden = false;
          apply.onclick = () => {
            if (!current() || this.editingFrozen()) return;
            const target = root.querySelector<HTMLInputElement | HTMLTextAreaElement>(`[data-pw-value="${field}"]`);
            if (!target) return;
            const next = field === "qualifications"
              ? [...new Set([...(draft.data.qualifications || "").split("\n"), ...result.split("\n")].filter(Boolean))].join("\n") : result;
            if (next.length > 2000) { status.textContent = "요약은 2,000자까지 입력할 수 있습니다. 기존 내용을 정리한 뒤 반영해 주세요."; return; }
            draft.data[field] = target.value = next;
            status.textContent = "입력칸에 반영했습니다. 확인한 뒤 명부를 저장하세요.";
            preview.hidden = apply.hidden = true;
            preview.textContent = "";
          };
        } catch {
          if (current()) status.textContent = "문서를 읽지 못했습니다. 직접 입력할 수 있습니다.";
        }
      };
    });
  }
  private instructorPaymentLink(person?: PersonRecord) {
    const external = person?.data.engagementType === "external";
    const term = this.mode === "precontract" ? "&amp;paymentYear=2027&amp;paymentSemester=1" : "";
    return `<section class="pw-card pw-payment-setup" aria-label="강사비 지급 준비"><div class="pw-list-heading"><h3>강사비 지급 준비</h3>
      ${external ? `<a class="admin-button" data-pw-payment-link href="?view=finance-instructor-pay&amp;paymentInstructor=${encodeURIComponent(person.id)}${term}">이 강사 계약·지급계좌 입력</a>` : ""}</div>
      <dl><dt>배정</dt><dd>담당 과목 · 강사 유형</dd><dt>학기 계약</dt><dd>계약기간 · 단가 · 공제 유형</dd><dt>지급계좌</dt><dd>지급은행 · 계좌번호 · 예금주</dd><dt>지급 근거</dt><dd>실제 출강 · 인정시간 · 확인한 증빙</dd></dl>
      <p class="pw-help">${external ? "계약과 계좌는 선택한 강사의 보호 원장에서 관리합니다." : "외부강사로 명부에 저장하면 이 강사의 학기 계약과 보호 지급계좌로 이동할 수 있습니다."}</p></section>`;
  }
  private personForm(draft: PersonDraft) {
    const person = this.people.state().snapshot!.people.find(p => p.id === draft.id), d = draft.data, fields = this.people.state().snapshot!.fields.filter(f => f.data.kind === draft.kind), active = fields.filter(f => f.data.active), retired = fields.filter(f => !f.data.active && Object.hasOwn(d.extraValues, f.id));
    return `<section class="pw-card pw-editor" aria-label="${kindName(draft.kind)} 정보 수정"><h2>${draft.revision || draft.baseRevision ? "정보 수정" : "새 정보 등록"}</h2>${person?.institutionNumber ? `<p>기관 교육생 번호 <strong>${esc(person.institutionNumber)}</strong> · 변경되지 않는 식별 번호입니다.</p>` : draft.kind === "learner" ? "<p>기관 번호는 최초 저장 시 서버에서 부여합니다.</p>" : ""}${person?.source ? `<details class="pw-source"><summary>가져온 원본과 미입력 값 확인</summary><dl><dt>출처</dt><dd>함께배움 앱</dd><dt>원본 식별자</dt><dd>${esc(person.source.id)}</dd><dt>원본 revision·가져온 시각</dt><dd>${person.source.revision} · ${esc(dateLabel(person.source.importedAt))}</dd><dt>원본에 표시된 연락처</dt><dd>${esc(person.source.maskedPhone || "미제공")}</dd></dl><p>마스킹된 번호를 실제 전화번호로 복원하지 않습니다. 확인한 실제 연락처는 아래 별도 항목에 입력하세요. 원본을 다시 가져와도 수정한 정보를 자동으로 덮지 않습니다. 행정망에서 수정한 값은 함께배움 원본에 자동 반영되지 않습니다.</p></details>` : ""}
      <form id="pw-person-form"><fieldset ${this.editingFrozen() || !this.canWrite(draft.kind) ? "disabled" : ""}>${draft.kind === "instructor" ? this.instructorRegistrationFields(draft) : `<legend>기본정보</legend><div class="pw-grid">
        ${this.input("name", "성명", d.name)}${this.input("phone", "실제 전화번호", d.phone, "tel", 80)}
        ${this.input("gender", "성별 · 미입력 가능", d.gender, "text", 40)}${this.input("birthDate", "생년월일 · 미입력 가능", d.birthDate, "date", 10)}
        <label>명부 상태<select id="pw-person-status" data-pw-value="status" name="status"><option value="active" ${d.status === "active" ? "selected" : ""}>재원</option><option value="inactive" ${d.status === "inactive" ? "selected" : ""}>휴원</option></select></label>
        ${this.input("address", "주소", d.address, "text", 500)}${this.input("guardianName", "보호자 성명", d.guardianName)}
        ${this.input("guardianPhone", "보호자 연락처", d.guardianPhone, "tel", 80)}${this.input("guardianRelationship", "보호자 관계", d.guardianRelationship, "text", 80)}
        ${this.input("startDate", "등록 시작일", d.startDate, "date", 10)}</div>
        <label>업무 메모<textarea id="pw-person-notes" data-pw-value="notes" maxlength="1000" rows="3">${esc(d.notes)}</textarea></label>
        <p class="pw-help">주민등록번호·비밀번호·건강 기록을 이 기본 명부에 모으지 마세요. 확인되지 않은 값은 비워 둡니다.</p>`}</fieldset>
      <fieldset ${this.editingFrozen() || !this.canWrite(draft.kind) ? "disabled" : ""}><legend>기관에서 추가한 항목</legend>${active.length ? `<div class="pw-grid">${active.map(f => f.id === springAssignmentId && f.data.type === "multiline" ? this.instructorAssignmentInputs(f, d.extraValues[f.id]) : this.valueField(f, d.extraValues[f.id])).join("")}</div>` : "<p>추가 항목 관리에서 기관에 필요한 항목을 만들 수 있습니다.</p>"}${retired.length ? `<details><summary>보관된 추가 항목 ${retired.length}개 · 값 유지</summary><dl>${retired.map(f => `<dt>${esc(f.data.label)}</dt><dd>${esc(d.extraValues[f.id] ?? "미입력")}</dd>`).join("")}</dl></details>` : ""}</fieldset><div class="pw-actions"><button type="submit" class="primary" ${this.editingFrozen() || !this.canWrite(draft.kind) ? "disabled" : ""}>수정 저장</button><button type="button" id="pw-person-close" ${this.editingFrozen() ? "disabled" : ""}>편집 닫기</button>${this.people.state().mutationOutcome === "conflict" ? '<button type="button" id="pw-person-compare">최신 저장값 대조</button>' : ""}</div></form>${draft.kind === "instructor" ? this.instructorPaymentLink(person) : ""}${this.canWrite(draft.kind) && draft.comparison ? this.personComparison(draft) : ""}${draft.kind === "instructor" && person && this.mode !== "precontract" ? this.assignmentView(person) : ""}</section>`;
  }
  private personComparison(draft: PersonDraft) {
    const saved = draft.comparison!, fields = this.people.state().snapshot!.fields;
    const values = Object.entries(personLabels).filter(([key]) => key !== "birthDate" || this.showBirthDate(draft.kind)).map(([key, label]) => ({ label: draft.kind === "instructor" && key === "notes" ? "기타 특이사항" : draft.kind === "instructor" && key === "specialty" ? "평생교육 6대 영역" : label, saved: saved.data[key as keyof typeof personLabels], local: draft.data[key as keyof typeof personLabels] }));
    const extras = new Set([...Object.keys(saved.data.extraValues), ...Object.keys(draft.data.extraValues)]);
    for (const id of extras) values.push({ label: fields.find(f => f.id === id)?.data.label || `추가 항목 ${id}`, saved: String(saved.data.extraValues[id] ?? ""), local: String(draft.data.extraValues[id] ?? "") });
    const changes = values.filter(value => value.saved !== value.local), display = (value: unknown) => value === "" ? "미입력" : String(value);
    return `<aside class="pw-comparison"><h3>현재 서버 저장값과 입력 대조</h3><p>정보 버전 ${saved.revision} · 명부 버전 ${saved.baseRevision ?? "해당 없음"}</p>${changes.length ? `<div class="pw-table-scroll"><table><caption>현재 입력과 다른 저장값</caption><thead><tr><th>항목</th><th>현재 서버 저장값</th><th>이 창의 입력</th></tr></thead><tbody>${changes.map(value => `<tr><th scope="row">${esc(value.label)}</th><td>${esc(display(value.saved))}</td><td>${esc(display(value.local))}</td></tr>`).join("")}</tbody></table></div>` : "<p>입력 내용은 현재 저장값과 같습니다.</p>"}<p>차이를 확인한 뒤 현재 입력을 기준으로 다시 저장할 수 있습니다. 이름만으로 다른 사람과 병합하지 않습니다.</p><button type="button" id="pw-person-rebase">최신 버전 기준으로 현재 입력 유지</button></aside>`;
  }
  private valueField(field: PeopleField, value: PeopleValue | undefined) {
    const f = field.data, id = `pw-extra-${field.id}`, a = `id="${id}" data-pw-extra="${esc(field.id)}"`;
    if (f.type === "multiline") return `<label>${esc(f.label)}<textarea ${a} maxlength="4000" rows="3">${esc(value ?? "")}</textarea></label>`;
    if (f.type === "choice" || f.type === "boolean") { const choices: [string, string][] = f.type === "boolean" ? [["true", "예"], ["false", "아니오"]] : f.choices.map(v => [v, v]); return `<label>${esc(f.label)}<select ${a}><option value="" ${value === undefined || value === null || value === "" ? "selected" : ""}>미입력</option>${choices.map(([v, label]) => `<option value="${esc(v)}" ${String(value) === v ? "selected" : ""}>${esc(label)}</option>`).join("")}</select></label>`; }
    return `<label>${esc(f.label)}<input ${a} type="${f.type === "date" ? "date" : f.type === "number" ? "number" : "text"}" ${f.type === "number" ? 'step="any" min="-1000000000000000" max="1000000000000000"' : 'maxlength="4000"'} value="${esc(value ?? "")}"></label>`;
  }
  private assignmentView(person: PersonRecord) {
    const op = this.operations.state(), snapshot = this.people.state().snapshot!, valid = op.phase === "ready" && !!op.snapshot && op.snapshot.projectId === snapshot.projectId;
    if (!valid) return '<aside class="pw-assignment"><h3>프로그램 연결</h3><p>같은 프로젝트의 교육과정을 확인한 뒤 강사를 연결할 수 있습니다.</p><button type="button" id="pw-program-refresh">교육과정 다시 확인</button></aside>';
    const rows = op.snapshot!.programs, linked = snapshot.assignments.filter(a => a.instructorId === person.id), a = this.assignment;
    return `<aside class="pw-assignment"><h3>담당 프로그램 연결</h3><p>프로그램을 선택해 연결합니다. 저장하면 교육과정·시간표의 담당 강사명도 같은 정보로 갱신됩니다. 입력된 이름만으로 강사를 자동 병합하지 않습니다.</p><ul>${linked.map(link => `<li>${esc(educationProgramTitle(rows.find(p => p.id === link.programId)?.data.title || "확인 필요 프로그램"))} · 연결 버전 ${link.revision}</li>`).join("") || "<li>명시적으로 연결된 프로그램이 없습니다.</li>"}</ul><form id="pw-assignment-form"><fieldset ${this.editingFrozen() || !this.canAssign() ? "disabled" : ""}><legend>프로그램과 강사</legend><div class="pw-grid"><label>프로그램<select id="pw-assignment-program" required><option value="">선택하세요</option>${rows.map(p => `<option value="${esc(p.id)}" ${a?.programId === p.id ? "selected" : ""}>${esc(educationProgramTitle(p.data.title))} · ${p.data.academicYear}년 ${p.data.semester}학기${p.data.instructorName && !snapshot.assignments.some(link => link.programId === p.id) ? " · 수기로 입력된 강사명 있음" : ""}</option>`).join("")}</select></label><label>연결할 강사<select id="pw-assignment-instructor"><option value="">강사 연결 해제</option>${snapshot.people.filter(p => p.kind === "instructor" && p.data.status === "active" && !this.deleted(p.id)).map(p => `<option value="${esc(p.id)}" ${(a?.instructorId ?? person.id) === p.id ? "selected" : ""}>${esc(p.data.name)}${p.data.status === "inactive" ? " · 비활성" : ""}</option>`).join("")}</select></label><label>연결 메모<input id="pw-assignment-notes" value="${esc(a?.notes || "")}" maxlength="1000"></label></div><button type="submit">프로그램 강사 연결 저장</button></fieldset></form>${a?.comparison ? '<p>최신 연결과 프로그램 버전을 확인했습니다. 선택한 내용이 맞으면 다시 저장하세요.</p>' : ""}${this.people.state().mutationOutcome === "conflict" && a ? '<button type="button" id="pw-assignment-compare">최신 연결 버전 대조</button>' : ""}</aside>`;
  }
  private fieldsView() {
    const fields = this.people.state().snapshot!.fields.filter(f => f.data.kind === this.kind), draft = this.fieldDraft?.data.kind === this.kind ? this.fieldDraft : null;
    return `<section class="pw-card"><div class="pw-list-heading"><h2>${kindName(this.kind)} 추가 항목 관리</h2><button id="pw-field-new" type="button" ${this.editingFrozen() || !this.canWrite() ? "disabled" : ""}>추가 항목 만들기</button></div><p>항목의 이름과 입력 형식을 관리합니다. 이름을 바꾸어도 기존 값은 유지하고, 사용 중지한 항목도 값을 보관합니다.</p>${draft ? `<form id="pw-field-form"><fieldset ${this.editingFrozen() || !this.canWrite() ? "disabled" : ""}><legend>${draft.revision ? "항목 수정" : "항목 만들기"}</legend><div class="pw-grid"><label>항목 이름<input id="pw-field-label" required maxlength="120" value="${esc(draft.data.label)}"></label><label>입력 형식<select id="pw-field-type">${Object.entries(fieldNames).map(([type, name]) => `<option value="${type}" ${draft.data.type === type ? "selected" : ""}>${name}</option>`).join("")}</select></label>${draft.data.type === "choice" ? `<label>선택값 · 한 줄에 하나<textarea id="pw-field-choices" rows="4" maxlength="20100">${esc(draft.data.choices.join("\n"))}</textarea></label>` : ""}<label class="pw-check"><input id="pw-field-active" type="checkbox" ${draft.data.active ? "checked" : ""}>입력에 사용</label></div><p>이미 저장된 값과 맞지 않는 형식·선택값 변경은 서버가 거절합니다. 기존 값을 임의로 삭제하지 않습니다.</p><div class="pw-actions"><button type="submit" class="primary">항목 저장</button><button id="pw-field-close" type="button">항목 편집 닫기</button></div></fieldset>${this.people.state().mutationOutcome === "conflict" ? '<button type="button" id="pw-field-compare">최신 항목 버전 대조</button>' : ""}${draft.comparison ? '<p>최신 항목 정보를 대조했습니다. 현재 입력을 유지해 다시 저장할 수 있습니다.</p><button id="pw-field-rebase" type="button">최신 버전으로 현재 항목 수정</button>' : ""}</form>` : ""}<div class="pw-table-scroll"><table><caption>등록된 추가 항목</caption><thead><tr><th>이름</th><th>입력 형식</th><th>사용 상태</th><th>관리</th></tr></thead><tbody>${fields.map(f => `<tr data-pw-field="${esc(f.id)}"><th scope="row">${esc(f.data.label)}</th><td>${fieldNames[f.data.type]}${f.data.type === "choice" ? `<small>${esc(f.data.choices.join(" / "))}</small>` : ""}</td><td>${f.data.active ? "입력에 사용" : "보관 · 기존 값 유지"}</td><td><button type="button" data-pw-field-edit="${esc(f.id)}" ${this.editingFrozen() || !this.canWrite() ? "disabled" : ""}>항목 수정</button></td></tr>`).join("") || '<tr><td colspan="4">기관에서 추가한 항목이 아직 없습니다.</td></tr>'}</tbody></table></div></section>`;
  }
  private importView() {
    const snapshot = this.people.state().snapshot!, payload = this.payload;
    return `<section class="pw-card"><h2>명부 가져오기</h2><p>함께배움의 정리된 명부 JSON을 이 창에서 확인한 뒤 등록합니다. 전체 운영 상태·비밀번호·로그인 권한·건강 기록은 가져오지 않습니다. 이미 연결한 원본 ID는 수정한 명부를 덮지 않고 기존 값으로 유지합니다. 연결되지 않은 항목은 추가 확인 대상으로 남습니다. 가져오기는 해당 시점의 복사본이며 행정망 수정이 함께배움 원본에 자동 반영되지 않습니다.</p><label>명부 JSON 선택<input id="pw-import-file" type="file" accept=".json,application/json" ${this.editingFrozen() || !this.canImport() ? "disabled" : ""}></label>${payload ? `<section class="pw-import-preview" aria-label="가져오기 확인"><h3>가져올 명부 확인</h3><p>원본 revision ${payload.sourceRevision} · 강사 ${payload.people.filter(p => p.kind === "instructor").length}명 · 교육생 ${payload.people.filter(p => p.kind === "learner").length}명 · 프로그램 연결 ${payload.assignments.length}개 · 배정 ${payload.enrollments.length}개</p><p>없는 값은 빈칸으로 유지합니다. 이름이 같아도 원본 식별자가 다르면 자동으로 병합하지 않습니다. 연결할 수 없는 프로그램·배정은 확인 대상으로 남습니다.</p><div class="pw-table-scroll"><table><caption>파일에 담긴 기본 명부</caption><thead><tr><th>구분</th><th>성명</th><th>원본 ID</th><th>실제 전화번호</th></tr></thead><tbody>${payload.people.map(p => `<tr><td>${kindName(p.kind)}</td><td>${esc(p.data.name)}</td><td>${esc(p.sourceId)}</td><td>${esc(p.data.phone || "미입력")}</td></tr>`).join("")}</tbody></table></div><label class="pw-check"><input id="pw-import-confirm" type="checkbox" ${this.importConfirmed ? "checked" : ""} ${this.editingFrozen() || !this.canImport() ? "disabled" : ""}>원본과 대상·분류를 확인했습니다.</label><div class="pw-actions"><button type="button" id="pw-import-save" class="primary" ${!this.importConfirmed || this.editingFrozen() || !this.canImport() ? "disabled" : ""}>확인한 명부 등록</button><button type="button" id="pw-import-clear" ${this.editingFrozen() || !this.canImport() ? "disabled" : ""}>파일 계획 비우기</button></div></section>` : ""}<h3>등록 이력</h3>${snapshot.imports.length ? `<ul>${snapshot.imports.map(row => `<li>revision ${row.sourceRevision} · ${esc(dateLabel(row.importedAt))} · 강사 ${row.instructors}명 / 교육생 ${row.learners}명 · 기존 ${row.skipped}명 유지 · 강사 연결 ${row.assignments}개 · 배정 ${row.enrollments}개 · 추가 확인 ${row.unresolved}건</li>`).join("")}</ul>` : '<p>이 프로젝트에서 확인된 가져오기 이력이 없습니다.</p>'}</section>`;
  }
  private newPerson() { if (!this.ready() || !this.canWrite() || this.editingFrozen()) return; const id = crypto.randomUUID(), data = emptyPeopleData(this.kind); this.drafts.set(id, { id, kind: this.kind, revision: 0, baseRevision: this.kind === "learner" ? 0 : null, data, initial: JSON.stringify(data), requestId: crypto.randomUUID() }); this.selected[this.kind] = id; if (this.mode !== "precontract") this.mode = "directory"; this.notice = "확인한 기본정보를 입력하세요. 없는 값은 비워 둘 수 있습니다."; this.paint(); }
  private commandAllowed(command: PeopleCommand) {
    if (command.type === "savePerson") return this.canWrite(command.kind);
    if (command.type === "saveField") return this.canWrite(command.data.kind);
    if (command.type === "assignInstructor") return this.canAssign();
    return this.canImport();
  }
  private editPerson(id: string) { if (!this.ready() || !this.allowed("read") || !this.lifecycleKnown() || this.deleted(id) || this.editingFrozen()) return; const row = this.people.state().snapshot!.people.find(p => p.id === id && p.kind === this.kind); if (!row) return; if (!this.drafts.has(id)) this.drafts.set(id, { id, kind: row.kind, revision: row.revision, baseRevision: row.baseRevision, data: structuredClone(row.data), initial: JSON.stringify(row.data), requestId: crypto.randomUUID() }); this.selected[this.kind] = id; this.assignment = null; if (this.mode !== "precontract") this.mode = "directory"; this.paint(); }
  private async execute(intent: Pending) {
    if (this.localBusy || this.people.state().busy || this.lifecycleDraft || !this.commandAllowed(intent.command)) return;
    const token = this.generation; this.notice = ""; this.localBusy = true; this.pending = structuredClone(intent); this.paint();
    try {
      const ok = await this.people.execute(intent.command, intent.requestId);
      if (!this.current(token)) return;
      if (ok) {
        this.pending = null; this.localUncertain = false;
        if (intent.context === "person") { this.drafts.delete(intent.id); delete this.selected[this.kind]; this.notice = this.people.state().message || "명부 정보 저장을 서버에서 확인했습니다."; }
        if (intent.context === "field") { this.fieldDraft = null; this.notice = "추가 항목 저장을 서버에서 확인했습니다. 기존 값은 유지합니다."; }
        if (intent.context === "assignment") { this.assignment = null; this.notice = "프로그램과 강사 연결 저장을 확인했습니다."; }
        if (intent.context === "import") { this.payload = null; this.importConfirmed = false; this.importRequestId = ""; this.notice = "가져오기 처리를 서버에서 확인했습니다. 등록 이력을 확인하세요."; }
      } else if (this.people.state().mutationOutcome !== "uncertain") { this.pending = null; this.localUncertain = false; }
    } catch { if (this.current(token)) { this.localUncertain = true; this.notice = "저장 결과를 확인하지 못했습니다. 같은 요청과 입력을 유지했습니다."; } }
    finally { if (this.current(token)) { this.localBusy = false; this.paint(); } }
  }
  private savePerson() { const draft = this.draft(); if (!draft || !this.ready() || !this.canWrite(draft.kind) || this.deleted(draft.id) || this.editingFrozen()) return; try { const gender = draft.kind === "instructor" ? instructorGender(draft.data.gender) : draft.data.gender; if (draft.kind === "instructor" && !gender) throw new Error("성별을 남 또는 여로 선택해 주세요."); if (this.mode === "precontract" && !draft.revision && !draft.baseRevision && !String(draft.data.extraValues[springAssignmentId] ?? "").trim()) throw new Error("구두 배정 내용을 입력해 주세요."); validatePeopleValues(draft.data, this.people.state().snapshot!.fields, draft.kind); const command = parsePeopleCommand({ type: "savePerson", id: draft.id, kind: draft.kind, expectedRevision: draft.revision, expectedBaseRevision: draft.baseRevision, data: { ...draft.data, gender } }); void this.execute({ command, requestId: draft.requestId, context: "person", id: draft.id }); } catch (error) { this.notice = error instanceof Error ? error.message : "정보를 확인해 주세요."; this.paint(); } }
  private async comparePerson() { const draft = this.draft(); if (!draft) return; const token = this.generation; if (!await this.people.refresh() || !this.current(token)) return; const row = this.people.state().snapshot?.people.find(p => p.id === draft.id); if (!row) { this.notice = "대조할 명부를 확인하지 못했습니다."; this.paint(); return; } draft.comparison = structuredClone(row); this.paint(); }
  private saveField() { const draft = this.fieldDraft; if (!draft || !this.ready() || !this.canWrite(draft.data.kind) || this.editingFrozen()) return; try { const command = parsePeopleCommand({ type: "saveField", id: draft.id, expectedRevision: draft.revision, data: draft.data }); void this.execute({ command, requestId: draft.requestId, context: "field", id: draft.id }); } catch (error) { this.notice = error instanceof Error ? error.message : "항목을 확인하세요."; this.paint(); } }
  private async compareField() { const draft = this.fieldDraft; if (!draft) return; const token = this.generation; if (!await this.people.refresh() || !this.current(token)) return; draft.comparison = this.people.state().snapshot?.fields.find(f => f.id === draft.id); this.paint(); }
  private assignmentFromProgram(id: string) { const snapshot = this.people.state().snapshot, op = this.operations.state().snapshot, person = this.draft(); if (!snapshot || !op || op.projectId !== snapshot.projectId || !person || person.kind !== "instructor" || !this.canAssign() || this.deleted(person.id)) return; const program = op.programs.find(p => p.id === id); if (!program) { this.assignment = null; return; } const link = snapshot.assignments.find(a => a.programId === id); this.assignment = { programId: id, instructorId: person.id, notes: link?.notes || "", revision: link?.revision || 0, programRevision: program.revision, requestId: crypto.randomUUID(), comparison: false }; }
  private saveAssignment() { const a = this.assignment; if (!a || !this.ready() || !this.canAssign() || this.deleted(a.instructorId) || this.editingFrozen()) return; try { const command = parsePeopleCommand({ type: "assignInstructor", programId: a.programId, instructorId: a.instructorId || null, expectedRevision: a.revision, expectedProgramRevision: a.programRevision, notes: a.notes }); void this.execute({ command, requestId: a.requestId, context: "assignment", id: a.programId }); } catch (error) { this.notice = error instanceof Error ? error.message : "연결 정보를 확인하세요."; this.paint(); } }
  private async compareAssignment() { const a = this.assignment; if (!a) return; const token = this.generation; await this.people.refresh(); await this.operations.refresh(); if (!this.current(token) || !this.ready()) return; const link = this.people.state().snapshot?.assignments.find(v => v.programId === a.programId), program = this.operations.state().snapshot?.programs.find(v => v.id === a.programId); if (!program) return; a.revision = link?.revision || 0; a.programRevision = program.revision; a.requestId = crypto.randomUUID(); a.comparison = true; this.paint(); }
  private async readImport(file: File) { if (!this.ready() || !this.canImport() || this.editingFrozen()) return; this.payload = null; this.importConfirmed = false; this.importRequestId = ""; const token = this.generation; if (file.size < 1 || file.size > 1024 * 1024) { this.notice = "1MB 이내의 정리된 명부 JSON을 선택하세요."; this.paint(); return; } this.localBusy = true; this.paint(); try { const payload = parsePeopleImportJSON(await file.text()); if (!this.current(token) || !this.ready() || !this.canImport()) return; this.payload = payload; this.importConfirmed = false; this.importRequestId = crypto.randomUUID(); this.notice = "명부 파일을 이 창에서 확인했습니다. 등록 전 내용을 대조하세요."; } catch (error) { if (this.current(token)) this.notice = error instanceof Error ? error.message : "파일을 확인하세요."; } finally { if (this.current(token)) { this.localBusy = false; this.paint(); } } }
  private startLifecycle(id: string, type: "delete" | "restore") {
    if (!this.ready() || !this.lifecycleReady() || !this.allowed("delete") || this.editingFrozen()) return;
    const person = this.people.state().snapshot!.people.find(p => p.id === id && p.kind === this.kind);
    if (!person || this.deleted(id) !== (type === "restore")) return;
    const previous = this.options.lifecycle!.state().snapshot!.records.find(row => row.id === id);
    this.lifecycleDraft = { command: { type, id, kind: person.kind, expectedRevision: previous?.revision || 0, expectedPersonRevision: person.revision, expectedBaseRevision: person.baseRevision, reason: "" }, requestId: crypto.randomUUID(), confirmed: false };
    this.notice = "대상과 업무 이력·계정 접근에 미치는 영향을 확인한 뒤 실행하세요.";
    this.focusMemory = null; this.paint(); this.root?.querySelector<HTMLTextAreaElement>("#pw-lifecycle-reason")?.focus();
  }
  private async executeLifecycle(intent: LifecycleIntent) {
    const lifecycle = this.options.lifecycle;
    if (!lifecycle || !this.allowed("read", intent.command.kind) || !this.allowed("delete", intent.command.kind) || this.localBusy || lifecycle.state().busy || this.people.state().busy) return;
    const token = this.generation;
    this.localBusy = true; this.lifecyclePending = structuredClone(intent); this.notice = ""; this.paint();
    try {
      const saved = await lifecycle.execute(intent.command, intent.requestId);
      if (!this.current(token)) return;
      if (saved) {
        this.lifecyclePending = null; this.lifecycleDraft = null; this.localUncertain = false;
        this.drafts.delete(intent.command.id);
        if (this.selected[intent.command.kind] === intent.command.id) delete this.selected[intent.command.kind];
        this.assignment = null;
        this.notice = lifecycle.state().message || `명부 ${intent.command.type === "delete" ? "삭제" : "복구"}를 서버에서 확인했습니다.`;
      } else if (lifecycle.state().mutationOutcome !== "uncertain") {
        this.lifecyclePending = null; this.localUncertain = false;
        if (this.lifecycleDraft) this.lifecycleDraft.confirmed = false;
        this.notice = lifecycle.state().message;
      }
    } catch {
      if (this.current(token)) { this.localUncertain = true; this.notice = "명부 처리 결과를 확인하지 못했습니다. 원래 요청과 사유를 유지하고 같은 요청으로 다시 확인하세요."; }
    } finally { if (this.current(token)) { this.localBusy = false; this.paint(); } }
  }
  private saveLifecycle() {
    const draft = this.lifecycleDraft;
    if (!draft || !draft.confirmed || !draft.command.reason.trim() || draft.command.reason.length > 1000 || this.frozen() || !this.lifecycleReady()) return;
    void this.executeLifecycle({ command: { ...draft.command, reason: draft.command.reason.trim() }, requestId: draft.requestId });
  }
  private async compareLifecycle() {
    const draft = this.lifecycleDraft, lifecycle = this.options.lifecycle;
    if (!draft || !lifecycle || this.frozen() || !this.allowed("read", draft.command.kind)) return;
    const token = this.generation, result = await Promise.allSettled([this.people.refresh(), lifecycle.refresh()]);
    if (!this.current(token)) return;
    if (result.some(r => r.status === "rejected" || !r.value) || !this.ready() || !this.lifecycleReady()) { this.notice = "최신 명부와 삭제 상태를 확인하지 못했습니다. 다시 조회해 주세요."; this.paint(); return; }
    const person = this.people.state().snapshot!.people.find(p => p.id === draft.command.id && p.kind === draft.command.kind), record = lifecycle.state().snapshot!.records.find(p => p.id === draft.command.id);
    if (!person) { this.notice = "대조할 명부의 열람 범위를 확인해 주세요."; this.paint(); return; }
    if (this.deleted(person.id) === (draft.command.type === "delete")) { this.lifecycleDraft = null; this.notice = draft.command.type === "delete" ? "이미 삭제된 명부입니다. 현재 삭제 상태를 확인했습니다." : "이미 복구된 명부입니다. 현재 저장 상태를 확인했습니다."; this.paint(); return; }
    draft.comparison = { ...draft.command, expectedRevision: record?.revision || 0, expectedPersonRevision: person.revision, expectedBaseRevision: person.baseRevision };
    this.notice = "최신 명부와 삭제 상태를 대조했습니다. 사유와 대상이 맞으면 최신 상태 기준으로 다시 확인하세요."; this.paint();
  }
  private paint() {
    if (!this.root?.isConnected) return;
    if (this.searchComposing && this.ready(this.people.state()) && this.allowed("read") && (!this.options.lifecycle || this.lifecycleReady())) return;
    const active = document.activeElement, current = active instanceof HTMLInputElement || active instanceof HTMLSelectElement || active instanceof HTMLTextAreaElement;
    if (current && this.root.contains(active) && !active.matches(":disabled") && active.id) { this.focusMemory = { id: active.id, start: active instanceof HTMLSelectElement ? null : active.selectionStart, end: active instanceof HTMLSelectElement ? null : active.selectionEnd }; }
    this.root.innerHTML = this.content(); this.bind();
    const focus = this.focusMemory, next = focus ? this.root.querySelector<HTMLElement>(`#${CSS.escape(focus.id)}`) : null;
    if (next && !next.matches(":disabled")) { next.focus({ preventScroll: true }); if (next instanceof HTMLInputElement || next instanceof HTMLTextAreaElement) try { next.setSelectionRange(focus!.start, focus!.end); } catch { /* Dates and numbers have no selection range. */ } }
  }
  private bind() {
    this.root?.querySelectorAll<HTMLButtonElement>("[data-pw-badge]").forEach(button => button.onclick = async () => {
      const state=this.people.state(), project=state.snapshot?.projectId;
      const person=state.snapshot?.people.find(p=>p.id===button.dataset.pwBadge && p.kind==="learner" && p.data.status==="active");
      const host=this.root?.querySelector<HTMLElement>("#pw-badge-host");
      if(!host || !person || !project || state.phase!=="ready" || this.deleted(person.id) || !this.allowed("read"))return;
      const token=this.generation;
      const current=()=>this.generation===token && this.people.state().phase==="ready" && this.people.state().snapshot?.projectId===project && !this.deleted(person.id) && !!host.isConnected;
      const ops=this.operations.state();
      const snapshot=this.programsVerified() && this.canReadCategory("enrollments") && ops.snapshot?.projectId===project ? ops.snapshot : null;
      try { await renderLearnerBadge(host,person,project,snapshot,current); if(current())host.scrollIntoView({block:"start",behavior:"smooth"}); }
      catch { if(current())host.textContent="명찰 QR 생성에 실패했습니다. 다시 시도해 주세요."; }
    });
    const root = this.root!;
    root.querySelector<HTMLSelectElement>("#pw-instructor-term")?.addEventListener("change", event => {
      this.instructorTerm = (event.currentTarget as HTMLSelectElement).value;
      this.paint();
    });
    root.querySelector<HTMLButtonElement>("#pw-refresh")?.addEventListener("click", () => { if (this.allowed("read")) void Promise.allSettled([this.people.refresh(), ...(this.options.lifecycle ? [this.options.lifecycle.refresh()] : [])]); });
    root.querySelector<HTMLButtonElement>("#pw-lifecycle-refresh")?.addEventListener("click", () => { if (this.allowed("read")) void this.options.lifecycle?.refresh(); });
    root.querySelector<HTMLSelectElement>("#pw-precontract-person")?.addEventListener("change", event => {
      const id = (event.currentTarget as HTMLSelectElement).value;
      if (id) this.editPerson(id);
    });
    root.querySelector<HTMLButtonElement>("#pw-precontract-setup")?.addEventListener("click", () => this.setupSpringAssignment());
    root.querySelector<HTMLButtonElement>("#pw-new")?.addEventListener("click", () => this.newPerson());
    root.querySelectorAll<HTMLButtonElement>("[data-pw-mode]").forEach(button => { button.onclick = () => { const target = button.dataset.pwMode as typeof this.mode; if (!this.allowed("read") || this.editingFrozen() || target === "fields" && !this.canWrite() || target === "import" && !this.canImport()) return; this.mode = target; this.paint(); }; });
    root.querySelectorAll<HTMLButtonElement>("[data-pw-resume]").forEach(button => { button.onclick = () => { if (!this.ready() || !this.allowed("read") || this.deleted(button.dataset.pwResume!) || this.editingFrozen()) return; this.selected[this.kind] = button.dataset.pwResume!; this.assignment = null; this.paint(); }; });
    root.querySelectorAll<HTMLButtonElement>("[data-pw-edit]").forEach(button => { button.onclick = () => this.editPerson(button.dataset.pwEdit!); });
    root.querySelectorAll<HTMLButtonElement>("[data-pw-related]").forEach(button => { button.onclick = () => { const id = button.dataset.pwRelated!; if (!this.allowed("read") || !this.lifecycleKnown() || this.deleted(id) || this.editingFrozen() || !this.people.state().snapshot?.people.some(p => p.id === id && p.kind === this.kind)) return; this.relatedPersonId = id; this.paint(); }; });
    root.querySelector<HTMLButtonElement>("#pw-related-close")?.addEventListener("click", () => { this.relatedPersonId = null; this.paint(); });
    root.querySelector<HTMLButtonElement>("#pw-related-refresh")?.addEventListener("click", () => { if (this.canReadCategory("programs")) void this.operations.refresh(); });
    root.querySelectorAll<HTMLButtonElement>("[data-pw-delete]").forEach(button => { button.onclick = () => this.startLifecycle(button.dataset.pwDelete!, "delete"); });
    root.querySelectorAll<HTMLButtonElement>("[data-pw-restore]").forEach(button => { button.onclick = () => this.startLifecycle(button.dataset.pwRestore!, "restore"); });
    root.querySelector<HTMLFormElement>("#pw-lifecycle-form")?.addEventListener("submit", event => { event.preventDefault(); this.saveLifecycle(); });
    root.querySelector<HTMLTextAreaElement>("#pw-lifecycle-reason")?.addEventListener("input", event => { if (!this.lifecycleDraft || this.frozen()) return; this.lifecycleDraft.command.reason = (event.target as HTMLTextAreaElement).value; this.paint(); });
    root.querySelector<HTMLInputElement>("#pw-lifecycle-confirm")?.addEventListener("change", event => { if (!this.lifecycleDraft || this.frozen()) return; this.lifecycleDraft.confirmed = (event.target as HTMLInputElement).checked; this.paint(); });
    root.querySelector<HTMLButtonElement>("#pw-lifecycle-cancel")?.addEventListener("click", () => { if (this.frozen()) return; this.lifecycleDraft = null; this.notice = "명부 처리를 취소했습니다. 저장값은 바꾸지 않았습니다."; this.paint(); });
    root.querySelector<HTMLButtonElement>("#pw-lifecycle-compare")?.addEventListener("click", () => { void this.compareLifecycle(); });
    root.querySelector<HTMLButtonElement>("#pw-lifecycle-rebase")?.addEventListener("click", () => { const draft = this.lifecycleDraft; if (!draft?.comparison || this.frozen() || !this.allowed("delete", draft.command.kind)) return; draft.command = { ...draft.comparison, reason: draft.command.reason }; draft.comparison = undefined; draft.requestId = crypto.randomUUID(); draft.confirmed = false; this.notice = "최신 상태 기준으로 대상과 영향을 다시 확인해 주세요."; this.paint(); });
    this.supplement.bind(root);
    const search = root.querySelector<HTMLInputElement>("#pw-search");
    search?.addEventListener("compositionstart", () => { this.searchComposing = true; });
    search?.addEventListener("compositionend", () => { this.searchComposing = false; this.search = search.value; this.paint(); });
    search?.addEventListener("input", e => { this.search = search.value; if (this.searchComposing || (e as InputEvent).isComposing) return; this.paint(); });
    root.querySelector<HTMLSelectElement>("#pw-disability-filter")?.addEventListener("change", e => { this.disabilityFilter = (e.target as HTMLSelectElement).value; this.paint(); });
    root.querySelector<HTMLSelectElement>("#pw-status")?.addEventListener("change", e => { this.status = (e.target as HTMLSelectElement).value; this.paint(); });
    root.querySelector<HTMLSelectElement>("#pw-order")?.addEventListener("change", e => { const value = (e.target as HTMLSelectElement).value; if (this.sortOptions.some(option => option.value === value)) this.order = value as DirectorySort; this.paint(); });
    root.querySelector<HTMLButtonElement>("#pw-retry")?.addEventListener("click", () => { if (this.localBusy) return; if (this.lifecyclePending && !this.options.lifecycle?.state().busy) void this.executeLifecycle(structuredClone(this.lifecyclePending)); else { const pending = this.pending; if (pending && !this.people.state().busy) void this.execute(structuredClone(pending)); } });
    root.querySelector<HTMLAnchorElement>("[data-pw-payment-link]")?.addEventListener("click", event => {
      if (!this.hasPendingWork) return;
      event.preventDefault();
      this.notice = "강사 명부 변경을 먼저 저장한 뒤 계약·지급계좌를 여세요.";
      this.paint();
    });
    this.wireInstructorEvidence(root);
    this.wireInstructorApplication(root);
    root.querySelector<HTMLFormElement>("#pw-person-form")?.addEventListener("submit", e => { e.preventDefault(); this.savePerson(); });
    root.querySelectorAll<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>("[data-pw-value]").forEach(input => { input.oninput = () => { const draft = this.draft(); if (!draft || !this.canWrite(draft.kind) || this.editingFrozen()) return; const key = input.dataset.pwValue as keyof Omit<PeopleData, "extraValues">; (draft.data as unknown as Record<string, unknown>)[key] = input.value; }; });
    root.querySelectorAll<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>("[data-pw-extra]").forEach(input => { input.oninput = () => { const draft = this.draft(), field = this.people.state().snapshot?.fields.find(f => f.id === input.dataset.pwExtra); if (!draft || !field || !this.canWrite(draft.kind) || this.editingFrozen()) return; const value = input.value; draft.data.extraValues[field.id] = value === "" ? null : field.data.type === "number" ? Number(value) : field.data.type === "boolean" ? value === "true" : value; }; });
    root.querySelector<HTMLButtonElement>("#pw-person-close")?.addEventListener("click", () => { delete this.selected[this.kind]; this.paint(); });
    root.querySelector<HTMLButtonElement>("#pw-person-compare")?.addEventListener("click", () => { void this.comparePerson(); });
    root.querySelector<HTMLButtonElement>("#pw-person-rebase")?.addEventListener("click", () => { const draft = this.draft(); if (!draft?.comparison) return; draft.revision = draft.comparison.revision; draft.baseRevision = draft.comparison.baseRevision; draft.requestId = crypto.randomUUID(); draft.comparison = undefined; this.notice = "최신 버전을 확인했습니다. 현재 입력을 수정하거나 다시 저장하세요."; this.paint(); });
    root.querySelector<HTMLButtonElement>("#pw-field-new")?.addEventListener("click", () => { if (!this.canWrite() || this.editingFrozen()) return; const data: PeopleFieldData = { kind: this.kind, label: "", type: "text", choices: [], active: true }; this.fieldDraft = { id: crypto.randomUUID(), revision: 0, data, initial: JSON.stringify(data), requestId: crypto.randomUUID() }; this.paint(); });
    root.querySelectorAll<HTMLButtonElement>("[data-pw-field-edit]").forEach(button => { button.onclick = () => { const row = this.people.state().snapshot?.fields.find(f => f.id === button.dataset.pwFieldEdit); if (!row) return; this.fieldDraft = { id: row.id, revision: row.revision, data: structuredClone(row.data), initial: JSON.stringify(row.data), requestId: crypto.randomUUID() }; this.paint(); }; });
    root.querySelector<HTMLInputElement>("#pw-field-label")?.addEventListener("input", e => { if (this.fieldDraft) this.fieldDraft.data.label = (e.target as HTMLInputElement).value; });
    root.querySelector<HTMLSelectElement>("#pw-field-type")?.addEventListener("change", e => { if (!this.fieldDraft) return; this.fieldDraft.data.type = (e.target as HTMLSelectElement).value as PeopleFieldData["type"]; if (this.fieldDraft.data.type !== "choice") this.fieldDraft.data.choices = []; this.paint(); });
    root.querySelector<HTMLTextAreaElement>("#pw-field-choices")?.addEventListener("input", e => { if (this.fieldDraft) this.fieldDraft.data.choices = (e.target as HTMLTextAreaElement).value.split("\n").map(v => v.trim()).filter(Boolean); });
    root.querySelector<HTMLInputElement>("#pw-field-active")?.addEventListener("change", e => { if (this.fieldDraft) this.fieldDraft.data.active = (e.target as HTMLInputElement).checked; });
    root.querySelector<HTMLFormElement>("#pw-field-form")?.addEventListener("submit", e => { e.preventDefault(); this.saveField(); });
    root.querySelector<HTMLButtonElement>("#pw-field-close")?.addEventListener("click", () => { this.fieldDraft = null; this.paint(); });
    root.querySelector<HTMLButtonElement>("#pw-field-compare")?.addEventListener("click", () => { void this.compareField(); });
    root.querySelector<HTMLButtonElement>("#pw-field-rebase")?.addEventListener("click", () => { if (!this.fieldDraft?.comparison) return; this.fieldDraft.revision = this.fieldDraft.comparison.revision; this.fieldDraft.requestId = crypto.randomUUID(); this.fieldDraft.comparison = undefined; this.paint(); });
    root.querySelector<HTMLButtonElement>("#pw-program-refresh")?.addEventListener("click", () => { void this.operations.refresh(); });
    root.querySelector<HTMLSelectElement>("#pw-assignment-program")?.addEventListener("change", e => { this.assignmentFromProgram((e.target as HTMLSelectElement).value); this.paint(); });
    root.querySelector<HTMLSelectElement>("#pw-assignment-instructor")?.addEventListener("change", e => { if (this.assignment) this.assignment.instructorId = (e.target as HTMLSelectElement).value; });
    root.querySelector<HTMLInputElement>("#pw-assignment-notes")?.addEventListener("input", e => { if (this.assignment) this.assignment.notes = (e.target as HTMLInputElement).value; });
    root.querySelector<HTMLFormElement>("#pw-assignment-form")?.addEventListener("submit", e => { e.preventDefault(); this.saveAssignment(); });
    root.querySelector<HTMLButtonElement>("#pw-assignment-compare")?.addEventListener("click", () => { void this.compareAssignment(); });
    root.querySelector<HTMLInputElement>("#pw-import-file")?.addEventListener("change", e => { const input = e.target as HTMLInputElement, file = input.files?.[0]; input.value = ""; if (file) void this.readImport(file); });
    root.querySelector<HTMLInputElement>("#pw-import-confirm")?.addEventListener("change", e => { this.importConfirmed = (e.target as HTMLInputElement).checked; this.paint(); });
    root.querySelector<HTMLButtonElement>("#pw-import-clear")?.addEventListener("click", () => { this.payload = null; this.importConfirmed = false; this.importRequestId = ""; this.paint(); });
    root.querySelector<HTMLButtonElement>("#pw-import-save")?.addEventListener("click", () => { if (!this.payload || !this.importConfirmed || !this.canImport() || this.editingFrozen()) return; try { void this.execute({ command: parsePeopleCommand({ type: "importPeople", payload: this.payload }), requestId: this.importRequestId, context: "import", id: "" }); } catch (error) { this.notice = error instanceof Error ? error.message : "가져오기 파일을 확인하세요."; this.paint(); } });
  }
}
