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
  lockCommittee,
  type EvaluationKind,
  type EvaluationData,
} from "./evaluation-results";
import type { OpsProgram } from "./operations-types";
import "./evaluation-workspace.css";
type Term = {
  start: string;
  end: string;
  committee: ReadonlyArray<{ id: string; label: string; name: string }>;
  names: string[];
  satisfaction: EvaluationData | null;
  monitoring: EvaluationData | null;
  links: Map<string, string>;
  comments: string;
  improvements: string;
  monitoringStart: string;
  monitoringEnd: string;
};
type Context = {
  key: string;
  programs: { id: string; data: OpsProgram }[] | null;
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
  private reportMode = "combined";
  private generation = 0;
  private dirty = false;
  constructor(private getContext: () => Context) {
    window.addEventListener(
      "afterprint",
      () => delete document.body.dataset.evaluationPrint,
    );
  }
  get hasPendingWork() {
    return this.dirty;
  }
  clear() {
    this.generation++;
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
        committee: [],
        names: ["", "", ""],
        satisfaction: null,
        monitoring: null,
        links: new Map(),
        comments: "",
        improvements: "",
        monitoringStart: "",
        monitoringEnd: "",
      };
      this.terms.set(this.term, s);
    }
    return s;
  }
  view() {
    const key = this.getContext().key;
    if (this.key && this.key !== key) this.clear();
    this.key = key;
    return '<section id="evaluation-workspace"></section>';
  }
  refreshContext() {
    if (this.root?.isConnected) this.render();
  }
  mount(root: HTMLElement) {
    this.root = root;
    this.render();
  }
  private questions(kind: EvaluationKind) {
    const headers =
      kind === "satisfaction" ? satisfactionHeaders : monitoringHeaders;
    return `<details class="ew-card"><summary>원본 문항 확인 · ${kind === "satisfaction" ? "6개 5점 문항 + 재수강 의향 + 선택 의견" : "10개 10점 문항 + 환경 개선 + 서술 의견"}</summary><ol>${headers
      .filter((h) => /^\d+\.|^\*/.test(h))
      .map((h) => `<li>${esc(h.replace(/^\d+\.\s*/, ""))}</li>`)
      .join(
        "",
      )}</ol><a href="${sources[kind]}" target="_blank" rel="noopener noreferrer">Google Forms 관리자 원본 열기</a></details>`;
  }
  private importPanel(kind: EvaluationKind) {
    const data = this.state()[kind];
    return `<div class="ew-card"><h2>${kind === "satisfaction" ? "만족도" : "중간 모니터링"} 결과 가져오기</h2><label>원본 결과 표 · CSV·TSV·TXT<input data-ew-import="${kind}" type="file" accept=".txt,.csv,.tsv"></label><p>원본의 문항·열 순서를 확인한 뒤 이 창에서 집계합니다. 따옴표 안 줄바꿈을 한 응답으로 읽으며 원본 응답을 중복 합산하지 않고 새 파일로 교체합니다.</p>${data ? `<p>${esc(data.sourceName)} · ${data.rows.length}응답${data.issues ? ` · 끝 빈 칸 보완 ${data.issues}행` : ""}</p>` : "<p>가져온 응답 없음 · 실제 응답 수·평균은 가져온 뒤 표시합니다.</p>"}</div>`;
  }
  private report(kind: EvaluationKind) {
    const data = this.state()[kind];
    if (!data) return "";
    const s = evaluationSummary(data),
      max = kind === "satisfaction" ? 5 : 10;
    return `<section class="ew-card"><h2>${kind === "satisfaction" ? "만족도" : "중간 모니터링"} 결과</h2><div class="ew-metrics"><div>가져온 응답<strong>${s.responses}건</strong></div><div>과목<strong>${s.courses.length}개</strong></div><div>${kind === "monitoring" ? "완결 응답 평균 / 100점" : "6개 문항 완결 응답 평균 / 5점"}<strong>${s.totalMean === null ? "—" : (kind === "monitoring" ? s.totalMean : s.totalMean / 6).toFixed(2)}</strong></div><div>점수 보완 필요<strong>${s.invalid}건</strong></div></div><p>집계 기준: 가져온 응답. 기존 무기명 만족도는 교육생별 응시 여부·응시율을 판정할 수 없습니다. 점수 공백은 0점으로 계산하지 않습니다.</p><div class="ew-question-bars">${s.questions.map((q, i) => `<div><span>${i + 1}. ${esc(q.label.replace(/^\d+\.\s*/, ""))}</span><meter min="0" max="${max}" value="${q.mean || 0}"></meter><b>${q.mean === null ? "—" : q.mean.toFixed(2)} / ${max}</b><small>유효 ${q.count}응답</small></div>`).join("")}</div>${kind === "satisfaction" ? this.intention(data) : ""}<div class="ew-table-scroll"><table><thead><tr><th>과목(원본 표시)</th><th>응답 수</th>${kind === "monitoring" ? "<th>위원별 수집</th><th>대조 상태</th>" : ""}</tr></thead><tbody>${s.courses
      .map((course) => {
        const rows = data.rows.filter((r) => r[1] === course),
          members = [...new Set(rows.map((r) => r[6]).filter(Boolean))];
        return `<tr><th>${esc(educationProgramTitle(course))}</th><td>${rows.length}</td>${kind === "monitoring" ? `<td>${members.length}명 / 3명 · ${rows.length}건</td><td>${members.length === 3 && rows.length === 3 ? "3명 응답 수집 · 위원 대조 필요" : "누락·중복·위원 확인 필요"}</td>` : ""}</tr>`;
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
    return `<div class="ew-intention"><h3>다음 학기 재수강 의향</h3>${["그렇다", "아니다", "잘 모르겠다"].map((v) => `<span>${v} <b>${data.rows.filter((r) => r[i] === v).length}건</b></span>`).join("")}<p>재수강 의향은 5점 만족도 평균에 포함하지 않습니다.</p></div>`;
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
      candidates = [
        ...new Set(s.monitoring?.rows.map((r) => r[6]).filter(Boolean) || []),
      ].sort((a, b) => a.localeCompare(b, "ko"));
    return `<section class="ew-card"><h2>학기 고정 위원 3명</h2><p>교육원장·부원장·교육팀장·평생교육사 중 해당 학기 위원 3명을 정하고 위원 1·2·3으로 표시합니다. 확정 후 이 학기에서는 번호·연결 인원을 바꿀 수 없습니다. 직책이 바뀌어도 같은 위원을 유지합니다.</p><div class="ew-grid">${[0, 1, 2].map((i) => `<label>위원 ${i + 1}<input data-ew-member="${i}" list="ew-candidates" value="${esc(s.committee[i]?.name || s.names[i])}" ${s.committee.length ? "disabled" : ""} placeholder="실제 위원 선택·입력"></label>`).join("")}</div><datalist id="ew-candidates">${candidates.map((name) => `<option value="${esc(name)}"></option>`).join("")}</datalist><button id="ew-lock" ${s.committee.length ? "disabled" : ""}>${s.committee.length ? "학기 위원 확정됨(이 창)" : "위원 3명 고정하기(이 창)"}</button><p>기관 계정·불변 직원 ID와 연결해 학기 동안 서버에서도 변경을 막는 구조입니다. 현재는 이 창의 구성 초안이며 직책으로 위원을 자동 바꾸지 않습니다.</p></section><section class="ew-card"><h2>외부강사 과목별 모니터링</h2><div class="ew-grid"><label>모니터링 시작일<input id="ew-monitoringStart" type="date" value="${esc(s.monitoringStart || "")}"></label><label>모니터링 종료일<input id="ew-monitoringEnd" type="date" value="${esc(s.monitoringEnd || "")}"></label></div><p>${context.programs ? `확인된 외부강사 편성 ${external.length}개 · 강사 구분·연결 확인 필요 ${unknown.length}개` : "교육과정·강사 명부 조회 전입니다."} · 내부강사·미확인 과목을 외부강사로 추정하지 않습니다.</p><div class="ew-table-scroll"><table><thead><tr><th>외부강사 과목</th><th>요일·시간</th><th>위원 1</th><th>위원 2</th><th>위원 3</th></tr></thead><tbody>${
      external
        .map((p) => {
          const source = [...s.links].find(([, id]) => id === p.id)?.[0];
          return `<tr><th>${esc(educationProgramTitle(p.data.title))}</th><td>${["", "월", "화", "수", "목", "금"][p.data.weekday]} ${esc(p.data.startTime)}</td>${[
            0, 1, 2,
          ]
            .map((i) => {
              const rows = source
                ? s.monitoring?.rows.filter(
                    (r) => r[1] === source && r[6] === s.committee[i]?.name,
                  ) || []
                : [];
              return `<td>${!s.committee.length ? "위원 미확정" : rows.length === 1 ? "가져옴" : rows.length > 1 ? "중복 확인" : "미작성"}</td>`;
            })
            .join("")}</tr>`;
        })
        .join("") ||
      '<tr><td colspan="5">외부강사 연결 정보를 확인한 뒤 대상 과목을 표시합니다.</td></tr>'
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
    }<p>3명 모두 작성하고 중복·위원 일치가 확인된 과목만 최종 결과로 확정합니다. 미완성 과목의 평균을 최종 점수처럼 표시하지 않습니다.</p></section>${this.questions("monitoring")}${this.importPanel("monitoring")}${this.report("monitoring")}`;
  }
  private reportPaper() {
    const state = this.state(),
      committee =
        state.committee.length === 3
          ? state.committee.map((m) => m.name)
          : [
              ...new Set(
                state.monitoring?.rows.map((r) => r[6]).filter(Boolean) || [],
              ),
            ].sort((a, b) => a.localeCompare(b, "ko"));
    let rows = evaluationCourseScores(
      state.satisfaction,
      state.monitoring,
      committee,
    );
    const mode = this.reportMode;
    rows = rows.sort(
      (a, b) =>
        ((mode === "monitoring"
          ? b.monitoring
          : mode === "satisfaction"
            ? b.satisfaction
            : b.total) ?? -1) -
          ((mode === "monitoring"
            ? a.monitoring
            : mode === "satisfaction"
              ? a.satisfaction
              : a.total) ?? -1) || a.title.localeCompare(b.title, "ko"),
    );
    const title =
        mode === "monitoring"
          ? "중간 모니터링 점수"
          : mode === "satisfaction"
            ? "수업 만족도 조사(과목별 평균)"
            : "수업 평가 종합점수",
      score = (n: number | null, d = 1) => (n === null ? "—" : n.toFixed(d)),
      columns = mode === "monitoring" ? 7 : mode === "satisfaction" ? 10 : 6;
    return Array.from(
      { length: Math.max(1, Math.ceil(rows.length / 24)) },
      (_, page) =>
        `<article class="ew-report-paper"><h2>${esc(this.term.replace("-", "년 "))}학기 ${title}</h2><p class="ew-report-period">조사 기간: ${esc(mode === "monitoring" ? state.monitoringStart || "미지정" : state.start || "미지정")} ~ ${esc(mode === "monitoring" ? state.monitoringEnd || "미지정" : state.end || "미지정")}</p><table><thead>${mode === "monitoring" ? "<tr><th>순위</th><th>구분</th><th>위원 1<br>종합점수</th><th>위원 2<br>종합점수</th><th>위원 3<br>종합점수</th><th>합계</th><th>평균점수</th></tr>" : mode === "satisfaction" ? "<tr><th>연번</th><th>수업명</th><th>응답</th>" + Array.from({ length: 6 }, (_, i) => "<th>" + (i + 1) + "번<br>평균</th>").join("") + "<th>전체<br>평균</th></tr>" : '<tr><th>연번</th><th>구분</th><th>교육생 만족도<br>(100점 환산)×50%</th><th>중간 모니터링<br>점수×50%</th><th class="ew-total">총점</th><th>대조</th></tr>'}</thead><tbody>${
          rows
            .slice(page * 24, page * 24 + 24)
            .map(
              (r, i) =>
                `<tr><td>${page * 24 + i + 1}</td><th>${esc(r.title)}</th>${
                  mode === "monitoring"
                    ? r.members
                        .slice(0, 3)
                        .map((n) => "<td>" + score(n, 0) + "</td>")
                        .join("") +
                      Array.from(
                        { length: Math.max(0, 3 - r.members.length) },
                        () => "<td>—</td>",
                      ).join("") +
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
                      ? "<td>" +
                        r.responses +
                        "</td>" +
                        Array.from(
                          { length: 6 },
                          (_, j) =>
                            "<td>" + score(r.questions[j] ?? null, 2) + "</td>",
                        ).join("") +
                        '<td class="ew-score">' +
                        score(r.satisfaction, 2) +
                        "</td>"
                      : "<td>" +
                        score(
                          r.satisfaction === null ? null : r.satisfaction * 10,
                        ) +
                        "</td><td>" +
                        score(r.monitoring === null ? null : r.monitoring / 2) +
                        '</td><td class="ew-total">' +
                        score(r.total) +
                        '</td><td class="ew-report-issue">' +
                        esc(r.issue || "대조") +
                        "</td>"
                }</tr>`,
            )
            .join("") ||
          `<tr><td colspan="${columns}">원본 결과를 가져오면 점수를 표시합니다.</td></tr>`
        }</tbody></table>${mode === "combined" ? `<section class="ew-report-notes"><h3>* 기타 의견 요약</h3><p>${esc(state.comments || "주요 의견을 검토 후 작성하세요.")}</p><h3>* 수업 종합 평가에 따른 다음 학기 개선사항</h3><p>${esc(state.improvements || "개선사항과 후속 조치를 작성하세요.")}</p></section>` : mode === "satisfaction" ? '<p class="ew-report-note">1~6번 각 5점 · 재수강 의향(7번)은 평균에 포함하지 않습니다. 문항은 해당 학기 원본 기준입니다. 개별 응답·전체 의견은 결과 상세에서 확인합니다.</p>' : ""}<footer>검토용 초안 · ${state.committee.length === 3 ? "위원 슬롯 고정(현 창)" : "원본 응답 위원 잠정 대조 · 학기 위원 확정 전"} · 누락·중복은 0점으로 계산하지 않습니다. 자료 간 과목명 대조 기준이며 운영 과목 ID 확정 전입니다.</footer></article>`,
    ).join("");
  }
  private reportView() {
    const state = this.state();
    return `<section class="ew-card"><h2>A4 결과표·종합점수</h2><div class="ew-toolbar"><label>결과표 선택<select id="ew-report-mode"><option value="combined" ${this.reportMode === "combined" ? "selected" : ""}>수업 평가 종합점수</option><option value="monitoring" ${this.reportMode === "monitoring" ? "selected" : ""}>중간 모니터링 점수</option><option value="satisfaction" ${this.reportMode === "satisfaction" ? "selected" : ""}>만족도 과목별 평균</option></select></label><button id="ew-report-print">현재 결과표 A4 인쇄</button></div><p>종합점수 = 만족도 평균÷5×100×50% + 위원 3명 모니터링 평균×50%. ​24과목까지 A4 한 장이며 그 이상은 나누어 출력합니다. 원본과 실제 문항은 학기별로 보존합니다.</p><div class="ew-grid"><label>기타 의견 요약<textarea id="ew-report-comments" rows="3" maxlength="350">${esc(state.comments)}</textarea></label><label>다음 학기 개선사항<textarea id="ew-report-improvements" rows="3" maxlength="500">${esc(state.improvements)}</textarea></label></div><div class="ew-report-preview">${this.reportPaper()}</div></section>`;
  }
  private render() {
    if (!this.root) return;
    const s = this.state();
    this.root.innerHTML = `<header><p class="eyebrow">평가·성과</p><h1>만족도·모니터링</h1><p>학기별 문항·대상·기간·결과·개선과제를 연결합니다.</p></header><p class="ew-notice">구성 초안 · 파일과 설정은 현재 창에서만 유지됩니다. 함께배움 팝업·응시 강제·서버 저장은 아직 적용하지 않았습니다.</p><div class="ew-toolbar"><label>학년도<input id="ew-year" type="number" min="2020" max="2200" value="${this.term.split("-")[0]}"></label><label>학기<select id="ew-semester"><option value="1" ${this.term.endsWith("-1") ? "selected" : ""}>1학기</option><option value="2" ${this.term.endsWith("-2") ? "selected" : ""}>2학기</option></select></label><button data-ew-tab="satisfaction" aria-pressed="${this.tab === "satisfaction"}">만족도 조사</button><button data-ew-tab="monitoring" aria-pressed="${this.tab === "monitoring"}">중간 모니터링</button></div><p role="status">${esc(this.message)}</p>${this.reportView()}${this.tab === "satisfaction" ? `<section class="ew-card"><h2>응시 기간·필수 참여 안내</h2><div class="ew-grid"><label>시작일시(한국 시간)<input id="ew-start" type="datetime-local" value="${esc(s.start)}"></label><label>종료일시(한국 시간)<input id="ew-end" type="datetime-local" value="${esc(s.end)}"></label></div><p>대상은 학기의 확정 수강 교육생·과목입니다. 기간 중 함께배움 앱 접속 시 미응시 과목을 안내하고, 과목마다 한 번 응시하도록 구성합니다. 도움을 받아 응시할 수 있도록 지원 응시도 구분합니다.</p><p>응시 완료 여부와 익명 응답 내용은 분리 보관합니다. 관리자는 미응시 대상을 확인하되, 개인 이름으로 응답 내용을 찾는 기능은 제공하지 않는 구조입니다.</p><button id="ew-popup">함께배움 필수응시 팝업 미리보기</button><button disabled>기간 지정·필수응시 적용 · 함께배움 연동 준비</button><p>기존 익명 응답은 교육생 불변 ID가 없어 미응시자·중복 응시를 임의 추정하지 않습니다.</p></section>${this.questions("satisfaction")}${this.importPanel("satisfaction")}${this.report("satisfaction")}` : this.monitoring()}<div class="ew-print-output"></div>${this.popup ? `<div class="ew-overlay"><section role="dialog" aria-modal="true" aria-labelledby="ew-popup-title"><p>함께배움 안내 · 관리자 미리보기</p><h2 id="ew-popup-title">이번 학기 수업은 어땠나요?</h2><p>아직 참여하지 않은 수업 만족도 조사가 있어요.</p><p>${this.term.replace("-", "년 ")}학기 · ${esc(s.start || "시작일 미정")} ~ ${esc(s.end || "종료일 미정")}</p><p>수강 중인 과목별로 한 번씩 참여해 주세요. 응시가 어려우면 직원에게 도움을 요청할 수 있어요.</p><button disabled>내 미응시 과목 확인 · 연동 후 활성화</button><button id="ew-close">관리자 미리보기 닫기</button></section></div>` : ""}`;
    this.bind();
  }
  private bind() {
    const root = this.root!;
    if (!root.querySelector(".ew-print-output")) {
      const output = document.createElement("div");
      output.className = "ew-print-output";
      root.append(output);
    }
    root
      .querySelector<HTMLSelectElement>("#ew-report-mode")
      ?.addEventListener("change", (e) => {
        this.reportMode = (e.target as HTMLSelectElement).value;
        this.render();
      });
    for (const [id, key] of [
      ["ew-report-comments", "comments"],
      ["ew-report-improvements", "improvements"],
    ] as const) {
      root
        .querySelector<HTMLTextAreaElement>(`#${id}`)
        ?.addEventListener("input", (e) => {
          this.state()[key] = (e.target as HTMLTextAreaElement).value;
          this.dirty = true;
          root.querySelector(".ew-report-preview")!.innerHTML =
            this.reportPaper();
        });
    }
    root.querySelector("#ew-report-print")?.addEventListener("click", () => {
      root.querySelector(".ew-print-output")!.innerHTML = this.reportPaper();
      document.body.dataset.evaluationPrint = "true";
      window.print();
    });
    for (const id of ["ew-year", "ew-semester"])
      root.querySelector<HTMLInputElement>(`#${id}`)!.onchange = () => {
        const y = root.querySelector<HTMLInputElement>("#ew-year")!.value,
          t = root.querySelector<HTMLSelectElement>("#ew-semester")!.value;
        if (!/^\d{4}$/.test(y) || Number(y) < 2020 || Number(y) > 2200) return;
        this.term = `${y}-${t}`;
        this.message =
          "학기를 변경했습니다. 위원 구성과 결과는 학기별로 분리됩니다.";
        this.render();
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
          this.dirty = true;
          if (
            this.state().start &&
            this.state().end &&
            this.state().start >= this.state().end
          ) {
            this.message = "종료일시는 시작일시보다 늦어야 합니다.";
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
    root.querySelectorAll<HTMLInputElement>("[data-ew-member]").forEach(
      (el) =>
        (el.oninput = () => {
          if (!this.state().committee.length)
            this.state().names[Number(el.dataset.ewMember)] = el.value;
        }),
    );
    root
      .querySelector<HTMLButtonElement>("#ew-lock")
      ?.addEventListener("click", () => {
        if (this.state().committee.length) return;
        try {
          this.state().committee = lockCommittee(this.state().names);
          this.dirty = true;
          this.message =
            "이 학기 위원 1·2·3의 연결을 고정했습니다. 서버 확정 전 초안입니다.";
        } catch (e) {
          this.message = e instanceof Error ? e.message : "위원 확인 필요";
        }
        this.render();
      });
    root.querySelectorAll<HTMLSelectElement>("[data-ew-link]").forEach(
      (el) =>
        (el.onchange = () => {
          if (el.value) this.state().links.set(el.dataset.ewLink!, el.value);
          else this.state().links.delete(el.dataset.ewLink!);
          this.dirty = true;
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
    if (file.size > 2 * 1024 * 1024) {
      this.message = "2MB 이내의 UTF-8 결과 표를 선택하세요.";
      this.render();
      return;
    }
    const token = this.generation,
      term = this.term;
    try {
      const data = parseEvaluation(await file.text(), kind, file.name);
      if (token !== this.generation) return;
      this.terms.get(term)![kind] = data;
      this.dirty = true;
      this.message = `${data.rows.length}응답을 이 창에서 읽었습니다. 기관 서버 저장 전입니다.`;
    } catch (e) {
      if (token === this.generation)
        this.message = e instanceof Error ? e.message : "결과 표 확인 필요";
    }
    if (token === this.generation) this.render();
  }
}
