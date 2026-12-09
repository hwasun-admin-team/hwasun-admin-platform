import { useState } from "react";
import { purchasePhases, purchaseStageDefinition, purchaseStepKey, type PurchasePhase } from "./staff-workflow-purchase-preset";
import type { WorkflowStepDefinition } from "./staff-workflow-model";
import "./staff-workflow-purchase-picker.css";

type Props = {
  steps: readonly WorkflowStepDefinition[];
  locked?: boolean;
  mode: "plan" | "append";
  capacity?: number;
  selectPhases?: boolean;
  afterRegistration?: boolean;
  onApply: (phases: PurchasePhase[]) => void;
};

export function PurchaseProcedurePicker({ steps, locked = false, mode, capacity = 30, selectPhases = false, afterRegistration = false, onApply }: Props) {
  const [open, setOpen] = useState(false);
  const [omitted, setOmitted] = useState<PurchasePhase[]>([]);
  const available = purchasePhases.filter(phase => !purchaseStepKey(steps, phase.phase));
  const chosen = available.filter(phase => !omitted.includes(phase.phase));
  if (!available.length) return null;
  const append = mode === "append";
  return <div className="workflow-purchase-picker">
    <button type="button" aria-expanded={open} disabled={locked} onClick={() => setOpen(value => !value)}>
      {append ? "구매 절차 추가" : "물품 구매·지출"}
    </button>
    {open && <fieldset disabled={locked}>
      <legend>물품 구매·지출 절차</legend>
      {afterRegistration ? <p>업무분장표 절차로 등록한 뒤 업무 보관함의 ‘구매 절차 추가’에서 필요한 단계를 선택하세요.</p> : (append || selectPhases) && <p>선택한 구매 단계를 현재 타임라인 끝에 추가합니다.</p>}
      <ol>{available.map(phase => <li key={phase.phase}>
        <label>{(append || selectPhases) && !afterRegistration && <input type="checkbox" checked={!omitted.includes(phase.phase)} onChange={event => {
          setOmitted(event.currentTarget.checked ? omitted.filter(key => key !== phase.phase) : [...omitted, phase.phase]);
        }} />}<strong>{phase.title}</strong><small>{phase.team}</small></label>
        <p>{phase.dots.map(dot => dot.title).join(" · ")}</p>
      </li>)}</ol>
      {chosen.length > capacity && <p role="alert">추가할 수 있는 단계는 {capacity}개입니다.</p>}
      <div className="workflow-purchase-picker-actions">
        <button type="button" onClick={() => setOpen(false)}>취소</button>
        <button type="button" className="workflow-primary" hidden={afterRegistration} disabled={!chosen.length || chosen.length > capacity} onClick={() => {
          onApply(chosen.map(phase => phase.phase));
          setOpen(false);
          setOmitted([]);
        }}>{append ? "선택한 단계 추가" : "구매 절차 적용"}</button>
      </div>
    </fieldset>}
  </div>;
}


export function PurchaseStageTeam({ step }: { step: WorkflowStepDefinition }) {
  const plan = purchaseStageDefinition(step);
  return plan ? <span className="workflow-purchase-team" title="구매 절차 기본 담당" aria-label={"구매 절차 기본 담당 · " + plan.team}>{plan.team}</span> : null;
}
