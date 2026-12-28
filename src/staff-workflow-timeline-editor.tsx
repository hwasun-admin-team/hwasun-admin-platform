import { dutyTrashRetention } from "./shared-duty-trash-api";
import { encodeMaterialHint, materialByOwner, materialHint as readMaterialHint, materialPerDay, needsNewMaterial } from "./duty-material-reminder";
import { DutyMaterialOptions } from "./duty-material-options";
import { useCalendarDrawerDraft } from "./shared-duty-drawer-draft";
import type { WorkflowFileReference } from "./staff-workflow-map-files";
import { WorkflowDotActions, WorkflowDotMark } from "./staff-workflow-dot-actions";
import { dotExpenseText, stageExpenseSummary } from "./staff-workflow-dot-expense";
import { expenseDraftFor, expenseFromDraft, WorkflowDotExpenseChoice, type WorkflowDotExpenseDraft } from "./workflow-dot-expense-fields";
import { useId, useLayoutEffect, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import {
  workflowRequirementLabels, workflowStageSubtaskLimit, workflowStepTitleLimit,
  type WorkflowDotSettings, type WorkflowRequirement, type WorkflowStageSubtask, type WorkflowStep, type WorkflowTimelineChange,
} from "./staff-workflow-model";
import "./staff-workflow-timeline-editor.css";
import { WorkflowDotSettingsFields } from "./workflow-dot-settings-fields";
import { workflowDotRecurrenceLabels } from "./staff-workflow-model";
import { WorkflowDotLabel, type DotMoveControls } from "./staff-workflow-dot-move";
import { WorkflowHistoryPicker, type ReusableStage, type WorkflowHistorySources } from "./staff-workflow-history-picker";
import { WorkflowDotCopyPicker, CopyFiles, type CopySource, type FinderFilters } from "./workflow-dot-copy-picker";
import { WorkflowActionIcon } from "./workflow-action-button";
import { dotBatch, roundGroup } from "./workflow-dot-rounds";
import type { WorkflowDotPlan } from "./staff-workflow-dot-plans-api";
import { dotDateSummary } from "./workflow-dot-plan-dates";
import { WorkflowDailyChecks } from "./workflow-dot-daily";
import "./workflow-dot-copy.css";
import "./workflow-dot-guide.css";

type DotMode = "write" | "link";

export type TimelineEditIntent =
  | { kind: "addStep" }
  | { kind: "editStep"; step: WorkflowStep }
  | { kind: "removeStep"; step: WorkflowStep }
  | { kind: "addDot"; step: WorkflowStep }
  | { kind: "editDot"; step: WorkflowStep; subtask: WorkflowStageSubtask }
  | { kind: "dotExpense"; step: WorkflowStep; subtask: WorkflowStageSubtask }
  | { kind: "removeDot"; step: WorkflowStep; subtask: WorkflowStageSubtask };

export type TimelineEditChange =
  | Omit<Extract<WorkflowTimelineChange, { action: "add" | "update" }>, "stepKey">
  | { action: "remove" };

type EditorProps = {
  daily?: boolean;
  intent: Exclude<TimelineEditIntent, { kind: "dotExpense" }>;
  locked?: boolean;
  stale?: boolean;
  trashAvailable?: boolean;
  referenceCount?: number;
  onCancel: () => void;
  onSave: (change: TimelineEditChange) => boolean | void | Promise<boolean | void>;
  history?: WorkflowHistorySources;
  onLinkCalendarDot?: () => void;
};

export function WorkflowTimelineStepTitle({ title, onEdit, onOpen, disabled = false }: {
  title: string;
  onEdit?: (opener: HTMLElement) => void;
  onOpen?: (opener: HTMLElement) => void;
  disabled?: boolean;
}) {
  const touch = useRef(false);
  if (!onEdit) return <h4 title={title} aria-label={title} tabIndex={-1}>{onOpen
    ? <button type="button" className="workflow-timeline-editable-title" disabled={disabled} aria-label={title + " 단계 열기"}
      onClick={event => onOpen(event.currentTarget)}>{title}</button> : title}</h4>;
  return <h4 aria-label={title} tabIndex={-1}><button type="button" className="workflow-timeline-editable-title"
    disabled={disabled} aria-label={title + " 단계 제목 수정"} aria-keyshortcuts="Enter Space F2"
    title={title + " · 단계 제목 수정은 두 번 클릭 또는 터치"}
    onPointerDown={e => { touch.current = e.pointerType !== "mouse"; }}
    onClick={e => {
      const activate = !e.detail || touch.current;
      touch.current = false;
      if (activate) onEdit(e.currentTarget);
    }}
    onDoubleClick={e => onEdit(e.currentTarget)}
    onKeyDown={e => {
      if (e.key === "F2" && !e.nativeEvent.isComposing && !e.repeat) {
        e.preventDefault(); onEdit(e.currentTarget);
      }
    }}>{title}</button></h4>;
}

export function WorkflowTimelineEstimate({ minutes }: { minutes?: number | null }) {
  if (minutes == null) return null;
  const hours = Math.floor(minutes / 60);
  const remaining = minutes % 60;
  const duration = hours ? hours + "시간" + (remaining ? " " + remaining + "분" : "") : minutes + "분";
  return <span className="workflow-timeline-estimate">예상 {duration}</span>;
}

export function WorkflowTimelineBranches({ subtasks = [], disabled = false, onAdd, onEdit, onEditExpense, onRemove, onToggleDone, onHelp, onInspect, inspectedDotKey, receivedDotKeys, doneFor, canToggleDot, renderMaterials, canSubmitMaterials, moveControls, expenseEditor, plans, onSchedule, onDailyToggle,
  children }: {
  subtasks?: readonly WorkflowStageSubtask[];
  disabled?: boolean;
  onAdd?: () => void;
  onEdit?: (subtask: WorkflowStageSubtask) => void;
  onEditExpense?: (subtask: WorkflowStageSubtask) => void;
  onRemove?: (subtask: WorkflowStageSubtask) => void;
  onToggleDone?: (subtask: WorkflowStageSubtask) => void;
  onHelp?: (subtask: WorkflowStageSubtask) => void;
  onInspect?: (subtask: WorkflowStageSubtask, opener: HTMLElement) => void;
  inspectedDotKey?: string;
  receivedDotKeys?: ReadonlySet<string>;
  doneFor?: (subtask: WorkflowStageSubtask) => boolean;
  plans?: WorkflowDotPlan[];
  onSchedule?: (dot: WorkflowStageSubtask) => void;
  onDailyToggle?: (row: WorkflowDotPlan) => void;
  canToggleDot?: (subtask: WorkflowStageSubtask) => boolean;
  moveControls?: DotMoveControls;
  renderMaterials?: (subtask: WorkflowStageSubtask, id: string) => ReactNode;
  canSubmitMaterials?: boolean;
  expenseEditor?: { dotKey: string; panel: ReactNode };
  children?: ReactNode;
}) {
  const materialsPrefix = useId();
  if (!subtasks.length && !onAdd && !children) return null;
  const full = subtasks.length >= workflowStageSubtaskLimit;
  const expenses = stageExpenseSummary(subtasks);
  return <section className="workflow-timeline-branches" aria-label="점 업무">
    {!!subtasks.length && <ul className="workflow-timeline-branch-list">
      {subtasks.map(subtask => {
        const done = doneFor ? doneFor(subtask) : !!subtask.done;
        const group = roundGroup(subtask.key);
        const members = group && subtasks.filter(dot => roundGroup(dot.key) === group);
        const plan = plans?.find(row => !row.occurrenceOn && row.dotKey === subtask.key);
        const daily = plans?.filter(row => row.dotKey === subtask.key && row.daily) ?? [];
        const date = plan ? dotDateSummary(plan) : plans ? "날짜 미정" : "";
        const materialsId = materialsPrefix + "-" + subtask.key;
        const materialHint = readMaterialHint(subtask.evidenceHint);
        return <li className="workflow-timeline-branch" key={subtask.key}
        data-material-hint={!!materialHint || undefined}
        tabIndex={-1} data-received-request={receivedDotKeys?.has(subtask.key) || undefined}
        data-workflow-subtask={subtask.key} data-drawer-inspected-dot={subtask.key === inspectedDotKey || undefined}
        data-dot-insert={subtask.key === moveControls?.insertBefore ? "before" :
          moveControls?.insertBefore === null && subtask === subtasks.at(-1) ? "after" : undefined}
        data-done={done || undefined}>
        <WorkflowDotLabel controls={moveControls} dotKey={subtask.key} title={subtask.title} disabled={disabled}>
          <WorkflowDotMark color={subtask.color} important={subtask.important} />
          <strong className="workflow-timeline-branch-text">{subtask.title}</strong>
          {receivedDotKeys?.has(subtask.key) && <small className="workflow-help-direction">받은 요청</small>}
          {subtask.recurrence === "repeat" && !daily.length && <small className="workflow-dot-repeat">{workflowDotRecurrenceLabels.repeat}</small>}
          {done && <span className="visually-hidden">완료</span>}
        </WorkflowDotLabel>
        <WorkflowDotActions dot={subtask} done={done} disabled={disabled} onToggleDone={!daily.length && (!canToggleDot || canToggleDot(subtask)) ? onToggleDone : undefined}
          onSchedule={!daily.length && !group && !subtask.key.startsWith("batch-") ? onSchedule : undefined}
          onEdit={onEdit} onEditExpense={onEditExpense} onRemove={onRemove} onHelp={onHelp} onInspect={onInspect} inspected={subtask.key === inspectedDotKey}
          moveControls={moveControls} materialsId={canSubmitMaterials ? materialsId : undefined} />
        {expenseEditor?.dotKey === subtask.key && expenseEditor.panel}
        {daily.length > 0 && <WorkflowDailyChecks rows={daily} disabled={disabled} onToggle={onDailyToggle} />}
        {!daily.length && (group || subtask.key.startsWith("batch-")) && (members || plans || onSchedule) &&
          <div className="sw-round-state">
            {members && members[0] === subtask && members.length > 1 &&
              <small role="status">🔁 {members.filter(dot => doneFor ? doneFor(dot) : dot.done).length}/{members.length}회 완료</small>}
            {onSchedule ? <button type="button" disabled={disabled} aria-label={subtask.title + " 일정"}
              onClick={() => onSchedule(subtask)}>일정 {date}</button> : date}
          </div>}
        {(materialHint || (subtask.expense && expenseEditor?.dotKey !== subtask.key)) &&
          <p className="workflow-dot-preparation">
            {subtask.expense && expenseEditor?.dotKey !== subtask.key &&
              <span className="workflow-dot-expense-badge" data-source={subtask.expense.budgetSource}
                title={dotExpenseText(subtask.expense)}>
                <span aria-hidden="true">{subtask.expense.budgetSource === "지자체" ? "지)" : "교)"} {subtask.expense.paymentMethod === "카드" ? "카드" : "이체"}</span>
                <span className="visually-hidden">{dotExpenseText({ ...subtask.expense, amount: null })}</span>
                {subtask.expense.amount != null && <span>{subtask.expense.amount.toLocaleString("ko-KR")}원</span>}
              </span>}
            {materialHint && <><strong>[자료]</strong> {materialHint}</>}
          </p>}
        {renderMaterials?.(subtask, materialsId)}
      </li>; })}
    </ul>}
    {expenses && <p className="workflow-dot-expense-summary workflow-dot-expense-total">{expenses}</p>}
    {onAdd && !children && <button type="button" className="workflow-timeline-branch-add"
      disabled={disabled || full} onClick={onAdd}>점 업무 추가</button>}
    {onAdd && full && <p className="workflow-subtle">이 단계에는 점 업무를 {workflowStageSubtaskLimit}개까지 등록할 수 있습니다.</p>}
    {children}
  </section>;
}

export function WorkflowDotExpenseEditor({ step, subtask, locked, stale, onCancel, onSave }: Pick<EditorProps, "locked" | "stale" | "onCancel" | "onSave"> & {
  step: WorkflowStep;
  subtask: WorkflowStageSubtask;
}) {
  const form = useRef<HTMLFormElement>(null);
  const first = useRef<HTMLSelectElement>(null);
  const [draft, setDraft] = useState<WorkflowDotExpenseDraft>(() => {
    const initial = expenseDraftFor(subtask.expense);
    return { ...initial, mode: initial.mode === "inherit" ? "expense" : initial.mode };
  });
  const saved = expenseDraftFor(subtask.expense);
  const expense = expenseFromDraft(draft);
  const dirty = draft.mode === "none" ? saved.mode !== "none" : draft.mode === "expense" &&
    (JSON.stringify(draft.fields) !== JSON.stringify(saved.fields) || saved.mode === "none");
  const canSave = expense !== undefined && dirty && !locked && !stale;
  useLayoutEffect(() => first.current?.focus(), []);

  function save() {
    if (!canSave || expense === undefined) return false;
    return onSave({ action: "update", title: step.title, estimatedMinutes: step.estimatedMinutes ?? null,
      subtasks: (step.subtasks ?? []).map(item => item.key === subtask.key ? { ...item, expense } : item) });
  }

  useCalendarDrawerDraft({ dirty, busy: !!locked, canSave, label: "지출 방법 저장", save });
  return <form ref={form} className="workflow-timeline-editor workflow-dot-expense-editor" aria-label="지출 방법" onSubmit={event => {
    event.preventDefault();
    void save();
  }} onKeyDown={event => {
    if (event.key !== "Escape" || event.nativeEvent.isComposing || dirty && form.current?.closest("dialog.shared-duty-calendar-drawer")) return;
    event.preventDefault();
    event.stopPropagation();
    if (!locked) onCancel();
  }}>
    <fieldset disabled={locked || stale}>
      <legend>지출 방법</legend>
      {subtask.expense === undefined && <p className="workflow-timeline-editor-wide">현재는 상위 업무 예산을 따릅니다.</p>}
      <WorkflowDotExpenseChoice value={draft} onChange={setDraft} allowInherit={subtask.expense === undefined} first={first} />
    </fieldset>
    {stale && <p role="alert" className="workflow-error">다른 저장으로 단계가 변경되었습니다. 최신 내용으로 편집을 다시 시작해 주세요.</p>}
    <div className="workflow-controls">
      <button type="button" disabled={locked} onClick={onCancel}>취소</button>
      <button type="submit" disabled={!canSave} className="workflow-primary">지출 방법 저장</button>
    </div>
  </form>;
}

export function StaffWorkflowTimelineEditor({ intent, daily, locked = false, stale = false, trashAvailable, referenceCount, onCancel, onSave, history, onLinkCalendarDot }: EditorProps) {
  const step = "step" in intent ? intent.step : undefined;
  const subtask = "subtask" in intent ? intent.subtask : undefined;
  const dot = intent.kind === "addDot" || intent.kind === "editDot" || intent.kind === "removeDot";
  const removing = intent.kind === "removeStep" || intent.kind === "removeDot";
  const creating = intent.kind === "addStep" || intent.kind === "addDot";
  const editHeading = intent.kind === "editStep";
  const stage = editHeading || intent.kind === "addStep";
  const currentTitle = subtask?.title ?? step?.title ?? "";
  const [title, setTitle] = useState(creating ? "" : currentTitle);
  // Keep estimates from existing and imported steps intact when renaming a stage.
  const [estimate, setEstimate] = useState(step?.estimatedMinutes ?? null);
  const [requirement, setRequirement] = useState<WorkflowRequirement>(step?.requirement ?? "optional");
  const requirementLocked = step?.status === "not_applicable" || step?.status === "skipped";
  const [important, setImportant] = useState(subtask?.important ?? false);
  const [rounds, setRounds] = useState(0);
  const [roundId] = useState(() => crypto.randomUUID());
  const [done, setDone] = useState(subtask?.done ?? false);
  const [materialName, setMaterialName] = useState(readMaterialHint(subtask?.evidenceHint));
  const [requiredMaterial, setRequiredMaterial] = useState(needsNewMaterial(subtask?.evidenceHint));
  const [materialOptions, setMaterialOptions] = useState(() => ({
    perDay: materialPerDay(subtask?.evidenceHint), byOwner: materialByOwner(subtask?.evidenceHint),
  }));
  const evidenceHint = encodeMaterialHint(materialName, requiredMaterial, materialOptions.perDay, materialOptions.byOwner);
  const hintOverflow = [...evidenceHint].length - workflowStepTitleLimit;
  const [dotSettings, setDotSettings] = useState<WorkflowDotSettings>({
    ...(subtask?.color && { color: subtask.color }), ...(subtask?.recurrence && { recurrence: subtask.recurrence }),
  });
  const [stageDots, setStageDots] = useState<WorkflowStageSubtask[]>([]);
  const [expenseDraft, setExpenseDraft] = useState(() => expenseDraftFor(undefined));
  const [reuseFiles, setReuseFiles] = useState<WorkflowFileReference[]>([]);
  const [copy, setCopy] = useState<CopySource>();
  const [finder, setFinder] = useState<HTMLButtonElement>();
  const [lastFilters, setLastFilters] = useState<FinderFilters>();
  const copyMode = !!copy;
  const [grouped, setGrouped] = useState(true);
  const [switchTo, setSwitchTo] = useState<DotMode>();
  const titleField = useRef<HTMLInputElement>(null);
  const [applied, setApplied] = useState(false);
  const [guideOpen, setGuideOpen] = useState(false);
  const guideId = useId();
  const guideButton = useRef<HTMLButtonElement>(null);
  function closeGuide() {
    setGuideOpen(false);
    guideButton.current?.focus();
  }
  const form = useRef<HTMLFormElement>(null);
  const createdSubtaskKey = useRef<string | null>(null);
  const initialSubtasks = step?.subtasks ?? [];
  const atLimit = intent.kind === "addDot" && initialSubtasks.length >= workflowStageSubtaskLimit;
  const newDotExpense = expenseFromDraft(expenseDraft);
  const incompleteExpense = intent.kind === "addDot" && expenseDraft.mode === "expense" && newDotExpense === undefined;
  const batch = rounds && intent.kind === "addDot" && !copy
    ? dotBatch(intent.step, [title], rounds, [], undefined, roundId) : null;
  const invalid = stale || locked || atLimit || incompleteExpense || (batch && ("error" in batch || expenseDraft.mode === "expense")) ||
    (!removing && (!title.trim() || hintOverflow > 0));
  const subject = dot ? "점 업무" : "단계";

  useLayoutEffect(() => {
    const first = form.current?.querySelector<HTMLInputElement>('input[type="text"][required]') ??
      form.current?.querySelector<HTMLButtonElement>('button[type="button"]');
    first?.focus();
    if (intent.kind === "editStep" && first instanceof HTMLInputElement) first.select();
  }, [intent.kind]);

  const signature = JSON.stringify([title, estimate, requirement, important, done, evidenceHint, dotSettings, stageDots, reuseFiles, expenseDraft, copy?.seriesKey, rounds]);
  const initial = useRef(signature);
  const dirty = !removing && signature !== initial.current;
  const canSave = !invalid && !switchTo && !finder && (intent.kind !== "editDot" || dirty);
  const changed = copy && (title.trim() !== copy.dot.title || important !== copy.dot.important ||
    evidenceHint.trim() !== (copy.dot.evidenceHint ?? "") || dotSettings.color !== copy.dot.color ||
    dotSettings.recurrence !== copy.dot.recurrence || expenseDraft.mode !== "inherit");
  const saveLabel = copy ? (changed ? "수정해서 복사" : "그대로 복사") : batch ? "점 업무 " + rounds + "개 저장" : subject + " 저장";
  useCalendarDrawerDraft({ dirty, busy: locked, canSave, label: saveLabel, save });
  useLayoutEffect(() => {
    if (copy) titleField.current?.focus({preventScroll:true});
  }, [copy]);
  function editorKeyDown(event: KeyboardEvent<HTMLFormElement>) {
    if (dot && event.key === "Enter" && !event.nativeEvent.isComposing && event.target instanceof HTMLInputElement &&
      (event.target.type === "text" || event.target.type === "search")) {
      event.preventDefault();
      return;
    }
    if (event.key !== "Escape" || event.nativeEvent.isComposing) return;
    if (guideOpen) {
      event.preventDefault();
      event.stopPropagation();
      closeGuide();
      return;
    }
    // Escape in the inline stage editor returns to its heading. Closing the drawer still checks the draft.
    if (!editHeading && dirty && form.current?.closest("dialog.shared-duty-calendar-drawer")) return;
    event.preventDefault();
    event.stopPropagation();
    if (!locked) onCancel();
  }

  function save() {
    if (!canSave) return false;
    switch (intent.kind) {
      case "addStep":
        return onSave({ action: "add", title: title.trim(), estimatedMinutes: estimate, subtasks: stageDots, requirement });
      case "editStep":
        return onSave({ action: "update", title: title.trim(), estimatedMinutes: estimate, subtasks: initialSubtasks, requirement });
      case "removeStep":
        return onSave({ action: "remove" });
      case "addDot":
      case "editDot":
      case "removeDot": {
        let subtasks: WorkflowStageSubtask[];
        if (intent.kind === "addDot") {
          createdSubtaskKey.current ??= crypto.randomUUID();
          const key = copy && grouped ? copy.seriesKey : createdSubtaskKey.current;
          if (batch && "error" in batch) return false;
          const additions = batch ? batch.dots : [{ key, title: title.trim(), done: false }];
          subtasks = [...initialSubtasks, ...additions.map(item => ({ ...item, important,
            ...(batch ? dotSettings.color && { color: dotSettings.color } : dotSettings),
            ...(evidenceHint.trim() ? { evidenceHint: evidenceHint.trim() } : {}),
            ...(newDotExpense !== undefined ? { expense: newDotExpense } : {}) }))];
        } else if (intent.kind === "editDot") {
          subtasks = initialSubtasks.map(value => value.key === intent.subtask.key ?
            { ...value, title: title.trim(), important, done, ...dotSettings,
              ...(evidenceHint.trim() || value.evidenceHint ? { evidenceHint: evidenceHint.trim() } : {}) } : value);
        } else {
          subtasks = initialSubtasks.filter(value => value.key !== intent.subtask.key);
        }
        const reuseMaterials = intent.kind === "addDot" && reuseFiles.length ? {
          dotKey: subtasks[subtasks.length - 1].key,
          files: reuseFiles,
        } : undefined;
        return onSave({ action: "update", title: intent.step.title, estimatedMinutes: intent.step.estimatedMinutes ?? null, subtasks,
          ...(reuseMaterials && { reuseMaterials }) });
      }
    }
  }

  function usePrior(plan: ReusableStage) {
    if (intent.kind === "addStep") {
      setTitle(plan.title);
      setEstimate(plan.estimatedMinutes ?? null);
      setStageDots(plan.subtasks);
    }
    setApplied(true);
  }

  function prepareDot(source?: CopySource) {
    setRounds(0);
    const item = source?.dot;
    setCopy(source);
    setGrouped(true);
    setReuseFiles([]);
    createdSubtaskKey.current = null;
    setTitle(item?.title.slice(0, workflowStepTitleLimit) ?? "");
    setImportant(item?.important ?? false);
    setDotSettings({ ...(item?.color && {color: item.color}), ...(item?.recurrence && {recurrence: item.recurrence}) });
    setMaterialName(readMaterialHint(item?.evidenceHint));
    setRequiredMaterial(needsNewMaterial(item?.evidenceHint));
    setMaterialOptions({perDay:materialPerDay(item?.evidenceHint), byOwner:materialByOwner(item?.evidenceHint)});
    setExpenseDraft(expenseDraftFor(undefined));
  }

  function selectMode(mode: DotMode, confirmed = false) {
    if (!confirmed && (copy ? changed || reuseFiles.length || !grouped : dirty)) { setSwitchTo(mode); return; }
    setSwitchTo(undefined);
    if (mode === "link") { onLinkCalendarDot?.(); return; }
    prepareDot();
    setLastFilters(undefined);
    if (mode === "write") requestAnimationFrame(() => titleField.current?.focus());
  }

  const dotExtras = dot && !removing && <>
    <WorkflowDotSettingsFields palette daily={daily} value={dotSettings} onChange={change => setDotSettings(old => ({ ...old, ...change }))}
      rounds={intent.kind === "addDot" && !copy ? {
        count: rounds, max: workflowStageSubtaskLimit - initialSubtasks.length, set: setRounds,
      } : undefined} />
    {!daily && !batch && dotSettings.recurrence === "repeat" &&
      <small className="workflow-timeline-editor-wide">매일 따로 완료하려면 저장 후 더보기에서 ‘일정·매일 반복’을 선택하세요.</small>}
    {batch && <div className="workflow-timeline-editor-wide sw-round-summary" role="status">
      <strong>🔁 {step?.title} · 점 업무 {rounds}개</strong>
      {"error" in batch ? <span>{batch.error}</span> : <span>{batch.dots[0].title} ~ {batch.dots[rounds-1].title}</span>}
      <span>회차마다 따로 완료합니다. 날짜는 저장 후 ‘일정’에서 지정하세요.</span>
      {expenseDraft.mode === "expense" && <span role="alert">지출 중복을 막기 위해 회차별 지출은 저장 후에 입력하세요. 먼저 지출 설정을 초기화해 주세요.</span>}
    </div>}
    <label className="workflow-timeline-editor-wide">준비할 자료
      <input type="text" value={materialName} maxLength={workflowStepTitleLimit} placeholder="필요한 양식이나 증빙 이름"
        aria-invalid={hintOverflow > 0 || undefined} onChange={event => setMaterialName(event.currentTarget.value)} />
      {hintOverflow > 0 && <small role="alert">등록 표시를 넣으려면 자료 안내를 {hintOverflow}자 줄여 주세요.</small>}
    </label>
    <div className="workflow-timeline-editor-checks workflow-timeline-editor-wide">
      <label className="workflow-timeline-editor-check">
        <input type="checkbox" checked={important} onChange={event => setImportant(event.currentTarget.checked)} /> 중요 업무
      </label>
      <label className="workflow-timeline-editor-check">
        <input type="checkbox" checked={requiredMaterial} onChange={event => setRequiredMaterial(event.currentTarget.checked)} /> 새 자료 등록 필요
      </label>
      {intent.kind === "editDot" && !daily && <label className="workflow-timeline-editor-check">
        <input type="checkbox" checked={done} onChange={event => setDone(event.currentTarget.checked)} /> 완료
      </label>}
      {intent.kind === "addDot" && (!batch || expenseDraft.mode === "expense") && <details className="duty-disclosure workflow-dot-expense-options"
        onInvalidCapture={event => { event.currentTarget.open = true; }}>
        <summary><span>점 업무 지출</span>
          {expenseDraft.mode !== "inherit" && <small>{incompleteExpense ? "입력 필요" :
            newDotExpense ? dotExpenseText(newDotExpense, " · ") : "지출 없음"}</small>}
        </summary>
        <div><WorkflowDotExpenseChoice value={expenseDraft} onChange={setExpenseDraft} /></div>
      </details>}
    </div>
    {requiredMaterial && <DutyMaterialOptions label="점 업무" locked={locked || stale} daily={daily}
      {...materialOptions} onChange={change=>setMaterialOptions(current=>({...current,...change}))}/>}
  </>;

  return <form ref={form} className="workflow-timeline-editor" data-edit-heading={editHeading || undefined} data-stage-editor={stage || undefined}
    data-dot-editor={dot && !removing || undefined} onSubmit={event => { event.preventDefault(); void save(); }} onKeyDown={editorKeyDown}>
    <fieldset disabled={locked || (stale && !stage)}>
      <legend>{dot && !removing && <span aria-hidden="true"><WorkflowDotMark color={dotSettings.color} important={important} /></span>}
        {subject}{removing ? " 삭제 확인" : creating ? " 추가" : " 수정"}</legend>
      {removing ? <div className="workflow-timeline-editor-wide workflow-removal-summary">
        <p>‘{currentTitle}’ {dot ? "점 업무를" : "단계를"} 삭제하시겠습니까?</p>
        {dot && <p>‘{step?.title}’ 단계와 나머지 점 업무는 유지됩니다.</p>}
        {!dot && initialSubtasks.length > 0 && <div>
          <strong>함께 삭제되는 점 업무 {initialSubtasks.length}건</strong>
          <ul>{initialSubtasks.map(item => <li key={item.key}>{item.title}</li>)}</ul>
        </div>}
        {!dot && <p>참고 자료{referenceCount ? " " + referenceCount + "건" : ""}의 원본은 유지되며 이 단계와의 연결만 해제됩니다.</p>}
        {trashAvailable && <p>{dutyTrashRetention}</p>}
      </div> : stage ? <>
        <div className="workflow-stage-line workflow-timeline-editor-wide">
          <input aria-label="단계 제목" placeholder="단계 제목" type="text" required readOnly={stale}
            maxLength={workflowStepTitleLimit} value={title} onChange={event => setTitle(event.currentTarget.value)} />
          <select aria-label="단계 기준" title="단계 기준" value={requirement} disabled={stale || requirementLocked}
            onChange={event => setRequirement(event.currentTarget.value as WorkflowRequirement)}>
            {Object.entries(workflowRequirementLabels).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
          </select>
          <button type="button" aria-label="취소" title="취소" onClick={onCancel}>
            <WorkflowActionIcon icon="close" /><span>취소</span>
          </button>
          <button type="submit" aria-label={saveLabel} title={saveLabel} disabled={!canSave} className="workflow-primary">
            <WorkflowActionIcon icon="check" /><span>저장</span>
          </button>
        </div>
        {!stale && history && intent.kind === "addStep" && <WorkflowHistoryPicker {...history} onApply={usePrior} />}
        {applied && <p role="status" className="workflow-timeline-editor-wide">지난 계획을 반영했습니다.
          {stageDots.length > 0 && <> 점 업무 {stageDots.length}건 · {stageDots.map(item => item.title).join(", ")}</>}
        </p>}
      </> : <>
        {history && intent.kind === "addDot" && <>
          <button ref={guideButton} type="button" className="dot-guide-trigger" aria-label="점 업무 사용법"
            aria-expanded={guideOpen} aria-controls={guideId} onClick={() => setGuideOpen(open => !open)}>
            <span aria-hidden="true">?</span>사용법
          </button>
          <section id={guideId} className="workflow-timeline-editor-wide dot-guide" aria-label="점 업무 선택 가이드" hidden={!guideOpen}>
            <header>
              <strong>어떤 방법을 쓸까요?</strong>
              <button type="button" aria-label="사용법 닫기" onClick={closeGuide}><WorkflowActionIcon icon="close" /></button>
            </header>
            <dl>
              <dt><WorkflowActionIcon icon="edit" />직접 입력</dt>
              <dd>새로 할 일은 점 업무명만 입력해 추가하세요.</dd>
              <dt>매일 완료</dt>
              <dd>점 업무를 저장한 뒤 더보기에서 ‘일정·매일 반복’을 열고 ‘매일 · 날짜별 완료’를 선택하세요.</dd>
              <dt>🔁 회차별 완료</dt>
              <dd>같은 일을 여러 번 처리할 때는 직접 입력에서 업무 구분을 ‘2회 · 각각 완료’ 등으로 선택하세요.</dd>
              <dt><WorkflowActionIcon icon="archive" />기존 업무 복사</dt>
              <dd>비슷한 일을 다시 처리할 때 선택하세요. 복사본은 미완료로 시작하며 직접 고른 자료만 연결됩니다.</dd>
              {onLinkCalendarDot && <>
                <dt><WorkflowActionIcon icon="link" />원본 연결</dt>
                <dd>다른 업무의 완료 여부를 이 단계에서도 확인할 때 선택하세요. 연결을 풀어도 원본과 자료는 남습니다.</dd>
              </>}
            </dl>
            <p>이전 대화는 복사되지 않습니다. 협조 요청과 알림도 다시 보내지 않습니다.</p>
          </section>
          <div className="workflow-timeline-editor-wide dot-methods" role="group" aria-label="점 업무 추가 방법"
            onClickCapture={() => setGuideOpen(false)}>
            <button type="button" aria-pressed={!copyMode} disabled={!!switchTo}
              onClick={() => copyMode ? selectMode("write") : titleField.current?.focus()}>
              <WorkflowActionIcon icon="edit" />직접 입력
            </button>
            <button type="button" aria-pressed={copyMode} disabled={!!switchTo}
              onClick={event => setFinder(event.currentTarget)}>
              <WorkflowActionIcon icon="archive" />기존 업무 복사
            </button>
            {onLinkCalendarDot && <button type="button" disabled={!!switchTo} onClick={() => selectMode("link")}>
              <WorkflowActionIcon icon="link" />원본 연결
            </button>}
          </div>
          {switchTo ? <div className="workflow-timeline-editor-wide dot-switch" role="alert">
            <p>입력 중인 내용과 자료 선택을 지우고 {switchTo === "link" ? "원본 연결로" : "직접 입력으로"} 이동할까요?</p>
            <button type="button" onClick={() => setSwitchTo(undefined)}>계속 작성</button>
            <button type="button" onClick={() => selectMode(switchTo, true)}>지우고 이동</button>
          </div> : !copyMode && !guideOpen && <p className="workflow-timeline-editor-wide dot-method-guide">
            {onLinkCalendarDot ? <>다시 할 일은 <b>복사</b>하고, 완료 여부만 볼 때는 <b>원본을 연결</b>하세요.</>
              : <>지난 업무를 다시 처리하려면 <b>기존 업무 복사</b>를 선택하세요.</>}
          </p>}
          {finder && <WorkflowDotCopyPicker history={history} destination={intent.step.title}
            initial={lastFilters} confirmChange={copy ? !!changed || reuseFiles.length > 0 || !grouped : dirty}
            blocked={locked || stale} cancel={() => {
              setFinder(undefined);
              requestAnimationFrame(() => finder.focus({ preventScroll: true }));
            }} choose={(source, filters) => {
              setFinder(undefined);
              setLastFilters(filters);
              setGuideOpen(false);
              prepareDot(source);
            }}/>}
          {copy && <div className="workflow-timeline-editor-wide dot-copy-origin">
            <div><small>복사 원본 · {copy.location}</small><strong>{copy.dot.title}</strong></div>
            <button type="button" disabled={!!switchTo} onClick={event => { setGuideOpen(false); setFinder(event.currentTarget); }}>다시 선택</button>
            {copy.warning && <small>{copy.warning} 목록을 확인하지 못했습니다. 자료 없이 복사할 수 있습니다.</small>}
          </div>}
        </>}
        <label className="workflow-timeline-editor-wide">
          <span>점 업무명 <small aria-hidden="true" className="dot-required">필수</small></span>
          <input ref={titleField} aria-label="점 업무명" type="text" required maxLength={workflowStepTitleLimit}
            value={title} placeholder="업무명 입력" onChange={event => setTitle(event.currentTarget.value)} />
        </label>
        {copy && history ? <>
          <label className="workflow-timeline-editor-wide dot-series-opt">
            <input type="checkbox" role="switch" checked={grouped} onChange={event => setGrouped(event.currentTarget.checked)} />
            <span>보관함에서 같은 업무로 묶기<small>{grouped ? "제목을 바꿔도 원본과 함께 찾습니다." : "이번 업무는 묶음에서 제외합니다."}</small></span>
          </label>
          <details className="workflow-timeline-editor-wide dot-copy-settings" onInvalidCapture={e => { e.currentTarget.open = true; }}>
            <summary><span>세부 설정 · 선택</span>{incompleteExpense ? " · 지출 입력 필요" :
              [dotSettings.recurrence === "repeat" && "반복", important && "중요", evidenceHint && "자료 요건"].filter(Boolean).map(text => " · " + text).join("")}</summary>
            <div>{dotExtras}</div>
          </details>
          <CopyFiles source={copy} selected={reuseFiles} change={setReuseFiles} download={history.download} setHint={setMaterialName}/>
          <p className="workflow-timeline-editor-wide dot-copy-result" role="status">새 업무 · 미완료 · {reuseFiles.length ? "원본 자료 " + reuseFiles.length + "개 연결" : "첨부 없음"} · 대화 및 요청 제외</p>
        </> : dotExtras}
      </>}
    </fieldset>
    {stale && <p role="alert" className="workflow-error">다른 저장으로 단계가 변경되었습니다. 최신 내용으로 편집을 다시 시작해 주세요.</p>}
    {!stage && <div className="workflow-controls">
      <button type="button" disabled={locked} onClick={onCancel}>취소</button>
      <button type="submit" disabled={!canSave} className={removing ? "workflow-timeline-remove" : "workflow-primary"}>
        {removing ? (trashAvailable ? "휴지통으로 이동" : "삭제 확인") : saveLabel}
      </button>
    </div>}
  </form>;
}
