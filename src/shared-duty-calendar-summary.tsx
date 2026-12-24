import { WorkReceiptMark } from "./work-response";
import { useWorkReceipts } from "./work-receipts";
import { workingReceipt } from "./receipt-action";
import { useId, useState } from "react";
import { CalendarPanelHelp } from "./calendar-panel-help";
import { dutyAssigneeLabel, isDutyAssignedTo } from "./shared-duty-assignees";
import { dutyCalendarInterval, dutyCalendarOccurrences } from "./shared-duty-calendar-layout";
import { DutyDeadlineBadge } from "./duty-late-badge";
import { CalendarDoneMark } from "./shared-duty-calendar-signal-controls";
import { calendarDotSignals, calendarPersonalDone, matchesCalendarSignals, type CalendarSignalFilters } from "./shared-duty-calendar-signals";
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
  interval: { dueOn: string | null; occurrenceOn?: string; startOn?: string };
};

// Sharing the whole duty adds a co-assignment, even when it is not team-visible.
// Neither a DOT request nor access to a handoff grants access to the parent.
export function calendarSharedSources(tasks: readonly SharedDuty[], team: readonly SharedDuty[], actorId: string) {
  const sources = new Map(team.filter(task => task.visibility === "team").map(task => [task.id, task]));
  for (const task of tasks) {
    if (task.assigneeId !== actorId && isDutyAssignedTo(task, actorId)) sources.set(task.id, task);
  }
  return [...sources.values()];
}

// The received tab is a preparation list. Its dates follow the Seoul day,
// independently of the day picked on the calendar or the visible month.
function upcomingInterval(task: SharedDuty, today: string): SharedRow["interval"] | null {
  const original = dutyCalendarInterval(task);
  const placements = task.datePresence?.filter(p => p.childIndex == null && p.visible && p.date >= today &&
    !task.completedOccurrences?.[p.date]).map(p => p.date).sort();
  const extra = placements?.[0];
  if (!original) return extra ? { dueOn: null, occurrenceOn: extra } : { dueOn: null };
  if (!task.calendar?.recurring || !task.calendar.repeat) {
    if (task.dueOn && task.dueOn < today) return null;
    return { dueOn: task.dueOn, ...(original.from !== task.dueOn && { startOn: original.from }) };
  }

  // The longest gap between scheduled days is one monthly cycle. Each
  // empty cycle before the end of the series must consume an exclusion
  // or a completed date. Never expand the entire lifetime of a repeat.
  const until = task.calendar.repeatRule?.until;
  let start = today;
  let remaining = (task.datePresence?.length ?? 0) + Object.keys(task.completedOccurrences ?? {}).length + 1;
  while (remaining-- > 0 && (!until || start <= until)) {
    const end = dutyDateAdd(start < original.through ? original.through : start, 31);
    const next = dutyCalendarOccurrences(task, undefined, {start, end})
      .filter(item => item.through >= start && !task.completedOccurrences?.[item.occurrenceOn ?? item.through])
      .sort((a, b) => a.from.localeCompare(b.from))[0];
    if (next) {
      const occurrenceOn = next.occurrenceOn ?? next.through;
      return { dueOn: next.dueOn, occurrenceOn, ...(next.from !== occurrenceOn && { startOn: next.from }) };
    }
    start = dutyDateAdd(end, 1);
  }
  return extra ? { dueOn: null, occurrenceOn: extra } : null;
}

// The separate Today window retains today's completions and overdue work.
function todayInterval(task: SharedDuty, today: string): SharedRow["interval"] {
  if (task.calendar?.recurring) {
    const next = dutyCalendarOccurrences(task, undefined, { start: today, end: dutyDateAdd(today, 31) })
      .filter(item => item.through >= today && !task.completedOccurrences?.[item.occurrenceOn ?? item.through])
      .sort((a, b) => a.from.localeCompare(b.from))[0];
    if (next) return { dueOn: next.dueOn, occurrenceOn: next.from <= today ? today : next.occurrenceOn ?? next.through };
    if (task.calendar.repeat) return { dueOn: null };
  }
  return { dueOn: task.dueOn };
}

export function receivedCalendarRows(tasks: readonly SharedDuty[], actorId: string, today: string, scope: "upcoming" | "today",
  filters: CalendarSignalFilters, filterTask?: (task: SharedDuty) => boolean): SharedRow[] {
  const upcoming = scope === "upcoming";
  const schedule = ({interval}: SharedRow) => {
    const date = interval.startOn ?? interval.occurrenceOn ?? interval.dueOn;
    return !date ? "" : date < today ? today : date;
  };
  return tasks.flatMap<SharedRow>(task => {
    if (task.assigneeId === actorId || task.completedAt || (upcoming && calendarPersonalDone(task)) ||
        (filterTask && !filterTask(task))) return [];
    const interval = upcoming ? upcomingInterval(task, today) : todayInterval(task, today);
    if (!interval || !matchesCalendarSignals(filters, task.metadata?.leadTeam ?? null,
      calendarDotSignals(interval.dueOn, today, calendarPersonalDone(task), actorId))) return [];
    return [{ entry: { task, title: task.title }, interval }];
  }).sort((a, b) => (upcoming ? schedule(a).localeCompare(schedule(b)) :
    Number(calendarPersonalDone(a.entry.task)) - Number(calendarPersonalDone(b.entry.task))) ||
    Number(isDutyAssignedTo(b.entry.task, actorId)) - Number(isDutyAssignedTo(a.entry.task, actorId)) ||
    (a.interval.dueOn ?? "9999").localeCompare(b.interval.dueOn ?? "9999") ||
    a.entry.title.localeCompare(b.entry.title, "ko") || a.entry.task.id.localeCompare(b.entry.task.id));
}

const day = new Intl.DateTimeFormat("ko-KR", { month: "long", day: "numeric", timeZone: "UTC" });

function sharedRole(task: SharedDuty, actorId: string) {
  return task.assigneeId === actorId ? "내 담당" : isDutyAssignedTo(task, actorId) ? "공동 담당" : "팀 공유";
}

export function sharedPanelExample(row: SharedRow | undefined, actorId: string, inbox: boolean, date: string, searching: boolean) {
  if (!row) return { action: searching
    ? "검색 결과가 없습니다. 검색어를 지우거나 공유 유형을 바꿔 보세요."
    : inbox ? "준비할 업무가 없습니다. 기한이 지난 업무는 ‘기한 지난 업무’에서 확인하세요."
    : "선택한 날에 공유 업무가 없습니다. ‘받은 업무’에서 미정·예정 업무를 확인하세요." };
  const { entry: { task, title }, interval: { dueOn, occurrenceOn, startOn } } = row;
  const role = sharedRole(task, actorId);
  const when = startOn && !dueOn ? day.format(new Date(startOn)) + " 시작" : dueOn ? day.format(new Date(dueOn)) + " 마감" : occurrenceOn ? day.format(new Date(occurrenceOn)) + " 회차"
    : inbox ? "마감 미정" : day.format(new Date(date)) + " 일정";
  const schedule = [inbox ? "받은 업무" : "선택일", role, when].join(" · ");
  if (calendarPersonalDone(task, row.entry.childIndex)) {
    return { title, schedule, action: "내 담당 완료 상태입니다. 업무 전체는 대표 담당자가 최종 완료합니다." };
  }
  const action = role === "내 담당" ? "내가 대표 담당자로 맡고 팀에 공개한 업무입니다. 전체 업무의 완료 처리는 내가 맡습니다."
    : role === "공동 담당" ? "공동 담당자로 지정되어 ‘내 업무’에도 표시됩니다. 역할을 나눠 처리하고 업무 전체는 대표 담당자가 완료합니다."
    : "진행 상황을 볼 수 있도록 팀에 공개된 업무입니다. 업무 전체를 내가 완료할 필요는 없습니다.";
  return { title, schedule, action };
}

export function CalendarSharedSummary({ date, today, rows, received, actorId, cases, compact, busy, open, onRequests }: {
  date: string; today: string; rows: readonly SharedRow[]; received: readonly SharedRow[]; actorId: string;
  compact: boolean; busy: boolean; cases?: ReadonlyMap<string, WorkflowCaseSummary>;
  open?: (id: string, child: number | undefined, opener: HTMLButtonElement, date?: string, action?: "stage") => void;
  onRequests?: () => void;
}) {
  const list = useId();
  const [expanded, setExpanded] = useState(false);
  const [inbox, setInbox] = useState(false);
  const receipts = useWorkReceipts(!inbox && rows.some(r=>r.entry.task.calendar?.recurring) ? date : null);
  const [query, setQuery] = useState("");
  const [role, setRole] = useState("all");
  const assignedCount = received.filter(row => isDutyAssignedTo(row.entry.task, actorId)).length;
  const mixed = assignedCount > 0 && assignedCount < received.length;
  const match = inbox && createDutySearch(query);
  const visible = !inbox ? rows : received.filter(({entry}) =>
    (!mixed || role === "all" || isDutyAssignedTo(entry.task, actorId) === (role === "assigned")) &&
    (!match || match(entry.title, dutyAssigneeLabel(entry.task))));
  const dateLabel = day.format(new Date(date));
  const heading = <><WorkflowActionIcon icon="share" /><span>공유 업무</span>
    <span className="calendar-shared-count">{visible.length}건</span>
    {compact && !expanded && (inbox ? <span className="calendar-shared-range">미정·예정</span> :
      <time dateTime={date}>{dateLabel}</time>)}</>;
  return <section className="shared-calendar-sidebar-card calendar-shared-summary" aria-label={inbox ? "받은 공유 업무" : "선택일 공유 업무"}>
    <h4>{compact ? <button type="button" className="calendar-shared-toggle" aria-controls={list}
      aria-expanded={expanded} onClick={() => setExpanded(value => !value)}>{heading}</button> : heading}</h4>
    <CalendarPanelHelp panel="shared" example={sharedPanelExample(visible[0], actorId, inbox, date, !!match)} />
    <div id={list} hidden={compact && !expanded}>
      <div className="calendar-shared-scopes" role="group" aria-label="공유 업무 범위">
        <button type="button" aria-pressed={!inbox} aria-label="선택일" aria-description={dateLabel} title={dateLabel}
          onClick={() => setInbox(false)}>선택일 <time dateTime={date}>{date.slice(5).replace("-", "/")}</time></button>
        <button type="button" aria-pressed={inbox} aria-description="일정 미정, 진행 중, 예정 순" title="일정 미정, 진행 중, 예정 순"
          onClick={() => setInbox(true)}>받은 업무 <span>{received.length}</span></button>
      </div>
      {inbox && onRequests && <div className="calendar-shared-links">
        <button type="button" onClick={onRequests} title="답변·제출"><span aria-hidden="true">💬</span> 협조 요청</button>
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
        {visible.map(({entry: {task, title, childIndex}, interval: {dueOn, occurrenceOn, startOn}}) => {
          const personalDone = calendarPersonalDone(task, childIndex);
          const state = calendarDotSignals(dueOn, today, personalDone || !!task.completedAt, actorId);
          const roleLabel = sharedRole(task, actorId);
          const assigned = roleLabel === "공동 담당";
          const activeDate = task.completedOccurrences && task.calendar?.repeat ? (inbox ? occurrenceOn : date) ?? null : null;
          const working = !personalDone && !task.completedAt && childIndex === undefined && isDutyAssignedTo(task,actorId)
            && !!workingReceipt(receipts,"shared",task.id,activeDate,actorId);
          const stage = childIndex === undefined && cases?.get(task.id)?.status === "open" &&
            (!inbox || !task.calendar?.recurring || !!occurrenceOn);
          return <li key={task.id + ":" + (childIndex ?? "parent")} data-personal-completed={personalDone || undefined}>
            <button type="button" disabled={busy || !open} aria-haspopup="dialog"
              data-receipt-working={working || undefined}
              onClick={event => open?.(task.id, childIndex, event.currentTarget, inbox ? occurrenceOn : date, stage ? "stage" : undefined)}>
              <strong className={personalDone ? "shared-calendar-done-band-title" : undefined}>{title}</strong>
              <span className="calendar-shared-schedule">
                <span>담당 {dutyAssigneeLabel(task)}</span>
                {startOn && <time dateTime={startOn}>{day.format(new Date(startOn))} 시작</time>}
                {dueOn ? <time dateTime={dueOn}>{day.format(new Date(dueOn))}{state.deadline !== "soon" && " 마감"}</time>
                  : startOn ? null : occurrenceOn ? <time dateTime={occurrenceOn}>{day.format(new Date(occurrenceOn))} 회차</time> : "마감 미정"}
              </span>
              <span className="calendar-shared-route">
                <WorkReceiptMark kind="shared" id={task.id} date={inbox ? occurrenceOn : date} recipient={assigned || working ? actorId : undefined} />
                <span data-assigned={assigned || undefined}>
                  <span aria-hidden="true">{assigned ? "🤝" : task.assigneeId === actorId ? "👤" : "👥"}</span>
                  {roleLabel}</span>
                {personalDone ? <span title="전체 업무는 대표 담당자가 최종 완료합니다"><CalendarDoneMark />내 담당 완료</span>
                  : state.deadline ? <DutyDeadlineBadge state={state} />
                  : <span><span aria-hidden="true">⏳</span>진행 중</span>}
                {stage && <span><span aria-hidden="true">📋</span>진행 단계</span>}
              </span>
            </button>
          </li>;
        })}
      </ul> : <p>{!inbox ? "선택한 날에 진행 중인 공유 업무가 없습니다." : match ? "검색 결과가 없습니다." : "준비할 받은 업무가 없습니다."}</p>}
    </div>
  </section>;
}
