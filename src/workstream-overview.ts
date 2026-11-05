import type { State } from "./model";
import { collaborationRolesView } from "./collaboration-guide";
type Scope = "공통 기반" | "1차 개발" | "후속 계획" | "추가 제안";
export type Workstream = {
  id: string;
  title: string;
  scope: Scope;
  purpose: string;
  activities: string[];
  steps: string[];
  deliverables: string;
  beginner: string;
  depends: string;
  boundary: string;
  keywords: string[];
};
export const workstreams: Workstream[] = [
  {
    id: "collaboration",
    title: "공동제작 작업환경",
    scope: "공통 기반",
    purpose: "각자가 다른 AI와 컴퓨터를 써도 같은 계획과 결과를 보게 합니다.",
    activities: [
      "분야·작업 나무와 담당자 정리",
      "결과물·버전·검토 흐름 설계",
      "설치 없이 참여하는 안내 만들기",
    ],
    steps: [
      "참여 방법 정리",
      "공용 계획·작업실",
      "결과물·검토 저장",
      "승인된 DEV 배포 연결",
    ],
    deliverables:
      "초보자 안내, 작업실 화면, 결과물·버전 기록 설계, 두 사용자 공유 검증표",
    beginner:
      "설치 없이 안내를 따라 해 보고 막힌 단계와 화면 위치를 기록합니다.",
    depends: "계정·접근권한, GitHub와 배포 체계",
    boundary:
      "개인 GPT 대화가 자동 공유되거나 무료 GPT만으로 코드가 자동 배포되지는 않습니다.",
    keywords: ["공동", "사업 방향", "기반", "DB"],
  },
  {
    id: "security",
    title: "계정·보안·개인정보",
    scope: "공통 기반",
    purpose: "개발 참여와 실제 교육생 자료 열람 권한을 분리합니다.",
    activities: [
      "역할·프로젝트 접근 규칙 정리",
      "가상자료 사용과 개인정보 최소화",
      "백업·복구·접근 기록 검증 계획",
    ],
    steps: [
      "데이터·권한 분류",
      "접근 차단 테스트",
      "보관·복구 기준",
      "운영 전 점검",
    ],
    deliverables: "역할표, 개인정보 취급 기준, 차단·복구 테스트 결과",
    beginner:
      "개인정보가 입력될 수 있는 화면을 찾아 위험을 알립니다. 설정 변경은 책임자가 확인합니다.",
    depends: "모든 분야의 자료·접근 요구사항을 먼저 모아 협의",
    boundary:
      "담당 지원이나 이름 입력만으로 DB·운영 자료 접근 권한을 주지 않습니다.",
    keywords: ["권한", "보안", "계정"],
  },
  {
    id: "approval",
    title: "예산·지출품의·전자결재",
    scope: "1차 개발",
    purpose: "예산 항목에서 지출품의·검토·집행 기록·잔액까지 근거를 추적합니다.",
    activities: [
      "회계연도·재원·예산 항목·지출품의 필수값 정리",
      "제출·검토·반려와 집행 기록·잔액의 구분",
      "증빙·취소·정정 이력과 재조회·출력 기준",
    ],
    steps: [
      "예산 항목·가상 양식 합의",
      "지출품의·검토·반려",
      "집행 기록·잔액 조회",
      "증빙·중복·출력 검증",
    ],
    deliverables: "가상 예산·지출품의·집행 기록, 잔액 산출 근거, 화면과 권한 테스트",
    beginner:
      "가상 지출 사례로 어떤 입력이 필요한지, 반려 후 무엇을 고쳐야 하는지 확인합니다.",
    depends: "계정·보안, 공용 저장, 출력 기준",
    boundary:
      "전자결재는 내부 승인입니다. 승인과 집행 기록을 구분합니다. 카드 결제·송금·금전 지급 기능은 계획하지 않습니다.",
    keywords: ["예산", "지출", "증빙", "잔액", "승인", "품의", "결재"],
  },
  {
    id: "journal",
    title: "교육일지·제출 현황·A4 출력",
    scope: "1차 개발",
    purpose: "예정 수업을 기준으로 일지를 작성·제출·검토하고 누락을 확인합니다.",
    activities: [
      "예정 수업·회차·일지 필수 항목과 예외 정리",
      "제출·반려·확정과 예정표 기준 미제출 확인",
      "재조회·A4 출력과 강사비 연결 근거",
    ],
    steps: [
      "예정 수업·일지 양식 합의",
      "작성·제출",
      "검토·반려·확정",
      "미제출·재조회·출력 검증",
    ],
    deliverables: "가상 수업 예정표·교육일지, 제출 상태·예외 기준, A4 인쇄 확인표",
    beginner:
      "가상 수업으로 일지 제출·반려 후 수정을 해 보고 휴강·보강 구분과 인쇄 잘림을 확인합니다.",
    depends: "공통 회차·양식 기준, 계정·권한, 실제 저장·검토 흐름",
    boundary:
      "교육일지 작업실은 현재 브라우저의 가상 기록·검토·A4 출력 연습입니다. 공동 DB 저장은 미구현입니다. 사진은 후속 계획이며 비공개 저장·접근 기준 검증 후 도입합니다. 실제 교육생 사진·관찰기록은 올리지 않습니다.",
    keywords: ["교육일지", "사진", "A4"],
  },
  {
    id: "inventory",
    title: "물품·바코드·재고",
    scope: "후속 계획",
    purpose: "교재교구·사무용품·소모품의 입고와 배부 흐름을 파악합니다.",
    activities: [
      "물품 분류·바코드 체계",
      "입고·배부·반납·소모 기록",
      "재고 확인과 예외 처리",
    ],
    steps: [
      "물품·이동 규칙",
      "가상 등록·조회",
      "스캔·배부·반납",
      "재고 일치 검증",
    ],
    deliverables: "물품 분류표, 바코드 흐름, 가상 입출고·재고 테스트",
    beginner:
      "가상 물품 몇 개의 이동을 종이에 적고 앱에서 같은 수량이 나오는지 비교합니다.",
    depends: "1차 개발 우선순위 검토, 권한, 사용 기기·스캐너 확인",
    boundary:
      "물품관리 도입 일정·기기 구매·실제 재고 등록은 아직 확정하지 않았습니다.",
    keywords: ["물품", "바코드", "입고", "배부", "소모품"],
  },
  {
    id: "participants",
    title: "교육생·반·출결 관리",
    scope: "추가 제안",
    purpose: "교육생과 반별 수업 참여를 정리하는 후속 영역입니다.",
    activities: [
      "필요 정보 최소 항목",
      "반 편성과 출결 흐름",
      "일지와의 연결 범위",
    ],
    steps: [
      "필요성·개인정보 검토",
      "범위 승인",
      "가상 화면 설계",
      "접근·정확성 검증",
    ],
    deliverables: "최소정보 목록, 가상 반·출결 화면 제안",
    beginner: "실명 없이 가상 반의 출결 상황을 설명하고 예외를 찾습니다.",
    depends: "기관 의견 수렴, 보안 기준, 1차 개발 안정화",
    boundary: "추가 제안이며 도입·일정·개인정보 저장은 승인되지 않았습니다.",
    keywords: [],
  },
  {
    id: "schedule",
    title: "강사·공간 일정 확장",
    scope: "추가 제안",
    purpose: "첫 교육일지에 필요한 예정 수업을 바탕으로 강사·강의실 일정의 중복을 줄이는 후속 제안입니다.",
    activities: [
      "가상 시간표·공간 사용",
      "강사 일정과 변경 알림 범위",
      "수업 기록 연결",
    ],
    steps: ["현행 일정 조사", "범위 승인", "가상 시간표", "중복·변경 검증"],
    deliverables: "일정 규칙, 가상 시간표, 중복 상황 테스트",
    beginner: "허구 시간표에서 겹치는 수업과 변경 상황을 찾아봅니다.",
    depends: "기관 운영 방식 확인, 계정·역할, 교육일지",
    boundary:
      "추가 제안입니다. 실제 강사 초대·알림 발송·계약 관리는 포함하지 않습니다.",
    keywords: [],
  },
  {
    id: "records",
    title: "문서·공지·운영 보고",
    scope: "추가 제안",
    purpose: "찾아야 할 문서와 운영 현황을 한곳에서 확인하는 영역입니다.",
    activities: [
      "공유 문서 분류·검색",
      "공지 대상과 공개 범위",
      "필요 보고 항목·집계 정의",
    ],
    steps: [
      "필요 문서·보고 조사",
      "범위 승인",
      "가상 목록·집계",
      "출처·권한 검증",
    ],
    deliverables: "문서 분류안, 허구 보고서 예시, 집계 정의",
    beginner: "찾기 어려운 문서 종류와 자주 보는 보고 항목을 설명합니다.",
    depends: "자료별 권한·보관 기준, 각 업무의 신뢰할 수 있는 데이터",
    boundary:
      "추가 제안입니다. 기존 기관 문서를 아직 업로드하거나 외부에 공개하지 않습니다.",
    keywords: [],
  },
  {
    id: "management",
    title: "전체 진행·결정 관리",
    scope: "공통 기반",
    purpose:
      "전체 관리자가 분야별 상태와 막힌 점, 결정할 일을 한눈에 파악합니다.",
    activities: [
      "공용 로드맵·담당·막힘 정리",
      "검토와 결정 요청 우선순위",
      "실제 결과물 버전·배포 확인 기준",
    ],
    steps: [
      "현황 기준 합의",
      "공용 계획 대시보드",
      "결정·검토 연결",
      "배포 이력 확인",
    ],
    deliverables: "분야 현황판, 결정 기준, 보고·배포 확인 양식",
    beginner:
      "각 분야의 다음 할 일과 막힌 일이 설명만 보고 이해되는지 확인합니다.",
    depends: "공동제작 작업환경, 각 담당자의 정확한 기록",
    boundary:
      "화면에 작업 완료로 표시되어도 실제 배포나 운영 승인 완료를 뜻하지 않습니다.",
    keywords: ["현황", "대시보드", "결정", "사업 방향"],
  },
  {
    id: "accessibility",
    title: "사용성·접근성·현장 검수",
    scope: "공통 기반",
    purpose: "초보자도 이해하고 키보드·휴대전화로 사용할 수 있게 검수합니다.",
    activities: [
      "쉬운 설명·단계별 안내",
      "글자·색·키보드·모바일 확인",
      "동일 버전 재검토와 오류 기록",
    ],
    steps: [
      "검수 기준",
      "가상 화면 사용",
      "수정 요청·재확인",
      "출시 전 사용성 확인",
    ],
    deliverables: "검수 시나리오, 화면·버전별 의견, 접근성 점검표",
    beginner:
      "코드를 몰라도 참여할 수 있습니다. 어느 화면에서 무엇을 기대했고 실제로 무엇이 달랐는지 적습니다.",
    depends: "각 분야의 확인 가능한 미리보기·버전",
    boundary: "검수 참여가 운영자료 접근이나 최종 승인 권한을 뜻하지 않습니다.",
    keywords: ["검토", "검수", "안내"],
  },
];
const scopes: Scope[] = ["공통 기반", "1차 개발", "후속 계획", "추가 제안"];
const esc = (s: string) =>
  s.replace(
    /[&<>"']/g,
    (c) =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[
        c
      ]!,
  );
export function workstreamOverview(
  state: State,
  sharedLoaded: boolean,
): string {
  return `<section class="explanation"><h1>함께 만들 분야 · 설명회 안내</h1><p class="lead">교육 주도와 행정예산 주도가 각 업무를 개발하고 서로 검토합니다. 전체관리자는 공통 기준·우선순위와 분야 간 연결을 조율합니다.</p><aside class="callout"><strong>이 화면은 개발 방향과 범위 안내입니다.</strong> 도입 범위와 실제 개발 진척은 다릅니다. 아래 분류는 구현 완료율·실제 작업 배정·계정 권한을 나타내지 않습니다. 교육일지와 예산의 첫 흐름은 앞으로 구현·검증할 범위입니다.</aside><div class="map-root"><p class="eyebrow">공동 목표</p><h2>화순장애인평생교육원 행정서비스 통합망</h2><p>이 DEV 사이트는 함께 만드는 작업실입니다. 실제 교육원 운영 서비스와 분리합니다.</p><button data-go="로드맵">실제 공용 작업 로드맵 확인</button></div>${collaborationRolesView()}<section class="card"><h2>진행 우선순위</h2><ol><li>공통 필드와 가상 양식을 합의하고 교육일지와 예산의 첫 흐름을 병행 개발합니다.</li><li>두 흐름을 검증한 뒤 확정 수업·시간과 계약·예산 기준을 강사비 자료로 연결합니다.</li><li>소규모 검증 후 사진·급식·구매·재고 등 후속 범위를 정합니다.</li></ol><p>주도 분야는 수정 권한의 제한이 아닙니다. 한 작업의 편집 책임자와 검토자를 정해 겹치는 변경을 조율합니다.</p></section><ol class="scope-tree">${scopes
    .map(
      (scope) =>
        `<li><h2>${scope}</h2><p>${scope === "추가 제안" ? "필요성·범위·일정을 설명회에서 논의할 후보입니다." : scope === "후속 계획" ? "방향은 있으나 착수·완료를 뜻하지 않습니다." : scope === "1차 개발" ? "처음 완성할 업무 범위입니다. 현재 가상 시연과 실제 운영 구현은 구분합니다." : "각 분야가 함께 사용하는 기반과 검수 역할입니다."}</p><ul>${workstreams
          .filter((a) => a.scope === scope)
          .map((area) => {
            const related = sharedLoaded
              ? state.tasks.filter((t) =>
                  area.keywords.some((k) => t.title.includes(k)),
                )
              : [];
            return `<li><details class="card area-overview" id="area-${area.id}"><summary><strong>${esc(area.title)}</strong><span>${scope} · 범위·완료 기준 확인</span></summary><h3>왜 필요한가요?</h3><p>${esc(area.purpose)}</p><h3>함께 할 일</h3><ul>${area.activities.map((x) => `<li>${esc(x)}</li>`).join("")}</ul><h3>진행 순서 (계획)</h3><ol class="stage-track">${area.steps.map((x, i) => `<li><span>${i + 1}</span>${esc(x)}</li>`).join("")}</ol><p><strong>준비할 결과물:</strong> ${esc(area.deliverables)}</p><p><strong>처음 참여한다면:</strong> ${esc(area.beginner)}</p><p><strong>먼저 필요한 것:</strong> ${esc(area.depends)}</p><p class="callout">${esc(area.boundary)}</p><h3>현재 공용 작업과 연결</h3>${!sharedLoaded ? "<p>로그인·프로젝트 자료 조회 후 관련 작업을 확인할 수 있습니다. 표시되지 않는다고 작업이 없거나 미완료라는 뜻은 아닙니다.</p>" : related.length ? `<p>작업 제목의 단어가 일치하는 참고 연결입니다. 정식 분야 배정이나 분야 전체 완료율이 아닙니다.</p><ul>${related.map((t) => `<li><button data-open-task="${esc(t.id)}">${esc(t.title)} · ${esc(t.status)} · 담당 ${esc(t.owner)}</button></li>`).join("")}</ul>` : "<p>제목 기준 관련 공용 작업을 찾지 못했습니다. 전체 관리자와 실제 작업 등록 여부를 확인하세요.</p>"}<h3>다음 작업으로 정리하기</h3><p>‘${esc(area.title)}’의 작은 작업 하나를 골라 편집 책임자·검토자·수정 범위·완료 기준을 기록합니다. 이 안내는 실제 작업별 담당·접근권한을 지정하지 않습니다.</p></details></li>`;
          })
          .join("")}</ul></li>`,
    )
    .join(
      "",
    )}</ol><section class="card"><h2>작업마다 남길 내용</h2><ol><li>목표·편집 책임자·검토자·수정 범위·완료 기준을 정합니다.</li><li>개인 브랜치와 작업 디렉터리에서 개발하고 검사합니다.</li><li>변경 요약·검토 버전·검사 결과·남은 제한을 PR로 공유합니다.</li><li>동업자가 검토하고 공통 정책·분야 간 이견은 전체관리자가 조율합니다.</li><li>게시 범위를 정하고 한 명이 배포한 뒤 각 업무에서 실제 결과를 확인합니다.</li></ol><p>일반 기능마다 전체관리자의 승인을 기다릴 필요는 없습니다. 주도 분야가 달라도 서로의 설계·개발·검토에 참여할 수 있습니다.</p><p>계정 비밀번호·교육생 개인정보는 전달하지 마세요.</p></section><section class="card"><h2>참여 도구에 따른 길</h2><ul><li><strong>브라우저·무료 GPT:</strong> 설명 이해, 기능 제안, 가상 화면 검수, 의견 정리. AI 답변은 직접 확인해 공유합니다.</li><li><strong>개발 도구 사용 가능:</strong> 허용된 브랜치에서 구현·검사하고 결과와 미리보기 버전을 준비합니다.</li><li><strong>전체 관리자:</strong> 우선순위·담당·완료 기준을 조율하고 검토·배포를 확인합니다.</li></ul><p>GPT 구독은 이 사이트 참여의 필수 조건이 아닙니다. 개인 AI 프롬프트는 자동으로 다른 사람에게 보이지 않으며, 코드 푸시만으로 사이트가 자동 배포되지는 않습니다.</p></section></section>`;
}
