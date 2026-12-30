export const guides: Record<string, string[]> = {
  "교육 및 학습 관련 상담": [
    "최근 수업에 참여하면서 어려웠던 점이 있나요?",
    "어떤 활동이 가장 즐거우셨나요?",
    "수업 내용을 이해하는 데 도움이 필요한 부분이 있나요?",
    "앞으로 배우고 싶은 것이 있나요?",
  ],
  "출석 및 교육 참여": [
    "최근 교육원에 오기 어려웠던 이유가 있나요?",
    "수업 시간이나 요일에 어려움이 있나요?",
    "교통수단 이용에 어려움이 있나요?",
    "교육 참여를 위해 어떤 도움이 필요하신가요?",
  ],
  "진로 및 직업": [
    "해보고 싶은 일이나 활동이 있나요?",
    "일을 알아보거나 연습하는 데 어떤 도움이 필요하신가요?",
  ],
  "일상생활 및 자립": [
    "요즘 일상생활은 어떠신가요?",
    "혼자 하기 어려운 일은 무엇인가요?",
    "추가로 도움받고 싶은 부분이 있나요?",
    "스스로 해보고 싶은 것이 있나요?",
  ],
  "건강 및 안전": [
    "최근 교육 참여에 영향을 주는 건강상의 변화가 있나요?",
    "수업 중 불편하거나 힘든 부분이 있나요?",
    "교육활동 시 추가로 배려해야 하는 부분이 있나요?",
  ],
  "정서 및 심리": [
    "요즘 기분은 어떠신가요?",
    "최근 마음이 힘들었던 일이 있나요?",
    "어떤 상황에서 불편하거나 스트레스를 느끼시나요?",
    "마음이 힘들 때 어떤 도움이 필요하신가요?",
  ],
  대인관계: [
    "다른 학습자들과 지내는 것은 어떠신가요?",
    "함께 활동할 때 즐겁거나 어려운 점이 있나요?",
    "최근 다른 사람과 불편했던 일이 있나요?",
    "어떤 관계를 만들고 싶으신가요?",
  ],
  가족관계: [
    "최근 가족이나 지원인과의 관계에 변화가 있었나요?",
    "생활하면서 도움받는 부분이 달라졌나요?",
    "추가로 필요한 지원이 있나요?",
  ],
  "활동지원 서비스": [
    "요즘 어떤 도움을 받고 있나요?",
    "지원 시간이나 방법에 바꾸고 싶은 점이 있나요?",
  ],
  "복지서비스 및 지역사회 자원": [
    "요즘 이용하는 기관이나 서비스가 있나요?",
    "새로 알아보고 싶은 지원이 있나요?",
  ],
  "행동 및 교육환경 적응": [
    "수업 장소나 활동 중 불편한 점이 있나요?",
    "어떤 안내나 환경이 편안하게 참여하는 데 도움이 되나요?",
  ],
  "고충 및 건의사항": [
    "교육원을 이용하면서 불편했던 점이 있나요?",
    "어떤 점이 달라지면 좋을까요?",
  ],
  "교육 중단 및 재등록": [
    "수업을 쉬거나 다시 참여하려는 이유가 있나요?",
    "다시 참여할 때 필요한 도움이 있나요?",
  ],
  기타: ["오늘 이야기하고 싶은 일이 있나요?", "어떤 지원이 필요하신가요?"],
};
export const methods = [
  "대면상담",
  "전화상담",
  "비대면상담",
  "방문상담",
  "기타",
];
export const types = [
  "정기상담",
  "수시상담",
  "가족 및 지원인 상담",
  "추가 상담",
  "기타",
];
export const participants = [
  "학습자 본인",
  "가족",
  "활동지원사",
  "강사",
  "외부기관 관계자",
  "기타",
];
export const triggers = [
  "학습자 본인의 상담 요청",
  "가족의 상담 요청",
  "활동지원사의 상담 요청",
  "강사의 상담 요청",
  "직원의 관찰에 따른 상담",
  "정기상담",
  "위기상황 발생",
  "기타",
];
export const interventions = [
  "경청 및 정서적 지지",
  "공감 및 감정 표현 지원",
  "교육 관련 정보 제공",
  "학습 및 활동방법 안내",
  "문제해결 과정 지원",
  "의사소통 지원",
  "교육환경 조정",
  "관계 개선을 위한 중재",
  "가족 및 활동지원사와의 협의",
  "복지서비스 정보 제공",
  "외부기관 연계 검토",
  "안전 확보 및 기관 내부 대응",
  "기타",
];
export const outcomes = [
  "학습자의 의견 및 욕구 확인",
  "필요한 정보 제공 완료",
  "상담 과정에서 지원방안 협의",
  "교육 참여 관련 문제 일부 해결",
  "지속적인 관찰 필요",
  "추가 상담 필요",
  "교육환경 조정 필요",
  "가족 및 지원인과 협의 필요",
  "외부 전문기관 연계 검토",
  "현재 결과 확인 어려움",
  "기타",
];
export const followups = [
  "경과 관찰",
  "정기상담 진행",
  "개별 추가상담",
  "보호자 또는 활동지원사 협의",
  "교육 담당자 및 강사 협의",
  "교육프로그램 조정 검토",
  "개인별 학습계획 수정 검토",
  "외부 복지기관 연계",
  "외부 전문상담기관 연계 검토",
  "기타",
];
export const statuses = [
  "임시저장",
  "상담기록 작성 완료",
  "추가 상담 예정",
  "추후 조치 진행 중",
  "추후 조치 완료",
  "상담 종결",
];
export const narratives = {
  reason: "상담 사유",
  voice: "학습자의 주요 호소 내용",
  supporterVoice: "가족·지원인의 진술",
  content: "상담 내용과 확인된 사실",
  observation: "상담자 관찰",
  opinion: "상담자 의견",
  interventionDetails: "구체적인 실시 내용",
  response: "상담 직후 반응 및 확인된 변화",
  plan: "추후 지원 내용",
  checks: "추가 확인사항",
  sensitive: "별도 권한이 필요한 개인사",
};
export const choices = {
  participants,
  topics: Object.keys(guides),
  interventions,
  results: outcomes,
  followups,
};
export const choicesLabels = {
  participants: "상담 참여자",
  topics: "상담 주제",
  interventions: "상담 개입 및 지원",
  results: "상담 결과",
  followups: "추후 조치 유형",
};
export const labels = {
  date: "상담일",
  start: "시작 시간",
  end: "종료 시간",
  type: "상담 유형",
  place: "상담 장소",
  method: "상담 방법",
  trigger: "상담 진행 계기",
  status: "진행 상태",
  needsSupport: "추후 지원 필요 여부",
  needsCounseling: "추가 상담 필요 여부",
  nextDate: "다음 상담 예정일",
  assignedStaff: "추후 조치 담당 직원",
  dueDate: "조치 기한",
  completed: "조치 완료 여부",
  ...choicesLabels,
  ...narratives,
};
export type JournalData = Record<string, string | string[]>;
export const journalToday = () =>
  new Intl.DateTimeFormat("sv-SE", { timeZone: "Asia/Seoul" }).format(
    new Date(),
  );
export function minutes(start: string, end: string) {
  const parse = (value: string) => {
    const [h, m] = value.split(":").map(Number);
    return h * 60 + m;
  };
  const difference = parse(end) - parse(start);
  return Number.isFinite(difference) && difference > 0 ? difference : undefined;
}
