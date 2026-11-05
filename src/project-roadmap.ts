import { taskBrief } from "./task-brief";
import { statuses, type State, type Task } from "./model";
const esc = (s: string) =>
  s.replace(
    /[&<>"']/g,
    (c) =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[
        c
      ]!,
  );
export function roadmapBranches(state: State) {
  const groups = new Map<string, Task[]>();
  for (const name of state.phases ?? []) {
    if (!groups.has(name)) groups.set(name, []);
  }
  for (const task of state.tasks) {
    const tasks = groups.get(task.phase);
    if (tasks) tasks.push(task);
    else groups.set(task.phase, [task]);
  }
  return Array.from(groups, ([name, tasks]) => ({ name, tasks }));
}
export function nextStep(task: Task): string {
  if (task.blocked.trim()) return `먼저 해결: ${task.blocked}`;
  if (!task.owner.trim() || task.owner === "미배정")
    return "전체 관리자와 담당자를 정하고 작업 범위를 확인하세요.";
  return {
    접수: "어떤 화면을 만들지, 누가 쓸지, 완료 기준을 정리하세요.",
    검토: "다른 동업자와 범위·완료 기준을 검토하세요. 공통 기준은 전체 관리자와 조율하세요.",
    개발: "담당 브랜치에서 구현하고 변경 요약·검사 결과·미리보기 주소를 준비하세요.",
    검수: "같은 버전의 미리보기를 검토하고 수정할 점과 통과 여부를 기록하세요.",
    완료: "검사 결과와 검토한 버전을 확인하세요. 완료 표시는 배포 성공을 뜻하지 않습니다.",
  }[task.status];
}
export function projectRoadmap(
  state: State,
  shared: boolean,
  connected: boolean,
): string {
  const branches = roadmapBranches(state).map((branch) => ({
    ...branch,
    done: branch.tasks.reduce(
      (total, task) => total + (task.status === "완료" ? 1 : 0),
      0,
    ),
  }));
  const count = state.tasks.length,
    done = branches.reduce((total, branch) => total + branch.done, 0);
  return `<section class="project-map" aria-label="프로젝트 나무 로드맵"><div class="map-root"><p class="eyebrow">뿌리 · DEV 공동제작 공간</p><h2>화순 행정서비스 통합망 만들기</h2><p>기반 → 교육일지·지출품의 전자결재 → 물품·바코드 관리</p><p>금전 결제는 범위 밖입니다. 실제 교육생 정보는 입력하지 않습니다.</p><strong>${done} / ${count} 작업 완료 표시</strong><p>${shared ? (connected ? "현재 프로젝트의 공용 DB 자료입니다. 다른 참여자의 변경은 ‘공용 자료 다시 불러오기’로 확인합니다." : "로그인·참여 승인 후 공용 작업이 표시됩니다. 이 빈 화면은 전체 프로젝트의 진척도를 뜻하지 않습니다.") : "브라우저 체험 자료입니다. 다른 사람과 공유되지 않습니다."}</p></div>${
    count
      ? `<ol class="map-branches">${branches
          .map(
            (branch, index) =>
              `<li class="map-branch"><header><span class="branch-index">${index + 1}</span><h3>${esc(branch.name)}</h3><p>${branch.done}/${branch.tasks.length} 완료</p></header><progress aria-label="${esc(branch.name)} 완료율" max="100" value="${branch.tasks.length ? Math.round((branch.done / branch.tasks.length) * 100) : 0}"></progress><ul>${branch.tasks.map((task) => `<li><button class="map-task" data-open-task="${esc(task.id)}"><span class="map-status">${esc(task.status)}</span><strong>${esc(task.title)}</strong><span>담당: ${esc(task.owner)}</span><small>${esc(nextStep(task))}</small><span class="map-action">작업실 열기 →</span></button></li>`).join("") || "<li>등록된 작업이 없습니다.</li>"}</ul></li>`,
          )
          .join("")}</ol>`
      : "<p class=callout>공용 작업을 불러오면 분야와 작업이 여기에 연결됩니다.</p>"
  }</section>`;
}
export function taskWorkroom(
  task: Task,
  phases: string[],
  open: boolean,
  editable = true,
): string {
  return `<details class="card task-room" data-task-room="${esc(task.id)}" ${open ? "open" : ""}><summary>${esc(task.title)} · ${esc(task.owner)} · ${esc(task.status)}</summary><p class="callout"><strong>지금 할 일</strong><br>${esc(nextStep(task))}</p><ol class="stage-track" aria-label="작업 진행 단계">${statuses.map((s, i) => `<li ${task.status === s ? 'aria-current="step"' : ""}><span>${i + 1}</span>${s}${task.status === s ? " · 현재" : ""}</li>`).join("")}</ol><details class="task-guidance"><summary>단계별 결과물 · 제출 안내</summary><ul><li>접수·검토: 요구사항, 사용자, 완료 기준</li><li>개발: 변경 요약, GitHub 커밋/PR, 실행한 검사</li><li>검수: 미리보기 주소·버전, 확인 결과, 남은 문제</li><li>완료: 검사·상호 검토와 배포 결과를 별도로 확인</li></ul><p>개인 GPT 대화나 GitHub 푸시만으로 이 사이트가 자동 배포되지는 않습니다. 결과물 제출함·버전별 미리보기 연결은 다음 기반 작업이며 아직 저장할 수 없습니다.</p></details><details class="context-help ai-task-brief"><summary>설치 없이 내 GPT와 이 작업 시작하기</summary><ol><li>아래 지시문을 읽고 복사합니다.</li><li>본인의 GPT 대화에 직접 붙여 넣고 원하는 부분을 설명합니다. 다른 AI도 같은 텍스트를 사용할 수 있습니다.</li><li>답변에서 변경 제안·확인 결과를 정리해 전체 관리자와 팀이 정한 경로로 전달합니다.</li></ol><p>복사만 하며 AI에 자동 전송하지 않습니다. 무료 계정도 텍스트를 활용할 수 있지만 서비스별 이용 한도는 다릅니다. 실제 개인정보·비밀번호·키를 포함하지 마세요.</p><label>현재 저장값 기반 작업 지시문<textarea readonly rows="10" data-task-brief="${esc(task.id)}">${esc(taskBrief(task))}</textarea></label><button type="button" data-copy-brief="${esc(task.id)}">작업 지시문 복사</button><p data-brief-notice="${esc(task.id)}" role="status" aria-live="polite"></p><p>아직 저장하지 않은 편집 내용은 포함되지 않습니다. 개인 AI의 답변이 이 사이트에 자동 저장·배포되지 않으며 결과물 제출함은 준비 중입니다.</p></details><form class="task-edit" data-task="${esc(task.id)}"><h3>공유 작업 계획</h3>${editable ? "" : "<p class=callout>현재 역할에서는 계획을 읽을 수만 있습니다. 변경이 필요하면 전체 관리자·개발 담당자에게 요청해 주세요.</p>"}<fieldset ${editable ? "" : "disabled"}><legend class="visually-hidden">공유 작업 계획 편집</legend><label>작업명<input name="title" required maxlength="100" value="${esc(task.title)}"></label><label>단계<select name="phase">${phases.map((p) => `<option ${task.phase === p ? "selected" : ""}>${esc(p)}</option>`).join("")}</select></label><label>담당자<input name="owner" required maxlength="50" value="${esc(task.owner)}"></label><small>담당자 표기입니다. 계정 권한을 부여하거나 제한하지 않습니다.</small><label>상태<select name="status">${statuses.map((s) => `<option ${task.status === s ? "selected" : ""}>${s}</option>`).join("")}</select></label><label>막힌 사안<input name="blocked" maxlength="200" value="${esc(task.blocked)}"></label><button type="submit">계획 저장</button> <button type="button" data-discard-task="${esc(task.id)}">미저장 편집 지우기</button></fieldset></form></details>`;
}
