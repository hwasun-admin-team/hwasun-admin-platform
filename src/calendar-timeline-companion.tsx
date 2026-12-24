import { useState, type ReactNode } from "react";
import { pendingCaption, missingDotMaterial, type PendingRows } from "./dot-material-status";
import { materialHint, needsNewMaterial } from "./duty-material-reminder";
import { WorkflowMaterialLibrary } from "./staff-workflow-material-library";
import { staffWorkflowOriginalKey, type createStaffWorkflowFilesApi, type StaffWorkflowFile } from "./staff-workflow-files-api";
import { CaseFiles } from "./workflow-stage-material-shelf";
import type { WorkflowStageSubtask, WorkflowStep } from "./staff-workflow-model";

export type CalendarTimelineSelection = { stepKey: string; dotKey?: string };
export type CalendarTimelineCompanion = {
  target: HTMLElement | null;
  selection?: CalendarTimelineSelection;
  select: (selection: CalendarTimelineSelection, opener: HTMLElement, keepFocus?: boolean) => void;
  dismissStep: (stepKey: string) => void;
};

const labels = { pending: "진행 전", active: "진행 중", waiting: "자료 대기", done: "완료", skipped: "건너뜀", not_applicable: "적용 제외" } as const;

export function CalendarTimelineMaterials({ step, dot, done, gaps, attached, related, filesReady, filesError, fileApi, busy,
  download, link, priorSummary, reloadToken }: {
  step: WorkflowStep;
  dot?: WorkflowStageSubtask;
  done?: boolean;
  gaps?: PendingRows;
  attached: StaffWorkflowFile[];
  related: StaffWorkflowFile[];
  filesReady: boolean;
  filesError: string;
  fileApi: ReturnType<typeof createStaffWorkflowFilesApi>;
  busy: boolean;
  download: (file: StaffWorkflowFile) => void;
  link?: (file: StaffWorkflowFile) => Promise<boolean>;
  priorSummary?: ReactNode;
  reloadToken: number;
}) {
  const [pastOpen, setPastOpen] = useState(false);
  return <div className="staff-workflow-workspace calendar-timeline-materials">
    {dot && <p className="workflow-subtle">{step.title} · {done ? "완료" : "미완료"}</p>}
    <h4>{dot?.title ?? step.title}</h4>
    {!dot && <p className="workflow-subtle">{labels[step.status]} · 점 업무 {step.subtasks?.length ?? 0}개</p>}
    {materialHint(dot?.evidenceHint) && <p><strong>준비 자료</strong> {materialHint(dot?.evidenceHint)}</p>}
    {dot && filesReady && !filesError && needsNewMaterial(dot.evidenceHint) && missingDotMaterial(dot, attached, gaps) &&
      <p className="workflow-subtle">자료 등록 필요 · {pendingCaption(gaps) || "진행 타임라인에서 이번 업무의 파일을 등록하세요."}</p>}
    {!dot && step.hint && <p><strong>담당자 안내</strong> {step.hint}</p>}
    {!dot && step.note && <p><strong>진행 사유</strong> {step.note}</p>}
    {filesError ? <p role="alert" className="workflow-error">{filesError}</p> : !filesReady ? <p role="status">자료 확인 중</p> : <>
      {attached.length ? <CaseFiles heading="현재 자료" files={attached} fileApi={fileApi} busy={busy} download={download} />
        : <p className="workflow-subtle">현재 자료가 없습니다.</p>}
      <CaseFiles heading="관련 단계 자료" files={related} fileApi={fileApi} busy={busy} download={download} />
    </>}
    {priorSummary}
    {dot && <details onToggle={event => setPastOpen(event.currentTarget.open)}>
      <summary>이전 자료 찾기</summary>
      {pastOpen && <WorkflowMaterialLibrary fileApi={fileApi} dotTitle={dot.title} dotKey={dot.key}
        linkedFileKeys={new Set(attached.map(staffWorkflowOriginalKey))} disabled={busy || !filesReady} onLink={link} reloadToken={reloadToken} />}
    </details>}
  </div>;
}
