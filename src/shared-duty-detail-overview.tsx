import type { CSSProperties } from "react";
import { dutyAssigneeLabel } from "./shared-duty-assignees";
import { dutyOwnerLabel } from "./shared-duty-calendar-colors";
import { dutyBudgetSummary, emptyDutyMetadata } from "./shared-duty-metadata";
import type { SharedDuty, SharedDutyDatePlan } from "./shared-staff-duty-api";
import type { WorkflowDotPlan } from "./staff-workflow-dot-plans-api";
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
  plans?: readonly Pick<WorkflowDotPlan, "caseId" | "occurrenceOn" | "stepKey" | "dotKey" | "done">[];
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
      unitProgress: ReturnType<typeof workflowUnitProgress> | null;
      done: number;
      total: number;
      current?: string;
      currentKey?: string;
      expenditure?: boolean | null;
    };

export function dutyStageSnapshot(entry: Case, occurrence?: Occurrence): DutyStageSnapshot {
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
  return {
    id: entry.id, dutyId: entry.dutyId, state: "ready",
    total, done, stepCount: steps.length, requirements, states, stages, dotCount,
    unitProgress: occurrence && !occurrenceDone ? null : workflowUnitProgress(steps, occurrenceDone),
    doneDots: occurrence && !occurrence.plans ? null : doneDots, dotDate: occurrence?.date,
    current: current?.title, currentKey: current?.key, expenditure: entry.expenditure,
  };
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


export function DutyStageProgressSummary({ taskId, caseId, stage, onOpenStage }: {
  taskId: string;
  caseId?: string;
  stage?: DutyStageSnapshot;
  onOpenStage?: (key: string) => void;
}) {
  if (!caseId || stage?.state !== "ready" || stage.id !== caseId || stage.dutyId !== taskId) return null;
  const { requirements, stages, currentKey } = stage;
  return <section className="duty-stage-summary" aria-label="업무 진행 요약">
    {stage.stepCount === 0 ? <p>등록된 진행 단계가 없습니다.</p> : <>
      <p className="duty-stage-diagram-count">전체 {stage.stepCount}단계</p>
      <ol className="duty-stage-diagram" aria-label="진행 단계 순서">
        {stages.map(item => <li key={item.key} data-stage-state={item.state} aria-current={item.key === currentKey ? "step" : undefined}>
          <span aria-hidden="true" />
          <strong>{item.title}</strong>
          <small>{item.key === currentKey ? "현재 · " : ""}{stateLabels[item.state]}</small>
        </li>)}
      </ol>
      <dl>
        <div>
          <dt>단계 구성</dt>
          <dd className="duty-stage-totals">
            <span>필수 {requirements.required}</span>
            {requirements.conditional > 0 && <span>조건부 {requirements.conditional}</span>}
            <span>선택 {requirements.optional}</span>
          </dd>
        </div>
        <div>
          <dt>점 업무</dt>
          <dd>
            {!stage.dotCount ? "등록된 점 업무 없음" : <>
              {stage.dotDate && <><time dateTime={stage.dotDate}>{stage.dotDate}</time> 회차 · </>}
              {stage.doneDots === null ? `계획 ${stage.dotCount}개 · 완료 기록 확인 필요` : `${stage.doneDots}/${stage.dotCount}개 완료`}
            </>}
          </dd>
        </div>
      </dl>
      {currentKey && onOpenStage && <button type="button" className="duty-stage-open"
        aria-label={`현재 단계 열기 · ${stage.current}`} onClick={() => onOpenStage(currentKey)}>
        <span className="duty-stage-open-label">현재 단계 열기 <strong>{stage.current}</strong></span>
        <span aria-hidden="true">›</span>
      </button>}
    </>}
  </section>;
}
