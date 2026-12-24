import { compareEducationPrograms, educationProgramTitle, educationSearchText } from "./education-order";
import { weeklyTimetable } from "./operations-timetable";
import { escapeText as escape } from "./practical-workspace";
import type { OpsProgram, OpsSnapshot } from "./operations-types";
import "./preliminary-enrollment.css";

export type PreliminaryLearner = { id: string; name: string; institutionNumber: string };

const isRegularCourse = (program: OpsProgram) => !/직업\s*체험|특\s*강/.test(program.title + " " + program.category);

const proposedSchedule = [
  [
    ["컴퓨터 활용", "음악교실", "창의미술"], ["놀이체육 A", "생활체육 기초", "생활배움"],
    ["기초영어 B", "스마트기기 기초", "창의미술"], ["실용독서", "생활체육 심화", "생활배움"],
    ["디지털문해", "영상교양", "문화예술"],
  ],
  [
    ["서예", "기초영어 A", "생활배움"], ["문해교실 중급", "바리스타", "창의미술"],
    ["놀이체육 B", "뜨개질 기초", "생활배움"], ["문해교실 기초", "뜨개질 중급", "창의미술"],
    ["디지털문해", "영상교양", "문화예술"],
  ],
];

function proposedPrograms() {
  return proposedSchedule.flatMap((week, period) => week.flatMap((rooms, day) => rooms.map((title, room) => {
    const id = `proposal-${period}-${day}-${room}`;
    const data: OpsProgram = {
      title, sourceId: null, category: "", academicYear: 2027, semester: 1, weekday: day + 1,
      room: `강의실 ${room + 1}`, startTime: period ? "13:30" : "10:00", endTime: period ? "15:00" : "11:30",
      active: true, scheduleMode: "weekly", sessionDates: [], capacity: null, instructorName: "", notes: "",
    };
    return { id, data, editable: false };
  })));
}

function loadInstructorNames(): Record<string, string> {
  try {
    const value: unknown = JSON.parse(import.meta.env.VITE_PRELIMINARY_INSTRUCTORS ?? "{}");
    if (!value || typeof value !== "object" || Array.isArray(value)) return {};
    return Object.fromEntries(Object.entries(value).filter((entry): entry is [string, string] => typeof entry[1] === "string")
      .map(([title, name]) => [educationSearchText(title), name.trim()]));
  } catch {
    return {};
  }
}

const preliminaryInstructors = loadInstructorNames();

function preliminaryCourse(data: OpsProgram): OpsProgram {
  const key = educationSearchText(educationProgramTitle(data.title));
  if (key === "창의미술" || key === "생활배움" || /^자조\s*모임/.test(data.title)) {
    return { ...data, title: "자조 모임", instructorName: "내부직원" };
  }
  return { ...data, instructorName: preliminaryInstructors[key] ?? data.instructorName };
}

export class PreliminaryEnrollment {
  private learnerId = "";
  private printRequest = 0;
  private printUrl = "";
  private createPrintBatch: (() => HTMLElement[]) | null = null;
  private ranksByLearner = new Map<string, Map<string, number>>();
  private candidates = new Map<string, OpsProgram>();

  clear() {
    this.printRequest++;
    if (this.printUrl) URL.revokeObjectURL(this.printUrl);
    this.printUrl = "";
    this.learnerId = "";
    this.createPrintBatch = null;
    this.ranksByLearner.clear();
    this.candidates.clear();
  }

  view(snapshot: OpsSnapshot | null, message: string, directory: PreliminaryLearner[] | null, printLearnerId?: string) {
    const heading = '<header class="oe-heading"><div><h1>예비수강신청</h1><p>2027학년도 1학기</p></div></header>';
    if (printLearnerId === undefined) this.createPrintBatch = null;
    if (!snapshot) return heading + `<p role="status">${escape(message || "교육과정·교육생·수강배정 조회 권한과 공동 원장 연결을 확인해 주세요.")}</p>`;

    const programs = snapshot.programs.filter(({ data }) =>
      data.academicYear === 2026 && data.semester === 2 && isRegularCourse(data));
    const programIds = new Set(programs.map(row => row.id));
    const enrollments = snapshot.enrollments.filter(({ data }) =>
      data.status !== "waitlisted" && programIds.has(data.programId));
    const enrolled = new Set(enrollments.map(row => row.data.learnerId));
    const learners = [...(directory ?? snapshot.learners.filter(row => row.data.status === "active")
      .map(row => ({ id: row.id, name: row.data.name, institutionNumber: row.data.institutionNumber })))]
      .sort((a, b) => a.name.localeCompare(b.name, "ko") || a.id.localeCompare(b.id));
    if (!learners.some(row => row.id === this.learnerId)) {
      this.learnerId = learners.find(row => enrolled.has(row.id))?.id ?? learners[0]?.id ?? "";
    }
    const picker = `<label class="preliminary-picker">등록 교육생 ${learners.length}명 <select id="preliminary-learner" ${learners.length ? "" : "disabled"}>${learners.map(row =>
      `<option value="${escape(row.id)}" ${row.id === this.learnerId ? "selected" : ""}>${escape(row.name)}</option>`).join("")}</select></label>`;
    const learner = learners.find(row => row.id === (printLearnerId ?? this.learnerId));
    if (!learner) return heading + picker + `<p role="status">${directory ? "이 프로젝트에 재원 중인 등록 교육생이 없습니다." : "교육생 명부 연결을 확인하고 있습니다."}</p>`;
    if (printLearnerId === undefined) {
      this.createPrintBatch = () => learners.map(row => {
        const template = document.createElement("template");
        template.innerHTML = this.view(snapshot, message, directory, row.id);
        return template.content.querySelector<HTMLElement>(".preliminary-sheet")!;
      });
    }

    const history = new Set(enrollments.filter(row => row.data.learnerId === learner.id).map(row => row.data.programId));
    const entries = programs.filter(row => history.has(row.id)).sort(compareEducationPrograms)
      .map(row => ({
        id: row.id,
        data: { ...row.data, title: row.data.title.replace(/^\s*특화\s*상담\s*[-–—:：·]?\s*/, "") },
        editable: false,
      }))
      .filter(entry => !!entry.data.title.trim());
    const registered = snapshot.programs.filter(({ data }) =>
      data.academicYear === 2027 && data.semester === 1 && data.active && isRegularCourse(data))
      .sort(compareEducationPrograms).map(row => ({ id: row.id, data: row.data, editable: false }));
    const candidates = (registered.length ? registered : proposedPrograms())
      .map(entry => ({ ...entry, data: preliminaryCourse(entry.data) }));
    this.candidates = new Map(candidates.map(row => [row.id, row.data]));
    const ranks = this.ranksByLearner.get(learner.id) ?? new Map<string, number>();
    this.ranksByLearner.set(learner.id, ranks);
    for (const id of ranks.keys()) if (!this.candidates.has(id)) ranks.delete(id);
    return `<div class="preliminary-sheet">
      <div class="preliminary-toolbar">${heading}<div class="preliminary-toolbar-actions"><strong class="preliminary-learner-name">${escape(learner.name)}</strong><button type="button" id="preliminary-print">B4 인쇄용 PDF</button><button type="button" id="preliminary-print-all">일괄 전체출력</button></div></div>
      ${picker}
      <p class="preliminary-print-status" role="status"></p>
      <p class="preliminary-print-learner">교육생 ${escape(learner.name)}</p>
      <section class="preliminary-history" aria-label="직전 학기 수강 시간표">
        ${weeklyTimetable(entries, "", "2026-2학기 수강 시간표", "", true)}
      </section>
      <div class="preliminary-current"> ${weeklyTimetable(candidates, "", "2027-1학기 예비 시간표 신청", "", true, entry => {
        const rank = ranks.get(entry.id);
        return `<div class="preliminary-rank-control"><select data-preliminary-rank="${escape(entry.id)}" aria-label="${escape(entry.data.title)} 희망순위">
          <option value="">—</option>${Array.from({ length: 8 }, (_, i) => `<option value="${i + 1}" ${rank === i + 1 ? "selected" : ""}>${i + 1}순위</option>`).join("")}
          </select><span class="preliminary-print-rank">${rank ? rank + "순위" : ""}</span></div>`;
      })}
      </div>
      ${registered.length ? "" : '<p class="oe-footnote">첨부 예비 수요조사 양식의 편성안입니다. 정식 개설 과목은 교육과정 원장 등록 후 반영됩니다.</p>'}
      <p class="preliminary-rank-status" role="status"></p>
      <section class="preliminary-notes" aria-label="유의사항">
        <h2>유의사항</h2>
        <ul>
          <li>희망 과목에 1~8순위를 선택해 주세요. 최대 8개까지 선택할 수 있으며, 모든 순위를 채울 필요는 없습니다.</li>
          <li><strong class="preliminary-deadline">정식 수강신청 기간은 2월 1일(월)~2월 11일(목) 예정입니다.</strong></li>
          <li>화요일 생활체육 기초는 지체·뇌병변장애 교육생을 우선 배치합니다.</li>
          <li>실제 수강 배정은 희망순위, 정원, 교육생별 학습 특성 등을 종합해 결정합니다.</li>
        </ul>
      </section>
      ${entries.length ? "" : '<p role="status">이 교육생에게 연결된 2026학년도 2학기 수강 과목이 없습니다.</p>'}
    </div>`;
  }

  bind(root: HTMLElement, repaint: () => void) {
    root.querySelector<HTMLSelectElement>("#preliminary-learner")?.addEventListener("change", event => {
      invalidatePdf();
      this.learnerId = (event.currentTarget as HTMLSelectElement).value;
      repaint();
      root.querySelector<HTMLSelectElement>("#preliminary-learner")?.focus();
    });
    const invalidatePdf = () => {
      this.printRequest++;
      if (this.printUrl) URL.revokeObjectURL(this.printUrl);
      this.printUrl = "";
      const output = root.querySelector<HTMLElement>(".preliminary-print-status");
      if (output) output.textContent = "";
    };
    const selects = Array.from(root.querySelectorAll<HTMLSelectElement>("[data-preliminary-rank]"));
    const status = root.querySelector<HTMLElement>(".preliminary-rank-status");
    const ranks = this.ranksByLearner.get(this.learnerId);
    if (ranks && status) for (const select of selects) {
      select.addEventListener("change", () => {
        const id = select.dataset.preliminaryRank!;
        const candidate = this.candidates.get(id);
        const rank = Number(select.value);
        if (!candidate || rank < 0 || rank > 8 || !Number.isInteger(rank)) return;
        const others = [...ranks].filter(([other]) => other !== id);
        const duplicate = rank && others.find(([, value]) => value === rank);
        if (duplicate) {
          select.value = String(ranks.get(id) ?? "");
          status.textContent = `${rank}순위는 이미 ${this.candidates.get(duplicate[0])?.title ?? "다른 과목"}에 선택되어 있습니다.`;
          return;
        }
        invalidatePdf();
        if (rank) ranks.set(id, rank);
        else ranks.delete(id);
        for (const field of selects.filter(item => item.dataset.preliminaryRank === id)) {
          field.value = rank ? String(rank) : "";
          const printRank = field.nextElementSibling;
          if (printRank) printRank.textContent = rank ? rank + "순위" : "";
        }
        status.textContent = "";
      });
    }
    const printButtons = Array.from(root.querySelectorAll<HTMLButtonElement>("#preliminary-print, #preliminary-print-all"));
    for (const button of printButtons) button.addEventListener("click", async () => {
      const sheet = button.closest<HTMLElement>(".preliminary-sheet");
      if (!sheet || button.disabled) return;
      const request = ++this.printRequest;
      const all = button.id === "preliminary-print-all";
      const printStatus = () => root.querySelector<HTMLElement>(".preliminary-print-status");
      const showStatus = (message: string) => {
        const target = printStatus();
        if (target) target.textContent = message;
      };
      for (const control of printButtons) control.disabled = true;
      showStatus("B4 PDF를 만들고 있습니다.");
      try {
        const pages = all ? this.createPrintBatch?.() : [sheet.cloneNode(true) as HTMLElement];
        if (!pages?.length) throw new Error("출력할 교육생이 없습니다.");
        const { createPreliminaryPdf } = await import("./preliminary-enrollment-pdf");
        const pdf = await createPreliminaryPdf(pages);
        if (request !== this.printRequest || !root.isConnected) return;
        if (this.printUrl) URL.revokeObjectURL(this.printUrl);
        this.printUrl = URL.createObjectURL(pdf);
        const link = document.createElement("a");
        link.href = this.printUrl;
        link.download = all ? "2027-1-예비수강신청-전체-B4.pdf" : "2027-1-예비수강신청-B4.pdf";
        link.textContent = "B4 PDF 다운로드";
        const target = printStatus();
        target?.replaceChildren(link);
        if (link.isConnected) link.click();
      } catch (error) {
        if (request === this.printRequest) showStatus(error instanceof Error ? error.message : "B4 PDF를 만들지 못했습니다.");
      } finally {
        for (const control of printButtons) control.disabled = false;
      }
    });
  }
}
