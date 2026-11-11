import type { State } from "./model";
import { checkpointView, collaborationRolesView, deliverySteps } from "./collaboration-guide";
import { projectStarts } from "./project-foundation";
export const escapeText = (s: string) =>
  s.replace(
    /[&<>"']/g,
    (c) =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[
        c
      ]!,
  );
type Step = {
  title: string;
  input: string;
  check: string;
  output: string;
  role: string;
};
type Action = {
  page: string;
  label: string;
  mode: "가상 시연" | "검토 화면" | "공용 기능" | "안내" | "브라우저 저장" | "문서 편집";
};
export type Area = {
  id: string;
  name: string;
  home: string;
  icon: string;
  purpose: string;
  children: string[];
  steps: Step[];
  actions: Action[];
  pending: string[];
  rules: string[];
  starts: string[];
  keywords: string[];
};
const step = (
  title: string,
  input: string,
  check: string,
  output: string,
  role: string,
): Step => ({ title, input, check, output, role });
const demo: Action = {
  page: "전자결재 체험",
  label: "전자결재 흐름 체험",
  mode: "가상 시연",
};
export const practicalAreas: Area[] = [
  {
    id: "budget",
    name: "예산·회계",
    home: "예산 업무실",
    icon: "₩",
    purpose: "예산 기준부터 증빙 대조, 내부 결재와 지급 확인까지 구분합니다.",
    children: ["예산 작업실"],
    starts: ["templates", "operations"],
    keywords: ["예산", "회계", "지출"],
    steps: [
      step(
        "예산 기준",
        "회계연도·사업·관항목·승인예산 버전",
        "승인 원본과 기준일 일치",
        "예산 기준표 설계",
        "회계 담당",
      ),
      step(
        "거래·증빙",
        "거래ID·증빙 참조·거래일",
        "증빙 누락과 예산 항목 연결",
        "거래별 증빙 목록 설계",
        "회계 담당",
      ),
      step(
        "중복·취소 대조",
        "거래·증빙ID·취소 이력",
        "같은 거래 중복과 취소/정정 관계",
        "대조 결과·보완 목록 설계",
        "회계 검토자",
      ),
      step(
        "내부 결재",
        "대조한 거래·결재문서ID",
        "결재 금액과 증빙 버전 일치",
        "결재 이력·증빙 묶음 설계",
        "작성자·결재권자",
      ),
      step(
        "지급 확인",
        "지급 기록 참조·확인일",
        "승인액과 실제 지급액 차이",
        "지급 확인 기록 설계",
        "지급 확인 담당",
      ),
    ],
    actions: [{ page: "예산 작업실", label: "예산·품의·집행 연습", mode: "브라우저 저장" }, demo],
    pending: [
      "승인예산 및 e나라도움·보탬e 원본 열 정의 확보 전 자동 가져오기 미구현",
      "실제 거래 저장·지급 연동 미구현",
    ],
    rules: [
      "내부 결재 승인과 실제 송금은 다릅니다.",
      "취소·정정 거래는 원본 참조와 변경 이력을 보존합니다.",
    ],
  },
  {
    id: "education",
    name: "교육운영",
    home: "교육 업무실",
    icon: "▤",
    purpose:
      "실제 교육일지 문서를 보관하고 양식 그대로 편집하며 원본과 수정 이력을 구분합니다.",
    children: ["학사일정", "월간 계획표", "교육과정", "시간표", "교육일지 작업실", "교육생·배정", "샘플 검토"],
    starts: ["education", "templates"],
    keywords: ["교육일지", "사진", "A4"],
    steps: [
      step(
        "원본 문서 열기",
        "업무에 사용하는 HWP·HWPX·PDF 원본",
        "문서 형식과 열람 권한, 올바른 양식인지 확인",
        "실제 업로드 문서",
        "교육 담당",
      ),
      step(
        "보관함에서 선택",
        "이 창의 문서 또는 선택 프로젝트의 공동 문서",
        "파일명·원본과 현재 수정본·저장 위치 구분",
        "오른쪽 편집기에 선택 문서 표시",
        "작성자·교육 담당",
      ),
      step(
        "문서 안에서 편집",
        "선택한 실제 문서의 본문·표·양식",
        "HWP/HWPX 서식 확인, PDF는 양식·주석 편집 범위 확인",
        "원본과 구분한 수정본",
        "작성자",
      ),
      step(
        "수정본 저장",
        "편집한 문서와 열었던 버전",
        "다운로드와 공동 저장 구분, 동시 수정 충돌 확인",
        "내려받은 파일 또는 공동 보관함의 새 버전",
        "작성자·교육 담당",
      ),
      step(
        "내용·서식 대조",
        "원본과 저장된 수정본",
        "다시 열어 본문·표·페이지와 수정 내용을 확인",
        "검토한 문서와 변경 이력",
        "교육 검토자",
      ),
    ],
    actions: [
      { page: "교육일지 작업실", label: "실제 문서 보관함·편집기 열기", mode: "문서 편집" },
      { page: "샘플 검토", label: "교육일지 화면 검토", mode: "검토 화면" },
      demo,
    ],
    pending: [
      "실제 배정·시간표·출석·사진 저장 미구현",
      "기관의 예정 회차 미연결: 실제 미제출 건수 집계 불가",
      "모든 기관 양식의 한컴 호환성·실계정 두 사람의 공동 문서 검증 필요",
    ],
    rules: [
      "업로드한 원본을 보존하고 수정본은 별도로 저장합니다.",
      "이 창에서 연 문서는 자동 공유되지 않습니다. 공동 저장은 실제 프로젝트 권한이 필요합니다.",
      "일정 변경만으로 출강이나 지출을 확정하지 않습니다.",
      "실제 시각·교시·인정시수·지급시간은 서로 다른 값입니다.",
    ],
  },
  {
    id: "instructors",
    name: "강사·지급",
    home: "강사 업무실",
    icon: "◎",
    purpose:
      "계약 단가와 확인된 출강 회차를 연결하고 예정액과 실제 지급을 나눕니다.",
    children: [],
    starts: ["education", "templates", "operations"],
    keywords: ["강사", "출강"],
    steps: [
      step(
        "채용·계약",
        "강사ID·계약 버전·단가 적용기간",
        "유급 보조강사와 무급 봉사자 구분",
        "유효 계약·단가 기준 설계",
        "강사 관리 담당",
      ),
      step(
        "출강 검토",
        "수업회차ID·출강 기록",
        "실제 출강과 인정시간·중복 회차",
        "확인된 출강 회차 설계",
        "교육 담당·검토자",
      ),
      step(
        "지급 예정",
        "확인 회차·유효단가",
        "횟수 수기 입력 대신 회차 연결",
        "지급예정액 산정 구조 설계",
        "회계 담당",
      ),
      step(
        "결재·증빙",
        "계약·회차·지급예정 참조",
        "동일 회차 중복 지급 방지",
        "결재문서·증빙 묶음 설계",
        "작성자·결재권자",
      ),
      step(
        "실제 지급",
        "지급확인 참조·확인일",
        "예정액과 실제 지급액 차이",
        "지급 확인 이력 설계",
        "지급 확인 담당",
      ),
    ],
    actions: [
      { page: "교육 업무실", label: "교육 회차 흐름 확인", mode: "안내" },
      demo,
    ],
    pending: [
      "계약·유효단가·출강 연결 및 실제 지급 계산 미구현",
      "계좌·지급 원본 업로드 기능 없음",
    ],
    rules: [
      "총 횟수 수기 합산으로 지급을 확정하지 않습니다.",
      "유급 보조강사와 무급 봉사자의 지급 기준을 섞지 않습니다.",
    ],
  },
  {
    id: "meals",
    name: "급간식",
    home: "급간식 업무실",
    icon: "◒",
    purpose: "신청, 운영일, 예상 식수와 실제 제공·청구를 따로 확인합니다.",
    children: [],
    starts: ["education", "operations"],
    keywords: ["급식", "간식"],
    steps: [
      step(
        "신청·동의",
        "교육생ID·동의 여부·적용기간",
        "시작/종료일과 변경 이력",
        "기간별 신청 기준 설계",
        "급간식 담당",
      ),
      step(
        "운영일 대조",
        "학사일정·요일·기준일",
        "휴강·변경일·요일 불일치",
        "대조할 운영일 설계",
        "교육·급간식 담당",
      ),
      step(
        "예상 식수",
        "유효 신청과 운영일 참조",
        "예상과 확정값 분리",
        "예상 식수 산정 구조 설계",
        "급간식 담당",
      ),
      step(
        "실제 제공",
        "제공일·제공 기록",
        "신청/출석/실제 제공 구분",
        "실제 제공 기록 설계",
        "제공 확인 담당",
      ),
      step(
        "청구 대조",
        "제공 기록·청구 참조",
        "실제 식수와 청구 수량 일치",
        "대조 결과·보완 목록 설계",
        "급간식·회계 담당",
      ),
    ],
    actions: [
      { page: "교육 업무실", label: "운영일·회차 구조 확인", mode: "안내" },
    ],
    pending: [
      "신청·실제 제공 저장 및 식수 집계 미구현",
      "청구서 자동 대조 미구현",
    ],
    rules: [
      "신청 인원·출석 인원·실제 식수는 별개입니다.",
      "요일·기준일 불일치를 확인하기 전 일괄 확정하지 않습니다.",
      "안전정보는 접근 제한이 필요한 정보이며 이 공간에 입력하지 않습니다.",
    ],
  },
  {
    id: "administration",
    name: "내부행정",
    home: "결재 업무실",
    icon: "✓",
    purpose: "결재·공문과 출장·복무의 문서 흐름, 승인 이후 시행을 구분합니다.",
    children: ["결재·공문", "출장·복무", "전자결재 체험"],
    starts: ["templates", "operations"],
    keywords: ["승인", "품의", "결재", "출장"],
    steps: [
      step(
        "문서 작성",
        "문서ID·양식 버전·관련 거래 참조",
        "필수 항목과 작성 기준",
        "문서 초안 설계",
        "작성 담당",
      ),
      step(
        "검토",
        "문서 초안·증빙 참조",
        "누락·중복 영수증·정산액 차이",
        "검토 기록·보완 사항 설계",
        "검토 담당",
      ),
      step(
        "상신",
        "확인한 제출 버전",
        "상신 후 수정·회수·재상신 분리",
        "고정된 제출본 설계",
        "기안자",
      ),
      step(
        "승인·반려",
        "결재문서와 검토 이력",
        "반려 이유·재상신 버전",
        "결재 이력 설계",
        "결재권자",
      ),
      step(
        "시행 기록",
        "승인본·발송/지급 확인 참조",
        "승인과 실제 시행 여부 구분",
        "시행·보관 이력 설계",
        "행정 담당",
      ),
    ],
    actions: [demo],
    pending: [
      "실제 결재 효력·공문 발송·복무 원장 미구현",
      "출장 정산 자동화·연차 계산 미구현",
    ],
    rules: [
      "결재 승인과 실제 송금·공문 발송은 다릅니다.",
      "출장 정산액과 지급액 차이, 중복 영수증을 확인합니다.",
      "연차 규칙은 기관 기준 확인 없이 고정하지 않습니다.",
    ],
  },
  {
    id: "inventory",
    name: "물품·구매",
    home: "물품 업무실",
    icon: "▣",
    purpose: "과목별 요청부터 구매·입고·배부·반납과 재고 대조까지 연결합니다.",
    children: [],
    starts: ["inventory", "templates"],
    keywords: ["물품", "바코드", "입고", "배부"],
    steps: [
      step(
        "과목별 요청",
        "과목ID·품목·요청 수량",
        "비품 개체와 소모품 수량 구분",
        "물품 요청 목록 설계",
        "과목 담당",
      ),
      step(
        "결재",
        "요청·예산 기준·결재문서ID",
        "요청 수량과 승인 범위",
        "구매 결재 이력 설계",
        "회계·결재권자",
      ),
      step(
        "구매·입고",
        "구매 증빙·품목/자산ID",
        "실물과 증빙·입고 수량 대조",
        "입고 이동 원장 설계",
        "물품 담당",
      ),
      step(
        "배부·반납",
        "대상 과목·이동ID·수량",
        "중복 전송·음수 재고·반납 구분",
        "배부·반납 이력 설계",
        "물품 담당",
      ),
      step(
        "재고 조사",
        "이동 원장과 실물 조사",
        "대장과 실물 차이·정정 근거",
        "재고 대조 결과 설계",
        "물품 검토자",
      ),
    ],
    actions: [demo],
    pending: [
      "실제 물품 등록·스캔·재고 저장 기능은 아직 없습니다",
      "QR·바코드 스캔과 자동 입출고 미구현",
    ],
    rules: [
      "비품은 개체별 ID, 소모품은 품목별 수량으로 관리합니다.",
      "스캔은 품목 선택이며 그 자체로 입출고 확정이 아닙니다.",
      "원장과 수량 갱신은 중복·동시 출고 검증 후 함께 처리해야 합니다.",
    ],
  },
  {
    id: "evaluation",
    name: "평가·성과",
    home: "평가 업무실",
    icon: "▥",
    purpose:
      "문항과 원응답의 버전을 지키고 검증된 기준으로 개선 활동을 연결합니다.",
    children: [],
    starts: ["education", "operations"],
    keywords: ["평가", "성과"],
    steps: [
      step(
        "문항·원응답",
        "문항 버전·원응답 참조",
        "배포한 문항과 응답 버전 일치",
        "원응답 참조 구조 설계",
        "평가 담당",
      ),
      step(
        "기준 검토",
        "점수 기준·가중치 정의",
        "암호화 원본의 미검증 범위",
        "확인할 평가 기준 설계",
        "평가 검토자",
      ),
      step(
        "집계",
        "검증된 응답과 기준",
        "결측·중복·집계 대상 범위",
        "집계 구조 설계",
        "평가 담당",
      ),
      step(
        "개선 조치",
        "검토 결과·개선 과제",
        "결과와 조치 근거 연결",
        "개선 과제·담당 설계",
        "교육·운영 담당",
      ),
      step(
        "다음 학기",
        "조치 이력·다음 문항 버전",
        "과거 결과와 변경 기준 보존",
        "학기별 비교 기준 설계",
        "교육 책임자",
      ),
    ],
    actions: [
      {
        page: "사업 설계 · start.md",
        label: "교육·운영 기준 문서",
        mode: "안내",
      },
    ],
    pending: [
      "암호화 평가 원본 미검증: 자동 점수·가중치 미확정",
      "원응답 저장·성과 집계 미구현",
    ],
    rules: [
      "기준 미확정 상태에서 자동 점수나 성과율을 표시하지 않습니다.",
      "문항 버전·원응답·개선 조치를 참조로 연결합니다.",
    ],
  },
  {
    id: "development",
    name: "공동개발·서식",
    home: "개발 업무실",
    icon: "⌘",
    purpose:
      "실무 운영과 구분된 개발 공간입니다. 기준 문서와 작업, 가상 검토를 연결합니다.",
    children: [
      "AI 공동개발 시작",
      "사업 설계 · start.md",
      "로드맵",
      "작업 보드",
      "제안·검수",
      "관리 업무실",
      "책임자 대시보드",
      "결정사항",
      "참여 업무실",
      "설명회 · 참여 분야",
      "분야별 공동개발",
    ],
    starts: [
      "access",
      "roadmap",
      "templates",
      "education",
      "inventory",
      "operations",
    ],
    keywords: ["공동", "기반", "DB", "권한"],
    steps: [
      step(deliverySteps[0].title, "최신 develop·작업 목표·완료 조건", "개인 브랜치·작업 디렉터리와 공통 변경 순서", "작업별 구현·검사 기록", "이번 작업 담당자"),
      step(deliverySteps[1].title, "변경 이유·검사 결과·상대 업무 영향", "미검증 사항·DB·배포 영향 설명", "develop 대상 PR", "작성자·다른 동업자"),
      step(deliverySteps[2].title, "최종 커밋·업무 완료 기준", "자동 검사·상호 검토와 공통 정책 조율", "검토·검사를 마친 develop 통합", "작성자·검토자·통합 담당자"),
      step(deliverySteps[3].title, "검증된 커밋·게시 범위·복구 기준", "교육·예산 연결·실제 서비스 권한", "release/production PR·배포 담당자 한 명", "분야 주도자·전체관리자"),
      step(deliverySteps[4].title, "게시 버전·실제 주소", "교육·행정의 로그인·저장·재조회·출력", "배포·검증 기록과 운영 준비 판단", "배포 담당자·분야 주도자·전체관리자"),
    ],
    actions: [
      { page: "AI 공동개발 시작", label: "AI 공동개발 시작", mode: "안내" },
      { page: "작업 보드", label: "공동 작업 찾기", mode: "공용 기능" },
      { page: "제안·검수", label: "위치별 의견·검수", mode: "공용 기능" },
    ],
    pending: [
      "자동 AI 실행·코드 변경·배포 미연결",
      "기관 실무 데이터 저장과 분야별 위임 권한 미구현",
    ],
    rules: [
      "담당자 문자열은 계정 배정이나 권한이 아닙니다.",
      "작업 완료는 배포 성공·운영 승인과 다릅니다.",
      "start.md는 공개 가능한 설계 원문이며 웹 공동 편집 기능은 없습니다.",
    ],
  },
];
export const topicPages: Record<
  string,
  { area: string; step: number; summary: string }
> = {
  "교육생·배정": {
    area: "education",
    step: 1,
    summary:
      "학기와 교육생ID를 기준으로 배정의 적용기간·중도변경을 관리하는 설계입니다. 실제 명단 조회·수강배정 저장은 미구현입니다.",
  },
  "결재·공문": {
    area: "administration",
    step: 2,
    summary:
      "작성·검토·상신·승인/반려·시행을 구분하고, 상신 후 수정·회수·재상신을 별도로 관리하는 설계입니다. 실제 공문 발송이나 전자서명 효력은 제공하지 않습니다.",
  },
  "출장·복무": {
    area: "administration",
    step: 1,
    summary:
      "출장 신청·결과·정산과 복무 이력을 대조하는 설계입니다. 정산액/지급액 차이와 영수증 중복을 확인하고 연차는 기관 규칙 확인 전 자동 계산하지 않습니다.",
  },
};
export function areaFor(page: string): Area | undefined {
  return practicalAreas.find(
    (a) => a.home === page || a.children.includes(page),
  );
}
export function isWorkflowPage(page: string) {
  return (
    practicalAreas.some((a) => a.home === page) ||
    Object.hasOwn(topicPages, page)
  );
}
export function selectedStep(page: string, hash: string): number {
  const a = areaFor(page);
  if (!a) return 0;
  const i = a.steps.findIndex((_, i) => hash === `#step-${a.id}-${i + 1}`);
  return i < 0 ? topicPages[page]?.step || 0 : i;
}
export function areaTabs(page: string): string {
  if (page === "학사일정" || page === "월간 계획표") return `<nav class="area-tabs" aria-label="학사 일정 하위 화면">${["학사일정", "월간 계획표"].map(p => `<button data-go="${p}" ${p === page ? 'aria-current="page"' : ''}>${p}</button>`).join("")}</nav>`;
  const a = areaFor(page);
  if (!a) return "";
  return `<nav class="area-tabs" aria-label="${a.name} 하위 화면">${[a.home, ...a.children].map((p) => `<button data-go="${escapeText(p)}" ${page === p ? 'aria-current="page"' : ""}>${p === a.home ? "업무 흐름" : escapeText(p)}</button>`).join("")}</nav>`;
}
export function workflowView(
  page: string,
  state: State,
  cloud: boolean,
  connected: boolean,
  hash = "",
): string {
  const a = areaFor(page);
  if (!a) return "";
  const active = selectedStep(page, hash);
  const s = a.steps[active];
  const tasks =
    !cloud || connected
      ? state.tasks.filter((t) => a.keywords.some((k) => t.title.includes(k)))
      : [];
  const starts = projectStarts.filter((p) => a.starts.includes(p.id));
  const status =
    a.id === "development"
      ? cloud
        ? connected
          ? "연결됨 · 공용 개발 자료"
          : "공용 자료 조회 전"
        : "가상 체험 · 브라우저 임시저장"
      : "설계 · 실무 데이터 미연결";
  return `<section class="workflow-page area-${a.id}"><header class="workflow-heading"><div><p class="eyebrow">${a.id === "development" ? "DEVELOPMENT WORKSPACE" : "WORKFLOW GUIDE"}${["budget", "education"].includes(a.id) ? " · 첫 개발 흐름" : ""}</p><h1>${escapeText(topicPages[page] ? page : a.name)}</h1><p>${escapeText(topicPages[page]?.summary || a.purpose)}</p></div><span class="capability-state">${status}</span></header>
 <section class="workflow-banner" aria-label="${a.name} 업무 흐름"><div class="workflow-banner-title"><h2>업무 진행 순서</h2><span>순서 안내 · 실제 완료 상태 아님</span></div><div class="workflow-track" role="tablist" aria-label="${a.name} 단계">${a.steps.map((step, i) => `<button id="step-tab-${a.id}-${i + 1}" role="tab" aria-selected="${i === active}" aria-controls="step-panel-${a.id}" tabindex="${i === active ? 0 : -1}" data-workflow-step="${i + 1}"><span class="step-number">${String(i + 1).padStart(2, "0")}</span><strong>${step.title}</strong></button>`).join("")}</div><section class="workflow-step-panel" id="step-panel-${a.id}" role="tabpanel" aria-labelledby="step-tab-${a.id}-${active + 1}" tabindex="0"><div class="step-panel-heading"><h3>${s.title}</h3><span>${a.id === "development" ? "개발 진행 안내" : "설계 기준 · 실무 처리 미구현"}</span></div><dl class="step-facts"><div><dt>입력</dt><dd>${s.input}</dd></div><div><dt>확인</dt><dd>${s.check}</dd></div><div><dt>출력</dt><dd>${s.output}</dd></div><div><dt>담당 역할</dt><dd>${s.role}</dd></div></dl></section></section>
 <div class="workflow-columns"><section><h2>지금 이용할 수 있는 화면</h2><p class="muted">실제 문서 편집, 업무 설계 안내와 개발 검토 화면의 이용 범위를 확인하세요.</p><div class="workflow-actions">${a.actions.map((action) => `<button data-go="${action.page}"><span class="feature-tag">${action.mode === "공용 기능" ? (cloud ? (connected ? "연결됨 · 프로젝트 권한 내" : "로그인·프로젝트 확인 필요") : "가상 체험 · 브라우저 임시저장") : action.mode}</span><strong>${action.label} <span aria-hidden="true">↗</span></strong><small>${action.mode === "문서 편집" ? "업로드 문서만 · 이 창에서 열기 / 권한 내 공동 저장" : action.mode === "브라우저 저장" ? "가상자료 · 이 브라우저에만 저장 · 공동 DB 아님" : action.mode === "가상 시연" ? "가상자료만 · 실제 승인/지급 아님" : action.mode === "검토 화면" ? "가상 화면 · 의견 저장은 프로젝트 권한 필요" : action.mode === "안내" ? "기준·이용 방법 읽기" : "기존 작업·의견 데이터 사용"}</small></button>`).join("")}</div><section class="pending-capabilities"><h2>아직 제공하지 않는 기능</h2><ul>${a.pending.map((p) => `<li><span>미구현</span>${p}</li>`).join("")}</ul><p>집계 미연결 · 실무 건수와 진행률을 표시하지 않습니다.</p></section></section>
 <aside class="workflow-checks"><h2>확정 전에 확인하세요</h2><ul>${a.rules.map((r) => `<li>${r}</li>`).join("")}</ul><h3>기준 문서</h3><p>공개 설계 원문 · 읽기 및 복사</p>${starts.map((p) => `<a href="?view=foundation#start-${p.id}" data-workflow-start="${p.id}">${p.title} <span>start.md ↗</span></a>`).join("")}</aside></div>
 <details class="workflow-related"><summary>관련 개발 작업 · 실무 처리 건수와 별개</summary><p>제목 키워드 기준 참고 연결 · 정식 분야 배정 아님</p>${cloud && !connected ? "<p>공용 자료 조회 전입니다.</p>" : tasks.length ? `<ul>${tasks.map((t) => `<li><button data-open-task="${escapeText(t.id)}">${escapeText(t.title)}</button></li>`).join("")}</ul>` : "<p>제목 기준 관련 작업이 없습니다. 전체 작업에서 확인하세요.</p>"}<button data-go="작업 보드">전체 개발 작업 보기</button></details><details class="common-records"><summary>다른 업무와 연결하는 공통 기준</summary><p>학기ID · 교육생ID · 과목ID · 수업회차ID · 거래ID · 결재문서ID를 참조로 연결하는 설계입니다. 원본을 반복 복사하지 않고 기준일·버전·변경 이력을 보존합니다. 이 ID 연결은 아직 실무 DB에 구현되지 않았습니다.</p></details></section>`;
}
export function practicalHome(
  state: State,
  cloud: boolean,
  connected: boolean,
  role: string,
): string {
  const visible = !cloud || connected;
  const suggested =
    role === "coordinator"
      ? [
          "책임자 대시보드",
          "전체 현황 확인",
          "공동개발의 막힌 작업과 결정할 일을 확인합니다.",
        ]
      : role === "developer"
        ? [
            "작업 보드",
            "담당 작업 찾기",
            "담당자 표기로 작업을 찾아 변경과 검수를 이어갑니다.",
          ]
        : [
            "샘플 검토",
            "교육일지 화면 검토",
            "가상 화면을 확인하고 프로젝트 권한 내에서 의견을 남깁니다.",
          ];
  return `<section class="practical-home"><header class="home-heading"><p class="eyebrow">HWASUN · ADMINISTRATION DESIGN</p><h1>업무를 찾고,<br>다음 단계를 확인하세요.</h1><p>교육과 행정의 목적·개발 순서·현재 가능한 기능을 함께 확인합니다.</p><span class="capability-state">실제 문서 편집 · 업무 연결 준비</span></header><div class="home-guidance"><p><strong>교육일지는 실제 문서를 열어 편집합니다.</strong><br>업무 설계·개발 협업 화면과 구분합니다. 실제 기관의 처리 건수·예산 잔액·식수·미제출 현황은 아직 연결되지 않았습니다.</p><button data-go="내 계정">계정 · 프로젝트 확인 →</button></div>${checkpointView()}<h2>실무 업무 영역</h2><div class="practical-grid">${practicalAreas
    .filter((a) => a.id !== "development")
    .map(
      (a) =>
        `<button class="practical-tile area-${a.id}" data-go="${a.home}"><span class="tile-icon" aria-hidden="true">${a.icon}</span><strong>${a.name}</strong><span>${a.purpose}</span><small>${["budget", "education"].includes(a.id) ? "첫 개발 흐름 · " : ""}업무 흐름과 기능 범위 →</small></button>`,
    )
    .join(
      "",
    )}</div><section class="home-development"><div><p class="eyebrow">공동개발 · 실무 운영과 별도</p><h2>${suggested[1]}</h2><p>${suggested[2]}</p><button class="primary" data-go="${suggested[0]}">${suggested[1]} →</button><button data-go="AI 공동개발 시작">AI 공동개발 시작</button><button data-go="개발 업무실">공동개발·서식 전체 보기</button></div><dl class="development-counts"><div><dt>개발 작업</dt><dd>${visible ? state.tasks.length : "조회 전"}</dd></div><div><dt>미완료 개발 작업</dt><dd>${visible ? `<button data-task-queue="unfinished" aria-label="미완료 개발 작업 보기">${state.tasks.filter((t) => t.status !== "완료").length} →</button>` : "조회 전"}</dd></div><div><dt>미결정 개발 사항</dt><dd>${visible ? state.decisions.filter((d) => !d.resolved).length : "조회 전"}</dd></div></dl><p>${cloud ? (connected ? "연결됨 · 현재 프로젝트에서 조회한 공용 자료" : "공용 자료 조회 전 · 로그인 후 프로젝트를 확인하세요") : "가상 체험 자료 · 이 브라우저에만 임시저장"} · 위 숫자는 기관의 실무 처리 현황이 아닙니다.</p></section>${collaborationRolesView()}</section>`;
}
