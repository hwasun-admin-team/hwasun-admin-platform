import { useEffect, useId, useRef, useState, type FormEvent } from "react";
import { seoulToday } from "./directory-presentation";
import type { SheetItem } from "./roadmap-sheet-model";
import { appendWeek, lastPlanDay, maxWeeklyTasks, newWeeklyPlan, validWeeklyDraft, weeklyIssue,
  type RoadmapWeeklyInput, type WeeklyTask } from "./roadmap-weekly-model";
import "./roadmap-weekly-editor.css";

export type { RoadmapWeeklyInput } from "./roadmap-weekly-model";
type Scope = { projectId: string; userId: string };
type Props = {
  scope: Scope; item: SheetItem; busy: boolean; error: string;
  onClose: () => void;
  onRegister: (plan: RoadmapWeeklyInput) => void;
};

const draftKey = ({ projectId, userId }: Scope, id: string) =>
  "hwasun:roadmap-weekly:" + JSON.stringify([projectId, userId, id]);

export function clearWeeklyDraft(scope: Scope, itemId: string) {
  try { sessionStorage.removeItem(draftKey(scope, itemId)); } catch { /* Session storage may be disabled. */ }
}
function readDraft(key: string) {
  try {
    const saved = JSON.parse(sessionStorage.getItem(key) ?? "null");
    if (validWeeklyDraft(saved)) return saved;
  } catch { /* Invalid drafts are ignored. */ }
}

// Remount even when changing selection inside the same sheet or calendar tab.
export function RoadmapWeeklyEditor(props: Props) {
  const storageKey = draftKey(props.scope, props.item.id);
  return <Editor key={storageKey} storageKey={storageKey} {...props} />;
}

function Editor({ storageKey, item, onRegister, onClose, busy, error }: Props & { storageKey: string }) {
  const [restored] = useState(() => readDraft(storageKey));
  const [plan, setPlan] = useState(() => restored ?? newWeeklyPlan(seoulToday(), item.dueOn));
  const [draft, setDraft] = useState(restored ? "이 탭의 초안을 불러왔습니다." : "");
  const [checked, setChecked] = useState(false);
  const [removing, setRemoving] = useState(false);
  const form = useRef<HTMLFormElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const warning = useRef<HTMLParagraphElement>(null);
  const issueId = useId();
  const { weeks } = plan;
  const last = weeks[weeks.length - 1];
  const next = weeks.length < maxWeeklyTasks && appendWeek(last.dueOn, item.dueOn);
  const problem = checked ? weeklyIssue(plan, item.dueOn) : null;
  const feedback = (field: string) => problem?.field === field
    ? { "aria-invalid": true, "aria-describedby": issueId } as const : {};

  useEffect(() => {
    heading.current?.focus({ preventScroll: true });
    heading.current?.scrollIntoView({ block: "start" });
  }, []);
  useEffect(() => { if (error && !busy) warning.current?.focus(); }, [error, busy]);

  function change(value: RoadmapWeeklyInput) {
    if (busy) return;
    setRemoving(false);
    setPlan(value);
    try {
      sessionStorage.setItem(storageKey, JSON.stringify(value));
      setDraft("이 탭에 초안 저장됨");
    } catch { setDraft("초안을 저장할 수 없습니다. 닫기 전에 등록하세요."); }
  }
  function patch(index: number, fields: Partial<WeeklyTask>) {
    change({ ...plan, weeks: weeks.map((week, i) => index === i ? { ...week, ...fields } : week) });
  }
  function resize(rows: WeeklyTask[]) {
    change({ ...plan, weeks: rows });
    requestAnimationFrame(() => form.current?.querySelector<HTMLInputElement>('[name="title' + (rows.length - 1) + '"]')?.focus());
  }
  function submit(event: FormEvent) {
    event.preventDefault();
    if (busy) return;
    setChecked(true);
    setRemoving(false);
    const invalid = weeklyIssue(plan, item.dueOn);
    if (invalid) {
      form.current?.querySelector<HTMLElement>('[name="' + invalid.field + '"]')?.focus();
      return;
    }
    onRegister({ goal: plan.goal.trim(), weeks: weeks.map(w => ({ ...w, title: w.title.trim() })) });
  }

  return <form className="rw-plan" aria-label="주차별 계획 작성" ref={form} noValidate onSubmit={submit}>
    <div className="rw-heading">
      <h2 tabIndex={-1} ref={heading}>주차별 계획 작성</h2>
      <button type="button" disabled={busy} onClick={onClose}>과제로 돌아가기</button>
    </div>
    <section className="rw-summary">
      <strong>{item.title}</strong>
      <span>{item.team && item.team + " · "}내 업무 · 비공개{item.dueOn && " · 과제 기한 " + item.dueOn}</span>
      {item.idea && <details><summary>아이디어와 다음 행동</summary><p>{item.idea}</p></details>}
    </section>
    <fieldset disabled={busy}>
      <label>완료 기준
        <textarea name="goal" required rows={2} maxLength={1000} value={plan.goal}
          placeholder="예) 점검표와 사용 안내서 1장을 완성한다" {...feedback("goal")}
          onChange={e => change({ ...plan, goal: e.target.value })} />
      </label>
      {problem?.field === "goal" && <p role="alert" id={issueId} className="rs-error">{problem.message}</p>}
      <div className="rw-heading">
        <b>한 주에 점 업무 하나</b>
        <span className="rw-hint">{weeks.filter(w => w.title.trim()).length} / {weeks.length}주 작성</span>
      </div>
      <div className="rw-timeline">
        {weeks.map((week, i) => {
          const label = i + 1 + "주차";
          return <div key={i} className="rw-week" role="group" aria-label={label}>
            <div className="rw-dates">
              <strong>{label}</strong>
              <label>시작일
                <input name={"startOn" + i} aria-label={label + " 시작일"} required type="date"
                  min="1900-01-01" max={item.dueOn || lastPlanDay} value={week.startOn}
                  {...feedback("startOn" + i)} onChange={e => patch(i, { startOn: e.target.value })} />
              </label>
              <label>마감일
                <input name={"dueOn" + i} aria-label={label + " 마감일"} required type="date"
                  min={week.startOn || "1900-01-01"} max={item.dueOn || lastPlanDay} value={week.dueOn}
                  {...feedback("dueOn" + i)} onChange={e => patch(i, { dueOn: e.target.value })} />
              </label>
            </div>
            <input name={"title" + i} aria-label={label + " 할 일"} required maxLength={200}
              onKeyDown={e => {
                if (e.key !== "Enter" || e.nativeEvent.isComposing) return;
                e.preventDefault();
                const to = i + 1 < weeks.length ? '[name="title' + (i + 1) + '"]' : 'button[type=submit]';
                form.current?.querySelector<HTMLElement>(to)?.focus();
              }}
              placeholder={["예) 현재 절차를 확인하고 문제 정리하기", "예) 개선안 초안 만들기", "예) 동료와 검증하고 수정하기",
                "예) 최종 결과와 남은 과제 정리하기"][i] ?? label + "에 끝낼 일"} value={week.title}
              {...feedback("title" + i)} onChange={e => patch(i, { title: e.target.value })} />
            {problem?.field.endsWith(String(i)) && <p role="alert" id={issueId} className="rs-error">{problem.message}</p>}
          </div>;
        })}
      </div>
      <div className="rw-controls">
        <button type="button" disabled={!next} onClick={() => next && resize([...weeks, next])}>주차 추가</button>
        {weeks.length > 1 && (removing ? <>
          <span>마지막 주의 내용도 삭제할까요?</span>
          <button type="button" onClick={() => setRemoving(false)}>유지</button>
          <button type="button" className="rs-delete" onClick={() => resize(weeks.slice(0, -1))}>삭제 확인</button>
        </> : <button type="button" onClick={() => last.title.trim() ? setRemoving(true) : resize(weeks.slice(0, -1))}>마지막 주 삭제</button>)}
        {!next && <span className="rw-hint">{weeks.length === maxWeeklyTasks ? "최대 8주" : "주차를 추가하려면 마지막 마감일을 앞당겨 주세요."}</span>}
      </div>
      <div className="rw-preview">
        <b>띠 업무 1건 · 점 업무 {weeks.length}건</b>
        <span>{weeks[0].startOn} ~ {last.dueOn}</span>
        <small>점 업무를 완료하거나 되돌리면 기관 배분표의 진행률도 바뀝니다. 주차별 할 일은 내 캘린더에만 저장됩니다.</small>
      </div>
      {error && <p ref={warning} tabIndex={-1} role="alert" className="rs-error">{error}</p>}
      <div className="rw-heading">
        <span className="rw-hint">{draft}</span>
        <button className="rs-primary january-primary" type="submit" disabled={busy}>{busy ? "등록 중…" : "내 캘린더에 등록"}</button>
      </div>
    </fieldset>
  </form>;
}
