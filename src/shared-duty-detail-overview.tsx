import type { CSSProperties } from "react";
import { dutyAssigneeLabel } from "./shared-duty-assignees";
import { dutyOwnerLabel } from "./shared-duty-calendar-colors";
import { dutyBudgetSummary, emptyDutyMetadata } from "./shared-duty-metadata";
import type { SharedDuty, SharedDutyDatePlan } from "./shared-staff-duty-api";
import type { WorkflowDotPlan } from "./staff-workflow-dot-plans-api";
import type { StaffWorkflowFile } from "./staff-workflow-files-api";
import type { WorkflowFlowLink } from "./staff-workflow-flow";
import { projectCalendarTimeline } from "./shared-duty-calendar-timeline";
import { workflowCurrentStep, type WorkflowDetails, type WorkflowRequirement, type WorkflowStepStatus } from "./staff-workflow-model";
import { workflowOccurrenceDotCompletion, workflowOccurrenceStepStatus, workflowUnitProgress } from "./staff-workflow-progress";
import "./shared-duty-detail-overview.css";

type Case = WorkflowDetails["case"];
type StageState = Exclude<WorkflowStepStatus, "skipped" | "not_applicable"> | "excluded";
const stateLabels = {
  done: "완료", active: "진행 중", waiting: "자료 대기", pending: "진행 전", excluded: "적용 제외",
} as const;
type Occurrence = {
  date: string;
  plans?: readonly (Pick<WorkflowDotPlan, "caseId" | "occurrenceOn" | "stepKey" | "dotKey" | "done"> & {
    files?: readonly StaffWorkflowFile[];
  })[];
};
type OverviewMaterials = {
  files: readonly StaffWorkflowFile[] | null;
  links: readonly WorkflowFlowLink[] | null;
};
export type DutyStageTarget = { stepKey: string; dotKey?: string; linkId?: string };
type PendingDot = {
  key: string;
  title: string;
  target: DutyStageTarget;
  important?: boolean;
  evidenceHint?: string;
  date?: string | null;
  materialCount: number | null;
  completionUnknown: boolean;
};
type PendingStage = {
  key: string;
  title: string;
  state: Exclude<StageState, "excluded">;
  materialCount: number | null;
  dots: PendingDot[];
};
export type DutyStageSnapshot =
  | {
      id: string;
      state: "loading" | "error";
    }
  | {
      id: string;
      state: "ready";
      dutyId: string;
      stepCount: number;
      dotCount: number;
      doneDots: number | null;
      dotDate?: string;
      requirements: Record<WorkflowRequirement, number>;
      states: Record<StageState, number>;
      stages: readonly { key: string; title: string; state: StageState }[];
      pending: readonly PendingStage[];
      recommendedStageKeys: ReadonlySet<string>;
      linksAvailable: boolean;
      unitProgress: ReturnType<typeof workflowUnitProgress> | null;
      done: number;
      total: number;
      current?: string;
      currentKey?: string;
      expenditure?: boolean | null;
    };

export function dutyStageSnapshot(entry: Case, occurrence?: Occurrence, materials?: OverviewMaterials): DutyStageSnapshot {
  const requirements = { required: 0, conditional: 0, optional: 0 };
  const states = { done: 0, active: 0, waiting: 0, pending: 0, excluded: 0 };
  const occurrenceDone = occurrence?.plans ? workflowOccurrenceDotCompletion(entry.id, occurrence.date, occurrence.plans) : undefined;
  const steps = occurrenceDone ? entry.steps.map(step => ({ ...step, status: workflowOccurrenceStepStatus(step, occurrenceDone) })) : entry.steps;
  const stages: { key: string; title: string; state: StageState }[] = [];
  let done = 0, total = 0, dotCount = 0, doneDots = 0;
  for (const step of steps) {
    const state = step.status === "skipped" || step.status === "not_applicable" ? "excluded" : step.status;
    stages.push({ key: step.key, title: step.title, state });
    states[state]++;
    requirements[step.requirement]++;
    if (step.requirement === "required" && state !== "excluded") {
      total++;
      if (state === "done") done++;
    }
    for (const dot of step.subtasks ?? []) {
      dotCount++;
      if (occurrenceDone ? occurrenceDone(step, dot) : dot.done) doneDots++;
    }
  }
  const current = entry.status === "open" ? workflowCurrentStep(steps) : undefined;
  const pending = entry.status === "open" ? pendingStages(entry, steps, occurrence, occurrenceDone, materials) : [];
  const currentIndex = steps.findIndex(step => step.key === current?.key);
  const precedingSteps = new Set((currentIndex < 0 ? steps : steps.slice(0, currentIndex)).map(step => step.key));
  const recommendedStageKeys = new Set(pending.filter(item =>
    item.key === current?.key || item.state === "active" || item.state === "waiting" ||
    precedingSteps.has(item.key) && item.dots.some(dot => !dot.completionUnknown),
  ).map(item => item.key));
  return {
    id: entry.id, dutyId: entry.dutyId, state: "ready",
    total, done, stepCount: steps.length, requirements, states, stages, dotCount, pending, recommendedStageKeys,
    linksAvailable: materials?.links != null,
    unitProgress: occurrence && !occurrenceDone ? null : workflowUnitProgress(steps, occurrenceDone),
    doneDots: occurrence && !occurrence.plans ? null : doneDots, dotDate: occurrence?.date,
    current: current?.title, currentKey: current?.key, expenditure: entry.expenditure,
  };
}

function pendingStages(
  entry: Case,
  steps: Case["steps"],
  occurrence: Occurrence | undefined,
  occurrenceDone: ReturnType<typeof workflowOccurrenceDotCompletion> | undefined,
  materials?: OverviewMaterials,
): PendingStage[] {
  // On a recurring date, stage-level files are reference materials. DOT files and
  // completion come from the plans for that exact case and date.
  const relevantPlans = occurrence?.plans?.filter(plan => plan.caseId === entry.id && plan.occurrenceOn === occurrence.date);
  const stepsForDate = occurrenceDone ? steps.map(step => ({
    ...step, subtasks: step.subtasks?.map(dot => ({ ...dot, done: occurrenceDone(step, dot) })),
  })) : steps;
  const files = materials?.files ?? [];
  const projectedFiles = occurrence
    ? [...files.filter(file => !file.dotKey), ...(relevantPlans?.flatMap(plan => plan.files ?? []) ?? [])]
    : files;
  const timeline = projectCalendarTimeline({ ...entry, steps: stepsForDate }, projectedFiles, materials?.links ?? []);
  const pending: PendingStage[] = [];
  for (const stage of timeline.stages) {
    if (stage.status === "skipped" || stage.status === "not_applicable") continue;
    const dots: PendingDot[] = [];
    for (const dot of stage.dots) {
      const completionUnknown = !!occurrence && !relevantPlans && !dot.linked;
      if (dot.done && !completionUnknown) continue;
      const key = dot.key.slice(5);
      const target = dot.linked ? { stepKey: stage.key, linkId: key } : { stepKey: stage.key, dotKey: key };
      dots.push({
        key: dot.key, title: dot.title, target, important: dot.important, evidenceHint: dot.evidenceHint, date: dot.date,
        materialCount: (dot.linked || (occurrence ? !!relevantPlans : materials?.files != null)) ? dot.files.length : null,
        completionUnknown,
      });
    }
    if (stage.status !== "done" || dots.length) {
      pending.push({ key: stage.key, title: stage.title, state: stage.status,
        materialCount: materials?.files == null ? null : stage.files.length, dots });
    }
  }
  return pending;
}

const date = new Intl.DateTimeFormat("ko-KR", { dateStyle: "long", timeZone: "Asia/Seoul" });
function showDate(day: string) {
  return <time dateTime={day}>{date.format(new Date(day))}</time>;
}

export function DutyDetailOverview({
  task,
  completed,
  schedule,
  startTime,
  endTime,
  caseId,
  stage,
  workflowStatus,
}: {
  task: SharedDuty;
  completed: boolean;
  schedule: SharedDutyDatePlan;
  startTime?: string | null;
  endTime?: string | null;
  caseId?: string;
  stage?: DutyStageSnapshot;
  workflowStatus?: string;
}) {
  const scope = caseId && stage?.id === caseId ? stage : undefined;
  const resolved = scope?.state === "ready" && scope.dutyId === task.id ? scope : undefined;
  const loading = !!caseId && (!scope || scope.state === "loading");
  const failed = scope?.state === "error" || scope?.state === "ready" && scope.dutyId !== task.id;
  const units = resolved?.unitProgress;
  const percent = units?.total ? (units.done === units.total ? 100 : Math.min(99, Math.round((100 * units.done) / units.total))) : null;
  const status = completed ? "완료" : "진행 중";
  const caption =
    (!caseId && (workflowStatus || "연결된 진행 단계 없음")) ||
    (loading
      ? "단계 확인 중"
      : failed
        ? "단계 조회 불가"
        : units?.total
          ? `${units.done}/${units.total}개 완료`
          : resolved?.unitProgress === null ? "이 회차의 완료 기록 확인 중" : "진행률을 계산할 업무 없음");
  const current =
    (!caseId && workflowStatus) || (loading ? "확인 중" : failed ? "조회 불가" : resolved?.current || "없음");
  const metadata = task.metadata ?? emptyDutyMetadata;
  const budget =
    metadata.expenditure == null && resolved?.expenditure != null
      ? { ...metadata, expenditure: resolved.expenditure }
      : metadata;
  const { startOn: start, dueOn: end } = schedule;
  const times = startTime && endTime ? `${startTime}–${endTime}` : startTime ? `시작 ${startTime}` : endTime ? `종료 ${endTime}` : "";
  return (
    <div className="duty-detail-overview">
      <div className="duty-detail-stage-progress" role="group" aria-label="업무 진행 상황">
        {percent !== null ? (
          <div
            className="duty-detail-progress-ring"
            role="progressbar"
            aria-label="업무 진행률"
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={percent}
            aria-valuetext={`${percent}% · ${caption}`}
            style={{ "--stage-progress": `${percent}%` } as CSSProperties}
          >
            <strong aria-hidden="true">{percent}%</strong>
          </div>
        ) : (
          <strong className="duty-detail-state">{status}</strong>
        )}
        <small>{caption}</small>
      </div>
      <div className="duty-detail-overview-body">
        <dl>
          <div>
            <dt>주관</dt>
            <dd>{dutyOwnerLabel(task) ?? "미지정"}</dd>
          </div>
          <div>
            <dt>담당자</dt>
            <dd>{dutyAssigneeLabel(task)}</dd>
          </div>
          <div>
            <dt>일정</dt>
            <dd>
              {start && end && start !== end ? (
                <>
                  {showDate(start)} {startTime} – {showDate(end)} {endTime}
                </>
              ) : end ? (
                showDate(end)
              ) : start ? (
                <>시작 {showDate(start)}</>
              ) : (
                "미정"
              )}
              {!(start && end && start !== end) && times && <> · {times}</>}
            </dd>
          </div>
          <div>
            <dt>현재 단계</dt>
            <dd>{current}</dd>
          </div>
          <div>
            <dt>예산·결제</dt>
            <dd>{dutyBudgetSummary(budget)}</dd>
          </div>
        </dl>
      </div>
    </div>
  );
}


export function DutyStageProgressSummary({ taskId, caseId, stage, onOpenItem }: {
  taskId: string;
  caseId: string;
  stage?: DutyStageSnapshot;
  onOpenItem?: (target: DutyStageTarget) => void;
}) {
  const scope = stage?.id === caseId ? stage : undefined;
  const ready = scope?.state === "ready" && scope.dutyId === taskId ? scope : undefined;
  return <section className="duty-stage-summary" aria-label="업무 진행 요약">
    {!ready ? <p role="status">{!scope || scope.state === "loading" ? "진행 단계를 확인하고 있습니다." : "진행 단계를 확인할 수 없습니다."}</p> : <>
      {ready.dotDate && <p className="duty-stage-diagram-count"><time dateTime={ready.dotDate}>{ready.dotDate}</time> 회차</p>}
      {!ready.linksAvailable && <p className="duty-stage-diagram-count">연결 업무 목록은 아직 확인되지 않았습니다.</p>}
      {ready.pending.length ? <ol className="duty-stage-diagram" aria-label="진행 단계 순서">
        {ready.pending.map(item => <li key={item.key} data-stage-state={item.state} aria-current={item.key === ready.currentKey ? "step" : undefined}>
          <div className="duty-stage-summary-row">
            <button type="button" aria-label={`단계로 이동 · ${item.title}`} disabled={!onOpenItem} onClick={() => onOpenItem?.({ stepKey: item.key })}><strong>{item.title}</strong></button>
            <small>{item.key === ready.currentKey ? "현재 · " : ""}{item.state === "done" ? "점 업무 남음" : stateLabels[item.state]}</small>
          </div>
          {!!item.materialCount && <small className="duty-stage-attachment-count">단계 첨부 {item.materialCount}개</small>}
          {!!item.dots.length && <ul className="duty-stage-dots" aria-label={item.title + " 점 업무"}>
            {item.dots.map(dot => <li key={dot.key}>
              <div className="duty-stage-summary-row">
                <button type="button" aria-label={`${dot.target.linkId ? "연결 업무" : "점 업무"}로 이동 · ${dot.title}`} disabled={!onOpenItem} onClick={() => onOpenItem?.(dot.target)}>
                  {dot.important && <span role="img" aria-label="중요">★ </span>}{dot.title}
                </button>
                <small>{dot.completionUnknown ? "완료 기록 확인 필요" : dot.target.linkId ? "연결 업무" : "미완료"}</small>
              </div>
              {dot.date && <small><time dateTime={dot.date}>{dot.date}</time> 회차</small>}
              {dot.evidenceHint?.trim() && <p className="duty-stage-evidence-hint"><strong>자료 안내</strong> {dot.evidenceHint.trim()}</p>}
              {!!dot.materialCount && <small className="duty-stage-attachment-count">첨부파일 {dot.materialCount}개</small>}
            </li>)}
          </ul>}
        </li>)}
      </ol> : <p>{ready.stepCount === 0 ? "등록된 진행 단계가 없습니다." : "남은 진행 단계와 점 업무가 없습니다."}</p>}
    </>}
  </section>;
}
