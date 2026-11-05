// Public planning content only. Account identities and service access belong in private records.
export const developmentSource = {
  repo: "https://github.com/hwasun-admin-team/hwasun-admin-platform",
  branch: "develop",
  base: "cd44d442e826154fa46beadfe6f325b157a91e81",
};

export const collaborationRoles = [
  {
    title: "교육 주도",
    focus: "교육 현장의 기록을 연결합니다.",
    responsibility: "프로그램·예정 수업, 교육일지, 출석·출강, 제출·반려·확정과 출력의 기준·화면·데이터·검증을 함께 개발합니다.",
    handoff: "확정된 수업일·강사·시간을 행정·예산과 대조합니다.",
  },
  {
    title: "행정·예산 주도",
    focus: "예산의 근거와 집행 이력을 연결합니다.",
    responsibility: "회계연도·재원·수입·예산 편성·변경, 지출·증빙·내부 결재, 집행·잔액·정산·보고 전반을 개발합니다.",
    handoff: "교육 활동과 계약·예산 기준을 연결하고 중복 비용을 확인합니다.",
  },
  {
    title: "전체관리자",
    focus: "두 분야의 기준과 우선순위를 통합합니다.",
    responsibility: "공통 용어·식별자·권한 정책과 분야 간 이견을 정리하고, 개발 우선순위와 운영 전환 준비를 조율합니다.",
    handoff: "일반 기능은 상호 검토로 진행하고 공통 정책·업무 충돌을 함께 해결합니다.",
  },
] as const;

export const firstWorkflows = [
  {
    id: "education",
    title: "교육일지의 첫 흐름",
    lead: "교육 주도 · 행정 연계 검토",
    flow: "예정 수업 → 일지 작성 → 제출 → 검토·반려·확정",
    check: "예정 회차로 미제출을 확인하고, 휴강·보강과 과거 확정 기록을 구분합니다.",
    page: "교육 업무실",
    action: "교육 흐름 살펴보기",
    workspace: "교육일지 작업실",
    sharedWorkspace: "공동 교육일지 DEV",
  },
  {
    id: "budget",
    title: "예산·지출의 첫 흐름",
    lead: "행정·예산 주도 · 교육 연계 검토",
    flow: "예산 항목 → 지출품의 → 검토 → 집행 기록 → 잔액 조회",
    check: "승인과 실제 집행을 나누고, 중복·취소·정정의 근거를 보존합니다.",
    page: "예산 업무실",
    action: "예산 흐름 살펴보기",
    workspace: "예산 작업실",
  },
] as const;

export const deliverySteps = [
  { title: "개인 환경에서 개발", detail: "최신 develop에서 작업별 브랜치·디렉터리를 만들고 담당자·범위·완료 조건을 기록합니다." },
  { title: "PR로 변경 공유", detail: "변경 이유·검사 결과·상대 업무 영향·미검증 사항을 검토 요청에 남깁니다." },
  { title: "검사·상호 검토·통합", detail: "다른 동업자의 검토와 해당 버전의 검사를 마친 뒤 develop에 합칩니다." },
  { title: "릴리스 범위 확정", detail: "release/production에 게시할 버전·제한·복구 기준을 정하고 배포 담당자 한 명을 지정합니다." },
  { title: "배포·실제 확인", detail: "실제 권한을 가진 담당자가 게시하고 교육·행정 담당자가 실제 주소에서 결과를 확인합니다." },
] as const;

export function collaborationRolesView(): string {
  return `<section class="collaboration-roles" aria-label="공동개발 역할"><h2>함께 개발하는 역할</h2><p>주도 분야는 먼저 챙길 책임입니다. 두 분야 모두 서로의 개발·검토에 참여하고, 작업 하나마다 편집 책임자와 검토자를 정합니다.</p><div class="collaboration-role-grid">${collaborationRoles.map(role => `<article><h3>${role.title}</h3><strong>${role.focus}</strong><p>${role.responsibility}</p><p class="muted">${role.handoff}</p></article>`).join("")}</div><p class="subtle">이 안내는 업무 책임이며 계정 권한을 부여하거나 수정 가능 영역을 제한하지 않습니다.</p></section>`;
}

export function developmentFlowView(): string {
  return `<section class="delivery-guide"><h2>개발에서 사이트 반영까지</h2><ol class="development-steps">${deliverySteps.map(step => `<li><strong>${step.title}</strong><p>${step.detail}</p></li>`).join("")}</ol><p>공통 정책·분야 간 이견은 전체관리자와 조율합니다. GitHub push만으로 사이트가 자동 배포되지 않습니다.</p></section>`;
}

export function checkpointView(): string {
  return `<section class="project-checkpoint" aria-labelledby="checkpoint-title"><header><p class="eyebrow">중간점검 · 2026.11.05 기준</p><h2 id="checkpoint-title">교육 기록에서 예산 근거까지, 작은 흐름부터</h2><p>교육과 행정이 같은 수업·문서의 근거를 따라갈 수 있는 통합망을 만듭니다. 첫 두 흐름을 각각 검증한 뒤 강사비로 연결하고, 사진·급식·구매로 확장합니다.</p></header><dl class="checkpoint-facts"><div><dt>개발 기반 준비</dt><dd>개인 브랜치·작업 디렉터리, 공통 지침과 PR 검사</dd></div><div><dt>실제 참여 확인 필요</dt><dd>각자의 개발 환경, 서비스별 권한과 독립 계정 공유 검증</dd></div><div><dt>교육 공동 저장 DEV 검증 중</dt><dd>예산 공동 DB 업무 기능 구현 예정 · 교육의 실제 두 계정 공유 검증과 운영 전환은 후속 과제</dd></div></dl><h3>먼저 검증할 업무 · 브라우저 연습과 공동 교육 DEV</h3><div class="first-workflows">${firstWorkflows.map(flow => `<article class="first-workflow flow-${flow.id}"><p class="eyebrow">${flow.lead}</p><h4>${flow.title}</h4><p class="flow-path">${flow.flow}</p><p>${flow.check}</p><button data-go="${flow.page}">${flow.action} →</button><button class="primary" data-go="${flow.workspace}">${flow.workspace} 열기 →</button>${"sharedWorkspace" in flow ? `<button data-go="${flow.sharedWorkspace}">${flow.sharedWorkspace} 열기 →</button>` : ""}</article>`).join("")}</div><p class="checkpoint-boundary">현재 이용 범위는 업무 설계·브라우저에 저장하는 가상 교육/예산 연습·권한 내 공용 개발 자료와 공동 교육 DEV 검증입니다. 아래 계획은 실제 처리 실적이나 운영 완료를 뜻하지 않습니다.</p></section>`;
}
