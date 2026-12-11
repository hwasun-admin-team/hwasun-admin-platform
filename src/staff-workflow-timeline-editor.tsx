import { dutyTrashRetention } from "./shared-duty-trash-api";
import { useCalendarDrawerDraft } from "./shared-duty-drawer-draft";
import type { WorkflowFileReference } from "./staff-workflow-map-files";
import { WorkflowDotActions } from "./staff-workflow-dot-actions";
import { expenseDraftFor, expenseFromDraft, WorkflowDotExpenseChoice, type WorkflowDotExpenseDraft } from "./workflow-dot-expense-fields";
import { useId, useLayoutEffect, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import {
  workflowStageSubtaskLimit, workflowStepEstimateLimit, workflowStepTitleLimit,
  type WorkflowDotSettings, type WorkflowRequirement, type WorkflowStageSubtask, type WorkflowStep, type WorkflowTimelineChange,
} from "./staff-workflow-model";
import "./staff-workflow-timeline-editor.css";
import { WorkflowDotSettingsFields } from "./workflow-dot-settings-fields";
import { workflowDotDefaultColor, workflowDotRecurrenceLabels } from "./staff-workflow-model";
import { WorkflowDotLabel, type DotMoveControls } from "./staff-workflow-dot-move";
import { WorkflowHistoryPicker, type ReusableStage, type WorkflowHistorySources } from "./staff-workflow-history-picker";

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
  intent: Exclude<TimelineEditIntent, { kind: "dotExpense" }>;
  headingBadges?: ReactNode;
  locked?: boolean;
  stale?: boolean;
  trashAvailable?: boolean;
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
  if (!onEdit) return <h4 aria-label={title} tabIndex={-1}>{onOpen
    ? <button type="button" className="workflow-timeline-editable-title" disabled={disabled} aria-label={title + " 단계 열기"}
      onClick={event => onOpen(event.currentTarget)}>{title}</button> : title}</h4>;
  return <h4 aria-label={title} tabIndex={-1}><button type="button" className="workflow-timeline-editable-title"
    disabled={disabled} aria-label={title + " 단계 제목 수정"} aria-keyshortcuts="Enter Space F2"
    title="단계 제목 수정 · 두 번 클릭 또는 터치"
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

export function WorkflowTimelineBranches({ subtasks = [], disabled = false, onAdd, onEdit, onEditExpense, onRemove, onToggleDone, onPlan, onHelp, onInspect, inspectedDotKey, receivedDotKeys, doneFor, canToggleDot, renderMaterials, canSubmitMaterials, moveControls, expenseEditor,
  children }: {
  subtasks?: readonly WorkflowStageSubtask[];
  disabled?: boolean;
  onAdd?: () => void;
  onEdit?: (subtask: WorkflowStageSubtask) => void;
  onEditExpense?: (subtask: WorkflowStageSubtask) => void;
  onRemove?: (subtask: WorkflowStageSubtask) => void;
  onToggleDone?: (subtask: WorkflowStageSubtask) => void;
  onPlan?: (subtask: WorkflowStageSubtask) => void;
  onHelp?: (subtask: WorkflowStageSubtask) => void;
  onInspect?: (subtask: WorkflowStageSubtask, opener: HTMLElement) => void;
  inspectedDotKey?: string;
  receivedDotKeys?: ReadonlySet<string>;
  doneFor?: (subtask: WorkflowStageSubtask) => boolean;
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
  return <section className="workflow-timeline-branches" aria-label="점 업무">
    {!!subtasks.length && <ul className="workflow-timeline-branch-list">
      {subtasks.map(subtask => {
        const done = doneFor ? doneFor(subtask) : !!subtask.done;
        const materialsId = materialsPrefix + "-" + subtask.key;
        const dotColor = subtask.color ?? workflowDotDefaultColor;
        const materialHint = subtask.evidenceHint?.trim();
        return <li className="workflow-timeline-branch" key={subtask.key}
        data-material-hint={!!materialHint || undefined}
        tabIndex={-1} data-received-request={receivedDotKeys?.has(subtask.key) || undefined}
        data-workflow-subtask={subtask.key} data-drawer-inspected-dot={subtask.key === inspectedDotKey || undefined}
        data-dot-insert={subtask.key === moveControls?.insertBefore || undefined} data-done={done || undefined}>
        <WorkflowDotLabel controls={moveControls} dotKey={subtask.key} title={subtask.title} disabled={disabled}>
          {subtask.important
            ? <svg className="workflow-dot-priority" viewBox="0 0 24 24" role="img" aria-label="중요 점 업무" focusable="false">
                <title>중요 점 업무</title>
                <path d="m12 2.5 2.9 6 6.6.9-4.8 4.7 1.2 6.6-5.9-3.1-5.9 3.1 1.1-6.6L2.5 9.4l6.6-.9Z"
                  fill={dotColor} stroke={dotColor} strokeLinejoin="round" strokeWidth="1.8" />
              </svg>
            : <span className="workflow-dot-color" aria-hidden="true" style={{ backgroundColor: dotColor }} />}
          <strong className="workflow-timeline-branch-text">{subtask.title}</strong>
          {receivedDotKeys?.has(subtask.key) && <small className="workflow-help-direction">받은 요청</small>}
          {subtask.recurrence === "repeat" && <small className="workflow-dot-repeat">{workflowDotRecurrenceLabels.repeat}</small>}
          {done && <span className="visually-hidden">완료</span>}
        </WorkflowDotLabel>
        <WorkflowDotActions dot={subtask} done={done} disabled={disabled} onToggleDone={!canToggleDot || canToggleDot(subtask) ? onToggleDone : undefined}
          onEdit={onEdit} onEditExpense={onEditExpense} onRemove={onRemove} onPlan={onPlan} onHelp={onHelp} onInspect={onInspect} inspected={subtask.key === inspectedDotKey}
          moveControls={moveControls} materialsId={canSubmitMaterials ? materialsId : undefined} />
        {expenseEditor?.dotKey === subtask.key ? expenseEditor.panel : subtask.expense &&
          <p className="workflow-dot-expense-summary">{subtask.expense.budgetSource} {subtask.expense.paymentMethod}
            {subtask.expense.subject && <> · {subtask.expense.subject}</>}</p>}
        {materialHint && <p className="workflow-dot-preparation"><strong>[자료]</strong> {materialHint}</p>}
        {renderMaterials?.(subtask, materialsId)}
      </li>; })}
    </ul>}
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

export function StaffWorkflowTimelineEditor({ intent, headingBadges, locked = false, stale = false, trashAvailable, onCancel, onSave, history, onLinkCalendarDot }: EditorProps) {
  const step = "step" in intent ? intent.step : undefined;
  const subtask = "subtask" in intent ? intent.subtask : undefined;
  const dot = intent.kind === "addDot" || intent.kind === "editDot" || intent.kind === "removeDot";
  const removing = intent.kind === "removeStep" || intent.kind === "removeDot";
  const creating = intent.kind === "addStep" || intent.kind === "addDot";
  const editHeading = intent.kind === "editStep";
  const currentTitle = subtask?.title ?? step?.title ?? "";
  const [title, setTitle] = useState(creating ? "" : currentTitle);
  const [minutes, setMinutes] = useState(step?.estimatedMinutes?.toString() ?? "");
  const [requirement, setRequirement] = useState<WorkflowRequirement>(step?.requirement ?? "optional");
  const requirementLocked = step?.status === "not_applicable" || step?.status === "skipped";
  const [important, setImportant] = useState(subtask?.important ?? false);
  const [done, setDone] = useState(subtask?.done ?? false);
  const [evidenceHint, setEvidenceHint] = useState(subtask?.evidenceHint ?? "");
  const [dotSettings, setDotSettings] = useState<WorkflowDotSettings>({
    ...(subtask?.color && { color: subtask.color }), ...(subtask?.recurrence && { recurrence: subtask.recurrence }),
  });
  const [stageDots, setStageDots] = useState<WorkflowStageSubtask[]>([]);
  const [expenseDraft, setExpenseDraft] = useState(() => expenseDraftFor(undefined));
  const [reuseFiles, setReuseFiles] = useState<WorkflowFileReference[]>([]);
  const [applied, setApplied] = useState(false);
  const form = useRef<HTMLFormElement>(null);
  const createdSubtaskKey = useRef<string | null>(null);
  const initialSubtasks = step?.subtasks ?? [];
  const estimate = minutes.trim() === "" ? null : Number(minutes);
  const invalidEstimate = estimate !== null && (!Number.isInteger(estimate) || estimate < 1 || estimate > workflowStepEstimateLimit);
  const atLimit = intent.kind === "addDot" && initialSubtasks.length >= workflowStageSubtaskLimit;
  const newDotExpense = expenseFromDraft(expenseDraft);
  const incompleteExpense = intent.kind === "addDot" && expenseDraft.mode === "expense" && newDotExpense === undefined;
  const invalid = stale || locked || atLimit || incompleteExpense || (!removing && (!title.trim() || (!dot && invalidEstimate)));
  const subject = dot ? "점 업무" : "단계";

  useLayoutEffect(() => {
    const first = form.current?.querySelector<HTMLInputElement>('input[type="text"][required]') ??
      form.current?.querySelector<HTMLButtonElement>('button[type="button"]');
    first?.focus();
    if (intent.kind === "editStep" && first instanceof HTMLInputElement) first.select();
  }, [intent.kind]);

  const signature = JSON.stringify([title, minutes, requirement, important, done, evidenceHint, dotSettings, stageDots, reuseFiles, expenseDraft]);
  const initial = useRef(signature);
  const dirty = !removing && signature !== initial.current;
  useCalendarDrawerDraft({ dirty, busy: locked, canSave: !invalid, label: subject + " 저장", save });
  function closeOnEscape(event: KeyboardEvent<HTMLFormElement>) {
    if (event.key !== "Escape" || event.nativeEvent.isComposing) return;
    // Escape in the inline stage editor returns to its heading. Closing the drawer still checks the draft.
    if (!editHeading && dirty && form.current?.closest("dialog.shared-duty-calendar-drawer")) return;
    event.preventDefault();
    event.stopPropagation();
    if (!locked) onCancel();
  }

  function save() {
    if (invalid) return false;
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
          subtasks = [...initialSubtasks, { key: createdSubtaskKey.current, title: title.trim(), important, done: false, ...dotSettings,
            ...(evidenceHint.trim() ? { evidenceHint: evidenceHint.trim() } : {}),
            ...(newDotExpense !== undefined ? { expense: newDotExpense } : {}) }];
        } else if (intent.kind === "editDot") {
          subtasks = initialSubtasks.map(value => value.key === intent.subtask.key ?
            { ...value, title: title.trim(), important, done, ...dotSettings,
              ...(evidenceHint.trim() || value.evidenceHint ? { evidenceHint: evidenceHint.trim() } : {}) } : value);
        } else {
          subtasks = initialSubtasks.filter(value => value.key !== intent.subtask.key);
        }
        const reuseMaterials = intent.kind === "addDot" && createdSubtaskKey.current && reuseFiles.length ? {
          dotKey: createdSubtaskKey.current,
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
      setMinutes(plan.estimatedMinutes?.toString() ?? "");
      setStageDots(plan.subtasks);
    } else if (intent.kind === "addDot" && plan.subtasks.length) {
      const item = plan.subtasks[0];
      setReuseFiles(plan.files ?? []);
      setTitle(item.title);
      setImportant(item.important);
      setDotSettings({ ...(item.color && { color: item.color }), ...(item.recurrence && { recurrence: item.recurrence }) });
      setEvidenceHint(item.evidenceHint ?? "");
    }
    setApplied(true);
  }

  return <form ref={form} className="workflow-timeline-editor" data-edit-heading={editHeading || undefined} onSubmit={event => { event.preventDefault(); void save(); }} onKeyDown={closeOnEscape}>
    <fieldset disabled={locked || stale}>
      <legend>{subject}{removing ? " 삭제 확인" : creating ? " 추가" : " 수정"}</legend>
      {removing ? <p className="workflow-timeline-editor-wide">
        ‘{currentTitle}’ {dot ? "점 업무를" : "단계를"} 삭제하시겠습니까?
        {trashAvailable && <><br />{dutyTrashRetention}</>}
      </p> : <>
        {history && intent.kind === "addDot" && <WorkflowHistoryPicker {...history} kind="addDot" onApply={usePrior} onLinkCalendarDot={dirty ? undefined : onLinkCalendarDot} />}
        {editHeading ? <div className="workflow-step-heading workflow-timeline-editor-wide">
          <input aria-label="단계 제목" type="text" required maxLength={workflowStepTitleLimit} value={title}
            onChange={event => setTitle(event.currentTarget.value)} />
          {headingBadges}
        </div> : <label className={dot ? "workflow-timeline-editor-wide" : undefined}>
          {dot ? "점 업무명" : "단계 제목"}
          <input type="text" required maxLength={workflowStepTitleLimit} value={title}
            onChange={event => setTitle(event.currentTarget.value)} />
        </label>}
        {dot && <WorkflowDotSettingsFields value={dotSettings} onChange={change => setDotSettings(old => ({ ...old, ...change }))} />}
        {intent.kind === "addDot" && <details className="workflow-timeline-editor-wide"
          onInvalidCapture={event => { event.currentTarget.open = true; }}>
          <summary>점 업무 지출</summary>
          <WorkflowDotExpenseChoice value={expenseDraft} onChange={setExpenseDraft} />
        </details>}
        {dot && <label className="workflow-timeline-editor-wide">준비할 자료
          <input type="text" value={evidenceHint} maxLength={workflowStepTitleLimit} placeholder="필요한 양식이나 증빙 이름"
            onChange={event => setEvidenceHint(event.currentTarget.value)} />
        </label>}
        {dot ? <div className="workflow-timeline-editor-checks workflow-timeline-editor-wide">
          <label className="workflow-timeline-editor-check">
            <input type="checkbox" checked={important} onChange={event => setImportant(event.currentTarget.checked)} />
            <span className="workflow-timeline-star" aria-hidden="true">{important ? "★" : "☆"}</span> 중요 업무
          </label>
          {intent.kind === "editDot" && <label className="workflow-timeline-editor-check">
            <input type="checkbox" checked={done} onChange={event => setDone(event.currentTarget.checked)} /> 완료
          </label>}
        </div> : <label>예상 소요 시간 (분)
          <input type="number" min={1} max={workflowStepEstimateLimit} step={1} placeholder="선택 입력"
            value={minutes} onChange={event => setMinutes(event.currentTarget.value)} />
        </label>}
        {!dot && <div className="workflow-timeline-editor-checks workflow-timeline-editor-wide">
          <label className="workflow-timeline-editor-check">
            <input type="checkbox" role="switch" checked={requirement === "required"} disabled={requirementLocked}
              onChange={event => setRequirement(event.currentTarget.checked ? "required" : step?.requirement === "conditional" ? "conditional" : "optional")} />
            필수 단계
          </label>
          {requirement !== "required" && <label>단계 기준
            <select value={requirement} disabled={requirementLocked}
              onChange={event => setRequirement(event.currentTarget.value === "conditional" ? "conditional" : "optional")}>
              <option value="optional">선택</option><option value="conditional">조건부</option>
            </select>
          </label>}
        </div>}
        {history && intent.kind === "addStep" && <WorkflowHistoryPicker
          {...history} kind={intent.kind} onApply={usePrior} />}
        {applied && <p role="status" className="workflow-timeline-editor-wide">지난 계획을 반영했습니다.
          {intent.kind === "addDot" && <> {reuseFiles.length ? "연결할 원본 자료 " + reuseFiles.length + "개" : "첨부 없이 업무만 가져옵니다."}</>}
          {intent.kind === "addStep" && stageDots.length > 0 && <> 점 업무 {stageDots.length}건 · {stageDots.map(item => item.title).join(", ")}</>}
        </p>}
        {reuseFiles.length > 0 && <button type="button" className="workflow-reuse-clear workflow-timeline-editor-wide" onClick={() => setReuseFiles([])}>자료 연결 선택 해제</button>}
      </>}
    </fieldset>
    {stale && <p role="alert" className="workflow-error">다른 저장으로 단계가 변경되었습니다. 최신 내용으로 편집을 다시 시작해 주세요.</p>}
    <div className="workflow-controls">
      <button type="button" disabled={locked} onClick={onCancel}>취소</button>
      <button type="submit" disabled={invalid} className={removing ? "workflow-timeline-remove" : "workflow-primary"}>
        {removing ? (trashAvailable ? "휴지통으로 이동" : "삭제 확인") : subject + " 저장"}
      </button>
    </div>
  </form>;
}
