import { dutyPriority } from "./shared-duty-calendar-layout";
import { dutyAssigneeLabel } from "./shared-duty-assignees";
import { useId, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent } from "react";
import type { SharedDuty } from "./shared-staff-duty-api";
import { CalendarShareMark } from "./shared-duty-calendar-share-mark";
import type { CalendarQuickCategory } from "./shared-duty-calendar-suggestions";
import { workflowSectionKey } from "./staff-workflow-model";
import "./shared-duty-category-review.css";

type Props = {
  tasks: readonly SharedDuty[];
  categories: readonly string[];
  categoryByDuty: ReadonlyMap<string, string>;
  quickCategories?: readonly CalendarQuickCategory[];
  busy: boolean;
  error?: string;
  canEdit: (task: SharedDuty, childIndex: number) => boolean;
  onChoose: (task: SharedDuty, childIndex: number, category: string) => Promise<boolean>;
  today: string;
};
type ReviewItem = {
  key: string;
  task: SharedDuty;
  index: number;
  title: string;
  category: string;
  inherited: boolean;
  complete: boolean;
  railRank: number;
};
type Choice = "saved" | "kept" | "skipped";
type Selection = { key: string; title: string; revision: number; category: string };
const directions = [
  { key: "ArrowUp", name: "위", icon: "↑", position: "north" },
  { key: "ArrowRight", name: "오른쪽", icon: "→", position: "east" },
  { key: "ArrowDown", name: "아래", icon: "↓", position: "south" },
  { key: "ArrowLeft", name: "왼쪽", icon: "←", position: "west" },
] as const;
const importanceRank = { high: 0, normal: 1, low: 2 } as const;
const importanceLabels = { high: "높음", normal: "보통", low: "낮음" } as const;

function deadlineRank(date: string | null, today: string) {
  if (!date) return 2;
  return date <= today ? 0 : 1;
}

function reviewQueue(tasks: Props["tasks"], canEdit: Props["canEdit"], categoryByDuty: Props["categoryByDuty"],
  quickCategories: Props["quickCategories"], today: string) {
  const categoryRanks = new Map<string, number>();
  const titleRanks = new Map<string, number>();
  const scopedTitleRanks = new Map<string, number>();
  let position = 0;
  for (const group of quickCategories ?? []) {
    const categoryKey = workflowSectionKey(group.category);
    for (const entry of group.tasks) {
      const titleKey = workflowSectionKey(entry.title);
      const scopedKey = JSON.stringify([categoryKey, titleKey]);
      if (!scopedTitleRanks.has(scopedKey)) scopedTitleRanks.set(scopedKey, position);
      if (!titleRanks.has(titleKey)) titleRanks.set(titleKey, position);
      position++;
    }
    categoryRanks.set(categoryKey, position++);
  }
  function titleRank(title: string, category: string) {
    const titleKey = workflowSectionKey(title);
    return scopedTitleRanks.get(JSON.stringify([workflowSectionKey(category), titleKey])) ?? titleRanks.get(titleKey);
  }
  return tasks.flatMap(task => {
    const completed = new Set(task.completedSubtasks?.map(child => child.index));
    const category = categoryByDuty.get(task.id)?.trim() || task.structure?.section.trim() || "공통 업무";
    const parentRank = titleRank(task.title, category);
    return task.structure?.checklist.flatMap((child, index): ReviewItem[] => {
      if (!canEdit(task, index)) return [];
      const childCategory = child.section?.trim() || category;
      const railRank = titleRank(child.title, childCategory) ?? parentRank ??
        categoryRanks.get(workflowSectionKey(childCategory)) ?? categoryRanks.get(workflowSectionKey(category)) ?? Number.MAX_SAFE_INTEGER;
      return [{
        key: task.id + ":" + index, task, index, title: child.title,
        category: childCategory, inherited: !child.section?.trim(), railRank,
        complete: !!task.completedAt || completed.has(index),
      }];
    }) ?? [];
  }).sort((a, b) => Number(a.complete) - Number(b.complete)
    || a.railRank - b.railRank
    || deadlineRank(a.task.dueOn, today) - deadlineRank(b.task.dueOn, today)
    || importanceRank[dutyPriority(a.task.calendar)] - importanceRank[dutyPriority(b.task.calendar)]
    || (a.task.dueOn ?? "").localeCompare(b.task.dueOn ?? "")
    || Number(!!b.task.calendar?.recurring) - Number(!!a.task.calendar?.recurring)
    || a.task.assignedAt.localeCompare(b.task.assignedAt)
    || a.task.id.localeCompare(b.task.id) || a.index - b.index);
}

export function SharedDutyCategoryReview({ tasks, categories, categoryByDuty, quickCategories, busy, error, canEdit, onChoose, today }: Props) {
  const titleId = useId();
  const itemId = useId();
  const keysId = useId();
  const nextId = useId();
  const compass = useRef<HTMLDivElement>(null);
  const result = useRef<HTMLParagraphElement>(null);
  const moveFocus = useRef(false);
  const inFlight = useRef(false);
  const [reviewed, setReviewed] = useState<ReadonlyMap<string, { title: string; choice: Choice }>>(new Map());
  const [selected, setSelected] = useState<Selection | null>(null);
  const [pagination, setPagination] = useState<{ key: string; page: number } | null>(null);
  const [saving, setSaving] = useState(false);
  const [failed, setFailed] = useState(false);
  const items = useMemo(() => reviewQueue(tasks, canEdit, categoryByDuty, quickCategories, today),
    [tasks, canEdit, categoryByDuty, quickCategories, today]);
  const unreviewed = items.filter(item => reviewed.get(item.key)?.title !== item.title);
  const item = unreviewed[0];
  const choices = [...new Set([...categories, item?.category].flatMap(value => value?.trim() ? [value.trim()] : []))];
  const pages = Math.ceil(choices.length / directions.length);
  const page = item && pagination?.key === item.key ? Math.min(pagination.page, pages - 1) : 0;
  const available = choices.slice(page * directions.length, (page + 1) * directions.length);
  const selection = item && selected?.key === item.key && selected.title === item.title ? selected : null;
  const stale = !!selection && selection.revision !== (item?.task.revision ?? 1);
  const locked = busy || saving;
  const counts = { saved: 0, kept: 0, skipped: 0 };
  for (const entry of items) {
    const decision = reviewed.get(entry.key);
    if (decision?.title === entry.title) counts[decision.choice] += 1;
  }

  useLayoutEffect(() => {
    if (!moveFocus.current) return;
    moveFocus.current = false;
    (compass.current ?? result.current)?.focus({ preventScroll: true });
  }, [item?.key]);

  function finish(choice: Choice) {
    if (!item) return;
    const { key, title } = item;
    moveFocus.current = true;
    setReviewed(previous => new Map(previous).set(key, { title, choice }));
    setSelected(null);
    setPagination(null);
    setFailed(false);
  }

  function preview(category: string) {
    if (locked || inFlight.current || !item) return;
    setSelected({ key: item.key, title: item.title, revision: item.task.revision ?? 1, category });
    setFailed(false);
  }

  function changePage(next: number) {
    if (!item || locked) return;
    setPagination({ key: item.key, page: next });
    setSelected(null);
  }

  async function save() {
    if (!item || !selection || stale || locked || inFlight.current) return;
    if (selection.category === item.category) {
      finish("kept");
      return;
    }
    inFlight.current = true;
    setSaving(true);
    setFailed(false);
    try {
      if (await onChoose(item.task, item.index, selection.category)) finish("saved");
      else setFailed(true);
    } catch {
      setFailed(true);
    } finally {
      inFlight.current = false;
      setSaving(false);
    }
  }

  function handleKeys(event: KeyboardEvent<HTMLDivElement>) {
    const focusedCompass = event.target === event.currentTarget;
    const focusedDirection = event.target instanceof HTMLButtonElement && !!event.target.dataset.direction;
    if ((!focusedCompass && !focusedDirection) || locked || event.altKey || event.ctrlKey || event.metaKey ||
        event.shiftKey || event.repeat || event.nativeEvent.isComposing) return;
    const direction = directions.findIndex(candidate => candidate.key === event.key);
    if (direction >= 0 && available[direction]) {
      event.preventDefault();
      if (focusedDirection) compass.current?.focus({ preventScroll: true });
      preview(available[direction]);
    } else if (focusedCompass && event.key === "Enter" && selection && !stale) {
      event.preventDefault();
      void save();
    }
  }

  function retrySkipped() {
    moveFocus.current = true;
    setReviewed(previous => new Map([...previous].filter(([, decision]) => decision.choice !== "skipped")));
  }

  return <section className="shared-duty-category-review" aria-labelledby={titleId} aria-busy={saving}>
    <header className="category-review-header">
      <h3 id={titleId}>체크 항목 카테고리 결정</h3>
      {item && <span aria-live="polite">남은 업무 {unreviewed.length}건</span>}
    </header>
    {!item ? <div className="category-review-empty">
      <p ref={result} tabIndex={-1}>{items.length
        ? `검토를 마쳤습니다. 변경 ${counts.saved}건 · 유지 ${counts.kept}건 · 건너뜀 ${counts.skipped}건`
        : "분류를 검토할 체크 항목이 없습니다."}</p>
      {counts.skipped > 0 && <button type="button" disabled={locked} onClick={retrySkipped}>건너뛴 업무 다시 보기</button>}
    </div> : <div className="category-review-body" data-has-next={unreviewed.length > 1 || undefined}>
      <div className="category-review-main">
        <div ref={compass} className="category-review-compass" role="group" tabIndex={0}
          aria-label="분류 선택 나침반" aria-describedby={itemId + " " + keysId}
          aria-keyshortcuts="ArrowUp ArrowRight ArrowDown ArrowLeft Enter"
          onKeyDown={handleKeys}>
          {directions.map((direction, index) => {
            const category = available[index];
            if (!category) return null;
            return <button key={direction.position} type="button" className="category-review-direction"
              data-direction={direction.position} aria-label={direction.name + " · " + category}
              aria-pressed={selection?.category === category} data-current={category === item.category || undefined}
              disabled={locked} onClick={() => {
                preview(category);
                compass.current?.focus({ preventScroll: true });
              }}>
              <span aria-hidden="true">{direction.icon}</span><span>{category}</span>
            </button>;
          })}
          <article className="category-review-card">
            <div className="category-review-badges">
              <span data-complete={item.complete}>{item.complete ? "완료" : "진행 중"}</span>
              <span>중요도 {importanceLabels[dutyPriority(item.task.calendar)]}</span>
              {item.task.visibility === "team" && <CalendarShareMark place="drawer" />}
            </div>
            <h4 id={itemId}>{item.title}</h4>
            <dl>
              <div><dt>등록 업무</dt><dd>{item.task.title}</dd></div>
              <div><dt>담당자</dt><dd>{dutyAssigneeLabel(item.task)}</dd></div>
              <div><dt>마감일</dt><dd>{item.task.dueOn ? <time dateTime={item.task.dueOn}>{item.task.dueOn}</time> : "미정"}</dd></div>
              <div><dt>현재 분류</dt><dd>{item.category}{item.inherited && <small>등록 업무 분류 사용</small>}</dd></div>
            </dl>
            <p className="category-review-selection" aria-live="polite">
              {selection ? selection.category === item.category ? <>현재 분류 유지 · <strong>{item.category}</strong></>
                : <>선택한 분류 · <strong>{selection.category}</strong></> : "배치할 분류를 선택하세요."}
            </p>
          </article>
        </div>
        {pages > 1 && <nav className="category-review-pages" aria-label="분류 선택지 페이지">
          <button type="button" disabled={locked || page === 0} onClick={() => changePage(page - 1)}>이전 분류</button>
          <span aria-live="polite">{page + 1} / {pages}</span>
          <button type="button" disabled={locked || page + 1 === pages} onClick={() => changePage(page + 1)}>다음 분류</button>
        </nav>}
        <footer className="category-review-footer">
          <p id={keysId}>나침반에 초점을 두면 방향키로 고르고 Enter로 저장할 수 있습니다.</p>
          <div className="category-review-actions">
            <button type="button" disabled={locked} onClick={() => finish("skipped")}>건너뛰기</button>
            <button type="button" disabled={locked} onClick={() => finish("kept")}>현재 분류 유지</button>
            <button type="button" className="shared-duty-primary" disabled={locked || !selection || stale}
              onClick={() => void save()}>{saving ? "저장 중…" : "분류 저장"}</button>
          </div>
        </footer>
        {stale && <p className="category-review-error" role="alert">업무가 변경되었습니다. 분류를 다시 선택해 주세요.</p>}
        {!stale && failed && <p className="category-review-error" role="alert">{error || "분류를 저장하지 못했습니다. 다시 시도해 주세요."}</p>}
      </div>
      {unreviewed.length > 1 && <aside className="category-review-next" aria-labelledby={nextId}>
        <h4 id={nextId}>다음 체크 항목</h4>
        <ol>{unreviewed.slice(1, 4).map(next => <li key={next.key}>
          <strong>{next.title}</strong>
          <span>{next.task.title}</span>
        </li>)}</ol>
      </aside>}
    </div>}
  </section>;
}
