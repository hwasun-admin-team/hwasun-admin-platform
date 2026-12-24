import { workGuides } from "./work-forms-guides";
// Only blank field definitions are bundled. No uploaded records, contract amounts or identifiers.
export type WorkTemplate = {
  id: string; title: string; group: string; description: string; fields: string[];
  columns: string[]; rows: number; notes: string[]; sign: string[]; keywords?: string;
};

export const workTemplates: WorkTemplate[] = [
  {
    id: "leave", title: "연차 사용 신청서", group: "인사·복무",
    description: "연차 종류와 사용 기간, 신청 일수와 잔여 일수를 확인합니다.",
    fields: ["소속","직위","신청자","입사일","연차 구분","신청일","사용 기간","신청 일수","사용 전 잔여 일수","사용 후 잔여 일수"],
    columns: ["사용 월","사용 기간","사용 일수","누계","잔여 일수","비고"], rows: 6,
    notes: ["신청 사유","업무 인계 사항"], sign: ["신청자","확인자"], keywords: "휴가 반차 복무 연가",
  },
  {
    id: "trip", title: "출장결과보고서", group: "인사·복무",
    description: "출장 목적과 수행 결과를 정리하고 여비 증빙 번호를 남깁니다.",
    fields: ["소속","직급·직위","출장자","출장지","출장 기간","보고일"],
    columns: ["일자","교통편","출발지","도착지","운임(원)","증빙 번호"], rows: 4,
    notes: ["출장 목적","출장 내용과 결과","숙박비 및 첨부 자료"], sign: ["보고자","확인자"], keywords: "출장복명 출장보고 복무",
  },
  {
    id: "expense", title: "여비정산신청서", group: "인사·복무",
    description: "일비·식비·숙박비·운임의 청구액과 공제액을 나누어 기록합니다.",
    fields: ["소속","신청자","출장 기간","출장지","출장 목적","신청일"],
    columns: ["항목","기간·구간","청구액(원)","공제액(원)","정산액(원)","증빙 번호"], rows: 6,
    notes: ["공제 사유 및 기타 증빙"], sign: ["신청자","검토자"], keywords: "출장비 교통비 숙박비 운임 정산",
  },
  {
    id: "course", title: "수업운영계획서", group: "교육운영",
    description: "교육 목적과 회차별 강의 계획, 교재와 준비물을 정리합니다.",
    fields: ["프로그램명","강사명","교육 인원","교육 장소","교육 기간","교육 시간"],
    columns: ["회차","수업일","주제","교육 내용","준비물","비고"], rows: 8,
    notes: ["교육 목적","기대 효과"], sign: ["작성자","확인자"], keywords: "강의계획 프로그램 교과 교육과정 과목",
  },
  {
    id: "supplies", title: "교재·교구 신청서", group: "교육운영",
    description: "수업에 필요한 교재와 교구의 수량, 단가와 구입처를 기록합니다.",
    fields: ["신청자","프로그램명","수강 인원","활용 기간","신청일","사용 장소"],
    columns: ["품명","규격","수량","단가(원)","예상금액(원)","구입처"], rows: 8,
    notes: ["활용 목적과 구입 시 유의사항"], sign: ["신청자","검토자"], keywords: "교재교구 물품 구매 지출",
  },
  {
    id: "attendance", title: "수업 출석부", group: "교육운영",
    description: "과목과 회차에 따라 출석·결석과 보강 여부를 확인합니다.",
    fields: ["프로그램명","학기","수업일","담당 강사","수업 시간","강의실"],
    columns: ["연번","교육생","출석 구분","입실","퇴실","비고"], rows: 14,
    notes: ["보강 및 변동 사항"], sign: ["담당 강사","확인자"], keywords: "교육생 출결 학습자",
  },
  {
    id: "lesson", title: "교육일지", group: "교육운영",
    description: "수업 내용과 활동을 기록하고 사진은 증빙 번호로 연결합니다.",
    fields: ["프로그램명","담당 강사","활동 일자","강의실","시작 시각","종료 시각","참여 인원","활동 주제"],
    columns: ["교시","활동 내용","교재·교구","사진 증빙 번호"], rows: 4,
    notes: ["수업 결과","특이사항과 다음 수업 계획"], sign: ["작성자","확인자"], keywords: "강의 수업일지 활동 사진 출강",
  },
  {
    id: "teaching", title: "강사 출강부", group: "강사·회계",
    description: "실제 수업 시각과 인정 시수, 대체 수업 여부를 구분합니다.",
    fields: ["강사명","프로그램명","학기","출강 기간"],
    columns: ["일자","시작","종료","인정 시수","대체 여부","서명"], rows: 12,
    notes: ["휴강·보강 또는 대체 사유"], sign: ["담당 강사","확인자"], keywords: "수업 출근 대체 보강",
  },
  {
    id: "payment", title: "강사비 지급 확인표", group: "강사·회계",
    description: "출강부와 일지를 대조한 뒤 계약 기준의 지급 대상과 증빙을 확인합니다.",
    fields: ["대상 기간","지급 차수","사업명","검토일"],
    columns: ["강사명","과목","인정 시수","계약 단가(원)","지급액(원)","증빙 번호"], rows: 10,
    notes: ["출강부·교육일지 대조 결과 및 차이 사유"], sign: ["작성자","검토자"], keywords: "강의확인서 강사료 지급내역 지출",
  },
  {
    id: "assistant", title: "보조강사 활동표", group: "강사·회계",
    description: "활동 기간과 실제 지원 시간, 담당자의 확인을 남깁니다.",
    fields: ["활동자","담당 강사","활동 기간","프로그램명"],
    columns: ["날짜","시작","종료","지원 내용","서명","비고"], rows: 12,
    notes: ["특이사항"], sign: ["활동자","확인자"], keywords: "보조강사 출강부 활동일지",
  },
  {
    id: "budget", title: "예산 집행 점검표", group: "강사·회계",
    description: "사업·재원별 집행 전후 금액과 잔액을 검토합니다.",
    fields: ["사업 연도","기준일","사업명","담당 부서"],
    columns: ["사업·항목","재원","예산액(원)","기집행(원)","이번 집행(원)","잔액(원)"], rows: 10,
    notes: ["예산 변경 내역과 정산 확인 사항"], sign: ["작성자","검토자"], keywords: "품의 지출 회계 결산 정산 예산편성 장부",
  },
  {
    id: "inventory", title: "비품관리대장", group: "기관운영",
    description: "비품의 관리번호, 규격과 보관 위치를 기록합니다.",
    fields: ["관리 부서","관리 담당","점검일","보관 구역"],
    columns: ["분류번호","관리번호","구입일자","품명","규격·모델명","보관장소","비고"], rows: 12,
    notes: ["이동·수리·폐기 등 변동 사항"], sign: ["관리자","확인자"], keywords: "재물조사 물품관리 재고 자산",
  },
  {
    id: "plan", title: "월중계획표", group: "기관운영",
    description: "이번 달 학사일정과 행사, 준비 마감일을 함께 점검합니다.",
    fields: ["대상 연월","담당 부서","작성일","작성자"],
    columns: ["일자","시간","행사·업무","장소","담당","준비 마감"], rows: 14,
    notes: ["변경 사항"], sign: ["작성자","확인자"], keywords: "학사일정 달력 행사 캘린더 월중계획",
  },
  {
    id: "meals", title: "급간식 관리대장", group: "기관운영",
    description: "날짜별 신청·제공 인원과 수량, 사진 증빙을 기록합니다.",
    fields: ["대상 연월","담당자","제공 장소","제공 업체"],
    columns: ["일자","식단·간식","신청 인원","제공 인원","수량","사진 증빙 번호"], rows: 14,
    notes: ["수량 차이와 특이사항"], sign: ["기록자","확인자"], keywords: "급식 급간식 간식 취식 사진 식단",
  },
  {
    id: "meals-request", title: "급간식 신청 확인표", group: "기관운영",
    description: "요일별 급식과 간식 신청을 확인합니다. 동의는 기관의 승인된 원본으로 받습니다.",
    fields: ["학기","신청일","신청자","이용 기간"],
    columns: ["요일","급식 신청","간식 신청","변경일","비고"], rows: 5,
    notes: ["신청 변경 사항","별도 동의서 확인일 및 보관 번호"], sign: ["신청자","확인자"], keywords: "급간식 신청서 동의서 급식",
  },
  {
    id: "volunteer", title: "자원봉사 활동일지", group: "기관운영",
    description: "안내를 마친 봉사자의 활동 시간과 담당 업무를 기록합니다.",
    fields: ["활동자","담당자","활동 장소","사전 안내일"],
    columns: ["활동일","시작","종료","활동 내용","확인 서명"], rows: 10,
    notes: ["활동 결과와 인계 사항"], sign: ["봉사자","담당자"], keywords: "오리엔테이션 봉사시간 자원봉사자",
  },
  {
    id: "safety", title: "시설 안전 점검표", group: "기관운영",
    description: "강의실 등 시설별 이상 유무와 후속 조치 일정을 확인합니다.",
    fields: ["점검일","점검자","시설·구역","다음 점검일"],
    columns: ["점검 항목","결과","조치 내용","담당","조치 기한","완료일"], rows: 10,
    notes: ["미해결 사항과 재점검 계획"], sign: ["점검자","확인자"], keywords: "안전 시설관리 유지보수",
  },
  {
    id: "monitoring", title: "수업 모니터링 기록지", group: "평가·문서",
    description: "관찰한 내용과 개선 요청을 구분해 다음 수업에 반영합니다.",
    fields: ["프로그램명","관찰일","담당 강사","관찰자","시간","장소"],
    columns: ["관찰 항목","관찰 결과","근거","개선 제안"], rows: 6,
    notes: ["종합 의견","다음 확인 일정"], sign: ["관찰자","확인자"], keywords: "평가 결과지 중간점검",
  },
  {
    id: "survey", title: "수업 만족도 조사표", group: "평가·문서",
    description: "성명 없이 수업에 대한 의견과 개선점을 받습니다.",
    fields: ["프로그램명","학기","조사일","회차"],
    columns: ["조사 항목","만족","보통","아쉬움","의견"], rows: 6,
    notes: ["도움이 된 점","개선했으면 하는 점"], sign: ["수합일","수합 담당"], keywords: "설문지 만족도 조사지 수업평가",
  },
  {
    id: "evidence", title: "증빙자료 목록표", group: "평가·문서",
    description: "기안·지출·보고에 필요한 자료의 누락과 보관 위치를 확인합니다.",
    fields: ["관련 업무","대상 기간","담당 부서","작성일"],
    columns: ["번호","자료명","기준일","보관 위치","확인 상태","보완 기한"], rows: 12,
    notes: ["누락 자료와 보완 계획"], sign: ["작성자","검토자"], keywords: "전자결재 결재 정산 첨부 평가증빙 제출 목록 인계 자료",
  },
  {
    id: "official", title: "공문 수발 대장", group: "평가·문서",
    description: "접수·발신한 문서와 담당자, 회신 기한을 추적합니다.",
    fields: ["대상 연도","관리 부서","기준일","담당자"],
    columns: ["구분","문서번호","수발일","기관","제목","회신 기한","담당"], rows: 12,
    notes: ["연계한 기안과 회신 문서 번호"], sign: ["기록자","확인자"], keywords: "공문수발 발신 수신 내부결재 문서기록",
  },
];

// Reuse the same safety and correspondence registers across both sources.
for (const guide of workGuides) {
  const base = workTemplates.find(t => t.id === guide.id);
  if (base) {
    base.keywords += " " + guide.title;
    base.notes = guide.id === "official" ? ["회신 문서 번호 · 전달 결과와 시각"] : ["재점검 결과와 근거"];
    continue;
  }
  const fields = guide.reference.split(" · ");
  if (fields.length % 2) fields.push("작성일");
  else fields.push("작성일","담당 부서");
  workTemplates.push({
    id:guide.id, title:guide.title,
    group:guide.screen.startsWith("FIN") || guide.screen === "HR-03" ? "강사·회계" :
      guide.screen.startsWith("OPS") ? "기관운영" : "평가·문서",
    description:"확인 자료 · " + guide.source,
    fields, columns:guide.columns, rows:10, notes:["확인 결과 및 보완 사항"],
    sign:["작성자","검토자"], keywords:guide.checks.join(" ")
  });
}
