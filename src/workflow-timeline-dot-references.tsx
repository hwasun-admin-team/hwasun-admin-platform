import { useEffect, useState } from "react";
import type { createStaffWorkflowApi } from "./staff-workflow-api";
import type { WorkflowMapDotReference } from "./staff-workflow-map";
import "./workflow-dot-connection.css";

type MapApi = ReturnType<typeof createStaffWorkflowApi>["map"];

export function useTimelineDotReferences(api: MapApi, caseId: string | undefined, revision: number) {
  const [read, setRead] = useState<{api: MapApi; caseId: string; rows: WorkflowMapDotReference[]; error?: boolean}>();
  const [retry, setRetry] = useState(0);
  useEffect(() => {
    if (!caseId) return;
    let active = true;
    api.dotReferences(caseId).then(rows => {
      if (active) setRead({api, caseId, rows});
    }, () => {
      if (active) setRead({api, caseId, rows: [], error: true});
    });
    return () => { active = false; };
  }, [api, caseId, revision, retry]);
  const current = read?.api === api && read.caseId === caseId ? read : undefined;
  return { rows: current?.rows ?? [], error: current?.error, retry: () => setRetry(n => n + 1) };
}

export function TimelineDotReferences({rows, caseId, stepKey, onOpen, onManage, disabled}: {
  rows: WorkflowMapDotReference[]; caseId: string; stepKey: string; disabled: boolean;
  onOpen?: (caseId: string, nodeId: string) => void;
  onManage?: () => void;
}) {
  const linked = rows.filter(ref => ref.targetCaseId === caseId && ref.targetStepKey === stepKey
    || ref.sourceCaseId === caseId && ref.sourceStepKey === stepKey);
  if (!linked.length) return null;
  const canManage = onManage && linked.some(ref => ref.targetCaseId === caseId && ref.canEdit);
  return <section className="workflow-dot-references workflow-dot-links" aria-label="연결된 다른 업무">
    <div className="dot-links-heading">
      <strong>원본 연결 · {linked.length}건</strong>
      {canManage && <button type="button" disabled={disabled} onClick={onManage}>연결 관리</button>}
    </div>
    <p>완료 처리는 원본에서 합니다. 연결한 단계의 할 일 수는 그대로입니다.</p>
    <ul>{linked.map(ref => {
      const incoming = ref.targetCaseId === caseId;
      const owner = incoming ? ref.sourceCaseId : ref.targetCaseId;
      const stage = incoming ? ref.sourceStepKey : ref.targetStepKey;
      const target = "duty:" + owner + "/stage:" + stage + (incoming ? "/dot:" + ref.sourceDotKey : "");
      return <li key={ref.id}>
        <div className="dot-links-labels">
          <span>{incoming ? "이 단계에서 참고" : "다른 단계에서 참고"}</span>
          <span data-done={ref.done}>원본 {ref.done ? "완료" : "미완료"}</span>
        </div>
        <strong>{ref.sourceDotTitle}</strong>
        <small>{incoming ? "원본 위치 · " + ref.sourceCaseTitle + " › " + ref.sourceStepTitle
          : "연결 위치 · " + ref.targetCaseTitle + " › " + ref.targetStepTitle}</small>
        {onOpen && <button type="button" disabled={disabled} onClick={() => onOpen(owner, target)}>
          {incoming ? "원본 점 업무 열기" : "연결된 단계 열기"}</button>}
      </li>;
    })}</ul>
  </section>;
}
