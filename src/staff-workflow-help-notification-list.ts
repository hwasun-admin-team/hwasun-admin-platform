import { adminIcon } from "./administration-shell";
import { createDutySearch } from "./shared-duty-search";
import { stageHelpCaseHref, stageHelpHref, stageHelpTargetLabel } from "./staff-workflow-help-address";
import { isMaterialHandoff, stageHelpActivity, stageHelpDirections, stageHelpNeedsAction, stageHelpParticipants, stageHelpPresentation } from "./staff-workflow-help-presentation";
import type { StageHelpRequest } from "./staff-workflow-stage-help-api";
import { resultHref, resultLabel, resultPerson, type StaffResult } from "./staff-result-notifications";
import type { StaffReminder } from "./staff-request-reminders";
import { dotAssignmentHref } from "./workflow-dot-assignment-events";
import { isTransferOffer, noticeAction, offerSchedule, showTransferOffer } from "./dot-adjustment-notices";
import "./staff-workflow-help-notification-list.css";

export type StaffNotice = StageHelpRequest | StaffResult;
type ViewState = {
  phase: "loading" | "ready" | "error" | "denied";
  rows: readonly StaffNotice[];
  reminders?: readonly StaffReminder[];
  warning?: string;
  actorId: string;
  refreshing: boolean;
};

const statusLabels = { attention: "처리 필요", ongoing: "진행 중", resolved: "확인 완료", all: "전체" } as const;
const directions = { all: "전체 요청", received: stageHelpDirections.received, sent: stageHelpDirections.sent } as const;
const orderLabels = { attention: "처리할 알림 먼저", newest: "최근 변경순", oldest: "오래된 변경순" } as const;
const defaults = { status: "attention", direction: "received", order: "attention", query: "" } as const;
const primaryDirections = ["received", "sent"] as const;
const completionLabels = { dot: "점 업무 완료", step: "단계 완료", band: "띠 업무 완료" } as const;
const labels = Object.entries(statusLabels) as [keyof typeof statusLabels, string][];
const date = new Intl.DateTimeFormat("ko-KR", { timeZone: "Asia/Seoul", dateStyle: "medium", timeStyle: "short" });
const historyDate = new Intl.DateTimeFormat("ko-KR", { timeZone: "Asia/Seoul", dateStyle: "medium" });

export { stageHelpNeedsAction } from "./staff-workflow-help-presentation";

function element<K extends keyof HTMLElementTagNameMap>(tag: K, modifier: string, text?: string): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  node.className = `stage-notification-${modifier}`;
  if (text !== undefined) node.textContent = text;
  return node;
}

function button(modifier: string, label: string) {
  const node = element("button", modifier, label);
  node.type = "button";
  return node;
}

function field(label: string, control: HTMLInputElement | HTMLSelectElement) {
  const node = element("label", "field");
  const name = element("span", "field-label", label);
  node.append(name, control);
  return node;
}

function select(options: Readonly<Record<string, string>>) {
  const control = element("select", "select");
  Object.entries(options).forEach(([value, label]) => control.append(new Option(label, value)));
  return control;
}

function affixFocus(node: HTMLElement, key: string) {
  node.dataset.stageNotificationFocus = key;
}

type ReceiptState = "pending" | "error";
type Acknowledge = (row: StaffNotice) => Promise<void>;
const activityAt = (row: StaffNotice) => "source" in row ? Date.parse(row.occurredAt) : stageHelpActivity(row);
const noticeId = (row: StaffNotice) => ("source" in row ? row.source : "stage") + ":" + row.id;
export const receiptKey = (row: StaffNotice) => noticeId(row) + ":" +
  ("source" in row ? row.occurredAt : row.alertAt ?? stageHelpActivity(row));
export const isReceivedNotice = (row: StaffNotice, actorId: string) => "source" in row
  ? row.source === "adjustment" && row.change.role !== "reviewer"
  : row.recipientId === actorId;

function notificationActivity(row: StaffNotice, time: HTMLTimeElement, receipt: ReceiptState | undefined, acknowledge: Acknowledge) {
  const activity = element("div", "activity");
  activity.append(time);
  if ("source" in row && row.source === "adjustment" && isTransferOffer(row.change)) return activity;
  // Older inboxes expose the workflow state only, with no separate read receipt.
  const alertAt = "source" in row ? row.occurredAt : row.alertAt;
  if (row.unread === undefined || (!row.unread && !alertAt)) return activity;
  const pending = row.unread && receipt === "pending";
  const mark = button("acknowledge", pending ? "확인 중" : row.unread ? "알림 확인" : "알림 읽음");
  mark.insertAdjacentHTML("afterbegin", adminIcon("bell"));
  mark.setAttribute("aria-label", "알림 확인 · " + ("source" in row ? row.target || row.title : row.caseTitle));
  mark.title = !alertAt ? "현재 확인할 알림이 없습니다." : !row.unread ? "알림만 읽었습니다. 업무 처리 상태는 바뀌지 않습니다."
    : pending ? "알림 확인 중" : "알림만 읽음으로 표시합니다. 요청과 답변 상태는 유지됩니다.";
  mark.setAttribute("aria-description", mark.title);
  mark.disabled = !row.unread;
  if (pending) {
    mark.setAttribute("aria-busy", "true");
    mark.setAttribute("aria-disabled", "true");
  }
  affixFocus(mark, noticeId(row) + ":acknowledge");
  if (row.unread && !pending) mark.onclick = () => void acknowledge(row);
  activity.append(mark);
  if (row.unread && receipt === "error") {
    const error = element("p", "receipt-error", "알림 확인을 저장하지 못했습니다. 다시 눌러 주세요.");
    error.setAttribute("role", "alert");
    activity.append(error);
  }
  return activity;
}

function completedWork(entries: NonNullable<StageHelpRequest["completions"]>, person: string) {
  const list = element("ul", "completions");
  list.setAttribute("aria-label", "완료한 업무");
  for (const entry of [...entries].sort((a, b) => Date.parse(b.completedAt) - Date.parse(a.completedAt))) {
    const item = element("li", "completion");
    item.dataset.kind = entry.kind;
    const name = element("span", "completion-title", entry.title);
    if (entry.occurrenceOn) name.append(element("span", "occurrence", entry.occurrenceOn + " 회차"));
    name.append(element("span", "completion-person", "완료자 " + person));
    const stamp = element("time", "completion-time", date.format(new Date(entry.completedAt)));
    stamp.dateTime = entry.completedAt;
    item.append(element("strong", "completion-label", completionLabels[entry.kind]), name, stamp);
    list.append(item);
  }
  return list;
}

function excerpt(label: string, text: string, key: string, expanded: Set<string>) {
  const section = element("section", "excerpt");
  section.setAttribute("aria-label", label);
  section.append(element("p", "excerpt-label", label));
  const characters = Array.from(text);
  const partial = characters.length > 68 || text.split("\n").length > 2;
  const preview = partial ? Array.from(text.split("\n").slice(0, 2).join("\n")).slice(0, 68).join("").trimEnd() + "…" : text;
  section.append(element("p", "body", preview));
  if (partial) {
    const details = element("details", "expand");
    details.open = expanded.has(key);
    const labelFor = () => label + (details.open ? " 접기" : " 펼치기");
    const summary = element("summary", "expand-label", labelFor());
    affixFocus(summary, key);
    details.append(summary, element("p", "body", text));
    details.ontoggle = () => {
      if (!details.isConnected) return;
      if (details.open) expanded.add(key);
      else expanded.delete(key);
      summary.textContent = labelFor();
    };
    section.append(details);
  }
  return section;
}

// Acknowledging the bell does not accept a transfer or approve a proposed change.
function needsReview(row: StaffResult) {
  return row.source === "adjustment" && (isTransferOffer(row.change) ||
    (row.change.status === "pending" && row.change.canReview));
}

function resultCard(row: StaffResult, expanded: Set<string>, grouped: boolean,
  receipt: ReceiptState | undefined, acknowledge: Acknowledge) {
  const item = element("li", "item");
  const article = element("article", "card");
  const change = row.source === "adjustment" ? row.change : undefined;
  article.dataset.direction = change && change.role !== "reviewer" ? "received" : "sent";
  article.dataset.result = row.source;
  article.dataset.unread = String(row.unread);
  if (row.unread || needsReview(row)) article.dataset.attention = "true";
  const header = element("header", "card-header");
  const badges = element("div", "badges");
  const status = element("span", "badge", resultLabel(row));
  status.dataset.state = change?.status === "pending" || change?.status === "offered" ? "requested" :
    row.kind === "completion" || change?.status === "approved" ? "resolved" : "answered";
  badges.append(status);
  if (resultPerson(row)) badges.append(element("span", "direction", resultPerson(row)));
  if (row.fileCount !== undefined) badges.append(element("span", "files", row.fileCount ? "제출 자료 " + row.fileCount + "개" : "제출 자료 없음"));
  const time = element("time", "time", date.format(new Date(row.occurredAt)));
  time.dateTime = row.occurredAt;
  header.append(badges, notificationActivity(row, time, receipt, acknowledge));
  const identity = element("div", "identity");
  const primary = row.source === "dot" || row.source === "jointDot" ? row.target : row.title;
  const name = element(grouped ? "h3" : "h2", "title", primary);
  article.setAttribute("aria-label", primary);
  identity.append(name);
  const path = [row.title, row.stepTitle].filter(label => label && label !== primary);
  if (path.length) identity.append(element("p", "context", path.join(" › ")));
  const actions = element("div", "actions");
  const label = change ? noticeAction(change) :
    row.source === "dot" ? "답변·자료 보기" : row.source === "jointDot" ? "완료한 단계 보기"
    : row.source === "handoff" ? "인계 단계 보기" : "공유 업무 보기";
  const link = element("a", "action", label);
  link.href = resultHref(row);
  link.classList.add("is-primary");
  link.setAttribute("aria-label", label + " · " + primary);
  affixFocus(link, noticeId(row) + ":detail");
  if (change && isTransferOffer(change)) {
    identity.append(element("p","context",offerSchedule(change) + " · 요청자 " + change.reviewerName));
    const respond = button("action",label);
    respond.classList.add("is-primary");
    respond.setAttribute("aria-label", label + " · " + primary);
    affixFocus(respond,noticeId(row) + ":offer");
    respond.onclick = () => showTransferOffer(change);
    actions.append(respond);
  } else if (!change || change.canOpen) actions.append(link);
  else identity.append(element("p","context",change.role === "helper"
    ? "응답할 필요가 없습니다. 담당자는 바뀌지 않았습니다." : "현재 이 업무에 대한 열람 권한이 없습니다."));
  if (change?.status === "offered" && change.role !== "helper")
    identity.append(element("p","context","수락 전까지 " + change.senderName + " 님이 계속 맡습니다."));
  if (change?.status === "refused")
    identity.append(element("p","context","담당 유지 · " + change.senderName));
  article.append(header, identity, actions);
  if (change && row.response) {
    const texts = element("div", "excerpts");
    texts.append(excerpt(change.status === "refused" ? "거절 사유" : "검토 답변", row.response, noticeId(row) + ":result", expanded));
    article.append(texts);
  } else if (row.source !== "duty" && row.source !== "jointDot" && !change) {
    const texts = element("div", "excerpts");
    if (row.note) texts.append(excerpt("요청 내용", row.note, noticeId(row) + ":note", expanded));
    texts.append(excerpt("처리 결과", row.response || (row.kind === "completion" ? "완료 표시 · 작성한 답변 없음"
      : row.source === "dot" ? "자료 제출 · 작성한 답변 없음" : row.target), noticeId(row) + ":result", expanded));
    article.append(texts);
  }
  item.append(article);
  return item;
}

function card(
  row: StageHelpRequest, actorId: string, expanded: Set<string>, grouped: boolean,
  receipt: ReceiptState | undefined, acknowledge: Acknowledge,
) {
  const item = element("li", "item");
  const article = element("article", "card");
  const presentation = stageHelpPresentation(row, actorId);
  const compact = row.state === "resolved";
  if (presentation.needsAction) article.dataset.attention = "true";
  if (row.unread !== undefined) article.dataset.unread = String(row.unread);
  article.dataset.direction = row.recipientId === actorId ? "received" : "sent";
  if (compact) article.dataset.layout = "history";

  const identity = element("div", "identity");
  const title = element(grouped ? "h3" : "h2", "title", row.caseTitle);
  title.id = "stage-notification-job-" + row.id;
  article.setAttribute("aria-labelledby", title.id);
  const context = element("p", "context");
  context.id = "stage-notification-context-" + row.id;
  const status = element("span", "badge", presentation.stateLabel);
  status.dataset.state = row.state;
  const direction = element("span", "direction", presentation.directionLabel + (isMaterialHandoff(row) ? " · 자료만 제출" : ""));
  const badges = compact ? context : element("div", "badges");
  badges.append(status, direction);
  if (row.dueOn && row.state === "requested") {
    const deadline = element("span", "badge", (presentation.overdue ? "기한 지남 · " : "제출 기한 · ") + row.dueOn);
    if (presentation.overdue) deadline.dataset.overdue = "true";
    badges.append(deadline);
  }
  if (row.files.length) badges.append(element("span", "files", (row.state === "requested" ? "답변 전 자료 " : "제출 자료 ") + row.files.length + "개"));
  if (row.sharedFiles?.length) badges.append(element("span", "files", "공유 자료 " + row.sharedFiles.length + "개"));
  if (!compact) context.append(element("span", "step", row.stepTitle), element("span", "target", stageHelpTargetLabel(row)));
  const meta = element("dl", "meta");
  meta.id = "stage-notification-meta-" + row.id;
  const participants = [[stageHelpParticipants.sender, row.senderName], [stageHelpParticipants.recipient, row.recipientName]] as const;
  const shownParticipants = compact ? [participants[row.recipientId === actorId ? 0 : 1]] : participants;
  for (const [label, name] of shownParticipants) {
    const person = element("div", "meta-field");
    person.append(element("dt", "meta-label", label), element("dd", "meta-value", name));
    meta.append(person);
  }
  identity.append(title, context, meta);
  // Completion rows are emitted only when the recipient was the actor.
  if (row.senderId === actorId && row.completions?.length) identity.append(completedWork(row.completions, row.recipientName));

  const changedAt = new Date(stageHelpActivity(row));
  const time = element("time", "time", (compact ? historyDate : date).format(changedAt));
  time.id = "stage-notification-time-" + row.id;
  time.dateTime = changedAt.toISOString();
  if (compact) time.setAttribute("aria-label", date.format(changedAt));
  const activity = notificationActivity(row, time, receipt, acknowledge);

  const actions = element("div", "actions");
  const descriptions = `${context.id} ${meta.id} ${time.id}`;
  const actionLabel = presentation.receivedNeedsAnswer && !isMaterialHandoff(row)
    ? "답변·자료 제출" : presentation.needsAction ? presentation.actionLabel : "요청 상세";
  const link = element("a", "action", actionLabel);
  if (presentation.needsAction) link.classList.add("is-primary");
  link.href = stageHelpHref(row.id);
  if (presentation.receivedNeedsAnswer) link.dataset.receivedRequest = "true";
  link.setAttribute("aria-label", `${actionLabel} · ${row.caseTitle}`);
  link.setAttribute("aria-describedby", descriptions);
  affixFocus(link, row.id + ":request");
  actions.append(link);
  if (row.canOpenCase) {
    const origin = element("a", "action", presentation.originLabel);
    origin.href = stageHelpCaseHref(row);
    origin.target = "_blank";
    origin.rel = "noopener noreferrer";
    origin.setAttribute("aria-label", `${presentation.originLabel} · ${row.caseTitle}`);
    origin.setAttribute("aria-describedby", descriptions);
    affixFocus(origin, row.id + ":origin");
    actions.append(origin);
  }

  if (compact) article.append(identity, activity, actions);
  else {
    const header = element("header", "card-header");
    header.append(badges, activity);

    const excerpts = element("div", "excerpts");
    const note = row.note.trim(), requestedMaterial = row.material?.trim();
    if (note && requestedMaterial && requestedMaterial !== note) {
      const material = element("p", "material");
      material.append(element("strong", "material-label", "요청 자료"), requestedMaterial);
      excerpts.append(material);
    }
    excerpts.append(excerpt("요청 본문", note || requestedMaterial || "본문 미입력", row.id + ":note", expanded));
    if (row.state !== "requested" && row.response.trim()) excerpts.append(excerpt("답변 본문", row.response, row.id + ":response", expanded));
    if (row.files.length && row.state !== "requested") {
      excerpts.append(excerpt("제출 자료", row.files.map(file => file.name).join("\n"), row.id + ":files", expanded));
    }
    article.append(header, identity, excerpts, actions);
  }
  item.append(article);
  return item;
}

type Filters = { status: keyof typeof statusLabels; direction: keyof typeof directions; order: keyof typeof orderLabels; query: string };

/** Owns local inbox controls while the scoped controller owns every server read and action. */
export function createStageHelpNotificationList(refresh: () => void, acknowledge: Acknowledge,
  openReminder: (row: StaffReminder, href: string) => void) {
  let filters: Filters = { ...defaults };
  let expanded = new Set<string>();
  let state: ViewState = { phase: "loading", rows: [], actorId: "", refreshing: false };
  let view: ReturnType<typeof mount> | undefined;
  let receipts = new Map<string, ReceiptState>();

  function changeFilters(next: Partial<Filters>) {
    // The inbox opens on work to do. The sent tab also includes the results of my requests.
    const status = next.status ?? (next.direction && next.direction !== filters.direction
      ? next.direction === "received" ? defaults.status : "all"
      : filters.status);
    filters = { ...filters, ...next, status };
    render();
  }

  async function markRead(row: StaffNotice) {
    const key = receiptKey(row);
    if (!row.unread || receipts.get(key) === "pending" || !state.rows.includes(row)) return;
    const current = receipts;
    current.set(key, "pending");
    render(true);
    try {
      await acknowledge(row);
      current.delete(key);
    } catch {
      current.set(key, "error");
    }
    if (receipts === current) render(true);
  }

  // Keep incoming reminders above the filters, even when the user is already
  // reading sent results. Completed work belongs in the full view.
  function priorityLinks(host: HTMLElement) {
    const reminders = state.phase === "ready" ? state.reminders ?? [] : [];
    const completions = state.phase !== "ready" || filters.direction !== "received" || filters.status !== "all" || filters.query.trim() ? []
      : state.rows.filter((row): row is StaffResult => "source" in row && row.kind === "completion" && row.unread)
        .sort((a, b) => activityAt(b) - activityAt(a));
    host.hidden = !reminders.length && !completions.length;
    if (host.hidden) { host.replaceChildren(); return; }
    const active = document.activeElement;
    const focusKey = active instanceof HTMLElement && host.contains(active) ? active.dataset.stageNotificationFocus : undefined;
    const groups: HTMLElement[] = [];
    function group(title: string, kind: string, rows: readonly (StaffReminder | StaffResult)[]) {
      if (!rows.length) return;
      const section = element("section", "priority-group");
      section.dataset.group = kind;
      section.setAttribute("aria-label", title);
      const heading = element("header", "group-heading");
      heading.append(element("h2", "group-title", title), element("span", "group-count", rows.length + "건"));
      if (kind === "completed") {
        const show = button("action", "보낸 요청 보기");
        affixFocus(show, "sent:show");
        show.onclick = () => {
          if (!view) return;
          view.search.value = defaults.query;
          view.order.value = defaults.order;
          changeFilters({ ...defaults, direction: "sent", status: "all" });
          view?.directionButtons[1][1].focus();
        };
        heading.append(show);
      }
      section.append(heading);
      for (const row of kind === "completed" ? rows.slice(0, 3) : rows) {
        const link = element("a", "priority-link");
        const reminder = "remindedAt" in row;
        const stamp = (reminder ? row.remindedAt : row.occurredAt)!;
        const time = element("time", "time", date.format(new Date(stamp)));
        time.dateTime = stamp;
        const label = reminder ? (row.source === "stage" ? "자료 재요청" : "점 업무 재요청") : resultLabel(row);
        const fullStage = reminder && row.source === "stage" && row.target === "단계 전체";
        const primary = fullStage ? row.title : row.target || row.title;
        const path = [row.title, row.stepTitle, fullStage ? row.target : ""].filter(text => text && text !== primary);
        link.href = reminder ? (row.source === "stage" ? stageHelpHref(row.id) : dotAssignmentHref(row.id)) : resultHref(row);
        if (reminder) link.onclick = event => {
          if (event.defaultPrevented || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
          event.preventDefault();
          openReminder(row, link.href);
        };
        affixFocus(link, kind + ":" + row.source + ":" + row.id);
        link.append(element("span", "priority-label", label), element("strong", "priority-title", primary),
          element("span", "priority-person", reminder ? "요청자 " + row.person : resultPerson(row)), time);
        if (path.length) link.append(element("span", "priority-path", path.join(" › ")));
        link.append(element("span", "priority-go", reminder ? "협조 열기" : "결과 열기"));
        section.append(link);
      }
      groups.push(section);
    }
    group("재요청", "reminders", reminders);
    group("새 업무 완료", "completed", completions);
    host.replaceChildren(...groups);
    if (focusKey) {
      const target = Array.from(host.querySelectorAll<HTMLElement>("[data-stage-notification-focus]")).find(node =>
        node.dataset.stageNotificationFocus === focusKey);
      (target ?? view?.directionButtons[0][1])?.focus({ preventScroll: true });
    }
  }

  function render(force = false) {
    if (!view) return;
    const { directionButtons, direction, segments, refreshButton, count, reset, list, message, drawn } = view;
    const needsAction = (row: StaffNotice) => "source" in row ? row.unread || needsReview(row) : stageHelpNeedsAction(row, state.actorId);
    const hasCompletions = (row: StaffNotice) => !("source" in row) && row.senderId === state.actorId && !!row.completions?.length;
    const matches = createDutySearch(filters.query);
    const inRange = state.rows.filter(row => {
      if (filters.direction !== "all" && (filters.direction === "received") !== isReceivedNotice(row, state.actorId)) return false;
      if (!matches) return true;
      if ("source" in row) return matches(row.title, row.stepTitle, row.target, row.person, row.note, row.response, resultLabel(row));
      return matches(row.caseTitle, row.stepTitle, stageHelpTargetLabel(row), row.note, row.material,
        row.state !== "requested" ? row.response : null, row.senderName, row.recipientName, ...row.files.map(file => file.name),
        ...(hasCompletions(row) ? row.completions!.flatMap(entry => [completionLabels[entry.kind], entry.title, entry.occurrenceOn]) : []));
    });
    const buckets = {
      all: inRange, attention: inRange.filter(needsAction),
      ongoing: inRange.filter(row => !("source" in row) && row.state !== "resolved" && !needsAction(row)),
      resolved: inRange.filter(row => !("source" in row) && row.state === "resolved"),
    };
    const matchingReminders = filters.direction === "sent" ? 0 : (state.reminders ?? []).filter(row =>
      !matches || matches("재요청", row.target, row.title, row.stepTitle, row.person)).length;
    const reminderCount = (status: Filters["status"]) => status === "all" || status === "attention" ? matchingReminders : 0;
    const displayed = buckets[filters.status].sort((a, b) =>
      (filters.order === "attention" ? Number(needsAction(b)) - Number(needsAction(a)) : 0) ||
      (filters.order === "oldest" ? activityAt(a) - activityAt(b) : activityAt(b) - activityAt(a)) || a.id.localeCompare(b.id));
    for (const [key, control, value] of segments) {
      const total = state.phase === "ready" ? buckets[key].length + reminderCount(key) + "건" : "";
      if (value.textContent !== total) value.textContent = total;
      control.setAttribute("aria-pressed", String(filters.status === key));
    }
    for (const [key, control, badge] of directionButtons) {
      const selected = filters.direction === key;
      control.setAttribute("aria-pressed", String(selected));
      const rows = state.phase === "ready" ? state.rows.filter(row =>
        (key === "received") === isReceivedNotice(row, state.actorId)) : [];
      const extra = key === "received" && state.phase === "ready" ? state.reminders?.length ?? 0 : 0;
      const unread = rows.filter(row => row.unread ?? needsAction(row)).length + extra;
      badge.hidden = unread === 0;
      badge.textContent = unread ? String(unread) : "";
      const description = extra || rows.some(row => row.unread !== undefined) ? "안 읽은 알림 " : key === "received" ? "답변할 요청 " : "확인할 답변 ";
      if (unread) control.setAttribute("aria-description", description + unread + "건");
      else control.removeAttribute("aria-description");
    }
    direction.value = filters.direction;
    const hasFilters = filters.status !== defaults.status || filters.direction !== defaults.direction || !!filters.query.trim() || filters.order !== defaults.order;
    const result = state.phase === "ready" ? `조회된 알림 ${state.rows.length + (state.reminders?.length ?? 0)}건 중 ${displayed.length + reminderCount(filters.status)}건 표시` : "";
    if (count.textContent !== result) count.textContent = result;
    refreshButton.textContent = state.refreshing ? "조회 중" : state.phase === "error" ? "다시 조회" : "새로고침";
    refreshButton.setAttribute("aria-disabled", String(state.refreshing));
    view.controls.hidden = state.phase === "denied";
    view.warning.hidden = !state.warning || state.phase !== "ready";
    view.warningLabel.textContent = state.warning ?? "";
    if (state.phase === "error") view.toggleFilters(true);
    view.filterButton.dataset.filtered = String(!!filters.query.trim() || filters.direction === "all");
    reset.hidden = !hasFilters || state.phase !== "ready";
    const active = document.activeElement;
    const focusKey = active instanceof HTMLElement && list.contains(active) ? active.dataset.stageNotificationFocus : undefined;
    view.resolutionHint.hidden = state.phase !== "ready" || filters.status !== "resolved";
    if (drawn.rows !== state.rows || drawn.direction !== filters.direction || drawn.reminders !== state.reminders ||
        drawn.status !== filters.status || drawn.query !== filters.query) {
      priorityLinks(view.priority);
    }
    message.hidden = state.phase === "ready" && (displayed.length > 0 || reminderCount(filters.status) > 0 ||
      (!view.priority.hidden && !filters.query && filters.status === "all"));
    message.setAttribute("role", state.phase === "error" || state.phase === "denied" ? "alert" : "status");
    const feedback = state.phase === "denied" ? "이 계정에서 업무 단계 알림을 열 권한을 확인할 수 없습니다."
      : state.phase === "error" ? "업무 단계 알림을 불러오지 못했습니다."
        : state.phase === "loading" ? "알림을 확인하고 있습니다."
          : filters.direction === "received" && filters.status === "attention" && !filters.query.trim()
            ? "처리할 받은 요청이 없습니다. 지난 요청은 ‘전체’에서 볼 수 있습니다."
          : state.rows.length ? "선택한 조건에 맞는 알림이 없습니다." : "받은 요청이나 확인할 답변이 없습니다.";
    if (message.textContent !== feedback) message.textContent = feedback;
    list.hidden = state.phase !== "ready" || !displayed.length;
    const grouped = filters.order === "attention";
    const ids = list.hidden ? [] : displayed.map(noticeId);
    if (!force && drawn.rows === state.rows && drawn.grouped === grouped && drawn.direction === filters.direction && drawn.status === filters.status && drawn.query === filters.query &&
        drawn.reminders === state.reminders && drawn.ids.length === ids.length &&
        ids.every((id, index) => id === drawn.ids[index])) return;
    view.drawn = { rows: state.rows, ids, grouped, direction: filters.direction, status: filters.status, query: filters.query, reminders: state.reminders };

    const makeList = (rows: readonly StaffNotice[]) => {
      const items = element("ul", "list");
      items.append(...rows.map(row => "source" in row
        ? resultCard(row, expanded, grouped, receipts.get(receiptKey(row)), markRead)
        : card(row, state.actorId, expanded, grouped, receipts.get(receiptKey(row)), markRead)));
      return items;
    };
    if (list.hidden) list.replaceChildren();
    else if (grouped) {
      const groups = [
        { key: "offers", title: "인계 요청", rows: displayed.filter(row => "source" in row && row.source==="adjustment" && isTransferOffer(row.change)) },
        { key: "reviews", title: "검토할 변경 요청", rows: displayed.filter(row => "source" in row && row.source === "adjustment" && needsReview(row) && !isTransferOffer(row.change)) },
        { key: "results", title: "새 협조·공유 결과", rows: displayed.filter(row => "source" in row && row.unread && !needsReview(row)) },
        { key: "replies", title: "답변할 요청", rows: displayed.filter(row => !("source" in row) && row.state === "requested" && needsAction(row)) },
        { key: "answers", title: "확인할 답변", rows: displayed.filter(row => !("source" in row) && row.state === "answered" && needsAction(row)) },
        { key: "completed", title: "업무 완료 소식", rows: displayed.filter(row => hasCompletions(row) && !needsAction(row)) },
        { key: "ongoing", title: "진행 중인 요청", rows: displayed.filter(row => !("source" in row) && row.state !== "resolved" && !needsAction(row) && !hasCompletions(row)) },
        { key: "history", title: "요청자가 확인을 마친 요청", rows: displayed.filter(row => !("source" in row) && row.state === "resolved" && !hasCompletions(row)) },
        { key: "read", title: "읽은 결과 알림", rows: displayed.filter(row => "source" in row && !needsAction(row)) },
      ];
      list.replaceChildren(...groups.filter(group => group.rows.length).map(group => {
        const section = element("section", "group");
        section.dataset.group = group.key;
        const header = element("header", "group-heading");
        const heading = element("h2", "group-title", group.title);
        heading.id = "stage-notification-group-" + group.key;
        section.setAttribute("aria-labelledby", heading.id);
        header.append(heading);
        header.append(element("span", "group-count", group.rows.length + "건"));
        section.append(header, makeList(group.rows));
        return section;
      }));
    } else list.replaceChildren(makeList(displayed));
    if (focusKey) {
      const replacement = Array.from(list.querySelectorAll<HTMLElement>("[data-stage-notification-focus]")).find(node => node.dataset.stageNotificationFocus === focusKey);
      const activeDirection = directionButtons.find(([key]) => key === filters.direction)?.[1];
      const target = replacement instanceof HTMLButtonElement && replacement.disabled
        ? replacement.closest("article")?.querySelector<HTMLAnchorElement>("a") : replacement;
      (target ?? (message.hidden ? activeDirection ?? directionButtons[0][1] : message)).focus({ preventScroll: true });
    }
  }

  function mount(host: HTMLElement) {
    const controls = element("div", "controls");
    const directionsBar = element("div", "tabs");
    directionsBar.setAttribute("role", "group");
    directionsBar.setAttribute("aria-label", "받은 요청과 보낸 요청");
    const directionButtons = primaryDirections.map(key => {
      const control = button("tab", directions[key]);
      control.dataset.direction = key;
      const badge = element("span", "tab-count");
      badge.hidden = true;
      badge.setAttribute("aria-hidden", "true");
      control.append(badge);
      control.setAttribute("aria-controls", "stage-notification-groups");
      control.onclick = () => changeFilters({ direction: key });
      directionsBar.append(control);
      return [key, control, badge] as const;
    });
    const advanced = element("div", "advanced");
    advanced.id = "stage-notification-filters";
    const filterButton = button("advanced-label", "검색·필터");
    filterButton.setAttribute("aria-controls", advanced.id);
    function toggleFilters(open: boolean) {
      advanced.hidden = !open;
      filterButton.setAttribute("aria-expanded", String(open));
    }
    toggleFilters(false);
    filterButton.onclick = () => toggleFilters(advanced.hidden);
    const group = element("div", "segments");
    group.setAttribute("role", "group");
    group.setAttribute("aria-label", "처리 상태");
    const segments = labels.map(([key, name]) => {
      const control = button("segment", name + " ");
      control.dataset.status = key;
      const value = element("span", "segment-value");
      control.append(value);
      control.onclick = () => changeFilters({ status: key });
      group.append(control);
      return [key, control, value] as const;
    });
    const refreshButton = button("refresh", "새로고침");
    refreshButton.onclick = () => {
      if (state.refreshing) return;
      refresh();
    };
    const fields = element("div", "fields");
    const search = element("input", "search");
    search.type = "search"; search.value = filters.query; search.maxLength = 200;
    search.oninput = () => changeFilters({ query: search.value });
    const direction = select(directions);
    direction.value = filters.direction;
    direction.onchange = () => changeFilters({ direction: direction.value as Filters["direction"] });
    const order = select(orderLabels);
    order.value = filters.order;
    order.onchange = () => changeFilters({ order: order.value as Filters["order"] });
    search.placeholder = "업무명, 담당자, 요청 또는 답변";
    fields.append(field("업무·본문 검색", search), field("요청 범위", direction), refreshButton);
    advanced.append(fields);
    controls.append(directionsBar, field("정렬", order), filterButton, advanced, group);

    const results = element("div", "results");
    const count = element("p", "count");
    count.setAttribute("role", "status"); count.tabIndex = -1;
    const reset = button("reset", "필터 초기화");
    reset.onclick = () => {
      search.value = defaults.query; direction.value = defaults.direction; order.value = defaults.order;
      search.focus(); changeFilters(defaults);
    };
    results.append(count, reset);
    advanced.append(results);
    const list = element("div", "groups");
    list.id = "stage-notification-groups";
    const message = element("p", "empty"); message.tabIndex = -1;
    const priority = element("div", "priorities");
    const warning = element("div", "receipt-error");
    const warningLabel = element("span", "warning");
    const retry = button("refresh", "결과 다시 조회");
    retry.onclick = refresh;
    warning.append(warningLabel, " ", retry);
    warning.setAttribute("role", "alert");
    const resolutionHint = element("p", "resolution-hint", "요청자가 답변을 확인하고 요청을 마친 기록입니다. 알림만 읽은 경우는 포함하지 않습니다.");
    host.replaceChildren(priority, controls, warning, resolutionHint, message, list);
    const drawn: { rows?: readonly StaffNotice[]; ids: string[]; grouped: boolean; direction?: Filters["direction"];
      status?: Filters["status"]; query?: string; reminders?: readonly StaffReminder[] } = { ids: [], grouped: true };
    return { host, priority, controls, warning, warningLabel, resolutionHint, filterButton, toggleFilters, directionButtons, direction,
      segments, refreshButton, count, reset, list, message, drawn, search, order };
  }

  return {
    update(host: HTMLElement, next: ViewState) {
      state = next;
      if (view?.host !== host || next.phase === "denied") {
        if (next.phase === "denied") { filters = { ...defaults }; expanded.clear(); receipts = new Map(); }
        view = mount(host);
      }
      render();
    },
    detach() { view = undefined; state = { phase: "loading", rows: [], actorId: "", refreshing: false }; },
    clear() {
      view?.host.replaceChildren(); view = undefined;
      state = { phase: "loading", rows: [], actorId: "", refreshing: false };
      filters = { ...defaults }; expanded.clear(); receipts = new Map();
    },
  };
}
