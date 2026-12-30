export const goalResults = [
  "목표 달성",
  "부분 달성",
  "현재 상태 유지",
  "지속 지원 필요",
  "목표 및 지원 조정 필요",
  "평가 어려움",
] as const;

export type GoalResult = (typeof goalResults)[number];
export type EvaluationGoal = {
  id: string;
  area: string;
  title: string;
  support: string;
};

export const evaluationTypes = [
  "중간평가",
  "학기 종료 평가",
  "수시평가",
  "교육 종결 평가",
  "재등록 평가",
];
export const changes = [
  "교육원에 꾸준히 참여함",
  "규칙적인 생활을 유지함",
  "일상생활 관리에 변화가 있음",
  "자신의 의사를 표현함",
  "필요한 도움을 요청함",
  "다른 학습자와 관계를 형성함",
  "새로운 활동에 참여함",
  "학습능력이 향상됨",
  "좋아하는 활동을 발견함",
  "자신감 및 성취감을 경험함",
  "정서적으로 안정적인 생활을 유지함",
  "지역사회 활동에 참여함",
  "기존 능력과 생활 상태를 유지함",
  "기타",
];
export const satisfaction = [
  "매우 즐거웠어요.",
  "즐거웠어요.",
  "보통이에요.",
  "조금 힘들었어요.",
  "많이 힘들었어요.",
  "잘 모르겠어요.",
];
export const difficulties = [
  "수업 내용",
  "수업 시간",
  "이동 및 교통",
  "건강 및 체력",
  "다른 학습자와의 관계",
  "교육환경",
  "특별히 어려운 점 없음",
  "기타",
];
export const intentions = [
  "계속 다니고 싶어요.",
  "다른 수업을 듣고 싶어요.",
  "조금 쉬고 싶어요.",
  "아직 결정하지 못했어요.",
  "교육 참여를 종료하고 싶어요.",
];
export const plans = [
  "기존 교육지원 목표 유지",
  "새로운 목표 추가",
  "기존 목표 수정",
  "교육 지원방법 유지",
  "교육 지원방법 조정",
  "수강프로그램 조정 검토",
  "정기적인 상담 지속",
  "추가 행동관찰",
  "가족 및 활동지원사와 협의",
  "외부기관 연계 검토",
  "교육 참여 종료",
  "기타",
];
export const followReasons = [
  "장기결석",
  "교육 참여 중단",
  "건강 또는 생활환경 변화",
  "추가 상담 필요",
  "교육프로그램 변경 필요",
  "외부기관 연계 필요",
  "교육 종료 후 후속 확인 필요",
  "학습자 본인의 지원 요청",
  "기타",
];
export const followMethods = [
  "전화",
  "대면상담",
  "문자",
  "가족 및 지원인과의 협의",
  "외부기관 연계",
  "교육 재참여 안내",
  "기타",
];
export const followStates = [
  "사후관리 예정",
  "진행 중",
  "추가 확인 필요",
  "기관 연계 진행 중",
  "교육 재참여 예정",
  "지원 완료",
  "사후관리 종결",
];
export const lifecycleKinds = ["교육 종료", "교육 일시 중단", "재등록"];
export const evidenceTypes = [
  "학습자 본인의 의견",
  "담당 강사의 의견",
  "교육활동 결과물",
  "가족 및 지원인의 의견",
  "기타",
];
export const fields: Record<string, string> = {
  date: "기록일",
  year: "평가 연도",
  semester: "평가 학기",
  from: "평가 기간 시작",
  to: "평가 기간 종료",
  type: "평가 유형",
  changes: "긍정적인 변화",
  positive: "긍정적인 변화 추가 기록",
  respondent: "응답자",
  enjoyment: "이번 학기 교육원 생활은 어떠셨나요?",
  favorite: "가장 즐거웠던 활동",
  difficulty: "교육원에서 어려웠던 점",
  selfChange: "이전보다 달라졌다고 느끼는 부분",
  intention: "다음 학기 참여 의사",
  additional: "교육원에서 더 도와주었으면 하는 점",
  overall: "이번 학기의 주요 변화 및 유지된 부분",
  barriers: "교육 참여 과정에서 확인된 어려움",
  effective: "효과적이었던 교육 지원방법",
  direction: "다음 학기에 필요한 지원 방향",
  plans: "향후 지원계획",
  needsFollow: "사후관리 필요 여부",
  evidenceTypes: "근거 유형",
  evidenceNote: "추가 근거 메모",
  applyStatus: "반영한 학적 상태",
  reasons: "사후관리 대상 사유",
  reason: "사유",
  support: "학습자가 필요로 하는 지원",
  progress: "진행 내용",
  next: "다음 연락 및 상담 예정일",
  followState: "사후관리 진행 상태",
  closed: "종결 여부",
  methods: "사후관리 방법",
  voice: "학습자 본인의 의견",
  future: "향후 이용 희망 여부",
  referral: "외부기관 연계 여부",
  courseReview: "담당 과목에서 확인한 변화",
  staffSupport: "제공한 수업 지원",
  evaluationNote: "수업 평가 근거",
  teachingDirection: "향후 수업 지원 방향",
};
export const today = () =>
  new Intl.DateTimeFormat("sv-SE", { timeZone: "Asia/Seoul" }).format(
    new Date(),
  );
