import { useRef, useState, type FormEvent } from "react";
import { januaryGuides, type JanuaryGuide } from "./january-roadmap-guides";
import { isJanuaryDuty, januarySection, januaryWeeks, matchesJanuaryGuide, validJanuaryPlan, type JanuaryPlan } from "./january-roadmap-model";
import { dutyAssigneeLabel } from "./shared-duty-assignees";
import type { SharedDuty, SharedDutyList, SharedDutyScope } from "./shared-staff-duty-api";
import { dutyDateSummary } from "./shared-duty-editor";
import type { SupabaseClient } from "@supabase/supabase-js";
import { StaffRoadmap } from "./roadmap-staff";
import "./january-roadmap.css";

type Props = {
  scope: SharedDutyScope;
  client: SupabaseClient;
  onPlanSaved: () => void;
  tasks: SharedDuty[];
  availableTasks: SharedDuty[];
  today: string;
  people?: SharedDutyList["assignees"];
  blocked: boolean;
  onDetail: (id: string, childIndex: undefined, opener: HTMLElement) => void;
  onReview: (plan: JanuaryPlan, guide: JanuaryGuide | undefined, assigneeId: string,
    opener: HTMLButtonElement, onSaved: () => void) => void;
};
type Mode = "guide" | "custom" | "registered" | "institution";
type Drafts = Record<string, JanuaryPlan>;
const customKey = "custom";
const emptyPlan: JanuaryPlan = { title: "", goal: "", weeks: ["", "", "", ""] };

function readDrafts(storageKey: string): Drafts {
  try {
    const raw = JSON.parse(sessionStorage.getItem(storageKey) ?? "{}");
    const keys = [customKey, ...januaryGuides.map(guide => guide.title)];
    return Object.fromEntries(keys.filter(key => validJanuaryPlan(raw?.[key])).map(key => [key, raw[key]]));
  } catch { return {}; }
}

export function JanuaryRoadmap({ scope, client, onPlanSaved, tasks, availableTasks, today, people, blocked, onDetail, onReview }: Props) {
  const storageKey = `hwasun:jan-2027:${scope.projectId}:${scope.userId}`;
  const [drafts, setDrafts] = useState(() => readDrafts(storageKey));
  const [memoryOnly, setMemoryOnly] = useState(false);
  // Access rechecks on window focus can remount the calendar. Keep only
  // the choice of view in this history entry, scoped to the signed-in user.
  const [mode, setMode] = useState<Mode>(() => window.history.state?.roadmapStaff?.key === storageKey ? "institution" : "guide");
  const [guide, setGuide] = useState<JanuaryGuide>();
  const [search, setSearch] = useState("");
  const [firstOnly, setFirstOnly] = useState(false);
  const [owner, setOwner] = useState(scope.userId);
  const titleInput = useRef<HTMLInputElement>(null);
  const reviewButton = useRef<HTMLButtonElement>(null);
  const registeredButton = useRef<HTMLButtonElement>(null);
  const guideButtons = useRef(new Map<string, HTMLButtonElement>());
  const key = guide?.title ?? customKey;
  const plan = drafts[key] ?? guide ?? emptyPlan;
  const registered = tasks.filter(isJanuaryDuty);
  const available = availableTasks.filter(isJanuaryDuty);
  const duplicates = available.filter(task => guide ? matchesJanuaryGuide(task, guide) : task.title === plan.title.trim());
  const counts = new Map<string, number>();
  for (const task of available) counts.set(task.assigneeId, (counts.get(task.assigneeId) ?? 0) + 1);
  const query = search.trim().toLocaleLowerCase("ko");
  const choices = januaryGuides.filter(g => (!firstOnly || g.priority === "우선") &&
    [g.area, g.title, g.role, g.reason, g.goal].join(" ").toLocaleLowerCase("ko").includes(query));

  function store(next: Drafts) {
    setDrafts(next);
    try {
      if (Object.keys(next).length) sessionStorage.setItem(storageKey, JSON.stringify(next));
      else sessionStorage.removeItem(storageKey);
      setMemoryOnly(false);
    } catch { setMemoryOnly(true); }
  }
  function edit(changes: Partial<JanuaryPlan>) {
    const { title, goal, weeks } = plan;
    store({ ...drafts, [key]: { title, goal, weeks, ...changes } });
  }
  function show(next: Mode, choice?: JanuaryGuide) {
    const state = window.history.state;
    if (next === "institution") {
      if (state?.roadmapStaff?.key !== storageKey)
        window.history.replaceState({ ...state, roadmapStaff: { key: storageKey } }, "");
    } else if (state?.roadmapStaff) {
      const { roadmapStaff, ...rest } = state;
      window.history.replaceState(rest, "");
    }
    setMode(next);
    setGuide(choice);
    setOwner(scope.userId);
    if (next === "custom" || choice) requestAnimationFrame(() => titleInput.current?.focus());
  }
  function review(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!reviewButton.current || blocked || !validJanuaryPlan(plan)) return;
    onReview(plan, guide, owner, reviewButton.current, () => {
      const next = { ...drafts };
      delete next[key];
      store(next);
      show("registered");
      requestAnimationFrame(() => registeredButton.current?.focus());
    });
  }

  return <section className="january-roadmap" aria-label={januarySection}>
    <header className="january-heading">
      <div>
        <h2><span aria-hidden="true">🗓️</span> {januarySection}</h2>
        <p>1월 4일~29일 동안 개선할 업무를 고르고, 매주 확인할 결과를 정하세요.</p>
      </div>
      <strong aria-live="polite">등록 {registered.length}건 · 완료 {registered.filter(item => item.completedAt).length}건</strong>
    </header>
    <div className="january-modes" role="group" aria-label="로드맵 작업">
      <button type="button" aria-pressed={mode === "guide"} onClick={() => show("guide")}>가이드에서 선택</button>
      <button type="button" aria-pressed={mode === "custom"} onClick={() => show("custom")}>직접 작성{drafts[customKey] && <span> · 초안</span>}</button>
      <button type="button" aria-pressed={mode === "institution"} onClick={() => show("institution")}>기관 과제 맡기</button>
      <button type="button" ref={registeredButton} aria-pressed={mode === "registered"} onClick={() => show("registered")}>배정·진행 현황</button>
    </div>
    {memoryOnly && <p role="status" className="january-warning">초안은 현재 화면에만 남습니다. 이동하거나 새로고침하기 전에 등록해 주세요.</p>}

    {mode === "institution" ? <StaffRoadmap scope={scope} client={client} blocked={blocked} onSaved={onPlanSaved}/>
      : mode === "guide" && !guide ? <>
      <div className="january-filter">
        <input type="search" aria-label="영역·직책·과제 검색" placeholder="영역·추천 직책·과제 검색" value={search} onChange={event => setSearch(event.target.value)} />
        <label><input type="checkbox" checked={firstOnly} onChange={event => setFirstOnly(event.target.checked)} />우선 과제만</label>
        <span role="status">{choices.length}개 과제</span>
      </div>
      {!choices.length && <div className="january-empty">
        <p>조건에 맞는 과제가 없습니다.</p>
        <button type="button" onClick={() => { setSearch(""); setFirstOnly(false); }}>검색 조건 지우기</button>
      </div>}
      <div className="january-grid">{choices.map(choice => {
        const matches = available.filter(item => matchesJanuaryGuide(item, choice));
        return <article className="january-guide" key={choice.title}>
          <div className="january-tags">
            <span>{choice.area}</span>
            {choice.priority === "우선" && <b>우선</b>}
            {!!matches.length && <span>등록 {matches.length}건</span>}
          </div>
          <h3>{choice.title}</h3>
          <p>{choice.reason}</p>
          <footer>
            <span>추천 · {choice.role}</span>
            <button type="button" ref={el => {
              if (el) guideButtons.current.set(choice.title, el);
              else guideButtons.current.delete(choice.title);
            }} onClick={() => show("guide", choice)}>{drafts[choice.title] ? "초안 계속 작성" : "과제 선택"}</button>
          </footer>
        </article>;
      })}</div>
    </> : mode === "registered" ? <div className="january-register">
      <p>위에서 선택한 업무 범위의 현황입니다. 상세 보기에서 주차별 진행 단계와 증빙을 확인하세요.</p>
      {!registered.length && <div className="january-empty"><p>이 범위에는 아직 등록된 1월 과제가 없습니다.</p>
        <button type="button" onClick={() => show("guide")}>과제 둘러보기</button></div>}
      {registered.map(task => {
        const late = !task.completedAt && task.dueOn && task.dueOn < today;
        return <article className="january-record" key={task.id}>
          <div><h3>{task.title}</h3><p>담당 · {dutyAssigneeLabel(task)}</p></div>
          <div><strong className={late ? "january-warning" : ""}>{task.completedAt ? "완료" : late ? "기한 지남"
            : task.calendar?.startOn && task.calendar.startOn > today ? "시작 전" : "미완료"}</strong>
            <p>{dutyDateSummary(task.calendar?.startOn, task.dueOn)}</p></div>
          <button type="button" disabled={blocked} aria-label={`상세 보기 · ${task.title}`}
            onClick={event => onDetail(task.id, undefined, event.currentTarget)}>상세 보기</button>
        </article>;
      })}
    </div> : <form className="january-plan" onSubmit={review}>
      <header>
        <h3>{guide ? `${guide.area} · 추천 ${guide.role}` : "나만의 개선 과제"}</h3>
        {guide && <button type="button" onClick={() => {
          show("guide");
          requestAnimationFrame(() => guideButtons.current.get(guide.title)?.focus());
        }}>목록으로</button>}
      </header>
      {guide && <p>{guide.reason}</p>}
      {!!duplicates.length && <p className="january-warning" role="status">같은 과제가 {duplicates.length}건 있습니다. 담당 업무가 겹치지 않는지 확인하세요. 기존 담당 · {duplicates.map(dutyAssigneeLabel).join(" / ")}</p>}
      <label>과제명<input ref={titleInput} required pattern=".*\S.*" maxLength={200} placeholder="어떤 업무를 어떻게 바꿀까요?" value={plan.title} onChange={e => edit({title:e.target.value})} /></label>
      <label>완료 기준<textarea required maxLength={1000} rows={3} placeholder="확인할 결과물과 통과 기준을 적어 주세요." value={plan.goal}
        ref={el => el?.setCustomValidity(plan.goal.trim() ? "" : "완료 기준을 입력하세요.")}
        onChange={e => edit({goal:e.target.value})} /></label>
      {people && <label>대표 담당자
        <select required value={people.some(person => person.id === owner) ? owner : ""} onChange={event => setOwner(event.target.value)}>
          <option value="" disabled>직원 선택</option>
          {people.map(person => <option key={person.id} value={person.id}>{person.name}{person.id === scope.userId ? " · 본인" : ""} · 대표 담당 {counts.get(person.id) ?? 0}건</option>)}
        </select>
      </label>}
      <div className="january-weeks">{januaryWeeks.map((week,i) =>
        <label key={week.key}>
          <span>{i + 1}주차 · {week.title}<small>1월 {Number(week.start.slice(-2))}~{Number(week.end.slice(-2))}일</small></span>
          <textarea aria-label={`${i + 1}주차 할 일`} rows={2} required maxLength={200} placeholder={week.evidence}
            ref={el => el?.setCustomValidity(plan.weeks[i].trim() ? "" : "이번 주에 할 일을 입력하세요.")}
            value={plan.weeks[i]} onChange={e => {
              const weeks: JanuaryPlan["weeks"] = [...plan.weeks];
              weeks[i] = e.target.value.replace(/[\r\n\t]+/g, " ");
              edit({weeks});
            }} />
        </label>
      )}</div>
      <p>다음 화면에서 공동 담당자와 팀 공유 여부를 정하세요. 처음에는 비공개이며 ‘저장’을 눌러야 업무가 등록됩니다.</p>
      <footer>
        <span>{drafts[key] && !memoryOnly ? "이 탭에 초안 보관 중" : "4단계 · 주차별 점 업무 4건"}</span>
        <button ref={reviewButton} className="january-primary" disabled={blocked} type="submit">새 업무에서 검토</button>
      </footer>
    </form>}
  </section>;
}
