import { notifyCalendarSaved } from "./shared-duty-calendar-changes";
import { calendarPortalHost } from "./shared-duty-calendar-portal";
import type { SupabaseClient } from "@supabase/supabase-js";
import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { createPortal } from "react-dom";
import { opsDate } from "./operations-model";
import { placeCalendarPanel } from "./shared-duty-calendar-actions";
import "./shared-duty-calendar-memos.css";

export type CalendarMemoScope = { client: SupabaseClient; projectId: string };

type Note = { date: string; text: string | null };
type MemoScope = CalendarMemoScope & { userId: string };
type MemoState = { scope: MemoScope; attempt: number; notes: ReadonlyMap<string, string>; error?: string };
const noMemos: ReadonlyMap<string, string> = new Map();
const memoLimit = 1000;
const badResponse = "메모 저장 결과를 확인해 주세요.";

function readNote(input: unknown): Note | null {
  if (!input || typeof input !== "object" || !("date" in input) || !("text" in input)
    || typeof input.date !== "string" || !opsDate(input.date)
    || input.text !== null && (typeof input.text !== "string" || !input.text.trim())) return null;
  return { date: input.date, text: input.text };
}

export function useCalendarMemos(settings: CalendarMemoScope | undefined, userId: string, blocked: boolean) {
  const client = settings?.client;
  const projectId = settings?.projectId;
  const scope = useMemo(() => client && projectId && userId && !blocked ? { client, projectId, userId } : null,
    [client, projectId, userId, blocked]);
  const liveScope = useRef(scope);
  useLayoutEffect(() => {
    liveScope.current = scope;
    return () => { liveScope.current = null; };
  }, [scope]);

  const [state, setState] = useState<MemoState | null>(null);
  const [attempt, setAttempt] = useState(0);
  const retry = () => setAttempt(value => value + 1);
  const current = scope && state?.scope === scope ? state : null;
  const latest = current?.attempt === attempt;
  const ready = latest && !current.error;
  useEffect(() => {
    if (!scope) return;
    const target = scope;
    const cancel = new AbortController();
    function reportError() {
      if (cancel.signal.aborted) return;
      setState({ scope: target, attempt, notes: noMemos, error: "메모를 불러오지 못했습니다. 다시 시도해 주세요." });
    }
    async function load() {
      const { data, error } = await target.client.rpc("portal_staff_duty_memo_read_v1", {
        p_project_id: target.projectId, p_expected_actor_id: target.userId,
      }).abortSignal(cancel.signal);
      if (cancel.signal.aborted) return;
      if (error || !Array.isArray(data?.memos)) return reportError();
      const notes = new Map<string, string>();
      for (const item of data.memos) {
        const note = readNote(item);
        if (!note?.text || notes.has(note.date)) return reportError();
        notes.set(note.date, note.text);
      }
      setState({ scope: target, attempt, notes });
    }
    void load().catch(reportError);
    return () => cancel.abort();
  }, [scope, attempt]);

  async function save(date: string, text: string | null, expected: string | null) {
    if (!scope || liveScope.current !== scope || !ready) {
      throw new Error("메모를 다시 연 후 저장해 주세요.");
    }
    const result = await scope.client.rpc("portal_staff_duty_memo_set_v1", {
      p_project_id: scope.projectId, p_expected_actor_id: scope.userId,
      p_date: date, p_text: text, p_expected_text: expected,
    });
    if (liveScope.current !== scope) throw new Error("계정이나 기관이 변경되었습니다.");
    if (result.error) {
      if (result.error.code === "40001") {
        retry();
        throw new Error("다른 화면에서 메모가 바뀌었습니다. 닫은 후 최신 내용을 확인해 주세요.");
      }
      if (result.error.code === "22023") throw new Error("메모의 길이와 내용을 확인해 주세요.");
      if (result.error.code === "42501") throw new Error("계정의 메모 저장 권한을 확인해 주세요.");
      throw new Error("메모를 저장하지 못했습니다. 다시 시도해 주세요.");
    }
    const note = readNote(result.data);
    if (!note || note.date !== date || note.text !== text) throw new Error(badResponse);
    notifyCalendarSaved(scope);
    setState(previous => {
      if (previous?.scope !== scope || previous.attempt !== attempt) return previous;
      const notes = new Map(previous.notes);
      if (note.text === null) notes.delete(date);
      else notes.set(date, note.text);
      return { scope, attempt, notes };
    });
  }
  return { enabled: !!settings, ready, notes: latest ? current.notes : noMemos,
    error: latest ? current.error : undefined, scope, retry, save };
}

export function CalendarMemoMarker({ date, dateLabel, text, selected, onEdit }: {
  date: string; dateLabel: string; text: string; selected: boolean; onEdit: (opener: HTMLButtonElement) => void;
}) {
  const trigger = useRef<HTMLButtonElement>(null);
  const tooltip = useRef<HTMLDivElement>(null);
  const timeout = useRef<number | undefined>(undefined);
  const id = useId();
  const [visible, setVisible] = useState(false);

  function show() {
    window.clearTimeout(timeout.current);
    setVisible(true);
  }
  function hide() {
    window.clearTimeout(timeout.current);
    setVisible(false);
  }
  function leave() {
    window.clearTimeout(timeout.current);
    timeout.current = window.setTimeout(() => {
      if (document.activeElement !== trigger.current) setVisible(false);
    }, 150);
  }
  useEffect(() => () => window.clearTimeout(timeout.current), []);
  useLayoutEffect(() => {
    const panel = tooltip.current;
    const anchor = trigger.current;
    if (!visible || !panel || !anchor) return;
    const position = () => {
      panel.hidden = false;
      panel.hidden = !placeCalendarPanel(panel, anchor);
    };
    position();
    window.addEventListener("scroll", position, true);
    window.addEventListener("resize", position);
    return () => {
      window.removeEventListener("scroll", position, true);
      window.removeEventListener("resize", position);
    };
  }, [visible, text]);

  return <>
    <button ref={trigger} type="button" className="shared-calendar-memo-marker" data-calendar-memo-date={date}
      aria-label={"메모 보기 · " + dateLabel} aria-haspopup="dialog" aria-describedby={visible ? id : undefined}
      tabIndex={selected ? 0 : -1}
      onPointerEnter={event => { if (event.pointerType !== "touch") show(); }} onPointerLeave={leave}
      onFocus={show} onBlur={hide}
      onKeyDown={event => {
        if (visible && event.key === "Escape") {
          event.stopPropagation();
          hide();
        }
      }} onClick={event => { hide(); onEdit(event.currentTarget); }}>
      <span aria-hidden="true">📝</span>
    </button>
    {visible && createPortal(<div id={id} ref={tooltip} role="tooltip" className="shared-calendar-memo-preview"
      onPointerEnter={show} onPointerLeave={leave}>{text}</div>, calendarPortalHost(trigger.current))}
  </>;
}

export function CalendarMemoDialog({ dateLabel, original, save, close }: {
  dateLabel: string; original: string | null; save: (value: string | null) => Promise<void>; close: () => void;
}) {
  const headingId = useId();
  const scopeId = useId();
  const node = useRef<HTMLDialogElement>(null);
  const field = useRef<HTMLTextAreaElement>(null);
  const remove = useRef<HTMLButtonElement>(null);
  const confirm = useRef<HTMLButtonElement>(null);
  const submitting = useRef(false);
  const [draft, setDraft] = useState(original ?? "");
  const [saving, setSaving] = useState(false);
  const [removing, setRemoving] = useState(false);
  const [error, setError] = useState("");

  useLayoutEffect(() => {
    const dialog = node.current;
    if (!dialog) return;
    dialog.showModal();
    field.current?.focus();
    return () => { if (dialog.open) dialog.close(); };
  }, []);

  useLayoutEffect(() => {
    if (removing) confirm.current?.focus();
  }, [removing]);

  async function submit(value: string | null) {
    if (submitting.current) return;
    submitting.current = true;
    setSaving(true);
    setError("");
    try {
      await save(value);
      close();
    } catch (problem) {
      setError(problem instanceof Error ? problem.message : "메모를 저장하지 못했습니다. 다시 시도해 주세요.");
    } finally {
      submitting.current = false;
      setSaving(false);
    }
  }

  function saveDraft(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!removing && draft.trim() && draft !== original) void submit(draft);
  }

  function cancelRemove() {
    setRemoving(false);
    requestAnimationFrame(() => remove.current?.focus());
  }

  return createPortal(<dialog ref={node} className="shared-calendar-task-dialog shared-calendar-memo-dialog"
    aria-labelledby={headingId} aria-describedby={scopeId} onCancel={event => {
      event.preventDefault();
      if (saving) return;
      if (removing) cancelRemove();
      else close();
    }}>
    <header><h2 id={headingId}>날짜 메모</h2>
      <button type="button" className="shared-calendar-action-close" aria-label="메모 닫기" disabled={saving} onClick={close}>×</button>
    </header>
    <div id={scopeId} className="shared-calendar-dialog-context"><strong>{dateLabel}</strong><span>내 계정에서 볼 수 있는 메모입니다.</span></div>
    <form onSubmit={saveDraft}>
      <label>메모<textarea ref={field} rows={4} value={draft} maxLength={memoLimit} disabled={saving || removing}
        onChange={event => setDraft(event.currentTarget.value)} /></label>
      {removing && <p>이 날짜의 메모를 삭제할까요?</p>}
      {error && <p role="alert" className="shared-calendar-dialog-error">{error}</p>}
      <footer>
        {removing ? <>
          <button type="button" disabled={saving} onClick={cancelRemove}>취소</button>
          <button ref={confirm} type="button" className="shared-calendar-action-danger" disabled={saving}
            onClick={() => void submit(null)}>삭제 확인</button>
        </> : <>
          {original !== null && <button ref={remove} type="button" className="shared-calendar-action-danger shared-calendar-memo-delete"
            disabled={saving} onClick={() => { setError(""); setRemoving(true); }}>메모 삭제</button>}
          <button type="button" disabled={saving} onClick={close}>취소</button>
          <button type="submit" className="shared-calendar-action-primary" disabled={saving || !draft.trim() || draft === original}>저장</button>
        </>}
      </footer>
    </form>
  </dialog>, document.body);
}
