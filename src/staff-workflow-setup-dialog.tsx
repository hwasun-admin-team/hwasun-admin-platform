import { useId, useLayoutEffect, useRef } from "react";
import { createPortal } from "react-dom";
import type { SharedDuty } from "./shared-staff-duty-api";
import { seoulToday } from "./directory-presentation";
import { WorkflowAttachSteps } from "./staff-workflow-attach-preview";
import type { WorkflowCaseSummary, WorkflowProcedureTemplate } from "./staff-workflow-model";

type Props = {
  task: SharedDuty;
  section: string;
  procedures?: readonly WorkflowProcedureTemplate[];
  mode: "archive" | "evidence";
  childTitle?: string;
  relatedCases: WorkflowCaseSummary[];
  loading: boolean;
  saving: boolean;
  error: string;
  retry: boolean;
  onClose: () => void;
  onOpenPast: (id: string) => void;
  onPrepare: () => void;
};

export function StaffWorkflowSetupDialog({
  task, section, mode, procedures, childTitle, relatedCases, loading, saving, error, retry, onClose, onOpenPast, onPrepare,
}: Props) {
  const dialog = useRef<HTMLDialogElement>(null);
  const heading = useId();
  useLayoutEffect(() => {
    const node = dialog.current;
    if (!node) return;
    node.showModal();
    return () => { if (node.open) node.close(); };
  }, []);

  return createPortal(<dialog ref={dialog} className="staff-workflow-setup-dialog" aria-labelledby={heading}
    onCancel={event => { event.preventDefault(); if (!saving) onClose(); }}>
    <header>
      <h2 id={heading}>{mode === "evidence" ? "진행 자료 추가" : "업무 보관함"}</h2>
      <button type="button" onClick={onClose} disabled={saving}>닫기</button>
    </header>
    <div className="staff-workflow-setup-context">
      <strong>{task.title}</strong>
      <span>{section}{childTitle ? ` · ${childTitle}` : ""}</span>
    </div>
    {loading ? <p role="status">업무 보관함을 확인하고 있습니다.</p> : <>
      <p>이 업무의 보관함을 준비하면 진행 단계별 자료와 최종 결과를 저장할 수 있습니다.</p>
      {!retry && <WorkflowAttachSteps task={task} procedures={procedures} />}
      <button type="button" className="staff-workflow-setup-primary" onClick={onPrepare} disabled={saving}>
        {saving ? "보관함 준비 중…" : retry ? "같은 요청 다시 보내기" : "이 업무의 보관함 준비"}
      </button>
    </>}
    {error && <p className="staff-workflow-setup-error" role="alert">{error}</p>}
    {!!relatedCases.length && <section aria-label="같은 분류의 완료 사례">
      <h3>같은 분류의 완료 사례</h3>
      <ul>{relatedCases.slice(0, 4).map(entry => <li key={entry.id}>
        <button type="button" onClick={() => onOpenPast(entry.id)} disabled={saving}>
          <strong>{entry.title}</strong>{entry.completedAt &&
            <time dateTime={entry.completedAt}>{seoulToday(new Date(entry.completedAt))}</time>}
        </button>
      </li>)}</ul>
    </section>}
  </dialog>, document.body);
}
