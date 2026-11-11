export type FoundationBundleId = "programs" | "learners" | "attendance" | "contracts" | "payments" | "settlement" | "operations";

export interface FoundationBundle {
  id: FoundationBundleId;
  title: string;
  summary: string;
  documents: string[];
  fields: string[];
  pages: { page: string; label: string }[];
  sensitivity: "internal" | "restricted";
  accessNote: string;
  completionCondition: string;
}

/** Input/evidence requirements, not operational records or authority assignments. */
export const foundationBundles: readonly FoundationBundle[] = [
  {
    id: "programs", title: "프로그램 기준", summary: "학기·개설 프로그램과 학사일정의 기준을 먼저 맞춥니다.",
    documents: ["2학기 운영계획", "개설 프로그램 원본 목록", "최신 시간표·분반표", "승인된 학사일정"],
    fields: ["원본 프로그램 ID", "학년도·학기", "명칭·분류 원문", "요일 또는 지정 날짜", "시작·종료 시간", "장소 원문", "활성 설정", "정원·적용 근거"],
    pages: [{ page: "교육과정", label: "교육과정" }, { page: "시간표", label: "시간표" }, { page: "학사일정", label: "학사일정" }, { page: "월간 계획표", label: "월간 계획표" }],
    sensitivity: "internal", accessNote: "비개인 프로그램 목록을 기준으로 합니다. 강사명·교육생 명부가 포함된 원본은 별도의 제한 자료로 확인합니다.",
    completionCondition: "원본 ID·학기·요일/날짜·시간과 내부 개설을 대조하고 학기 기간·정원·근거 문서의 누락을 확인합니다.",
  },
  {
    id: "learners", title: "교육생 운영", summary: "교육생의 배정 기간과 대기·반 변경 이력을 연결합니다.",
    documents: ["보호된 교육생 기준명부", "배정·대기표", "중도 참여·반 변경 근거", "필요한 동의서"],
    fields: ["기관 내 교육생 ID", "내부 개설 ID", "배정 상태", "참여 시작·종료일", "이전 배정과 변경 사유", "정원·시간 충돌 검토", "확인자·근거 문서"],
    pages: [{ page: "교육생", label: "교육생" }, { page: "수강배정", label: "수강배정" }],
    sensitivity: "restricted", accessNote: "명부와 동의 원문은 제한 자료입니다. 현재 프로젝트 공동 보관함에 넣는 것만으로 담당자별 제한 권한이 생기지 않습니다.",
    completionCondition: "유효 배정 기간·담당 범위·정원과 변경 근거를 확인합니다. 참여 전 회차에 결석을 생성하지 않습니다.",
  },
  {
    id: "attendance", title: "출결과 이수 기준", summary: "실제 회차와 유효 배정에 출결·정정 근거를 연결합니다.",
    documents: ["출석부 양식", "출결·인정시간 기준", "휴강·보강 대장", "이수 기준과 결과 양식"],
    fields: ["실제 회차 ID", "유효 배정 ID", "입력 상태·출결 상태", "인정시간과 근거", "휴강·보강 대체 관계", "확인자·정정 사유", "이수 정책 버전·적용 기간"],
    pages: [{ page: "출결", label: "출결" }, { page: "교육일지 작업실", label: "교육일지 작업실" }],
    sensitivity: "restricted", accessNote: "교육생별 출결·지원 내용은 담당 범위를 확인해야 합니다. 미입력은 결석이나 0시간이 아닙니다.",
    completionCondition: "출결 코드·인정 기준과 정정 절차를 확인합니다. 함께배움 일지·보상 수령을 행정 출석으로 자동 확정하지 않습니다.",
  },
  {
    id: "contracts", title: "강사와 계약", summary: "실제 강사·기간·역할과 계약 원본·적용 기준을 연결합니다.",
    documents: ["계약·위촉 양식", "강의 범위·담당 근거", "강사료 지급 지침", "서명·승인 계약본"],
    fields: ["기관 내 강사 ID", "계약 ID·버전", "역할과 강의 범위", "계약 시작·종료일", "지급 단위·단가 기준 버전", "필요 서류 상태", "서명본·승인본 참조"],
    pages: [{ page: "강사·계약", label: "강사·계약" }],
    sensitivity: "restricted", accessNote: "계약·서명·계좌·세무 원문은 제한 자료입니다. 계좌나 주민등록번호를 준비 메모에 입력하지 않습니다.",
    completionCondition: "실제 계약과 현행 지급 지침을 확인한 뒤 기간·역할·기준을 확정합니다. 예시 지급 구간을 기관 규정으로 승계하지 않습니다.",
  },
  {
    id: "payments", title: "강의실적과 지급", summary: "실제 강의 확인에서 산정·승인·지급 결과까지 근거를 잇습니다.",
    documents: ["강의일지·출강 확인서", "대강·공동 강의 근거", "청구·산정·결재 양식", "지급 증빙·대사 자료"],
    fields: ["회차 ID·실제 강사 ID", "계약·배정 ID", "승인 실적과 인정 단위", "단가·공제 정책 버전", "사업·재원·예산 항목", "산정·승인 상태", "지급시도 ID·결과·증빙"],
    pages: [{ page: "출강·대체", label: "출강·대체" }, { page: "강사비", label: "강사비" }, { page: "품의·지출", label: "품의·지출" }],
    sensitivity: "restricted", accessNote: "강사별 실적·산정·지급 증빙은 제한 회계 자료입니다. 지급 승인과 실제 이체 완료는 별도로 확인합니다.",
    completionCondition: "승인 실적·적용 계약·예산과 지급 결과를 대조합니다. 시간표의 길이를 유급 시수로 환산하거나 미확인 지급을 재요청하지 않습니다.",
  },
  {
    id: "settlement", title: "사업·이수와 정산", summary: "정책 버전·분자·분모와 학기 결과·재원 증빙을 맞춥니다.",
    documents: ["사업계획·예산 항목", "기관 승인 이수 기준", "학기 결과·마감 양식", "결과보고·정산 양식"],
    fields: ["사업·재원·예산 ID", "배정·개설 ID", "정책 버전·집계 기준일", "분자·분모·적용 단위", "미입력·중도 변경 포함 기준", "잠정·최종·판정 보류", "확정자·마감 출력본"],
    pages: [{ page: "교육실적", label: "교육실적·이수" }, { page: "정산·보고", label: "정산·보고" }, { page: "제출보고서", label: "제출보고서" }],
    sensitivity: "restricted", accessNote: "개인별 이수와 지급 근거는 제한 자료입니다. 대외 집계도 승인된 기간·포함 범위와 개인정보 제외를 확인합니다.",
    completionCondition: "승인된 정책과 기준일을 고정하고 입력 근거로 역추적합니다. 기준 미확정은 판정 보류, 분모 0은 해당 없음으로 유지합니다.",
  },
  {
    id: "operations", title: "운영 지원", summary: "물품·급식·출장·시설 등 기존 양식을 같은 업무 근거에 연결합니다.",
    documents: ["비품·교구 관리대장", "급식 신청·제공 양식", "출장·여비·결과보고 양식", "시설·안전·외부활동 양식"],
    fields: ["사업·프로그램·회차 ID", "요청·승인·실제 처리 상태", "품목·수량·입고·배부·반납", "제공일·실제 식수", "출장·활동 기간과 결과", "담당자·근거 문서", "접근·보존 기준"],
    pages: [{ page: "구매·물품", label: "구매·물품" }, { page: "급간식", label: "급간식" }, { page: "출장·복무", label: "출장·여비" }, { page: "시설·안전", label: "시설·안전" }, { page: "월중계획·행사", label: "월중계획·행사" }],
    sensitivity: "restricted", accessNote: "개인별 배부·급식·출장·안전 지원 원문이 포함될 수 있습니다. 내용을 확인한 뒤 필요한 담당자에게만 연결합니다.",
    completionCondition: "핵심 프로그램·회차·사업과 연결 범위와 책임자를 정합니다. 요청이나 계획만으로 입고·제공·배부·정산 완료를 표시하지 않습니다.",
  },
];

export const foundationDocumentFields: readonly string[] = ["자료 종류", "제목", "원본 위치 참조", "발행·개정일", "적용 기간", "확인 상태·확인자", "접근 범위", "연결 프로그램·업무 ID"];

export function foundationBundleById(id: string): FoundationBundle | undefined {
  return foundationBundles.find(bundle => bundle.id === id);
}

export function foundationBundleForPage(page: string): FoundationBundle | undefined {
  // A shared editor is used by several bundles and is not evidence of one bundle's scope.
  if (page === "교육일지 작업실" || page === "공동 교육일지 DEV") return undefined;
  return foundationBundles.find(bundle => bundle.pages.some(destination => destination.page === page));
}
