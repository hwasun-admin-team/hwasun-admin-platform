import { escapeText as esc } from "./practical-workspace";
import { selectedTimetableTerm, selectTimetableTerm } from "./timetable-ui";
import {
  BrowserCurriculumRepository, curriculumDays, emptyCurriculum,
  paymentRanges, sortCourses, type Course, type Curriculum,
} from "./curriculum";
import "./curriculum.css";

const repository = new BrowserCurriculumRepository();
let catalog: { raw: string | null; value: Curriculum } | undefined;
let loadError = "";
let notice = "";
let saving = false;
let instructorName = "";
let selectedCourseId = "";
const courseDrafts = new Map<string, { values: Course; initial: string }>();

function newCourse(): Course {
  const { year, semester } = selectedTimetableTerm();
  return {
    id: "", year, semester, name: "", instructorId: "", category: "external",
    weekday: 0, start: "10:00", end: "11:30", room: "",
    sessionCount: 20, plannedHours: "", firstDate: "", lastDate: "", paymentEvery: 10,
  };
}
function currentDraft() {
  const { year, semester } = selectedTimetableTerm();
  const key = `${year}-${semester}`;
  let draft = courseDrafts.get(key);
  if (!draft) {
    const values = newCourse();
    draft = { values, initial: JSON.stringify(values) };
    courseDrafts.set(key, draft);
  }
  return draft;
}
export function hasUnsavedCurriculum() {
  return !!instructorName.trim() || [...courseDrafts.values()].some(draft => JSON.stringify(draft.values) !== draft.initial);
}
function readCatalog() {
  try {
    catalog = repository.load();
    loadError = "";
  } catch {
    loadError = "교육과정 저장본을 읽지 못했습니다. 기존 기록을 보호하기 위해 저장을 중지했습니다.";
  }
}
function teacherName(course: Course) {
  return catalog?.value.instructors.find(instructor => instructor.id === course.instructorId)?.name ?? "";
}
function selectOptions(current: number, max: number) {
  return Array.from({ length: max }, (_, index) => `<option value="${index + 1}" ${current === index + 1 ? "selected" : ""}>${index + 1}학기</option>`).join("");
}

function courseForm() {
  const course = currentDraft().values;
  const teachers = [...(catalog?.value.instructors ?? [])].sort((a, b) => a.name.localeCompare(b.name, "ko"));
  return `<form id="curriculum-course-form" class="curriculum-card">
    <h2>${course.id ? "과목 수정" : "과목 등록"}</h2>
    <fieldset class="curriculum-fields" ${saving || loadError ? "disabled" : ""}>
      <label>과목명<input name="name" maxlength="100" required value="${esc(course.name)}"></label>
      <label>강사<select name="instructorId" aria-label="과목 담당 강사" required><option value="">등록 강사 선택</option>${teachers.map(instructor => `<option value="${esc(instructor.id)}" ${course.instructorId === instructor.id ? "selected" : ""}>${esc(instructor.name)} · ${esc(instructor.id.slice(0, 8))}</option>`).join("")}</select></label>
      <label>구분<select name="category" aria-label="강사 구분"><option value="external" ${course.category === "external" ? "selected" : ""}>외부 강사</option><option value="internal" ${course.category === "internal" ? "selected" : ""}>내부 강사</option></select></label>
      <label>요일<select name="weekday" aria-label="수업 요일">${curriculumDays.map((day, index) => `<option value="${index}" ${course.weekday === index ? "selected" : ""}>${day}요일</option>`).join("")}</select></label>
      <label>시작 시간<input name="start" type="time" required value="${esc(course.start)}"></label>
      <label>종료 시간<input name="end" type="time" required value="${esc(course.end)}"></label>
      <label>강의실<input name="room" maxlength="60" value="${esc(course.room)}"></label>
      <label>계획 강의횟수<input name="sessionCount" type="number" min="1" max="500" step="1" required value="${course.sessionCount}"></label>
      <label>계획 시수<input name="plannedHours" type="number" min="0.01" max="99999" step="0.01" value="${esc(course.plannedHours)}"></label>
      <label>개강일<input name="firstDate" type="date" value="${esc(course.firstDate)}"></label>
      <label>종강 예정일<input name="lastDate" type="date" value="${esc(course.lastDate)}"></label>
      <label>지급 구간당 강의횟수<input name="paymentEvery" type="number" min="1" max="500" step="1" required value="${course.paymentEvery}"></label>
      <div class="curriculum-form-actions"><button type="submit" class="primary">${course.id ? "과목 수정 저장" : "과목 등록 저장"}</button>${course.id ? '<button type="button" id="curriculum-edit-close">수정 닫기</button>' : ""}</div>
    </fieldset>
  </form>`;
}

function courseList() {
  const { year, semester } = selectedTimetableTerm();
  const courses = sortCourses((catalog?.value.courses ?? []).filter(course => course.year === year && course.semester === semester), catalog?.value.instructors ?? []);
  if (!courses.length) return '<p class="curriculum-empty">이번 학기에 등록된 과목이 없습니다. 강사를 연결하고 첫 과목을 등록하세요.</p>';
  return `<div class="curriculum-table-wrap"><table class="curriculum-table"><caption>${year}학년도 ${semester}학기 교육과정 · 월~금, 시작 시간, 강사명 순</caption>
    <thead><tr><th>요일 · 시간</th><th>과목 · 강사</th><th>강의실</th><th>계획</th><th>지급 회차 구간</th><th>관리</th></tr></thead>
    <tbody>${courses.map(course => `<tr>
      <td>${curriculumDays[course.weekday]}요일<br>${course.start}–${course.end}</td>
      <td><strong>${esc(course.name)}</strong><br>${esc(teacherName(course))} <small>${course.category === "external" ? "외부" : "내부"}</small></td>
      <td>${esc(course.room) || "미입력"}</td>
      <td>${course.sessionCount}강${course.plannedHours ? ` · ${esc(course.plannedHours)}시수` : ""}<br><small>${esc(course.firstDate) || "개강일 미입력"} ~ ${esc(course.lastDate) || "종강일 미입력"}</small></td>
      <td>${paymentRanges(course.sessionCount, course.paymentEvery).map(range => `${range.installment}차 ${range.first}~${range.last}강`).join("<br>")}</td>
      <td><button type="button" data-course-edit="${esc(course.id)}" ${saving ? "disabled" : ""}>수정</button><button type="button" data-course-layout="${esc(course.id)}">A4 서식 보기</button></td>
    </tr>`).join("")}</tbody></table></div>`;
}

export function curriculumView() {
  if (!catalog && !loadError) readCatalog();
  const { year, semester } = selectedTimetableTerm();
  return `<section class="curriculum" aria-labelledby="curriculum-title">
    <h1 id="curriculum-title">교육과정</h1>
    <form id="curriculum-term" class="curriculum-term">
      <label>학년도<input name="year" type="number" min="1900" max="9999" value="${year}" required></label>
      <label>학기<select name="semester" aria-label="교육과정 학기">${selectOptions(semester, 2)}</select></label>
      <button type="submit">학기 열기</button>
      <button type="button" id="curriculum-reload" ${saving ? "disabled" : ""}>저장본 다시 읽기</button>
    </form>
    <p class="curriculum-storage">과목 설정과 강사 이름은 이 브라우저에 저장됩니다. 주소·주민등록번호·연락처·계좌와 증빙은 비공개 저장 연결 준비 중입니다.</p>
    <p id="curriculum-notice" role="status" aria-live="polite">${esc(loadError || notice)}</p>
    <div class="curriculum-card">
      <h2>강사 연결</h2>
      <form id="curriculum-instructor-form" class="curriculum-term">
        <label>강사 이름<input name="instructorName" maxlength="80" required value="${esc(instructorName)}"></label>
        <button type="submit" ${saving || loadError ? "disabled" : ""}>강사 등록</button>
      </form>
      <p>등록 강사를 과목에서 선택하면 여러 과목에 같은 강사를 연결할 수 있습니다. 동명이인은 표시된 강사 식별번호로 구분합니다.</p>
    </div>
    ${courseForm()}
    <section class="curriculum-list" aria-label="학기 과목 목록"><h2>${year}학년도 ${semester}학기 과목</h2>${courseList()}</section>
    <details class="curriculum-plan"><summary>지급 서류 연동 계획</summary>
      <p>과목과 강사 → 예정 회차 → 결강·보강 반영 → 확인된 교육일지 → 지급 구간 선택 → 요청 시 증빙 묶음 생성 순서로 연결합니다.</p>
      <p>강사비 지급내역서와 강의확인서는 A4 한 장에 함께 배치하고, 신분증·통장사본·교육일지 6쪽 모아찍기를 같은 지급 건에 연결할 예정입니다. 현재 A4 서식 보기는 양식 배치를 확인하는 화면입니다.</p>
    </details>
    <section id="curriculum-document-preview" aria-label="지급 서류 서식 미리보기" hidden></section>
  </section>`;
}

function readCourse(form: HTMLFormElement): Course {
  const data = new FormData(form);
  const value = (key: string) => String(data.get(key) ?? "").trim();
  return {
    ...currentDraft().values,
    name: value("name"), instructorId: value("instructorId"), category: value("category") as Course["category"],
    weekday: Number(value("weekday")), start: value("start"), end: value("end"), room: value("room"),
    sessionCount: Number(value("sessionCount")), plannedHours: value("plannedHours"),
    firstDate: value("firstDate"), lastDate: value("lastDate"), paymentEvery: Number(value("paymentEvery")),
  };
}

function documentSheet(course: Course, installment: number) {
  const range = paymentRanges(course.sessionCount, course.paymentEvery)[installment];
  // The supplied examples define the layout. Actual attendance, rates and private profiles are not populated by a plan.
  const rows = Array.from({ length: 10 }, (_, index) => `<tr><td>${index === 0 ? esc(teacherName(course)) : ""}</td><td></td><td>${index < range.last - range.first + 1 ? range.first + index : ""}</td><td></td><td></td><td></td><td></td><td></td><td></td><td></td><td></td></tr>`).join("");
  const continued = range.last - range.first + 1 > 10 ? '<p class="payment-layout-note">이 서식은 10회차 배치 확인용입니다. 10회 초과 구간의 실제 출력 분량은 추가 양식 확인 후 연결합니다.</p>' : "";
  return `<article class="payment-a4" aria-label="A4 한 장 통합 서식">
    <section class="payment-statement">
      <div class="payment-letterhead"><span>${course.year}학년도 ${course.semester}학기 · ${course.category === "external" ? "외부" : "내부"} 강사</span><span>결재　부원장 ______　교육원장 ______</span></div>
      <h2>강사비 지급내역서</h2>
      <p class="payment-identification">과목 ${esc(course.name)}　강사 ${esc(teacherName(course))}　${range.installment}차 · ${range.first}~${range.last}강</p>
      <table><thead><tr><th rowspan="2">성명</th><th rowspan="2">일자<br>(시간)</th><th rowspan="2">강의<br>횟수</th><th colspan="3">강사비</th><th colspan="3">원천징수 공제액</th><th rowspan="2">실지급액<br>A−B</th><th rowspan="2">비고</th></tr><tr><th>계(A)</th><th>단가</th><th>초과</th><th>계(B)</th><th>소득세</th><th>지방소득세</th></tr></thead>
        <tbody><tr class="payment-total"><th>합계</th><td></td><td></td><td></td><td></td><td></td><td></td><td></td><td></td><td></td><td></td></tr>${rows}</tbody>
      </table>
      ${continued}
    </section>
    <section class="lecture-confirmation">
      <h2>강 의 확 인 서</h2>
      <dl><div><dt>사업명</dt><dd>____________________________</dd></div>
        <div><dt>일시</dt><dd>____________________________　(총 _____시간)</dd></div>
        <div><dt>장소</dt><dd>${esc(course.room) || "____________________________"}</dd></div>
        <div><dt>프로그램명</dt><dd>${esc(course.name)}</dd></div>
        <div><dt>강사</dt><dd>${esc(teacherName(course))}</dd></div>
        <div><dt>생년월일</dt><dd>____________________________</dd></div>
        <div><dt>연락처</dt><dd>____________________________</dd></div>
        <div><dt>강사비</dt><dd>____________________________</dd></div>
        <div><dt>입금계좌</dt><dd>____________________________</dd></div>
      </dl>
      <p class="payment-consent">개인정보 수집·이용 동의 문구와 원천징수 표시는 기관 확인 후 적용</p>
      <p class="payment-signature">년　　 월　　 일<br>강사 ____________________　(서명 또는 인)</p>
      <h3>화순장애인평생교육원</h3>
    </section>
  </article>`;
}

function showLayout(course: Course, installment = 0) {
  selectedCourseId = course.id;
  const host = document.querySelector<HTMLElement>("#curriculum-document-preview")!;
  const ranges = paymentRanges(course.sessionCount, course.paymentEvery);
  host.hidden = false;
  host.innerHTML = `<div class="payment-preview-controls">
    <h2>A4 통합 서식 미리보기</h2>
    <label>지급 구간<select id="payment-range" aria-label="지급 구간">${ranges.map((range, index) => `<option value="${index}" ${index === installment ? "selected" : ""}>${range.installment}차 · ${range.first}~${range.last}강</option>`).join("")}</select></label>
    <button type="button" id="payment-layout-print">서식 인쇄</button>
    <p>실제 출강·금액·비공개 강사정보 연결 전의 서식입니다.</p>
  </div>${documentSheet(course, installment)}`;
  host.querySelector<HTMLSelectElement>("#payment-range")!.onchange = event => {
    showLayout(course, Number((event.target as HTMLSelectElement).value));
  };
  host.querySelector<HTMLButtonElement>("#payment-layout-print")!.onclick = () => {
    document.body.classList.add("printing-payment-sheet");
    window.print();
  };
}

export function bindCurriculum(render: () => void) {
  const courseForm = document.querySelector<HTMLFormElement>("#curriculum-course-form")!;
  const termForm = document.querySelector<HTMLFormElement>("#curriculum-term")!;
  const instructorForm = document.querySelector<HTMLFormElement>("#curriculum-instructor-form")!;
  const draft = currentDraft();
  const commit = async (next: Curriculum, message: string, saved: () => void) => {
    if (saving || loadError || !catalog) return;
    saving = true;
    render();
    try {
      catalog = await repository.save(next, catalog.raw);
      saved();
      notice = message;
    } catch (error) {
      notice = error instanceof Error ? error.message : "교육과정을 저장하지 못했습니다. 입력은 이 창에 남아 있습니다.";
    } finally {
      saving = false;
      render();
    }
  };

  termForm.onsubmit = event => {
    event.preventDefault();
    const data = new FormData(termForm);
    selectTimetableTerm(Number(data.get("year")), Number(data.get("semester")));
    selectedCourseId = "";
    notice = "";
    render();
  };
  document.querySelector<HTMLButtonElement>("#curriculum-reload")!.onclick = () => {
    readCatalog();
    notice = loadError ? "" : "교육과정 저장본을 다시 읽었습니다. 작성 중인 입력은 유지됩니다.";
    render();
  };
  instructorForm.oninput = () => {
    instructorName = String(new FormData(instructorForm).get("instructorName") ?? "");
  };
  instructorForm.onsubmit = event => {
    event.preventDefault();
    if (!catalog || !instructorName.trim()) return;
    const instructor = { id: crypto.randomUUID(), name: instructorName.trim() };
    const next = { ...catalog.value, instructors: [...catalog.value.instructors, instructor] };
    void commit(next, "강사를 등록했습니다. 과목에서 선택해 연결하세요.", () => {
      instructorName = "";
      draft.values.instructorId = instructor.id;
    });
  };
  courseForm.oninput = () => { draft.values = readCourse(courseForm); };
  courseForm.onchange = () => { draft.values = readCourse(courseForm); };
  courseForm.onsubmit = event => {
    event.preventDefault();
    if (!catalog) return;
    const course = { ...readCourse(courseForm), id: draft.values.id || crypto.randomUUID() };
    const next = { ...catalog.value, courses: [...catalog.value.courses.filter(item => item.id !== course.id), course] };
    void commit(next, "교육과정을 이 브라우저에 저장했습니다.", () => {
      draft.values = { ...newCourse(), year: course.year, semester: course.semester };
      draft.initial = JSON.stringify(draft.values);
    });
  };
  document.querySelector<HTMLButtonElement>("#curriculum-edit-close")?.addEventListener("click", () => {
    draft.values = newCourse();
    draft.initial = JSON.stringify(draft.values);
    render();
  });
  document.querySelectorAll<HTMLButtonElement>("[data-course-edit]").forEach(button => {
    button.onclick = () => {
      const course = catalog?.value.courses.find(item => item.id === button.dataset.courseEdit);
      if (!course) return;
      // Keep a filled form until the user explicitly saves or closes it.
      if (JSON.stringify(draft.values) !== draft.initial) {
        notice = "작성 중인 과목을 먼저 저장해 주세요.";
        document.querySelector("#curriculum-notice")!.textContent = notice;
        return;
      }
      draft.values = { ...course };
      draft.initial = JSON.stringify(draft.values);
      render();
      document.querySelector<HTMLInputElement>('#curriculum-course-form input[name="name"]')?.focus();
    };
  });
  document.querySelectorAll<HTMLButtonElement>("[data-course-layout]").forEach(button => {
    button.onclick = () => {
      const course = catalog?.value.courses.find(item => item.id === button.dataset.courseLayout);
      if (!course) return;
      showLayout(course);
      document.querySelector("#curriculum-document-preview")?.scrollIntoView({ block: "start" });
    };
  });
  const selected = catalog?.value.courses.find(course => course.id === selectedCourseId);
  if (selected) showLayout(selected);
}

window.addEventListener("afterprint", () => document.body.classList.remove("printing-payment-sheet"));
