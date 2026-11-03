export const stages = ["계획", "개발", "검토", "완료"] as const;
export type Area = {
  id: string;
  name: string;
  owner: string;
  guide: string;
  status: string;
  result: string;
  next: string;
  blocked: string;
  version: string;
  feedback: { id: string; version: string; body: string }[];
  decisions: { request: string; answer: string }[];
};
export const areaSeed = (): Area[] => [
  {
    id: "AREA-1",
    name: "전자결재",
    owner: "가상 담당자 A",
    guide:
      "지출품의·교육일지 작성→제출→승인/반려. 금전 결제 제외. 가상자료만 사용.",
    status: "검토",
    result: "작성·반려·재제출과 A4 예시를 검토할 준비",
    next: "원장과 결재 순서·필수 항목 합의",
    blocked: "실제 결재선 결정 필요",
    version: "모의 v1",
    feedback: [],
    decisions: [
      { request: "반려 후 수정하면 다시 제출하도록 할까요?", answer: "" },
    ],
  },
  {
    id: "AREA-2",
    name: "교육 기록",
    owner: "미배정 (가상)",
    guide: "교육일지 양식·사진 동의·A4 출력 설계. 실제 개인정보 수집 금지.",
    status: "계획",
    result: "양식 요구사항 정리 예정",
    next: "가상 담당자 배정과 범위 합의",
    blocked: "사진 보관 기준 미정",
    version: "미리보기 없음",
    feedback: [],
    decisions: [],
  },
  {
    id: "AREA-3",
    name: "물품 관리",
    owner: "가상 담당자 B",
    guide: "입고·배부·반납·소모품 흐름 설계. 결제 제외.",
    status: "계획",
    result: "바코드 업무 범위 초안",
    next: "입출고 항목 합의",
    blocked: "",
    version: "미리보기 없음",
    feedback: [],
    decisions: [],
  },
];
export function updateArea(area: Area, values: Partial<Area>): Area {
  const next = { ...area, ...values };
  if (
    ![next.owner, next.guide, next.result, next.next, next.version].every(
      (v) => v.trim() && v.length <= 1000,
    ) ||
    next.blocked.length > 1000 ||
    !stages.includes(next.status as (typeof stages)[number])
  )
    throw new Error("필수 항목과 입력 길이(1,000자 이내)를 확인하세요.");
  return next;
}
export function addAreaFeedback(area: Area, body: string): Area {
  if (!body.trim() || body.length > 1000)
    throw new Error("의견을 1~1,000자로 입력하세요.");
  return {
    ...area,
    feedback: [
      ...area.feedback,
      {
        id: `${area.id}-F${area.feedback.length + 1}`,
        version: area.version,
        body: body.trim(),
      },
    ],
  };
}
export function areaTotals(areas: Area[]) {
  return {
    total: areas.length,
    blocked: areas.filter((a) => a.blocked.trim()).length,
    pending: areas.reduce(
      (n, a) => n + a.decisions.filter((d) => !d.answer).length,
      0,
    ),
    complete: areas.filter((a) => a.status === "완료").length,
  };
}
