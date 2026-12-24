import { WorkReceiptMark, WorkResponses } from "./work-response";
import { useWorkReceipts } from "./work-receipts";
import { workingReceipt } from "./receipt-action";
import { useCallback, useContext, useEffect, useId, useImperativeHandle, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { createPortal } from "react-dom";
import { CalendarInboxRows, type CalendarRows } from "./shared-duty-calendar-dot-plans";
import { calendarAccessHeld, calendarDrawerAccessRestored } from "./shared-duty-drawer-events";
import { calendarCooperation, dotDeadlineLabel, dutyDeadline } from "./shared-duty-calendar-signals";
import { DutyDeadlineBadge } from "./duty-late-badge";
import { seoulToday } from "./directory-presentation";
import type { WorkflowDotPlan } from "./staff-workflow-dot-plans-api";
import type { StaffStageHelpApi, StageHelpRequest } from "./staff-workflow-stage-help-api";
import { stageHelpChanged } from "./staff-workflow-help-address";
import { isMaterialHandoff, stageHelpDirections, stageHelpPresentation } from "./staff-workflow-help-presentation";
import { cooperationBuckets, cooperationCompletionLabel, cooperationRows, needsChangeReview, sentDotStatus, type Direction, type Request } from "./calendar-cooperation-model";
import { adjustmentFeed, changeLabel, isTransferOffer, noticeActor, noticeLabel, noticeAction, showTransferOffer } from "./dot-adjustment-notices";
import type { DotAdjustmentNotice } from "./staff-dot-adjustments";
import { WorkflowActionIcon } from "./workflow-action-button";
import { cooperationFilters, useCooperationPreferences } from "./calendar-cooperation-preferences";
import { conversationActivity, cooperationActivity, cooperationMessage } from "./calendar-cooperation-activity";
import { CalendarPanelHelp } from "./calendar-panel-help";
import { dotAssignmentChanged, openDotAssignment } from "./workflow-dot-assignment-events";
import { InboxCalendarContext, InboxFollowUp } from "./workflow-inbox-calendar";
import { dotPlanError, type DotPlanApi } from "./workflow-dot-plan-editor";
import { ReminderControl, useRequestReminders } from "./cooperation-reminder";
import { reminderChanged, type ReminderApi } from "./staff-request-reminders";
import "./cooperation-reminder.css";
import "./calendar-cooperation-inbox.css";

type MailResult<T> = { rows: T[]; error?: string };
const directions = ["received", "sent"] as const;
const labels = { dot: "점 업무 협조", stage: "단계 자료 요청" };
const dateLabel = new Intl.DateTimeFormat("ko-KR", { dateStyle: "medium", timeZone: "Asia/Seoul" });
const pageSize = 4;

export function cooperationPanelExample(item: Request, received: boolean, actorId: string) {
  const direction = stageHelpDirections[received ? "received" : "sent"];
  const action = () => {
    if (item.done) return "이미 처리한 요청입니다. 제목을 누르면 결과를 다시 볼 수 있습니다.";
    if (item.kind === "dot") {
      if (!received && needsChangeReview(item.row)) return "‘변경안 검토’에서 담당자의 제안을 확인하고 답할 수 있습니다. 알림을 확인해도 업무는 계속 진행됩니다.";
      if (received && item.row.canWork) return item.row.response.trim() || item.row.files.length
        ? "이미 제출한 내용이 있어도 점 업무는 진행 중입니다. 맡은 일을 마친 뒤 ‘요청 열기’에서 ‘점 업무 완료’를 누르면 처리가 끝납니다."
        : "이 요청은 점 업무 한 건을 맡은 경우입니다. 자료 제출과 별도로 ‘요청 열기’에서 ‘점 업무 완료’를 누르면 처리가 끝납니다.";
      if (!received && item.attention) return "담당자가 회신한 경우 ‘요청 열기’에서 제출 내용을 확인할 수 있습니다.";
      return "‘요청 열기’에서 협조 일정과 처리 상태를 볼 수 있습니다.";
    }
    const presentation = stageHelpPresentation(item.row, actorId);
    if (item.attention && presentation.actionLabel === "답변 확인") return "‘답변 확인’에서 내용을 검토하고 ‘확인 완료’를 누르면 요청이 끝납니다.";
    if (item.attention && presentation.receivedNeedsAnswer && isMaterialHandoff(item.row)) return "‘자료 보내기’에서 파일을 첨부하고 ‘보내기’를 누르면 됩니다. 점 업무는 기존 담당자가 완료합니다.";
    if (item.attention && presentation.receivedNeedsAnswer) return "‘답변하기’에서 메시지를 입력하고 ‘보내기’를 누르세요. 업무 담당자는 바뀌지 않습니다.";
    if (received && item.row.state === "answered") return "내가 보낸 답변을 요청자가 확인할 차례입니다. 다시 보낼 필요는 없습니다.";
    if (!received && item.row.state === "requested") return "내가 보낸 요청입니다. 답변이 오면 이곳에서 내용을 확인할 수 있습니다.";
    return "제목을 누르면 요청 내용과 처리 상태를 볼 수 있습니다.";
  };
  const dot = item.kind === "dot" ? calendarCooperation(item.row, actorId) : null;
  const when = item.kind === "stage" ? "요청일 " + dateLabel.format(new Date(item.row.requestedAt))
    : item.row.daily ? "매일 반복 · " + item.calendarDate
    : dot?.date ? dot.dateLabel + " " + dateLabel.format(new Date(dot.date)) : "일정 미정";
  return { title: item.title, schedule: [direction, item.kind === "dot" ? "점 업무" : isMaterialHandoff(item.row) ? "자료만 제출" : "자료 요청", when].join(" · "), action: action() };
}

function useMailboxRows<T>(
  scope: string, open: boolean, load: () => Promise<T[]>, version: number, message: (error: unknown) => string, shared?: CalendarRows<T>,
) {
  const followsCalendar = shared?.load === load;
  const [value, setValue] = useState<{ scope: string; load: typeof load; result: MailResult<T> }>();
  // Keep the last personal projection while a click in the mailbox switches
  // the grid to team scope. Never reuse a different loader's response.
  useEffect(() => {
    if (!followsCalendar || shared.loading) return;
    setValue({ scope, load, result: {
      rows: shared.plans, error: shared.error ? message(shared.reason) : undefined,
    } });
  }, [scope, load, followsCalendar, shared?.loading, shared?.plans, shared?.error, shared?.reason, message]);
  useEffect(() => {
    if (!open || followsCalendar) return;
    let active = true;
    void load().then(rows => {
      if (active) setValue({ scope, load, result: { rows } });
    }).catch(error => {
      if (active && !calendarAccessHeld()) setValue({ scope, load, result: { rows: [], error: message(error) } });
    });
    return () => { active = false; };
  }, [scope, open, load, version, message, followsCalendar]);
  if (followsCalendar && !shared.loading) return {
    rows: shared.plans, error: shared.error ? message(shared.reason) : undefined,
  };
  return value?.scope === scope && value.load === load ? value.result : undefined;
}

function stageReadError(error: unknown) {
  return error instanceof Error ? error.message : "단계 자료 요청을 불러오지 못했습니다.";
}

// The list endpoint omits DOT files. Request a single authorized snapshot only
// after a sender selects a row. Neither names nor reply text belong on the rail.
export function useCooperationDotDetail(row: WorkflowDotPlan | undefined, api: DotPlanApi) {
  const [detail, setDetail] = useState<{ row: WorkflowDotPlan; api: DotPlanApi; latest?: WorkflowDotPlan; error?: string }>();
  useEffect(() => {
    if (!row) { setDetail(undefined); return; }
    let active = true;
    void api.get(row.id).then(latest => {
      if (!active) return;
      if (latest.requesterId !== row.requesterId || latest.assigneeId !== row.assigneeId) {
        setDetail({ row, api, error: "담당자가 변경되었습니다. 협조함을 다시 조회해 주세요." });
      } else setDetail({ row, api, latest });
    }).catch(error => { if (active) setDetail({ row, api, error: dotPlanError(error) }); });
    return () => { active = false; };
  }, [row, api]);
  return detail?.api === api && detail.row === row ? detail : undefined;
}

export function RequestComparison({ row }: { row: StageHelpRequest | WorkflowDotPlan }) {
  const stage = "state" in row;
  const pending = stage && row.state === "requested";
  const done = stage ? row.state === "resolved" : row.done;
  const files = pending ? [] : row.files;
  const provided = row.sharedFiles ?? [];
  const response = pending ? "" : row.response.trim();
  return <div className="calendar-cooperation-comparison">
    <div className="calendar-cooperation-body">
      <h4>요청 내용</h4>
      <p>{row.note.trim() || "적힌 요청 내용이 없습니다."}</p>
      {provided.length > 0 && <><strong>요청 원본 파일 {provided.length}개</strong>
        <ul>{provided.map(file => <li key={file.id}>{file.name}</li>)}</ul></>}
    </div>
    <div className="calendar-cooperation-body" data-result="">
      <h4>{stage ? "답변" : "제출 내용"}</h4>
      <p>{response || (files.length ? "파일만 제출했습니다." : done ? "별도로 제출한 내용이나 파일이 없습니다."
        : pending && row.lastRecalledAt ? "제출을 회수해 새 답변을 기다리고 있습니다." : "아직 제출한 내용이나 파일이 없습니다.")}</p>
      {files.length > 0 && <><strong>제출 파일 {files.length}개</strong>
        <ul>{files.map(file => <li key={file.id}>{file.name}</li>)}</ul></>}
    </div>
  </div>;
}

function RequestButton({ item, today, received, kind, stageApi, selected, description, select }: {
  item: Request; today: string; received: boolean; kind: string; stageApi: StaffStageHelpApi;
  selected?: string; description: string; select: (button: HTMLButtonElement) => void;
}) {
  const button = useRef<HTMLButtonElement>(null);
  const row = item.kind === "stage" && item.row.canPostMessage !== undefined ? item.row : undefined;
  const receipts = useWorkReceipts();
  const working = received && !item.done && !!workingReceipt(receipts,item.kind,item.row.id,
    item.kind === "dot" ? item.row.occurrenceOn ?? null : null);
  const [history, setHistory] = useState<{
    row: StageHelpRequest; api: StaffStageHelpApi; marks: ReturnType<typeof conversationActivity>;
  }>();
  // The thread API filters out protected file notes. Only load nearby rows and
  // keep counts, never the message contents. Resolved conversations count too.
  useEffect(() => {
    if (!row || !button.current) return;
    let active = true;
    function load(request: StageHelpRequest) {
      void stageApi.messages(request).then(messages => {
        if (active) setHistory({ row: request, api: stageApi, marks: conversationActivity(messages) });
      }).catch(() => {
        if (active) setHistory({ row: request, api: stageApi, marks: [{ icon: "⚠️", label: "대화 조회 실패" }] });
      });
    }
    const observer = typeof IntersectionObserver === "undefined" ? null : new IntersectionObserver(entries => {
      if (!active || !entries.some(entry => entry.isIntersecting)) return;
      observer?.disconnect();
      load(row);
    }, { rootMargin: "120px" });
    if (observer) observer.observe(button.current);
    else load(row);
    return () => { active = false; observer?.disconnect(); };
  }, [row, stageApi]);
  const activities = cooperationActivity(item.row, received);
  if (history?.api === stageApi && history.row === row) activities.push(...history.marks);
  const statusIcon = item.done ? "✅" : item.attention ? "📌" : "⏳";
  const change = item.kind === "dot" ? item.row.adjustment : undefined;
  const stamp = change?.kind === "transfer" && change.status === "approved" && received && item.kind === "dot" &&
    item.row.assigneeId === change.candidateId ? "이전 담당 " + change.senderName
    : change && (received || change.status !== "pending" && change.status !== "offered") ? changeLabel(change) : "";
  const status = item.kind === "dot" && !received && needsChangeReview(item.row) ? item.state
    : item.kind === "stage" && item.attention ? item.action
    : item.kind === "dot" && !received && item.attention ? "제출 내용 확인" : item.state;
  const shortKind = item.kind === "dot" ? "점 업무 배정" : isMaterialHandoff(item.row) ? "자료만 제출" : "자료 요청";
  const due = item.dueOn;
  const state = dutyDeadline(due, today, item.done);
  const countdown = state.deadline === "overdue" && state.daysLeft ? -state.daysLeft + "일 경과" : dotDeadlineLabel(state);
  const daily = item.kind === "dot" && item.row.daily ? item.calendarDate : undefined;
  const completed = item.completedAt === undefined ? undefined : cooperationCompletionLabel(item.completedAt, today);
  const schedule = daily ? "매일 반복 · " + daily : due ? "마감 " + due : "마감 미정";
  return <button ref={button} type="button" className="calendar-cooperation-row"
    data-receipt-working={working || undefined}
    aria-label={daily ? item.title + " · " + daily : item.title} aria-pressed={!!selected}
    data-reminded={!!item.reminder?.remindedAt || undefined}
    aria-description={[item.reminder?.remindedAt && "재요청", kind, status, stamp, completed, item.person, schedule, countdown, ...activities.map(mark => mark.label), description].filter(Boolean).join(" · ")}
    aria-controls={selected} data-attention={item.attention || undefined} data-done={item.done || undefined}
    data-received-request={item.kind === "stage" && received && item.attention || undefined}
    onClick={event => select(event.currentTarget)}>
    {item.reminder?.remindedAt && <span className="coop-reminder-label">{received ? "재요청 · 우선 처리" : "재요청 보냄"}</span>}
    <strong>{item.title}</strong>
    <span className="calendar-cooperation-meta">
      <span>{shortKind} · {item.person}</span>
      {daily ? <time dateTime={daily} title={schedule}>매일 · {daily}</time>
        : !item.done && (due ? <time dateTime={due} title={schedule}>마감 {due.slice(5).replace("-", ".")}</time> : <span>{schedule}</span>)}
      <DutyDeadlineBadge state={state} />
    </span>
    <span className="calendar-cooperation-marks">
      {!item.done && <WorkReceiptMark kind={item.kind} id={item.row.id} date={item.kind==="dot"?item.row.occurrenceOn:null}/>}
      {stamp && <span className="coop-change-mark">{stamp}</span>}
      <span className="calendar-cooperation-state"><span aria-hidden="true">{statusIcon}</span>{status}</span>
      {item.done && (item.completedAt !== undefined
        ? <time dateTime={new Date(item.completedAt).toISOString()}>{completed}</time>
        : <small>완료 시각 미기록</small>)}
      {activities.map(({ icon, label }) => <span key={label}><span aria-hidden="true">{icon}</span>{label}</span>)}
    </span>
  </button>;
}

function ChangeNotice({notice,api}:{notice:DotAdjustmentNotice;api:DotPlanApi}) {
  const [state,setState]=useState<"idle"|"busy"|"error">("idle");
  const text=<><strong>{noticeLabel(notice)}</strong><span>{notice.title}</span>
    {noticeActor(notice) && <small>{noticeActor(notice)}</small>}
    {notice.status==="offered" && <WorkReceiptMark kind="offer" id={notice.id} recipient={notice.candidateId}/>}</>;
  if (isTransferOffer(notice)) return <li>
    <button type="button" className="coop-transfer-offer" onClick={()=>showTransferOffer(notice)}>
      {text}<b>{noticeAction(notice)} ›</b>
    </button>
  </li>;
  return <li>
    {notice.canOpen ? <button type="button" onClick={()=>openDotAssignment(notice.planId)}>
      {text}<b>{noticeAction(notice)} ›</b>
    </button> : <div>{text}</div>}
    {notice.status==="refused" && notice.declineReason && <details>
      <summary>거절 사유 보기</summary><p>{notice.declineReason}</p>
    </details>}
    {notice.status!=="refused" && notice.role==="sender" && notice.message.trim() && <details>
      <summary>검토 답변 보기</summary><p>{notice.message}</p>
    </details>}
    <button type="button" disabled={state==="busy"} aria-label={"변경 알림 확인 · "+notice.title}
      onClick={async()=>{
        setState("busy");
        try {
          await api.dismissAdjustment(notice);
          window.dispatchEvent(new Event(dotAssignmentChanged));
          setState("idle");
        } catch { setState("error"); }
      }}>알림 확인</button>
    {state==="error" && <small role="alert">저장하지 못했습니다. 다시 확인해 주세요.</small>}
  </li>;
}

function StageAlertReceipt({ row, api }: { row: StageHelpRequest; api: StaffStageHelpApi }) {
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState(false);
  if (!row.alertAt) return null;
  async function acknowledge() {
    setSaving(true);
    setError(false);
    try {
      await api.acknowledge(row);
      window.dispatchEvent(new Event(stageHelpChanged));
    } catch { setError(true); }
    finally { setSaving(false); }
  }
  return <>
    <button type="button" disabled={saving || !row.unread} onClick={acknowledge}>
      <svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true" stroke="currentColor" strokeWidth="1.7" fill="none">
        <path d="M18 8a6 6 0 0 0-12 0v5l-2 4h16l-2-4V8ZM10 21h4M12 2v1" />
      </svg> {saving ? "확인 중" : row.unread ? "알림 확인" : "확인함"}
    </button>
    {error && <p role="alert">알림 확인을 저장하지 못했습니다. 다시 눌러 주세요.</p>}
  </>;
}

export function CalendarCooperationInbox({ dotApi, stageApi, actorId, projectId, reminderApi }: {
  reminderApi: ReminderApi;
  dotApi: DotPlanApi;
  stageApi: StaffStageHelpApi;
  actorId: string;
  projectId: string;
}) {
  const calendar = useContext(InboxCalendarContext);
  const directEntry = useRef(new URLSearchParams(window.location.search).get("stageInbox") === "1");
  const summary = useRef<HTMLElement>(null);
  const [open, setOpen] = useState(true);
  const [direction, setDirection] = useState<Direction>(() => directEntry.current &&
    new URLSearchParams(window.location.search).get("stageDirection") === "sent" ? "sent" : "received");
  const { filter: state, setFilter, clearTemporary } = useCooperationPreferences(projectId, actorId);
  const [filtersOpen, setFiltersOpen] = useState(false);
  const filterButton = useRef<HTMLButtonElement>(null);
  const filterId = useId();
  const [limit, setLimit] = useState(pageSize);
  const [version, setVersion] = useState(0);
  const [selection, setSelection] = useState<{ key: string; scope: string; preview?: string }>();
  const selectionOpener = useRef<HTMLButtonElement | null>(null);
  const requestList = useRef<HTMLUListElement>(null);
  const detailTitle = useRef<HTMLHeadingElement>(null);
  const detailId = useId();
  const scopeKey = projectId + ":" + actorId;
  const notices=useSyncExternalStore(adjustmentFeed.subscribe,()=>adjustmentFeed.read(scopeKey));
  const loadRows = open || selection?.scope === scopeKey;
  const reminders = useRequestReminders(reminderApi, loadRows, version);
  const rows = useContext(CalendarInboxRows);
  const dot = useMailboxRows(scopeKey, loadRows, dotApi.mine, version, dotPlanError, rows?.dot);
  const stage = useMailboxRows(scopeKey, loadRows, stageApi.inbox, version, stageReadError, rows?.stage);
  const refresh = useCallback(() => setVersion(value => value + 1), []);
  // A quick look at completed or sent requests should not change the next
  // visit's default. Explicit preferences in sidebar settings still apply.
  useEffect(() => clearTemporary, [clearTemporary]);
  useEffect(() => {
    if (!directEntry.current) return;
    setFilter("all", true);
    summary.current?.focus();
    summary.current?.scrollIntoView({ block: "nearest" });
  }, [setFilter]);
  useEffect(() => {
    if (!loadRows) return;
    let resume: number | undefined;
    const onVisible = () => {
      window.clearTimeout(resume);
      if (!document.hidden) resume = window.setTimeout(() => { if (!calendarAccessHeld()) refresh(); }, 32);
    };
    window.addEventListener(calendarDrawerAccessRestored, onVisible);
    window.addEventListener(reminderChanged, refresh);
    window.addEventListener(dotAssignmentChanged, refresh);
    window.addEventListener(stageHelpChanged, refresh);
    window.addEventListener("focus", onVisible);
    document.addEventListener("visibilitychange", onVisible);
    const timer = window.setInterval(onVisible, 60000);
    return () => {
      window.clearTimeout(resume);
      window.removeEventListener(calendarDrawerAccessRestored, onVisible);
      window.removeEventListener(reminderChanged, refresh);
      window.removeEventListener(dotAssignmentChanged, refresh);
      window.removeEventListener(stageHelpChanged, refresh);
      window.removeEventListener("focus", onVisible);
      document.removeEventListener("visibilitychange", onVisible);
      window.clearInterval(timer);
    };
  }, [loadRows, refresh]);

  function requestKind(item: Request) {
    if (item.kind === "stage" && isMaterialHandoff(item.row)) return "자료만 제출";
    return item.kind === "dot" && item.row.assigneeId === actorId ? "점 업무 배정" : labels[item.kind];
  }

  const today = seoulToday();
  const byDirection = useMemo(() => {
    const requests = (side: Direction) =>
      cooperationBuckets(cooperationRows(side, actorId, dot?.rows ?? [], stage?.rows ?? [], reminders.rows, today));
    return { received: requests("received"), sent: requests("sent") };
  }, [actorId, dot?.rows, stage?.rows, reminders.rows, today]);
  const complete = dot && stage && !dot.error && !stage.error;
  const offers = notices.filter(isTransferOffer);
  const responses = offers.filter(o=>o.canRespond).length;
  const total = complete ? byDirection.received.attention.length + byDirection.sent.attention.length + responses : undefined;
  const other = direction === "received" ? "sent" : "received";
  const otherAttention = byDirection[other].attention.length + (other === "received" ? responses : 0);
  const buckets = byDirection[direction];
  const list = buckets[state];
  const quickFilters = [direction === "received" ? "attention" : "open", "done", "all"] as const;
  const activeFilter = state === "attention" ? "처리할" : cooperationFilters[state];
  const countFor = (filter: typeof state) => buckets[filter].length + (direction !== "received" || filter === "done"
    ? 0 : filter === "attention" ? responses : offers.length);
  const filterDescription = activeFilter + (complete ? " " + countFor(state) + "건" : "");
  const waiting = countFor("open") - countFor("attention");
  const selected = selection?.scope === scopeKey ? list.find(item => item.key === selection.key) : undefined;
  const sentDot = direction === "sent" && selected?.kind === "dot" ? selected.row : undefined;
  const dotDetail = useCooperationDotDetail(sentDot, dotApi);
  const shown = list.slice(0, limit);
  // The same plan remains a single actionable row. Changes outside the visible
  // direction, including transfers no longer accessible, are notices only.
  const otherNotices = [
    ...(direction === "received" && state !== "done" ? offers.filter(o=>state !== "attention" || o.canRespond) : []),
    ...notices.filter(notice=>!isTransferOffer(notice) && !shown.some(item=>item.kind==="dot" &&
      item.row.id===notice.planId && item.row.adjustment?.id===notice.id && item.row.adjustment.status===notice.status)),
  ];
  const example = selected ?? shown.find(item => item.attention) ?? shown[0];
  const hint = !open ? "협조함을 펼쳐 ‘받은 요청’과 ‘보낸 요청’을 확인하세요."
    : dot?.error || stage?.error ? "요청을 불러오지 못했습니다. 협조함에서 ‘다시 조회’를 누르세요."
    : !complete ? "현재 협조 요청을 확인하고 있습니다."
    : "현재 목록에 요청이 없습니다. 요청 필터에서 ‘전체’를 선택하면 대기 중이거나 완료한 요청도 볼 수 있습니다.";
  const clearPreview = useRef(calendar?.clearPreview);
  clearPreview.current = calendar?.clearPreview;
  useEffect(() => () => clearPreview.current?.(), []);
  useEffect(() => {
    setLimit(pageSize);
    setSelection(undefined);
    clearPreview.current?.();
  }, [direction, state, scopeKey]);
  useEffect(() => {
    if (!selection) return;
    if (!open || !selected) {
      setSelection(undefined);
      clearPreview.current?.();
    } else if (selection.preview && selection.preview !== previewSnapshot(selected)) {
      // Discard stale text after recall, permission changes or a revised request.
      setSelection({ key: selection.key, scope: selection.scope });
      clearPreview.current?.();
    }
  }, [open, selection, selected]);

  function showRequests(side: Direction, filter = state) {
    if (filter !== state) setFilter(filter, true);
    setDirection(side);
    setFiltersOpen(false);
  }

  function chooseFilter(filter: typeof state) {
    showRequests(direction, filter);
    filterButton.current?.focus();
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
    if (index === 0 && direction === "sent" && responses > 0) {
      requestAnimationFrame(() => summary.current?.closest("details")?.querySelector<HTMLButtonElement>(".coop-transfer-offer")?.focus());
      return;
    }
    requestAnimationFrame(() => requestList.current?.children[index]?.querySelector("button")?.focus());
  }

  function target(item: Request) {
    if (item.kind === "dot") return calendar?.target("dot", item.row.id);
    return item.row.canOpenCase ? calendar?.target("duty", item.row.caseId) : undefined;
  }
  function previewMessage(item: Request) {
    if (item.kind === "dot" && (item.row.adjustment?.status === "pending" || item.row.adjustment?.status === "offered"))
      return changeLabel(item.row.adjustment);
    if (direction === "sent" && item.kind === "stage" && item.row.state === "requested") return item.state;
    return cooperationMessage(item.row, direction === "received", item.state);
  }
  function previewSnapshot(item: Request) {
    return JSON.stringify([item.title, item.person, item.action, item.calendarDate,
      item.kind === "stage" && item.row.canOpenCase, previewMessage(item)]);
  }
  function focusDetail() {
    const heading = detailTitle.current;
    heading?.focus({ preventScroll: true });
    heading?.scrollIntoView({ block: "nearest" });
  }
  function select(item: Request, button: HTMLButtonElement) {
    selectionOpener.current = button;
    const dateTarget = target(item);
    setSelection({ key: item.key, scope: scopeKey, preview: dateTarget && previewSnapshot(item) });
    if (dateTarget) dateTarget.reveal(focusDetail, {
      key: item.key, title: item.title, person: item.person, action: item.action,
      message: previewMessage(item),
      open: () => openRequest(item),
    });
    else {
      calendar?.clearPreview?.();
      requestAnimationFrame(focusDetail);
    }
  }
  function closeDetail() {
    calendar?.clearPreview?.();
    setSelection(undefined);
    const button = selectionOpener.current;
    if (button?.isConnected) button.focus();
    else summary.current?.focus();
  }
  function openRequest(item: Request) {
    calendar?.clearPreview?.();
    if (item.kind === "dot") openDotAssignment(item.row.id);
    else window.dispatchEvent(new CustomEvent("workflow-stage-help-open", { detail: item.row.id }));
  }

  return <>
    <details className="calendar-cooperation-inbox" aria-label="협조함" open={open} onToggle={event => {
      setOpen(event.currentTarget.open);
      if (!event.currentTarget.open) setFiltersOpen(false);
      if (directEntry.current && !event.currentTarget.open) {
        directEntry.current = false;
        const url = new URL(window.location.href);
        url.searchParams.delete("stageInbox");
        url.searchParams.delete("stageDirection");
        history.replaceState(history.state, "", url);
      }
    }}>
      <summary ref={summary}>협조함 {total !== undefined &&
        <span className="calendar-cooperation-count" title={`받은 요청과 보낸 요청 중 내 처리가 필요한 총 ${total}건`} data-has-pending={total > 0 || undefined}>
          처리 필요 {total}
        </span>}</summary>
      {open && <>
        <div className="calendar-cooperation-directions" role="group" aria-label="요청 구분">
          {directions.map(side => <button key={side} type="button" aria-pressed={direction === side}
            aria-label={stageHelpDirections[side]} aria-description={complete ? (side==="sent"
              ? `진행 중 ${byDirection.sent.open.length}건 · 확인 필요 ${byDirection.sent.attention.length}건`
              : `처리 필요 ${byDirection.received.attention.length + responses}건`) : undefined}
            onClick={() => showRequests(side, side === direction ? state : side === "sent" ? "open" : "attention")}>
            {stageHelpDirections[side]}
          </button>)}
          <button type="button" ref={filterButton} aria-expanded={filtersOpen} aria-controls={filterId}
            aria-label={stageHelpDirections[direction] + " 필터"} aria-description={filterDescription}
            title="요청 필터 · 완료 이력 및 전체 보기" data-filtered={state !== quickFilters[0] || undefined}
            onClick={() => setFiltersOpen(value => !value)}
            onKeyDown={event => { if (event.key === "Escape" && filtersOpen) { event.stopPropagation(); setFiltersOpen(false); } }}>
            <WorkflowActionIcon icon="filter" />
          </button>
        </div>
        <div className="calendar-cooperation-content">
        {otherNotices.length>0 && <ul className="coop-change-notices" aria-label="새 협조 변경 알림">
          {otherNotices.map(notice=><ChangeNotice key={notice.id+notice.status} notice={notice} api={dotApi}/>)}
        </ul>}
        <div className="calendar-cooperation-quick" role="group" aria-label={stageHelpDirections[direction] + " 빠른 보기"}
          id={filterId} hidden={!filtersOpen} onKeyDown={event => {
            if (event.key === "Escape") { event.stopPropagation(); setFiltersOpen(false); filterButton.current?.focus(); }
          }}>
          {quickFilters.map(filter => {
            const label = filter === "attention" ? "처리할" : cooperationFilters[filter];
            const count = complete ? countFor(filter) + "건" : undefined;
            return <button key={filter} type="button" aria-pressed={state === filter}
              onClick={() => chooseFilter(filter)}>
              {label} <b>{count ?? "—"}</b>
            </button>;
          })}
        </div>
        {complete && <span className="visually-hidden" role="status">
          {state === "attention" ? "처리할" : cooperationFilters[state]} {stageHelpDirections[direction]} {countFor(state)}건
        </span>}
        {reminders.failed && <p role="alert">재요청 상태를 확인할 수 없습니다. <button type="button" onClick={reminders.refresh}>다시 조회</button></p>}
        {!filtersOpen && state !== quickFilters[0] &&
          <button type="button" className="calendar-cooperation-applied" onClick={() => chooseFilter(quickFilters[0])}
            aria-label={filterDescription + " 필터 해제"} title="기본 목록으로 돌아가기">
            {quickFilters.some(filter => filter === state) ? filterDescription : cooperationFilters[state] + "만 표시"}
            <WorkflowActionIcon icon="close" />
          </button>}
        {complete && waiting > 0 && direction === "received" && (filtersOpen || state === "all") &&
          <p className="calendar-cooperation-waiting">전체에 대기·열람 {waiting}건 포함</p>}
        {list.length > 0 && <ul key={direction + state} ref={requestList} className="calendar-cooperation-items">{shown.map(item => {
          const active = item.key === selected?.key;
          const description = target(item) ? (item.kind === "dot" ? "캘린더에서 이 점 업무 표시" : "캘린더에서 연결 업무 표시") : "요청 상세 보기";
          return <li key={item.key} data-inbox-dot={item.kind === "dot" ? item.row.id : undefined}
            data-inbox-stage-help={item.kind === "stage" ? item.row.id : undefined}>
            <RequestButton item={item} today={today} received={direction === "received"} stageApi={stageApi} kind={requestKind(item)}
              description={item.kind==="dot" && needsChangeReview(item.row) ? "변경안 검토" : description}
              selected={active ? detailId : undefined} select={button => item.kind==="dot" && needsChangeReview(item.row)
                ? openRequest(item) : select(item, button)} />
          </li>;
        })}</ul>}
        {!countFor(state) && complete && <>
          <p role="status">{state === "attention" ? `${stageHelpDirections[direction]} 중 처리할 항목이 없습니다.` : "해당하는 협조 요청이 없습니다."}</p>
          {(state === "all" || state === "attention") && otherAttention > 0 && <button type="button" onClick={() => {
            showRequests(other, "attention");
            focusRow(0);
          }}>
            {`${stageHelpDirections[other]}에서 처리할 항목 ${otherAttention}건 보기`}
          </button>}
        </>}
        {(!dot || !stage) && <p role="status">협조 요청을 불러오는 중입니다.</p>}
        {(dot?.error || stage?.error) && <div className="calendar-cooperation-error" role="alert">
          {dot?.error && <p>점 업무 협조 · {dot.error}</p>}
          {stage?.error && <p>단계 자료 요청 · {stage.error}</p>}
          <button type="button" onClick={() => {
            if (dot?.error && rows?.dot.load === dotApi.mine) rows.dot.retry();
            if (stage?.error && rows?.stage.load === stageApi.inbox) rows.stage.retry();
            refresh();
          }}>다시 조회</button>
        </div>}
        {list.length > limit && <button type="button" onClick={() => {
          setLimit(limit + pageSize);
          focusRow(limit);
        }}>요청 더 보기</button>}
        </div>
      </>}
    </details>
    <CalendarPanelHelp panel="cooperation" example={open && example
      ? cooperationPanelExample(example, direction === "received", actorId) : { action: hint }} />
    {selected && calendar?.detailHost && createPortal(
      <section id={detailId} className="calendar-cooperation-detail" aria-label="협조 요청 상세">
        <header>
          <div>
            <p className="calendar-cooperation-kind">{requestKind(selected)} · {dotDetail?.latest ? sentDotStatus(dotDetail.latest) : selected.state}</p>
            <h3 tabIndex={-1} ref={detailTitle}>{selected.title}</h3>
            <p className="calendar-cooperation-context">{selected.context}</p>
            {selected.kind === "stage" && <StageAlertReceipt key={selected.key + selected.row.alertAt} row={selected.row} api={stageApi} />}
          </div>
          <button type="button" onClick={closeDetail}>상세 닫기</button>
        </header>
        <dl>
          <div><dt>{selected.kind === "dot" ? "대표 담당" : "요청자"}</dt><dd>{selected.kind === "dot" ? selected.row.requesterName : selected.row.senderName}</dd></div>
          <div><dt>담당자</dt><dd>{selected.kind === "dot" ? selected.row.assigneeName : selected.row.recipientName}</dd></div>
          {selected.kind === "stage" && <div><dt>요청일</dt><dd>{dateLabel.format(new Date(selected.row.requestedAt))}</dd></div>}
          {selected.kind === "stage" && selected.row.answeredAt && selected.row.state !== "requested" &&
            <div><dt>답변일</dt><dd>{dateLabel.format(new Date(selected.row.answeredAt))}</dd></div>}
          {selected.kind === "stage" && selected.done && selected.row.resolvedAt && <div><dt>확인 완료</dt>
            <dd>{selected.row.resolverName} {dateLabel.format(new Date(selected.row.resolvedAt))}</dd></div>}
          {selected.kind === "dot" && selected.row.done && selected.row.completedAt && <div><dt>완료 시각</dt>
            <dd>{new Date(selected.row.completedAt).toLocaleString("ko-KR",{timeZone:"Asia/Seoul"})}</dd></div>}
          {selected.calendarDate && <div><dt>{selected.kind === "dot" && selected.row.daily ? "매일 반복 · 처리일" : selected.dueOn ? "협조 마감" : "협조 일정"}</dt><dd><time dateTime={selected.calendarDate}>{selected.calendarDate}</time>{" "}
            <DutyDeadlineBadge state={dutyDeadline(selected.dueOn, today, selected.done)} /></dd></div>}
        </dl>
        <WorkResponses compact kind={selected.kind} id={selected.row.id} date={selected.kind==="dot"?selected.row.occurrenceOn:null}/>
        {selected.reminder && <ReminderControl key={selected.key + selected.reminder.remindedAt} api={reminderApi} row={selected.reminder}/>}
        {selected.kind === "stage" && selected.row.senderId === actorId && !!selected.row.completions?.length &&
          <div className="calendar-cooperation-body"><h4>완료한 업무</h4>
            {selected.row.completions.map((work, index) => <p key={index}>
              {work.kind === "dot" ? "점 업무" : work.kind === "band" ? "띠 업무" : "단계"} · {work.title}
              {work.occurrenceOn && " · " + work.occurrenceOn + " 회차"} · {dateLabel.format(new Date(work.completedAt))}
            </p>)}
          </div>}
        {selected.kind === "stage" && selected.row.material && <div className="calendar-cooperation-body"><h4>요청 자료</h4><p>{selected.row.material}</p></div>}
        {direction === "received" ? <>
          <div className="calendar-cooperation-body"><h4>요청 내용</h4><p>{selected.row.note || "적힌 요청 내용이 없습니다."}</p></div>
          {selected.row.response && <div className="calendar-cooperation-body"><h4>{selected.kind === "dot" ? "제출 내용" : "답변"}</h4><p>{selected.row.response}</p></div>}
        </> : sentDot && !dotDetail?.latest ? dotDetail?.error
          ? <div role="alert">{dotDetail.error} <button type="button" onClick={refresh}>다시 조회</button></div>
          : <p role="status">제출 내용과 파일을 확인하고 있습니다.</p>
          : <RequestComparison row={dotDetail?.latest ?? selected.row} />}
        <footer>
          <button type="button" className="calendar-cooperation-primary" onClick={() => openRequest(selected)}>{selected.action}</button>
          {direction === "sent" && (dotDetail?.latest?.files.length || selected.kind === "stage" && selected.row.state !== "requested" && selected.row.files.length > 0)
            ? <small>열어서 제출 파일을 내려받을 수 있습니다.</small> : null}
          {selected.kind === "dot" && !selected.done && <InboxFollowUp key={selected.key} id={selected.row.id} />}
        </footer>
      </section>, calendar.detailHost)}
  </>;
}
