import { createContext, useContext, useRef, useState } from "react";
import { CalendarDrawerShell } from "./shared-duty-calendar-drawer-shell";
import { SharedDutyError, type SharedDutyScope } from "./shared-staff-duty-api";
import type { WorkflowCaseSummary } from "./staff-workflow-model";
import "./staff-workflow-attach-preview.css";

export type AttachReceipt = { id: string; revision: number; requestId: string };
type AttachState = {
  receipt?: AttachReceipt & SharedDutyScope;
  remember: (receipt: AttachReceipt) => void;
  blocked: boolean;
  undo: (receipt: AttachReceipt) => Promise<void>;
  reload: (receipt: AttachReceipt, refused: boolean) => void;
};

// Keep only the most recent attachment in this signed-in workspace. In particular,
// selecting an existing case with the same title must never offer its removal.
export const AttachUndoContext = createContext<AttachState | null>(null);
export function useAttachReceipt(scope: SharedDutyScope) {
  const [recent, setRecent] = useState<AttachReceipt & SharedDutyScope>();
  const receipt = recent?.projectId === scope.projectId && recent.userId === scope.userId ? recent : undefined;
  return {
    receipt,
    remember: (value: AttachReceipt) => setRecent({ ...value, projectId: scope.projectId, userId: scope.userId }),
    forget: () => setRecent(undefined),
  };
}

export function UndoEmptyWorkflow({ entry, disabled, onDone }: {
  entry?: Pick<WorkflowCaseSummary, "id" | "revision" | "title" | "status" | "assigneeId">;
  disabled: boolean;
  onDone?: () => void;
}) {
  const state = useContext(AttachUndoContext);
  const receipt = state?.receipt;
  if (!state || !receipt || !entry || entry.id !== receipt.id || entry.revision !== receipt.revision ||
      entry.status !== "open" || entry.assigneeId !== receipt.userId) return null;
  return <UndoPrompt key={receipt.requestId} title={entry.title} receipt={receipt} state={state}
    disabled={disabled || state.blocked} onDone={onDone} />;
}

function UndoPrompt({ title, receipt, state, disabled, onDone }: {
  title: string; receipt: AttachReceipt; state: AttachState; disabled: boolean; onDone?: () => void;
}) {
  const writing = useRef(false);
  const [busy, setBusy] = useState(false);
  const [open, setOpen] = useState(false);
  const [error, setError] = useState("");
  const [refused, setRefused] = useState(false);
  function close() {
    if (writing.current) return;
    setOpen(false);
    if (error) state.reload(receipt, refused);
  }
  async function undo() {
    if (disabled || writing.current || refused) return;
    writing.current = true;
    setBusy(true);
    setError("");
    try {
      await state.undo(receipt);
      setOpen(false);
      onDone?.();
    } catch (cause) {
      const rejected = cause instanceof SharedDutyError && cause.code !== "unavailable";
      setRefused(rejected);
      setError(rejected ? cause.message : "처리 결과를 확인하지 못했습니다. 같은 요청으로 다시 확인할 수 있습니다.");
    } finally {
      writing.current = false;
      setBusy(false);
    }
  }
  return <>
    <button className="workflow-undo-attach" type="button" disabled={disabled} aria-haspopup="dialog"
      onClick={() => setOpen(true)}>빈 단계 되돌리기</button>
    {open && <CalendarDrawerShell centered title="빈 단계 되돌리기" onClose={close} onEscape={close} blocked={busy}>
      <div className="workflow-attach-confirm">
        <strong>{title}</strong>
        <p>방금 만든 진행 단계와 빈 보관함을 취소합니다. 업무와 일정, 담당자는 그대로 유지됩니다.</p>
        <p>단계를 수정했거나 점 업무, 자료, 연결 또는 협조 기록이 있으면 되돌리지 않습니다.</p>
        {error && <p role="alert">{error}</p>}
        <div className="shared-duty-drawer-actions">
          <button type="button" disabled={busy} onClick={close}>{error ? "닫고 새로고침" : "취소"}</button>
          {!refused && <button type="button" className="shared-duty-primary" disabled={disabled || busy} onClick={() => void undo()}>
            {busy ? "확인 중…" : error ? "같은 요청 다시 확인" : "되돌리기"}
          </button>}
        </div>
      </div>
    </CalendarDrawerShell>}
  </>;
}
