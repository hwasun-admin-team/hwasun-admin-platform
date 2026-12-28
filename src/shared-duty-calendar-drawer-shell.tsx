import { useCallback, useId, useLayoutEffect, useRef, useState, type MouseEvent, type ReactNode, type RefObject } from "react";
import { createPortal } from "react-dom";
import { WorkflowActionButton } from "./workflow-action-button";
import { CalendarDrawerDraftContext, type CalendarDraftRef, type CalendarDrawerDraft } from "./shared-duty-drawer-draft";
import { calendarDrawerClosed, calendarDrawerLeaveRequest } from "./shared-duty-drawer-events";
import "./shared-duty-calendar-drawer.css";
import "./shared-duty-editor-leave.css";

export type DrawerNavigation = (leave: () => void) => void;
type ShellProps = {
  dialogClass?: string;
  title: string; onClose: () => void; onEscape?: () => void; blocked?: boolean; centered?: boolean;
  taskDetail?: boolean; stableBody?: boolean; besideTask?: boolean; editorAction?: ReactNode; children: ReactNode; draft?: CalendarDrawerDraft;
  protectPending?: boolean; navigation?: RefObject<DrawerNavigation | null>;
  companion?: ReactNode;
  editorBack?: () => void; backKeepsDraft?: boolean;
  dutyEditor?: { isNew: boolean; original?: boolean; title?: string; setting?: string; focusTitle?: () => void };
};

function outside(event: MouseEvent<HTMLDialogElement>) {
  if (event.target !== event.currentTarget) return false;
  const rect = event.currentTarget.getBoundingClientRect();
  return event.clientX < rect.left || event.clientX >= rect.right || event.clientY < rect.top || event.clientY >= rect.bottom;
}

// A second native modal covers both the calendar and its open editor. Never
// put initial focus on a write or discard action, even when Save is disabled.
function EditorLeaveDialog({ editor, issue, saving, error, onResume, onSave, onDiscard }: {
  editor: NonNullable<ShellProps["dutyEditor"]>; issue?: string; saving: boolean; error: string;
  onResume: () => void; onSave?: () => void; onDiscard: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const backdropStart = useRef(false);
  const description = useId();
  useLayoutEffect(() => {
    const node = dialog.current!;
    node.showModal();
    heading.current?.focus({ preventScroll: true });
    return () => { if (node.open) node.close(); };
  }, []);
  return <dialog ref={dialog} role="alertdialog" aria-modal="true" aria-label="작성 중인 변경" aria-describedby={description}
    className="duty-editor-leave"
    onCancel={event => {
      event.preventDefault();
      event.stopPropagation();
      if (!saving) onResume();
    }}
    onPointerDown={event => {
      event.stopPropagation();
      backdropStart.current = event.isPrimary && event.button === 0 && outside(event);
    }}
    onPointerCancel={() => { backdropStart.current = false; }}
    onClick={event => {
      event.stopPropagation();
      const backdrop = backdropStart.current && outside(event);
      backdropStart.current = false;
      if (backdrop && !saving) onResume();
    }}>
    <div id={description}>
      <h3 ref={heading} tabIndex={-1}>{editor.original ? "원본에 저장하고 닫을까요?" : "저장하고 닫을까요?"}</h3>
      <p className="duty-editor-leave-name">{editor.isNew ? "새 업무" : "업무 수정"}{editor.title && " · " + editor.title}</p>
      {issue && <p className="duty-editor-leave-issue">{issue}</p>}
      {!editor.isNew && <p>저장하지 않으면 기존 업무는 그대로 유지됩니다.</p>}
    </div>
    <div className="duty-leave-actions">
      <button type="button" className="shared-duty-primary" disabled={!onSave || saving} onClick={onSave}>
        <span aria-hidden="true">○</span> {editor.original ? "원본 저장하고 닫기" : "저장하고 닫기"}
      </button>
      <button type="button" className="shared-duty-drawer-danger" disabled={saving} onClick={onDiscard}>
        <span aria-hidden="true">×</span> 저장 없이 닫기
      </button>
    </div>
    {error && <p role="alert">{error}</p>}
    <small>Esc 또는 창 바깥을 누르면 작성 화면으로 돌아가요.</small>
  </dialog>;
}

export function CalendarDrawerShell({ title, dialogClass, onClose, onEscape, blocked = false, centered = false, taskDetail = false, stableBody = false, besideTask = false,
  editorAction, editorBack, backKeepsDraft, dutyEditor, children, draft, protectPending, navigation, companion }: ShellProps) {
  const titleId = useId();
  const leaveDescriptionId = useId();
  const dialog = useRef<HTMLDialogElement>(null);
  const body = useRef<HTMLDivElement>(null);
  const scrollPosition = useRef(0);
  const wasDocked = useRef(false);
  // Keep the same scroller if a new archive adds a progress pane behind a nested dialog.
  const docked = stableBody || !!companion;
  const heading = useRef<HTMLHeadingElement>(null);
  const keep = useRef<HTMLButtonElement>(null);
  const restore = useRef<HTMLElement | null>(null);
  const backdropStart = useRef(false);
  const [forms, setForms] = useState<CalendarDraftRef[]>([]);
  const register = useCallback((ref: CalendarDraftRef) => {
    setForms(current => [...current, ref]);
    return () => setForms(current => current.filter(item => item !== ref));
  }, []);
  const [leave, setLeave] = useState<(() => void) | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const submittingRef = useRef(false);
  const [saveError, setSaveError] = useState("");
  const drafts = [...(draft ? [draft] : []), ...forms.map(item => item.current)];
  const changed = drafts.filter(item => item.dirty);
  const pendingLabels = changed.filter(item => !item.save).map(item => item.label).join(", ");
  const needsApply = !!editorBack && !!pendingLabels;
  const actions = needsApply ? [] : changed.filter(item => item.save);
  const canSaveAny = actions.some(item => item.canSave !== false);
  const issue = changed.find(item => item.saveHint)?.saveHint;
  const editorSave = changed.length === 1 && actions[0] === draft && canSaveAny ? draft : undefined;
  const editorHint = issue || (needsApply ? "‘" + (dutyEditor?.setting || pendingLabels) + "’에서 먼저 적용해 주세요."
    : !editorSave ? "작성 중인 항목을 먼저 확인해 주세요." : undefined);
  const locked = blocked || submitting || drafts.some(item => item.busy) || !!protectPending && !changed.length;
  const mounted = useRef(false);
  useLayoutEffect(() => {
    const node = dialog.current;
    if (!node) return;
    mounted.current = true;
    node.showModal();
    heading.current?.focus();
    return () => {
      mounted.current = false;
      if (node.open) node.close();
      // The native close event may fire after React has detached the dialog.
      queueMicrotask(() => window.dispatchEvent(new Event(calendarDrawerClosed)));
    };
  }, []);
  useLayoutEffect(() => { if (leave) keep.current?.focus(); }, [leave]);
  useLayoutEffect(() => {
    if (!taskDetail || docked === wasDocked.current) return;
    const scroller = docked ? body.current : dialog.current;
    if (scroller) scroller.scrollTop = scrollPosition.current;
    wasDocked.current = docked;
  }, [taskDetail, docked]);
  useLayoutEffect(() => {
    const node = dialog.current;
    const routerLeave = () => requestLeave(onClose);
    node?.addEventListener(calendarDrawerLeaveRequest, routerLeave);
    if (navigation) navigation.current = requestLeave;
    return () => {
      node?.removeEventListener(calendarDrawerLeaveRequest, routerLeave);
      if (navigation) navigation.current = null;
    };
  });
  function resume(focusTitle?: () => void) {
    setLeave(null);
    requestAnimationFrame(() => {
      const target = restore.current;
      if (!mounted.current) return;
      const active = document.activeElement;
      if (active && active !== target && active !== document.body && active !== dialog.current && active !== keep.current && !active.closest(".duty-drawer-leave")) return;
      if (focusTitle) focusTitle();
      else (target?.isConnected ? target : heading.current)?.focus({ preventScroll: true });
    });
  }
  function requestLeave(next: () => void, backdrop = false) {
    if (locked || leave || submittingRef.current) return;
    if (changed.length) {
      if (document.activeElement instanceof HTMLElement && dialog.current?.contains(document.activeElement)) restore.current = document.activeElement;
      setSaveError("");
      setLeave(() => next);
    } else if (!backdrop) next();
  }
  async function saveBeforeLeaving(item: CalendarDrawerDraft) {
    if (!leave || locked || submittingRef.current || item.canSave === false || !item.save) return;
    const next = leave;
    submittingRef.current = true;
    setSubmitting(true);
    setSaveError("");
    try {
      const saved = await item.save();
      if (!mounted.current) return;
      if (saved === true && changed.length === 1) {
        // The destination may be another form inside the same dialog.
        setLeave(null);
        next();
      } else resume();
    } catch {
      if (mounted.current) setSaveError(dutyEditor ? "저장하지 못했습니다. 입력 내용을 확인해 주세요."
        : "저장하지 못했습니다. ‘계속 작성’을 눌러 내용을 확인해 주세요.");
    } finally {
      submittingRef.current = false;
      if (mounted.current) setSubmitting(false);
    }
  }
  function discardAndLeave() {
    if (!leave || submittingRef.current) return;
    for (const item of changed) item.discard?.();
    setLeave(null);
    leave();
  }

  const closeButton = <WorkflowActionButton icon="close" label="닫기" tooltip={editorBack ? "업무 편집 닫기" : "닫기"}
    disabled={locked} onClick={() => requestLeave(onClose)} />;
  return createPortal(<dialog ref={dialog} className={"shared-duty-calendar-drawer" + (centered ? " shared-duty-centered-dialog" : "")
      + (taskDetail ? " shared-duty-task-drawer" : "") + (besideTask ? " workflow-relation-drawer" : "") + (dialogClass ? " " + dialogClass : "")}
    data-duty-body={stableBody ? "" : undefined}
    aria-labelledby={titleId} data-duty-unsaved={changed.length || locked ? "" : undefined} data-duty-companion={companion ? "" : undefined}
    data-duty-editing={changed.length && !locked ? "" : undefined}
    onScroll={event => { if (taskDetail && !docked) scrollPosition.current = event.currentTarget.scrollTop; }}
    onPointerDown={event => {
      backdropStart.current = event.isPrimary && event.button === 0 && outside(event);
      if (backdropStart.current) event.preventDefault();
    }}
    onPointerCancel={() => { backdropStart.current = false; }}
    onClick={event => {
      const backdrop = backdropStart.current && outside(event);
      backdropStart.current = false;
      if (backdrop) { event.preventDefault(); event.stopPropagation(); requestLeave(onClose, true); }
    }}
    onKeyDown={event => {
      // A repeated native dialog cancel can become non-cancelable. Back out of
      // a nested tool or confirmation before the browser closes the drawer.
      if (!onEscape || event.key !== "Escape" || event.defaultPrevented || event.nativeEvent.isComposing ||
          !(event.target instanceof Element) || event.target.closest("dialog") !== event.currentTarget ||
          event.currentTarget.querySelector(":popover-open") || leave) return;
      event.preventDefault();
      event.stopPropagation();
      if (!locked && !event.repeat) requestLeave(onEscape);
    }}
    onCancel={event => {
      event.preventDefault(); event.stopPropagation();
      if (leave && !submittingRef.current) resume();
      else if (!locked && editorBack) editorBack();
      else if (!locked) requestLeave(onEscape ?? onClose);
    }}>
    <header inert={!!leave} className={"shared-duty-calendar-drawer-heading" + (editorAction !== undefined ? " duty-editor-heading" : "")}>
      {editorBack
        ? <WorkflowActionButton icon="back" label="뒤로가기" tooltip={backKeepsDraft ? "일정을 초안에 유지하고 뒤로가기" : "현재 설정을 적용하지 않고 뒤로가기"} disabled={locked} onClick={editorBack} />
        : editorAction !== undefined && closeButton}
      {dutyEditor?.isNew ? <div className="duty-registration-title">
        <h2 id={titleId} ref={heading} tabIndex={-1}>{title}</h2>
        {!blocked && <span>아직 저장되지 않음</span>}
      </div> : <h2 id={titleId} ref={heading} tabIndex={-1}>{title}</h2>}
      {editorBack && editorAction ? <div className="duty-registration-actions">{editorAction}{closeButton}</div>
        : editorBack || editorAction === undefined ? closeButton : editorAction}
    </header>
    {leave && dutyEditor && <EditorLeaveDialog editor={dutyEditor} issue={editorHint} error={saveError}
      saving={submitting} onResume={() => resume(dutyEditor.focusTitle)} onDiscard={discardAndLeave}
      onSave={editorSave && !locked ? () => void saveBeforeLeaving(editorSave) : undefined} />}
    {leave && !dutyEditor && <section role="alertdialog" aria-modal="true" aria-label="작성 중인 변경" aria-describedby={leaveDescriptionId}
      className="duty-drawer-leave">
      <div id={leaveDescriptionId}>
        <strong>{canSaveAny ? "저장하지 않은 변경이 있습니다" : "작성 중인 내용이 있습니다"}</strong>
        {(issue || pendingLabels || !canSaveAny) && <p className="duty-leave-hint">
          {issue && <>{issue} </>}
          {needsApply ? <>‘계속 작성’을 눌러 ‘{pendingLabels}’에서 ‘적용’을 선택한 뒤 저장해 주세요.</>
            : pendingLabels ? <>‘계속 작성’을 눌러 ‘{pendingLabels}’ 항목을 확인해 주세요.</>
            : !issue ? "‘계속 작성’을 눌러 입력 내용을 확인해 주세요." : null}
        </p>}
        {changed.length > 1 && actions.length > 0 &&
          <p>선택한 항목만 저장하고 나머지는 계속 작성할 수 있습니다.</p>}
        {changed.length > 1 && <p>변경을 버리면 저장하지 않은 내용이 모두 사라집니다.</p>}
      </div>
      <div className="duty-leave-actions">
        <button ref={keep} type="button" disabled={submitting} onClick={() => resume()}>계속 작성</button>
        {actions.map((item, index) => <button key={index} className="shared-duty-primary" type="button"
          disabled={locked || item.canSave === false} onClick={() => void saveBeforeLeaving(item)}>
          {changed.length > 1 && item === draft ? "업무 저장" : item.label}
        </button>)}
        <button className="shared-duty-drawer-danger" type="button" disabled={locked} onClick={discardAndLeave}>변경 버리기</button>
      </div>
      {saveError && <p role="alert">{saveError}</p>}
    </section>}
    {companion && <div inert={!!leave} className="shared-duty-companion-dock">{companion}</div>}
    <div ref={body} inert={!!leave} className="shared-duty-workspace shared-duty-calendar-drawer-body"
      onScroll={event => { if (docked) scrollPosition.current = event.currentTarget.scrollTop; }}>
      <CalendarDrawerDraftContext.Provider value={register}>{children}</CalendarDrawerDraftContext.Provider>
    </div>
  </dialog>, document.body);
}
