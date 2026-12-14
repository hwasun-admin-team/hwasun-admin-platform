import { useId, useState } from "react";
import { dutyAssigneeLabel, isDutyAssignedTo } from "./shared-duty-assignees";
import { dutyCalendarOccurrences } from "./shared-duty-calendar-layout";
import { calendarDotSignals, dotDeadlineLabel, matchesCalendarSignals, type CalendarSignalFilters } from "./shared-duty-calendar-signals";
import { createDutySearch } from "./shared-duty-search";
import type { SharedDuty, SharedDutyList } from "./shared-staff-duty-api";
import { dutyDateAdd } from "./staff-duty-progress";
import type { WorkflowCaseSummary } from "./staff-workflow-model";
import { WorkflowActionIcon } from "./workflow-action-button";

// Keep the team scope separate from explicitly assigned work. A request,
// co-assignment or lead-team label alone cannot establish team visibility.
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
  interval: { dueOn: string | null; occurrenceOn?: string };
};

// Sharing the whole duty adds a co-assignment, even when it is not team-visible.
// Neither a DOT request nor access to a handoff grants access to the parent.
export function calendarSharedSources(tasks: readonly SharedDuty[], team: readonly SharedDuty[], actorId: string) {
  const sources = new Map(team.map(task => [task.id, task]));
  for (const task of tasks) {
    if (task.assigneeId !== actorId && isDutyAssignedTo(task, actorId)) sources.set(task.id, task);
  }
  return [...sources.values()];
}

export function receivedCalendarRows(tasks: readonly SharedDuty[], actorId: string, today: string, date: string,
  filters: CalendarSignalFilters, filterTask?: (task: SharedDuty) => boolean): SharedRow[] {
  return tasks.flatMap(task => {
    if (task.assigneeId === actorId || task.completedAt || filterTask && !filterTask(task)) return [];
    // Show each parent once. For repeated work prefer the selected occurrence,
    // otherwise the next visible occurrence (at most one monthly cycle away).
    let dueOn = task.dueOn;
    let occurrenceOn: string | undefined;
    if (task.calendar?.recurring) {
      const selected = dutyCalendarOccurrences(task, undefined, { start: date, end: date })
        .find(item => item.from <= date && date <= item.through);
      const occurrence = selected ?? dutyCalendarOccurrences(task, undefined, { start: today, end: dutyDateAdd(today, 31) })
        .filter(item => item.through >= today).sort((a, b) => a.from.localeCompare(b.from))[0];
      if (occurrence) {
        occurrenceOn = selected ? date : occurrence.occurrenceOn ?? occurrence.through;
        dueOn = occurrence.dueOn;
      } else if (task.calendar.repeat) dueOn = null;
    }
    if (!matchesCalendarSignals(filters, task.metadata?.leadTeam ?? null, calendarDotSignals(dueOn, today, false, actorId))) return [];
    return [{ entry: { task, title: task.title }, interval: { dueOn, occurrenceOn } }];
  }).sort((a, b) => Number(isDutyAssignedTo(b.entry.task, actorId)) - Number(isDutyAssignedTo(a.entry.task, actorId)) ||
    (a.interval.dueOn ?? "9999").localeCompare(b.interval.dueOn ?? "9999") ||
    a.entry.title.localeCompare(b.entry.title, "ko") || a.entry.task.id.localeCompare(b.entry.task.id));
}

const day = new Intl.DateTimeFormat("ko-KR", { month: "long", day: "numeric", timeZone: "UTC" });

export function CalendarSharedSummary({ date, today, rows, received, actorId, cases, compact, busy, open, onHandoffs, onRequests }: {
  date: string; today: string; rows: readonly SharedRow[]; received: readonly SharedRow[]; actorId: string;
  compact: boolean; busy: boolean; cases?: ReadonlyMap<string, WorkflowCaseSummary>;
  open?: (id: string, child: number | undefined, opener: HTMLButtonElement, date?: string, action?: "stage") => void;
  onHandoffs?: () => void; onRequests?: () => void;
}) {
  const list = useId();
  const [expanded, setExpanded] = useState(false);
  const [inbox, setInbox] = useState(false);
  const [query, setQuery] = useState("");
  const [role, setRole] = useState("all");
  const assignedCount = received.filter(row => isDutyAssignedTo(row.entry.task, actorId)).length;
  const mixed = assignedCount > 0 && assignedCount < received.length;
  const match = inbox && createDutySearch(query);
  const visible = !inbox ? rows : received.filter(({entry}) =>
    (!mixed || role === "all" || isDutyAssignedTo(entry.task, actorId) === (role === "assigned")) &&
    (!match || match(entry.title, dutyAssigneeLabel(entry.task))));
  const heading = <><WorkflowActionIcon icon="share" /><span>공유 업무</span>
    <span className="calendar-shared-count">{visible.length}건</span>
    {inbox ? <span className="calendar-shared-range">모든 날짜</span> : <time dateTime={date}>{day.format(new Date(date))}</time>}</>;
  return <section className="shared-calendar-sidebar-card calendar-shared-summary" aria-label={inbox ? "받은 공유 업무" : "선택일 공유 업무"}>
    <h4>{compact ? <button type="button" className="calendar-shared-toggle" aria-controls={list}
      aria-expanded={expanded} onClick={() => setExpanded(value => !value)}>{heading}</button> : heading}</h4>
    <div id={list} hidden={compact && !expanded}>
      <p className="calendar-shared-purpose">일정과 진행 상황을 함께 봅니다.</p>
      <div className="calendar-shared-scopes" role="group" aria-label="공유 업무 범위">
        <button type="button" aria-pressed={!inbox} onClick={() => setInbox(false)}>선택일</button>
        <button type="button" aria-pressed={inbox} onClick={() => setInbox(true)}>받은 업무 <span>{received.length}</span></button>
      </div>
      {inbox && (onHandoffs || onRequests) && <div className="calendar-shared-links">
        {onHandoffs && <button type="button" onClick={onHandoffs}>단계 인계<small>접수·전달</small></button>}
        {onRequests && <button type="button" onClick={onRequests}>협조 요청<small>답변·제출</small></button>}
      </div>}
      {inbox && mixed && <select className="calendar-shared-search" aria-label="공유 유형" value={role}
        onChange={event => setRole(event.currentTarget.value)}>
        <option value="all">받은 업무 전체 ({received.length})</option>
        <option value="assigned">공동 담당 ({assignedCount})</option>
        <option value="team">팀 공유 ({received.length - assignedCount})</option>
      </select>}
      {inbox && (received.length > 4 || query) && <input className="calendar-shared-search" aria-label="받은 업무 검색"
        type="search" placeholder="업무명 또는 담당자" maxLength={160} value={query} onChange={event => setQuery(event.currentTarget.value)} />}
      {visible.length ? <ul key={inbox ? "inbox" : date} className="shared-calendar-sidebar-list">
        {visible.map(({entry: {task, title, childIndex}, interval: {dueOn, occurrenceOn}}) => {
          const deadline = dotDeadlineLabel(calendarDotSignals(dueOn, today, false, actorId));
          const assigned = task.assigneeId !== actorId && isDutyAssignedTo(task, actorId);
          const stage = childIndex === undefined && cases?.get(task.id)?.status === "open" &&
            (!inbox || !task.calendar?.recurring || !!occurrenceOn);
          return <li key={task.id + ":" + (childIndex ?? "parent")}>
            <button type="button" disabled={busy || !open} aria-haspopup="dialog"
              onClick={event => open?.(task.id, childIndex, event.currentTarget, inbox ? occurrenceOn : date, stage ? "stage" : undefined)}>
              <span className="calendar-shared-route">
                <span data-assigned={assigned || undefined}>{assigned ? "공동 담당" : task.assigneeId === actorId ? "내 담당" : "팀 공유"}</span>
                <span>{stage ? "진행 단계" : "상세 보기"}<WorkflowActionIcon icon="expand" /></span>
              </span>
              <strong>{title}</strong>
              <span className="calendar-shared-owner">담당 {dutyAssigneeLabel(task)}</span>
              <span className="calendar-shared-schedule">
                <span data-due={dueOn && dueOn < today ? "overdue" : dueOn === today ? "today" : undefined}>{deadline || "진행 중"}</span>
                {dueOn ? <time dateTime={dueOn}>{day.format(new Date(dueOn))}{!deadline && " 마감"}</time>
                  : occurrenceOn ? <time dateTime={occurrenceOn}>{day.format(new Date(occurrenceOn))} 회차</time> : "마감 미정"}
              </span>
            </button>
          </li>;
        })}
      </ul> : <p>{!inbox ? "선택한 날에 진행 중인 공유 업무가 없습니다." : match ? "검색 결과가 없습니다." : "진행 중인 받은 업무가 없습니다."}</p>}
    </div>
  </section>;
}
