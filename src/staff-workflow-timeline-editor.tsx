import { WorkflowActionButton } from "./workflow-action-button";
import { useLayoutEffect, useRef, useState, type FormEvent, type KeyboardEvent, type ReactNode } from "react";
import {
  workflowDotRecurrenceLabels, workflowStageSubtaskLimit, workflowStepEstimateLimit, workflowStepTitleLimit,
  type WorkflowDotSettings, type WorkflowRequirement, type WorkflowStageSubtask, type WorkflowStep, type WorkflowTimelineChange,
} from "./staff-workflow-model";
import "./staff-workflow-timeline-editor.css";
import { WorkflowDotSettingsFields } from "./workflow-dot-settings-fields";
import { WorkflowDotMove, type DotMoveControls } from "./staff-workflow-dot-move";
import { WorkflowHistoryPicker, type ReusableStage, type WorkflowHistorySources } from "./staff-workflow-history-picker";

export type TimelineEditIntent =
  | { kind: "addStep" }
  | { kind: "editStep"; step: WorkflowStep }
  | { kind: "removeStep"; step: WorkflowStep }
  | { kind: "addDot"; step: WorkflowStep }
  | { kind: "editDot"; step: WorkflowStep; subtask: WorkflowStageSubtask }
  | { kind: "removeDot"; step: WorkflowStep; subtask: WorkflowStageSubtask };

export type TimelineEditChange =
  | Omit<Extract<WorkflowTimelineChange, { action: "add" | "update" }>, "stepKey">
  | { action: "remove" };

type EditorProps = {
  intent: TimelineEditIntent;
  headingBadges?: ReactNode;
  locked?: boolean;
  stale?: boolean;
  onCancel: () => void;
  onSave: (change: TimelineEditChange) => void;
  history?: WorkflowHistorySources;
};

export function WorkflowTimelineStepTitle({ title, onEdit, disabled = false }: {
  title: string;
  onEdit?: (opener: HTMLElement) => void;
  disabled?: boolean;
}) {
  if (!onEdit) return <h4>{title}</h4>;
  return <h4 className="workflow-timeline-editable-title" tabIndex={disabled ? undefined : 0}
    title={disabled ? undefined : "두 번 눌러 단계 제목 수정"} aria-keyshortcuts={disabled ? undefined : "Enter F2"}
    onDoubleClick={event => { if (!disabled) onEdit(event.currentTarget); }}
    onKeyDown={event => {
      if (!disabled && !event.nativeEvent.isComposing && !event.repeat && (event.key === "F2" || event.key === "Enter")) {
        event.preventDefault();
        onEdit(event.currentTarget);
      }
    }}>{title}</h4>;
}

export function WorkflowTimelineEstimate({ minutes }: { minutes?: number | null }) {
  if (minutes == null) return null;
  const hours = Math.floor(minutes / 60);
  const remaining = minutes % 60;
  const duration = hours ? hours + "시간" + (remaining ? " " + remaining + "분" : "") : minutes + "분";
  return <span className="workflow-timeline-estimate">예상 {duration}</span>;
}

export function WorkflowTimelineBranches({ subtasks = [], disabled = false, onAdd, onEdit, onRemove, onToggleDone, renderMaterials, moveControls,
  children }: {
  subtasks?: readonly WorkflowStageSubtask[];
  disabled?: boolean;
  onAdd?: () => void;
  onEdit?: (subtask: WorkflowStageSubtask) => void;
  onRemove?: (subtask: WorkflowStageSubtask) => void;
  onToggleDone?: (subtask: WorkflowStageSubtask) => void;
  moveControls?: DotMoveControls;
  renderMaterials?: (subtask: WorkflowStageSubtask) => ReactNode;
  children?: ReactNode;
}) {
  const completionFocus = useRef<HTMLButtonElement | null>(null);
  useLayoutEffect(() => {
    if (disabled || !completionFocus.current) return;
    const button = completionFocus.current;
    completionFocus.current = null;
    if (button.isConnected && document.activeElement === document.body) button.focus({ preventScroll: true });
  }, [disabled, subtasks]);

  if (!subtasks.length && !onAdd && !children) return null;
  const full = subtasks.length >= workflowStageSubtaskLimit;
  return <section className="workflow-timeline-branches" aria-label="점 업무">
    {!!subtasks.length && <ul className="workflow-timeline-branch-list">
      {subtasks.map(subtask => <li className="workflow-timeline-branch" key={subtask.key}
        data-workflow-subtask={subtask.key} data-dot-insert={subtask.key === moveControls?.insertBefore || undefined} data-done={subtask.done || undefined}>
        <div className="workflow-timeline-branch-label">
          <span className="workflow-dot-color" aria-hidden="true" style={subtask.color ? { backgroundColor: subtask.color } : undefined} />
          {subtask.important && <span className="workflow-timeline-star" role="img" aria-label="중요 점 업무">★</span>}
          <span className="workflow-timeline-branch-text"><strong title={subtask.title}>{subtask.title}</strong>
            <small className="workflow-dot-recurrence">{workflowDotRecurrenceLabels[subtask.recurrence ?? "once"]}</small>
            {subtask.evidenceHint && <small>준비할 자료 · {subtask.evidenceHint}</small>}</span>
          {subtask.done && <span className="workflow-timeline-branch-done">완료</span>}
        </div>
        {(onToggleDone || onEdit || onRemove || moveControls) && <div className="workflow-controls workflow-timeline-branch-actions">
          {onToggleDone && <WorkflowActionButton icon="check" disabled={disabled} aria-pressed={!!subtask.done} label={(subtask.done ? "점 업무 완료 취소" : "점 업무 완료") + " · " + subtask.title} tooltip={subtask.done ? "완료 취소" : "완료"}
            onClick={event => {
              completionFocus.current = event.currentTarget;
              onToggleDone(subtask);
            }} />}
          {onEdit && <WorkflowActionButton icon="edit" disabled={disabled} label={"점 업무 수정 · " + subtask.title} tooltip="점 업무 수정"
            onClick={() => onEdit(subtask)} />}
          {moveControls && <WorkflowDotMove key={moveControls.revision} controls={moveControls} dotKey={subtask.key} title={subtask.title} disabled={disabled} />}
          {onRemove && <WorkflowActionButton icon="remove" disabled={disabled}
            label={"점 업무 삭제 · " + subtask.title} tooltip="점 업무 삭제" onClick={() => onRemove(subtask)} />}
        </div>}
        {renderMaterials?.(subtask)}
      </li>)}
    </ul>}
    {onAdd && !children && <button type="button" className="workflow-timeline-branch-add"
      disabled={disabled || full} onClick={onAdd}>점 업무 추가</button>}
    {onAdd && full && <p className="workflow-subtle">이 단계에는 점 업무를 {workflowStageSubtaskLimit}개까지 등록할 수 있습니다.</p>}
    {children}
  </section>;
}

export function StaffWorkflowTimelineEditor({ intent, headingBadges, locked = false, stale = false, onCancel, onSave, history }: EditorProps) {
  const step = "step" in intent ? intent.step : undefined;
  const subtask = "subtask" in intent ? intent.subtask : undefined;
  const dot = intent.kind === "addDot" || intent.kind === "editDot" || intent.kind === "removeDot";
  const removing = intent.kind === "removeStep" || intent.kind === "removeDot";
  const creating = intent.kind === "addStep" || intent.kind === "addDot";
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
  const [applied, setApplied] = useState(false);
  const form = useRef<HTMLFormElement>(null);
  const createdSubtaskKey = useRef<string | null>(null);
  const initialSubtasks = step?.subtasks ?? [];
  const estimate = minutes.trim() === "" ? null : Number(minutes);
  const invalidEstimate = estimate !== null && (!Number.isInteger(estimate) || estimate < 1 || estimate > workflowStepEstimateLimit);
  const atLimit = intent.kind === "addDot" && initialSubtasks.length >= workflowStageSubtaskLimit;
  const invalid = stale || locked || atLimit || (!removing && (!title.trim() || (!dot && invalidEstimate)));
  const subject = dot ? "점 업무" : "단계";

  useLayoutEffect(() => {
    const first = form.current?.querySelector<HTMLElement>("input, button");
    first?.focus();
    if (intent.kind === "editStep" && first instanceof HTMLInputElement) first.select();
  }, [intent.kind]);

  function closeOnEscape(event: KeyboardEvent<HTMLFormElement>) {
    if (event.key !== "Escape" || event.nativeEvent.isComposing) return;
    event.preventDefault();
    event.stopPropagation();
    if (!locked) onCancel();
  }

  function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (invalid) return;
    switch (intent.kind) {
      case "addStep":
        onSave({ action: "add", title: title.trim(), estimatedMinutes: estimate, subtasks: stageDots, requirement });
        break;
      case "editStep":
        onSave({ action: "update", title: title.trim(), estimatedMinutes: estimate, subtasks: initialSubtasks, requirement });
        break;
      case "removeStep":
        onSave({ action: "remove" });
        break;
      case "addDot":
      case "editDot":
      case "removeDot": {
        let subtasks: WorkflowStageSubtask[];
        if (intent.kind === "addDot") {
          createdSubtaskKey.current ??= crypto.randomUUID();
          subtasks = [...initialSubtasks, { key: createdSubtaskKey.current, title: title.trim(), important, done: false, ...dotSettings,
            ...(evidenceHint.trim() ? { evidenceHint: evidenceHint.trim() } : {}) }];
        } else if (intent.kind === "editDot") {
          subtasks = initialSubtasks.map(value => value.key === intent.subtask.key ?
            { ...value, title: title.trim(), important, done, ...dotSettings,
              ...(evidenceHint.trim() || value.evidenceHint ? { evidenceHint: evidenceHint.trim() } : {}) } : value);
        } else {
          subtasks = initialSubtasks.filter(value => value.key !== intent.subtask.key);
        }
        onSave({ action: "update", title: intent.step.title, estimatedMinutes: intent.step.estimatedMinutes ?? null, subtasks });
        break;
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
      setTitle(item.title);
      setImportant(item.important);
      setDotSettings({ ...(item.color && { color: item.color }), ...(item.recurrence && { recurrence: item.recurrence }) });
      setEvidenceHint(item.evidenceHint ?? "");
    }
    setApplied(true);
  }

  const editHeading = intent.kind === "editStep";
  return <form ref={form} className="workflow-timeline-editor" data-edit-heading={editHeading || undefined} onSubmit={save} onKeyDown={closeOnEscape}>
    <fieldset disabled={locked || stale}>
      <legend>{subject}{removing ? " 삭제 확인" : creating ? " 추가" : " 수정"}</legend>
      {removing ? <p className="workflow-timeline-editor-wide">
        ‘{currentTitle}’ {dot ? "점 업무를" : "단계를"} 삭제하시겠습니까?
      </p> : <>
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
        {history && (intent.kind === "addStep" || intent.kind === "addDot") && <WorkflowHistoryPicker
          {...history} kind={intent.kind} onApply={usePrior} />}
        {applied && <p role="status" className="workflow-timeline-editor-wide">지난 계획을 반영했습니다.
          {intent.kind === "addStep" && stageDots.length > 0 && <> 점 업무 {stageDots.length}건 · {stageDots.map(item => item.title).join(", ")}</>}
        </p>}
      </>}
    </fieldset>
    {stale && <p role="alert" className="workflow-error">다른 저장으로 단계가 변경되었습니다. 최신 내용으로 편집을 다시 시작해 주세요.</p>}
    <div className="workflow-controls">
      <button type="button" disabled={locked} onClick={onCancel}>취소</button>
      <button type="submit" disabled={invalid} className={removing ? "workflow-timeline-remove" : "workflow-primary"}>
        {removing ? "삭제 확인" : subject + " 저장"}
      </button>
    </div>
  </form>;
}
