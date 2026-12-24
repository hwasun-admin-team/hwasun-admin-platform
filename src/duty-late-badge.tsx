import type { SharedDuty } from "./shared-staff-duty-api";
import { dotDeadlineLabel, type DutyDeadline, isDotCooperation } from "./shared-duty-calendar-signals";
import type { WorkflowDotPlan } from "./staff-workflow-dot-plans-api";
import { WorkflowActionIcon } from "./workflow-action-button";

export type LateCategory = "shared" | "cooperation";
export function lateCategory(task?: SharedDuty, plan?: WorkflowDotPlan): LateCategory | undefined {
  if (isDotCooperation(plan)) return "cooperation";
  if (task?.visibility === "team" || task?.coAssignees?.length || task?.assignmentRole === "coassignee") return "shared";
}

export function DutyLateBadge({ days, className = "" }: { days: number | null; className?: string }) {
  if (!days) return null;
  return <span className={"duty-late-badge " + className} data-deadline="overdue">
    <WorkflowActionIcon icon="clock" />{days}일 경과
  </span>;
}

export function DueTodayMark() {
  return <svg className="duty-today-mark" width="12" height="14" viewBox="0 0 12 14" aria-hidden="true">
    <rect width="12" height="14" rx="3" fill="var(--duty-today-ink)" />
    <path d="M6 3v4.5" stroke="white" strokeWidth="2.2" strokeLinecap="round"/>
    <circle cx="6" cy="11" r="1.2" fill="white"/>
  </svg>;
}

export function DutyDeadlineBadge({ state, className = "" }: { state: DutyDeadline; className?: string }) {
  if (!state.deadline || state.daysLeft === null) return null;
  if (state.deadline === "overdue") return <DutyLateBadge days={-state.daysLeft} className={className} />;
  return <span className={"duty-due-badge " + className} data-deadline="soon" data-days-left={state.daysLeft}
    data-cal-tone={state.daysLeft === 0 ? "action" : "info"}>
    {state.daysLeft === 0 ? <DueTodayMark /> : <WorkflowActionIcon icon="clock" />}{dotDeadlineLabel(state)}
  </span>;
}

export function LateCategoryLabel({ category, joint }: { category?: LateCategory; joint?: boolean }) {
  if (!category) return null;
  return <span className="duty-late-category" data-category={category}>
    {category === "cooperation" ? "협조" : joint ? "공동 담당" : "공유"}
  </span>;
}
