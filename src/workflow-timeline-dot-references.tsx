import { useEffect, useState } from "react";
import type { createStaffWorkflowApi } from "./staff-workflow-api";
import type { WorkflowMapDotReference } from "./staff-workflow-map";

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

export function TimelineDotReferences({rows, caseId, stepKey, onOpen, disabled}: {
  rows: WorkflowMapDotReference[]; caseId: string; stepKey: string; disabled: boolean;
  onOpen?: (caseId: string, nodeId: string) => void;
}) {
  const linked = rows.filter(ref => ref.targetCaseId === caseId && ref.targetStepKey === stepKey
    || ref.sourceCaseId === caseId && ref.sourceStepKey === stepKey);
  if (!linked.length) return null;
  return <section className="workflow-dot-references" aria-label="연결된 다른 업무">
    <strong>연결된 다른 업무</strong>
    <ul>{linked.map(ref => {
      const incoming = ref.targetCaseId === caseId;
      const owner = incoming ? ref.sourceCaseId : ref.targetCaseId;
      const stage = incoming ? ref.sourceStepKey : ref.targetStepKey;
      const target = "duty:" + owner + "/stage:" + stage + (incoming ? "/dot:" + ref.sourceDotKey : "");
      return <li key={ref.id}>
        <span>{ref.sourceDotTitle} · {ref.done ? "완료" : "진행 전"}</span>
        <small>{incoming ? ref.sourceCaseTitle + " › " + ref.sourceStepTitle : ref.targetCaseTitle + " › " + ref.targetStepTitle}</small>
        {onOpen && <button type="button" disabled={disabled} onClick={() => onOpen(owner, target)}>
          {incoming ? "원본 DOT 열기" : "연결된 단계 열기"}</button>}
      </li>;
    })}</ul>
  </section>;
}
