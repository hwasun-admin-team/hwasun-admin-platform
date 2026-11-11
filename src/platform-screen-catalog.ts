// User-provided design metadata only. No operational records or authority grants live here.
export type PlatformStatus = "available" | "local" | "planned" | "guide" | "practice";
export type PlatformScreen = {
  id: string; menu: string; title: string; purpose: string; route: string;
  phase: string; page: string; status: PlatformStatus; menuTitle?: string;
};
export type PlatformMenu = { key: string; label: string; section: string };
export const platformMenus: readonly PlatformMenu[] = [
  {
    "key": "dashboard",
    "label": "대시보드",
    "section": "work"
  },
  {
    "key": "approval",
    "label": "전자결재",
    "section": "work"
  },
  {
    "key": "education",
    "label": "교육운영",
    "section": "work"
  },
  {
    "key": "finance",
    "label": "예산·회계",
    "section": "work"
  },
  {
    "key": "hr",
    "label": "인사·강사",
    "section": "work"
  },
  {
    "key": "operations",
    "label": "기관운영",
    "section": "work"
  },
  {
    "key": "documents",
    "label": "문서·자료",
    "section": "work"
  },
  {
    "key": "evaluation",
    "label": "평가·성과",
    "section": "work"
  },
  {
    "key": "development",
    "label": "개발·개선",
    "section": "collab"
  },
  {
    "key": "settings",
    "label": "설정",
    "section": "system"
  },
  {
    "key": "personal",
    "label": "개인 계정",
    "section": "personal"
  },
  {
    "key": "auth",
    "label": "로그인·접근 신청",
    "section": "system"
  }
];
export const platformScreens: readonly PlatformScreen[] = [
  {
    "id": "AUTH-01",
    "menu": "auth",
    "title": "로그인",
    "purpose": "개인별 인증과 기관 소속·활성 권한을 확인한 뒤 역할에 맞는 첫 화면으로 이동한다.",
    "route": "?view=account",
    "phase": "P0",
    "page": "내 계정",
    "status": "available"
  },
  {
    "id": "DASH-01",
    "menu": "dashboard",
    "title": "원장 대시보드",
    "purpose": "기관 전체의 결재·마감·교육 운영·예산 위험을 한 화면에서 판단한다.",
    "route": "?view=dashboard-director",
    "phase": "P0",
    "page": "원장 대시보드",
    "status": "planned"
  },
  {
    "id": "DASH-02",
    "menu": "dashboard",
    "title": "직원 대시보드",
    "purpose": "담당자별 오늘의 처리 업무와 수업·문서·마감의 우선순위를 제공한다.",
    "route": "?view=dashboard-staff",
    "phase": "P0",
    "page": "직원 대시보드",
    "status": "planned"
  },
  {
    "id": "DASH-03",
    "menu": "dashboard",
    "title": "외부강사 대시보드",
    "purpose": "오늘 담당 수업에서 출결 확인과 교육일지 제출까지 빠르게 처리한다.",
    "route": "?view=dashboard-instructor",
    "phase": "P0",
    "page": "외부강사 대시보드",
    "status": "planned"
  },
  {
    "id": "APR-01",
    "menu": "approval",
    "title": "기안하기",
    "purpose": "업무에서 생성한 문서 또는 실제 양식 파일을 결재 가능한 문서로 작성한다.",
    "route": "?view=approvals-compose",
    "phase": "P1",
    "page": "기안하기",
    "status": "planned"
  },
  {
    "id": "APR-02",
    "menu": "approval",
    "title": "결재할 문서",
    "purpose": "현재 나의 결재 순서인 문서를 근거와 수정 이력까지 확인하고 판단한다.",
    "route": "?view=approvals-inbox",
    "phase": "P1",
    "page": "결재할 문서",
    "status": "planned"
  },
  {
    "id": "APR-03",
    "menu": "approval",
    "title": "진행·반려",
    "purpose": "내가 올린 문서의 진행과 보완을 추적하고 회수·재상신을 관리한다.",
    "route": "?view=approvals-tracking",
    "phase": "P1",
    "page": "진행·반려",
    "status": "planned"
  },
  {
    "id": "APR-04",
    "menu": "approval",
    "title": "완료문서",
    "purpose": "승인·종결된 문서와 후속 시행 여부를 증빙 가능한 형태로 보관한다.",
    "route": "?view=approvals-archive",
    "phase": "P1",
    "page": "완료문서",
    "status": "planned"
  },
  {
    "id": "EDU-01",
    "menu": "education",
    "title": "학사일정·시간표",
    "purpose": "학기·회차·강의실·강사 일정과 휴강·보강을 공통 일정으로 관리한다.",
    "route": "?view=education-calendar",
    "phase": "P1",
    "page": "시간표",
    "status": "local"
  },
  {
    "id": "EDU-02",
    "menu": "education",
    "title": "교육생",
    "purpose": "교육생 기본정보와 학기별 등록·대기·상태를 중복 없이 관리한다.",
    "route": "?view=education-students",
    "phase": "P1",
    "page": "교육생",
    "status": "planned"
  },
  {
    "id": "EDU-03",
    "menu": "education",
    "title": "교육과정",
    "purpose": "학기별 프로그램과 운영계획·회차 계획·교육영역을 관리한다.",
    "route": "?view=education-programs",
    "phase": "P1",
    "page": "교육과정",
    "status": "local"
  },
  {
    "id": "EDU-04",
    "menu": "education",
    "title": "수강배정",
    "purpose": "교육생을 프로그램에 배정하고 적용일·정원·변경 이력을 관리한다.",
    "route": "?view=education-enrollments",
    "phase": "P1",
    "page": "수강배정",
    "status": "planned"
  },
  {
    "id": "EDU-05",
    "menu": "education",
    "title": "출결",
    "purpose": "동일 수업회차를 기준으로 출석과 기관 체류시간을 구분하여 기록·확정한다.",
    "route": "?view=education-attendance",
    "phase": "P1",
    "page": "출결",
    "status": "planned"
  },
  {
    "id": "EDU-06",
    "menu": "education",
    "title": "교육일지",
    "purpose": "실제 업로드 문서를 보관·편집하며 수업 메타데이터와 결재를 연결한다.",
    "route": "?view=education-journal",
    "phase": "P1",
    "page": "교육일지 작업실",
    "status": "available"
  },
  {
    "id": "EDU-07",
    "menu": "education",
    "title": "상담·지원",
    "purpose": "교육 지원에 필요한 상담·관찰과 후속 조치를 접근 범위에 맞게 관리한다.",
    "route": "?view=education-support",
    "phase": "P2",
    "page": "상담·지원",
    "status": "planned"
  },
  {
    "id": "FIN-01",
    "menu": "finance",
    "title": "예산현황",
    "purpose": "재원·사업별 예산, 실제 집행, 확정 지출예정과 연말 예상잔액을 구분한다.",
    "route": "?view=finance-overview",
    "phase": "P1",
    "page": "예산현황",
    "status": "planned"
  },
  {
    "id": "FIN-02",
    "menu": "finance",
    "title": "예산편성·변경",
    "purpose": "예산 항목과 재원 배분·변경 승인·적용일을 관리한다.",
    "route": "?view=finance-budgets",
    "phase": "P1",
    "page": "예산편성·변경",
    "status": "planned"
  },
  {
    "id": "FIN-03",
    "menu": "finance",
    "title": "품의·지출",
    "purpose": "지출예정부터 결재·실제 지출·취소까지 연결하되 단계별 금액을 구분한다.",
    "route": "?view=finance-expenditure",
    "phase": "P1",
    "page": "품의·지출",
    "status": "planned"
  },
  {
    "id": "FIN-04",
    "menu": "finance",
    "title": "증빙·장부",
    "purpose": "회계 원장과 증빙 파일의 누락·중복·대사 결과를 관리한다.",
    "route": "?view=finance-ledger",
    "phase": "P1",
    "page": "증빙·장부",
    "status": "planned"
  },
  {
    "id": "FIN-05",
    "menu": "finance",
    "title": "강사비",
    "purpose": "확정 출강·계약 단가·적용 기준으로 강사비를 산출하고 지급 기록을 연결한다.",
    "route": "?view=finance-instructor-pay",
    "phase": "P2",
    "page": "강사비",
    "status": "planned"
  },
  {
    "id": "FIN-06",
    "menu": "finance",
    "title": "정산·보고",
    "purpose": "재원별 실제 집행과 증빙을 마감하여 제출용 정산자료를 만든다.",
    "route": "?view=finance-settlement",
    "phase": "P3",
    "page": "정산·보고",
    "status": "planned"
  },
  {
    "id": "HR-01",
    "menu": "hr",
    "title": "직원·업무분장",
    "purpose": "직책·담당업무·공동담당·대리기간을 이력과 함께 관리한다.",
    "route": "?view=people-staff",
    "phase": "P2",
    "page": "직원·업무분장",
    "status": "planned"
  },
  {
    "id": "HR-02",
    "menu": "hr",
    "title": "강사·계약",
    "purpose": "강사 기본정보·자격·계약·동의·필수서류를 기간별로 관리한다.",
    "route": "?view=people-instructors",
    "phase": "P1",
    "page": "강사·계약",
    "status": "planned"
  },
  {
    "id": "HR-03",
    "menu": "hr",
    "title": "출강·대체",
    "purpose": "실제 실시한 회차·담당 강사·대체 기록을 보수 근거로 확정한다.",
    "route": "?view=people-teaching",
    "phase": "P2",
    "page": "출강·대체",
    "status": "planned"
  },
  {
    "id": "HR-04",
    "menu": "hr",
    "title": "연차·복무",
    "purpose": "직원별 복무 신청·승인과 기관 규칙에 따른 발생·사용 기록을 관리한다.",
    "route": "?view=people-leave",
    "phase": "P2",
    "page": "연차·복무",
    "status": "planned"
  },
  {
    "id": "HR-05",
    "menu": "hr",
    "title": "출장·여비",
    "purpose": "출장 신청·결과보고·여비 산정·실제 지급을 분리하여 연결한다.",
    "route": "?view=travel",
    "phase": "P2",
    "page": "출장·복무",
    "status": "guide"
  },
  {
    "id": "OPS-01",
    "menu": "operations",
    "title": "월중계획·행사",
    "purpose": "기관 월중계획과 행사 준비·담당·예산·결과를 묶는다.",
    "route": "?view=operations-plans",
    "phase": "P2",
    "page": "월중계획·행사",
    "status": "planned"
  },
  {
    "id": "OPS-02",
    "menu": "operations",
    "title": "급간식",
    "purpose": "계약·급식 제공일·실제 제공 인원·단가·정산을 연결한다.",
    "route": "?view=operations-meals",
    "phase": "P2",
    "page": "급간식",
    "status": "planned"
  },
  {
    "id": "OPS-03",
    "menu": "operations",
    "title": "구매·물품",
    "purpose": "구매요청부터 검수·입고·배부·반납·폐기까지 추적한다.",
    "route": "?view=operations-inventory",
    "phase": "P2",
    "page": "구매·물품",
    "status": "planned"
  },
  {
    "id": "OPS-04",
    "menu": "operations",
    "title": "시설·안전",
    "purpose": "시설 점검·수리와 안전 사건의 후속 조치를 기록한다.",
    "route": "?view=operations-safety",
    "phase": "P2",
    "page": "시설·안전",
    "status": "planned"
  },
  {
    "id": "OPS-05",
    "menu": "operations",
    "title": "자원봉사",
    "purpose": "자원봉사 등록·배치·활동 시간·확인 자료를 관리한다.",
    "route": "?view=operations-volunteers",
    "phase": "P3",
    "page": "자원봉사",
    "status": "planned"
  },
  {
    "id": "DOC-01",
    "menu": "documents",
    "title": "문서양식",
    "purpose": "업무별 양식의 등록·검토·게시·사용을 분리한다.",
    "route": "?view=documents-templates",
    "phase": "P1",
    "page": "문서양식",
    "status": "planned"
  },
  {
    "id": "DOC-02",
    "menu": "documents",
    "title": "공문수발",
    "purpose": "공문의 접수·배부·회신기한·발신 준비·실제 발송 기록을 관리한다.",
    "route": "?view=documents-correspondence",
    "phase": "P2",
    "page": "공문수발",
    "status": "planned"
  },
  {
    "id": "DOC-03",
    "menu": "documents",
    "title": "공유자료",
    "purpose": "업무 자료를 권한이 있는 폴더·파일·연결문서 단위로 공유한다.",
    "route": "?view=documents-library",
    "phase": "P1",
    "page": "공유자료",
    "status": "planned"
  },
  {
    "id": "DOC-04",
    "menu": "documents",
    "title": "문서기록",
    "purpose": "원본·개정·승인본·관련 업무·보존 이력을 한 기록으로 추적한다.",
    "route": "?view=documents-records",
    "phase": "P2",
    "page": "문서기록",
    "status": "planned"
  },
  {
    "id": "EVAL-01",
    "menu": "evaluation",
    "title": "교육실적",
    "purpose": "등록·수강·출결·회차의 확정 자료로 교육 실적을 산출한다.",
    "route": "?view=evaluation-performance",
    "phase": "P3",
    "page": "교육실적",
    "status": "planned"
  },
  {
    "id": "EVAL-02",
    "menu": "evaluation",
    "title": "만족도·모니터링",
    "purpose": "기존 설문·관찰 자료를 받아 응답과 개선과제를 연결한다.",
    "route": "?view=evaluation-feedback",
    "phase": "P3",
    "page": "만족도·모니터링",
    "status": "planned"
  },
  {
    "id": "EVAL-03",
    "menu": "evaluation",
    "title": "평가증빙",
    "purpose": "평가지표별 요구자료와 유효한 승인 문서·실적을 연결한다.",
    "route": "?view=evaluation-evidence",
    "phase": "P3",
    "page": "평가증빙",
    "status": "planned"
  },
  {
    "id": "EVAL-04",
    "menu": "evaluation",
    "title": "제출보고서",
    "purpose": "교육·운영 실적을 기관별 양식의 제출본으로 묶어 이력을 남긴다.",
    "route": "?view=evaluation-reports",
    "phase": "P3",
    "page": "제출보고서",
    "status": "planned"
  },
  {
    "id": "DEV-01",
    "menu": "development",
    "title": "로드맵",
    "purpose": "공동개발 과제의 목표·하위프로젝트·담당·기간·검증상태를 공유한다.",
    "route": "?view=roadmap",
    "phase": "P0",
    "page": "로드맵",
    "status": "available"
  },
  {
    "id": "DEV-02",
    "menu": "development",
    "title": "담당업무",
    "purpose": "공동개발 작업의 배정·수락·진행·검토를 조율한다.",
    "route": "?view=tasks",
    "phase": "P0",
    "page": "작업 보드",
    "status": "available"
  },
  {
    "id": "DEV-03",
    "menu": "development",
    "title": "제안·오류",
    "purpose": "화면·버전·재현 절차를 붙여 개선 제안과 오류를 처리한다.",
    "route": "?view=feedback",
    "phase": "P0",
    "page": "제안·검수",
    "status": "available"
  },
  {
    "id": "DEV-04",
    "menu": "development",
    "title": "인수인계·변경이력",
    "purpose": "프로젝트별 시작 안내·설계 결정·검사·게시 사실을 다음 개발자에게 전달한다.",
    "route": "?view=handoff",
    "phase": "P0",
    "page": "인수인계·변경이력",
    "status": "planned"
  },
  {
    "id": "SET-01",
    "menu": "settings",
    "title": "기관·기준정보",
    "purpose": "기관·학기·사업·분류·단위 등 공통 기준을 유효기간과 함께 관리한다.",
    "route": "?view=settings-basics",
    "phase": "P0",
    "page": "기관·기준정보",
    "status": "planned"
  },
  {
    "id": "SET-02",
    "menu": "settings",
    "title": "사용자·권한",
    "purpose": "기관 소속과 역할·업무 범위·위임·계정 종료를 통제한다.",
    "route": "?view=settings-access",
    "phase": "P0",
    "page": "프로젝트 권한 안내",
    "status": "available"
  },
  {
    "id": "SET-03",
    "menu": "settings",
    "title": "결재·문서정책",
    "purpose": "문서 유형별 결재 경로·금액 기준·보존·정정 정책을 설정한다.",
    "route": "?view=settings-policies",
    "phase": "P1",
    "page": "결재·문서정책",
    "status": "planned"
  },
  {
    "id": "SET-04",
    "menu": "settings",
    "title": "감사·복구",
    "purpose": "권한·문서·회계 변경 이력과 백업·복구 검증 기록을 관리한다.",
    "route": "?view=settings-audit",
    "phase": "P3",
    "page": "감사·복구",
    "status": "planned"
  },
  {
    "id": "MY-01",
    "menu": "personal",
    "title": "내정보",
    "purpose": "본인 기본정보·소속·권한·계약상태와 개인 설정을 확인한다.",
    "route": "?view=profile",
    "phase": "P0",
    "page": "내 계정",
    "status": "available"
  },
  {
    "id": "MY-02",
    "menu": "personal",
    "title": "알림",
    "purpose": "자신에게 필요한 결재·마감·보완·일정 변경을 모아 처리 화면으로 안내한다.",
    "route": "?view=notifications",
    "phase": "P0",
    "page": "알림",
    "status": "planned"
  },
  {
    "id": "MY-03",
    "menu": "personal",
    "title": "도움말",
    "purpose": "역할별 사용 안내·문서형식 지원·문의·업무 용어를 제공한다.",
    "route": "?view=help",
    "phase": "P0",
    "page": "도움말",
    "status": "planned"
  }
];

// Preserve current canonical page labels; the router can add these new aliases.
export const platformRoutes: Record<string, string> = Object.fromEntries(
  platformScreens.map(screen => [screen.route.slice("?view=".length), screen.page]),
);
export const platformScreenById = (id: string) => platformScreens.find(screen => screen.id === id);
