import { WorkflowActionIcon } from "./workflow-action-button";
import { atDot, missingDotMaterial, pendingCaption, type PendingRows } from "./dot-material-status";
import { materialSnapshot } from "./pending-materials";
import { materialHint, needsNewMaterial } from "./duty-material-reminder";
import { useEffect, useState } from "react";
import { SharedDutyError } from "./shared-staff-duty-api";
import type { createStaffWorkflowApi } from "./staff-workflow-api";
import type { createStaffWorkflowFilesApi, StaffWorkflowFile } from "./staff-workflow-files-api";
import type { WorkflowFlowLink } from "./staff-workflow-flow";
import { workflowCurrentStep, workflowDotDefaultColor, workflowDotRecurrenceLabels, workflowStatusLabels, type WorkflowDotSettings, type WorkflowCaseSummary, type WorkflowDetails } from "./staff-workflow-model";

type Api = Pick<ReturnType<typeof createStaffWorkflowApi>, "get" | "flow">;
type FileApi = Pick<ReturnType<typeof createStaffWorkflowFilesApi>, "list">;
type Material = Pick<StaffWorkflowFile, "id" | "name">;
type Dot = WorkflowDotSettings & { key: string; title: string; done: boolean; important?: boolean; linked?: boolean; date?: string | null; evidenceHint?: string; materialPending?: boolean; materialCaption?: string; files: Material[] };

export function projectCalendarTimeline(work: WorkflowDetails["case"], files: readonly StaffWorkflowFile[] | null, links: readonly WorkflowFlowLink[],
  pending?: PendingRows, occurrenceOn?: string) {
  const stages = work.steps.map(step => {
    const relevant = files?.filter(file => file.caseId === work.id && file.kind === "material" && file.stepKey === step.key) ?? [];
    const dots: Dot[] = (step.subtasks ?? []).map(dot => {
      const gaps = atDot(pending, work.id, step.key, dot.key, occurrenceOn);
      return {
        ...dot, key: "plan:" + dot.key, files: relevant.filter(file => file.dotKey === dot.key),
        ...(needsNewMaterial(dot.evidenceHint) && {
          evidenceHint: materialHint(dot.evidenceHint) || undefined,
          materialPending: files !== null && step.status !== "skipped" && step.status !== "not_applicable" && missingDotMaterial(dot, relevant, gaps),
          ...(gaps?.length && (files !== null || gaps.every(row=>row.status)) && { materialCaption: pendingCaption(gaps) }),
        }),
      };
    });
    for (const link of links) {
      if (link.caseId !== work.id || link.stepKey !== step.key) continue;
      dots.push({ key: "link:" + link.id, title: link.title, done: !!link.completedAt, linked: true,
        date: link.occurrenceOn, files: link.files });
    }
    return { key: step.key, title: step.title, status: step.status, dots, files: relevant.filter(file => !file.dotKey) };
  });
  return {
    stages, current: work.status === "open" ? workflowCurrentStep(stages)?.key : undefined,
    done: stages.filter(stage => stage.status === "done").length,
    dotCount: stages.reduce((total, stage) => total + stage.dots.length, 0),
  };
}

export async function readCalendarTimeline(caseId: string, api: Api, fileApi: FileApi) {
  // Recheck the case's read scope before requesting any evidence or linked duties.
  const { case: work } = await api.get(caseId);
  const [files, flow] = await Promise.allSettled([fileApi.list(caseId), api.flow(caseId)]);
  for (const result of [files, flow]) {
    if (result.status === "rejected" && result.reason instanceof SharedDutyError && result.reason.code === "access") throw result.reason;
  }
  const state = materialSnapshot();
  return { ...projectCalendarTimeline(work, files.status === "fulfilled" ? files.value : null, flow.status === "fulfilled" ? flow.value.links : [],
      state.scope && !state.failed ? state.rows : undefined),
    filesAvailable: files.status === "fulfilled", linksAvailable: flow.status === "fulfilled" };
}

type Summary = Awaited<ReturnType<typeof readCalendarTimeline>>;
export type CalendarTimelineSource = {
  listRevision?: number;
  stageMemos?: ReturnType<typeof createStaffWorkflowApi>["stageMemos"];
  cases: ReadonlyMap<string, WorkflowCaseSummary>; loading: boolean; error: string;
  read: (caseId: string) => Promise<Summary>;
};

function AttachmentCount({ files }: { files: Material[] }) {
  if (!files.length) return null;
  const label = `첨부파일 ${files.length}개`;
  return <span className="calendar-timeline-files" role="img" aria-label={label} title={label}>
    <WorkflowActionIcon icon="attach" /></span>;
}

export function CalendarTimelinePreview({ source, dutyId }: { source: CalendarTimelineSource; dutyId: string }) {
  const { cases, read, loading, error } = source;
  const entry = cases.get(dutyId);
  const [result, setResult] = useState<{ read: typeof read; entry: typeof entry; summary?: Summary; error?: string }>();
  useEffect(() => {
    if (loading || error || !entry) return;
    let current = true;
    // Crossing a ribbon on the way to another day should not load its case.
    const timer = window.setTimeout(() => {
      void read(entry.id).then(summary => { if (current) setResult({ read, entry, summary }); })
        .catch(() => { if (current) setResult({ read, entry, error: "진행 타임라인을 확인할 수 없습니다." }); });
    }, 150);
    return () => { current = false; window.clearTimeout(timer); };
  }, [entry, read, loading, error]);

  const shown = !loading && !error && result?.read === read && result.entry === entry ? result : undefined;
  const summary = shown?.summary;
  if (!summary) return <p role="status">{error || shown?.error ? "진행 타임라인을 확인할 수 없습니다."
    : loading || entry ? "진행 타임라인을 불러오는 중입니다." : "연결된 진행 타임라인이 없습니다."}</p>;
  const { stages, current, done, dotCount } = summary;
  const currentIndex = stages.findIndex(stage => stage.key === current);
  return <>
    <div className="calendar-timeline-counts">
      <strong>진행 타임라인</strong>
      {currentIndex >= 0 && <span>현재 {currentIndex + 1}단계</span>}
      <span>완료 {done}/{stages.length}단계</span><span>{summary.linksAvailable ? "DOT" : "계획 DOT"} {dotCount}건</span>
    </div>
    {(!summary.filesAvailable || !summary.linksAvailable) && <p role="status">
      {[!summary.filesAvailable && "첨부 파일", !summary.linksAvailable && "연결된 DOT"].filter(Boolean).join(" 및 ")} 목록을 불러오지 못했습니다.
    </p>}
    {stages.length ? <ol className="calendar-timeline-stages" aria-label="진행 단계">
      {stages.map((stage, index) => <li key={stage.key} data-stage-status={stage.status}
        aria-current={stage.key === current ? "step" : undefined}>
        <div className="calendar-timeline-stage-title">
          <span className="calendar-timeline-stage-number">{index + 1}</span>
          <strong>{stage.title}</strong><small>{workflowStatusLabels[stage.status]}</small>
        </div>
        <AttachmentCount files={stage.files} />
        {!!stage.dots.length && <ul className="calendar-timeline-dots" aria-label="단계의 DOT 업무">
          {stage.dots.map(dot => <li key={dot.key} data-dot-done={dot.done || undefined}>
            <div><span className="calendar-timeline-dot-symbol" style={dot.done ? undefined : { color: dot.color ?? workflowDotDefaultColor }} aria-label={dot.done ? "완료" : "진행 전"} role="img">{dot.done ? "✓" : "●"}</span>
              <span>{dot.important && <span role="img" aria-label="중요">★ </span>}{dot.title}</span>
              {dot.recurrence === "repeat" && <small>{workflowDotRecurrenceLabels.repeat}</small>}
              {dot.materialPending ? <small>자료 등록 필요{dot.materialCaption && " · " + dot.materialCaption}</small>
                : dot.materialCaption && <small>{dot.materialCaption}</small>}
              {dot.linked && <small>연결{dot.date ? " · " + dot.date : ""}</small>}
            </div>
            {dot.evidenceHint?.trim() && <p className="workflow-dot-preparation"><strong>[자료]</strong> {dot.evidenceHint.trim()}</p>}
            <AttachmentCount files={dot.files} />
          </li>)}
        </ul>}
      </li>)}
    </ol> : <p>등록된 단계가 없습니다.</p>}
  </>;
}
