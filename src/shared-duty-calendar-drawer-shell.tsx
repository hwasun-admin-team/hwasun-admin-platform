import { useCallback, useId, useLayoutEffect, useRef, useState, type MouseEvent, type ReactNode, type RefObject } from "react";
import { createPortal } from "react-dom";
import { WorkflowActionButton } from "./workflow-action-button";
import { CalendarDrawerDraftContext, type CalendarDraftRef, type CalendarDrawerDraft } from "./shared-duty-drawer-draft";
import { calendarDrawerLeaveRequest } from "./shared-duty-drawer-events";
import "./shared-duty-calendar-drawer.css";

export type DrawerNavigation = (leave: () => void) => void;
type ShellProps = {
  title: string; onClose: () => void; onEscape?: () => void; blocked?: boolean; centered?: boolean;
  taskDetail?: boolean; stableBody?: boolean; besideTask?: boolean; editorAction?: ReactNode; editorBack?: () => void; children: ReactNode; draft?: CalendarDrawerDraft;
  protectPending?: boolean; navigation?: RefObject<DrawerNavigation | null>;
  companion?: ReactNode;
};

export function CalendarDrawerShell({ title, onClose, onEscape, blocked = false, centered = false, taskDetail = false, stableBody = false, besideTask = false,
  editorAction, editorBack, children, draft, protectPending, navigation, companion }: ShellProps) {
  const titleId = useId();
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
  const locked = blocked || submitting || drafts.some(item => item.busy) || !!protectPending && !changed.length;
  const mounted = useRef(false);
  useLayoutEffect(() => {
    const node = dialog.current;
    if (!node) return;
    mounted.current = true;
    node.showModal();
    heading.current?.focus();
    return () => { mounted.current = false; if (node.open) node.close(); };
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
  function resume() {
    setLeave(null);
    requestAnimationFrame(() => {
      const target = restore.current;
      if (!mounted.current) return;
      const active = document.activeElement;
      if (active && active !== document.body && active !== dialog.current && active !== keep.current && !active.closest(".duty-drawer-leave")) return;
      (target?.isConnected ? target : heading.current)?.focus({ preventScroll: true });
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
      if (saved === true && changed.length === 1) next();
      else resume();
    } catch {
      if (mounted.current) setSaveError("저장하지 못했습니다. 계속 작성에서 내용을 확인해 주세요.");
    } finally {
      submittingRef.current = false;
      if (mounted.current) setSubmitting(false);
    }
  }
  function outside(event: MouseEvent<HTMLDialogElement>) {
    if (event.target !== event.currentTarget) return false;
    const rect = event.currentTarget.getBoundingClientRect();
    return event.clientX < rect.left || event.clientX >= rect.right || event.clientY < rect.top || event.clientY >= rect.bottom;
  }

  return createPortal(<dialog ref={dialog} className={"shared-duty-calendar-drawer" + (centered ? " shared-duty-centered-dialog" : "")
      + (taskDetail ? " shared-duty-task-drawer" : "") + (besideTask ? " workflow-relation-drawer" : "")}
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
    onCancel={event => {
      event.preventDefault(); event.stopPropagation();
      if (leave && !submittingRef.current) resume();
      else if (!locked) requestLeave(onEscape ?? onClose);
    }}>
    <header inert={!!leave} className={"shared-duty-calendar-drawer-heading" + (editorAction !== undefined ? " duty-editor-heading" : "")}>
      {editorBack ? <WorkflowActionButton icon="expand" className="duty-editor-back" label="설정을 적용하고 기본으로 돌아가기"
        disabled={locked} onClick={editorBack} /> :
        editorAction !== undefined && <WorkflowActionButton icon="close" label="닫기" disabled={locked} onClick={() => requestLeave(onClose)} />}
      <h2 id={titleId} ref={heading} tabIndex={-1}>{title}</h2>
      {editorAction !== undefined && !editorBack ? editorAction : <WorkflowActionButton icon="close" label="닫기" disabled={locked} onClick={() => requestLeave(onClose)} />}
    </header>
    {leave && <section role="alertdialog" aria-modal="true" aria-label="작성 중인 변경" className="duty-drawer-leave">
      <strong>변경사항을 저장할까요?</strong>
      {changed.some(item => !item.save) && <p>{changed.filter(item => !item.save).map(item => item.label).join(", ")} 항목은 계속 작성에서 확인하고 저장할 수 있습니다.</p>}
      <div><button ref={keep} type="button" disabled={submitting} onClick={resume}>계속 작성</button>
        {changed.filter(item => item.save).map((item, index) => <button key={index} className="shared-duty-primary" type="button"
          disabled={locked || item.canSave === false} onClick={() => void saveBeforeLeaving(item)}>{item.label}</button>)}
        <button type="button" disabled={locked} onClick={() => { for (const item of changed) item.discard?.(); setLeave(null); leave(); }}>변경 버리기</button></div>
      {saveError && <p role="alert">{saveError}</p>}
    </section>}
    {companion && <div inert={!!leave} className="shared-duty-companion-dock">{companion}</div>}
    <div ref={body} inert={!!leave} className="shared-duty-workspace shared-duty-calendar-drawer-body"
      onScroll={event => { if (docked) scrollPosition.current = event.currentTarget.scrollTop; }}>
      <CalendarDrawerDraftContext.Provider value={register}>{children}</CalendarDrawerDraftContext.Provider>
    </div>
  </dialog>, document.body);
}
