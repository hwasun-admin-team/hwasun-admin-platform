import type { CSSProperties } from "react";
import { dutyAssigneeLabel } from "./shared-duty-assignees";
import { dutyBudgetSummary, emptyDutyMetadata } from "./shared-duty-metadata";
import type { SharedDuty, SharedDutyDatePlan } from "./shared-staff-duty-api";
import { workflowCurrentStep, type WorkflowDetails } from "./staff-workflow-model";
import "./shared-duty-detail-overview.css";

type Case = WorkflowDetails["case"];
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
      done: number;
      total: number;
      current?: string;
      expenditure?: boolean | null;
    };

export function dutyStageSnapshot(entry: Case): DutyStageSnapshot {
  const required = entry.steps.filter(
    (step) => step.requirement === "required" && step.status !== "skipped" && step.status !== "not_applicable",
  );
  return {
    id: entry.id,
    dutyId: entry.dutyId,
    state: "ready",
    total: required.length,
    stepCount: entry.steps.length,
    dotCount: entry.steps.reduce((n, step) => n + (step.subtasks?.length ?? 0), 0),
    done: required.filter((step) => step.status === "done").length,
    current: workflowCurrentStep(entry.steps)?.title,
    expenditure: entry.expenditure,
  };
}

const date = new Intl.DateTimeFormat("ko-KR", { dateStyle: "long", timeZone: "Asia/Seoul" });
function showDate(day: string) {
  return <time dateTime={day}>{date.format(new Date(day))}</time>;
}

export function DutyDetailOverview({
  task,
  title,
  completed,
  schedule,
  startTime,
  endTime,
  caseId,
  stage,
  workflowStatus,
}: {
  task: SharedDuty;
  title: string;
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
  const failed = scope?.state === "error";
  const percent = resolved?.total ? Math.round((100 * resolved.done) / resolved.total) : null;
  const status = completed ? "완료" : "진행 중";
  const caption =
    (!caseId && workflowStatus) ||
    (loading
      ? "단계 확인 중"
      : failed
        ? "단계 조회 불가"
        : resolved?.total
          ? `필수 ${resolved.done}/${resolved.total}단계 완료`
          : "적용할 필수 단계 없음");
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
      <div className="duty-detail-stage-progress" role="group" aria-label="필수 단계 진행 상황">
        {percent !== null ? (
          <div
            className="duty-detail-progress-ring"
            role="progressbar"
            aria-label="필수 단계 진행률"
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
        <strong className="duty-detail-title">{title}</strong>
        <dl>
          <div>
            <dt>주관 팀</dt>
            <dd>{metadata.leadTeam ?? "미지정"}</dd>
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
