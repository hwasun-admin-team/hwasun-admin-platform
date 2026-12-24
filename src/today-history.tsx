import { useEffect, useMemo, useRef, useState } from "react";
import { isDutyAssignedTo } from "./shared-duty-assignees";
import { dutyCalendarOccurrences, dutyDatePlan } from "./shared-duty-calendar-layout";
import { calendarPersonalDone, canUndoDot, canUndoDuty, isDotCooperation } from "./shared-duty-calendar-signals";
import type { SharedDuty } from "./shared-staff-duty-api";
import type { WorkflowDotPlan } from "./staff-workflow-dot-plans-api";
import type { StageHelpRequest } from "./staff-workflow-stage-help-api";
import { stageHelpHref } from "./staff-workflow-help-address";
import { dotAssignmentHref } from "./workflow-dot-assignment-events";
import { todayDutyHref } from "./today-overdue";

type HistorySources = {
  today: string;
  actorId: string;
  tasks?: readonly SharedDuty[];
  plans?: readonly WorkflowDotPlan[];
  requests?: readonly StageHelpRequest[];
};
export type HistoryTarget = { kind: "plan"; plan: WorkflowDotPlan } |
  { kind: "duty"; task: SharedDuty; day?: string; index?: number };
export type HistoryLane = "personal" | "shared" | "cooperation";
type HistoryItem = {
  restore?: HistoryTarget;
  key: string; title: string; context: string; href: string; timestamp: number; date: string; time: string;
};
type Range = "day" | "week";
export type CompletionPeriod = Range | "month" | "previousMonth";
export type UndoActions = {
  undo: (target: HistoryTarget, key: string) => Promise<boolean>;
  disabled: boolean;
  pendingId: string;
};
const dayMs = 86_400_000;
const seoulOffset = 9 * 3_600_000;

function rangeStart(today: string, range: CompletionPeriod) {
  const local = Date.parse(today + "T00:00:00Z");
  if (range === "month" || range === "previousMonth") {
    const day = new Date(local);
    return Date.UTC(day.getUTCFullYear(), day.getUTCMonth() - Number(range === "previousMonth"), 1) - seoulOffset;
  }
  const sinceMonday = (new Date(local).getUTCDay() + 6) % 7;
  return local - seoulOffset - (range === "week" ? sinceMonday * dayMs : 0);
}

// Completion records are independent of the visible schedule. A checked child
// keeps its own timestamp even after a parent is closed on a subsequent date.
export function todayHistoryItems({ today, actorId, tasks, plans, requests }: HistorySources, range: CompletionPeriod | HistoryLane) {
  const summary = range === "day" || range === "week" || range === "month" || range === "previousMonth";
  const from = summary ? rangeStart(today, range) : 0;
  const joint = new Set<string>();
  const until = range === "previousMonth" ? rangeStart(today, "month") : rangeStart(today, "day") + dayMs;
  if (!actorId || !Number.isFinite(from)) return [];
  const items = new Map<string, HistoryItem>();
  function add(key: string, at: string | null | undefined, title: string, context: string, href: (date: string) => string, restore?: HistoryTarget) {
    if (!at) return;
    const timestamp = Date.parse(at);
    if (!(timestamp >= from && timestamp < until)) return;
    const local = new Date(timestamp + seoulOffset).toISOString();
    const date = local.slice(0, 10);
    items.set(key, { key, restore, title, context, href: href(date), timestamp, date, time: local.slice(11, 16) });
  }
  for (const task of range === "cooperation" ? [] : tasks ?? []) {
    if (task.assignmentRole === "viewer" || !isDutyAssignedTo(task, actorId)) continue;
    const shared = task.visibility === "team" || !!task.coAssignees?.length || task.assignmentRole === "coassignee";
    if (shared) joint.add(task.id);
    const primary = task.assigneeId === actorId && task.assignmentRole !== "coassignee";
    if (range === "personal" && (!primary || shared)) continue;
    if (range === "shared" && !shared) continue;
    function target(day?: string, index?: number): HistoryTarget | undefined {
      return canUndoDuty(task, actorId, day, index) ? { kind: "duty", task, day, index } : undefined;
    }
    function dutyLink(date: string, index?: number) {
      const recurring = dutyDatePlan(task, index).recurring && dutyCalendarOccurrences(task, index, { start: date, end: date })
        .some(day => day.from <= date && date <= day.through);
      return todayDutyHref(task.id, index, recurring ? date : undefined);
    }
    const personal = task.assigneeId !== actorId && calendarPersonalDone(task);
    const label = personal ? "공동 담당 · 내 담당 완료" : task.coAssignees?.length ? "공동 담당" :
      task.visibility === "team" ? "공유 업무" : "내 업무";
    // The existing daily/weekly summary also reports a joint duty closed
    // by its lead. It is read-only for the other participants.
    if (primary || summary) {
      add("duty:" + task.id, personal ? task.personalCompletedAt : task.completedAt, task.title, label, dutyLink, target());
    }
    if (!primary && !summary) continue;
    const mine = new Set(task.ownCheckTimes);
    for (const [day,at] of Object.entries(task.completedOccurrences ?? {})) {
      if (!primary || (!summary && !mine.has(at))) continue;
      add("day:" + task.id + ":" + day, at, task.title, day + " 회차", () => dutyLink(day), target(day));
    }
    // Date-level checks do not add a second completed task to the progress bar.
    if (!summary) for (const [day, checks] of Object.entries(task.occurrenceChecks ?? {})) {
      for (const [key, at] of Object.entries(checks)) {
        const index = Number(key);
        const child = task.structure?.checklist[index];
        if (!child || !mine.has(at)) continue;
        const hint = task.completedOccurrences?.[day] ? " · 회차 완료를 먼저 취소하세요" : "";
        add("check:" + task.id + ":" + day + ":" + key, at, child.title, day + " · " + task.title + hint,
          () => dutyLink(day), target(day, index));
      }
    }
    for (const { index, completedAt } of task.completedSubtasks ?? []) {
      if (!summary && !mine.has(completedAt)) continue;
      const child = task.structure?.checklist[index];
      const restore = target(undefined, index);
      const hint = task.completedAt && restore ? " · 취소 시 상위 업무도 재개" : "";
      if (child) add("child:" + task.id + ":" + index, completedAt, child.title,
        (child.childKind === "dot" ? "점 업무" : "체크 항목") + " · " + task.title + hint,
        date => dutyLink(date, index), restore);
    }
  }
  for (const plan of plans ?? []) {
    if (!plan.done || (plan.assigneeId ?? plan.requesterId) !== actorId) continue;
    const received = isDotCooperation(plan);
    if (range === "cooperation" && !received) continue;
    if (range === "personal" && (received || !plan.ownCompletion)) continue;
    if (range === "shared" && (!joint.has(plan.dutyId) || !plan.ownCompletion)) continue;
    const label = (received ? "받은 협조" : "점 업무") + (plan.occurrenceOn ? " · " + plan.occurrenceOn + " 회차" : "");
    add("dot:" + plan.id, plan.completedAt, plan.dotTitle, [label, plan.caseTitle, plan.stepTitle].filter(Boolean).join(" · "),
      () => dotAssignmentHref(plan.id), canUndoDot(plan, actorId) ? { kind: "plan", plan } : undefined);
  }
  for (const row of summary ? requests ?? [] : []) {
    if (row.state !== "resolved" || row.senderId === row.recipientId) continue;
    const label = row.senderId === actorId ? "보낸 요청 확인" : row.recipientId === actorId ? "받은 협조 확인" : "";
    if (label) add("stage:" + row.id, row.resolvedAt, row.caseTitle,
      [...new Set([label, row.stepTitle, row.dotTitle, row.material].filter(Boolean))].join(" · "), () => stageHelpHref(row.id));
  }
  return [...items.values()].sort((a, b) => b.timestamp - a.timestamp);
}

const dayLabel = (date: string) => Number(date.slice(5, 7)) + "/" + Number(date.slice(8));

const historyTitles = { personal: "내 업무", shared: "공유 업무", cooperation: "협조" };

function HistoryList({ rows, actions, lane }: {
  actions: UndoActions; rows: readonly HistoryItem[]; lane?: HistoryLane;
}) {
  const [message, setMessage] = useState("");
  const status = useRef<HTMLParagraphElement>(null);
  useEffect(() => {
    if (!message) return;
    const timer = setTimeout(() => setMessage(""), 3500);
    return () => clearTimeout(timer);
  }, [message]);
  async function restore(item: HistoryItem) {
    setMessage("");
    if (item.restore && await actions.undo(item.restore, item.key)) {
      setMessage(item.title + " 완료 취소됨");
      status.current?.focus({ preventScroll: true });
    }
  }
  return <>
    <p role="status" tabIndex={-1} className="today-undo-status" ref={status}>{message}</p>
    <ol className="today-history-list" aria-label={lane ? historyTitles[lane] + " 완료 목록" : "완료한 업무"}>
      {rows.map(item => {
        const time = lane ? new Date(item.timestamp + seoulOffset).toISOString().slice(11, 19) : item.time;
        return <li key={item.key}>
          <a href={item.href} target="_blank" rel="noopener noreferrer" title="상세를 새 창에서 열기">
            <time dateTime={new Date(item.timestamp).toISOString()}><small>{dayLabel(item.date)}</small>{time}</time>
            <span><strong className="today-name">{item.title}</strong>
              {(!lane || item.context !== historyTitles[lane]) && <small>{item.context}</small>}
            </span>
            <span aria-hidden="true">↗</span>
          </a>
          {item.restore && <button type="button" className="today-restore"
            aria-label={item.title + " 완료 취소"} aria-description={item.context}
            disabled={actions.disabled} onClick={() => void restore(item)}>
            {actions.pendingId === item.key ? "취소 중…" : "완료 취소"}
          </button>}
        </li>;
      })}
    </ol>
  </>;
}

export function LaneHistory({ today, actorId, tasks, plans, failed, actions, lane }:
  HistorySources & { lane: HistoryLane; failed: boolean; actions: UndoActions }) {
  const rows = useMemo(() => todayHistoryItems({ today, actorId, tasks, plans }, lane),
    [today, actorId, tasks, plans, lane]);
  return <section aria-label={historyTitles[lane] + " 완료 내역"} className="today-recent">
    <p>{failed ? "점 업무 조회 실패 · 새로고침해 주세요." :
      rows.length ? rows.length + "건 · 최근 완료순 · 한국 시간" : "완료 내역이 없습니다."}</p>
    <HistoryList lane={lane} rows={rows} actions={actions}/>
  </section>;
}

export function TodayHistory({ day, partial, plansFailed, today, actorId, tasks, plans, requests, actions }:
  HistorySources & { day: readonly HistoryItem[]; partial: boolean; plansFailed: boolean; actions: UndoActions }) {
  // A lane includes earlier records and individual checks. It is an alternative
  // to a period summary, not a filter on today's progress count.
  const [range, setRange] = useState<Range | HistoryLane>("day");
  const week = useMemo(() => todayHistoryItems({ today, actorId, tasks, plans, requests }, "week"),
    [today, actorId, tasks, plans, requests]);
  const rows = range === "day" ? day : week;
  const monday = new Date(rangeStart(today, "week") + seoulOffset).toISOString().slice(0, 10);
  return <div className="today-finished">
    <div className="today-history-options">
      <div className="today-history-range" role="group" aria-label="완료 기간">
        <span>기간별</span>
        <button type="button" aria-pressed={range === "day"} onClick={() => setRange("day")}>오늘 {day.length}건</button>
        <button type="button" aria-pressed={range === "week"} onClick={() => setRange("week")}>이번 주 {week.length}건</button>
      </div>
      <div className="today-history-range" role="group" aria-label="업무별 완료 내역">
        <span>업무별</span>
        {(["personal","cooperation","shared"] as const).map(lane =>
          <button key={lane} type="button" aria-pressed={range === lane} aria-label={historyTitles[lane]+" 완료 내역"}
            onClick={()=>setRange(lane)}>{historyTitles[lane]}</button>)}
      </div>
    </div>
    {range === "day" || range === "week" ? <>
      <p role="status">{range === "week" && monday !== today && dayLabel(monday) + " – "}{dayLabel(today)} · 최근 완료순</p>
      {partial ? <p>일부 기록을 불러오지 못했습니다. 새로고침해 주세요.</p> :
        !requests ? <p>협조 기록을 확인하고 있습니다.</p> :
        !rows.length && <p>{range === "day" ? "오늘" : "이번 주에"} 완료한 업무가 없습니다.</p>}
      <HistoryList key={range} rows={rows} actions={actions}/>
    </> : <LaneHistory key={range} lane={range} today={today} actorId={actorId} tasks={tasks}
      plans={plans} failed={plansFailed} actions={actions}/>}
  </div>;
}
