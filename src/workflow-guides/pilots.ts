import type { Guide } from "./types";
import { agendaPlan } from "../monthly-events-guide";
import { mealsPlan } from "../meals-guide";
import { templatePlan } from "../templates-guide";
import { evaluationPlan } from "../evaluation-guide";

export const pilots = {
  "OPS-01": {
    plan: agendaPlan,
    sheet: {
      when: "공유 직후부터 행사 결과를 보고할 때까지",
      source: "학사일정과 확정된 회의록",
      reference: "행사 원본 번호 · 적용일",
      columns: ["준비 항목", "담당·기한", "확인 결과", "변경 사유", "결과 자료 번호"],
      checks: ["공유 일정과 일치", "장소·접근성 확인", "결과·후속 업무 구분"],
      next: "변경 일정은 학사일정 담당, 결과와 미완료 항목은 행사 담당에게 전달합니다.",
    },
    related: [["EDU-08", "학사일정 열기"], ["OPS-06", "회의 기록 확인"]],
  },
  "OPS-02": {
    plan: mealsPlan,
    sheet: {
      when: "제공일별로 기록하고 월말 청구와 대조할 때",
      source: "급간식 기록, 계약 단가와 납품·청구 내역",
      reference: "대상 월 · 계약 번호와 판본",
      columns: ["제공일·구분", "확정 신청(명)", "실제 제공(명)", "단가(원)", "청구 차이(원)"],
      checks: ["신청·제공 분리", "미제공일 제외", "단가 변경일 대조"],
      next: "수량 또는 금액이 다르면 사유를 적어 정산 담당에게 전달합니다.",
    },
    related: [],
  },
  "DOC-01": {
    plan: templatePlan,
    sheet: {
      when: "신규 등록이나 개정 때, 기존 양식을 다시 쓰기 전",
      source: "보호자료실의 빈 양식, 개정 근거와 승인 이력",
      reference: "양식 원본 번호 · 버전",
      columns: ["양식·업무", "개정 내용", "적용일", "승인 버전", "배포 대상"],
      checks: ["원본 보존", "승인본·적용일 대조", "구판 사용 건 확인"],
      next: "공통 배포 담당에게 적용일과 대체 양식을 알립니다. 이미 작성한 문서는 기존 판본을 보존합니다.",
    },
    related: [],
  },
  "EVAL-03": {
    plan: evaluationPlan,
    sheet: {
      when: "평가 지침을 받은 뒤, 보완 마감과 외부 제출 전",
      source: "해당 연도 지표와 권한이 있는 제출 원본",
      reference: "기준 연도 · 지침 판본",
      columns: ["지표 번호", "필요 자료", "원본 번호·버전", "인정 기간", "보완 담당·기한"],
      checks: ["기간·지표 일치", "원본 열람 재확인", "개인정보·공개 범위 확인"],
      next: "검토한 원본 목록과 미확인 항목을 나누어 보고서 담당에게 전달합니다.",
    },
    related: [],
  },
} as const satisfies Record<string, Guide>;
