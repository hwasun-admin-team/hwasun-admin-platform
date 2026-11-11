/** Explicit institution decisions supplied by the user on 2026-11-11. No operating results. */
export const foundationDecisions = [
  { label: "등록 흐름", value: "일괄 업로드 → 분류·연결안 한 번 확인 → 분야별 활용", status: "confirmed" },
  { label: "사용 범위", value: "세 운영자부터 시작하고 교사·강사는 단계적으로 추가", status: "confirmed" },
  { label: "접근 범위", value: "운영자는 전체 자료, 교사·강사는 배정된 교육 자료만", status: "confirmed" },
  { label: "기준 학기", value: "2026년 2학기부터 다른 학기로 확장", status: "confirmed" },
  { label: "학기·정원", value: "승인된 학사일정·정원표가 기준이며 실제 원문 연결 필요", status: "source-needed" },
  { label: "자료가 다를 때", value: "교육원이 승인한 최신 문서를 우선해 대조", status: "confirmed" },
  { label: "교육생 식별", value: "새 기관 번호를 부여하고 일괄 명부·개별 변경을 연결", status: "confirmed" },
  { label: "수업 회차", value: "확인된 학사일정·요일 편성 이후 회차와 휴보강을 연결", status: "source-needed" },
  { label: "출석 인정", value: "QR·수기 기록은 유지하고 인정 단위·계산은 규정 확인까지 보류", status: "hold" },
  { label: "출결 정정", value: "확정 전 담당 교사 수정, 확정 후 승인받아 정정", status: "confirmed" },
  { label: "이수 판정", value: "기준 미정으로 최종 판정 보류", status: "hold" },
  { label: "강사료", value: "계약별 단가·인정 단위·세금·공제 근거 연결", status: "source-needed" },
  { label: "확인·승인", value: "담당자 작성 → 전체관리자 확인·승인", status: "confirmed" },
  { label: "지급", value: "산정·결재·증빙 대사는 행정망, 실제 이체는 기존 방식", status: "confirmed" },
  { label: "예산", value: "프로그램별 사업·재원·예산 항목 연결", status: "source-needed" },
  { label: "보관", value: "원본과 개정본을 구분하고 서버에서 열람 범위 확인", status: "confirmed" },
  { label: "물품", value: "소모품 배부·대여품 반납·재고를 함께 연결", status: "confirmed" },
] as const;

export const foundationHolds = [
  "출석 인정과 이수는 규정 확인 전 자동 계산·확정하지 않습니다.",
  "시간표 시간 차이·예시 지급 구간을 계약 단가나 유급 시수로 바꾸지 않습니다.",
  "자료 등록·승인은 수업 실시·출석 확정·실제 지급 완료가 아닙니다.",
] as const;

export function foundationPolicyView(): string {
  const status = { confirmed: "기준 확인", "source-needed": "근거 연결 필요", hold: "계산·판정 보류" };
  return `<details class="foundation-policy"><summary>확인된 업무 기준과 추가로 연결할 근거</summary><dl>${foundationDecisions.map(item => `<div><dt>${item.label} <small>${status[item.status]}</small></dt><dd>${item.value}</dd></div>`).join("")}</dl><ul>${foundationHolds.map(note => `<li>${note}</li>`).join("")}</ul></details>`;
}
