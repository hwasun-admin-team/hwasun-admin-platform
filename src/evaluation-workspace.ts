import { evaluationTransfer, encodeTerm, decodeTerm, EvaluationStorageError, type EvaluationConnection } from "./evaluation-storage";
import { studentComments } from "./evaluation-student-comments";
import {
  evaluationDonut,
  responseDistribution,
  satisfactionKeywords,
} from "./evaluation-charts";
import {
  environmentSummary,
  improvementCategories,
} from "./evaluation-improvements";
import { monitoringRank, monitoringRanks } from "./evaluation-ranks";
import { evaluationCourseScores } from "./evaluation-report";
import {
  educationProgramTitle,
  compareEducationPrograms,
} from "./education-order";
import { escapeText as esc } from "./practical-workspace";
import { satisfactionHeaders, monitoringHeaders } from "./evaluation-schema";
import {
  parseEvaluation,
  evaluationSummary,
  type EvaluationKind,
  type EvaluationData,
} from "./evaluation-results";
import type { OpsProgram } from "./operations-types";
import "./evaluation-workspace.css";
export type Term = {
  start: string;
  end: string;
  satisfaction: EvaluationData | null;
  monitoring: EvaluationData | null;
  links: Map<string, string>;
  comments: string;
  commentsEdited: boolean;
  improvements: string;
  improvementNotes: Map<string, string>;
  improvementMappings: Map<string, string>;
  monitoringStart: string;
  monitoringEnd: string;
};
type Context = {
  key: string;
  storage?: EvaluationConnection | null;
  programs: { id: string; data: OpsProgram }[] | null;
  enrollments?: { data: {programId: string; learnerId: string; status: string} }[] | null;
  engagement: ReadonlyMap<string, string> | null;
};
const sources = {
  satisfaction:
    "https://docs.google.com/forms/d/1Ge9t_kQjhv__6c1a6JdpUTk7A8iOuAEPvtyyAunpA1s/edit",
  monitoring:
    "https://docs.google.com/forms/d/1k4tVw0jd1QlD2fQKKI4Rih6VpH8PLCmI1mPv9rtzbNw/edit",
};
export class EvaluationWorkspace {
  private root: HTMLElement | null = null;
  private terms = new Map<string, Term>();
  private term = "2026-2";
  private tab = "satisfaction";
  private message = "";
  private key = "";
  private popup = false;

  private generation = 0;
  private dirty = false;
  private revisions = new Map<string, number>();
  private changedTerms = new Set<string>();
  private busy = false;
  private pendingSave: {term: string; revision: number; requestId: string; data: Term} | null = null;
  private changed() { this.changedTerms.add(this.term); this.dirty = true; }
  private async transfer(save: boolean) {
    const context = this.getContext(), connection = context.storage;
    if (!connection || this.busy || (save && !connection.canWrite)) return;
    if (!save && this.changedTerms.has(this.term) && !window.confirm("이 학기의 미저장 수정을 서버 저장본으로 바꿀까요? 필요하면 먼저 편집본을 내려받아 보관하세요.")) return;
    if (save && !this.revisions.has(this.term) && !this.pendingSave) {
      this.message = "먼저 이 학기 서버 자료를 불러온 뒤 수정·저장해 주세요."; this.render(); return;
    }
    const term = this.term, token = this.generation;
    if (save && !this.pendingSave) {
      try { this.pendingSave = {term, revision: this.revisions.get(term)!, requestId: crypto.randomUUID(), data: decodeTerm(encodeTerm(this.state()))}; }
      catch (error) { this.message = error instanceof Error ? error.message : "입력을 확인해 주세요."; this.render(); return; }
    }
    this.busy = true; this.render();
    try {
      const result = await evaluationTransfer(connection, term, save ? this.pendingSave : null);
      if (token !== this.generation || context.key !== this.getContext().key) return;
      this.revisions.set(term, result.revision);
      if (result.data) this.terms.set(term, result.data); else this.terms.delete(term);
      this.changedTerms.delete(term); this.dirty = this.changedTerms.size > 0;
      this.pendingSave = null;
      this.message = save ? "학기별 서버 저장을 확인했습니다." : result.data ? "학기별 서버 자료를 불러왔습니다." : "이 학기의 저장 자료가 없습니다. 입력 후 저장할 수 있습니다.";
    } catch (error) {
      if (token !== this.generation || context.key !== this.getContext().key) return;
      if (error instanceof EvaluationStorageError) this.pendingSave = null;
      this.message = error instanceof Error ? error.message : "서버 연결을 확인해 주세요.";
    } finally {
      if (token === this.generation) { this.busy = false; this.render(); }
    }
  }
  constructor(private getContext: () => Context) {
    window.addEventListener(
      "afterprint",
      () => delete document.body.dataset.evaluationPrint,
    );
  }
  get hasPendingWork() {
    return this.dirty || this.busy || !!this.pendingSave;
  }
  clear() {
    this.generation++;
    this.revisions.clear(); this.changedTerms.clear(); this.busy = false; this.pendingSave = null;
    this.terms.clear();
    this.key = "";
    this.root = null;
    this.message = "";
    this.popup = false;
    this.dirty = false;
  }
  private state() {
    let s = this.terms.get(this.term);
    if (!s) {
      s = {
        start: "",
        end: "",
        satisfaction: null,
        monitoring: null,
        links: new Map(),
        comments: "",
        commentsEdited: false,
        improvements: "",
        improvementNotes: new Map(),
        improvementMappings: new Map(),
        monitoringStart: "",
        monitoringEnd: "",
      };
      this.terms.set(this.term, s);
    }
    return s;
  }
  view(readOnly = false) {
    const key = this.getContext().key;
    if (this.key && this.key !== key) this.clear();
    this.key = key;
    if (readOnly) {
      const term = this.terms.get(this.term);
      return `<section aria-label="만족도·모니터링"><h1>만족도·모니터링</h1><p>조회 전용 · 현재 계정이 이 창에서 연 평가 자료를 확인합니다.</p>
        <h2>${esc(this.term)}학기 응답 현황</h2><p>만족도 ${term?.satisfaction?.rows.length ?? 0}건 · 모니터링 ${term?.monitoring?.rows.length ?? 0}건</p>
        ${this.questions("satisfaction", false)}${this.questions("monitoring", false)}</section>`;
    }
    return '<section id="evaluation-workspace"></section>';
  }
  refreshContext() {
    if (this.key && this.key !== this.getContext().key) { this.clear(); return; }
    if (this.root?.isConnected) this.render();
  }
  mount(root: HTMLElement) {
    this.root = root;
    this.render();
    if (this.getContext().storage && !this.revisions.has(this.term) && !this.changedTerms.has(this.term)) void this.transfer(false);
  }
  private questions(kind: EvaluationKind, showSource = true) {
    const headers =
      kind === "satisfaction" ? satisfactionHeaders : monitoringHeaders;
    return `<details class="ew-card"><summary>원본 문항 확인 · ${kind === "satisfaction" ? "6개 5점 문항 + 재수강 의향 + 선택 의견" : "10개 10점 문항 + 환경 개선 + 서술 의견"}</summary><ol>${headers
      .filter((h) => /^\d+\.|^\*/.test(h))
      .map((h) => `<li>${esc(h.replace(/^\d+\.\s*/, ""))}</li>`)
      .join(
        "",
      )}</ol>${showSource ? `<a href="${sources[kind]}" target="_blank" rel="noopener noreferrer">Google Forms 관리자 원본 열기</a>` : ""}</details>`;
  }
  private importPanel(kind: EvaluationKind) {
    const data = this.state()[kind];
    return `<div class="ew-card"><h2>${kind === "satisfaction" ? "만족도" : "중간 모니터링"} 결과 가져오기</h2><label class="ew-drop" data-ew-drop="${kind}">파일을 여기에 끌어놓거나 선택하세요 · CSV·TSV·TXT<input data-ew-import="${kind}" type="file" accept=".txt,.csv,.tsv"></label><p>원본의 문항·열 순서를 확인한 뒤 이 창에서 집계합니다. 따옴표 안 줄바꿈을 한 응답으로 읽으며 원본 응답을 중복 합산하지 않고 새 파일로 교체합니다.</p>${data ? `<p>${esc(data.sourceName)} · ${data.rows.length}응답${data.issues ? ` · 끝 빈 칸 보완 ${data.issues}행` : ""}</p>` : "<p>가져온 응답 없음 · 실제 응답 수·평균은 가져온 뒤 표시합니다.</p>"}</div>`;
  }
  private report(kind: EvaluationKind) {
    const data = this.state()[kind];
    if (!data) return "";
    const s = evaluationSummary(data),
      max = kind === "satisfaction" ? 5 : 10;
    return `<section class="ew-card"><h2>${kind === "satisfaction" ? "만족도" : "중간 모니터링"} 결과</h2><div class="ew-metrics"><div>가져온 응답<strong>${s.responses}건</strong></div><div>과목<strong>${s.courses.length}개</strong></div><div>${kind === "monitoring" ? "완결 응답 평균 / 100점" : "6개 문항 완결 응답 평균 / 5점"}<strong>${s.totalMean === null ? "—" : (kind === "monitoring" ? s.totalMean : s.totalMean / 6).toFixed(2)}</strong></div><div>점수 보완 필요<strong>${s.invalid}건</strong></div></div><p>집계 기준: 가져온 응답. 기존 무기명 만족도는 교육생별 응시 여부·응시율을 판정할 수 없습니다. 점수 공백은 0점으로 계산하지 않습니다.</p><div class="ew-question-bars">${s.questions.map((q, i) => `<div><span>${i + 1}. ${esc(q.label.replace(/^\d+\.\s*/, ""))}</span><meter min="0" max="${max}" value="${q.mean || 0}"></meter><b>${q.mean === null ? "—" : q.mean.toFixed(2)} / ${max}</b><small>유효 ${q.count}응답</small></div>`).join("")}</div>${kind === "satisfaction" ? this.intention(data) : ""}<div class="ew-table-scroll"><table><thead><tr><th>과목(원본 표시)</th><th>응답 수</th>${kind === "monitoring" ? "<th>직급별 수집</th><th>대조 상태</th>" : ""}</tr></thead><tbody>${s.courses
      .map((course) => {
        const rows = data.rows.filter((r) => r[1] === course),
          ranks = monitoringRanks(data),
          members = [
            ...new Set(
              rows.map((r) => monitoringRank(data, r)).filter(Boolean),
            ),
          ],
          complete =
            evaluationCourseScores(null, { ...data, rows }, ranks)[0]
              ?.monitoring !== null;
        return `<tr><th>${esc(educationProgramTitle(course))}</th><td>${rows.length}</td>${kind === "monitoring" ? `<td>${members.length}직급 / ${ranks.length}직급 · ${rows.length}건</td><td>${complete ? "직급별 응답 수집 완료" : "직급 누락·중복·점수 확인 필요"}</td>` : ""}</tr>`;
      })
      .join(
        "",
      )}</tbody></table></div><details><summary>개선 의견 확인 · 내부 검토용</summary><ul>${data.rows
      .map((r) => {
        const text = kind === "satisfaction" ? r[11] : r[18];
        return text
          ? `<li><b>${esc(educationProgramTitle(r[1]))}</b> ${esc(text)}</li>`
          : "";
      })
      .join(
        "",
      )}</ul></details><button id="ew-download" data-kind="${kind}">결과 집계 JSON 내보내기</button></section>`;
  }
  private intention(data: EvaluationData) {
    const i = data.headers.findIndex((h) => /^7\./.test(h));
    return `<div class="ew-intention"><h3>다음 학기 재수강 의향</h3>${["그렇다", "아니다", "잘 모르겠다"].map((v) => `<span>${v} <b>${data.rows.filter((r) => r[i] === v).length}건</b></span>`).join("")}</div>`;
  }
  private monitoring() {
    const s = this.state(),
      context = this.getContext(),
      [year, semester] = this.term.split("-").map(Number),
      programs = (context.programs || [])
        .filter(
          (p) =>
            p.data.academicYear === year &&
            p.data.semester === semester &&
            p.data.active,
        )
        .sort(compareEducationPrograms),
      external = programs.filter(
        (p) => context.engagement?.get(p.id) === "external",
      ),
      unknown = programs.filter(
        (p) =>
          !["internal", "external"].includes(
            context.engagement?.get(p.id) || "",
          ),
      ),
      ranks = monitoringRanks(s.monitoring);
    return `<section class="ew-card"><h2>파일 직급별 자동 집계</h2><p>파일의 직급·직위·직책 열 또는 (직급)모니터링자 값을 읽어 집계합니다. 위원을 미리 지정하거나 3명으로 고정하지 않습니다.</p><p>${ranks.length ? "인식된 직급 " + ranks.length + "개 · " + ranks.map(esc).join(" · ") : "결과 파일을 가져오면 확인된 직급을 표시합니다."}</p><p>${s.monitoring ? "직급 확인 필요 " + s.monitoring.rows.filter((r) => !monitoringRank(s.monitoring!, r)).length + "응답 · " : ""}이름만 있는 응답의 직급은 추정하지 않습니다. 같은 과목·직급의 복수 응답은 중복 확인 대상으로 표시합니다.</p></section><section class="ew-card"><h2>외부강사 과목별 모니터링</h2><div class="ew-grid"><label>모니터링 시작일<input id="ew-monitoringStart" type="date" value="${esc(s.monitoringStart || "")}"></label><label>모니터링 종료일<input id="ew-monitoringEnd" type="date" value="${esc(s.monitoringEnd || "")}"></label></div><p>${context.programs ? `확인된 외부강사 편성 ${external.length}개 · 강사 구분·연결 확인 필요 ${unknown.length}개` : "교육과정·강사 명부 조회 전입니다."} · 내부강사·미확인 과목을 외부강사로 추정하지 않습니다.</p><div class="ew-table-scroll"><table><thead><tr><th>외부강사 과목</th><th>요일·시간</th>${ranks.map((rank) => `<th>${esc(rank)}</th>`).join("")}</tr></thead><tbody>${
      external
        .map((p) => {
          const source = [...s.links].find(([, id]) => id === p.id)?.[0];
          return `<tr><th>${esc(educationProgramTitle(p.data.title))}</th><td>${["", "월", "화", "수", "목", "금"][p.data.weekday]} ${esc(p.data.startTime)}</td>${ranks
            .map((rank) => {
              const rows = source
                ? s.monitoring?.rows.filter(
                    (r) =>
                      r[1] === source &&
                      monitoringRank(s.monitoring!, r) === rank,
                  ) || []
                : [];
              return `<td>${rows.length === 1 ? "가져옴" : rows.length > 1 ? "중복 확인" : "미작성"}</td>`;
            })
            .join("")}</tr>`;
        })
        .join("") ||
      `<tr><td colspan="${2 + ranks.length}">외부강사 연결 정보를 확인한 뒤 대상 과목을 표시합니다.</td></tr>`
    }</tbody></table></div>${
      s.monitoring
        ? `<h3>과거 응답 과목 → 현재 교육과정 대조</h3>${evaluationSummary(
            s.monitoring,
          )
            .courses.map(
              (course) =>
                `<label class="ew-link">${esc(educationProgramTitle(course))}<select data-ew-link="${esc(course)}"><option value="">연결 전 · 이름만으로 자동 연결하지 않음</option>${external.map((p) => `<option value="${p.id}" ${s.links.get(course) === p.id ? "selected" : ""}>${esc(educationProgramTitle(p.data.title))} · ${["", "월", "화", "수", "목", "금"][p.data.weekday]} ${esc(p.data.startTime)}</option>`).join("")}</select></label>`,
            )
            .join("")}`
        : ""
    }<p>파일에서 확인된 직급별 응답이 하나씩 있고 점수·누락·중복 확인을 통과한 과목만 평균을 표시합니다. 미완성 과목의 평균을 최종 점수처럼 표시하지 않습니다.</p></section>${this.questions("monitoring")}${this.importPanel("monitoring")}${this.report("monitoring")}`;
  }
  private improvementTable() {
    const state = this.state(),
      summary = environmentSummary(state.monitoring, state.improvementMappings);
    return `<table class="ew-improvement-table"><colgroup><col style="width:15%"><col style="width:55%"><col style="width:30%"></colgroup><thead><tr><th>구분</th><th>개선 필요사항 · 문항 11 선택항목별 응답 수·비율</th><th>해당 과목</th></tr></thead><tbody>${summary.groups
      .filter((g) => g.category !== "분류 확인" || g.items.length)
      .map((g) => {
        const note =
          state.improvementNotes.get(g.category) ??
          improvementCategories.find((c) => c.title === g.category)
            ?.suggestion ??
          "원문을 확인해 개선과제를 분류하세요.";
        return `<tr><th>${esc(g.category)}</th><td>${esc(note)}<small>${g.items.length ? g.items.map((o) => esc(o.label) + " " + o.count + "건(" + o.percent.toFixed(1) + "%)").join(" · ") : "연결된 선택 응답 없음"}</small></td><td>${g.courses.length > 0 && g.courses.length === new Set(state.monitoring?.rows.map((r) => educationProgramTitle(r[1]))).size ? "전체 " + g.courses.length + "과목" : g.courses.map(esc).join(", ") || "—"}</td></tr>`;
      })
      .join(
        "",
      )}</tbody></table><p class="ew-environment-basis">11번 교육환경 응답 ${summary.answered}건 기준 · 무응답 ${summary.blank}건 제외 · 복수선택으로 비율 합계는 100%를 넘을 수 있음.</p>${state.improvements ? `<p class="ew-followup-note">${esc(state.improvements)}</p>` : ""}`;
  }
  private improvementEditor() {
    const state = this.state(),
      summary = environmentSummary(state.monitoring, state.improvementMappings);
    return `<details class="ew-improvement-editor"><summary>공통 개선과제 편집 · 교육환경 선택항목 분류 확인</summary><p>개선 내용은 검토용 문구입니다. 해당 과목과 비율은 가져온 11번 응답에서 계산합니다. 자동 분류가 다르면 변경하세요. 괄호 안 쉼표는 같은 항목으로 읽습니다.</p><div class="ew-grid">${improvementCategories.map((c) => `<label>${esc(c.title)}<textarea data-ew-improvement-note="${esc(c.title)}" rows="2" maxlength="160">${esc(state.improvementNotes.get(c.title) ?? c.suggestion)}</textarea></label>`).join("")}</div>${summary.options.length ? `<div class="ew-table-scroll"><table><thead><tr><th>11번 선택항목(원문)</th><th>응답 수·비율</th><th>공통 개선과제 구분</th></tr></thead><tbody>${summary.options.map((o) => `<tr><th>${esc(o.label)}</th><td>${o.count}건 · ${o.percent.toFixed(1)}%</td><td>${o.category === "개선 없음" ? "개선 없음" : `<select aria-label="${esc(o.label)} 개선과제 구분" data-ew-improvement-map="${esc(o.label)}">${[...improvementCategories.map((c) => c.title), "분류 확인"].map((v) => `<option ${v === o.category ? "selected" : ""}>${esc(v)}</option>`).join("")}</select>`}</td></tr>`).join("")}</tbody></table></div>` : "<p>모니터링 결과를 가져오면 11번 선택항목별 응답 수와 비율을 표시합니다.</p>"}</details>`;
  }
  private fitReports(container: ParentNode = this.root!) {
    container
      .querySelectorAll<HTMLElement>(".ew-report-paper")
      .forEach((paper) => {
        const content = paper.querySelector<HTMLElement>(".ew-paper-content");
        if (!content) return;
        content.style.transform = "";
        // 277mm A4 printable height minus the existing 6mm vertical padding.
        const available = (271 * 96) / 25.4;
        // Print output is hidden until print media; measure its visible preview.
        const height =
          content.scrollHeight ||
          this.root?.querySelector<HTMLElement>(
            ".ew-report-preview .ew-paper-content",
          )?.scrollHeight ||
          1;
        const ratio = Math.min(1, available / height);
        content.style.transformOrigin = "top center";
        content.style.transform = `scale(${ratio})`;
        paper.dataset.fitScale = ratio.toFixed(3);
      });
  }
  private population(course?: string) {
    const context = this.getContext(), [year, semester] = this.term.split("-").map(Number);
    if (!context.programs || !context.enrollments) return null;
    const ids = new Set(context.programs.filter((p) => p.data.academicYear === year && p.data.semester === semester && (!course || p.id === this.state().links.get(course))).map((p) => p.id));
    if (course && !this.state().links.has(course)) return null;
    return new Set(context.enrollments.filter((e) => e.data.status === "active" && ids.has(e.data.programId)).map((e) => e.data.learnerId)).size;
  }
  private coverage(title: string, count: number) {
    const course = [...this.state().links.keys()].find((c) => educationProgramTitle(c) === title) || title;
    const actual = this.population(course), target = actual ?? 7;
    const rate = target > 0 ? count/target*100 : null;
    const label = String(target);
    return {target, actual, rate, text: count + "/" + label + " · " + (rate === null ? "—" : rate.toFixed(1)+"%")};
  }
  private responseOpportunitySummary() {
    const data = this.state().satisfaction;
    const courses = data ? evaluationSummary(data).courses : [];
    const counts = courses.map((course) => this.population(course));
    const target = counts.reduce<number>((sum,count)=>sum+(count ?? 7),0);
    const received = data?.rows.length ?? 0;
    return "응답 대상 " + target + "건 중 " + received + "건 수집 · " + (target ? (received/target*100).toFixed(1)+"%" : "산출 대기");
  }

  private populationLinks() {
    const data = this.state().satisfaction;
    if (!data) return "";
    const [year, semester] = this.term.split("-").map(Number);
    const programs = (this.getContext().programs || []).filter((p) => p.data.academicYear === year && p.data.semester === semester).sort(compareEducationPrograms);
    return `<details><summary>과목별 실제 배정 인원 연결</summary><p>원본 과목을 실제 교육과정에 연결하면 현재 활성 배정의 교육생 ID를 중복 없이 집계합니다.</p>${evaluationSummary(data).courses.map((course) => `<label>${esc(course)}<select data-ew-link="${esc(course)}"><option value="">과목 연결 필요</option>${programs.map((p) => `<option value="${esc(p.id)}" ${this.state().links.get(course) === p.id ? "selected" : ""}>${esc(educationProgramTitle(p.data.title))}</option>`).join("")}</select></label>`).join("")}</details>`;
  }
  private satisfactionFollowups() {
    const data = this.state().satisfaction;
    const sections = [
      {title:"재수강 의향 확인 과목", index:12, include:(v:string) => ["아니다", "잘 모르겠다"].includes(v)},
      {title:"개선 희망 항목별 해당 과목", index:10, include:(v:string) => !!v && !/^(특별히\s*없다|없음|해당\s*없음|미입력)$/.test(v)},
    ];
    return `<div class="ew-chart-grid ew-followup-courses">${sections.map((section) => {
      const items = responseDistribution(data,section.index).filter((o) => section.include(o.label)).sort((a,b) => b.count-a.count || a.label.localeCompare(b.label,"ko"));
      return `<section><h3>${section.title}</h3>${items.length ? items.map((item) => {
        const courses = new Map<string,number>();
        for(const row of data?.rows || []) if(row[section.index]?.trim() === item.label) { const title=educationProgramTitle(row[1]); courses.set(title,(courses.get(title)||0)+1); }
        return `<p><b>${esc(item.label)}</b> · ${[...courses].sort((a,b)=>b[1]-a[1]||a[0].localeCompare(b[0],"ko")).map(([name,count])=>esc(name)+" "+count+"건").join(", ")}</p>`;
      }).join("") : "<p>해당 응답 없음</p>"}</section>`;
    }).join("")}</div>`;
  }
  private reportCharts(mode: string) {
    const state = this.state();
    if (mode === "monitoring") {
      const summary = environmentSummary(
        state.monitoring,
        state.improvementMappings,
      );
      return `<div class="ew-monitoring-charts">${evaluationDonut(
        "11. 교육환경 · 개선·추가 지원 선택항목",
        summary.options.map((o) => ({ label: o.label, count: o.count })),
        "총 선택",
        summary.answered,
        true,
      )}<p class="ew-chart-note">원형은 전체 선택 건수의 구성비, 범례 비율은 11번 응답 ${summary.answered}건 기준입니다. 복수선택으로 응답 비율 합계는 100%를 넘을 수 있습니다.</p></div><section class="ew-report-notes"><h3>공통 개선과제 · 교육환경 응답 근거</h3>${this.improvementTable()}</section>`;
    }
    if (mode === "satisfaction") {
      const data = state.satisfaction;
      return `<section class="ew-satisfaction-charts"><p class="ew-response-total">전체 모집단 <b>${this.population() === null ? "조회 전" : this.population() + "명"}</b> · ${this.responseOpportunitySummary()} · 응답 과목 ${data ? evaluationSummary(data).courses.length : 0}개 · 무기명 과목별 응답으로 고유 응답인원은 확인할 수 없습니다.</p><div class="ew-chart-grid">${evaluationDonut("응답 연령대", responseDistribution(data, 3), "총 응답")}${evaluationDonut("응답 성별", responseDistribution(data, 2).sort((a,b) => b.count-a.count || a.label.localeCompare(b.label,"ko")), "총 응답")}</div><div class="ew-chart-grid">${evaluationDonut("재수강 의향", responseDistribution(data, 12), "총 응답")}${evaluationDonut("수업 개선 희망 항목", responseDistribution(data, 10).sort((a,b) => b.count-a.count || a.label.localeCompare(b.label,"ko")), "총 응답")}</div>${this.satisfactionFollowups()}</section>`;
    }
    return "";
  }
  private reportPaper() {
    const state = this.state(),
      ranks = monitoringRanks(state.monitoring);
    let rows = evaluationCourseScores(
      state.satisfaction,
      state.monitoring,
      ranks,
    );
    const mode = this.tab;
    rows = rows.sort(
      (a, b) =>
        ((mode === "monitoring"
          ? b.monitoring
          : mode === "satisfaction"
            ? b.fullMean
            : b.total) ?? -1) -
          ((mode === "monitoring"
            ? a.monitoring
            : mode === "satisfaction"
              ? a.fullMean
              : a.total) ?? -1) || a.title.localeCompare(b.title, "ko"),
    );
    const title =
        mode === "monitoring"
          ? "중간 모니터링 점수"
          : mode === "satisfaction"
            ? "수업 만족도 조사(과목별 평균)"
            : "수업 평가 종합점수",
      score = (n: number | null, d = 1) => (n === null ? "—" : n.toFixed(d)),
      columns =
        mode === "monitoring"
          ? 4 + ranks.length
          : mode === "satisfaction"
            ? 12
            : 6;
    return Array.from(
      { length: 1 },
      (_, page) =>
        `<article class="ew-report-paper ${mode === "combined" ? "ew-combined-paper" : mode === "satisfaction" ? "ew-satisfaction-paper" : ""}"><div class="ew-paper-content"><h2>${esc(this.term.replace("-", "년 "))}학기 ${title}</h2><p class="ew-report-period">조사 기간: ${esc(mode === "satisfaction" ? state.start || "미지정" : state.monitoringStart || "미지정")} ~ ${esc(mode === "monitoring" ? state.monitoringEnd || "미지정" : state.end || "미지정")}</p><table><thead>${mode === "monitoring" ? "<tr><th>순위</th><th>구분</th>" + ranks.map((rank) => "<th>" + esc(rank) + "<br>종합점수</th>").join("") + "<th>합계</th><th>평균점수</th></tr>" : mode === "satisfaction" ? "<tr><th>연번</th><th>수업명</th><th>응답/<br>배정인원</th><th>응답률</th>" + Array.from({ length: 6 }, (_, i) => "<th>" + (i + 1) + "번<br>" + (i === 5 ? "전반적<br>만족도" : i === 3 ? "실생활<br>도움도" : satisfactionKeywords[i]) + "</th>").join("") + "<th>전체<br>평균</th><th>절사평균<br>적용값</th></tr>" : '<tr><th>연번</th><th>구분</th><th>교육생 만족도<br>(100점 환산)<br>×50%</th><th>중간 모니터링<br>점수×50%</th><th class="ew-total">총점</th><th class="ew-response-status-heading">비고</th></tr>'}</thead><tbody>${
          rows
            .slice(0)
            .map(
              (r, i) =>
                `<tr><td>${page * 24 + i + 1}</td><th>${esc(r.title)}</th>${
                  mode === "monitoring"
                    ? r.members
                        .map((n) => "<td>" + score(n, 0) + "</td>")
                        .join("") +
                      "<td>" +
                      score(
                        r.monitoring === null
                          ? null
                          : r.members.reduce<number>((a, b) => a + (b || 0), 0),
                        0,
                      ) +
                      '</td><td class="ew-score">' +
                      score(r.monitoring) +
                      "</td>"
                    : mode === "satisfaction"
                      ? "<td>" + r.responses + "/" +
                        (this.population([...this.state().links.keys()].find((course) => educationProgramTitle(course) === r.title) || r.title) ?? 7) + "</td><td>" + (this.coverage(r.title,r.responses).rate?.toFixed(1) ?? "—") + "%" +
                        "</td>" +
                        Array.from(
                          { length: 6 },
                          (_, j) =>
                            "<td>" + score(r.questions[j] ?? null, 2) + "</td>",
                        ).join("") +
                        '<td class="ew-score">' +
                        score(r.fullMean, 2) + "</td><td>" + (r.satisfaction === null ? "" : score(r.satisfaction,2)) + "</td>"
                      : "<td>" +
                        score(
                          r.fullMean === null ? null : r.fullMean * 10,
                        ) +
                        "</td><td>" +
                        score(r.monitoring === null ? null : r.monitoring / 2) +
                        '</td><td class="ew-total">' +
                        score(r.total) +
                        '</td><td class="ew-report-issue">' +
                        "</td>"
                }</tr>`,
            )
            .join("") ||
          `<tr><td colspan="${columns}">원본 결과를 가져오면 점수를 표시합니다.</td></tr>`
        }</tbody></table>${mode !== "monitoring" ? '<p class="ew-report-note ew-status-legend">*전체 평균은 모든 완결 응답자의 1~6번 평균입니다.<br>*절사평균 적용값은 유효 3명 이상일 때 최고·최저 각 1건을 제외한 값입니다.</p>' : ""}${mode === "combined" ? `<section class="ew-report-notes"><h3>* 학생 기타의견</h3><p>${esc((state.commentsEdited ? state.comments : studentComments(state.satisfaction)) || "학생 기타의견 없음")}</p><h3>* 수업 종합 평가에 따른 다음 학기 개선사항 · 공통 개선과제</h3>${this.improvementTable()}</section>` : ""}${this.reportCharts(mode)}</div></article>`,
    ).join("");
  }
  private reportView() {
    const state = this.state();
    return `<section class="ew-card"><h2>${this.tab === "monitoring" ? "중간 모니터링" : this.tab === "satisfaction" ? "만족도 과목별 평균" : "수업 평가 종합점수"} · A4 결과표</h2><div class="ew-toolbar"><button id="ew-report-print">현재 결과표 A4 인쇄</button></div><p>유효 3명 이상은 최고·최저 각 1건 제외, 1~2명은 전체 응답 평균을 적용합니다. 종합점수 = 만족도 전체 평균÷5×100×50% + 파일 직급별 모니터링 평균×50%. ​각 결과표는 점수·그래프·개선과제를 A4 한 페이지에 맞춰 자동 축소합니다. 원본과 실제 문항은 학기별로 보존합니다.</p>${this.tab === "combined" ? `<div class="ew-grid"><label>기타 의견 요약<textarea id="ew-report-comments" rows="5">${esc(state.commentsEdited ? state.comments : studentComments(state.satisfaction))}</textarea></label><label>추가 후속 조치<textarea id="ew-report-improvements" rows="3" maxlength="500">${esc(state.improvements)}</textarea></label></div>${this.improvementEditor()}` : this.tab === "monitoring" ? this.improvementEditor() : ""}<div class="ew-report-preview">${this.reportPaper()}</div></section>`;
  }
  private render() {
    if (!this.root) return;
    const s = this.state();
    this.root.innerHTML = `<header><p class="eyebrow">평가·성과</p><h1>만족도·모니터링</h1><p>학기별 문항·대상·기간·결과·개선과제를 연결합니다.</p></header><p class="ew-notice">파일·기간·과목 연결·개선과제를 학기별로 저장합니다. 서버 저장 완료 안내를 확인해 주세요. 함께배움 팝업·필수응시는 연동 준비 중입니다.</p><fieldset class="ew-edit" ${this.busy || this.pendingSave ? "disabled" : ""}><div class="ew-toolbar"><label>학년도<input id="ew-year" type="number" min="2020" max="2200" value="${this.term.split("-")[0]}"></label><label>학기<select id="ew-semester"><option value="1" ${this.term.endsWith("-1") ? "selected" : ""}>1학기</option><option value="2" ${this.term.endsWith("-2") ? "selected" : ""}>2학기</option></select></label><button data-ew-tab="satisfaction" aria-pressed="${this.tab === "satisfaction"}">만족도 조사</button><button data-ew-tab="monitoring" aria-pressed="${this.tab === "monitoring"}">중간 모니터링</button><button data-ew-tab="combined" aria-pressed="${this.tab === "combined"}">종합점수</button></div></fieldset><div class="ew-toolbar"><button id="ew-backup">학기 편집본 내려받기</button><button id="ew-load" ${!this.getContext().storage || this.busy || this.pendingSave ? "disabled" : ""}>학기 서버 자료 불러오기</button><button id="ew-save" ${!this.getContext().storage?.canWrite || this.busy ? "disabled" : ""}>${this.pendingSave ? "같은 저장 요청 재확인" : "학기 서버 저장"}</button></div><p role="status">${esc(this.message || (this.getContext().storage ? "학기 서버 자료를 먼저 불러온 뒤 수정하세요." : "로그인 후 기관의 평가 자료 저장 권한을 확인해 주세요."))}</p>${this.reportView()}${this.tab === "satisfaction" ? `<section class="ew-card"><h2>응시 기간·필수 참여 안내</h2><div class="ew-grid"><label>시작일<input id="ew-start" type="date" value="${esc(s.start)}"></label><label>종료일<input id="ew-end" type="date" value="${esc(s.end)}"></label></div><p>대상은 학기의 확정 수강 교육생·과목입니다. 기간 중 함께배움 앱 접속 시 미응시 과목을 안내하고, 과목마다 한 번 응시하도록 구성합니다. 도움을 받아 응시할 수 있도록 지원 응시도 구분합니다.</p><p>응시 완료 여부와 익명 응답 내용은 분리 보관합니다. 관리자는 미응시 대상을 확인하되, 개인 이름으로 응답 내용을 찾는 기능은 제공하지 않는 구조입니다.</p><button id="ew-popup">함께배움 필수응시 팝업 미리보기</button><button disabled>기간 지정·필수응시 적용 · 함께배움 연동 준비</button><p>기존 익명 응답은 교육생 불변 ID가 없어 미응시자·중복 응시를 임의 추정하지 않습니다.</p></section>${this.questions("satisfaction")}${this.importPanel("satisfaction")}${this.populationLinks()}${this.report("satisfaction")}` : this.tab === "monitoring" ? this.monitoring() : ""}<div class="ew-print-output"></div>${this.popup ? `<div class="ew-overlay"><section role="dialog" aria-modal="true" aria-labelledby="ew-popup-title"><p>함께배움 안내 · 관리자 미리보기</p><h2 id="ew-popup-title">이번 학기 수업은 어땠나요?</h2><p>아직 참여하지 않은 수업 만족도 조사가 있어요.</p><p>${this.term.replace("-", "년 ")}학기 · ${esc(s.start || "시작일 미정")} ~ ${esc(s.end || "종료일 미정")}</p><p>수강 중인 과목별로 한 번씩 참여해 주세요. 응시가 어려우면 직원에게 도움을 요청할 수 있어요.</p><button disabled>내 미응시 과목 확인 · 연동 후 활성화</button><button id="ew-close">관리자 미리보기 닫기</button></section></div>` : ""}`;
    if (this.busy || this.pendingSave) this.root.querySelectorAll<HTMLInputElement | HTMLButtonElement | HTMLSelectElement | HTMLTextAreaElement>("input, select, textarea, button").forEach(el => { if (el.id !== "ew-save" && el.id !== "ew-backup") el.disabled = true; });
    this.bind();
    this.fitReports();
  }
  private bind() {
    const root = this.root!;
    root.querySelector("#ew-backup")?.addEventListener("click", () => {
      const url = URL.createObjectURL(new Blob([JSON.stringify({term:this.term,data:encodeTerm(this.state())})],{type:"application/json"}));
      const a = document.createElement("a"); a.href=url; a.download=this.term+"_평가편집본.json"; a.click(); setTimeout(()=>URL.revokeObjectURL(url),1000);
    });
    root.querySelector("#ew-save")?.addEventListener("click", () => void this.transfer(true));
    root.querySelector("#ew-load")?.addEventListener("click", () => void this.transfer(false));
    root.querySelectorAll<HTMLElement>("[data-ew-drop]").forEach(zone => {
      zone.ondragover = e => { e.preventDefault(); zone.classList.add("ew-dragging"); };
      zone.ondragleave = () => zone.classList.remove("ew-dragging");
      zone.ondrop = e => {
        e.preventDefault(); zone.classList.remove("ew-dragging");
        if (this.busy || this.pendingSave) return;
        const files = e.dataTransfer?.files;
        if (files?.length === 1) void this.import(files[0], zone.dataset.ewDrop as EvaluationKind);
        else { this.message = "결과 파일은 한 번에 하나씩 첨부하세요."; this.render(); }
      };
    });
    if (!root.querySelector(".ew-print-output")) {
      const output = document.createElement("div");
      output.className = "ew-print-output";
      root.append(output);
    }
    for (const [id, key] of [
      ["ew-report-comments", "comments"],
      ["ew-report-improvements", "improvements"],
    ] as const) {
      root
        .querySelector<HTMLTextAreaElement>(`#${id}`)
        ?.addEventListener("input", (e) => {
          this.state()[key] = (e.target as HTMLTextAreaElement).value;
          if (key === "comments") this.state().commentsEdited = true;
          this.changed();
          root.querySelector(".ew-report-preview")!.innerHTML =
            this.reportPaper();
          this.fitReports();
        });
    }
    root
      .querySelectorAll<HTMLTextAreaElement>("[data-ew-improvement-note]")
      .forEach((el) => {
        el.oninput = () => {
          this.state().improvementNotes.set(
            el.dataset.ewImprovementNote!,
            el.value,
          );
          this.changed();
          root.querySelector(".ew-report-preview")!.innerHTML =
            this.reportPaper();
          this.fitReports();
        };
      });
    root
      .querySelectorAll<HTMLSelectElement>("[data-ew-improvement-map]")
      .forEach((el) => {
        el.onchange = () => {
          this.state().improvementMappings.set(
            el.dataset.ewImprovementMap!,
            el.value,
          );
          this.changed();
          root.querySelector(".ew-report-preview")!.innerHTML =
            this.reportPaper();
          this.fitReports();
        };
      });
    root.querySelector("#ew-report-print")?.addEventListener("click", () => {
      root.querySelector(".ew-print-output")!.innerHTML = this.reportPaper();
      document.body.dataset.evaluationPrint = "true";
      this.fitReports(root.querySelector(".ew-print-output")!);
      window.print();
    });
    for (const id of ["ew-year", "ew-semester"])
      root.querySelector<HTMLInputElement>(`#${id}`)!.onchange = () => {
        const y = root.querySelector<HTMLInputElement>("#ew-year")!.value,
          t = root.querySelector<HTMLSelectElement>("#ew-semester")!.value;
        if (!/^\d{4}$/.test(y) || Number(y) < 2020 || Number(y) > 2200) return;
        this.term = `${y}-${t}`;
        this.message =
          "학기를 변경했습니다. 가져온 결과는 학기별로 분리됩니다.";
        this.render();
        if (this.getContext().storage && !this.changedTerms.has(this.term)) void this.transfer(false);
      };
    root.querySelectorAll<HTMLButtonElement>("[data-ew-tab]").forEach(
      (b) =>
        (b.onclick = () => {
          this.tab = b.dataset.ewTab!;
          this.render();
        }),
    );
    for (const key of [
      "start",
      "end",
      "monitoringStart",
      "monitoringEnd",
    ] as const) {
      const el = root.querySelector<HTMLInputElement>(`#ew-${key}`);
      if (el)
        el.onchange = () => {
          this.state()[key] = el.value;
          const preview = root.querySelector(".ew-report-preview"); if (preview) { preview.innerHTML = this.reportPaper(); this.fitReports(); }
          this.changed();
          if (
            this.state().start &&
            this.state().end &&
            this.state().start > this.state().end
          ) {
            this.message = "종료일은 시작일과 같거나 이후여야 합니다.";
            this.render();
          }
        };
    }
    root
      .querySelector<HTMLButtonElement>("#ew-popup")
      ?.addEventListener("click", () => {
        this.popup = true;
        this.render();
        root.querySelector<HTMLButtonElement>("#ew-close")?.focus();
      });
    root
      .querySelector<HTMLButtonElement>("#ew-close")
      ?.addEventListener("click", () => {
        this.popup = false;
        this.render();
        root.querySelector<HTMLButtonElement>("#ew-popup")?.focus();
      });
    root.querySelectorAll<HTMLSelectElement>("[data-ew-link]").forEach(
      (el) =>
        (el.onchange = () => {
          if (el.value) this.state().links.set(el.dataset.ewLink!, el.value);
          else this.state().links.delete(el.dataset.ewLink!);
          this.changed();
          this.render();
        }),
    );
    root.querySelectorAll<HTMLInputElement>("[data-ew-import]").forEach(
      (el) =>
        (el.onchange = () => {
          const file = el.files?.[0];
          if (file)
            void this.import(file, el.dataset.ewImport as EvaluationKind);
        }),
    );
    root
      .querySelector<HTMLButtonElement>("#ew-download")
      ?.addEventListener("click", (e) => {
        const kind = (e.currentTarget as HTMLElement).dataset
            .kind as EvaluationKind,
          data = this.state()[kind];
        if (!data) return;
        const json = JSON.stringify(
            {
              term: this.term,
              source: data.sourceName,
              summary: evaluationSummary(data),
              note: "현재 창에서 가져온 응답 집계. 익명 응답을 개인과 연결하지 않음.",
            },
            null,
            2,
          ),
          url = URL.createObjectURL(
            new Blob([json], { type: "application/json" }),
          );
        const a = document.createElement("a");
        a.href = url;
        a.download = `${this.term}_${kind}_집계.json`;
        a.click();
        setTimeout(() => URL.revokeObjectURL(url), 1000);
      });
  }
  private async import(file: File, kind: EvaluationKind) {
    if (this.busy || this.pendingSave) return;
    if (!/\.(csv|tsv|txt)$/i.test(file.name)) { this.message = "CSV·TSV·TXT 결과 파일을 선택하세요."; this.render(); return; }
    if (file.size > 2 * 1024 * 1024) {
      this.message = "2MB 이내의 UTF-8 결과 표를 선택하세요.";
      this.render();
      return;
    }
    const token = this.generation,
      term = this.term;
    this.busy = true; this.render();
    try {
      const data = parseEvaluation(await file.text(), kind, file.name);
      if (token !== this.generation) return;
      this.terms.get(term)![kind] = data;
      this.changedTerms.add(term); this.dirty = true;
      this.message = `${data.rows.length}응답을 이 창에서 읽었습니다. 기관 서버 저장 전입니다.`;
    } catch (e) {
      if (token === this.generation)
        this.message = e instanceof Error ? e.message : "결과 표 확인 필요";
    }
    if (token === this.generation) { this.busy = false; this.render(); }
  }
}
