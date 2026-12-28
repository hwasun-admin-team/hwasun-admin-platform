import { UndoEmptyWorkflow } from "./staff-workflow-attach-undo";
import { useResultNotice } from "./status-toast-view";
import { atDot, missingDotMaterial, pendingCaption, type PendingRows, usePendingRows } from "./dot-material-status";
import { materialPerDay, needsNewMaterial } from "./duty-material-reminder";
import type { DutyAttachmentApi } from "./shared-duty-attachment-api";
import { DutyAttachmentList } from "./shared-duty-attachments";
import { DutySavedReferenceFiles } from "./shared-duty-add-references";
import { WorkflowArchiveMaterials } from "./workflow-archive-materials";
import { WorkflowArchiveSeries } from "./workflow-archive-series";
import { seoulToday } from "./directory-presentation";
import { CaseFiles, StageMaterialShelf } from "./workflow-stage-material-shelf";
import { CalendarDrawerDraftContext, type CalendarDraftRef, useCalendarDrawerDraft } from "./shared-duty-drawer-draft";
import { NextStageFiles, SavedStageReferences, useSavedStageReferences } from "./staff-workflow-saved-references";
import { stageMaterials } from "./workflow-stage-materials";
import { DutyStageProgressSummary, dutyStageSnapshot, type DutyDotTarget, type DutyStageSnapshot, type DutyStageTarget } from "./shared-duty-detail-overview";
import { CalendarTimelineMaterials, type CalendarTimelineCompanion } from "./calendar-timeline-companion";
import { dutyAssigneeLabel, dutyAssignees, isDutyAssignedTo } from "./shared-duty-assignees";
import { createDutySearch } from "./shared-duty-search";
import { useCallback, useContext, useEffect, useId, useImperativeHandle, useLayoutEffect, useMemo, useRef, useState, type FormEvent, type ReactNode, type RefObject } from "react";
import { createPortal } from "react-dom";
import type { SupabaseClient } from "@supabase/supabase-js";
import { SharedDutyError, type SharedDutyScope, type SharedDuty } from "./shared-staff-duty-api";
import { createStaffWorkflowApi, reserveStaffWorkflowRequest } from "./staff-workflow-api";
import { createStaffWorkflowFilesApi, staffWorkflowOriginalKey, type StaffWorkflowFile } from "./staff-workflow-files-api";
import { DutyRelationHistory } from "./duty-relation-history";
import { WorkflowMaterialLibrary, type MaterialRevisionAction } from "./staff-workflow-material-library";
import { useTimelineDotReferences, TimelineDotReferences } from "./workflow-timeline-dot-references";
import { WorkflowReferenceFiles } from "./workflow-reference-files";
import { saveWorkflowFile } from "./staff-workflow-save-file";
import { DotPlanEditor, type DotPlanTarget } from "./workflow-dot-plan-editor";
import type { WorkflowDotPlan } from "./staff-workflow-dot-plans-api";
import { dotAssignmentChanged } from "./workflow-dot-assignment-events";
import { CalendarStateChip } from "./calendar-state-chip";
import { WorkflowStageMore, type StageSecondaryAction } from "./workflow-stage-more";
import { WorkflowStageStatus } from "./workflow-stage-status";
import { WorkflowFilePicker } from "./staff-workflow-file-picker";
import { DotFileUpload, type DotUploadItem } from "./workflow-dot-files";
import { composeStageHelp, stageHelpChanged } from "./staff-workflow-help-address";
import { StageHelpControl, useStageRequests } from "./staff-workflow-stage-help";
import { WorkflowStageMemos } from "./staff-workflow-stage-memos";
import { useStageMemoPreviews } from "./staff-stage-memo-previews";
import { StaffPurchaseExecutionPanel } from "./staff-purchase-execution-panel";
import { appendPurchasePhases, isPurchaseWorkflow, type PurchasePhase } from "./staff-workflow-purchase-preset";
import { PurchaseProcedurePicker, PurchaseStageTeam } from "./staff-workflow-purchase-picker";
import { collectFinalEvidence, WorkflowExpenditure, WorkflowFinalEvidence, type EvidenceRequestDraft } from "./staff-workflow-final-evidence";
import { StaffWorkflowNextWork } from "./staff-workflow-next-work";
import { WorkflowActionButton, WorkflowActionIcon } from "./workflow-action-button";
import { dotDropAt, type DotDrop } from "./staff-workflow-dot-move";
import { WorkflowStageMarker } from "./staff-workflow-stage-marker";
import type { WorkflowFlowLink } from "./staff-workflow-flow";
import { workflowArchiveClassLabels, type WorkflowArchiveClass } from "./staff-workflow-map";
import { StaffWorkflowFlowPanel, StaffWorkflowInbox, StaffWorkflowStepReferences } from "./staff-workflow-flow-panel";
import { calendarEvidenceCases, calendarStageEvidence } from "./shared-duty-calendar-suggestions";
import {
  StaffWorkflowTimelineEditor, WorkflowDotExpenseEditor, WorkflowTimelineBranches, WorkflowTimelineEstimate, WorkflowTimelineStepTitle,
  type TimelineEditChange, type TimelineEditIntent,
} from "./staff-workflow-timeline-editor";
import {
  workflowCaseProcedureLabel, workflowCaseSection, workflowCategoryLabels, workflowModeLabels, workflowProcedures, workflowStageSubtaskLimit,
  workflowRequirementLabels, workflowStatusLabels, workflowStoragePath,
  workflowSectionKey, workflowStepLimit, workflowVersionLabel,
  type WorkflowCaseSummary, type WorkflowDetails, type WorkflowStageSubtask,
} from "./staff-workflow-model";
import "./staff-workflow-workspace.css";
import "./duty-next-action.css";
import "./staff-workflow-filters.css";

type Props = {
  categoryByDuty?: ReadonlyMap<string, string>;
  tasks?: readonly SharedDuty[];
  cases: WorkflowCaseSummary[];
  loading: boolean;
  loadError?: string;
  client: SupabaseClient;
  scope: SharedDutyScope;
  active: () => boolean;
  canManage: boolean;
  onChanged: (change?: "timeline" | "plan", progress?: WorkflowDetails) => void;
  requestedCaseId?: string | null;
  inbox?: { locked: boolean; reloadToken: number; onOpenCase: (id: string, step: string) => void };
  onCloseCase?: () => void;
  onCaseAddressChange?: (id: string) => void;
  onOpenMap?: (caseId: string, nodeId?: string) => void;
  onPendingChange?: (pending: boolean) => void;
  onCompleteWork?: (dutyId: string) => Promise<void>;
  recurringDutyIds?: ReadonlySet<string>;
  materialSections?: readonly string[];
  dutyAttachmentApi?: DutyAttachmentApi;
  initialMaterialQuery?: string;
  initialOriginalId?: string;
  onReturnCalendar?: () => void;
  canUseForms?: boolean;
  reloadToken?: number;
};
type DialogMode = "evidence" | "archive";
type DialogProps = Pick<Props, "dutyAttachmentApi" | "categoryByDuty" | "tasks" | "cases" | "client" | "scope" | "active" | "canManage" | "onChanged" | "onPendingChange" | "onCompleteWork" | "onOpenMap" | "reloadToken"> & {
  id: string;
  mode: DialogMode;
  onClose: () => void;
  relatedCases?: WorkflowCaseSummary[];
  initialStepTitle?: string;
  initialStepKey?: string;
};
type CalendarProgressSummary = {
  target: HTMLDivElement | null;
  taskId: string;
  onOpenItem?: (target: DutyStageTarget) => void;
};
type CalendarPanelProps = Omit<DialogProps, "onClose" | "mode"> & { onOpenSavedMaterial?: (fileId: string) => void; inputsLocked: boolean; initialStepKey?: string; dotOccurrenceOn?: string | null; relatedDuties?: ReactNode; stageJump?: RefObject<((target: DutyStageTarget) => void) | null>; onStageSummary?: (value: DutyStageSnapshot) => void; progressSummary?: CalendarProgressSummary; companion?: CalendarTimelineCompanion;
  toolbox?: { active: "home" | "links" | "children" | "originals" | "references" | "evidence" | "history" | "goals" | null; close: () => void; back: () => void; complete?: () => void; checklist?: () => void };
};
type View = "open" | "closed" | "standards" | "materials" | "series";
type CaseStep = WorkflowDetails["case"]["steps"][number];
type StepStatus = CaseStep["status"];
type WorkflowApi = ReturnType<typeof createStaffWorkflowApi>;
type FilesApi = ReturnType<typeof createStaffWorkflowFilesApi>;
type Command = Exclude<Parameters<WorkflowApi["command"]>[0], { op: "create" | "attach" }>;
type FileKind = StaffWorkflowFile["kind"];
type Mutation =
  | { kind: "case"; command: Command; toggleDot?: true; focusMovedDot?: boolean; reservation?: Awaited<ReturnType<typeof reserveStaffWorkflowRequest>> }
  | { kind: "upload"; file: File; fileKind: FileKind; stepKey: string | null; dotKey?: string; requestId: string };
type EditingStep = { key: string; approve: boolean; revision: number };
type EditingTimeline = { intent: TimelineEditIntent; stepKey: string; revision: number };
const archiveViews = { open: "진행 중", closed: "완료 이력", materials: "분류별 제출 자료", standards: "표준 절차", series: "점 업무 묶음" } as const;
const deadlineFilters = { overdue: "기한 지남", today: "오늘 마감", unset: "마감 미정" } as const;
type DeadlineFilter = keyof typeof deadlineFilters;
function deadlineGroup(dueOn: string | null, today: string) {
  return !dueOn ? "unset" : dueOn < today ? "overdue" : dueOn === today ? "today" : "";
}
const historyLabels = {
  create: "업무 시작", step: "단계 저장", approveSkip: "이번 회차 예외 승인",
  setExpenditure: "지출 여부 변경", finish: "증빙 정리 완료", editTimeline: "타임라인 변경",
} as const;
const timestamp = new Intl.DateTimeFormat("ko-KR", { dateStyle: "medium", timeStyle: "short", timeZone: "Asia/Seoul" });

function TimelineRemovalDialog({ label, children, locked, onCancel }: { label: string; children: ReactNode; locked: boolean; onCancel: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  useLayoutEffect(() => {
    const node = dialog.current!;
    node.showModal();
    // Focus the safe response first, including when this dialog opens over the calendar drawer.
    node.querySelector<HTMLButtonElement>('button[type="button"]')?.focus();
    return () => node.close();
  }, []);
  return <dialog ref={dialog} className="workflow-removal-dialog" aria-label={label}
    onCancel={event => { event.preventDefault(); event.stopPropagation(); if (!locked) onCancel(); }}>
    {children}
  </dialog>;
}

function categoryEntries() {
  return Object.entries(workflowCategoryLabels) as [WorkflowCaseSummary["category"], string][];
}

function formatTimestamp(value: string) {
  return timestamp.format(new Date(value));
}

function Requirement({ value }: { value: CaseStep["requirement"] }) {
  return <span className="workflow-requirement" data-requirement={value}>{workflowRequirementLabels[value]}</span>;
}

function CaseSummary({ entry, showSection = false, today }: { entry: WorkflowCaseSummary; showSection?: boolean; today?: string }) {
  const deadline = today && entry.status === "open" && deadlineGroup(entry.dueOn, today);
  return <span className="workflow-case-meta">
    <span>{showSection ? workflowCaseSection(entry) : workflowCategoryLabels[entry.category]} · {entry.year}년</span>
    <span>{dutyAssigneeLabel(entry)}</span>
    <span data-deadline={deadline || undefined}>{entry.dueOn ? <>{deadline ? deadlineFilters[deadline] : "마감"} <time dateTime={entry.dueOn}>{entry.dueOn}</time></> : "마감 미정"}</span>
    {entry.status === "closed" && entry.completedAt && <time dateTime={entry.completedAt}>
      정리 완료 · {formatTimestamp(entry.completedAt)}
    </time>}
    {entry.status === "closed" && <span className="workflow-archive-class" data-class={entry.archiveClass ?? "pending"}>
      {workflowArchiveClassLabels[entry.archiveClass ?? "pending"]}
    </span>}
  </span>;
}

function ArchiveClassOptions() {
  return Object.entries(workflowArchiveClassLabels).map(([value, label]) => <option key={value} value={value}>{label}</option>);
}

function StandardProcedures() {
  return <div className="workflow-standards">
    {categoryEntries().map(([category, label]) => {
      const procedure = workflowProcedures[category];
      return <details key={category} className="workflow-standard">
        <summary><strong>{label}</strong><span>절차 {workflowVersionLabel(procedure.version)}</span></summary>
        {!!procedure.steps.length && <ol>{procedure.steps.map(step =>
          <li key={step.key}>{step.title} <Requirement value={step.requirement} /></li>
        )}</ol>}
      </details>;
    })}
  </div>;
}

function relatedCompletedCases(entry: WorkflowCaseSummary, visible: readonly WorkflowCaseSummary[]) {
  const sameTitle = workflowSectionKey(entry.title);
  const sameProcedure = new Set(calendarEvidenceCases(entry, visible).map(item => item.id));
  const source = entry.registrationSource;
  const caseDay = (item: WorkflowCaseSummary) => item.registrationSource?.anchorOn ??
    (item.completedAt ? seoulToday(new Date(item.completedAt)) : item.dueOn);
  const day = caseDay(entry);
  return visible.filter(item => {
    if (item.id === entry.id || item.status !== "closed") return false;
    if (item.id === entry.sourceCaseId) return true;
    const itemDay = caseDay(item);
    if (item.year > entry.year || day && itemDay && itemDay > day) return false;
    const prior = item.registrationSource;
    return !!source && !!prior && source.sourceDutyId === prior.sourceDutyId && source.nodeId === prior.nodeId ||
      sameProcedure.has(item.id) && item.assigneeId === entry.assigneeId && workflowSectionKey(item.title) === sameTitle;
  }).sort((a, b) => Number(b.id === entry.sourceCaseId) - Number(a.id === entry.sourceCaseId) ||
    (b.completedAt ?? b.dueOn ?? "").localeCompare(a.completedAt ?? a.dueOn ?? "") || b.year - a.year);
}

function CaseComparison({ entry, previous, locked, onOpen }: {
  entry: WorkflowCaseSummary;
  previous: readonly WorkflowCaseSummary[];
  locked: boolean;
  onOpen: (id: string) => void;
}) {
  const current = workflowProcedures[entry.category];
  return <div className="workflow-comparison">
    <section className="workflow-comparison-card" aria-label="지난 완료 사례">
      <h3>지난 완료 사례</h3>
      {previous.length ? <ul className="workflow-prior-cases">{previous.slice(0, 4).map(prior => <li key={prior.id}>
        <strong>{prior.title}</strong>
        <p><CaseSummary entry={prior} /> · {workflowCaseProcedureLabel(prior)}</p>
        <button type="button" disabled={locked} aria-label={"지난 사례 열기 · " + prior.title} onClick={() => onOpen(prior.id)}>지난 사례 열기</button>
      </li>)}</ul> : <p>열람할 수 있는 연결 사례가 없습니다.</p>}
    </section>
    <section className="workflow-comparison-card" aria-label="이번 회차 적용 절차">
      <h3>이번 회차 적용 절차</h3>
      <p>{workflowCaseSection(entry)} · 적용 절차 {workflowCaseProcedureLabel(entry)}</p>
      <p>{workflowModeLabels[entry.mode]}</p>
      {entry.mode !== "template" && current.version !== entry.basisVersion && <p className="workflow-subtle">현재 제공 절차 {workflowVersionLabel(current.version)}</p>}
    </section>
  </div>;
}

function StepEditor({ step, approve, locked, stale, onRefresh, onCancel, onSave }: {
  step: CaseStep;
  approve: boolean;
  locked: boolean;
  stale: boolean;
  onRefresh: () => void;
  onCancel: () => void;
  onSave: (status: StepStatus, note: string, followUpOn: string | null) => Promise<boolean>;
}) {
  const [status, setStatus] = useState<StepStatus>(step.status);
  const [note, setNote] = useState(approve ? "" : step.note ?? "");
  const [followUpOn, setFollowUp] = useState(step.followUpOn ?? "");
  const form = useRef<HTMLFormElement>(null);
  useEffect(() => { form.current?.querySelector<HTMLElement>("select, textarea")?.focus(); }, []);
  const options: StepStatus[] = ["pending", "active", "waiting", "done"];
  if (step.requirement === "conditional") options.push("not_applicable");
  if (step.requirement !== "required") options.push("skipped");
  if (!options.includes(status)) options.push(status);
  const needsNote = approve || status === "waiting" || status === "not_applicable" || status === "skipped";
  const dirty = status !== step.status || note !== (approve ? "" : step.note ?? "") || followUpOn !== (step.followUpOn ?? "");
  const canSave = !locked && !stale && (!needsNote || !!note.trim());
  const save = () => canSave && onSave(status, note.trim(), status === "waiting" && followUpOn ? followUpOn : null);
  useCalendarDrawerDraft({dirty, busy: locked, label: approve ? "예외 승인 저장" : "단계 진행 저장", canSave, save});
  return <form ref={form} className="workflow-step-editor" onSubmit={event => { event.preventDefault(); void save(); }}>
    <fieldset disabled={locked}>
      <legend>{approve ? "필수 단계 예외 승인" : step.title + " 단계 진행 변경"}</legend>
      {!approve && <label>상태<select value={status} onChange={event => setStatus(event.currentTarget.value as StepStatus)}>
        {options.map(value => <option key={value} value={value} disabled={step.requirement === "required" && value === "skipped"}>
          {workflowStatusLabels[value]}
        </option>)}
      </select></label>}
      {!approve && status === "done" && step.status !== "done" && step.subtasks?.some(dot => !dot.done) &&
        <p className="workflow-editor-wide workflow-subtle">이 단계에서 남은 점 업무도 함께 완료됩니다.</p>}
      {!approve && status === "waiting" && <label>재확인일<input type="date" min="1900-01-01" max="2200-12-31"
        value={followUpOn} onChange={event => setFollowUp(event.currentTarget.value)} /></label>}
      <label className="workflow-editor-wide">{approve ? "예외 승인 근거" : "진행 사유"}
        <textarea rows={2} maxLength={2000} required={needsNote} value={note} onChange={event => setNote(event.currentTarget.value)} />
      </label>
      <p className="workflow-editor-wide workflow-subtle">{approve ? "예외 승인 근거" : "진행 사유"}는 이 업무의 열람자에게 공개됩니다.</p>
      {stale && <div className="workflow-editor-wide">
        <p role="alert" className="workflow-error">다른 저장으로 단계 기록이 바뀌었습니다. 최신 내용으로 편집을 다시 시작해 주세요.</p>
        <button type="button" onClick={onRefresh}>최신 기록으로 다시 편집</button>
      </div>}
      <div className="workflow-controls workflow-editor-wide">
        <button type="button" onClick={onCancel}>취소</button>
        <button type="submit" className="workflow-primary" disabled={stale || needsNote && !note.trim()}>
          {approve ? "예외 승인 저장" : "중간 저장"}
        </button>
      </div>
    </fieldset>
  </form>;
}

function materialLocation(steps: readonly CaseStep[], stepKey: string | null, dotKey?: string | null) {
  if (!stepKey) return "업무 공통 자료";
  const step = steps.find(item => item.key === stepKey);
  const stage = step?.title ?? "기존 단계";
  if (!dotKey) return stage + " 단계 공통 자료";
  const dot = step?.subtasks?.find(item => item.key === dotKey);
  return stage + " › " + (dot?.title ?? "기존 점업무") + " 점업무 제출 자료";
}

function FileUpload({ label, action, location, locked, selected, resetKey, error, onRetry, onChange, onUpload, onCancel }: {
  label: string;
  location?: string;
  action: string;
  locked: boolean;
  selected: string | null;
  resetKey: number;
  error?: string;
  onRetry?: () => void;
  onChange: (file: File | null) => void;
  onUpload: () => Promise<boolean>;
  onCancel: () => void;
}) {
  useCalendarDrawerDraft({ dirty: !!selected, busy: !!selected && locked, canSave: !locked && !onRetry,
    label: action, save: onUpload, discard: onCancel });
  return <div className="workflow-upload" role={location ? "group" : undefined} aria-label={location}>
    {location && <small className="workflow-upload-location">저장 위치 · {location}</small>}
    <WorkflowFilePicker key={resetKey} label={label} selected={selected} disabled={locked} onChange={onChange} />
    {selected && <button type="button" disabled={locked} onClick={onCancel}>선택 취소</button>}
    <button type="button" disabled={locked || !selected} onClick={onUpload}>{action}</button>
    {error && <p className="workflow-upload-error" role="alert">{error}</p>}
    {onRetry && <button type="button" onClick={onRetry}>파일 저장 다시 시도</button>}
  </div>;
}

function DotSubmissionMaterials({ id, dot, requirements, files, fileApi, loaded, error, refreshFiles, fileRevision, registerDraft, busy, locked, reloadToken, upload, download, link, unlink, rename, revise }: {
  revise: MaterialRevisionAction;
  id: string;
  dot: WorkflowStageSubtask;
  requirements: PendingRows;
  files: StaffWorkflowFile[];
  fileApi: FilesApi;
  loaded: boolean;
  error: string;
  refreshFiles: () => number;
  fileRevision: number;
  registerDraft: (ref: CalendarDraftRef) => () => void;
  busy: boolean;
  locked: boolean;
  reloadToken: number;
  upload?: ReactNode;
  download: (file: StaffWorkflowFile) => void;
  link: (file: StaffWorkflowFile) => Promise<boolean>;
  unlink: (file: StaffWorkflowFile) => Promise<boolean>;
  rename: (file: StaffWorkflowFile, name: string) => Promise<boolean>;
}) {
  const [open, setOpen] = useState(false);
  const [openedAt, setOpenedAt] = useState(0);
  const checking = open && fileRevision < openedAt;
  const drafts = useRef(new Set<CalendarDraftRef>());
  const register = useCallback((ref: CalendarDraftRef) => {
    drafts.current.add(ref);
    const unregister = registerDraft(ref);
    return () => { drafts.current.delete(ref); unregister(); };
  }, [registerDraft]);
  const hasDraft = () => [...drafts.current].some(ref => ref.current.dirty || ref.current.busy);
  const [searchOpen, setSearchOpen] = useState(false);
  const [unlinkError, setUnlinkError] = useState("");
  const recall = useRef<HTMLElement>(null);
  const ready = loaded && !checking;
  const hasFiles = ready && files.length > 0;
  const materials = hasFiles ? `첨부파일 ${files.length}개` : ready ? (upload ? "자료 추가" : "자료 없음") : error ? "자료 조회 불가" : "자료 확인 중";
  const required = needsNewMaterial(dot.evidenceHint);
  const daily = materialPerDay(dot.evidenceHint);
  const pending = required && ready && missingDotMaterial(dot, files, requirements);
  const reminder = required && ready ? pending ? ["자료 등록 필요", pendingCaption(requirements)].filter(Boolean).join(" · ")
    : pendingCaption(requirements) || (daily ? "날짜별 자료" : "새 자료 등록 완료") : "";
  const quiet = ready && !hasFiles && !required;
  const names = hasFiles ? files.map(file => file.name).join(" · ") : "";
  const summary = [dot.title, reminder, materials, names].filter(Boolean).join(" · ");
  async function detach(file: StaffWorkflowFile) {
    setUnlinkError("");
    try {
      if (await unlink(file)) recall.current?.focus({ preventScroll: true });
    } catch (error) {
      setUnlinkError(error instanceof Error ? error.message : "자료 연결을 해제하지 못했습니다. 다시 시도해 주세요.");
    }
  }
  if (!open && !hasFiles && !upload) return required ? (
    <div className="workflow-dot-materials" tabIndex={-1} data-material-pending={pending || undefined}>
      {reminder ? <strong className="workflow-dot-reminder">{reminder}</strong> : materials}
    </div>
  ) : null;
  return <details id={id} className="workflow-dot-materials" data-quiet={quiet && !!upload || undefined}
    data-material-required={required || undefined} data-material-pending={pending || undefined}
    onToggle={event => {
      if (event.target !== event.currentTarget) return;
      const expanded = event.currentTarget.open;
      if (!expanded && hasDraft()) {
        event.currentTarget.open = true;
        return;
      }
      if (expanded === open) return;
      setOpen(expanded);
      if (expanded) setOpenedAt(refreshFiles());
    }}>
    <summary className="workflow-dot-material-summary" aria-label={summary} title={summary}
      onClick={event => {
        if (open && hasDraft()) {
          event.preventDefault();
          event.currentTarget.parentElement?.querySelector<HTMLElement>('.workflow-dot-file-name input:enabled, .workflow-dot-retry button:enabled')?.focus();
          return;
        }
        if (quiet && event.currentTarget.parentElement?.hasAttribute("open")) {
          event.currentTarget.closest("li")?.querySelector<HTMLButtonElement>('button[aria-haspopup="menu"]')?.focus({preventScroll:true});
        }
      }}>
      {reminder && <strong className="workflow-dot-reminder">{reminder}</strong>}
      <span className="workflow-dot-material-count">{hasFiles ? <WorkflowActionIcon icon="attach" /> : upload && ready && <WorkflowActionIcon icon="add" />}{materials}</span>
      {names && !open && <span className="workflow-dot-material-names">{names}</span>}
    </summary>
    {open && <CalendarDrawerDraftContext.Provider value={register}><div className="workflow-dot-submissions">
      {error && <p role="alert" className="workflow-error">{error}</p>}
      {pending && requirements?.[0]?.canUpload === false ?
          <p className="workflow-subtle">{requirements[0].assigneeName} 님이 등록할 자료입니다. 이곳에는 참고 파일을 추가할 수 있습니다.</p>
        : daily && requirements?.[0]?.perDay !== false ?
          <p className="workflow-subtle">여기에 추가하는 파일은 공통 자료입니다. 날짜별 파일은 캘린더의 ‘자료 등록 필요’에서 등록하세요.</p>
        : pending && hasFiles && <p className="workflow-subtle">이전 자료가 연결되어 있습니다. 이번 업무의 새 파일을 등록해 주세요.</p>}
      <CaseFiles fileApi={fileApi} files={ready ? files : []} busy={busy} download={download} unlink={upload ? detach : undefined}
        rename={upload ? rename : undefined} unlinkLocked={locked || !loaded} />
      {unlinkError && <p role="alert" className="workflow-error">{unlinkError}</p>}
      {upload && <>
        {upload}
        <details className="workflow-dot-recall" onToggle={event => {
          if (event.target!==event.currentTarget) return;
          if (!event.currentTarget.open && hasDraft()) { event.currentTarget.open=true; return; }
          setSearchOpen(event.currentTarget.open);
        }}>
          <summary ref={recall}>이전 자료 불러오기</summary>
          {searchOpen && <WorkflowMaterialLibrary fileApi={fileApi} dotTitle={dot.title} dotKey={dot.key}
            linkedFileKeys={new Set(files.map(staffWorkflowOriginalKey))}
            disabled={locked || !loaded} reloadToken={reloadToken} onLink={link} onRevise={revise} />}
        </details>
      </>}
    </div></CalendarDrawerDraftContext.Provider>}
  </details>;
}

function CaseHistory({ details }: { details: WorkflowDetails }) {
  const stepTitles = new Map(details.case.steps.map(step => [step.key, step.title]));
  return <details className="workflow-history">
    <summary>처리 이력 {details.history.length}건</summary>
    <ol>{[...details.history].reverse().map((entry, index) => <li key={entry.recordedAt + "-" + index}>
      <span>{historyLabels[entry.action as keyof typeof historyLabels] ?? "변경 기록"}
        {entry.stepKey && stepTitles.has(entry.stepKey) ? " · " + stepTitles.get(entry.stepKey) : ""}
        {entry.previousStatus && entry.resultingStatus && <small className="workflow-history-transition">
          {workflowStatusLabels[entry.previousStatus]} → {workflowStatusLabels[entry.resultingStatus]}
        </small>}
      </span>
      <span>{entry.actorName} · <time dateTime={entry.recordedAt}>{formatTimestamp(entry.recordedAt)}</time></span>
      {entry.note && <p>{entry.note}</p>}
    </li>)}</ol>
  </details>;
}

type EvidenceSources = Parameters<typeof calendarStageEvidence>[2];

function useCalendarEvidenceExamples(current: WorkflowCaseSummary | undefined, cases: readonly WorkflowCaseSummary[],
  api: WorkflowApi, fileApi: FilesApi): EvidenceSources {
  const ids = useMemo(() => current ? calendarEvidenceCases(current, cases).slice(0, 5).map(entry => entry.id).join(",") : "", [current, cases]);
  const [loaded, setLoaded] = useState<{ ids: string; api: WorkflowApi; sources: EvidenceSources }>();

  useEffect(() => {
    setLoaded(undefined);
    if (!ids) return;
    let active = true;
    void Promise.allSettled(ids.split(",").map(async id => {
      const [details, files] = await Promise.all([api.get(id), fileApi.list(id)]);
      return { details, files };
    })).then(results => {
      if (active) setLoaded({ ids, api, sources: results.flatMap(result => result.status === "fulfilled" ? [result.value] : []) });
    });
    return () => { active = false; };
  }, [api, fileApi, ids]);

  return loaded?.ids === ids && loaded.api === api ? loaded.sources : [];
}

function CalendarStageSuggestions({ current, step, sources }: {
  current: WorkflowCaseSummary;
  step: CaseStep;
  sources: EvidenceSources;
}) {
  const suggestions = calendarStageEvidence(current, step, sources);
  return suggestions.length ? <aside className="workflow-calendar-suggestions" aria-label="등록 참고 자료">
    <strong>같은 단계의 등록 참고</strong>
    <ul>{suggestions.map(({ label, caseCount }) => <li key={label}>{label} · 완료 사례 {caseCount}건</li>)}</ul>
  </aside> : null;
}

function WorkflowCaseDetail({ id, cases, tasks, categoryByDuty, allCases, api, fileApi, dutyAttachmentApi, onOpenSavedMaterial, scope, active, canManage, onChanged, onClose, closeLabel, onOpen, onOpenMap, initialArchiveDot,
  onPendingChange, onCompleteWork, reloadToken, dialogMode, initialStepTitle, initialStepKey, initialOriginalId, dotOccurrenceOn = null, calendarDrawer = false, inputsLocked = false, relatedDuties, onStageSummary, stageJump, progressSummary, companion, toolbox }: {
  id: string;
  tasks?: readonly SharedDuty[];
  categoryByDuty?: Props["categoryByDuty"];
  allCases?: WorkflowCaseSummary[];
  cases: WorkflowCaseSummary[];
  api: WorkflowApi;
  fileApi: FilesApi;
  dutyAttachmentApi?: DutyAttachmentApi;
  onOpenSavedMaterial?: CalendarPanelProps["onOpenSavedMaterial"];
  scope: SharedDutyScope;
  active: Props["active"];
  canManage: boolean;
  onChanged: Props["onChanged"];
  onClose: () => void;
  closeLabel: string;
  onOpen: (id: string) => void;
  onOpenMap?: Props["onOpenMap"];
  onPendingChange: Props["onPendingChange"];
  onCompleteWork: Props["onCompleteWork"];
  reloadToken: number;
  dialogMode?: DialogMode;
  initialStepTitle?: string;
  initialStepKey?: string;
  initialOriginalId?: string;
  initialArchiveDot?: DutyDotTarget;
  dotOccurrenceOn?: string | null;
  calendarDrawer?: boolean;
  inputsLocked?: boolean;
  relatedDuties?: ReactNode;
  toolbox?: CalendarPanelProps["toolbox"];
  onStageSummary?: (value: DutyStageSnapshot) => void;
  stageJump?: CalendarPanelProps["stageJump"];
  progressSummary?: CalendarProgressSummary;
  companion?: CalendarTimelineCompanion;
}) {
  const [details, setDetails] = useState<WorkflowDetails | null>(null);
  const [files, setFiles] = useState<StaffWorkflowFile[]>([]);
  const materialRows = usePendingRows();
  const [reading, setReading] = useState(true);
  // A confirmed progress change only needs the canonical case and its linked DOT statuses.
  // Keep the currently authorized summary and material panels mounted while writes stay locked.
  const [progressRevision, setProgressRevision] = useState(0);
  // Let the parent consume the already permission-checked detail read. A closed
  // drawer or failed/superseded confirmation must still reconcile both lists.
  const pendingProgress = useRef<number | null>(null);
  const confirmation = useRef<{
    revision: number; id: string; api: typeof api; reload: number; reloadToken: number;
    read: Promise<WorkflowDetails>;
  } | null>(null);
  function settleProgress(result?: WorkflowDetails) {
    const revision = pendingProgress.current;
    if (revision === null) return;
    pendingProgress.current = null;
    if (active()) onChanged("timeline", result?.case.revision === revision ? result : undefined);
  }
  useEffect(() => () => settleProgress(), []);
  const confirmingProgress = !!details && details.case.revision < progressRevision;
  const loading = reading && !confirmingProgress;
  const [filesLoading, setFilesLoading] = useState(true);
  const [readError, setReadError] = useState("");
  const [filesError, setFilesError] = useState("");
  const relationOpener = useRef<HTMLElement | null>(null);
  const [relationDrawer, setRelationDrawer] = useState<{ step?: string; link?: string; pickDot?: boolean } | null>(null);
  const [stepLinks, setStepLinks] = useState<WorkflowFlowLink[] | null>(null);
  const [linksError, setLinksError] = useState("");
  const [linksRetry, setLinksRetry] = useState(0);
  const [flowBusy, setFlowBusy] = useState(false);
  const [referenceBusy, setReferenceBusy] = useState(false);
  const [helpBusy, setHelpBusy] = useState(false);
  const [dotPlanTarget, setDotPlanTarget] = useState<DotPlanTarget | null>(null);
  const [memoStep, setMemoStep] = useState<string | null>(null);
  const [memoPending, setMemoPending] = useState(false);
  const [writeError, setWriteError] = useState("");
  const [feedback, setFeedback, toastMode] = useResultNotice();
  const [savedMaterialId, setSavedMaterialId] = useState<string>();
  const [reload, setReload] = useState(0);
  const [occurrenceRevision, setOccurrenceRevision] = useState(0);
  const [occurrenceError, setOccurrenceError] = useState("");
  const localOccurrenceEvent = useRef<Event | null>(null);
  useEffect(() => {
    const changed = (event: Event) => {
      if (event !== localOccurrenceEvent.current) setReload(value => value + 1);
    };
    window.addEventListener(dotAssignmentChanged, changed);
    return () => window.removeEventListener(dotAssignmentChanged, changed);
  }, []);
  // A dated check writes occurrence rows only. Other views still receive the usual
  // notification, and unrelated assignment changes still revalidate this drawer.
  function occurrenceSaved() {
    setOccurrenceRevision(value => value + 1);
    const event = new Event(dotAssignmentChanged);
    localOccurrenceEvent.current = event;
    window.dispatchEvent(event);
    localOccurrenceEvent.current = null;
    window.dispatchEvent(new Event(stageHelpChanged));
    onChanged("plan");
  }
  const [busy, setBusy] = useState(false);
  const [summaryDot, setSummaryDot] = useState<{ target: DutyDotTarget; occurrenceOn: string | null }>();
  const retainedSummaryDot = summaryDot && summaryDot.occurrenceOn === dotOccurrenceOn ? summaryDot.target : undefined;
  const occurrenceReload = reload + occurrenceRevision;
  const showRoundDates = details?.case.id === id && details.case.steps.some(step => step.subtasks?.length);
  // An occurrence view already reads its plans before the case details arrive.
  // Do not fetch it a second time when the timeline finishes loading.
  const loadPlans = !!dotOccurrenceOn || showRoundDates;
  const [occurrencePlans, setOccurrencePlans] = useState<{
    api: WorkflowApi; date: string | null; caseId: string; reload: number; reloadToken: number; rows: WorkflowDotPlan[];
  }>();
  useEffect(() => {
    setOccurrenceError("");
    if (!loadPlans) return;
    let current = true;
    void api.dotPlans.byCase(id).then(rows => {
      if (current) setOccurrencePlans({
        api, date: dotOccurrenceOn, caseId: id, reload: occurrenceReload, reloadToken,
        rows: rows.filter(row => row.occurrenceOn === dotOccurrenceOn || !dotOccurrenceOn && row.daily),
      });
    }).catch(error => {
      if (current) {
        setOccurrencePlans(undefined);
        setOccurrenceError(error instanceof Error ? error.message : "회차별 진행 상태를 불러오지 못했습니다.");
      }
    });
    return () => { current = false; };
  }, [api, id, dotOccurrenceOn, occurrenceReload, reloadToken, loadPlans]);
  const plansForDate = occurrencePlans?.api === api && occurrencePlans.caseId === id && occurrencePlans.date === dotOccurrenceOn
    ? occurrencePlans.rows : undefined;
  const helpRecords = useStageRequests(api.help, id, reloadToken + reload);
  const loadHelpRecipients = useCallback(async () => (await api.flow(id)).recipients, [api, id]);
  const [retry, setRetry] = useState<Mutation | null>(null);
  const progressOpener = useRef<{ key:string; afterRevision?:number } | null>(null);
  const [editing, setEditing] = useState<EditingStep | null>(null);
  const [timelineEdit, setTimelineEdit] = useState<EditingTimeline | null>(null);
  const [draggedStep, setDraggedStep] = useState<{ key: string; revision: number } | null>(null);
  const [draggedDot, setDraggedDot] = useState<{ from: string; dot: string; revision: number } | null>(null);
  const [dotTarget, setDotTarget] = useState<string | null>();
  const [dropTarget, setDropTarget] = useState<string | null>(null);
  const [expandedSteps, setExpandedSteps] = useState<ReadonlyMap<string, boolean>>(() => new Map());
  const stagePanelId = useId();
  const addressedStage = useRef("");
  function expandStage(key: string) {
    setExpandedSteps(current => current.get(key) === true ? current : new Map(current).set(key, true));
  }
  function openStageNotes(key: string) {
    expandStage(key);
    setMemoStep(key);
    requestAnimationFrame(() => {
      const panel = document.getElementById(stagePanelId + "-notes-" + key);
      panel?.focus({ preventScroll: true });
      panel?.scrollIntoView({ block: "nearest" });
    });
  }
  function toggleStage(key: string, recommended: boolean) {
    setExpandedSteps(current => new Map(current).set(key, !(current.get(key) ?? recommended)));
  }
  const movedDotFocus = useRef<{ step: string; dot: string; previousRevision: number } | null>(null);
  const timelineList = useRef<HTMLOListElement>(null);
  const stagePointer = useRef<{ pointerId: number; key: string; revision: number; timelineX: number; timelineY: number } | null>(null);
  useEffect(() => {
    const clear = () => { stagePointer.current = null; };
    const release = (event: PointerEvent) => {
      if (event.pointerId === stagePointer.current?.pointerId) clear();
    };
    window.addEventListener("pointerup", release);
    window.addEventListener("pointercancel", release);
    window.addEventListener("blur", clear);
    return () => {
      window.removeEventListener("pointerup", release);
      window.removeEventListener("pointercancel", release);
      window.removeEventListener("blur", clear);
    };
  }, []);
  const [outcome, setOutcome] = useState("");
  const [outcomeRevision, setOutcomeRevision] = useState<number | null>(null);
  const [fileDraft, setFileDraft] = useState<{ intent: string; file: File } | null>(null);
  const [resetFile, setResetFile] = useState(0);
  const [selectedStep, setSelectedStep] = useState("");
  const [uploaderStep, setUploaderStep] = useState<string | null>(null);
  const shelfHeading = useRef<HTMLHeadingElement>(null);
  const focusShelf = useRef(false);
  const shelfOpener = useRef<HTMLButtonElement | null>(null);
  useLayoutEffect(() => {
    if (focusShelf.current && shelfHeading.current) {
      focusShelf.current = false;
      shelfHeading.current.focus();
    }
  }, [uploaderStep, expandedSteps]);
  const inFlight = useRef(false);
  const mounted = useRef(false);
  const detailRoot = useRef<HTMLElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const timelineOpener = useRef<HTMLElement | null>(null);
  const timelineAdd = useRef<HTMLButtonElement>(null);
  const noteId = useId();
  const uploaderId = useId();

  useLayoutEffect(() => {
    const element = detailRoot.current;
    if (!element) return;
    // The same detail can occupy a full page or a narrow calendar drawer.
    // Observe its available width once per resize, outside nested timeline layout.
    const observer = new ResizeObserver(([entry]) => {
      const width = entry.contentRect.width;
      if (!width) return;
      const rem = Number.parseFloat(getComputedStyle(element.ownerDocument.documentElement).fontSize);
      const size = [width >= 590 && "wide", width <= 24 * rem && "compact"].filter(Boolean).join(" ");
      if (element.dataset.workflowDetailSize !== size) element.dataset.workflowDetailSize = size;
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    mounted.current = true;
    heading.current?.focus();
    return () => { mounted.current = false; };
  }, []);

  useEffect(() => {
    let current = true;
    setReading(true);
    setReadError("");
    const pending = confirmation.current;
    confirmation.current = null;
    const read = pending && pending.revision === progressRevision && pending.id === id &&
      pending.api === api && pending.reload === reload && pending.reloadToken === reloadToken
      ? pending.read : api.get(id);
    void read.then(result => {
      if (!current) return;
      if (result.case.revision < progressRevision) {
        throw new SharedDutyError("unavailable", "저장한 진행 상태를 아직 불러오지 못했습니다. 다시 조회해 주세요.");
      }
      if (pendingProgress.current === progressRevision) settleProgress(result);
      setDetails(result);
      const steps = result.case.steps;
      if (dialogMode === "evidence" && !calendarDrawer) {
        const preferred = initialStepTitle?.trim().normalize("NFKC");
        const matches = preferred ? steps.filter(step => step.title.trim().normalize("NFKC") === preferred) : [];
        setSelectedStep(key => steps.find(step => step.key === key)?.key ??
          (matches.length === 1 ? matches[0].key : undefined) ??
          steps.find(step => step.status === "active" || step.status === "waiting")?.key ??
          steps.find(step => step.status === "pending")?.key ?? steps[0]?.key ?? "");
      }
    }).catch(error => {
      if (current) {
        if (pendingProgress.current === progressRevision) settleProgress();
        setDetails(null);
        setReadError(error instanceof Error ? error.message : "업무 회차를 불러오지 못했습니다.");
        // Revalidate the hidden group list before returning to it after an access change.
        if (initialArchiveDot && error instanceof SharedDutyError && error.code === "access" && active()) onChanged();
      }
    }).finally(() => { if (current) setReading(false); });
    return () => { current = false; };
  }, [api, id, reload, reloadToken, progressRevision, dialogMode, initialStepTitle, calendarDrawer]);

  const fileQuery = useRef(0);
  const [fileRevision, setFileRevision] = useState(0);
  // Start reference validation with the file read, not again when a slower file list finishes.
  // fileRevision remains the *completed* read marker for DOT panels.
  const [referenceRevision, setReferenceRevision] = useState(0);
  const references = useSavedStageReferences(fileApi,id,referenceRevision,!!details && !readError);
  const receivedServices = useMemo(()=>({files:fileApi,workflow:api,actorId:scope.userId}),[fileApi,api,scope.userId]);
  const refreshFiles = useCallback(() => {
    const revision = ++fileQuery.current;
    setReferenceRevision(revision);
    void fileApi.list(id).then(rows => {
      if (fileQuery.current === revision) { setFiles(rows); setFilesError(""); }
    }).catch(error => {
      if (fileQuery.current === revision) {
        setFiles([]);
        setFilesError(error instanceof Error ? error.message : "저장된 파일을 불러오지 못했습니다.");
      }
    }).finally(() => {
      if (fileQuery.current === revision) { setFileRevision(revision); setFilesLoading(false); }
    });
    return revision;
  }, [fileApi, id]);
  useEffect(() => {
    setFilesLoading(true); setFilesError("");
    refreshFiles();
    return () => { fileQuery.current++; };
  }, [refreshFiles, reload, reloadToken]);

  useEffect(() => fileApi.access.subscribe((target, visibility) => {
    if (target.source !== "workflow") return;
    setFiles(rows => rows.map(file => (file.originalFileId ?? file.id) === target.fileId &&
      (file.originalCaseId ?? file.caseId) === target.parentId ? { ...file, visibilityMode: visibility } : file));
  }), [fileApi]);

  const registerDrawerDraft = useContext(CalendarDrawerDraftContext);
  const stageDrafts = useRef(new Set<CalendarDraftRef>());
  const registerStageDraft = useCallback((ref: CalendarDraftRef) => {
    stageDrafts.current.add(ref);
    const unregister = registerDrawerDraft?.(ref);
    return () => { stageDrafts.current.delete(ref); unregister?.(); };
  }, [registerDrawerDraft]);
  const [dotDraftCount, setDotDraftCount] = useState(0);
  const registerDotDraft = useCallback((ref: CalendarDraftRef) => {
    const unregister = registerStageDraft(ref);
    setDotDraftCount(count => count + 1);
    return () => { setDotDraftCount(count => count - 1); unregister(); };
  }, [registerStageDraft]);
  const keepsDraft = dotDraftCount > 0 || memoPending || flowBusy || referenceBusy || helpBusy || busy || !!retry || !!editing || !!timelineEdit || !!fileDraft || !!outcome.trim();
  useEffect(() => { onPendingChange?.(keepsDraft); }, [keepsDraft, onPendingChange]);
  useEffect(() => () => onPendingChange?.(false), [onPendingChange]);

  function refresh() { setReload(value => value + 1); }

  async function run(action: () => Promise<void>, errorTarget: "case" | "picker" = "case") {
    if (!active() || inFlight.current) return false;
    inFlight.current = true;
    onPendingChange?.(true);
    setBusy(true);
    setWriteError("");
    setFeedback("");
    setSavedMaterialId(undefined);
    try {
      await action();
      return mounted.current && active();
    } catch (error) {
      if (errorTarget === "picker") throw error;
      if (mounted.current && active()) setWriteError(error instanceof Error ? error.message : "요청을 처리하지 못했습니다.");
      return false;
    } finally {
      inFlight.current = false;
      if (mounted.current && active()) {
        setBusy(false);
      }
    }
  }

  async function appendPurchase(selected: PurchasePhase[]) {
    await run(async () => {
      try {
        const current = await api.get(id);
        const count = await appendPurchasePhases(current, selected, async command => {
          const reservation = await reserveStaffWorkflowRequest(scope, command);
          if (!active() || !mounted.current) throw new Error("현재 업무를 다시 열어 주세요.");
          try {
            const result = await api.command(command, reservation.id);
            reservation.release();
            return result;
          } catch (error) {
            if (error instanceof SharedDutyError && error.code === "invalid") reservation.release();
            throw error;
          }
        });
        if (active() && mounted.current) setFeedback(count ? "구매 절차 " + count + "단계를 추가했습니다." : "선택한 구매 단계가 이미 있습니다.", true);
      } catch (error) {
        if (error instanceof SharedDutyError && error.code === "access") { setDetails(null); setFiles([]); }
        throw new Error((error instanceof Error ? error.message : "구매 절차를 저장하지 못했습니다.") + " 저장된 단계는 유지됩니다. 남은 단계를 다시 선택해 주세요.");
      } finally {
        if (active() && mounted.current) { refresh(); onChanged(); }
      }
    });
  }

  async function send(mutation: Mutation) {
    let accepted = false;
    const finished = await run(async () => {
      try {
        let message: string;
        let savedProgress = 0;
        if (mutation.kind === "upload") {
          const saved = await fileApi.upload(id, mutation.fileKind, mutation.file, mutation.requestId, mutation.stepKey ?? undefined, mutation.dotKey);
          if (!mounted.current || !active()) return;
          if (saved.kind === "material" && !saved.originalFileId) setSavedMaterialId(saved.id);
          message = mutation.fileKind === "final" ? "확정 결과 파일을 저장했습니다."
            : materialLocation(details?.case.steps ?? [], mutation.stepKey, mutation.dotKey) + "에 저장했습니다.";
        } else {
          mutation.reservation ??= await reserveStaffWorkflowRequest(scope, mutation.command);
          if (!mounted.current || !active()) return;
          const receipt = await api.command(mutation.command, mutation.reservation.id);
          mutation.reservation.release();
          if (calendarDrawer && !dotOccurrenceOn && (mutation.toggleDot || mutation.command.op === "setDotDone" ||
            mutation.command.op === "step" || mutation.command.op === "approveSkip")) {
            savedProgress = receipt.revision;
          }
          message = mutation.command.op === "setExpenditure" ? "최종업무 지출 여부를 저장했습니다." : mutation.command.op === "finish" ? "최종 저장했습니다." :
            mutation.command.op === "approveSkip" ? "이번 회차 예외를 승인했습니다." :
              mutation.command.op === "setDotDone" ? (mutation.command.done ? "점 업무를 완료했습니다." : "점 업무 완료를 취소했습니다.") :
              mutation.command.op === "step" && mutation.command.status === "done" ? "단계를 완료했습니다." :
              mutation.command.op === "editTimeline" && mutation.command.action === "moveDot" ? "점 업무를 이동했습니다." :
              mutation.command.op === "editTimeline" && timelineEdit?.intent.kind === "dotExpense" ? "지출 방법을 저장했습니다." :
              mutation.command.op === "editTimeline" && details?.trashAvailable
                && (timelineEdit?.intent.kind === "removeDot" || timelineEdit?.intent.kind === "removeStep") ? "휴지통으로 이동했습니다." :
              mutation.command.op === "editTimeline" ? "진행 타임라인을 저장했습니다." : "중간 저장했습니다.";
        }
        if (!mounted.current || !active()) return;
        accepted = true;
        // Start the authorized confirmation on receipt, before redrawing the
        // drawer or refreshing alerts. The detail effect still owns validation.
        if (savedProgress > (details?.case.revision ?? 0)) {
          const read = api.get(id);
          // A close or a newer reload may supersede this promise before the effect runs.
          void read.catch(() => {});
          confirmation.current = { revision: savedProgress, id, api, reload, reloadToken, read };
        }
        setRetry(null);
        if (mutation.kind === "upload") {
          setFileDraft(null);
          setResetFile(value => value + 1);
        } else {
          if (progressOpener.current && (mutation.command.op === "step" || mutation.command.op === "approveSkip")) {
            progressOpener.current.afterRevision = mutation.command.expectedRevision;
          }
          setEditing(null);
          if (mutation.command.op === "finish") { setOutcome(""); setOutcomeRevision(null); }
          if (mutation.command.op === "editTimeline" && timelineEdit) dismissTimelineEditor();
          if (mutation.focusMovedDot && mutation.command.op === "editTimeline" && mutation.command.action === "moveDot") {
            movedDotFocus.current = { step: mutation.command.toStepKey, dot: mutation.command.dotKey, previousRevision: mutation.command.expectedRevision };
          }
        }
        setFeedback(message, true);
        if (mutation.kind === "case" && (mutation.command.op === "step" || mutation.command.op === "approveSkip" || mutation.command.op === "setDotDone" ||
          mutation.command.op === "editTimeline" && mutation.command.action === "update")) window.dispatchEvent(new Event(stageHelpChanged));
        if (savedProgress && savedProgress > (details?.case.revision ?? 0)) setProgressRevision(savedProgress);
        else refresh();
        // These actions also affect the current user's completion in the duty list.
        const refreshDuty = mutation.kind === "case" && (mutation.command.op === "editTimeline" ||
          mutation.command.op === "setDotDone" || mutation.command.op === "step" || mutation.command.op === "approveSkip");
        if (refreshDuty && savedProgress > (details?.case.revision ?? 0) && details?.case.assigneeId === scope.userId) {
          pendingProgress.current = savedProgress;
        } else onChanged(refreshDuty ? "timeline" : undefined);
      } catch (error) {
        if (mounted.current && active()) {
          if (error instanceof SharedDutyError && error.code !== "unavailable") {
            if (error.code !== "access" && mutation.kind === "case") mutation.reservation?.release();
            setRetry(null);
            if (error.code === "access") {
              setDetails(null);
              setFiles([]);
            }
            refresh();
          } else {
            setRetry(mutation);
            setWriteError("저장 결과를 확인하지 못했습니다. 같은 요청을 다시 보내 저장 상태를 확인하세요.");
            return;
          }
        }
        throw error;
      }
    });
    return finished && accepted;
  }

  function command(command: Command) { return send({ kind: "case", command }); }

  async function download(file: StaffWorkflowFile) {
    await run(async () => {
      const blob = await fileApi.download(file.caseId, file);
      if (!mounted.current || !active()) return;
      saveWorkflowFile(blob, file.name);
    });
  }

  function toggleStageFiles(stepKey: string, alreadyOpen: boolean, opener?: HTMLButtonElement) {
    setUploaderStep(alreadyOpen ? null : stepKey);
    if (alreadyOpen) {
      const previous = shelfOpener.current;
      requestAnimationFrame(() => {
        if (previous?.isConnected && !previous.disabled) { previous.focus(); return; }
        const stage = detailRoot.current?.querySelector(`[data-workflow-step="${CSS.escape(stepKey)}"]`);
        const replacement = stage?.querySelector<HTMLButtonElement>(`[data-stage-file-trigger="${previous?.dataset.stageFileTrigger || "count"}"]:enabled`)
          ?? stage?.querySelector<HTMLButtonElement>("[data-stage-file-trigger]:enabled, .workflow-step-heading button:enabled");
        replacement?.focus();
      });
      return;
    }
    shelfOpener.current = opener ?? null;
    focusShelf.current = true;
    expandStage(stepKey);
    setFilesLoading(true);
    setStepLinks(null);
    refresh();
  }

  async function downloadStageMaterials(stepKey: string, selected: StaffWorkflowFile[], source = "", progress?: (count: number) => void) {
    if (!selected.length) return;
    const current = () => mounted.current && active();
    const matches = (row: StaffWorkflowFile, file: StaffWorkflowFile) => row.caseId === file.caseId && row.id === file.id
      && row.kind === "material" && row.sha256 === file.sha256 && row.size === file.size && staffWorkflowOriginalKey(row) === staffWorkflowOriginalKey(file);
    async function verifyLocation() {
      const direct = !source.startsWith("link:") && selected.some(file => file.caseId === id) ? await fileApi.list(id) : [];
      const missing = selected.filter(file => !direct.some(row => matches(row, file) && row.stepKey === stepKey
        && (!source || source === (row.dotKey ? "dot:" + row.dotKey : "stage"))));
      if (!missing.length) return selected;
      if (source.startsWith("dot:")) throw new SharedDutyError("access", "현재 이 점 업무에서 열람할 수 없는 자료입니다.");
      const links = source === "stage" ? [] : (await api.flow(id)).links.filter(link => link.caseId === id && link.stepKey === stepKey &&
        (!source || source === "link:" + link.id));
      if (missing.some(file => !links.some(link => link.sourceCaseId === file.caseId && link.files.some(row => matches(row, file))))) {
        throw new SharedDutyError("access", "현재 이 단계에서 열람할 수 없는 자료입니다.");
      }
      return selected;
    }
    await run(async () => {
      try {
        await verifyLocation();
        if (!current()) return;
        if (selected.length === 1) {
          const file = selected[0];
          const blob = await fileApi.download(file.caseId, file);
          await verifyLocation();
          if (current()) saveWorkflowFile(blob, file.name);
        } else {
          const { makeEvidenceArchive, evidenceArchiveName } = await import("./staff-workflow-evidence-zip");
          const blob = await makeEvidenceArchive(selected, file => fileApi.download(file.caseId, file), current, count => progress?.(count), verifyLocation);
          const step = details?.case.steps.find(item => item.key === stepKey);
          if (current()) saveWorkflowFile(blob, evidenceArchiveName([details?.case.title, step?.title].filter(Boolean).join("_")));
        }
      } catch (error) {
        if (current()) { setFilesLoading(true); setStepLinks(null); refresh(); }
        throw error;
      }
    });
  }

  const locked = reading || confirmingProgress || busy || !!retry || inputsLocked;
  useLayoutEffect(() => {
    const target = progressOpener.current;
    if (locked || editing || !target || target.afterRevision !== undefined && (details?.case.revision ?? 0) <= target.afterRevision) return;
    const row = timelineList.current?.querySelector<HTMLElement>('[data-workflow-step="' + CSS.escape(target.key) + '"]');
    progressOpener.current = null;
    if (document.activeElement === document.body || !document.activeElement?.isConnected) {
      (row?.querySelector<HTMLElement>("button.workflow-step-status:not(:disabled)") ??
        row?.querySelector<HTMLElement>("button.workflow-timeline-editable-title:not(:disabled), button.workflow-stage-toggle:not(:disabled)"))?.focus({preventScroll:true});
    }
  },[editing,locked,details?.case.revision]);

  const snapshot = details?.case;
  const parentDuty = tasks?.find(task => task.id === snapshot?.dutyId);
  const dotPeriod = { startOn: parentDuty?.calendar?.startOn, dueOn: parentDuty?.dueOn ?? snapshot?.dueOn };
  const stageMemoRows = useStageMemoPreviews(api.stageMemos, !readError && snapshot?.id === id ? [id] : [],
    calendarDrawer ? reloadToken + reload : snapshot).get(id);
  // A refresh keeps the last authorized case on screen. Preserve its stage recommendations
  // while loading so open DOT material panels and their drafts stay mounted.
  const stageProjection = useMemo(() => {
    if (readError || snapshot?.id !== id) return;
    const progress = dutyStageSnapshot(snapshot, dotOccurrenceOn ? { date: dotOccurrenceOn, plans: plansForDate } : undefined,
      calendarDrawer ? { files: filesLoading || filesError ? null : files, links: stepLinks, pending: materialRows } : undefined, retainedSummaryDot);
    if (!calendarDrawer || initialStepTitle || progress.state !== "ready") return progress;
    // Keep the overview, default expanded step and the next button aligned.
    // A stage already underway (including waiting) retains its priority.
    const current = progress.pending.find(row => row.key === progress.currentKey);
    if (current?.state !== "pending" || snapshot.steps[current.position - 1]?.requirement === "required") return progress;
    const required = progress.pending.find(row => row.state === "pending" && snapshot.steps[row.position - 1]?.requirement === "required");
    if (!required) return progress;
    const recommendedStageKeys = new Set(progress.recommendedStageKeys);
    recommendedStageKeys.delete(current.key);
    recommendedStageKeys.add(required.key);
    return {...progress, current:required.title, currentKey:required.key, recommendedStageKeys};
  }, [id, readError, snapshot, dotOccurrenceOn, plansForDate, calendarDrawer, initialStepTitle, filesLoading, filesError, files, stepLinks, retainedSummaryDot, materialRows]);
  const stageProgress = useMemo<DutyStageSnapshot>(() => !loading && stageProjection ? stageProjection
    : { id, state: readError ? "error" : "loading" }, [id, loading, readError, stageProjection]);
  useEffect(() => { onStageSummary?.(stageProgress); }, [onStageSummary, stageProgress]);
  useLayoutEffect(() => {
    const moved = movedDotFocus.current;
    if (!moved || !snapshot || locked || snapshot.revision <= moved.previousRevision) return;
    movedDotFocus.current = null;
    // A committed move remounts the row in another stage. Leave an intentionally focused control alone.
    if (document.activeElement !== document.body && !(document.activeElement instanceof HTMLDialogElement)) return;
    const row = timelineList.current?.querySelector<HTMLElement>(
      `[data-workflow-step="${CSS.escape(moved.step)}"] [data-workflow-subtask="${CSS.escape(moved.dot)}"]`);
    row?.querySelector<HTMLButtonElement>('button[aria-haspopup="menu"]')?.focus({ preventScroll: true });
  }, [snapshot, locked]);
  const archiveJumped = useRef(false);
  useLayoutEffect(() => {
    if (!initialArchiveDot || archiveJumped.current || snapshot?.id !== id || loading) return;
    archiveJumped.current = true;
    // Keep focus on a control the user has already reached while the detail was loading.
    if (document.activeElement !== heading.current && document.activeElement !== document.body) return;
    const step = timelineList.current?.querySelector<HTMLElement>(`[data-workflow-step="${CSS.escape(initialArchiveDot.stepKey)}"]`);
    const target = initialArchiveDot.dotKey
      ? step?.querySelector<HTMLElement>(`[data-workflow-subtask="${CSS.escape(initialArchiveDot.dotKey)}"]`)
      : step;
    if (target) {
      target.focus({ preventScroll: true });
      target.scrollIntoView({ block: "center" });
    }
  }, [id, initialArchiveDot, loading, snapshot]);
  const outcomeStale = outcomeRevision !== null && outcomeRevision !== snapshot?.revision;
  const open = snapshot?.status === "open";
  const coassignee = open && snapshot.assignmentRole === "coassignee";
  const edit = !!open && !!details?.canEdit;
  const review = !!open && canManage && !!details?.canManage;
  const canSubmitDot = edit || review;
  const missingSteps = snapshot?.steps.filter(step =>
    step.status === "waiting" || step.requirement === "required" && step.status !== "done" && step.status !== "skipped"
  ) ?? [];
  const finalFiles = files.filter(file => file.kind === "final");
  const materialFiles = files.filter(file => file.kind === "material");
  const canReadFinal = snapshot?.assigneeId === scope.userId || canManage && details?.canManage;
  const missingFinal = snapshot?.category === "inspection" && !finalFiles.length;
  const canFinish = !!details?.workCompletedAt && !missingSteps.length && !missingFinal
    && (snapshot?.category !== "inspection" || !filesLoading && !filesError);
  const canSaveOutcome = edit && canFinish && !!outcome.trim() && outcomeRevision !== null && !outcomeStale && !locked && !editing && !timelineEdit;
  const clearOutcome = () => { setOutcome(""); setOutcomeRevision(null); };
  function saveOutcome() {
    return canSaveOutcome && outcomeRevision !== null && command({ op: "finish", id, expectedRevision: outcomeRevision, outcome: outcome.trim() });
  }
  useCalendarDrawerDraft({dirty: !!outcome.trim(), busy, label: "증빙 정리 완료", canSave: canSaveOutcome, discard: clearOutcome, save: saveOutcome});
  const previous = snapshot && !calendarDrawer && dialogMode !== "evidence" ? relatedCompletedCases(snapshot, cases) : [];

  function classifyArchive(value: WorkflowArchiveClass) {
    if (!snapshot || snapshot.status !== "closed" || !canReadFinal || locked || keepsDraft || (snapshot.archiveClass ?? "pending") === value) return;
    void run(async () => {
      try {
        const saved = await api.map.classify(id, snapshot.revision, value);
        if (!mounted.current || !active()) return;
        setDetails(current => current && current.case.id === id ? {
          ...current, case: { ...current.case, archiveClass: saved.archiveClass, revision: saved.revision },
        } : current);
        setFeedback("보관 구분을 저장했습니다.", true);
      } finally {
        if (mounted.current && active()) { refresh(); onChanged(); }
      }
    });
  }

  const evidence = dialogMode === "evidence";
  const addressed = useRef("");
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const key = params.get("dutyStep");
    if (!snapshot || !key || params.get("dutyCase") !== id || !snapshot.steps.some(step => step.key === key) || addressed.current === key) return;
    addressed.current = key;
    openEvidenceStage(key, undefined, params.get("dutyDot"));
  }, [id, snapshot]);
  function openEvidenceStage(stepKey: string, request?: EvidenceRequestDraft, dotKey?: string | null) {
    if (toolbox?.active) toolbox.close();
    expandStage(stepKey);
    if (evidence && !calendarDrawer) setSelectedStep(stepKey);
    requestAnimationFrame(() => {
      const row = detailRoot.current?.querySelector<HTMLElement>(`[data-workflow-step="${CSS.escape(stepKey)}"]`);
      if (!row || !active()) return;
      const dot = dotKey ? row.querySelector<HTMLElement>(`[data-workflow-subtask="${CSS.escape(dotKey)}"]`) : null;
      (dot ?? row.querySelector<HTMLElement>(".workflow-stage-toggle:not(:disabled)") ?? row.querySelector<HTMLElement>(".workflow-step-heading h4"))?.focus({ preventScroll: true });
      (dot ?? row).scrollIntoView({ block: "center", behavior: "instant" });
      if (request) composeStageHelp(id, stepKey, request);
    });
  }
  useImperativeHandle(stageJump, () => ({ stepKey, dotKey, linkId }: DutyStageTarget) => {
    if (locked || !active() || snapshot?.id !== id) return;
    const step = snapshot.steps.find(candidate => candidate.key === stepKey);
    if (!step) return;
    if (linkId) {
      if (stepLinks?.some(link => link.caseId === id && link.stepKey === stepKey && link.id === linkId))
        setRelationDrawer({ step: stepKey, link: linkId });
      return;
    }
    if (!dotKey || step.subtasks?.some(dot => dot.key === dotKey)) openEvidenceStage(stepKey, undefined, dotKey);
  });
  const evidenceStep = snapshot?.steps.find(step => step.key === selectedStep);
  const shownSteps = evidence && !calendarDrawer ? (evidenceStep ? [evidenceStep] : []) : snapshot?.steps ?? [];
  const nextCalendarStepKey = stageProjection?.state === "ready" ? stageProjection.currentKey : undefined;
  const initialCalendarTitle = initialStepTitle?.trim().normalize("NFKC");
  const titleMatches = initialCalendarTitle && !initialStepKey ? shownSteps.filter(step => step.title.trim().normalize("NFKC") === initialCalendarTitle) : [];
  const linkedKey = initialStepKey ?? (titleMatches.length === 1 ? titleMatches[0].key : undefined);
  const initialCalendarStep = (calendarDrawer || !!initialStepKey) && shownSteps.find(step => step.key === linkedKey)?.key;
  useEffect(() => {
    if (!initialCalendarStep || addressedStage.current === initialCalendarStep) return;
    expandStage(initialCalendarStep);
    addressedStage.current = initialCalendarStep;
    if (initialStepKey) {
      const frame = requestAnimationFrame(() => {
        detailRoot.current?.querySelector('[data-workflow-step="'+CSS.escape(initialStepKey)+'"]')?.scrollIntoView({ block: "nearest" });
      });
      return () => cancelAnimationFrame(frame);
    }
  }, [initialCalendarStep, initialStepKey]);
  const inspectedStage = shownSteps.find(step => step.key === companion?.selection?.stepKey);
  const inspectedDot = inspectedStage?.subtasks?.find(dot => dot.key === companion?.selection?.dotKey);
  // Historical recommendations are visible only in a stage shelf or the stage companion.
  const showExamples = calendarDrawer && ((edit && uploaderStep) || (companion?.target && inspectedStage && !inspectedDot));
  const evidenceExamples = useCalendarEvidenceExamples(showExamples ? snapshot : undefined, cases, api, fileApi);
  const dotReferences = useTimelineDotReferences(api.map, shownSteps.length ? snapshot?.id : undefined, reloadToken + reload + progressRevision);
  const timelineTitle = evidence && !calendarDrawer ? "단계별 진행 자료" : "진행 타임라인";
  const timelineProgress = snapshot && `완료 ${snapshot.steps.filter(step => displayedStatus(step) === "done").length}/${snapshot.steps.length}단계`;
  const canEditTimeline = (edit || review) && (!evidence || calendarDrawer);
  const companionLoaded = !loading && !filesLoading && !filesError;
  const materialsByStep = useMemo(() => {
    const byStep = new Map<string, ReturnType<typeof stageMaterials>>();
    if (calendarDrawer && companionLoaded && snapshot) {
      for (const step of snapshot.steps) byStep.set(step.key, stageMaterials(id, step, files, stepLinks ?? []));
    }
    return byStep;
  }, [calendarDrawer, companionLoaded, snapshot, id, files, stepLinks]);
  const companionMaterials = inspectedStage ? materialsByStep.get(inspectedStage.key) ?? [] : [];
  const dotMaterials = inspectedDot ? files.filter(file => file.caseId === id && file.kind === "material" &&
    file.stepKey === inspectedStage?.key && file.dotKey === inspectedDot.key) : [];
  const relatedCompanionFiles = inspectedDot ? companionMaterials.flatMap(row => {
    const source = row.sources.find(item => item.key === "stage" || item.key.startsWith("link:"));
    return source && !dotMaterials.some(file => staffWorkflowOriginalKey(file) === staffWorkflowOriginalKey(source.file)) ? [source.file] : [];
  }) : [];
  const timelineActionsLocked = locked || keepsDraft;
  const occurrencePlansRefreshing = !!plansForDate && (occurrencePlans?.reload !== occurrenceReload || occurrencePlans?.reloadToken !== reloadToken);
  const dotActionsLocked = timelineActionsLocked || occurrencePlansRefreshing;
  const [heldStage, setHeldStage] = useState<string>();
  useEffect(() => { if (!keepsDraft) setHeldStage(undefined); }, [keepsDraft]);
  const expenseDotKey = timelineEdit?.intent.kind === "dotExpense" ? timelineEdit.intent.subtask.key : undefined;
  const timelineTargetMissing = !!timelineEdit && timelineEdit.intent.kind !== "addStep" &&
    !snapshot?.steps.some(step => step.key === timelineEdit.stepKey && (!expenseDotKey || step.subtasks?.some(dot => dot.key === expenseDotKey)));

  function fileUploader(kind: FileKind, stepKey: string | null, label: string, action: string) {
    const intent = [kind, stepKey].join(":");
    const chosen = fileDraft?.intent === intent ? fileDraft.file : null;
    return <FileUpload label={label} action={action} location={kind === "material" ? materialLocation(snapshot?.steps ?? [], stepKey) : undefined}
      locked={locked || !!timelineEdit || !!fileDraft && !chosen || !chosen && dotDraftCount > 0 || calendarDrawer && !!editing}
      selected={chosen?.name ?? null} resetKey={resetFile} error={chosen ? writeError : undefined}
      onRetry={chosen && retry?.kind === "upload" && !busy ? () => void send(retry) : undefined}
      onChange={file => { setWriteError(""); setFileDraft(file ? { intent, file } : null); }}
      onCancel={() => { setFileDraft(null); setResetFile(value => value + 1); }}
      onUpload={async () => !!chosen && send({ kind: "upload", file: chosen, fileKind: kind, stepKey, requestId: crypto.randomUUID() })} />;
  }

  async function uploadDotMaterials(stepKey: string, dotKey: string, items: DotUploadItem[],
    settled: (id: string, error?: string, uncertain?: boolean) => void) {
    if (!canSubmitDot || locked) return false;
    const saved: StaffWorkflowFile[] = [];
    const finished = await run(async () => {
      // Each file owns its request ID. A retry only resends unfinished files with the same bytes and name.
      for (const { file, requestId } of items) {
        if (!mounted.current || !active()) return;
        try {
          const record = await fileApi.upload(id, "material", file, requestId, stepKey, dotKey);
          if (!mounted.current || !active()) return;
          saved.push(record);
          settled(requestId);
        } catch (error) {
          if (!mounted.current || !active()) return;
          if (error instanceof SharedDutyError && error.code === "access") {
            setDetails(null);
            setFiles([]);
            refresh();
            throw error;
          }
          const uncertain = !(error instanceof SharedDutyError) || error.code === "unavailable";
          settled(requestId, uncertain ? "저장 결과를 확인하지 못했습니다. 다시 시도해 주세요." : error.message, uncertain);
        }
      }
      if (saved.length) {
        if (saved.length === 1) setSavedMaterialId(saved[0].id);
        setFeedback("점 업무 자료 " + saved.length + "개를 저장했습니다.", true);
        refresh();
        onChanged();
      }
    });
    return finished && saved.length === items.length;
  }

  function reviseMaterial(stepKey: string, dotKey: string): MaterialRevisionAction {
    return async (parent, file, reason, requestId) => {
      if (!canSubmitDot || locked || !active() || !mounted.current) return false;
      return run(async () => {
        try {
          const saved = await fileApi.upload(id, "material", file, requestId, stepKey, dotKey, null, null, {
            parentCaseId:parent.caseId, parentFileId:parent.id, parentHash:parent.sha256, reason,
          });
          if (!active() || !mounted.current) return;
          setSavedMaterialId(saved.id);
          setFeedback("이번 회차에 수정본을 등록했습니다. 원본은 유지됩니다.",true);
          refresh();
          onChanged();
        } catch (error) {
          if (error instanceof SharedDutyError && error.code === "access" && mounted.current && active()) {
            setFiles([]);
            refresh();
          }
          throw error;
        }
      },"picker");
    };
  }

  async function updateDotMaterial(operation: "link" | "unlink" | "rename", stepKey: string, dotKey: string, file: StaffWorkflowFile, name?: string) {
    if (!canSubmitDot || locked || operation !== "rename" && keepsDraft) return false;
    if (operation === "rename" && (!name || file.canRename !== true || file.originalFileId || file.caseId !== id ||
      file.dotKey !== dotKey || file.stepKey !== stepKey || file.kind !== "material")) return false;
    return run(async () => {
      try {
        if (operation === "rename") {
          await fileApi.renameDotFile(file, name!);
          if (!mounted.current || !active()) return;
          setFeedback("파일 이름을 변경했습니다.", true);
        } else if (operation === "link") {
          const record = await fileApi.linkMaterial(id, stepKey, dotKey, file.caseId, file.id);
          if (!mounted.current || !active()) return;
          setFiles(current => current.some(item => item.id === record.id) ? current : [...current, record]);
        } else {
          await fileApi.unlinkMaterial(id, file.id);
          if (!mounted.current || !active()) return;
          setFiles(current => current.filter(item => item.id !== file.id || !item.originalFileId));
          setFeedback(file.name + " 파일을 이 DOT의 제출 자료에서 해제했습니다.", true);
        }
        refresh();
        onChanged();
      } catch (error) {
        if (error instanceof SharedDutyError && error.code === "access" && mounted.current && active()) {
          setFiles([]);
          refresh();
        }
        throw error;
      }
    }, "picker");
  }

  function startStepEditor(step: CaseStep, revision: number, approve: boolean) {
    progressOpener.current = {key:step.key};
    if (calendarDrawer) { setUploaderStep(null); expandStage(step.key); }
    setEditing({ key: step.key, approve, revision });
  }

  function dismissTimelineEditor() {
    setTimelineEdit(null);
    const opener = timelineOpener.current;
    const key = timelineEdit?.stepKey;
    timelineOpener.current = null;
    requestAnimationFrame(() => {
      const row = key ? timelineList.current?.querySelector<HTMLElement>('[data-workflow-step="' + CSS.escape(key) + '"]') : null;
      const fallback = opener?.matches(".workflow-stage-more") ? ".workflow-stage-more" : ".workflow-timeline-editable-title";
      (opener?.isConnected && !opener.matches(":disabled") ? opener : row?.querySelector<HTMLElement>(fallback) ?? timelineAdd.current)?.focus({ preventScroll: true });
    });
  }

  function openTimelineEditor(intent: TimelineEditIntent, opener = document.activeElement) {
    if (!snapshot || !canEditTimeline || timelineActionsLocked) return;
    if (intent.kind !== "addStep" && !canEditStep(intent.step)) return;
    if (intent.kind !== "addStep") expandStage(intent.step.key);
    timelineOpener.current = opener instanceof HTMLElement ? opener : null;
    setUploaderStep(null);
    setWriteError("");
    setTimelineEdit({ intent, revision: snapshot.revision, stepKey: intent.kind === "addStep" ? crypto.randomUUID() : intent.step.key });
  }

  function saveTimelineEdit(change: TimelineEditChange) {
    if (!snapshot || !canEditTimeline || locked || !timelineEdit || timelineEdit.revision !== snapshot.revision) return false;
    if (change.action === "remove" && (timelineEdit.intent.kind !== "removeStep" || stageRemovalProblem(timelineEdit.intent.step))) return false;
    return command({ op: "editTimeline", id, expectedRevision: timelineEdit.revision, stepKey: timelineEdit.stepKey, ...change });
  }

  function displayedStatus(step: CaseStep) {
    const shown = dotOccurrenceOn && stageProjection?.state === "ready"
      ? stageProjection.stages.find(row => row.key === step.key)?.state : null;
    return shown && shown !== "excluded" ? shown : step.status;
  }

  function stageBadges(step: CaseStep, compact = false) {
    if (!snapshot) return null;
    const remove = canEditStep(step) && step.requirement !== "required"
      ? (opener: HTMLButtonElement) => openTimelineEditor({kind:"removeStep",step}, opener) : undefined;
    const problem = remove && stageRemovalProblem(step);
    return <div className="workflow-step-badges">{!compact && <PurchaseStageTeam step={step} />}
      {canEditStep(step) && step.status !== "not_applicable" && step.status !== "skipped"
        ? <button type="button" role="switch" className="workflow-requirement" data-requirement={step.requirement}
          aria-checked={step.requirement === "required"} aria-label={step.title + " 필수 단계"}
          title={step.requirement === "required" ? "선택 단계로 변경" : "필수 단계로 변경"} disabled={timelineActionsLocked} onClick={() => command({
            op: "editTimeline", action: "update", id, expectedRevision: snapshot.revision, stepKey: step.key,
            title: step.title, estimatedMinutes: step.estimatedMinutes ?? null, subtasks: step.subtasks ?? [],
            requirement: step.requirement === "required" ? "optional" : "required",
          })}>{workflowRequirementLabels[step.requirement]}</button> : <Requirement value={step.requirement} />}
      {!compact && remove && <button type="button" className="workflow-stage-remove" aria-label={step.title + " 단계 삭제"}
        disabled={timelineActionsLocked || filesLoading} title={problem || "단계 삭제"} data-protected={!!problem || undefined}
        aria-haspopup="dialog" onClick={event => remove(event.currentTarget)}>삭제</button>}
      <WorkflowStageStatus step={{ ...step, status: displayedStatus(step) }} disabled={timelineActionsLocked} calendar={calendarDrawer}
        onProgress={edit ? () => startStepEditor(step, snapshot.revision, false) : undefined}
        onApprove={review && step.requirement === "required" && step.status !== "done" && step.status !== "skipped"
          ? () => startStepEditor(step, snapshot.revision, true) : undefined}
        onEdit={!compact && canEditStep(step) ? opener => openTimelineEditor({kind:"editStep",step}, opener) : undefined}
        onRemove={compact || problem ? undefined : remove} />
      {!compact && <WorkflowTimelineEstimate minutes={step.estimatedMinutes} />}
    </div>;
  }

  function timelineEditor(stepKey?: string) {
    if (!snapshot || !timelineEdit || timelineEdit.intent.kind === "dotExpense" ||
      (timelineEdit.intent.kind === "addStep" ? stepKey !== undefined : timelineEdit.stepKey !== stepKey)) return null;
    if (timelineEdit.intent.kind === "removeStep") {
      const problem = stageRemovalProblem(timelineEdit.intent.step);
      if (problem) return <TimelineRemovalDialog label="단계 삭제 안내" locked={busy} onCancel={dismissTimelineEditor}>
        <strong>‘{timelineEdit.intent.step.title}’ 단계를 삭제할 수 없습니다.</strong>
        <p>{problem}</p>
        <button type="button" disabled={busy} onClick={dismissTimelineEditor}>닫기</button>
      </TimelineRemovalDialog>;
    }
    const editor = <StaffWorkflowTimelineEditor key={timelineEdit.intent.kind + ":" + timelineEdit.stepKey}
      daily={timelineEdit.intent.kind === "editDot" && isDailyDot(timelineEdit.intent.step.key, timelineEdit.intent.subtask.key)}
      referenceCount={timelineEdit.intent.kind === "removeStep" ? references.data?.items.filter(row => row.stepKey === stepKey).length : undefined}
      trashAvailable={details?.trashAvailable} intent={timelineEdit.intent} locked={locked} stale={!canEditTimeline || snapshot.revision !== timelineEdit.revision}
      onLinkCalendarDot={calendarDrawer && tasks && timelineEdit.intent.kind === "addDot" ? () => {
        timelineOpener.current = null;
        setTimelineEdit(null);
        setRelationDrawer({ step: timelineEdit.stepKey, pickDot: true });
      } : undefined}
      history={{ current: snapshot, cases: allCases ?? cases, categoryByDuty, get: api.get, files: fileApi.list, flow: api.flow, overview: api.map.overview,
        download: file => { void download(file); } }}
      onCancel={dismissTimelineEditor} onSave={saveTimelineEdit} />;
    if (timelineEdit.intent.kind !== "removeDot" && timelineEdit.intent.kind !== "removeStep") return editor;
    return <TimelineRemovalDialog label={timelineEdit.intent.kind === "removeDot" ? "점 업무 삭제 확인" : "단계 삭제 확인"} locked={busy} onCancel={dismissTimelineEditor}>
      {editor}
      {writeError && <p role="alert" className="workflow-error">{writeError}</p>}
      {retry?.kind === "case" && <button type="button" disabled={busy} onClick={() => void send(retry)}>같은 요청 다시 보내기</button>}
    </TimelineRemovalDialog>;
  }

  function dotExpenseEditor(step: CaseStep) {
    if (!snapshot || timelineEdit?.intent.kind !== "dotExpense" || timelineEdit.stepKey !== step.key) return;
    const { subtask, step: originalStep } = timelineEdit.intent;
    return { dotKey: subtask.key, panel: <WorkflowDotExpenseEditor step={originalStep} subtask={subtask} locked={locked}
      stale={!canEditStep(step) || snapshot.revision !== timelineEdit.revision} onCancel={dismissTimelineEditor} onSave={saveTimelineEdit} /> };
  }

  const editingDot = timelineEdit?.intent.kind === "addDot" || timelineEdit?.intent.kind === "editDot" ||
    timelineEdit?.intent.kind === "removeDot";

  function stageRemovalProblem(step: CaseStep) {
    if (!canEditTimeline) return "단계를 편집할 수 없습니다.";
    if ((snapshot?.steps.length ?? 0) <= 1) return "업무에는 한 단계 이상 필요합니다. 다른 단계를 먼저 추가하세요.";
    if (step.requirement === "required") return "필수 단계는 보호됩니다. 단계 옆 ‘필수’를 눌러 ‘선택’으로 바꾼 뒤 ‘···’에서 ‘단계 삭제’를 선택하세요.";
    if (filesLoading) return "첨부 자료를 확인하고 있습니다. 잠시 후 다시 시도하세요.";
    if (filesError) return "첨부 자료를 확인할 수 없습니다. 업무를 다시 열어 자료를 확인하세요.";
    if (files.some(file => file.stepKey === step.key)) return "첨부 자료가 있는 단계입니다. 자료를 보존하려면 단계 이름이나 순서를 변경하세요.";
    if (step.subtasks?.some(dot => dot.done)) return "완료한 점 업무가 있습니다. 완료 기록을 유지하려면 단계 이름이나 순서를 변경하세요.";
    if (step.status !== "pending" || step.note || step.followUpOn ||
      details?.history.some(entry => entry.stepKey === step.key && (entry.action === "step" || entry.action === "approveSkip")))
      return "진행 기록이 있는 단계입니다. 단계 이름이나 순서를 변경하세요.";
    if (stepLinks?.some(link => link.caseId === id && link.stepKey === step.key))
      return "연결된 업무가 있습니다. 업무 지도에서 이 단계와의 연결을 먼저 해제하세요.";
    if (helpRecords.result?.rows.some(row => row.stepKey === step.key))
      return "자료·도움 요청 기록이 있는 단계입니다. 단계 이름이나 순서를 변경하세요.";
    return "";
  }

  function canEditStep(step: CaseStep) {
    return canEditTimeline && (step.requirement !== "required" || step.status !== "skipped");
  }

  function dotCompletionAction(step: CaseStep): ((dot: WorkflowStageSubtask) => void) | undefined {
    if (!snapshot) return;
    const keepStageOpen = () => {
      if (calendarDrawer) expandStage(step.key);
    };
    if (dotOccurrenceOn) {
      if (!plansForDate || !open || details?.workCompletedAt) return;
      return dot => {
        const plan = plansForDate.find(row => row.stepKey === step.key && row.dotKey === dot.key);
        if (plan?.canWork || plan?.canManage) {
          keepStageOpen();
          void run(async () => {
            await api.dotPlans.setDone(plan, !plan.done);
            if (mounted.current && active()) occurrenceSaved();
          });
        } else if (!plan && (snapshot.assigneeId === scope.userId || review)) setDotPlanTarget({
          caseId: id, stepKey: step.key, dotKey: dot.key, title: dot.title, evidenceHint: dot.evidenceHint, occurrenceOn: dotOccurrenceOn,
        });
      };
    }
    const expectedRevision = snapshot.revision;
    if (coassignee && !details?.workCompletedAt && (step.status === "pending" || step.status === "active" || step.status === "waiting" || step.dotAutoCompleted)) {
      return dot => {
        keepStageOpen();
        void command({ op: "setDotDone", id, expectedRevision, stepKey: step.key, dotKey: dot.key, done: !dot.done });
      };
    }
    if (canEditStep(step)) return dot => {
      keepStageOpen();
      void send({ kind: "case", toggleDot: true, command: {
        op: "editTimeline", action: "update", id, expectedRevision, stepKey: step.key,
        title: step.title, estimatedMinutes: step.estimatedMinutes ?? null,
        subtasks: (step.subtasks ?? []).map(item => item.key === dot.key ? { ...item, done: !item.done } : item),
      } });
    };
  }

  function isDailyDot(stepKey: string, dotKey: string) {
    return !!plansForDate?.some(row => row.daily && row.stepKey === stepKey && row.dotKey === dotKey);
  }

  function canToggleDot(step: CaseStep, dot: WorkflowStageSubtask) {
    if (isDailyDot(step.key,dot.key) || showRoundDates && !plansForDate) return false;
    if (!dotOccurrenceOn) return true;
    const plan = plansForDate?.find(row => row.stepKey === step.key && row.dotKey === dot.key);
    return plan ? plan.canManage || plan.canWork : snapshot?.assigneeId === scope.userId || review;
  }

  function summaryCompletion(target: DutyDotTarget) {
    const step = snapshot?.steps.find(candidate => candidate.key === target.stepKey);
    const dot = step?.subtasks?.find(candidate => candidate.key === target.dotKey);
    if (!step || !dot || !canToggleDot(step, dot)) return;
    const toggle = dotCompletionAction(step);
    if (!toggle) return;
    return () => {
      if (dotActionsLocked || !active()) return;
      setSummaryDot({ target, occurrenceOn: dotOccurrenceOn });
      toggle(dot);
    };
  }

  function endStageDrag() {
    stagePointer.current = null;
    setDraggedStep(null);
    setDropTarget(null);
  }

  function moveDot(from: string, dot: string, target: string, position: number, revision: number, restoreFocus = false) {
    if (!snapshot || timelineActionsLocked || snapshot.revision !== revision) return;
    const source = snapshot.steps.find(step => step.key === from);
    const destination = snapshot.steps.find(step => step.key === target);
    if (!source || !destination || !canEditStep(source) || !canEditStep(destination) ||
      (from === target && source.subtasks?.[position - 1]?.key === dot)) return;
    expandStage(target);
    void send({ kind: "case", focusMovedDot: restoreFocus, command: {
      op: "editTimeline", action: "moveDot", id, expectedRevision: revision, stepKey: from, dotKey: dot, toStepKey: target, position,
    } });
  }

  function markDotDrop(target: DotDrop | null) {
    setDropTarget(target?.step ?? null);
    setDotTarget(target?.before);
  }

  function endDotDrag() {
    setDraggedDot(null);
    markDotDrop(null);
  }

  function stageCompletionAction(step: CaseStep) {
    if (!snapshot || !edit || step.status === "skipped" || step.status === "not_applicable") return null;
    const selectedDate = step.subtasks?.length ? dotOccurrenceOn : null;
    const plans = plansForDate?.filter(plan => plan.stepKey === step.key) ?? [];
    const done = selectedDate ? step.subtasks!.every(dot => plans.some(plan => plan.dotKey === dot.key && plan.done)) : step.status === "done";
    const label = done ? "단계 완료 취소" : "단계 완료";
    const canSaveDraft = !!timelineEdit || !!editing || memoPending || !!fileDraft || dotDraftCount === 1;
    const individual = selectedDate && done && !plans.some(plan => plan.done && plan.checkedWithStage);
    const dailyPending = !selectedDate && plans.some(plan => plan.daily && !plan.done);
    const unavailable = dailyPending || selectedDate && (!plansForDate || details?.workCompletedAt || individual);
    const blocked = locked || !!selectedDate && occurrencePlansRefreshing;
    const hint = keepsDraft ? "작성 중인 내용을 먼저 저장하세요." : dailyPending ? "매일 반복하는 점 업무는 날짜별로 먼저 완료하세요." : individual
      ? "이 회차의 점 업무는 개별 완료했습니다. 취소할 점 업무의 체크를 해제하세요." : unavailable
      ? details?.workCompletedAt ? "업무 완료를 먼저 되돌려 주세요." : "회차 일정을 다시 조회해 주세요."
      : selectedDate ? selectedDate + " 회차만 " + label : !done && step.subtasks?.some(dot => !dot.done) ? "남은 점 업무와 함께 단계 완료" : label;
    const change = () => {
      if (blocked) return;
      if (keepsDraft || unavailable) { setHeldStage(step.key); return; }
      if (calendarDrawer) expandStage(step.key);
      if (selectedDate) {
        void run(async () => {
          await api.dotPlans.setStageDone(id, step.key, selectedDate, snapshot.revision, plans, !done);
          if (!mounted.current || !active()) return;
          setFeedback(selectedDate + (done ? " 회차의 단계 완료를 취소했습니다." : " 회차의 단계를 완료했습니다."), true);
          occurrenceSaved();
        });
        return;
      }
      void command({ op: "step", id, expectedRevision: snapshot.revision, stepKey: step.key,
        status: done ? "active" : "done", note: step.note, followUpOn: null });
    };
    return { done, label, hint, change, blocked, unavailable, individual, canSaveDraft };
  }

  function stageCompletion(step: CaseStep) {
    const action = stageCompletionAction(step);
    if (!action) return null;
    const { done, label, hint, change, blocked, unavailable, individual, canSaveDraft } = action;
    return <>
      <WorkflowActionButton className="workflow-stage-complete" icon={done ? "undo" : "check"}
        label={step.title + " " + label} caption={done ? "완료 취소" : "단계 완료"} tooltip={hint}
        aria-pressed={done} aria-disabled={blocked || undefined} onClick={change} />
      {heldStage === step.key && (keepsDraft || unavailable) && <div className="workflow-stage-pending workflow-notice">
        <span role="status">{hint}</span>
        {keepsDraft && <button type="button" disabled={locked} onClick={() => {
          const drafts = [...stageDrafts.current].map(ref => ref.current).filter(draft => draft.dirty);
          const draft = drafts.length === 1 && drafts[0];
          if (draft && !draft.busy && draft.canSave && draft.save && canSaveDraft) {
            void draft.save();
            return;
          }
          const form = detailRoot.current?.querySelector<HTMLElement>(
            ".workflow-timeline-editor, .workflow-step-editor, .workflow-stage-memos, .workflow-dot-rename, .workflow-dot-retry, .workflow-dot-upload:has(.workflow-primary), .workflow-file-upload");
          const field = form?.querySelector<HTMLElement>(":is(input:not([type=file]), textarea, select):enabled") ??
            form?.querySelector<HTMLElement>("button:enabled");
          field?.focus({ preventScroll: true });
          (field ?? form)?.scrollIntoView({ block: "center" });
        }}>{canSaveDraft ? "먼저 저장" : "작성 중인 항목으로 이동"}</button>}
        {!keepsDraft && !individual && !details?.workCompletedAt && <button type="button" disabled={blocked} onClick={refresh}>다시 조회</button>}
      </div>}
    </>;
  }

  function moveStage(key: string, position: number, revision: number) {
    if (!snapshot || !canEditTimeline || timelineActionsLocked || revision !== snapshot.revision ||
        snapshot.steps[position - 1]?.key === key) return;
    command({ op: "editTimeline", action: "move", id, expectedRevision: revision, stepKey: key, position });
  }

  // Select a single existing control from the same projection used by the
  // progress sidebar. A checklist child never acts on its parent here.
  function nextAction() {
    if (!calendarDrawer || initialStepTitle || !snapshot || !open || details?.workCompletedAt ||
        !(edit || coassignee || review) || stageProjection?.state !== "ready") return null;
    const disabled = dotActionsLocked || !!dotPlanTarget || !!relationDrawer;
    const show = (context: string, title: string, hint: string | undefined, label: string, runAction: () => void,
      materials?: { stepKey: string; dotKey?: string; count: number }) =>
      <div className="duty-next-action" role="group" aria-label="다음 할 일">
        <div aria-live="polite" aria-atomic="true" id={stagePanelId + "-guide"}>
          <small><CalendarStateChip tone="action" icon="checklist">다음 할 일</CalendarStateChip> · {context}</small>
          <strong>{title}</strong>
          {hint && <p>{hint}</p>}
          {companion && materials && materials.count > 0 && <button type="button" className="duty-next-source" disabled={disabled}
            onClick={event => companion.select({ stepKey: materials.stepKey, dotKey: materials.dotKey }, event.currentTarget)}>
            자료 {materials.count}개 보기
          </button>}
          {materials && !dotOccurrenceOn && <NextStageFiles key={id + "/" + materials.stepKey}
            stepKey={materials.stepKey} refs={references} files={fileApi} disabled={disabled} />}
        </div>
        <button type="button" className="duty-next-primary" aria-disabled={disabled || undefined}
          aria-busy={busy || confirmingProgress || undefined}
          aria-describedby={stagePanelId + "-guide"}
          onKeyDown={event => { if (event.repeat && (event.key === "Enter" || event.key === " ")) event.preventDefault(); }}
          onClick={event => {
            if (event.detail <= 1 && active() && !disabled && !inFlight.current) runAction();
          }}>{busy ? "처리 중…" : confirmingProgress ? "확인 중…" : label}</button>
      </div>;

    // Leave untouched optional stages unmodified. Never offer to complete a
    // whole stage if its DOTs are still open or owned by another participant.
    const pending = stageProjection.pending.filter(row => row.state !== "done" || row.dots.some(dot => !dot.done));
    const queue = pending.filter(row => row.state !== "pending" || snapshot.steps[row.position - 1]?.requirement === "required");
    const current = queue.find(row => row.key === stageProjection.currentKey);
    for (const row of current ? [current, ...queue.filter(item => item !== current)] : queue) {
      const step = snapshot.steps[row.position - 1];
      if (!step || step.key !== row.key) return null;
      const context = row.position + "단계 · " + step.title;
      if (row.state === "waiting") {
        if (!edit) continue;
        return show(context, "자료 도착 여부를 확인하세요", step.note || step.hint, "대기 내용 보기", () => openEvidenceStage(step.key),
          {stepKey:step.key, count:0});
      }
      const dots = row.dots.filter(dot => !dot.done);
      for (const dot of dots) {
        const { dotKey, linkId } = dot.target;
        if (linkId && edit) return show(context, dot.title, "연결된 업무에서 처리하세요.", "연결 업무 보기",
          () => {relationOpener.current = document.activeElement as HTMLElement; setRelationDrawer({step: step.key, link: linkId});});
        if (!dotKey || dot.completionUnknown) continue;
        const completeDot = summaryCompletion({stepKey:step.key, dotKey});
        if (!completeDot) continue;
        const needsPlan = dotOccurrenceOn && !plansForDate?.some(plan => plan.stepKey === step.key && plan.dotKey === dotKey);
        return show(context, dot.title, dot.evidenceHint && "준비 자료 · " + dot.evidenceHint,
          needsPlan ? "회차 설정" : "점 업무 완료", completeDot,
          !dotOccurrenceOn ? {stepKey:step.key, dotKey, count:dot.materialCount ?? 0} : undefined);
      }
      if (!edit) continue;
      if (dots.length) return show(context, "점 업무 상태를 확인하세요", undefined, "단계 보기", () => openEvidenceStage(step.key));
      const control = stageCompletionAction(step);
      if (control && !control.done && !control.unavailable) return show(row.position + "단계", step.title, step.hint,
        "이 단계 완료", control.change, {stepKey:step.key, count:row.materialCount ?? 0});
    }
    if (queue.length || !edit || dotOccurrenceOn) return null;
    if (toolbox?.checklist) return show("체크 항목", "남은 체크 항목을 처리하세요", undefined, "체크 항목 열기", toolbox.checklist);
    if (toolbox?.complete && stageProjection.linksAvailable) return show("마무리", "업무 완료 확인",
      pending.length ? "선택·조건부 " + pending.length + "단계는 필요한 경우만 진행하세요." : undefined, "완료 확인", toolbox.complete);
    return null;
  }

  const generalFiles = !filesLoading && !filesError ? files.filter(file => file.kind === "material" && !file.stepKey && !file.dotKey) : [];
  const caseMaterials = snapshot && details && <>
      {(!toolbox || toolbox.active === "evidence") && <WorkflowExpenditure entry={snapshot} editable={edit || review} disabled={locked || keepsDraft}
        onChange={expenditure => command({ op: "setExpenditure", id, expectedRevision: snapshot.revision, expenditure })} />}
      {evidence && (!toolbox || toolbox.active === "references") && <WorkflowReferenceFiles initiallyOpen={!!toolbox} key={scope.userId + "/" + snapshot.dutyId} mode="saved" dutyId={snapshot.dutyId}
        fileApi={fileApi} disabled={locked} refresh={reloadToken} />}
      {tasks && (!toolbox || toolbox.active === "evidence") && <WorkflowFinalEvidence initiallyOpen={!!toolbox} details={details} links={stepLinks} files={filesLoading || filesError ? null : files}
        filesError={filesError} linksError={linksError} onRetry={() => {
          if (locked || keepsDraft || !active()) return;
          if (filesError) {
            setFilesLoading(true);
            setFilesError("");
            refreshFiles();
          }
          if (linksError) setLinksRetry(value => value + 1);
        }}
        editable={edit || review} disabled={locked || keepsDraft} active={active}
        refreshFiles={async () => {
          const [latest, originals, flow] = await Promise.all([api.get(id), fileApi.list(id), api.flow(id)]);
          return collectFinalEvidence(latest, originals, flow.links).originals;
        }}
        download={file => fileApi.download(file.caseId, file)} openStage={openEvidenceStage} />}
  </>;

  return <section ref={detailRoot} className={calendarDrawer ? "workflow-case workflow-calendar-case" : "workflow-case"}
    aria-label="업무 진행과 증빙" aria-busy={loading || busy}>
    <CalendarDrawerDraftContext.Provider value={registerStageDraft}>
    {dotPlanTarget && snapshot && <DotPlanEditor api={api.dotPlans} target={dotPlanTarget} primaryId={snapshot.assigneeId} actorId={scope.userId}
      period={dotPeriod}
      files={files} filesReady={!filesLoading && !filesError} loadPeople={loadHelpRecipients}
      onClose={() => setDotPlanTarget(null)} onSaved={() => onChanged("plan")} />}
    {progressSummary?.target && createPortal(
      <DutyStageProgressSummary taskId={progressSummary.taskId} caseId={id} stage={stageProjection ?? stageProgress}
        onOpenItem={progressSummary.onOpenItem} completionFor={summaryCompletion} completionLocked={dotActionsLocked} />,
      progressSummary.target)}
    {companion?.target && companion.selection && createPortal(inspectedStage && (!companion.selection.dotKey || inspectedDot)
      ? <CalendarTimelineMaterials key={JSON.stringify(companion.selection)} step={inspectedStage} dot={inspectedDot}
        gaps={inspectedDot && atDot(materialRows, id, inspectedStage.key, inspectedDot.key, dotOccurrenceOn)}
        done={inspectedDot && (dotOccurrenceOn ? plansForDate?.some(plan => plan.stepKey === inspectedStage.key && plan.dotKey === inspectedDot.key && plan.done) : inspectedDot.done)}
        attached={inspectedDot ? dotMaterials : companionMaterials.map(row => row.file)} related={relatedCompanionFiles}
        filesReady={companionLoaded} filesError={filesError} fileApi={fileApi} busy={locked || keepsDraft}
        download={file => void downloadStageMaterials(inspectedStage.key, [file],
          inspectedDot && dotMaterials.some(row => row.caseId === file.caseId && row.id === file.id) ? "dot:" + inspectedDot.key : "")}
        revise={inspectedDot && canSubmitDot ? reviseMaterial(inspectedStage.key, inspectedDot.key) : undefined}
        link={inspectedDot && canSubmitDot ? file => updateDotMaterial("link", inspectedStage.key, inspectedDot.key, file) : undefined}
        priorSummary={!inspectedDot && snapshot ? <CalendarStageSuggestions current={snapshot} step={inspectedStage} sources={evidenceExamples} /> : undefined}
        reloadToken={reloadToken + reload} /> : <p role="status">선택한 단계 또는 점 업무를 다시 확인해 주세요.</p>, companion.target)}
    {!calendarDrawer && <header className="workflow-header">
      <div><h2 ref={heading} tabIndex={-1}>{snapshot?.title ?? "업무 진행과 증빙"}</h2>
        {snapshot && <CaseSummary entry={snapshot} />}</div>
      <div className="workflow-controls">
        <button type="button" disabled={locked} onClick={refresh}>다시 조회</button>
        {!dialogMode && <button type="button" disabled={keepsDraft} onClick={onClose}>{closeLabel}</button>}
      </div>
    </header>}
    {loading && !snapshot && <p role="status">업무 진행 정보를 불러오고 있습니다.</p>}
    {initialArchiveDot && snapshot && !snapshot.steps.some(step => step.key === initialArchiveDot.stepKey &&
      (!initialArchiveDot.dotKey || step.subtasks?.some(dot => dot.key === initialArchiveDot.dotKey))) &&
      <p role="status" className="workflow-notice">선택한 업무가 이동했거나 삭제되어 전체 진행 단계를 표시합니다.</p>}
    {((writeError && (!fileDraft || !snapshot)) || readError) && <p className="workflow-error" role="alert">{readError || writeError}</p>}
    {(dotOccurrenceOn || showRoundDates) && !readError && occurrenceError && <div className="workflow-controls">
      <span className="workflow-error" role="alert">{occurrenceError}</span>
      <button type="button" disabled={locked} onClick={() => setOccurrenceRevision(n => n + 1)}>회차 다시 조회</button>
    </div>}
    {calendarDrawer && (readError || filesError && toolbox?.active !== "evidence") && <div className="workflow-controls">
      <button type="button" disabled={locked || keepsDraft} onClick={refresh}>다시 조회</button>
    </div>}
    {feedback && (toastMode === "" && !savedMaterialId ? <span role="status" data-status-toast="">{feedback}</span> : <div className="workflow-notice workflow-save-result">
      <span role="status" data-status-toast="inline">{feedback}</span>
      {onOpenSavedMaterial && savedMaterialId && !readError && !filesError && <button type="button"
        disabled={locked || keepsDraft} onClick={() => onOpenSavedMaterial(savedMaterialId)}>
        <WorkflowActionIcon icon="archive" />보관함에서 확인
      </button>}
    </div>)}
    {retry && !busy && <div className="workflow-controls">
      <button type="button" onClick={() => void send(retry)}>같은 요청 다시 보내기</button>
      {retry.kind === "upload" && <button type="button" onClick={() => {
        setRetry(null);
        setFileDraft(null);
        setResetFile(value => value + 1);
        setWriteError("");
        setFeedback("같은 파일을 같은 위치에서 다시 선택하면 먼저 보낸 요청의 결과를 확인합니다.");
      }}>나중에 파일 다시 확인</button>}
    </div>}
    {!busy && !retry && (!snapshot || !open || !!timelineEdit && !canEditTimeline || timelineTargetMissing) &&
      (editing || timelineEdit || fileDraft || outcome.trim()) &&
      <button type="button" onClick={() => {
        setEditing(null); dismissTimelineEditor(); setFileDraft(null); setResetFile(value => value + 1); setOutcome(""); setOutcomeRevision(null);
      }}>미저장 입력 취소</button>}
    {!!snapshot && !!details && <>
      {(snapshot.status === "closed" || onOpenMap && !calendarDrawer) && <div className="workflow-case-map-actions" role="group"
        aria-label={snapshot.status === "closed" ? "완료 업무 보관" : "공유 업무 지도"}>
        {snapshot.status === "closed" && (canReadFinal ? <label>증빙 보관 구분
          <select value={snapshot.archiveClass ?? "pending"} disabled={locked || keepsDraft}
            onChange={event => classifyArchive(event.currentTarget.value as WorkflowArchiveClass)}><ArchiveClassOptions /></select>
        </label> : <span>증빙 보관 구분 · {workflowArchiveClassLabels[snapshot.archiveClass ?? "pending"]}</span>)}
        {onOpenMap && !calendarDrawer && <button type="button" disabled={locked || keepsDraft} onClick={() => onOpenMap(id)}>지도에서 보기</button>}
      </div>}
      {!evidence && <section className="workflow-archive-references" aria-label="참고 자료">
        {dutyAttachmentApi && <DutyAttachmentList api={dutyAttachmentApi} dutyId={snapshot.dutyId}
          key={scope.projectId + "/" + scope.userId + "/" + snapshot.dutyId + "/" + reloadToken} />}
        <DutySavedReferenceFiles key={scope.userId + "/" + snapshot.dutyId} dutyId={snapshot.dutyId} fileApi={fileApi}
          sources={(allCases ?? cases).map(entry => ({ ...entry, section: workflowCaseSection(entry) }))}
          initiallyOpen canAdd={edit || review} locked={locked || keepsDraft} refresh={reloadToken}
          active={active} onChanged={onChanged} onPending={setReferenceBusy} />
      </section>}
      {!evidence && <CaseComparison entry={snapshot} previous={previous} locked={locked || keepsDraft} onOpen={onOpen} />}
      {!calendarDrawer && caseMaterials}
      <div hidden={!!toolbox?.active} className={"workflow-detail-grid" + (evidence ? " workflow-evidence-grid" : "")}>
        <section className="workflow-panel workflow-timeline-panel" aria-label={timelineTitle}>
          {nextAction()}
          <div className="workflow-panel-heading"><h3>{timelineTitle}</h3>
            <div className="workflow-controls">
              {calendarDrawer ? <CalendarStateChip tone="done" icon="checklist">{timelineProgress}</CalendarStateChip> : <span>{timelineProgress}</span>}
              {canEditTimeline && <button type="button" ref={timelineAdd}
                disabled={timelineActionsLocked || snapshot.steps.length >= workflowStepLimit}
                onClick={event => openTimelineEditor({ kind: "addStep" }, event.currentTarget)}>단계 추가</button>}
            </div>
          </div>
          {timelineEditor()}
          {evidence && <>
            {!calendarDrawer && snapshot.steps.length > 0 && <label>자료를 연결할 단계
              <select aria-label="자료를 연결할 단계" value={evidenceStep?.key ?? ""} disabled={locked || keepsDraft}
                onChange={event => setSelectedStep(event.currentTarget.value)}>
                {snapshot.steps.map((step, index) => <option key={step.key} value={step.key}>
                  {index + 1}단계 · {step.title} · {workflowStatusLabels[step.status]}
                </option>)}
              </select>
            </label>}
            {!canSubmitDot && <p className="workflow-subtle">{coassignee ? "공동 담당자는 점 업무의 완료를 기록할 수 있습니다. 자료는 대표 담당자와 관리자가 제출합니다." :
              open ? "열람 권한으로 보고 있습니다. 담당자와 관리자가 점 업무 자료를 제출할 수 있습니다." : "완료한 업무의 진행 자료입니다."}</p>}
            {filesError && <p className="workflow-error" role="alert">{filesError}</p>}
            {!snapshot.steps.length && (generalFiles.length > 0 || edit) && <details className="workflow-timeline-card duty-disclosure">
              <summary><span>업무 공통 자료</span><span className="workflow-dot-material-count">
                <WorkflowActionIcon icon={generalFiles.length ? "attach" : "add"} />
                {generalFiles.length ? `첨부파일 ${generalFiles.length}개` : "자료 추가"}
              </span></summary>
              <CaseFiles fileApi={fileApi} files={generalFiles} busy={busy} download={file => void download(file)} />
              {edit && fileUploader("material", null, "업무 공통 자료 파일", "진행 자료 저장")}
            </details>}
          </>}
          <ol ref={timelineList} className={"workflow-timeline" + (evidence && !calendarDrawer ? " workflow-evidence-selected" : "")}
            onPointerUp={event => {
              const from = stagePointer.current;
              if (!from || from.pointerId !== event.pointerId) return;
              stagePointer.current = null;
              // The drawer can scroll a different stage under a stationary pointer without starting a native drag.
              const bounds = event.currentTarget.getBoundingClientRect();
              if (Math.hypot(event.clientX - bounds.left - from.timelineX, event.clientY - bounds.top - from.timelineY) < 5) return;
              const card = event.currentTarget.ownerDocument.elementFromPoint(event.clientX, event.clientY)?.closest<HTMLElement>("[data-workflow-step]");
              if (!card || !event.currentTarget.contains(card)) return;
              const position = snapshot.steps.findIndex(step => step.key === card.dataset.workflowStep) + 1;
              if (position) moveStage(from.key, position, from.revision);
            }}>{shownSteps.map(step => {
              const recommended = stageProjection?.state === "ready" && stageProjection.recommendedStageKeys.has(step.key);
              const expanded = !calendarDrawer || (expandedSteps.get(step.key) ?? recommended);
              const panelId = stagePanelId + "-" + step.key;
              const dotCount = step.subtasks?.length ?? 0;
              const dotFiles = files.filter(file => file.caseId === id && file.stepKey === step.key && file.kind === "material" && file.dotKey);
              const missing = !expanded && companionLoaded && step.status !== "skipped" && step.status !== "not_applicable"
                ? step.subtasks?.filter(dot => needsNewMaterial(dot.evidenceHint) &&
                  missingDotMaterial(dot, dotFiles, atDot(materialRows, id, step.key, dot.key, dotOccurrenceOn))) ?? [] : [];
              const canAssignDot = !!dotCount && open && !details.workCompletedAt &&
                (step.requirement !== "required" || step.status !== "skipped") && (snapshot.assigneeId === scope.userId || review);
              const incoming = helpRecords.result?.rows.filter(row => row.stepKey === step.key && row.state === "requested" && api.help.isSupplier(row)) ?? [];
              const receivedStage = incoming.some(row => !row.dotKey);
              const receivedDotKeys = new Set(incoming.flatMap(row => row.dotKey ? [row.dotKey] : []));
              const stageFiles = !calendarDrawer && !filesLoading && !filesError ? files.filter(file => file.kind === "material" && file.stepKey === step.key && !file.dotKey) : [];
              const materials = materialsByStep.get(step.key) ?? [];
              const showStageFiles = uploaderStep === step.key;
              const stageNotes = stageMemoRows?.find(row => row.stepKey === step.key);
              const referenceCount = references.data?.items.filter(row => row.stepKey === step.key).length ?? 0;
              const menuActions: StageSecondaryAction[] = [];
              const requestLabel = receivedStage ? "받은 요청" : !expanded && step.subtasks?.some(dot => receivedDotKeys.has(dot.key)) ? "점 업무 받은 요청" : "";
              const notesLabel = [stageNotes?.count && "메모 " + stageNotes.count + "건", referenceCount > 0 && "참고 자료 " + referenceCount + "건"].filter(Boolean).join(" · ");
              if (calendarDrawer) {
                if (companion) menuActions.push({
                  icon: "checklist", name: "단계 정보 · " + step.title, label: "단계 정보",
                  pressed: step.key === inspectedStage?.key && !inspectedDot, disabled: locked || keepsDraft,
                  run: opener => companion.select({ stepKey: step.key }, opener),
                });
                menuActions.push({
                  icon: "memo", name: notesLabel || step.title + " 메모·참고 자료", label: notesLabel || "메모·참고 자료",
                  disabled: locked || keepsDraft, run: () => openStageNotes(step.key),
                });
                if (materials.length || edit) {
                  const shelfOpen = expanded && showStageFiles;
                  const count = materials.length ? `첨부파일 ${materials.length}개` : "";
                  const label = shelfOpen ? (count ? count + " · 자료함 닫기" : "단계 자료함 닫기") : count || "단계 자료 추가";
                  menuActions.push({
                    icon: "attach", name: step.title + " " + label, label,
                    className: materials.length ? "workflow-stage-attachments" : undefined,
                    disabled: locked || keepsDraft, run: opener => toggleStageFiles(step.key, shelfOpen, opener),
                  });
                }
                if (canEditStep(step)) {
                  if (tasks) menuActions.push({
                    icon: "link", name: step.title + " 단계에 원본 연결", label: "원본 연결", disabled: timelineActionsLocked,
                    run: () => setRelationDrawer({ step: step.key, pickDot: true }),
                  });
                  menuActions.push({icon:"edit", name: step.title + " 단계 편집", label:"단계 편집", disabled:timelineActionsLocked,
                    run: opener => openTimelineEditor({kind:"editStep",step}, opener)});
                  const removeLabel = step.requirement === "required" ? "단계 삭제 안내" : "단계 삭제";
                  menuActions.push({
                    icon:"trash", name:step.title + " " + removeLabel, label:removeLabel, hint:stageRemovalProblem(step) || removeLabel,
                    disabled:timelineActionsLocked || filesLoading, className:"workflow-stage-remove",
                    run: opener => openTimelineEditor({kind:"removeStep",step}, opener),
                  });
                }
              }
              return <li
            key={step.key} data-workflow-step={step.key} aria-current={step.key === nextCalendarStepKey ? "step" : undefined}
            tabIndex={initialArchiveDot?.stepKey === step.key && !initialArchiveDot.dotKey ? -1 : undefined}
            data-drawer-inspected-step={step.key === inspectedStage?.key || undefined}
            data-stage-status={displayedStatus(step)} data-drop-target={dropTarget === step.key || undefined}
            onDragOver={event => {
              if (draggedDot) {
                const allowed = snapshot.revision === draggedDot.revision && !dotActionsLocked && canEditStep(step) &&
                  (draggedDot.from === step.key || (step.subtasks?.length ?? 0) < workflowStageSubtaskLimit);
                event.preventDefault();
                event.dataTransfer.dropEffect = allowed ? "move" : "none";
                markDotDrop(allowed ? dotDropAt(step, draggedDot.from, draggedDot.dot, event.target as Element, event.clientY) : null);
                return;
              }
              if (!draggedStep || timelineActionsLocked || draggedStep.revision !== snapshot.revision) return;
              event.preventDefault();
              event.dataTransfer.dropEffect = "move";
              setDropTarget(draggedStep.key === step.key ? null : step.key);
            }}
            onDrop={event => {
              if (draggedDot) {
                event.preventDefault();
                const target = dotDropAt(step, draggedDot.from, draggedDot.dot, event.target as Element, event.clientY);
                if (target && !dotActionsLocked) {
                  moveDot(draggedDot.from, draggedDot.dot, step.key, target.position, draggedDot.revision);
                }
                endDotDrag();
                return;
              }
              if (!draggedStep) return;
              event.preventDefault();
              moveStage(draggedStep.key, snapshot.steps.indexOf(step) + 1, draggedStep.revision);
              endStageDrag();
            }}
            data-drawer-linked-step={step.key === initialCalendarStep || undefined}>
            {(!evidence || calendarDrawer) && <WorkflowStageMarker steps={snapshot.steps} position={snapshot.steps.indexOf(step) + 1}
              canMove={canEditTimeline} locked={timelineActionsLocked}
              onMove={position => moveStage(step.key, position, snapshot.revision)}
              onPointerDown={event => {
                if (!event.isPrimary || event.button !== 0 || !timelineList.current) return;
                const bounds = timelineList.current.getBoundingClientRect();
                stagePointer.current = {
                  pointerId: event.pointerId, key: step.key, revision: snapshot.revision,
                  timelineX: event.clientX - bounds.left, timelineY: event.clientY - bounds.top,
                };
              }}
              onDragStart={event => {
                stagePointer.current = null;
                event.dataTransfer.setData("text/plain", step.title);
                event.dataTransfer.effectAllowed = "move";
                setDraggedStep({ key: step.key, revision: snapshot.revision });
              }} onDragEnd={endStageDrag} />}
            <section className="workflow-timeline-card" data-collapsed={!expanded || undefined} data-received-request={receivedStage || undefined}>
              {timelineEdit?.intent.kind === "editStep" && timelineEdit.stepKey === step.key ? timelineEditor(step.key) :
              <div className="workflow-step-heading" data-stage-summary={calendarDrawer || undefined}>
                {calendarDrawer && <WorkflowActionButton className="workflow-stage-toggle" icon={expanded ? "chevronUp" : "chevronDown"}
                  label={step.title + (expanded ? " 단계 접기" : " 단계 펼치기")} tooltip={expanded ? "단계 접기" : "단계 펼치기"}
                  aria-expanded={expanded} aria-controls={panelId} disabled={expanded && keepsDraft}
                  onClick={event => {
                    toggleStage(step.key, recommended);
                    if (expanded) companion?.dismissStep(step.key);
                    else companion?.select({ stepKey: step.key }, event.currentTarget, true);
                  }} />}
                <WorkflowTimelineStepTitle title={step.title} disabled={timelineActionsLocked}
                  onOpen={companion ? opener => { expandStage(step.key); companion.select({ stepKey: step.key }, opener, true); } : undefined}
                  onEdit={canEditStep(step) ? opener => openTimelineEditor({ kind: "editStep", step }, opener) : undefined} />
                {stageBadges(step, calendarDrawer)}
                {!calendarDrawer && (referenceCount > 0 || (!expanded && stageNotes)) &&
                  <button type="button" className="workflow-stage-ref-count" disabled={locked || keepsDraft}
                    onClick={() => openStageNotes(step.key)}>
                    {[!expanded && stageNotes && "메모 " + stageNotes.count + "건", referenceCount > 0 && "참고 자료 " + referenceCount + "건"].filter(Boolean).join(" · ")}
                  </button>}
                {!calendarDrawer && requestLabel && <small className="workflow-help-direction">{requestLabel}</small>}
                {calendarDrawer && <>
                  {canEditStep(step) ? <button type="button" className="workflow-stage-add-dot" aria-label={step.title + " 점 업무 추가"}
                    title={`점 업무 ${dotCount}개 · 점 업무 추가`} aria-description={`현재 점 업무 ${dotCount}개`}
                    disabled={timelineActionsLocked || dotCount >= workflowStageSubtaskLimit}
                    onClick={event => openTimelineEditor({kind:"addDot",step}, event.currentTarget)}>
                    <WorkflowActionIcon icon="add" /><span>점 업무</span>{dotCount > 0 && <b>{dotCount}</b>}
                  </button> : dotCount > 0 && <span className="workflow-stage-dot-count" aria-label={`점 업무 ${dotCount}개`}>
                    <WorkflowActionIcon icon="checklist"/>{dotCount}</span>}
                  <WorkflowStageMore title={step.title} actions={menuActions} attention={requestLabel || undefined}>
                    {step.status === "skipped" && <span>{workflowStatusLabels[step.status]}</span>}
                    <span>점 업무 {dotCount}개</span>
                    <PurchaseStageTeam step={step} />
                    <WorkflowTimelineEstimate minutes={step.estimatedMinutes} />
                    {requestLabel && <small className="workflow-help-direction">{requestLabel}</small>}
                  </WorkflowStageMore>
                </>}
              </div>}
              {missing.length > 0 && <button type="button" className="workflow-stage-material-reminder" aria-controls={panelId}
                aria-label={step.title + " · 자료 등록 필요 " + missing.length + "건 · " + missing[0].title + " 자료 보기"}
                onClick={event => {
                  const stage = event.currentTarget.closest("section");
                  expandStage(step.key);
                  requestAnimationFrame(() => {
                    const target = stage?.querySelector<HTMLElement>("[data-material-pending] > summary, [data-material-pending][tabindex]") ??
                      stage?.querySelector<HTMLElement>(".workflow-stage-toggle");
                    target?.focus({preventScroll:true});
                    target?.scrollIntoView({block:"nearest"});
                  });
                }}>
                <WorkflowActionIcon icon="attach" />자료 등록 필요 {missing.length}건
                <WorkflowActionIcon icon="chevronDown" />
              </button>}
              <div id={panelId} className="workflow-stage-content" hidden={!expanded}>{expanded && <>
              {calendarDrawer && showStageFiles && <section id={uploaderId} className="workflow-calendar-uploader" aria-label={step.title + " 단계 자료함"}>
                <header className="workflow-stage-shelf-heading">
                  <h5 tabIndex={-1} ref={shelfHeading}>단계 자료함</h5>
                  <WorkflowActionButton icon="close" label={step.title + " 자료함 닫기"} disabled={locked || keepsDraft}
                    onClick={() => toggleStageFiles(step.key, true)} />
                </header>
                {(loading || filesLoading) && <p role="status">자료 확인 중</p>}
                {!loading && !filesLoading && !filesError && <CalendarDrawerDraftContext.Provider value={registerDotDraft}>
                  <StageMaterialShelf fileApi={fileApi} key={step.key} materials={materials} busy={locked} keepDraft={keepsDraft} linksKnown={stepLinks !== null}
                    download={(selected, source, progress) => downloadStageMaterials(step.key, selected, source, progress)} />
                </CalendarDrawerDraftContext.Provider>}
                {edit && !loading && !filesLoading && !filesError && <CalendarStageSuggestions current={snapshot} step={step} sources={evidenceExamples} />}
                {edit && !loading && !filesLoading && !filesError && fileUploader("material", step.key, step.title + " 진행 자료 파일", "진행 자료 저장")}
              </section>}
              {!editingDot && timelineEdit?.intent.kind !== "editStep" && timelineEditor(step.key)}
              <WorkflowTimelineBranches subtasks={step.subtasks} disabled={dotActionsLocked} receivedDotKeys={receivedDotKeys}
                plans={showRoundDates ? plansForDate?.filter(plan => plan.stepKey === step.key) : undefined}
                onDailyToggle={open && !details.workCompletedAt ? plan => {
                  if (!plan.daily || !plan.occurrenceOn || plan.occurrenceOn > seoulToday() ||
                    !plansForDate?.includes(plan) || dotActionsLocked || !(plan.canWork || plan.canManage)) return;
                  void run(async () => {
                    await api.dotPlans.setDone(plan,!plan.done);
                    if (mounted.current && active()) {
                      occurrenceSaved();
                      setReload(value => value+1);
                      setFeedback(plan.occurrenceOn + (plan.done ? " 완료를 취소했습니다." : " 업무를 완료했습니다."));
                    }
                  });
                } : undefined}
                onSchedule={canAssignDot && !dotOccurrenceOn ? dot => setDotPlanTarget({
                  caseId: id, stepKey: step.key, dotKey: dot.key, title: dot.title, occurrenceOn: null, completed: dot.done,
                }) : undefined}
                onInspect={companion ? (dot, opener) => companion.select({ stepKey: step.key, dotKey: dot.key }, opener) : undefined}
                inspectedDotKey={step.key === inspectedStage?.key ? inspectedDot?.key : undefined}
                onHelp={(edit || review || canAssignDot) && editing?.key !== step.key ? dot => composeStageHelp(id, step.key, { dotKey: dot.key }) : undefined}
                doneFor={dotOccurrenceOn ? dot => !!plansForDate?.find(plan => plan.stepKey === step.key && plan.dotKey === dot.key)?.done : undefined}
                canToggleDot={dot => canToggleDot(step, dot)}
                onAdd={!calendarDrawer && canEditStep(step) ? () => openTimelineEditor({ kind: "addDot", step }) : undefined}
                onEdit={canEditStep(step) ? subtask => openTimelineEditor({ kind: "editDot", step, subtask }) : undefined}
                onEditExpense={canEditStep(step) ? subtask => openTimelineEditor({ kind: "dotExpense", step, subtask }) : undefined}
                expenseEditor={dotExpenseEditor(step)}
                onRemove={canEditStep(step) ? subtask => openTimelineEditor({ kind: "removeDot", step, subtask }) : undefined}
                moveControls={canEditStep(step) ? {
                  source: step, steps: snapshot.steps, canEdit: canEditStep, revision: snapshot.revision,
                  insertBefore: dropTarget === step.key ? dotTarget : undefined,
                  mark: markDotDrop,
                  start: (dot, event) => {
                    event.stopPropagation();
                    event.dataTransfer.setData("text/plain", dot);
                    event.dataTransfer.effectAllowed = "move";
                    setDraggedDot({ from: step.key, dot, revision: snapshot.revision });
                  },
                  end: endDotDrag,
                  move: (dot, target, position, restoreFocus) => moveDot(step.key, dot, target, position, snapshot.revision, restoreFocus),
                } : undefined}
                canSubmitMaterials={canSubmitDot}
                renderMaterials={(dot, materialsId) => {
                  const attached = dotFiles.filter(file => file.dotKey === dot.key);
                  return <DotSubmissionMaterials id={materialsId} revise={reviseMaterial(step.key,dot.key)} dot={dot} files={attached} fileApi={fileApi}
                    requirements={atDot(materialRows, id, step.key, dot.key, dotOccurrenceOn)}
                    loaded={!filesLoading && !filesError} error={filesError} refreshFiles={refreshFiles} fileRevision={fileRevision} registerDraft={registerDotDraft}
                    busy={locked} locked={locked || keepsDraft} reloadToken={reloadToken + reload}
                    download={file => void downloadStageMaterials(step.key, [file], "dot:" + dot.key)} link={file => updateDotMaterial("link", step.key, dot.key, file)}
                    unlink={file => updateDotMaterial("unlink", step.key, dot.key, file)}
                    rename={(file, name) => updateDotMaterial("rename", step.key, dot.key, file, name)}
                    upload={canSubmitDot && <DotFileUpload label={dot.title + " 제출 자료 파일"}
                      location={materialLocation(snapshot.steps, step.key, dot.key)} busy={locked} locked={keepsDraft}
                      onUpload={(items, settled) => uploadDotMaterials(step.key, dot.key, items, settled)} />} />;
                }}
                onToggleDone={dotCompletionAction(step)}>
                {editingDot && timelineEditor(step.key)}
              </WorkflowTimelineBranches>
              <TimelineDotReferences rows={dotReferences.rows} caseId={id} stepKey={step.key}
                onManage={calendarDrawer && tasks && canEditTimeline ? () => setRelationDrawer({step: step.key, pickDot: true}) : undefined}
                disabled={locked || keepsDraft} onOpen={onOpenMap} />
              {tasks && <StaffWorkflowStepReferences caseId={id} stepKey={step.key} links={stepLinks ?? []} onOpen={calendarDrawer ? () => {relationOpener.current = document.activeElement as HTMLElement; setRelationDrawer({step: step.key});} : undefined} />}
              {step.hint && <p className="workflow-step-hint"><strong>담당자 안내</strong> {step.hint}</p>}
              {step.note && <p className="workflow-step-note"><strong>진행 사유</strong> <span>{step.note}</span></p>}
              {step.status === "waiting" && <p className="workflow-subtle">재확인일 {step.followUpOn ?? "미정"}</p>}
              {!calendarDrawer && <CaseFiles fileApi={fileApi} heading="단계 공통 자료" files={stageFiles} busy={busy} download={file => void downloadStageMaterials(step.key, [file], "stage")} />}
              {editing?.key === step.key ? <StepEditor key={editing.revision + ":" + editing.approve} step={step}
                approve={editing.approve} locked={locked} stale={editing.revision !== snapshot.revision}
                onRefresh={() => setEditing({ ...editing, revision: snapshot.revision })} onCancel={() => setEditing(null)}
                onSave={(status, note, followUpOn) => command(editing.approve
                  ? { op: "approveSkip", id, expectedRevision: editing.revision, stepKey: step.key, note }
                  : { op: "step", id, expectedRevision: editing.revision, stepKey: step.key, status, note, followUpOn })} /> :
                <div className="workflow-controls workflow-stage-actions" role="group" aria-label={step.title + " 단계 도구"}>
                  <StageHelpControl api={api.help} caseId={id} stepKey={step.key} stepTitle={step.title} actorId={scope.userId}
                    stageFiles={files.filter(file => file.stepKey === step.key && file.kind === "material" && !file.originalFileId)}
                    filesReady={!filesLoading && !filesError} dots={step.subtasks ?? []}
                    assignment={canAssignDot ? {
                      api: api.dotPlans, primaryId: snapshot.assigneeId, files, onSaved: () => onChanged("plan"), occurrenceOn: dotOccurrenceOn,
                      period: dotPeriod,
                      recurring: tasks?.some(task => task.id === snapshot.dutyId && task.calendar?.recurring),
                    } : undefined}
                    editable={edit || review} locked={locked || keepsDraft} records={helpRecords} loadRecipients={loadHelpRecipients} onPending={setHelpBusy} />
                  <WorkflowActionButton icon="memo" label="단계 메모·참고 자료"
                    caption={stageNotes ? "메모·참고 " + stageNotes.count : "메모·참고"}
                    aria-description={stageNotes ? "단계 메모 " + stageNotes.count + "건" : undefined}
                    aria-expanded={memoStep === step.key}
                    aria-controls={memoStep === step.key ? stagePanelId + "-notes-" + step.key : undefined} disabled={locked || keepsDraft}
                    onClick={() => memoStep === step.key ? setMemoStep(null) : openStageNotes(step.key)} />
                  {stageCompletion(step)}
                  {calendarDrawer && (edit || materials.length > 0) && <WorkflowActionButton data-stage-file-trigger="tools" icon={showStageFiles || materials.length ? "attach" : "add"}
                    caption={showStageFiles || materials.length ? "자료함" : "자료 추가"}
                    label={step.title + (showStageFiles ? " 자료함 접기" : materials.length ? " 자료함 열기" : " 자료 추가")}
                    tooltip={showStageFiles ? "자료함 닫기" : materials.length ? "단계 자료함" : "단계 공통 자료 추가"}
                    aria-expanded={uploaderStep === step.key} aria-controls={uploaderStep === step.key ? uploaderId : undefined}
                    disabled={locked || keepsDraft} onClick={event => toggleStageFiles(step.key, uploaderStep === step.key, event.currentTarget)} />}
                </div>}
              {memoStep === step.key && <section className="workflow-stage-notes"
                id={stagePanelId + "-notes-" + step.key} tabIndex={-1} aria-label={step.title + " 메모·참고 자료"}
                key={[scope.projectId,scope.userId,id,step.key].join("/")}>
                <WorkflowStageMemos api={api.stageMemos} caseId={id} stepKey={step.key} reloadToken={reloadToken + reload}
                  renderReferences={(count, refreshButton) => <CalendarDrawerDraftContext.Provider value={registerDotDraft}>
                    <SavedStageReferences services={receivedServices} record={snapshot} step={step} refs={references}
                      memoCount={count} refreshButton={refreshButton}
                      locked={locked || memoPending} onChanged={()=>{refreshFiles();onChanged();}} />
                  </CalendarDrawerDraftContext.Provider>}
                  locked={locked || flowBusy || helpBusy || dotDraftCount > 0 || !!editing || !!timelineEdit} onPending={setMemoPending} />
              </section>}
              {evidence && !calendarDrawer && !filesLoading && !filesError &&
                !files.some(file => file.kind === "material" && file.stepKey === step.key && !file.dotKey) &&
                <p className="workflow-subtle">이 단계의 공통 자료가 없습니다.</p>}
              {edit && evidence && !calendarDrawer && fileUploader("material", step.key, step.title + " 진행 자료 파일", "진행 자료 저장")}
              {edit && !evidence && <details className="workflow-add-file">
                <summary>진행 자료 추가</summary>
                {fileUploader("material", step.key, "진행 자료 파일", "진행 자료 저장")}
              </details>}
              </>}</div>
            </section>
          </li>;
          })}</ol>
          {!calendarDrawer && canEditTimeline && <PurchaseProcedurePicker mode="append" steps={snapshot.steps} locked={timelineActionsLocked}
            capacity={workflowStepLimit - snapshot.steps.length} onApply={phases => void appendPurchase(phases)} />}
          {dotReferences.error && <div className="workflow-link-retry">
            <span role="status">다른 업무와의 연결을 불러오지 못했습니다.</span>
            <button type="button" disabled={locked} onClick={dotReferences.retry} aria-label="다른 업무 연결 다시 조회">다시 조회</button>
          </div>}
        </section>
        {!evidence && <div className="workflow-detail-reference">
          <section className="workflow-panel" aria-label="업무 자료">
            <div className="workflow-panel-heading"><h3>업무 자료</h3>
              <span>{filesLoading ? "자료 조회 중" : filesError ? "조회 실패" : (materialFiles.length + (canReadFinal ? finalFiles.length : 0)) + "개 파일"}</span></div>
            <p className="workflow-subtle">보관 위치 · {workflowStoragePath(snapshot.category, snapshot.title, snapshot.year, workflowCaseSection(snapshot)).join(" / ")}</p>
            {filesError && <p className="workflow-error" role="alert">{filesError}</p>}
            <div className="workflow-resource-grid">
              <section className="workflow-comparison-card" aria-label="진행 자료">
                <h4>진행 자료</h4>
                {initialOriginalId && !filesLoading && !filesError && !materialFiles.some(file => file.id === initialOriginalId && !file.originalFileId)
                  && <p role="status">선택한 원본 자료를 찾을 수 없습니다.</p>}
                {!filesLoading && !filesError && materialFiles.length > 0 ?
                  <WorkflowArchiveMaterials fileApi={fileApi} files={materialFiles} steps={snapshot.steps} initialOriginalId={initialOriginalId}
                    busy={locked} download={file => void download(file)} /> :
                  !filesLoading && !filesError && <p>저장된 진행 자료가 없습니다.</p>}
              </section>
              {canReadFinal && <section className="workflow-comparison-card" aria-label="확정 결과">
                <h4>확정 결과</h4>
                {!finalFiles.length && !filesLoading && !filesError && <p>저장된 확정 결과가 없습니다.</p>}
                {!filesLoading && !filesError && <CaseFiles fileApi={fileApi} files={finalFiles} busy={locked} download={file => void download(file)} />}
                {edit && fileUploader("final", null, "확정 결과 파일", "확정 결과 저장")}
              </section>}
            </div>
          </section>
          <section className="workflow-panel" aria-label="업무 마무리">
            <div className="workflow-panel-heading"><h3>업무 마무리</h3></div>
            <dl className="workflow-final-status">
              <div><dt>업무 수행</dt><dd>{details.workCompletedAt ?
                <time dateTime={details.workCompletedAt}>완료 · {formatTimestamp(details.workCompletedAt)}</time> : "진행 중"}</dd></div>
              <div><dt>증빙 정리</dt><dd>{open ? "정리 중" : "완료"}</dd></div>
            </dl>
            {!details.workCompletedAt && edit && onCompleteWork &&
              <button type="button" className="workflow-primary" disabled={locked || !!editing || !!timelineEdit}
                onClick={() => void run(async () => {
                  await onCompleteWork(snapshot.dutyId);
                  if (mounted.current && active()) refresh();
                })}>업무 수행 완료</button>}
            {snapshot.outcome && <div className="workflow-outcome"><h4>마무리 내용</h4><p className="workflow-step-note">{snapshot.outcome}</p>
              {snapshot.completedAt && <time dateTime={snapshot.completedAt}>정리 완료 · {formatTimestamp(snapshot.completedAt)}</time>}
            </div>}
            {edit && <form className="workflow-final-form" onSubmit={(event: FormEvent) => {
              event.preventDefault();
              void saveOutcome();
            }}>
              <label>마무리 내용<textarea rows={3} required maxLength={2000} value={outcome} disabled={locked || !!timelineEdit}
                placeholder="결과와 다음 담당자가 참고할 점을 남겨 주세요."
                onChange={event => {
                  const value = event.currentTarget.value;
                  setOutcome(value);
                  setOutcomeRevision(current => value ? current ?? snapshot.revision : null);
                }} /></label>
              {outcomeStale && <div className="workflow-controls">
                <p className="workflow-error" role="alert">단계 기록이 바뀌었습니다. 최신 단계와 증빙을 확인한 뒤 마무리해 주세요.</p>
                <button type="button" disabled={locked} onClick={() => setOutcomeRevision(snapshot.revision)}>최신 기록을 확인했습니다</button>
              </div>}
              {!!outcome.trim() && <button type="button" disabled={locked} onClick={clearOutcome}>마무리 입력 지우기</button>}
              <ul id={noteId} className="workflow-final-checks">
                {!details.workCompletedAt && <li>업무 수행 완료를 먼저 기록하세요.</li>}
                {!!missingSteps.length && <li>필수 단계와 자료 대기 {missingSteps.length}건을 확인하세요.</li>}
                {missingFinal && !filesLoading && !filesError && <li>검수의 확정 결과 파일을 저장하세요.</li>}
                {snapshot.category === "inspection" && filesError && <li>증빙 파일 조회 결과를 확인하세요.</li>}
              </ul>
              <button type="submit" className="workflow-primary" aria-describedby={noteId}
                disabled={!canSaveOutcome}>증빙 정리 완료</button>
            </form>}
          </section>
        </div>}
      </div>
      {!calendarDrawer && <StaffPurchaseExecutionPanel key={id} api={api.purchase} flowApi={api} fileApi={fileApi} active={active}
        actorId={scope.userId} caseId={id} initialOpen={isPurchaseWorkflow(snapshot.steps)} locked={locked || keepsDraft}
        reloadToken={reloadToken + reload} onChanged={onChanged} />}
      {tasks && <StaffWorkflowFlowPanel inArchive={!evidence} canManage={canManage && details.canManage} api={api} fileApi={fileApi} caseId={id} steps={snapshot.steps}
        calendarMap={calendarDrawer ? {scope, externalTrigger: !!toolbox, open: !!relationDrawer || toolbox?.active === "links", focusStep: relationDrawer?.step, focusLink: relationDrawer?.link, pickDot: relationDrawer?.pickDot,
          onOpen: () => setRelationDrawer({}), onClose: () => {
            setRelationDrawer(null);
            if (toolbox?.active === "links") toolbox.back();
            else if (toolbox && relationDrawer?.step) {
              // Direct links from a step bypass the toolbox. Return to that step.
              const selector = '[data-workflow-step="' + CSS.escape(relationDrawer.step) + '"] .workflow-stage-toggle';
              const trigger = relationOpener.current;
              relationOpener.current = null;
              requestAnimationFrame(() => (trigger?.isConnected ? trigger : timelineList.current?.querySelector<HTMLButtonElement>(selector))?.focus({preventScroll:true}));
            }
          }} : undefined}
        onLinks={setStepLinks} onLinksError={setLinksError} onPendingChange={setFlowBusy}
        tasks={tasks} cases={allCases ?? cases} actorId={scope.userId} editable={edit || review}
        renderNext={(links, leave) => <StaffWorkflowNextWork entry={snapshot} links={links} files={filesLoading || filesError ? null : files}
          active={active} disabled={locked || keepsDraft} onOpenStep={(step, dot) => {
            const openTarget = () => openEvidenceStage(step, undefined, dot);
            if (leave) leave(openTarget);
            else openTarget();
          }} />}
        locked={locked || keepsDraft} reloadToken={reloadToken + reload + linksRetry} onChanged={onChanged} />}
      {!evidence && <>
        <DutyRelationHistory api={api.relationHistory} dutyId={id} revisionKey={snapshot.revision + reloadToken + reload} />
        <CaseHistory details={details} />
      </>}
    </>}
    {relatedDuties}
    {calendarDrawer && caseMaterials}
    </CalendarDrawerDraftContext.Provider>
  </section>;
}

export function StaffWorkflowCalendarPanel({ id, cases, tasks, categoryByDuty, relatedCases, onOpenSavedMaterial, initialStepTitle, initialStepKey, dotOccurrenceOn, client, scope, active, canManage, onOpenMap,
  onChanged, onPendingChange, onCompleteWork, reloadToken = 0, inputsLocked, relatedDuties, onStageSummary, stageJump, progressSummary, companion, toolbox }: CalendarPanelProps) {
  const { projectId, userId } = scope;
  const api = useMemo(() => createStaffWorkflowApi(client, { projectId, userId }, active), [client, projectId, userId, active]);
  const fileApi = useMemo(() => createStaffWorkflowFilesApi(client, { projectId, userId }, active), [client, projectId, userId, active]);
  return <div className="staff-workflow-workspace">
    <WorkflowCaseDetail key={id} id={id} tasks={tasks} categoryByDuty={categoryByDuty} allCases={cases} cases={relatedCases ?? cases} api={api} fileApi={fileApi} scope={scope} active={active}
      dialogMode="evidence" calendarDrawer onOpenSavedMaterial={onOpenSavedMaterial} onStageSummary={onStageSummary} stageJump={stageJump} progressSummary={progressSummary} companion={companion} toolbox={toolbox} relatedDuties={relatedDuties} dotOccurrenceOn={dotOccurrenceOn} initialStepTitle={initialStepTitle} initialStepKey={initialStepKey} inputsLocked={inputsLocked} onOpenMap={onOpenMap}
      canManage={canManage} onChanged={onChanged} onClose={dismissCalendarPanel} closeLabel="닫기" onOpen={dismissCalendarPanel}
      onPendingChange={onPendingChange} onCompleteWork={onCompleteWork} reloadToken={reloadToken} />
  </div>;
}

function dismissCalendarPanel() {}

export function StaffWorkflowCaseDialog({ id, mode, cases, tasks, categoryByDuty, dutyAttachmentApi, relatedCases, initialStepTitle, initialStepKey, client, scope, active, canManage, onOpenMap,
  onClose, onChanged, onPendingChange, onCompleteWork, reloadToken = 0 }: DialogProps) {
  const dialog = useRef<HTMLDialogElement>(null);
  const headingId = useId();
  const [trail, setTrail] = useState<string[]>([]);
  const [pending, setPending] = useState(false);
  const currentId = trail.at(-1) ?? id;
  const currentMode = trail.length ? "archive" : mode;
  const { projectId, userId } = scope;
  const api = useMemo(() => createStaffWorkflowApi(client, { projectId, userId }, active), [client, projectId, userId, active]);
  const fileApi = useMemo(() => createStaffWorkflowFilesApi(client, { projectId, userId }, active), [client, projectId, userId, active]);
  const available = useMemo(() => [...new Map([...cases, ...(relatedCases ?? [])].map(entry => [entry.id, entry])).values()], [cases, relatedCases]);
  const pendingChanged = useCallback((value: boolean) => { setPending(value); onPendingChange?.(value); }, [onPendingChange]);

  useLayoutEffect(() => {
    const node = dialog.current;
    if (!node) return;
    const opener = document.activeElement;
    node.showModal();
    return () => {
      if (node.open) node.close();
      if (document.activeElement === document.body && opener instanceof HTMLElement && opener.isConnected) opener.focus({ preventScroll: true });
    };
  }, []);

  function openPrior(next: string) {
    if (!pending && next !== currentId) setTrail(value => [...value, next]);
  }

  return createPortal(<dialog ref={dialog} className="workflow-case-dialog" aria-modal="true" aria-labelledby={headingId}
    onCancel={event => { event.preventDefault(); event.stopPropagation(); if (!pending) onClose(); }}>
    <div className="staff-workflow-workspace">
      <header className="workflow-dialog-heading">
        <h2 id={headingId}>{currentMode === "evidence" ? "단계별 자료 추가" : "업무 보관함"}</h2>
        <div className="workflow-controls">
          {!!trail.length && <button type="button" disabled={pending} onClick={() => setTrail(value => value.slice(0, -1))}>이전 회차로</button>}
          <button type="button" disabled={pending} onClick={onClose}>닫기</button>
        </div>
      </header>
      {!trail.length && <UndoEmptyWorkflow entry={available.find(row => row.id === currentId)}
        disabled={pending} onDone={onClose} />}
      <WorkflowCaseDetail key={currentId} id={currentId} tasks={tasks} categoryByDuty={categoryByDuty} allCases={cases} cases={available} api={api} fileApi={fileApi} scope={scope} active={active}
        dialogMode={currentMode} dutyAttachmentApi={dutyAttachmentApi} initialStepKey={trail.length ? undefined : initialStepKey} initialStepTitle={trail.length ? undefined : initialStepTitle} canManage={canManage} onChanged={onChanged} onClose={onClose} closeLabel="닫기" onOpen={openPrior} onOpenMap={onOpenMap}
        onPendingChange={pendingChanged} onCompleteWork={onCompleteWork} reloadToken={reloadToken} />

    </div>
  </dialog>, document.body);
}

export function StaffWorkflowArchive({ cases, tasks, categoryByDuty, loading, loadError, client, scope, active, canManage, onChanged, inbox,
  dutyAttachmentApi, initialMaterialQuery, initialOriginalId, onReturnCalendar, canUseForms,
  requestedCaseId, onCloseCase, onCaseAddressChange, onOpenMap, onPendingChange, onCompleteWork, recurringDutyIds, materialSections, reloadToken = 0 }: Props) {
  const { userId, projectId } = scope;
  const api = useMemo(() => createStaffWorkflowApi(client, { userId, projectId }, active), [client, userId, projectId, active]);
  const fileApi = useMemo(() => createStaffWorkflowFilesApi(client, { userId, projectId }, active), [client, userId, projectId, active]);
  const [view, setView] = useState<View>(initialMaterialQuery === undefined ? "open" : "materials");
  const [search, setSearch] = useState("");
  const [year, setYear] = useState("");
  const [category, setCategory] = useState("");
  const [assignee, setAssignee] = useState("");
  const [recurringOnly, setRecurringOnly] = useState(false);
  const [archiveClass, setArchiveClass] = useState<WorkflowArchiveClass | "">("");
  const [deadline, setDeadline] = useState<DeadlineFilter | "">("");
  const [dueFirst, setDueFirst] = useState(false);
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [selected, setSelected] = useState<string | null>(requestedCaseId ?? null);
  const [back, setBack] = useState<string[]>([]);
  const [detailPending, setDetailPending] = useState(false);
  const heading = useRef<HTMLHeadingElement>(null);
  const searchInput = useRef<HTMLInputElement>(null);
  const resultList = useRef<HTMLElement>(null);
  const detail = useRef<HTMLElement>(null);
  const returnTo = useRef<{ caseId: string; opener: HTMLElement | null; originalId?: string; dot?: DutyDotTarget } | null>(
    requestedCaseId && initialOriginalId ? { caseId: requestedCaseId, originalId: initialOriginalId, opener: null } : null);
  const focusDetail = useRef(false);
  const resultId = useId();
  const detailId = useId();
  const filtersId = useId();

  const detailPendingChanged = useCallback((pending: boolean) => {
    setDetailPending(pending);
    onPendingChange?.(pending);
  }, [onPendingChange]);

  const requestedStatus = requestedCaseId ? cases.find(entry => entry.id === requestedCaseId)?.status : undefined;
  useEffect(() => {
    if (requestedCaseId === undefined) return;
    setSelected(requestedCaseId);
    setBack([]);
    if (requestedCaseId) setView(current => current === "standards" ? "open" : current);
  }, [requestedCaseId]);

  useEffect(() => {
    if (requestedCaseId && selected === requestedCaseId && requestedStatus) {
      setView(current => current === "materials" || current === "series" ? current : requestedStatus);
    }
  }, [requestedCaseId, requestedStatus, selected]);

  const matchesSearch = useMemo(() => createDutySearch(search), [search]);
  const filterCount = [category, year, canManage && assignee, recurringOnly && recurringDutyIds,
    view === "closed" && archiveClass].filter(Boolean).length;
  const hasQuery = !!matchesSearch || filterCount > 0 || (view === "open" && !!deadline);
  const today = seoulToday();
  const inView = cases.filter(entry => entry.status === view);
  const byDue = view === "open" && dueFirst;
  const years = [...new Set(cases.map(entry => entry.year))].sort((left, right) => right - left);
  const assignees = canManage ? Array.from(new Map(cases.flatMap(entry => dutyAssignees(entry).map(person => [person.id, person.name] as const))),
    ([id, name]) => ({ id, name })).sort((a, b) => a.name.localeCompare(b.name, "ko-KR")) : [];
  const visible = inView.filter(entry => (view !== "open" || !deadline || deadlineGroup(entry.dueOn, today) === deadline)
    && (view !== "closed" || !archiveClass || (entry.archiveClass ?? "pending") === archiveClass)
    && (!category || entry.category === category)
    && (!year || String(entry.year) === year)
    && (!canManage || !assignee || isDutyAssignedTo(entry, assignee))
    && (!recurringOnly || recurringDutyIds?.has(entry.dutyId))
    && (!matchesSearch || matchesSearch(entry.title, dutyAssigneeLabel(entry), workflowCaseSection(entry), workflowCategoryLabels[entry.category])));
  if (byDue) visible.sort((a, b) => (a.dueOn ?? "9999-12-31").localeCompare(b.dueOn ?? "9999-12-31"));

  useLayoutEffect(() => {
    if (!selected || !focusDetail.current) return;
    focusDetail.current = false;
    detail.current?.focus({ preventScroll: true });
    detail.current?.scrollIntoView({ block: "nearest" });
  }, [selected]);

  function openSource(id: string) {
    if (selected === id) return;
    focusDetail.current = true;
    if (selected) setBack(value => [...value, selected]);
    setSelected(id);
    onCaseAddressChange?.(id);
  }

  function selectCase(id: string, opener = document.activeElement, originalId?: string, dot?: DutyDotTarget) {
    if (detailPending || selected === id) return;
    returnTo.current = { caseId: id, opener: opener instanceof HTMLElement ? opener : null, originalId, dot };
    focusDetail.current = true;
    setBack([]);
    setSelected(id);
    onCaseAddressChange?.(id);
  }

  function changeView(next: View) {
    if (detailPending || view === next) return;
    setView(next);
    if (selected) {
      returnTo.current = null;
      setSelected(null);
      setBack([]);
      onCloseCase?.();
    }
  }

  function clearFilters() {
    setSearch("");
    setYear("");
    setCategory("");
    setAssignee("");
    setRecurringOnly(false);
    setArchiveClass("");
    setDeadline("");
    setDueFirst(false);
    searchInput.current?.focus();
  }

  function closeCase() {
    const prior = back.at(-1);
    if (prior) {
      focusDetail.current = true;
      setBack(back.slice(0, -1));
      setSelected(prior);
      onCaseAddressChange?.(prior);
      return;
    }
    const origin = returnTo.current;
    returnTo.current = null;
    setSelected(null);
    onCloseCase?.();
    window.requestAnimationFrame(() => {
      const caseId = origin?.caseId ?? selected;
      const opener = origin?.opener;
      const fallback = caseId ? resultList.current?.querySelector<HTMLElement>(`[data-archive-case="${CSS.escape(caseId)}"]`) : undefined;
      (opener?.isConnected ? opener : fallback ?? heading.current)?.focus();
    });
  }

  return <section className="staff-workflow-workspace workflow-archive" aria-label="공유 업무 보관함" data-detail-open={!!selected}>
    <header className="workflow-header workflow-archive-heading">
      <h2 ref={heading} tabIndex={-1}>공유 업무 보관함</h2>
      {canUseForms && <a className="work-forms-jump" href="?view=documents-templates&amp;formSource=DUTY-01"
        target="_blank" rel="noopener" aria-label="공유 업무 서식 보관함 새 창에서 열기">📂 서식함 ↗</a>}
      {onReturnCalendar && <button type="button" className="workflow-return-calendar" disabled={detailPending}
        onClick={onReturnCalendar}><WorkflowActionIcon icon="calendar" />캘린더로 돌아가기</button>}
      <nav className="workflow-tabs" aria-label="보관함 보기">
        {(Object.entries(archiveViews) as [View, string][]).map(([value, title]) =>
          <button key={value} type="button" aria-pressed={view === value} aria-controls={resultId} disabled={detailPending}
            onClick={() => changeView(value)}>{title}</button>
        )}
      </nav>
    </header>
    {inbox && !selected && <StaffWorkflowInbox api={api} fileApi={fileApi} actorId={userId} cases={cases} canManage={canManage}
      {...inbox} onPendingChange={detailPendingChanged} />}
    {view === "standards" ? <div id={resultId}><StandardProcedures /></div> :
      view === "series" ? <div id={resultId} hidden={!!selected}>
        <WorkflowArchiveSeries key={projectId + ":" + userId} cases={cases} loading={loading} loadError={loadError}
          load={api.map.overview} refresh={onChanged} reloadToken={reloadToken}
          onOpen={(entry, opener) => selectCase(entry.caseId, opener, undefined, entry)} />
      </div> : view === "materials" ? <div id={resultId} className="workflow-material-archive" hidden={!!selected}>
        <WorkflowMaterialLibrary key={projectId + ":" + userId} fileApi={fileApi} sections={materialSections} initialQuery={initialMaterialQuery}
          disabled={detailPending} reloadToken={reloadToken} onOpenOriginal={(file, opener) => selectCase(file.caseId, opener, file.id)} />
      </div> : <>
        <fieldset className="workflow-archive-filters" disabled={detailPending} aria-label="보관함 검색 및 필터">
          <div className="workflow-archive-query">
            <label className="workflow-archive-search">업무 찾기<input ref={searchInput} type="search" value={search}
              onChange={event => setSearch(event.currentTarget.value)} placeholder="업무명·초성·담당자" aria-controls={resultId} /></label>
            <div className="workflow-archive-query-actions">
              <button type="button" data-disclosure="" aria-expanded={filtersOpen} aria-controls={filtersId}
                onClick={() => setFiltersOpen(value => !value)}>상세 필터{filterCount > 0 ? ` ${filterCount}개` : ""}</button>
              {(hasQuery || byDue) && <button type="button" onClick={clearFilters}>초기화</button>}
            </div>
          </div>
          {!loadError && (!loading || cases.length > 0) && <div className="workflow-archive-quick" role="group"
            aria-label={archiveViews[view] + " 전체 기준 빠른 필터"}>
            <span>{archiveViews[view]} 전체 {inView.length}건</span>
            {view === "open" ? <>
              {(Object.keys(deadlineFilters) as DeadlineFilter[]).map(key =>
                <button type="button" key={key} aria-pressed={deadline === key} aria-controls={resultId}
                  onClick={() => setDeadline(current => current === key ? "" : key)}>
                  {deadlineFilters[key]} {inView.filter(entry => deadlineGroup(entry.dueOn, today) === key).length}건
                </button>)}
              <button type="button" className="workflow-due-sort" aria-pressed={dueFirst} aria-controls={resultId}
                onClick={() => setDueFirst(value => !value)}>마감 빠른순</button>
            </> : <button type="button" aria-pressed={archiveClass === "pending"} aria-controls={resultId}
              onClick={() => setArchiveClass(value => value === "pending" ? "" : "pending")}>
              검토 전 {inView.filter(entry => (entry.archiveClass ?? "pending") === "pending").length}건
            </button>}
          </div>}
          <div id={filtersId} className="workflow-archive-filter-options" hidden={!filtersOpen}>
            {view === "closed" && <label>보관 구분<select value={archiveClass}
              onChange={event => setArchiveClass(event.currentTarget.value as WorkflowArchiveClass | "")}>
              <option value="">모든 구분</option><ArchiveClassOptions />
            </select></label>}
            <label>업무 유형<select value={category} onChange={event => setCategory(event.currentTarget.value)}>
              <option value="">모든 유형</option>
              {categoryEntries().map(([value, label]) => <option key={value} value={value}>{label}</option>)}
            </select></label>
            <label>회계연도<select value={year} onChange={event => setYear(event.currentTarget.value)}>
              <option value="">모든 연도</option>
              {years.map(value => <option key={value} value={value}>{value}년</option>)}
            </select></label>
            {canManage && <label>담당자<select value={assignee} onChange={event => setAssignee(event.currentTarget.value)}>
              <option value="">모든 담당자</option>
              {assignees.map(person => <option key={person.id} value={person.id}>{person.name}</option>)}
            </select></label>}
            {recurringDutyIds && <button type="button" className="workflow-recurring-filter" aria-pressed={recurringOnly}
              onClick={() => setRecurringOnly(value => !value)}>반복 업무만</button>}
          </div>
        </fieldset>
      </>}
    {view !== "standards" && <div className={view === "materials" || view === "series" ? "workflow-material-detail" : "workflow-archive-grid"}>
      {view !== "materials" && view !== "series" && <section className="workflow-browser" aria-label="보관함 업무 목록" id={resultId} aria-busy={loading} ref={resultList}>
        {loadError ? <div className="workflow-controls"><p role="alert" className="workflow-error">{loadError}</p>
          <button type="button" disabled={loading} onClick={() => onChanged()}>다시 조회</button></div> :
          loading && !cases.length ? <p role="status" className="workflow-empty">업무를 불러오고 있습니다.</p> : <>
            <div className="workflow-archive-results">
              <strong role="status">업무 {visible.length}건</strong>
              {visible.length > 0 && <span>{byDue ? "마감 빠른순" : "최근 변경순"}</span>}
            </div>
            {!visible.length ? <p className="workflow-empty">{hasQuery
              ? "조건에 맞는 업무가 없습니다. 검색어를 바꾸거나 초기화해 주세요."
              : view === "closed" ? "아직 완료된 업무가 없습니다." : "지금 진행 중인 업무가 없습니다."}</p> :
              <ul className="workflow-case-list workflow-archive-cases">{visible.map(entry =>
                <li key={entry.id}><button type="button" aria-current={entry.id === selected ? "true" : undefined}
                  data-archive-case={entry.id} aria-controls={selected ? detailId : undefined}
                  disabled={detailPending} onClick={event => selectCase(entry.id, event.currentTarget)}>
                  <span className="workflow-archive-case-title">
                    <strong>{entry.title}</strong>
                    {entry.status === "open" && <span className="workflow-archive-case-open">진행 중</span>}
                  </span>
                  <CaseSummary entry={entry} showSection today={today} />
                </button></li>
              )}</ul>}
          </>}
      </section>}
      {selected && <section className="workflow-archive-detail" id={detailId} ref={detail} tabIndex={-1} aria-label="보관함 업무 상세">
        <WorkflowCaseDetail key={selected} id={selected} tasks={tasks} categoryByDuty={categoryByDuty} cases={cases} api={api} fileApi={fileApi}
          dutyAttachmentApi={dutyAttachmentApi} initialOriginalId={returnTo.current?.caseId === selected ? returnTo.current.originalId : undefined}
          initialArchiveDot={returnTo.current?.caseId === selected ? returnTo.current.dot : undefined}
          scope={scope} active={active} canManage={canManage} onChanged={onChanged} onOpen={openSource} onClose={closeCase} onOpenMap={onOpenMap}
          closeLabel={back.length ? "이전 회차로" : view === "materials" ? "자료 목록으로" : view === "series" ? "점 업무 묶음으로" : "보관함으로"}
          onPendingChange={detailPendingChanged} onCompleteWork={onCompleteWork} reloadToken={reloadToken} />
      </section>}
    </div>}
  </section>;
}
