import { findScreen } from "./administration-catalog";
import { workflowEntry, type WorkflowPlan } from "./workflow-entry";

export const evaluationPlan: WorkflowPlan = {
  purpose: "공유 업무 보관함에서 제출한 자료를 찾아 평가 항목별로 대조합니다.",
  form: "평가 항목별 증빙 확인표",
  owner: "담당자가 원본을 확인하고 검토자가 해당 기간과 지표에 맞는지 판단합니다. 실제 제출과 승인은 기존 절차를 따릅니다.",
  steps: {
    "평가지표": {
      source: "해당 연도의 평가 지침과 기관에서 확인한 지표 목록",
      input: "지표 번호와 명칭, 인정 기간, 담당자, 보완 기한",
      verify: "올해 요구 자료가 바뀌었는지 직전 기준과 대조합니다.",
      handoff: "요구 자료별로 제출 원본을 찾습니다.",
    },
    "증빙 연결": {
      source: "공유 업무 보관함에서 열람이 허용된 제출 원본",
      input: "어느 지표의 어떤 조건을 뒷받침하는지 적습니다.",
      verify: "같은 제목이라도 제출 업무와 시점, 원본 식별값을 확인합니다.",
      handoff: "관련 원본과 지표를 검토표에 모아 대조합니다.",
    },
    "누락·보완": {
      source: "확인표의 빈 항목과 접근할 수 없는 자료",
      input: "부족한 항목, 사유와 보완 담당자",
      verify: "자료가 보이지 않으면 열람 권한부터 확인합니다. 미제출로 단정하지 않습니다.",
      handoff: "기존 업무에서 담당자에게 요청하고 보완본을 다시 확인합니다.",
    },
    "검토 상태": {
      source: "원본 대조 결과와 검토 의견",
      input: "확인한 날짜, 검토 의견과 최종 제출 대상",
      verify: "외부 제출 전 개인정보와 수신 범위, 최종 버전을 대조합니다.",
      handoff: "승인된 제출본과 접수 확인 내역을 같은 업무에 보관합니다.",
    },
  },
};

export function evaluationEntry(available: boolean) {
  const actions = available
    ? '<section class="admin-card workflow-actions" id="evaluation-review" aria-label="평가증빙 검토">제출 자료를 확인하고 있습니다.</section>'
    : '<p class="admin-status-note">현재 계정에서 공유 업무 보관함을 열 수 없습니다. 아래에서 작성 기준을 확인하세요.</p>';
  return workflowEntry(findScreen("EVAL-03")!, evaluationPlan, actions);
}
