import { useCallback, useState } from "react";
import type { DrawerNavigation } from "./shared-duty-calendar-drawer-shell";
import type { createStaffWorkflowApi } from "./staff-workflow-api";
import type { createStaffWorkflowFilesApi } from "./staff-workflow-files-api";
import { useRead } from "./staff-workflow-flow-panel";
import type { WorkflowStep } from "./staff-workflow-model";
import { StageHelpCompose } from "./staff-workflow-stage-help-compose";
import "./staff-workflow-stage-help.css";

type Props = {
  api: ReturnType<typeof createStaffWorkflowApi>;
  fileApi: ReturnType<typeof createStaffWorkflowFilesApi>;
  caseId: string;
  actorId: string;
  steps: readonly WorkflowStep[];
  leaveHelp: DrawerNavigation;
  onDirtyChange: (value: boolean) => void;
  locked: boolean;
  onPending: (value: boolean) => void;
  onCancel: () => void;
  onSent: (message: string, navigating: boolean) => void;
};

export function DutyShareHelp({ api, fileApi, caseId, actorId, steps, leaveHelp, onDirtyChange, locked, onPending, onCancel, onSent }: Props) {
  const [stepKey, setStepKey] = useState(() => steps.length === 1 ? steps[0].key : "");
  const step = steps.find(item => item.key === stepKey);
  const [retry, setRetry] = useState(0);
  const loadFiles = useCallback(() => fileApi.list(caseId), [fileApi, caseId]);
  const files = useRead(loadFiles, retry);
  const loadRequests = useCallback(() => api.help.byCase(caseId), [api, caseId]);
  const requests = useRead(loadRequests, retry);
  const loadRecipients = useCallback(async () => (await api.flow(caseId)).recipients, [api, caseId]);

  if (!steps.length) return <p role="status">협조를 요청할 수 있는 단계가 없습니다.</p>;
  return <div className="workflow-help-content">
    <label className="duty-share-help-stage">요청 단계
      <select required disabled={locked} value={step?.key ?? ""} onChange={event => {
        const next = event.currentTarget.value;
        leaveHelp(() => setStepKey(next));
      }}>
        <option value="" disabled>단계 선택</option>
        {steps.map(item => <option key={item.key} value={item.key}>{item.title}</option>)}
      </select>
      {step && <span className="duty-select-value" aria-hidden="true">{step.title}</span>}
    </label>
    {step && !files && <p role="status">단계 자료를 불러오는 중입니다.</p>}
    {step && files?.error && <p role="alert">{files.error}{" "}
      <button type="button" disabled={locked} onClick={() => setRetry(value => value + 1)}>자료 다시 조회</button>
    </p>}
    {step && requests?.error && <p role="alert">기존 요청을 확인할 수 없습니다. <button type="button" disabled={locked}
      onClick={() => setRetry(value => value + 1)}>요청 다시 조회</button></p>}
    {/* Capture the initial file list on mount, but keep the draft mounted during a file retry. */}
    {step && (files || retry > 0) && <StageHelpCompose key={step.key}
      api={api.help} caseId={caseId} actorId={actorId} stepKey={step.key} stepTitle={step.title} existingRequests={requests?.value} initial={{}} dots={step.subtasks ?? []}
      stageFiles={files?.value ?? []} filesReady={!!files?.value} loadRecipients={loadRecipients}
      locked={locked || !requests?.value} onPending={onPending} shareDialog={{ onDirtyChange, onCancel }} onSent={onSent} />}
  </div>;
}
