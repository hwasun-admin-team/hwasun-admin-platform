import { useCallback, useContext, useEffect, useId, useImperativeHandle, useRef, useState, useSyncExternalStore } from "react";
import { createPortal } from "react-dom";
import { calendarCooperation, isDotCooperation } from "./shared-duty-calendar-signals";
import type { WorkflowDotPlan } from "./staff-workflow-dot-plans-api";
import type { StaffStageHelpApi, StageHelpRequest } from "./staff-workflow-stage-help-api";
import { stageHelpChanged, stageHelpTargetLabel } from "./staff-workflow-help-address";
import { stageHelpActivity, stageHelpDirections, stageHelpPresentation } from "./staff-workflow-help-presentation";
import { helpPopupPreferenceLabel, helpPopupsMuted, setHelpPopupsMuted, watchHelpPopupPreference } from "./staff-help-popup-preference";
import { dotAssignmentChanged, openDotAssignment } from "./workflow-dot-assignment-events";
import { InboxCalendarContext, InboxFollowUp } from "./workflow-inbox-calendar";
import { dotPlanError, type DotPlanApi } from "./workflow-dot-plan-editor";
import "./calendar-cooperation-inbox.css";

type MailResult<T> = { rows: T[]; error?: string };
const directions = ["received", "sent"] as const;
type Direction = typeof directions[number];
type Request = ({ kind: "dot"; row: WorkflowDotPlan } | { kind: "stage"; row: StageHelpRequest }) & {
  key: string;
  title: string;
  context: string;
  person: string;
  state: string;
  done: boolean;
  attention: boolean;
  priorityDate: number;
  calendarDate?: string;
  action: string;
};
const labels = { dot: "점 업무 협조", stage: "단계 자료 요청" };
const dateLabel = new Intl.DateTimeFormat("ko-KR", { dateStyle: "medium", timeZone: "Asia/Seoul" });
const pageSize = 4;

// Focus and permission refreshes can remount the calendar. Retain only the two
// filter settings in this tab, never request contents or the selected task.
function restoreMailboxView(key: string, direct: boolean): { direction: Direction; state: string } {
  const initial = { direction: "received", state: "all" } as const;
  if (direct) return initial;
  try {
    const [side, state] = (window.sessionStorage.getItem(key) ?? "").split("/");
    if ((side === "received" || side === "sent") && ["all", "attention", "open", "done"].includes(state)) {
      return { direction: side, state };
    }
  } catch { /* Browsers blocking storage still support the live filters. */ }
  return initial;
}

function useMailboxRows<T>(
  scope: string, open: boolean, load: () => Promise<T[]>, version: number, message: (error: unknown) => string,
) {
  const [value, setValue] = useState<{ scope: string; load: typeof load; result: MailResult<T> }>();
  useEffect(() => {
    if (!open) return;
    let active = true;
    void load().then(rows => {
      if (active) setValue({ scope, load, result: { rows } });
    }).catch(error => {
      if (active) setValue({ scope, load, result: { rows: [], error: message(error) } });
    });
    return () => { active = false; };
  }, [scope, open, load, version, message]);
  return value?.scope === scope && value.load === load ? value.result : undefined;
}

function stageReadError(error: unknown) {
  return error instanceof Error ? error.message : "단계 자료 요청을 불러오지 못했습니다.";
}

export function CalendarCooperationInbox({ dotApi, stageApi, actorId, projectId }: {
  dotApi: DotPlanApi;
  stageApi: StaffStageHelpApi;
  actorId: string;
  projectId: string;
}) {
  const calendar = useContext(InboxCalendarContext);
  const directEntry = useRef(new URLSearchParams(window.location.search).get("stageInbox") === "1");
  const summary = useRef<HTMLElement>(null);
  const [open, setOpen] = useState(true);
  const viewKey = "hwasun:cooperation-view:" + projectId + ":" + actorId;
  const [{ direction, state }, setView] = useState(() => restoreMailboxView(viewKey, directEntry.current));
  const [limit, setLimit] = useState(pageSize);
  const [version, setVersion] = useState(0);
  const [selection, setSelection] = useState<{ key: string; scope: string }>();
  const selectionOpener = useRef<HTMLButtonElement | null>(null);
  const requestList = useRef<HTMLUListElement>(null);
  const detailTitle = useRef<HTMLHeadingElement>(null);
  const detailId = useId();
  const scopeKey = projectId + ":" + actorId;
  const loadRows = open || selection?.scope === scopeKey;
  const dot = useMailboxRows(scopeKey, loadRows, dotApi.mine, version, dotPlanError);
  const stage = useMailboxRows(scopeKey, loadRows, stageApi.inbox, version, stageReadError);
  const refresh = useCallback(() => setVersion(value => value + 1), []);
  const popupScope = { userId: actorId, projectId };
  const muted = useSyncExternalStore(changed => watchHelpPopupPreference(popupScope, changed),
    () => helpPopupsMuted(popupScope));

  useEffect(() => {
    if (!directEntry.current) return;
    summary.current?.focus();
    summary.current?.scrollIntoView({ block: "nearest" });
  }, []);
  useEffect(() => {
    if (!loadRows) return;
    const onVisible = () => { if (!document.hidden) refresh(); };
    window.addEventListener(dotAssignmentChanged, refresh);
    window.addEventListener(stageHelpChanged, refresh);
    window.addEventListener("focus", onVisible);
    document.addEventListener("visibilitychange", onVisible);
    const timer = window.setInterval(onVisible, 60000);
    return () => {
      window.removeEventListener(dotAssignmentChanged, refresh);
      window.removeEventListener(stageHelpChanged, refresh);
      window.removeEventListener("focus", onVisible);
      document.removeEventListener("visibilitychange", onVisible);
      window.clearInterval(timer);
    };
  }, [loadRows, refresh]);

  function requests(side: Direction): Request[] {
    const received = side === "received";
    const mine = (from: string, to: string | null) => (received ? to : from) === actorId;
    const entries: Request[] = [];
    for (const row of dot?.rows ?? []) {
      if (!isDotCooperation(row) || !mine(row.requesterId, row.assigneeId)) continue;
      const cooperation = calendarCooperation(row, actorId);
      if (!cooperation) continue;
      const replied = !!row.response.trim() || row.files.length > 0;
      entries.push({ kind: "dot", row, key: "dot:" + row.id, title: row.dotTitle,
        context: row.caseTitle + " · " + row.stepTitle, person: (received ? row.requesterName : row.assigneeName) ?? "",
        state: cooperation.status, done: row.done, attention: !row.done && (received ? row.canWork && !replied : row.canManage && replied),
        priorityDate: cooperation.date ? Date.parse(cooperation.date) : 0, calendarDate: cooperation.date ?? undefined, action: "요청 열기" });
    }
    for (const row of stage?.rows ?? []) {
      if (!mine(row.senderId, row.recipientId) || !received && row.senderId === row.recipientId) continue;
      const presentation = stageHelpPresentation(row, actorId);
      entries.push({ kind: "stage", row, key: "stage:" + row.id, title: row.caseTitle + " · " + row.stepTitle,
        context: stageHelpTargetLabel(row), person: received ? row.senderName : row.recipientName,
        state: presentation.stateLabel, done: row.state === "resolved", attention: presentation.needsAction,
        priorityDate: stageHelpActivity(row), action: presentation.actionLabel });
    }
    return entries.sort((left, right) => Number(right.attention) - Number(left.attention)
      || Number(left.done) - Number(right.done) || right.priorityDate - left.priorityDate || left.key.localeCompare(right.key));
  }

  const byDirection = { received: requests("received"), sent: requests("sent") };
  const complete = dot && stage && !dot.error && !stage.error;
  const counts = complete ? {
    received: byDirection.received.filter(item => item.attention).length,
    sent: byDirection.sent.filter(item => item.attention).length,
  } : undefined;
  const total = counts && counts.received + counts.sent;
  const other = direction === "received" ? "sent" : "received";
  const list = byDirection[direction].filter(item => {
    if (state === "attention") return item.attention;
    return state === "all" || item.done === (state === "done");
  });
  const selected = selection?.scope === scopeKey
    ? [...byDirection.received, ...byDirection.sent].find(item => item.key === selection.key) : undefined;

  function showRequests(side: Direction, filter: string) {
    if (side !== direction || filter !== state) setSelection(undefined);
    setView({ direction: side, state: filter });
    try { window.sessionStorage.setItem(viewKey, side + "/" + filter); }
    catch { /* Keep the in-memory selection. */ }
    setLimit(pageSize);
  }

  useImperativeHandle(calendar?.showReceived, () => () => {
    setOpen(true);
    showRequests("received", "open");
    requestAnimationFrame(() => {
      summary.current?.focus({ preventScroll: true });
      summary.current?.scrollIntoView({ block: "start" });
    });
  });

  function focusRow(index: number) {
    requestAnimationFrame(() => requestList.current?.children[index]?.querySelector("button")?.focus());
  }

  function target(item: Request) {
    if (item.kind === "dot") return calendar?.target("dot", item.row.id);
    return item.row.canOpenCase ? calendar?.target("duty", item.row.caseId) : undefined;
  }
  function focusDetail() {
    const heading = detailTitle.current;
    heading?.focus({ preventScroll: true });
    heading?.scrollIntoView({ block: "nearest" });
  }
  function select(item: Request, button: HTMLButtonElement) {
    selectionOpener.current = button;
    setSelection({ key: item.key, scope: scopeKey });
    const dateTarget = target(item);
    if (dateTarget) dateTarget.reveal(focusDetail);
    else requestAnimationFrame(focusDetail);
  }
  function closeDetail() {
    setSelection(undefined);
    const button = selectionOpener.current;
    if (button?.isConnected) button.focus();
    else summary.current?.focus();
  }
  function openRequest(item: Request) {
    if (item.kind === "dot") openDotAssignment(item.row.id);
    else window.dispatchEvent(new CustomEvent("workflow-stage-help-open", { detail: item.row.id }));
  }

  return <>
    <details className="calendar-cooperation-inbox" aria-label="협조함" open={open} onToggle={event => {
      setOpen(event.currentTarget.open);
      if (directEntry.current && !event.currentTarget.open) {
        directEntry.current = false;
        const url = new URL(window.location.href);
        url.searchParams.delete("stageInbox");
        history.replaceState(history.state, "", url);
      }
    }}>
      <summary ref={summary}>협조함 {total !== undefined &&
        <span className="calendar-cooperation-count" data-has-pending={total > 0 || undefined}>처리 필요 {total}</span>}</summary>
      {open && <div className="calendar-cooperation-content">
        <p className="calendar-cooperation-purpose">{direction === "received"
          ? "요청에 답변하거나 자료를 제출합니다." : "보낸 요청의 답변과 제출 자료를 확인합니다."}</p>
        <div className="calendar-cooperation-directions" role="group" aria-label="요청 구분">
          {directions.map(side => <button key={side} type="button" aria-pressed={direction === side}
            aria-label={stageHelpDirections[side]} aria-description={counts && `처리 필요 ${counts[side]}건`}
            onClick={() => showRequests(side, state)}>
            {stageHelpDirections[side]}
            {counts && <span className="calendar-cooperation-direction-count" data-has-pending={counts[side] > 0 || undefined}>
              {counts[side]}
            </span>}
          </button>)}
        </div>
        <label className="calendar-cooperation-filter">완료 상태
          <select value={state} onChange={event => showRequests(direction, event.currentTarget.value)}>
            <option value="all">전체</option><option value="attention">처리 필요</option>
            <option value="open">진행 중</option><option value="done">완료</option>
          </select>
        </label>
        {list.length > 0 && <ul key={direction + state} ref={requestList} className="calendar-cooperation-items">{list.slice(0, limit).map(item => {
          const active = item.key === selected?.key;
          const description = target(item) ? (item.kind === "dot" ? "캘린더에서 이 점 업무 표시" : "캘린더에서 연결 업무 표시") : "요청 상세 보기";
          return <li key={item.key} data-inbox-dot={item.kind === "dot" ? item.row.id : undefined}
            data-inbox-stage-help={item.kind === "stage" ? item.row.id : undefined}>
            <button type="button" className="calendar-cooperation-row" aria-label={item.title} aria-description={description} aria-pressed={active}
              aria-controls={active ? detailId : undefined} data-attention={item.attention || undefined}
              data-received-request={item.kind === "stage" && direction === "received" && item.attention || undefined}
              onClick={event => select(item, event.currentTarget)}>
              <strong>{item.title}</strong>
              <span className="calendar-cooperation-meta"><span>{labels[item.kind]}</span><span>{item.person}</span></span>
              <span className="calendar-cooperation-meta">
                <span className="calendar-cooperation-state">{item.state}</span>
                {item.calendarDate && <time dateTime={item.calendarDate}>{item.calendarDate}</time>}
              </span>
            </button>
          </li>;
        })}</ul>}
        {!list.length && counts && <>
          <p role="status">{state === "attention" ? `${stageHelpDirections[direction]} 중 처리할 항목이 없습니다.` : "해당하는 협조 요청이 없습니다."}</p>
          {(state === "all" || state === "attention") && counts[other] > 0 && <button type="button" onClick={() => {
            showRequests(other, "attention");
            focusRow(0);
          }}>
            {`${stageHelpDirections[other]}에서 처리할 항목 ${counts[other]}건 보기`}
          </button>}
        </>}
        {(!dot || !stage) && <p role="status">협조 요청을 불러오는 중입니다.</p>}
        {(dot?.error || stage?.error) && <div className="calendar-cooperation-error" role="alert">
          {dot?.error && <p>점 업무 협조 · {dot.error}</p>}
          {stage?.error && <p>단계 자료 요청 · {stage.error}</p>}
          <button type="button" onClick={refresh}>다시 조회</button>
        </div>}
        {list.length > limit && <button type="button" onClick={() => {
          setLimit(limit + pageSize);
          focusRow(limit);
        }}>요청 더 보기</button>}
        <button type="button" className="calendar-cooperation-popup" onClick={() => setHelpPopupsMuted(popupScope, !muted)}>
          {helpPopupPreferenceLabel(muted)}
        </button>
      </div>}
    </details>
    {selected && calendar?.detailHost && createPortal(
      <section id={detailId} className="calendar-cooperation-detail" aria-label="협조 요청 상세">
        <header>
          <div>
            <p className="calendar-cooperation-kind">{labels[selected.kind]} · {selected.state}</p>
            <h3 tabIndex={-1} ref={detailTitle}>{selected.title}</h3>
            <p className="calendar-cooperation-context">{selected.context}</p>
          </div>
          <button type="button" onClick={closeDetail}>상세 닫기</button>
        </header>
        <dl>
          <div><dt>요청자</dt><dd>{selected.kind === "dot" ? selected.row.requesterName : selected.row.senderName}</dd></div>
          <div><dt>담당자</dt><dd>{selected.kind === "dot" ? selected.row.assigneeName : selected.row.recipientName}</dd></div>
          {selected.kind === "stage" && <div><dt>요청일</dt><dd>{dateLabel.format(new Date(selected.row.requestedAt))}</dd></div>}
          {selected.calendarDate && <div><dt>협조 일정</dt><dd><time dateTime={selected.calendarDate}>{selected.calendarDate}</time></dd></div>}
        </dl>
        {selected.kind === "stage" && selected.row.material && <div className="calendar-cooperation-body"><h4>요청 자료</h4><p>{selected.row.material}</p></div>}
        <div className="calendar-cooperation-body"><h4>요청 내용</h4><p>{selected.row.note || "적힌 요청 내용이 없습니다."}</p></div>
        {selected.row.response && <div className="calendar-cooperation-body"><h4>{selected.kind === "dot" ? "제출 내용" : "답변"}</h4><p>{selected.row.response}</p></div>}
        <footer>
          <button type="button" className="calendar-cooperation-primary" onClick={() => openRequest(selected)}>{selected.action}</button>
          {selected.kind === "dot" && !selected.done && <InboxFollowUp key={selected.key} id={selected.row.id} />}
        </footer>
      </section>, calendar.detailHost)}
  </>;
}
