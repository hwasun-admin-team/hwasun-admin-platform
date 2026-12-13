import { useId, useState } from "react";
import { dutyAssigneeLabel, isDutyAssignedTo } from "./shared-duty-assignees";
import { calendarDotSignals, dotDeadlineLabel } from "./shared-duty-calendar-signals";
import type { SharedDuty, SharedDutyList } from "./shared-staff-duty-api";
import { WorkflowActionIcon } from "./workflow-action-button";

// Start with the server-authorized list. A request, co-assignment or lead-team
// label alone is not proof that a different team's work can appear in this card.
export function calendarSharedDuties(
  tasks: readonly SharedDuty[], actorId: string, manager: boolean,
  team: string | null | undefined, people: SharedDutyList["assignees"] = [], assignee = "",
) {
  const peers = new Set(people.filter(person => team && person.team === team).map(person => person.id));
  return tasks.filter(task => task.visibility === "team" &&
    (manager || task.assigneeId === actorId || peers.has(task.assigneeId)) &&
    (!assignee || isDutyAssignedTo(task, assignee)));
}

type SharedRow = {
  entry: { task: SharedDuty; title: string; childIndex?: number };
  interval: { dueOn: string | null; overdue?: boolean };
};

const day = new Intl.DateTimeFormat("ko-KR", { month: "long", day: "numeric", timeZone: "UTC" });

export function CalendarSharedSummary({ date, today, rows, compact, busy, open }: {
  date: string; today: string; rows: readonly SharedRow[]; compact: boolean; busy: boolean;
  open?: (id: string, child: number | undefined, opener: HTMLButtonElement, date: string) => void;
}) {
  const list = useId();
  const [expanded, setExpanded] = useState(false);
  const heading = <><WorkflowActionIcon icon="share" /><span>공유 업무</span>
    <span className="calendar-shared-count">{rows.length}건</span>
    <time dateTime={date}>{day.format(new Date(date))}</time></>;
  return <section className="shared-calendar-sidebar-card calendar-shared-summary" aria-label="선택일 공유 업무">
    <h4>{compact ? <button type="button" className="calendar-shared-toggle" aria-controls={list}
      aria-expanded={expanded} onClick={() => setExpanded(value => !value)}>{heading}</button> : heading}</h4>
    <div id={list} hidden={compact && !expanded}>
      {rows.length ? <ul className="shared-calendar-sidebar-list">
        {rows.map(({entry: {task, title, childIndex}, interval: {dueOn, overdue}}) => {
          const deadline = dotDeadlineLabel(calendarDotSignals(dueOn, today, false, task.assigneeId));
          return <li key={task.id + ":" + (childIndex ?? "parent")}>
            <button type="button" disabled={busy || !open} aria-haspopup="dialog"
              onClick={event => open?.(task.id, childIndex, event.currentTarget, date)}>
              <strong>{title}</strong>
              <span className="calendar-shared-owner">담당 {dutyAssigneeLabel(task)}</span>
              <span className="calendar-shared-schedule">
                <span data-due={overdue ? "overdue" : dueOn === today ? "today" : undefined}>{deadline || "진행 중"}</span>
                {dueOn ? <time dateTime={dueOn}>{day.format(new Date(dueOn))}{!deadline && " 마감"}</time> : "마감 미정"}
              </span>
            </button>
          </li>;
        })}
      </ul> : <p>선택한 날에 진행 중인 공유 업무가 없습니다.</p>}
    </div>
  </section>;
}
