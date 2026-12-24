import type { ComponentProps } from "react";
import type { WorkflowStepStatus } from "./staff-workflow-model";
import { WorkflowActionIcon } from "./workflow-action-button";
import "./calendar-state-chip.css";

export type CalendarTone = "done" | "action" | "info" | "late" | "muted";
export function calendarStageTone(status: WorkflowStepStatus | "excluded"): CalendarTone {
  return status === "done" ? "done" : status === "waiting" ? "action" : status === "active" ? "info" : "muted";
}
const defaults = {
  done: "check", action: "bellOn", info: "calendar", late: "alert", muted: "clock",
} as const;

export function CalendarStateChip({ tone, icon = defaults[tone], className = "", children, ...props }: ComponentProps<"span"> & {
  tone: CalendarTone;
  icon?: ComponentProps<typeof WorkflowActionIcon>["icon"] | false;
}) {
  return <span {...props} className={"calendar-state-chip " + className} data-cal-tone={tone}>
    {icon && <WorkflowActionIcon icon={icon} />}{children}
  </span>;
}
