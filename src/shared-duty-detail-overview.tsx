import type { CSSProperties } from "react";
import { calendarPersonalDone, dutyDeadline } from "./shared-duty-calendar-signals";
import { DutyDeadlineBadge } from "./duty-late-badge";
import { seoulToday } from "./directory-presentation";
import { dutyAssigneeLabel } from "./shared-duty-assignees";
import { dutyOwnerLabel } from "./shared-duty-calendar-colors";
import { CalendarStateChip, calendarStageTone } from "./calendar-state-chip";
import { dutyBudgetSummary, emptyDutyMetadata } from "./shared-duty-metadata";
import type { SharedDuty, SharedDutyDatePlan } from "./shared-staff-duty-api";
import type { WorkflowDotPlan } from "./staff-workflow-dot-plans-api";
import type { StaffWorkflowFile } from "./staff-workflow-files-api";
import type { WorkflowFlowLink } from "./staff-workflow-flow";
import { materialPerDay, needsNewMaterial } from "./duty-material-reminder";
import type { PendingRows } from "./dot-material-status";
import { projectCalendarTimeline } from "./shared-duty-calendar-timeline";
import { WorkflowDotCompletionButton, WorkflowDotMark } from "./staff-workflow-dot-actions";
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
  pending?: PendingRows;
  files: readonly StaffWorkflowFile[] | null;
  links: readonly WorkflowFlowLink[] | null;
};
export type DutyStageTarget = { stepKey: string; dotKey?: string; linkId?: string };
export type DutyDotTarget = { stepKey: string; dotKey: string };
type PendingDot = {
  key: string;
  title: string;
  target: DutyStageTarget;
  done: boolean;
  color?: string;
  important?: boolean;
  evidenceHint?: string;
  date?: string | null;
  materialCount: number | null;
  completionUnknown: boolean;
};
type PendingStage = {
  key: string;
  title: string;
  position: number;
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
      includesDots: boolean;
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

export function dutyStageSnapshot(entry: Case, occurrence?: Occurrence, materials?: OverviewMaterials, retainedDot?: DutyDotTarget): DutyStageSnapshot {
  const requirements = { required: 0, conditional: 0, optional: 0 };
  const states = { done: 0, active: 0, waiting: 0, pending: 0, excluded: 0 };
  const occurrenceDone = occurrence?.plans ? workflowOccurrenceDotCompletion(entry.id, occurrence.date, occurrence.plans) : undefined;
  const steps = occurrenceDone ? entry.steps.map(step => ({ ...step, status: workflowOccurrenceStepStatus(step, occurrenceDone) })) : entry.steps;
  const stages: { key: string; title: string; state: StageState }[] = [];
  let done = 0, total = 0, dotCount = 0, doneDots = 0;
  let includesDots = false;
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
      if (state !== "excluded") includesDots = true;
      dotCount++;
      if (occurrenceDone ? occurrenceDone(step, dot) : dot.done) doneDots++;
    }
  }
  const current = entry.status === "open" ? workflowCurrentStep(steps) : undefined;
  const pending = entry.status === "open" ? pendingStages(entry, steps, occurrence, occurrenceDone, materials, retainedDot) : [];
  const currentIndex = steps.findIndex(step => step.key === current?.key);
  const precedingSteps = new Set((currentIndex < 0 ? steps : steps.slice(0, currentIndex)).map(step => step.key));
  const recommendedStageKeys = new Set(pending.filter(item =>
    item.key === current?.key || item.state === "active" || item.state === "waiting" ||
    precedingSteps.has(item.key) && item.dots.some(dot => !dot.done && !dot.completionUnknown),
  ).map(item => item.key));
  return {
    id: entry.id, dutyId: entry.dutyId, state: "ready",
    total, done, stepCount: steps.length, requirements, states, stages, dotCount, includesDots, pending, recommendedStageKeys,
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
  retainedDot?: DutyDotTarget,
): PendingStage[] {
  // On a recurring date, stage-level files are reference materials. DOT files and
  // completion come from the plans for that exact case and date.
  const relevantPlans = occurrence?.plans?.filter(plan => plan.caseId === entry.id && plan.occurrenceOn === occurrence.date);
  const stepsForDate = occurrenceDone ? steps.map(step => ({
    ...step, subtasks: step.subtasks?.map(dot => ({ ...dot, done: occurrenceDone(step, dot) })),
  })) : steps;
  const files = materials?.files ?? [];
  // Keep a once-only requirement visible across dates, without treating a
  // different day's submission as the current date's evidence.
  const projectedFiles = occurrence
    ? [...new Map([...files.filter(file => {
        if (!file.dotKey) return true;
        const dot = steps.find(s => s.key === file.stepKey)?.subtasks?.find(d => d.key === file.dotKey);
        return needsNewMaterial(dot?.evidenceHint) && !materialPerDay(dot?.evidenceHint);
      }), ...(relevantPlans?.flatMap(plan => plan.files ?? []) ?? [])].map(file => [file.id, file])).values()]
    : materials?.files ?? null;
  const timeline = projectCalendarTimeline({ ...entry, steps: stepsForDate }, projectedFiles, materials?.links ?? [],
    materials?.pending, occurrence?.date);
  const pending: PendingStage[] = [];
  for (const [index, stage] of timeline.stages.entries()) {
    if (stage.status === "skipped" || stage.status === "not_applicable") continue;
    const dots: PendingDot[] = [];
    for (const dot of stage.dots) {
      const completionUnknown = !!occurrence && !relevantPlans && !dot.linked;
      const key = dot.key.slice(5);
      const done = dot.done && !completionUnknown;
      const retained = !dot.linked && retainedDot?.stepKey === stage.key && retainedDot?.dotKey === key;
      if (done && !retained) continue;
      const target = dot.linked ? { stepKey: stage.key, linkId: key } : { stepKey: stage.key, dotKey: key };
      dots.push({
        key: dot.key, title: dot.title, target, done, color: dot.color, important: dot.important,
        evidenceHint: (dot.materialPending || dot.materialCaption) && !completionUnknown ? [dot.materialPending && "자료 등록 필요", dot.materialCaption, dot.evidenceHint].filter(Boolean).join(" · ") : dot.evidenceHint, date: dot.date,
        materialCount: (dot.linked || (occurrence ? !!relevantPlans : materials?.files != null)) ? dot.files.length : null,
        completionUnknown,
      });
    }
    if (stage.status !== "done" || dots.length) {
      pending.push({ key: stage.key, title: stage.title, state: stage.status, position: index + 1,
        materialCount: materials?.files == null ? null : stage.files.length, dots });
    }
  }
  return pending;
}

const date = new Intl.DateTimeFormat("ko-KR", { dateStyle: "long", timeZone: "Asia/Seoul" });
const monthDay = new Intl.DateTimeFormat("ko-KR", { month: "long", day: "numeric", timeZone: "Asia/Seoul" });
function showDate(day: string, start?: string) {
  const format = start?.slice(0, 4) === day.slice(0, 4) ? monthDay : date;
  return <time dateTime={day}>{format.format(new Date(day))}</time>;
}

export function DutyDetailOverview({
  task,
  completed,
  schedule,
  occurrenceOn,
  startTime,
  endTime,
  caseId,
  stage,
  workflowStatus,
  onGoToStep,
  locked,
}: {
  task: SharedDuty;
  completed: boolean;
  schedule: SharedDutyDatePlan;
  occurrenceOn?: string;
  startTime?: string | null;
  endTime?: string | null;
  caseId?: string;
  stage?: DutyStageSnapshot;
  workflowStatus?: string;
  onGoToStep?: (target: DutyStageTarget) => void;
  locked?: boolean;
}) {
  const scope = caseId && stage?.id === caseId ? stage : undefined;
  const resolved = scope?.state === "ready" && scope.dutyId === task.id ? scope : undefined;
  const loading = !!caseId && (!scope || scope.state === "loading");
  const failed = scope?.state === "error" || scope?.state === "ready" && scope.dutyId !== task.id;
  const units = resolved?.unitProgress;
  const percent = units?.total ? (units.done === units.total ? 100 : Math.min(99, Math.round((100 * units.done) / units.total))) : null;
  const stepKey = !completed && onGoToStep ? resolved?.currentKey : undefined;
  const caption =
    (loading
      ? "단계 확인 중"
      : failed
        ? "단계 조회 불가"
        : units?.total
          ? `${units.done}/${units.total}개 완료`
          : resolved?.unitProgress === null ? "이 회차의 완료 기록 확인 중" : "진행률을 계산할 업무 없음");
  const current =
    (!caseId && (workflowStatus ? (workflowStatus.includes("확인하는 중") ? "단계 확인 중" : "단계 확인 필요") : completed ? "완료" : "단계 없이 진행")) || (loading ? "확인 중" : failed ? "조회 불가" : resolved?.current || "없음");
  const metadata = task.metadata ?? emptyDutyMetadata;
  const budget =
    metadata.expenditure == null && resolved?.expenditure != null
      ? { ...metadata, expenditure: resolved.expenditure }
      : metadata;
  const { startOn: start, dueOn: end } = schedule;
  // An automatic repeat's base date is not the deadline of the selected occurrence.
  const today = seoulToday();
  const deadline = !completed && !calendarPersonalDone(task) && end && (!schedule.repeat || occurrenceOn === end) ? end : null;
  const times = startTime && endTime ? `${startTime}–${endTime}` : startTime ? `시작 ${startTime}` : endTime ? `종료 ${endTime}` : "";
  return (
    <div className="duty-detail-overview" data-without-progress={percent === null || undefined}>
      {percent !== null && <div className="duty-detail-stage-progress" role="group" aria-label="업무 진행 상황">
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
        <small>{caption}{resolved?.includesDots && <span>점 업무 포함</span>}</small>
      </div>}
      <div className="duty-detail-overview-body">
        <dl>
          <div className="duty-current-step">
            <dt>현재 단계</dt>
            <dd>{stepKey && onGoToStep ?
              <button type="button" aria-label={current + " 단계로 이동"} disabled={locked}
                onClick={() => onGoToStep({ stepKey })}>
                <span>{current}</span><span aria-hidden="true">이동</span>
              </button> : (percent === null && caseId && (loading || failed) ? caption : current)}
              {percent === null && caseId && !loading && !failed && <small className="duty-progress-note">{caption}</small>}</dd>
          </div>
          <div>
            <dt>담당자</dt>
            <dd>{dutyAssigneeLabel(task)}</dd>
          </div>
          <div>
            <dt>{start && end && start !== end ? "기간" : end ? "마감" : "일정"}</dt>
            <dd className="duty-detail-dates">
              {start && end && start !== end ? (
                <>
                  {showDate(start)} {startTime} – <span>{showDate(end, start)} {endTime} 마감</span>
                </>
              ) : end ? (
                showDate(end)
              ) : start ? (
                <>시작 {showDate(start)}</>
              ) : (
                "미정"
              )}
              {!(start && end && start !== end) && times && <> · <span>{times}</span></>}
              {deadline && deadline < today && <CalendarStateChip className="duty-deadline-overdue" tone="late">기한 지남</CalendarStateChip>}
              {deadline && deadline >= today && <DutyDeadlineBadge state={dutyDeadline(deadline, today)}
                className={deadline === today ? "duty-deadline-today" : ""} />}
            </dd>
          </div>
          {dutyOwnerLabel(task) && <div>
            <dt>주관</dt>
            <dd>{dutyOwnerLabel(task)}</dd>
          </div>}
          {budget.expenditure != null && <div>
            <dt>예산·결제</dt>
            <dd>{dutyBudgetSummary(budget)}</dd>
          </div>}
        </dl>
      </div>
    </div>
  );
}


export function DutyStageProgressSummary({ taskId, caseId, stage, onOpenItem, completionFor, completionLocked }: {
  taskId: string;
  caseId: string;
  stage?: DutyStageSnapshot;
  onOpenItem?: (target: DutyStageTarget) => void;
  completionFor?: (target: DutyDotTarget) => (() => void) | undefined;
  completionLocked: boolean;
}) {
  const scope = stage?.id === caseId ? stage : undefined;
  const ready = scope?.state === "ready" && scope.dutyId === taskId ? scope : undefined;
  return <section className="duty-stage-summary" aria-label="업무 진행 요약">
    {!ready ? <p role="status">{!scope || scope.state === "loading" ? "진행 단계를 확인하고 있습니다." : "진행 단계를 확인할 수 없습니다."}</p> : <>
      {ready.dotDate && <p className="duty-stage-diagram-count"><time dateTime={ready.dotDate}>{ready.dotDate}</time> 회차</p>}
      {!ready.linksAvailable && <p className="duty-stage-diagram-count">연결 업무 목록은 아직 확인되지 않았습니다.</p>}
      {ready.pending.length ? <ol className="workflow-timeline duty-stage-diagram" aria-label="진행 단계 순서" role="list">
        {ready.pending.map(item => {
          const current = item.key === ready.currentKey;
          const dotsLeft = item.state === "done" && item.dots.some(dot => !dot.done);
          return <li key={item.key} data-stage-status={item.state} aria-current={current ? "step" : undefined}>
            <span className="workflow-stage-marker" aria-label={item.position + "단계"}>
              <span className="workflow-marker-number">{item.position}</span>
              {item.state === "done" && <span className="workflow-marker-check" aria-hidden="true">✓</span>}
            </span>
            <div className="workflow-timeline-card">
              <div className="duty-stage-summary-row">
                <button type="button" className="duty-stage-title" aria-label={`단계로 이동 · ${item.title}`} disabled={!onOpenItem}
                  onClick={() => onOpenItem?.({ stepKey: item.key })}><strong>{item.title}</strong></button>
                <CalendarStateChip className="workflow-step-status" data-status={item.state}
                  tone={dotsLeft ? "action" : calendarStageTone(item.state)}>
                  {current ? "현재 · " : ""}{dotsLeft ? "점 업무 남음" : stateLabels[item.state]}
                </CalendarStateChip>
              </div>
              {!!item.materialCount && <small className="duty-stage-attachment-count">단계 첨부 {item.materialCount}개</small>}
              {!!item.dots.length && <div className="workflow-timeline-branches">
                <ul className="workflow-timeline-branch-list duty-stage-dots" aria-label={item.title + " 점 업무"} role="list">
                  {item.dots.map(dot => {
                    const { stepKey, dotKey, linkId } = dot.target;
                    const toggle = dotKey && !dot.completionUnknown ? completionFor?.({ stepKey, dotKey }) : undefined;
                    return <li key={dot.key} className="workflow-timeline-branch" data-done={dot.done || undefined}>
                      <button type="button" className="workflow-timeline-branch-label duty-stage-title"
                        aria-label={`${linkId ? "연결 업무" : "점 업무"}로 이동 · ${dot.title}`} disabled={!onOpenItem}
                        onClick={() => onOpenItem?.(dot.target)}>
                        <WorkflowDotMark color={dot.color} important={dot.important} />
                        <strong className="workflow-timeline-branch-text">{dot.title}</strong>
                      </button>
                      {toggle ? <div className="workflow-controls workflow-timeline-branch-actions">
                        <WorkflowDotCompletionButton title={dot.title} done={dot.done} disabled={completionLocked}
                          onToggle={toggle} context="진행 요약도" />
                      </div> : <small className="duty-stage-dot-status">
                        {dot.completionUnknown ? "완료 기록 확인 필요" : linkId ? "연결 업무" : dot.done ? "완료" : "미완료"}
                      </small>}
                      {dot.date && <small className="duty-stage-dot-detail"><time dateTime={dot.date}>{dot.date}</time> 회차</small>}
                      {dot.evidenceHint?.trim() && <p className="workflow-dot-preparation"><strong>자료 안내</strong> {dot.evidenceHint.trim()}</p>}
                      {!!dot.materialCount && <small className="duty-stage-dot-detail">첨부파일 {dot.materialCount}개</small>}
                    </li>;
                  })}
                </ul>
              </div>}
            </div>
          </li>;
        })}
      </ol> : <p>{ready.stepCount === 0 ? "등록된 진행 단계가 없습니다." : "남은 진행 단계와 점 업무가 없습니다."}</p>}
    </>}
  </section>;
}
