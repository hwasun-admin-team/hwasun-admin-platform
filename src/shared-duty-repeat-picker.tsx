import { useState } from "react";
import { seoulToday } from "./directory-presentation";
import { dutyDatePlan } from "./shared-duty-calendar-layout";
import type { CalendarQuickCategory, CalendarQuickTask } from "./shared-duty-calendar-suggestions";
import { createDutySearch } from "./shared-duty-search";
import type { SharedDuty } from "./shared-staff-duty-api";
import "./shared-duty-repeat-picker.css";

type Sources = ReadonlyMap<string, SharedDuty>;

function completionTime(task: CalendarQuickTask, sources: Sources) {
  if (!task.completed || !task.own || !task.parentId) return;
  const source = sources.get(task.parentId);
  return task.childIndex === undefined ? source?.completedAt
    : source?.completedSubtasks?.find(row => row.index === task.childIndex)?.completedAt ?? source?.completedAt;
}

// Completed schedules are immutable. Bind the personal shortcut to this completion,
// so a reopened task or a different child at the same index cannot inherit it.
export function completedRepeatKey(task: CalendarQuickTask, sources: Sources) {
  const completedAt = completionTime(task, sources);
  if (completedAt) return task.id + "@" + completedAt;
}

export function repeatChoices(categories: readonly CalendarQuickCategory[], sources: Sources, saved: ReadonlySet<string>,
  canDesignate: (task: CalendarQuickTask) => boolean) {
  return categories.flatMap(group => group.tasks).filter(task => {
    if (task.kind !== "existing" || !task.own || !task.parentId || !sources.has(task.parentId) || task.recurring || task.repeat) return false;
    if (!task.completed) return canDesignate(task);
    const key = completedRepeatKey(task, sources);
    return !!key && !saved.has(key);
  }).sort((a, b) => (b.activityAt ?? "").localeCompare(a.activityAt ?? "") ||
    a.title.localeCompare(b.title, "ko") || a.id.localeCompare(b.id));
}

const pageSize = 30;
export function RepeatPicker({ choices, sources, busy, onChoose, onPlan, canPlan }: {
  choices: readonly CalendarQuickTask[];
  sources: Sources;
  busy: boolean;
  onChoose: (task: CalendarQuickTask) => void;
  onPlan: (task: CalendarQuickTask, source: SharedDuty) => void;
  canPlan: (task: SharedDuty, childIndex?: number) => boolean;
}) {
  const [query, setQuery] = useState("");
  const [shape, setShape] = useState<"all" | "bar" | "dot">("all");
  const [limit, setLimit] = useState(pageSize);
  const matches = createDutySearch(query);
  const filtered = choices.filter(task => (shape === "all" || shape === task.shape) &&
    (!matches || matches(task.title, task.category, task.parentTitle)));
  return <fieldset className="duty-repeat-picker" disabled={busy} aria-label="기존 업무">
    <label>업무 검색
      <input type="search" placeholder="업무명, 초성 또는 분류" value={query}
        onChange={event => { setQuery(event.currentTarget.value); setLimit(pageSize); }} />
    </label>
    <div className="duty-repeat-types">
      <div className="shared-duty-register-shapes" role="group" aria-label="기존 업무 유형">
        {(["all", "bar", "dot"] as const).map((key, index) => <button type="button" key={key} aria-pressed={shape === key}
          onClick={() => { setShape(key); setLimit(pageSize); }}>{["전체", "띠", "점"][index]}</button>)}
      </div>
      <span role="status">최근순 · {filtered.length}건</span>
    </div>
    {!!filtered.length && <p className="shared-repeat-help">반복 지정은 원래 일정을 유지합니다. 자동으로 표시하려면 주기를 설정하세요.
      {filtered.some(task => task.completed) && " 완료한 업무는 이 브라우저에 바로가기로 보관합니다."}</p>}
    {!choices.length ? <p>반복으로 지정할 수 있는 내 업무가 없습니다.</p> :
      !filtered.length ? <p>조건에 맞는 업무가 없습니다.</p> :
      <ul>{filtered.slice(0, limit).map(task => {
        const source = task.parentId && sources.get(task.parentId);
        if (!source) return null;
        const plan = dutyDatePlan(source, task.childIndex);
        const completedAt = completionTime(task, sources);
        const date = completedAt ? seoulToday(new Date(completedAt)) + " 완료" : plan.dueOn ?? plan.startOn ?? "날짜 미정";
        const context = [task.shape === "bar" ? "띠" : "점", task.category, task.parentTitle,
          date].filter(Boolean).join(" · ");
        return <li key={task.id} className="duty-repeat-choice">
          <button type="button" aria-label={"반복 지정 · " + task.title + " · " + context} onClick={() => onChoose(task)}>
            <span>{task.title}<small>{context}</small></span>
            <span>반복 지정</span>
          </button>
          {!task.completed && canPlan(source,task.childIndex) && <button type="button" className="duty-repeat-plan"
            aria-label={"주기 설정 · " + task.title + " · " + context} onClick={()=>onPlan(task,source)}>주기 설정</button>}
        </li>;
      })}</ul>}
    {filtered.length > limit && <button type="button" onClick={() => setLimit(limit + pageSize)}>업무 더 보기</button>}
  </fieldset>;
}
