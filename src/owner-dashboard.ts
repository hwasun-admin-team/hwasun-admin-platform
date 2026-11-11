import { previewVersion, type State } from "./model";
const esc = (s: string) =>
  s.replace(
    /[&<>"']/g,
    (c) =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[
        c
      ]!,
  );
export function feedbackExcerpt(text: string): string {
  const normalized = text.replace(/\s+/g, " ").trim();
  const characters = Array.from(normalized);
  return characters.length > 90
    ? characters.slice(0, 90).join("") + "…"
    : normalized;
}
/** Summary first; the original text remains escaped, selectable, and fully available. */
export function feedbackDescription(text: string): string {
  const excerpt = feedbackExcerpt(text);
  const long = Array.from(text.replace(/\s+/g, " ").trim()).length > 90;
  return `<h2>${esc(excerpt)}</h2>${long ? `<details class="feedback-full-text"><summary>전체 의견 보기 · ${Array.from(text).length}자</summary><p>${esc(text)}</p></details>` : ""}`;
}
export function ownerDashboard(
  state: State,
  cloudMode: boolean,
  connected: boolean,
) {
  const visible = !cloudMode || connected;
  const tasks = visible ? state.tasks : [],
    feedback = visible ? state.feedback : [],
    decisions = visible ? state.decisions : [];
  const unfinished = tasks.filter((t) => t.status !== "완료"),
    blocked = tasks.filter((t) => t.blocked.trim()),
    reviewing = tasks.filter((t) => t.status === "검수"),
    pending = decisions.filter((d) => !d.resolved),
    unanswered = feedback.filter((f) => f.status !== "완료");
  const n = (value: number) => (visible ? String(value) : "—");
  const taskRows = (list: typeof tasks) =>
    list
      .slice(0, 5)
      .map(
        (t) =>
          `<li><button data-open-task="${esc(t.id)}"><strong>${esc(t.title)}</strong><span>${esc(t.owner)} · ${esc(t.status)}</span>${t.blocked ? `<small>막힘: ${esc(t.blocked)}</small>` : ""}<small>작업실 열기 →</small></button></li>`,
      )
      .join("");
  const phases = visible
    ? [...new Set([...(state.phases ?? []), ...tasks.map((t) => t.phase)])]
    : [];
  return `<h1>관리 현황</h1><p>${cloudMode ? (connected ? "현재 프로젝트에서 조회한 공용 자료입니다." : "로그인·프로젝트 연결을 확인한 뒤 현황을 볼 수 있습니다.") : "가상자료 체험 현황입니다. 실제 회원·배포 상태가 아닙니다."} 전체 관리자는 현재 프로젝트의 진행을 조정합니다.</p>
 <p class="manager-queue-shortcut"><button type="button" data-task-queue="unfinished" aria-label="미완료 개발 작업 보기" ${visible ? "" : "disabled"}>미완료 개발 작업 · ${visible ? `${unfinished.length}개 보기 →` : "조회 전"}</button></p>
 <section aria-label="지금 확인할 일" class="manager-metrics">
 <button class="manager-metric metric-blocked" data-task-queue="blocked"><span>막힌 작업</span><strong>${n(blocked.length)}</strong><small>원인 확인·담당자와 조율 →</small></button>
 <button class="manager-metric metric-review" data-task-queue="review"><span>검수 대기</span><strong>${n(reviewing.length)}</strong><small>작업실에서 결과 확인 →</small></button>
 <button class="manager-metric metric-decision" data-go="결정사항"><span>결정 대기</span><strong>${n(pending.length)}</strong><small>방향 결정·기록 확인 →</small></button>
 <button class="manager-metric metric-feedback" data-feedback-queue="unfinished"><span>처리 중인 의견</span><strong>${n(unanswered.length)}</strong><small>답변·상태·검수 이력 →</small></button></section>
 ${
   !visible
     ? '<p class="empty-state">조회 전입니다. 0건이나 완료로 간주하지 마세요.</p>'
     : `<div class="manager-queues"><section class="card"><h2>막힌 작업</h2>${blocked.length ? `<ul class="compact-task-list">${taskRows(blocked)}</ul>` : '<p class="empty-state">막힌 사안이 기록된 작업이 없습니다.</p>'}${blocked.length > 5 ? '<button data-task-queue="blocked">막힌 작업 모두 보기</button>' : ""}</section><section class="card"><h2>결정 대기</h2>${
         pending.length
           ? `<ul class="compact-task-list">${pending
               .slice(0, 5)
               .map(
                 (d) =>
                   `<li><button data-open-decision="${esc(d.id)}"><strong>${esc(d.title)}</strong><small>상세 내용 확인 후 결정 →</small></button></li>`,
               )
               .join("")}</ul>`
           : '<p class="empty-state">미결로 표시된 결정사항이 없습니다.</p>'
       }</section><section class="card"><h2>검수 대기</h2>${reviewing.length ? `<ul class="compact-task-list">${taskRows(reviewing)}</ul>` : '<p class="empty-state">검수 단계인 작업이 없습니다.</p>'}</section><section class="card"><h2>최근 미완료 의견</h2>${
         unanswered.length
           ? `<ul class="compact-task-list">${[...unanswered]
               .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
               .slice(0, 5)
               .map(
                 (f) =>
                   `<li><button data-open-feedback="${esc(f.id)}"><strong>${esc(feedbackExcerpt(f.description))}</strong><span>${esc(f.kind)} · ${esc(f.status)}</span><small>해당 의견·답변 열기 →</small></button></li>`,
               )
               .join("")}</ul>`
           : '<p class="empty-state">처리 중인 의견이 없습니다.</p>'
       }</section></div>`
 }
 <section class="manager-progress"><h2>단계별 완료 현황</h2><p>작업의 ‘완료’ 상태 기준입니다. 배포 성공이나 상용 준비율을 뜻하지 않습니다.</p>${
   phases.length
     ? `<div class="grid">${phases
         .map((phase) => {
           const list = tasks.filter((t) => t.phase === phase),
             done = list.filter((t) => t.status === "완료").length,
             percent = list.length ? Math.round((done / list.length) * 100) : 0;
           return `<article class="card"><h3>${esc(phase)}</h3><p>${done} / ${list.length} 작업 완료</p><progress aria-label="${esc(phase)} 작업 완료율" max="100" value="${percent}"></progress><button data-phase-queue="${esc(phase)}">이 단계 작업 보기</button></article>`;
         })
         .join("")}</div>`
     : '<p class="empty-state">조회된 개발 단계가 없습니다.</p>'
 }</section>
 ${visible ? `<details class="context-help"><summary>전체 작업 목록 · ${tasks.length}개</summary><p>담당자는 표시 이름이며 실제 계정 배정 권한과 별개입니다.</p><div class="table-wrap"><table><thead><tr><th scope="col">작업</th><th scope="col">담당자</th><th scope="col">상태</th></tr></thead><tbody>${tasks.map((t) => `<tr><td><button data-open-task="${esc(t.id)}">${esc(t.title)}</button></td><td>${esc(t.owner)}</td><td>${esc(t.status)}</td></tr>`).join("")}</tbody></table></div></details>` : ""}
 <details class="context-help"><summary>연결·미리보기·배포 확인 범위</summary><p>공용 개발 DB: ${cloudMode ? (connected ? "조회 성공" : "연결 확인 필요") : "미연결"}. 교육일지 샘플 버전: ${previewVersion}.</p><p>GitHub·실제 배포 상태는 자동 연동되지 않았습니다. 이 화면에서 배포 성공, 운영 승인, 개발자 배정 권한을 부여하지 않습니다. 두 사용자 실인증 검증도 별도로 필요합니다.</p><button data-go="로드맵">공용 로드맵 열기</button><button data-go="분야별 공동개발">향후 협업 흐름 체험 (가상 시연)</button></details>`;
}
