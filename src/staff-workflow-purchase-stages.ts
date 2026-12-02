import type { WorkflowStageSubtask, WorkflowStepDefinition } from "./staff-workflow-model";

export type PurchasePhase = "research" | "request" | "payment" | "paperwork" | "inspection" | "storage" | "dossier" | "review";
type DotPlan = { id: string; title: string; material: string; important?: boolean };
type PhasePlan = { phase: PurchasePhase; title: string; team: string; baseline?: string; dots: readonly DotPlan[] };

export const purchasePhases: readonly PhasePlan[] = [
  { phase: "research", title: "필요 물품 조사", team: "교육팀", baseline: "prepare", dots: [
    { id: "need", title: "사용 목적·품명·수량 확인", material: "수요 목록과 사용 예정 장소" },
    { id: "compare", title: "판매처·단가·재고 비교", material: "견적서 또는 상품 링크와 비교 기록" },
  ] },
  { phase: "request", title: "온라인·오프라인 구매 신청", team: "교육팀", dots: [
    { id: "route", title: "구매 방법과 업체 선택", material: "온라인 상품 링크 또는 방문 구매처 정보" },
    { id: "submit", title: "구매 신청서 제출", material: "품명·규격·수량·단가를 기록한 구매 신청서", important: true },
  ] },
  { phase: "payment", title: "카드 결제 확정", team: "행정팀", dots: [
    { id: "check", title: "구매 신청과 결제 금액 확인", material: "승인된 구매 신청과 업체별 주문 내역" },
    { id: "confirm", title: "실제 카드 결제 결과 기록", material: "결제일·결제 금액과 카드 승인 근거", important: true },
  ] },
  { phase: "paperwork", title: "배송 전 증빙 사전등록", team: "교육팀", dots: [
    { id: "receipt", title: "영수증 사전등록", material: "카드 영수증 또는 온라인 매출전표" },
    { id: "statement", title: "거래명세서 연결", material: "업체 거래명세서 또는 주문 상세 내역" },
  ] },
  { phase: "inspection", title: "수령·검수와 대장 기록", team: "교육팀", baseline: "run", dots: [
    { id: "receive", title: "실물 수령·수량·상태 확인", material: "납품 내역과 실제 수령일, 차이가 있으면 그 내역", important: true },
    { id: "photo", title: "검수 사진 등록", material: "받은 물품과 수량이 보이는 검수 사진" },
    { id: "ledger", title: "검수 대장 작성", material: "검수자·수량·처리 결과를 기록한 대장" },
  ] },
  { phase: "storage", title: "QR 부착과 보관 위치 배치", team: "물품 담당", dots: [
    { id: "label", title: "물품 QR 라벨 인쇄·보관함 부착", material: "해당 물품의 재고 번호와 QR 라벨" },
    { id: "place", title: "실제 보관 장소 배치·확인", material: "보관 장소·선반 위치와 배치 기록" },
  ] },
  { phase: "dossier", title: "지출 증빙 편철과 인계", team: "교육팀", baseline: "evidence", dots: [
    { id: "assemble", title: "지출 증빙 파일철 정리", material: "구매 신청서·영수증·거래명세서·검수 사진·대장", important: true },
    { id: "handoff", title: "행정팀에 지출 증빙 인계", material: "제출할 증빙과 보완 내용을 기록한 인계 메모" },
  ] },
  { phase: "review", title: "지출 증빙 확인·보완·완료", team: "행정팀", dots: [
    { id: "review", title: "인계받은 증빙 대조", material: "수령한 파일철과 결제·검수 내역" },
    { id: "amend", title: "필요한 보완 요청·재제출 확인", material: "보완 사유와 해당 정정 자료" },
    { id: "close", title: "행정 검토 완료 기록", material: "최종 확인한 증빙과 처리 결과", important: true },
  ] },
];

export type PurchaseIdentifiedStep = { key: string; subtasks?: readonly Pick<WorkflowStageSubtask, "key">[] };

function phaseKey(phase: PurchasePhase) { return "purchase-" + phase; }
function dotKey(phase: PurchasePhase, id: string) { return phaseKey(phase) + "-" + id; }

/** Names and evidence hints are editable. Only a preset's step key or a known planning DOT identifies the phase. */
export function purchaseStageDefinition(step: PurchaseIdentifiedStep): PhasePlan | undefined {
  const key = step.key.replace(/-r[1-9]\d*$/, "");
  return purchasePhases.find(plan => key === phaseKey(plan.phase)
    || (plan.baseline === step.key && plan.dots.some(dot => step.subtasks?.some(item => item.key === dotKey(plan.phase, dot.id)))));
}
export function purchasePhaseForStep(step: PurchaseIdentifiedStep): PurchasePhase | null {
  return purchaseStageDefinition(step)?.phase ?? null;
}

export function purchaseStepKey(steps: readonly PurchaseIdentifiedStep[], phase: PurchasePhase): string | null {
  return steps.find(step => purchasePhaseForStep(step) === phase)?.key ?? null;
}

export function isPurchaseWorkflow(steps: readonly PurchaseIdentifiedStep[]): boolean {
  return steps.some(step => purchasePhaseForStep(step) !== null);
}

export function purchasePhaseDefinition(plan: PhasePlan, useBaseline: boolean): WorkflowStepDefinition {
  const base = useBaseline && plan.baseline;
  return {
    key: base || phaseKey(plan.phase), title: plan.title, requirement: base ? "required" : "optional",
    subtasks: plan.dots.map(dot => ({ key: dotKey(plan.phase, dot.id), title: dot.title,
      important: !!dot.important, done: false, evidenceHint: dot.material })),
  };
}
