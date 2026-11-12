import type { AccessAccount, AccessAdmin, AccessPort, LifecyclePort } from "./account-access-types";
import type { PeoplePort, PeopleSnapshot, PersonRecord } from "./people-types";
import type { OpsRecord, OpsSnapshot, OpsWorkspacePort } from "./operations-types";
import { directoryAgeLabel, directorySortOptions, sortDirectoryRows, type DirectorySort } from "./directory-presentation";
import "./account-access-workspace.css";
import "./organization-workspace.css";

const esc = (value: unknown) => String(value ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
const match = (value: string, search: string) => value.toLocaleLowerCase("ko-KR").includes(search.trim().toLocaleLowerCase("ko-KR"));
const accountStatus = (account: AccessAccount) => account.status === "active" ? "연결 활성" : account.status === "suspended" ? "이용 정지" : "연결 해제 · 재승인 필요";
type OrganizationPorts = { account: AccessPort; people: PeoplePort; operations: OpsWorkspacePort; lifecycle?: LifecyclePort };
type Context = { projectId: string; admin: AccessAdmin; people: PeopleSnapshot; operations: OpsSnapshot; deleted: Set<string> };
type Selection = { kind: "instructor" | "program"; id: string };

/** The role chart is institutional guidance; real assignments are shown only from checked data. */
export class OrganizationWorkspace {
  private root: HTMLElement | null = null;
  private actor = "";
  private project = "";
  private instructorSearch = "";
  private programSearch = "";
  private instructorSort: DirectorySort = "name-asc";
  private programSort: DirectorySort = "name-asc";
  private selected: Selection | null = null;
  private refreshing = false;
  private notice = "";
  private generation = 0;
  private focus: { id: string; start: number | null; end: number | null } | null = null;
  constructor(private readonly ports: OrganizationPorts) {
    this.actor = ports.account.state().actorId || "";
    const observe = () => {
      const account = ports.account.state(), actor = account.actorId || "", scope = account.admin?.projectId || "";
      if (actor !== this.actor || this.project && scope && scope !== this.project || account.phase === "denied" || account.phase === "disconnected") this.reset();
      this.actor = actor;
      if (scope) this.project = scope;
      const context = this.context();
      if (this.selected?.kind === "instructor" && context?.deleted.has(this.selected.id)) this.selected = null;
      this.paint();
    };
    ports.account.subscribe(observe); ports.people.subscribe(observe); ports.operations.subscribe(observe); ports.lifecycle?.subscribe(observe);
  }
  get mounted() { return !!this.root?.isConnected; }
  get hasPendingWork() { return this.refreshing; }
  leave() { if (this.refreshing) { this.notice = "연결 정보 확인이 끝난 뒤 화면을 이동해 주세요."; this.paint(); return false; } this.root = null; this.focus = null; return true; }
  clearPrivate() { this.reset(); this.actor = ""; this.project = ""; if (this.root?.isConnected) this.root.innerHTML = this.gate(); }
  private reset() { this.generation++; this.instructorSearch = ""; this.programSearch = ""; this.instructorSort = "name-asc"; this.programSort = "name-asc"; this.selected = null; this.notice = ""; this.refreshing = false; this.focus = null; }
  private context(): Context | null {
    const account = this.ports.account.state(), people = this.ports.people.state(), operations = this.ports.operations.state(), lifecycle = this.ports.lifecycle?.state();
    const projectId = account.admin?.projectId;
    if (account.phase !== "ready" || !account.actorId || account.entry?.actorId !== account.actorId || !projectId || !account.admin || !account.entry.projects.some(project => project.id === projectId && project.canManage) || people.phase !== "ready" || people.snapshot?.projectId !== projectId || operations.phase !== "ready" || operations.snapshot?.projectId !== projectId || lifecycle && (lifecycle.phase !== "ready" || lifecycle.snapshot?.projectId !== projectId)) return null;
    return { projectId, admin: account.admin, people: people.snapshot, operations: operations.snapshot, deleted: new Set(lifecycle?.snapshot?.records.filter(row => row.deleted).map(row => row.id) || []) };
  }
  view() { return `<section id="organization-workspace" class="account-access-workspace organization-workspace" aria-label="기관·조직과 연결 정보">${this.content()}</section>`; }
  mount(host: HTMLElement) { this.root = host; host.classList.add("account-access-workspace", "organization-workspace"); this.paint(); }
  private gate() { return '<div class="aa-empty"><p>기관의 전체 관리자 권한과 명부·프로그램·계정 연결 정보를 확인한 뒤 표시합니다. 확인되지 않은 연결을 추정하지 않습니다.</p><button type="button" data-go="내 계정">내 계정 확인</button></div>'; }
  private roleChart() {
    return `<section class="aa-card org-role-section" aria-label="기관 역할 구조"><h2>교육원 운영 역할</h2><p>교육원장이 공통 기준과 승인을 통합하고, 행정팀·교육팀이 업무를 연결합니다. 외부강사는 계정과 명부가 연결된 본인의 담당 프로그램 범위에서 이용합니다.</p><div class="org-chart"><article class="org-role org-director"><p class="org-role-level">총괄</p><h3>교육원장</h3><p>전체 관리 · 확인·승인 · 계정·권한 통합</p><small>인명 배치 미설정</small></article><div class="org-team-row"><article class="org-role org-administration"><p class="org-role-level">행정 운영</p><h3>행정팀</h3><p>예산·회계, 강사 행정, 구매·물품, 증빙 관리</p><small>실제 부서·담당자 배치 자료 미설정</small></article><article class="org-role org-education"><p class="org-role-level">교육 운영</p><h3>교육팀</h3><p>교육과정, 교육생, 수강배정, 교육일지 운영</p><small>실제 부서·담당자 배치 자료 미설정</small></article></div><div class="org-team-join" aria-hidden="true"></div><article class="org-role org-external"><p class="org-role-level">담당 교육 활동</p><h3>외부강사</h3><p>명부 연결 승인 후 배정된 프로그램·필요한 명단·공유 교육자료 이용</p><small>아래에서 실제 강사·계정·프로그램 연결을 확인합니다.</small></article></div><p class="aa-scope">이 도표는 정해진 역할 구조입니다. 명부에 있는 사람을 임의로 부서에 배치하거나 인원을 추정하지 않습니다. 실제 접근권한은 사용자·권한에서 별도로 관리합니다.</p></section>`;
  }
  private accounts(context: Context, instructorId: string) { return context.admin.accounts.filter(account => account.kind === "instructor" && account.instructorId === instructorId); }
  private connectionLabel(context: Context, instructorId: string | null) {
    if (!instructorId) return "명부 연결 없음";
    if (context.deleted.has(instructorId)) return "명부 삭제 · 접근 중지";
    const person = context.people.people.find(row => row.id === instructorId);
    if (person?.data.status !== "active") return "명부 비활성 · 접근 중지";
    const accounts = this.accounts(context, instructorId);
    return accounts.length ? accounts.map(accountStatus).join(" / ") : "연결 계정 없음";
  }
  private content() {
    const context = this.context(), busy = this.refreshing || this.ports.account.state().busy || this.ports.people.state().busy || this.ports.operations.state().busy || this.ports.lifecycle?.state().busy;
    const header = `<header class="aa-heading"><div><p class="eyebrow">ORGANIZATION & CONNECTIONS</p><h1>기관·조직</h1><p>역할 구조와 실제 강사·프로그램·계정의 연결을 함께 확인합니다.</p></div><div class="aa-actions"><button type="button" data-go="사용자·권한">사용자·권한 관리</button><button id="org-refresh" type="button" ${busy || !context ? "disabled" : ""}>연결 정보 새로고침</button></div></header><p class="aa-notice" role="status" aria-live="polite">${esc(this.notice || (this.refreshing ? "기관 연결 정보를 다시 확인합니다." : "권한이 허용된 현재 기관의 저장값만 표시합니다."))}</p>`;
    if (!context || this.refreshing) return header + this.gate();
    const instructors = context.people.people.filter(row => row.kind === "instructor" && !context.deleted.has(row.id)), learners = context.people.people.filter(row => row.kind === "learner" && !context.deleted.has(row.id));
    const linkedPrograms = context.operations.programs.filter(program => context.people.assignments.some(assignment => assignment.programId === program.id && !!assignment.instructorId && !context.deleted.has(assignment.instructorId)));
    return header + this.roleChart() + `<div class="org-facts" aria-label="현재 연결 자료 집계"><div><span>강사 명부 · 삭제 제외</span><strong>${instructors.length}명</strong></div><div><span>교육생 명부 · 삭제 제외</span><strong>${learners.length}명</strong></div><div><span>등록 프로그램 · 활성·비활성</span><strong>${context.operations.programs.length}개</strong></div><div><span>강사 명부와 연결된 프로그램</span><strong>${linkedPrograms.length}개</strong></div></div>${this.relatedDetail(context)}${this.instructorTable(context, instructors)}${this.programTable(context)}`;
  }
  private sortOptions(selected: DirectorySort, programme = false) { return directorySortOptions.filter(option => !programme || ["name-asc", "name-desc", "status", "updated-new", "updated-old"].includes(option.value)).map(option => `<option value="${option.value}" ${option.value === selected ? "selected" : ""}>${esc(programme && option.value === "status" ? "운영 상태순" : option.label)}</option>`).join(""); }
  private instructorTable(context: Context, rows: PersonRecord[]) {
    const filtered = sortDirectoryRows(rows.filter(person => match([person.data.name, person.data.phone, person.id, ...context.people.assignments.filter(assignment => assignment.instructorId === person.id).map(assignment => context.operations.programs.find(program => program.id === assignment.programId)?.data.title || "")].join(" "), this.instructorSearch)), this.instructorSort);
    return `<section class="aa-card"><h2>강사 연결 현황</h2><div class="org-filters"><label>강사·담당 프로그램 검색<input id="org-instructor-search" type="search" value="${esc(this.instructorSearch)}" placeholder="강사 이름·프로그램·연락처"></label><label>강사 정렬<select id="org-instructor-sort">${this.sortOptions(this.instructorSort)}</select></label></div><div class="aa-table-scroll" tabindex="0"><table><caption>실제 강사 명부와 프로그램·계정 연결 ${filtered.length}명</caption><thead><tr><th>강사·나이</th><th>명부 상태</th><th>연결 프로그램</th><th>로그인 계정 연결</th><th>관련 정보</th></tr></thead><tbody>${filtered.map(person => `<tr data-org-instructor-row="${esc(person.id)}"><th scope="row">${esc(person.data.name)}<small>${esc(directoryAgeLabel(person.data.birthDate))}</small></th><td>${person.data.status === "active" ? "활성" : "비활성"}</td><td>${context.people.assignments.filter(assignment => assignment.instructorId === person.id).map(assignment => context.operations.programs.find(program => program.id === assignment.programId)?.data.title).filter(Boolean).map(esc).join("<br>") || "배정 없음"}</td><td>${esc(this.connectionLabel(context, person.id))}</td><td><button type="button" data-org-instructor="${esc(person.id)}">관련 정보 보기</button></td></tr>`).join("") || '<tr><td colspan="5">조건에 맞는 강사 정보가 없습니다.</td></tr>'}</tbody></table></div></section>`;
  }
  private programTable(context: Context) {
    const wrapped = context.operations.programs.filter(program => {
      const assignment = context.people.assignments.find(row => row.programId === program.id), person = context.people.people.find(row => row.id === assignment?.instructorId);
      return match([program.data.title, program.data.room, program.data.category, program.data.sourceId || "", program.id, program.data.instructorName, person?.data.name || ""].join(" "), this.programSearch);
    }).map(row => ({ id: row.id, data: { name: row.data.title, status: row.data.active ? "active" : "inactive" }, updatedAt: row.updatedAt, row }));
    const rows = sortDirectoryRows(wrapped, this.programSort).map(value => value.row);
    return `<section class="aa-card"><h2>프로그램 연결 현황</h2><div class="org-filters"><label>프로그램·강사 검색<input id="org-program-search" type="search" value="${esc(this.programSearch)}" placeholder="프로그램·강사·강의실"></label><label>프로그램 정렬<select id="org-program-sort">${this.sortOptions(this.programSort, true)}</select></label></div><div class="aa-table-scroll" tabindex="0"><table><caption>프로그램별 명부 ID 연결 ${rows.length}개</caption><thead><tr><th>프로그램</th><th>요일·시간</th><th>연결 강사</th><th>계정 연결 상태</th><th>관련 정보</th></tr></thead><tbody>${rows.map(program => {
      const assignment = context.people.assignments.find(row => row.programId === program.id), person = context.people.people.find(row => row.id === assignment?.instructorId);
      return `<tr data-org-program-row="${esc(program.id)}"><th scope="row">${esc(program.data.title)}<small>${program.data.active ? "활성" : "비활성"} · ${program.data.academicYear}년 ${program.data.semester}학기</small></th><td>${["", "월", "화", "수", "목", "금", "토", "일"][program.data.weekday] || "확인 필요"} · ${esc(program.data.startTime)}–${esc(program.data.endTime)}</td><td>${person ? esc(context.deleted.has(person.id) ? "삭제된 강사 명부" : person.data.name) : "명부 ID 연결 없음"}${!person && program.data.instructorName ? `<small>기존 저장 표시: ${esc(program.data.instructorName)} · 명부 ID 연결 확인 필요</small>` : ""}</td><td>${esc(this.connectionLabel(context, assignment?.instructorId || null))}</td><td><button type="button" data-org-program="${esc(program.id)}">관련 정보 보기</button></td></tr>`;
    }).join("") || '<tr><td colspan="5">조건에 맞는 프로그램이 없습니다.</td></tr>'}</tbody></table></div></section>`;
  }
  private accountCards(context: Context, person: PersonRecord | undefined) {
    if (!person) return '<p class="aa-empty">연결된 강사 명부가 없어 계정 연결을 확인할 수 없습니다.</p>';
    const accounts = this.accounts(context, person.id);
    return `<h3>강사 명부 ↔ 로그인 계정</h3>${accounts.map(account => `<div class="org-account-link" data-org-account="${esc(account.userId)}"><strong>${esc(account.name)}</strong><p>${esc(account.email)}</p><dl><dt>계정 ID</dt><dd><code>${esc(account.userId)}</code></dd><dt>강사 명부 ID</dt><dd><code>${esc(account.instructorId)}</code></dd><dt>연결 상태</dt><dd>${esc(accountStatus(account))}${context.deleted.has(person.id) || person.data.status !== "active" ? " · 명부 상태로 접근 중지" : ""}</dd><dt>담당 프로그램 조회</dt><dd>${account.permissions.programs.read ? "허용된 담당 범위" : "미허용"}</dd></dl></div>`).join("") || '<p class="aa-empty">이 강사 명부에 연결된 로그인 계정이 없습니다. 강사 계정 생성 후 연결 신청을 승인해야 담당 프로그램을 이용할 수 있습니다.</p>'}<button type="button" data-go="사용자·권한">계정 연결·권한 확인</button>`;
  }
  private programDetails(context: Context, program: OpsRecord<"program">) {
    const assignment = context.people.assignments.find(row => row.programId === program.id), person = context.people.people.find(row => row.id === assignment?.instructorId);
    return `<div class="org-relation"><h3>${esc(program.data.title)}</h3><dl><dt>프로그램 ID</dt><dd><code>${esc(program.id)}</code></dd><dt>원본 프로그램 ID</dt><dd><code>${esc(program.data.sourceId || "직접 등록 · 원본 ID 없음")}</code></dd><dt>연결 강사</dt><dd>${person ? esc(person.data.name) : "명부 ID 연결 없음"}</dd><dt>강사 명부 ID</dt><dd>${assignment?.instructorId ? `<code>${esc(assignment.instructorId)}</code>` : "미설정"}</dd><dt>프로그램 저장 표시</dt><dd>${esc(program.data.instructorName || "미입력")}</dd><dt>연결 계정 상태</dt><dd>${esc(this.connectionLabel(context, assignment?.instructorId || null))}</dd></dl>${person ? `<button type="button" data-org-instructor="${esc(person.id)}">이 강사의 관련 정보</button>` : '<button type="button" data-go="강사·계약">담당 강사 명부 연결</button>'}</div>`;
  }
  private relatedDetail(context: Context) {
    if (!this.selected) return "";
    const close = '<button id="org-detail-close" type="button">관련 정보 닫기</button>';
    if (this.selected.kind === "program") {
      const program = context.operations.programs.find(row => row.id === this.selected!.id); if (!program) return "";
      const assignment = context.people.assignments.find(row => row.programId === program.id), person = context.people.people.find(row => row.id === assignment?.instructorId);
      return `<section id="org-related-detail" class="aa-card org-detail" tabindex="-1" aria-label="프로그램 관련 정보"><div class="aa-heading"><h2>프로그램 관련 정보</h2>${close}</div>${this.programDetails(context, program)}${this.accountCards(context, person)}</section>`;
    }
    const person = context.people.people.find(row => row.id === this.selected!.id && row.kind === "instructor"); if (!person || context.deleted.has(person.id)) return "";
    const programs = context.people.assignments.filter(row => row.instructorId === person.id).map(row => context.operations.programs.find(program => program.id === row.programId)).filter((row): row is OpsRecord<"program"> => !!row);
    return `<section id="org-related-detail" class="aa-card org-detail" tabindex="-1" aria-label="강사 관련 정보"><div class="aa-heading"><h2>${esc(person.data.name)} · 관련 정보</h2>${close}</div><dl><dt>강사 명부 ID</dt><dd><code>${esc(person.id)}</code></dd><dt>명부 상태</dt><dd>${person.data.status === "active" ? "활성" : "비활성"}</dd><dt>나이</dt><dd>${esc(directoryAgeLabel(person.data.birthDate))}</dd></dl>${this.accountCards(context, person)}<h3>강사 명부 ↔ 담당 프로그램</h3>${programs.map(program => `<div class="org-relation"><strong>${esc(program.data.title)}</strong><code>${esc(program.id)}</code><button type="button" data-org-program="${esc(program.id)}">프로그램 관련 정보</button></div>`).join("") || '<p class="aa-empty">명부 ID로 연결된 프로그램이 없습니다. 같은 이름을 가진 프로그램 표시만으로 담당 강사를 추정하지 않습니다.</p>'}</section>`;
  }
  private paint() {
    if (!this.root?.isConnected) return;
    const active = document.activeElement;
    if (active instanceof HTMLInputElement && this.root.contains(active) && active.id) this.focus = { id: active.id, start: active.selectionStart, end: active.selectionEnd };
    this.root.innerHTML = this.content(); this.bind();
    const input = this.focus ? this.root.querySelector<HTMLInputElement>(`#${CSS.escape(this.focus.id)}`) : null;
    if (input && !input.disabled) { input.focus({ preventScroll: true }); try { input.setSelectionRange(this.focus!.start, this.focus!.end); } catch { /* Search/typed controls may not support selection. */ } }
  }
  private showDetail(selection: Selection) { this.selected = selection; this.focus = null; this.paint(); this.root?.querySelector<HTMLElement>("#org-related-detail")?.focus(); }
  private async refresh() {
    const context = this.context(); if (!context || this.refreshing) return;
    const token = this.generation; this.refreshing = true; this.paint();
    const results = await Promise.allSettled([this.ports.account.refresh(), this.ports.people.refresh(), this.ports.operations.refresh(), ...(this.ports.lifecycle ? [this.ports.lifecycle.refresh()] : [])]);
    if (token !== this.generation) return;
    this.refreshing = false; this.notice = results.every(result => result.status === "fulfilled" && result.value) && this.context() ? "현재 기관의 명부·프로그램·계정 연결을 다시 확인했습니다." : "일부 연결 정보를 확인하지 못했습니다. 같은 계정·기관의 권한을 다시 확인해 주세요."; this.paint();
  }
  private bind() {
    const root = this.root!;
    root.querySelector<HTMLButtonElement>("#org-refresh")?.addEventListener("click", () => { void this.refresh(); });
    root.querySelector<HTMLInputElement>("#org-instructor-search")?.addEventListener("input", event => { this.instructorSearch = (event.target as HTMLInputElement).value; this.paint(); });
    root.querySelector<HTMLInputElement>("#org-program-search")?.addEventListener("input", event => { this.programSearch = (event.target as HTMLInputElement).value; this.paint(); });
    root.querySelector<HTMLSelectElement>("#org-instructor-sort")?.addEventListener("change", event => { this.instructorSort = (event.target as HTMLSelectElement).value as DirectorySort; this.paint(); });
    root.querySelector<HTMLSelectElement>("#org-program-sort")?.addEventListener("change", event => { this.programSort = (event.target as HTMLSelectElement).value as DirectorySort; this.paint(); });
    root.querySelectorAll<HTMLButtonElement>("[data-org-instructor]").forEach(button => { button.onclick = () => this.showDetail({ kind: "instructor", id: button.dataset.orgInstructor! }); });
    root.querySelectorAll<HTMLButtonElement>("[data-org-program]").forEach(button => { button.onclick = () => this.showDetail({ kind: "program", id: button.dataset.orgProgram! }); });
    root.querySelector<HTMLButtonElement>("#org-detail-close")?.addEventListener("click", () => { this.selected = null; this.paint(); });
  }
}
