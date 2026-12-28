import { useState } from "react";
import { CalendarDrawerShell } from "./shared-duty-calendar-drawer-shell";
import type { SharedDuty } from "./shared-staff-duty-api";
import { workflowProcedures, type WorkflowProcedureTemplate } from "./staff-workflow-model";
import { findMapWorkflowProcedure } from "./staff-workflow-procedures-api";
import "./staff-workflow-attach-preview.css";

type PreviewProps = {
  task: SharedDuty;
  procedures?: readonly WorkflowProcedureTemplate[];
};

// Preview only the procedures already in scope. The server resolves the final
// plan under the actor's permissions and preserves any existing case.
function attachmentPlan({task, procedures}: PreviewProps) {
  const section = task.structure?.section.trim();
  const origin = task.registrationSource;
  const fromMap = origin && (origin.nodeId === "duty:" + origin.sourceDutyId ||
    /\/stage:[^/]+$/.test(origin.nodeId));
  if (fromMap) return { note: "지도에서 가져온 업무입니다. 원본에 열람 가능한 단계가 있으면 그 단계를 우선 연결합니다." };
  if (!procedures) return { note: "표준 절차를 확인할 수 없습니다. 저장할 때 등록된 절차가 있으면 해당 단계를 적용합니다." };
  const matching = findMapWorkflowProcedure(procedures, {
    section: section || "미지정", middleTitle: task.title, boardTaskId: task.boardSource?.taskId,
  });
  const defaults = procedures.filter(p => !p.middleTitle && p.section === section);
  return { procedure: matching ?? (defaults.length === 1 ? defaults[0] : undefined) };
}

export function WorkflowAttachSteps(props: PreviewProps) {
  const { procedure, note } = attachmentPlan(props);
  const steps = procedure?.steps ?? workflowProcedures.general.steps;
  return <div className="workflow-attach-steps">
    <strong>{procedure ? "표준 절차 " + procedure.revision + "판" : note ? "기본 절차 예시" : "기본 절차"} · {steps.length}단계</strong>
    <ol>{steps.map(step => <li key={step.key}>{step.title}</li>)}</ol>
    {note && <p>{note}</p>}
  </div>;
}

export function WorkflowAttachPreview({ task, procedures, disabled, onClose, onConfirm }: PreviewProps & {
  disabled: boolean;
  onClose: () => void;
  onConfirm: () => void;
}) {
  const [initial] = useState(task);
  const stale = initial.id !== task.id || initial.revision !== task.revision ||
    initial.assigneeId !== task.assigneeId || initial.boardAssociationRevision !== task.boardAssociationRevision;
  return <CalendarDrawerShell centered title="진행 단계 미리보기" onClose={onClose} onEscape={onClose}>
    <div className="workflow-attach-confirm">
      <div><strong>{task.title}</strong><p>{task.assigneeName} · {task.dueOn ? "마감 " + task.dueOn : "마감일 미정"}</p></div>
      <WorkflowAttachSteps task={task} procedures={procedures} />
      {stale || disabled
        ? <p role="alert">업무가 변경되었거나 확인 중입니다. 닫고 다시 확인해 주세요.</p>
        : <p>이 업무에 진행 단계와 자료 보관함을 만듭니다. 일정과 담당자는 그대로 유지됩니다.</p>}
      <div className="shared-duty-drawer-actions">
        <button type="button" onClick={onClose}>취소</button>
        <button type="button" className="shared-duty-primary" disabled={stale || disabled}
          onClick={() => { onClose(); onConfirm(); }}>단계 만들기</button>
      </div>
    </div>
  </CalendarDrawerShell>;
}
