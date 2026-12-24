import { useRef, useState } from "react";
import type { createStaffWorkflowApi } from "./staff-workflow-api";
import type { WorkflowProcedureTemplate, WorkflowStepDefinition } from "./staff-workflow-model";
import { findMapWorkflowProcedure, type createStaffWorkflowProceduresApi } from "./staff-workflow-procedures-api";

export type MapRegistrationContext = {
  section?: string; middleTitle?: string; boardTaskId?: string | null; mapProcedureId?: string;
  date?: string; kind?: "bar" | "dot";
};
export type SaveMapProcedure = ReturnType<typeof createStaffWorkflowProceduresApi>["saveMap"];

type Props = {
  caseId: string; revision: number; section: string; middleTitle: string; boardTaskId?: string | null;
  expectedSourceProcedureId?: string | null;
  procedures: readonly WorkflowProcedureTemplate[];
  loadCase: ReturnType<typeof createStaffWorkflowApi>["get"];
  save: SaveMapProcedure;
  onSaved: (row: WorkflowProcedureTemplate) => void;
  disabled: boolean;
  onPending: (pending: boolean) => void;
};

function plannedSteps(steps: readonly WorkflowStepDefinition[]): WorkflowStepDefinition[] {
  return steps.map(({ key, title, requirement, hint, estimatedMinutes, subtasks }) => ({
    key, title, requirement,
    ...(hint && { hint }),
    ...(estimatedMinutes != null && { estimatedMinutes }),
    ...(subtasks?.length && { subtasks: subtasks.map(dot => ({ ...dot, done: false })) }),
  }));
}

export function WorkMapProcedureDefault({ caseId, revision, section, middleTitle, boardTaskId, procedures,
  loadCase, save, onSaved, disabled, onPending, expectedSourceProcedureId }: Props) {
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const inFlight = useRef(false);
  const category = { section, middleTitle, boardTaskId: boardTaskId ?? null };
  const saved = findMapWorkflowProcedure(procedures, category);

  async function submit() {
    if (inFlight.current || disabled) return;
    inFlight.current = true;
    onPending(true);
    setError("");
    setMessage("");
    try {
      const { case: source } = await loadCase(caseId);
      if (source.revision !== revision) throw new Error("업무 단계가 변경되었습니다. 지도를 다시 조회한 뒤 기본 절차를 저장해 주세요.");
      const row = await save({ ...category, category: source.category, expectedRevision: saved?.revision ?? 0,
        sourceCaseId: source.id, sourceRevision: revision,
        expectedSourceProcedureId: expectedSourceProcedureId === undefined ? source.mapProcedureId ?? null : expectedSourceProcedureId,
        steps: plannedSteps(source.steps),
      });
      onSaved(row);
      setMessage(`이 중분류의 기본 절차 ${row.revision}판을 저장했습니다.`);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "기본 절차를 저장하지 못했습니다.");
    } finally {
      inFlight.current = false;
      onPending(false);
    }
  }

  return <details className="work-map-procedure-default">
    <summary>캘린더 기본 절차{saved && ` · ${saved.revision}판`}</summary>
    <p>{section} / {middleTitle}</p>
    <p>이 업무의 단계와 점업무를 해당 중분류의 다음 등록에 사용합니다.</p>
    <button type="button" disabled={disabled} onClick={() => void submit()}>{saved ? "기본 절차 갱신" : "기본 절차 저장"}</button>
    {error && <p role="alert">{error}</p>}
    {message && <p role="status" data-status-toast="">{message}</p>}
  </details>;
}
