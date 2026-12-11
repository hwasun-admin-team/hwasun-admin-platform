import { createDutySearch } from "./shared-duty-search";
import { stageHelpCaseHref, stageHelpHref, stageHelpTargetLabel } from "./staff-workflow-help-address";
import { stageHelpActivity, stageHelpDirections, stageHelpNeedsAction, stageHelpParticipants, stageHelpPresentation } from "./staff-workflow-help-presentation";
import type { StageHelpRequest } from "./staff-workflow-stage-help-api";
import "./staff-workflow-help-notification-list.css";

type ViewState = {
  phase: "loading" | "ready" | "error" | "denied";
  rows: readonly StageHelpRequest[];
  actorId: string;
  refreshing: boolean;
};

const statusLabels = { all: "전체", attention: "처리 필요", resolved: "확인 완료" } as const;
const directions = { all: "전체 요청", received: stageHelpDirections.received, sent: stageHelpDirections.sent } as const;
const orderLabels = { attention: "처리할 알림 먼저", newest: "최근 변경순", oldest: "오래된 변경순" } as const;
const defaults = { status: "all", direction: "received", order: "attention", query: "" } as const;
const primaryDirections = ["received", "sent"] as const;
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

function excerpt(label: string, text: string, key: string, expanded: Set<string>) {
  const section = element("section", "excerpt");
  section.setAttribute("aria-label", label);
  section.append(element("p", "excerpt-label", label));
  const characters = Array.from(text);
  const partial = characters.length > 150 || text.split("\n").length > 3;
  const preview = partial ? Array.from(text.split("\n").slice(0, 3).join("\n")).slice(0, 150).join("").trimEnd() + "…" : text;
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

function card(
  row: StageHelpRequest, actorId: string, expanded: Set<string>, grouped: boolean,
) {
  const item = element("li", "item");
  const article = element("article", "card");
  const presentation = stageHelpPresentation(row, actorId);
  const compact = row.state === "resolved";
  if (presentation.needsAction) article.dataset.attention = "true";
  if (compact) article.dataset.layout = "history";

  const identity = element("div", "identity");
  const title = element(grouped ? "h3" : "h2", "title", row.caseTitle);
  title.id = "stage-notification-job-" + row.id;
  article.setAttribute("aria-labelledby", title.id);
  const context = element("p", "context");
  context.id = "stage-notification-context-" + row.id;
  const status = element("span", "badge", presentation.stateLabel);
  status.dataset.state = row.state;
  const direction = element("span", "direction", presentation.directionLabel);
  if (compact) context.append(direction, status);
  else context.append(element("span", "step", row.stepTitle), element("span", "target", stageHelpTargetLabel(row)));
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

  const changedAt = new Date(stageHelpActivity(row));
  const time = element("time", "time", (compact ? historyDate : date).format(changedAt));
  time.id = "stage-notification-time-" + row.id;
  time.dateTime = changedAt.toISOString();
  if (compact) time.setAttribute("aria-label", date.format(changedAt));

  const actions = element("div", "actions");
  const descriptions = `${context.id} ${meta.id} ${time.id}`;
  const link = element("a", "action", presentation.actionLabel);
  if (presentation.needsAction) link.classList.add("is-primary");
  link.href = stageHelpHref(row.id);
  if (presentation.receivedNeedsAnswer) link.dataset.receivedRequest = "true";
  link.setAttribute("aria-label", `${presentation.actionLabel} · ${row.caseTitle}`);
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

  if (compact) article.append(identity, time, actions);
  else {
    const header = element("header", "card-header");
    const badges = element("div", "badges");
    badges.append(status, direction);
    header.append(badges, time);

    const excerpts = element("div", "excerpts");
    const note = row.note.trim(), requestedMaterial = row.material?.trim();
    if (note && requestedMaterial && requestedMaterial !== note) {
      const material = element("p", "material");
      material.append(element("strong", "material-label", "요청 자료"), requestedMaterial);
      excerpts.append(material);
    }
    excerpts.append(excerpt("요청 본문", note || requestedMaterial || "본문 미입력", row.id + ":note", expanded));
    if (row.state !== "requested" && row.response.trim()) excerpts.append(excerpt("답변 본문", row.response, row.id + ":response", expanded));
    article.append(header, identity, excerpts, actions);
  }
  item.append(article);
  return item;
}

type Filters = { status: keyof typeof statusLabels; direction: keyof typeof directions; order: keyof typeof orderLabels; query: string };

/** Owns local inbox controls while the scoped controller owns every server read and action. */
export function createStageHelpNotificationList(refresh: () => void) {
  let filters: Filters = { ...defaults };
  let expanded = new Set<string>();
  let state: ViewState = { phase: "loading", rows: [], actorId: "", refreshing: false };
  let view: ReturnType<typeof mount> | undefined;

  function render() {
    if (!view) return;
    const { directionButtons, direction, segments, refreshButton, count, reset, list, message, drawn } = view;
    const needsAction = (row: StageHelpRequest) => stageHelpNeedsAction(row, state.actorId);
    const matches = createDutySearch(filters.query);
    const inRange = state.rows.filter(row => (filters.direction === "all" ||
      (filters.direction === "received" ? row.recipientId === state.actorId : row.senderId === state.actorId)) &&
      (!matches || matches(row.caseTitle, row.stepTitle, stageHelpTargetLabel(row), row.note, row.material,
        row.state !== "requested" ? row.response : null, row.senderName, row.recipientName)));
    const buckets = { all: inRange, attention: inRange.filter(needsAction), resolved: inRange.filter(row => row.state === "resolved") };
    const displayed = buckets[filters.status].sort((a, b) =>
      (filters.order === "attention" ? Number(needsAction(b)) - Number(needsAction(a)) : 0) ||
      (filters.order === "oldest" ? stageHelpActivity(a) - stageHelpActivity(b) : stageHelpActivity(b) - stageHelpActivity(a)) || a.id.localeCompare(b.id));
    for (const [key, control] of segments) {
      const label = statusLabels[key] + (state.phase === "ready" ? ` ${buckets[key].length}건` : "");
      if (control.textContent !== label) control.textContent = label;
      control.setAttribute("aria-pressed", String(filters.status === key));
    }
    for (const [key, control, badge] of directionButtons) {
      const selected = filters.direction === key;
      control.setAttribute("aria-pressed", String(selected));
      const actionable = state.phase === "ready" && !selected
        ? state.rows.filter(row => needsAction(row) && row.state === (key === "received" ? "requested" : "answered")).length : 0;
      badge.hidden = actionable === 0;
      badge.textContent = actionable ? String(actionable) : "";
      if (actionable) control.setAttribute("aria-description", (key === "received" ? "답변할 요청 " : "확인할 답변 ") + actionable + "건");
      else control.removeAttribute("aria-description");
    }
    direction.value = filters.direction;
    const hasFilters = filters.status !== defaults.status || filters.direction !== defaults.direction || !!filters.query.trim() || filters.order !== defaults.order;
    const result = state.phase === "ready" ? `조회된 알림 ${state.rows.length}건 중 ${displayed.length}건 표시` : "";
    if (count.textContent !== result) count.textContent = result;
    refreshButton.textContent = state.refreshing ? "조회 중" : state.phase === "error" ? "다시 조회" : "새로고침";
    refreshButton.setAttribute("aria-disabled", String(state.refreshing));
    view.controls.hidden = state.phase === "denied";
    if (state.phase === "error") view.advanced.open = true;
    reset.hidden = !hasFilters || state.phase !== "ready";
    const active = document.activeElement;
    const focusKey = active instanceof HTMLElement && list.contains(active) ? active.dataset.stageNotificationFocus : undefined;
    message.hidden = state.phase === "ready" && displayed.length > 0;
    message.setAttribute("role", state.phase === "error" || state.phase === "denied" ? "alert" : "status");
    const feedback = state.phase === "denied" ? "이 계정에서 업무 단계 알림을 열 권한을 확인할 수 없습니다."
      : state.phase === "error" ? "업무 단계 알림을 불러오지 못했습니다."
        : state.phase === "loading" ? "알림을 확인하고 있습니다."
          : state.rows.length ? "선택한 조건에 맞는 알림이 없습니다." : "받은 요청이나 확인할 답변이 없습니다.";
    if (message.textContent !== feedback) message.textContent = feedback;
    list.hidden = !message.hidden;
    const grouped = filters.order === "attention";
    const ids = list.hidden ? [] : displayed.map(row => row.id);
    if (drawn.rows === state.rows && drawn.grouped === grouped && drawn.ids.length === ids.length &&
        ids.every((id, index) => id === drawn.ids[index])) return;
    view.drawn = { rows: state.rows, ids, grouped };

    const makeList = (rows: readonly StageHelpRequest[]) => {
      const items = element("ul", "list");
      items.append(...rows.map(row => card(row, state.actorId, expanded, grouped)));
      return items;
    };
    if (list.hidden) list.replaceChildren();
    else if (grouped) {
      const groups = [
        { key: "replies", title: "답변할 요청", rows: displayed.filter(row => row.state === "requested" && needsAction(row)), count: true },
        { key: "answers", title: "확인할 답변", rows: displayed.filter(row => row.state === "answered" && needsAction(row)), count: true },
        { key: "ongoing", title: "진행 중인 요청", rows: displayed.filter(row => row.state !== "resolved" && !needsAction(row)), count: false },
        { key: "history", title: "확인한 요청", rows: displayed.filter(row => row.state === "resolved"), count: false },
      ];
      list.replaceChildren(...groups.filter(group => group.rows.length).map(group => {
        const section = element("section", "group");
        section.dataset.group = group.key;
        const header = element("header", "group-heading");
        const heading = element("h2", "group-title", group.title);
        heading.id = "stage-notification-group-" + group.key;
        section.setAttribute("aria-labelledby", heading.id);
        header.append(heading);
        if (group.count) header.append(element("span", "group-count", group.rows.length + "건"));
        section.append(header, makeList(group.rows));
        return section;
      }));
    } else list.replaceChildren(makeList(displayed));
    if (focusKey) {
      const replacement = Array.from(list.querySelectorAll<HTMLElement>("[data-stage-notification-focus]")).find(node => node.dataset.stageNotificationFocus === focusKey);
      const activeDirection = directionButtons.find(([key]) => key === filters.direction)?.[1];
      (replacement ?? (message.hidden ? activeDirection ?? directionButtons[0][1] : message)).focus({ preventScroll: true });
    }
  }

  function mount(host: HTMLElement) {
    const controls = element("div", "controls");
    const directionsBar = element("div", "tabs");
    directionsBar.setAttribute("role", "group");
    directionsBar.setAttribute("aria-label", "받은 요청과 보낸 요청");
    const directionButtons = primaryDirections.map(key => {
      const control = button("tab", directions[key]);
      const badge = element("span", "tab-count");
      badge.hidden = true;
      badge.setAttribute("aria-hidden", "true");
      control.append(badge);
      control.setAttribute("aria-controls", "stage-notification-groups");
      control.onclick = () => { filters.direction = key; render(); };
      directionsBar.append(control);
      return [key, control, badge] as const;
    });
    const advanced = element("details", "advanced");
    advanced.append(element("summary", "advanced-label", "검색·필터"));
    const toolbar = element("div", "toolbar");
    const group = element("div", "segments");
    group.setAttribute("role", "group");
    group.setAttribute("aria-label", "처리 상태");
    const segments = labels.map(([key, name]) => {
      const control = button("segment", name);
      control.onclick = () => { filters.status = key; render(); };
      group.append(control);
      return [key, control] as const;
    });
    const refreshButton = button("refresh", "새로고침");
    refreshButton.onclick = () => { if (!state.refreshing) refresh(); };
    toolbar.append(group, refreshButton);
    const fields = element("div", "fields");
    const search = element("input", "search");
    search.type = "search"; search.value = filters.query; search.maxLength = 200;
    search.oninput = () => { filters.query = search.value; render(); };
    const direction = select(directions);
    direction.value = filters.direction;
    direction.onchange = () => { filters.direction = direction.value as Filters["direction"]; render(); };
    const order = select(orderLabels);
    order.value = filters.order;
    order.onchange = () => { filters.order = order.value as Filters["order"]; render(); };
    fields.append(field("업무·본문 검색", search), field("요청 범위", direction), field("정렬", order));
    advanced.append(toolbar, fields);
    controls.append(directionsBar, advanced);

    const results = element("div", "results");
    const count = element("p", "count");
    count.setAttribute("role", "status"); count.tabIndex = -1;
    const reset = button("reset", "필터 초기화");
    reset.onclick = () => {
      filters = { ...defaults };
      search.value = defaults.query; direction.value = defaults.direction; order.value = defaults.order;
      search.focus(); render();
    };
    results.append(count, reset);
    advanced.append(results);
    const list = element("div", "groups");
    list.id = "stage-notification-groups";
    const message = element("p", "empty"); message.tabIndex = -1;
    host.replaceChildren(controls, message, list);
    const drawn: { rows: readonly StageHelpRequest[] | undefined; ids: string[]; grouped: boolean } = { rows: undefined, ids: [], grouped: true };
    return { host, controls, advanced, directionButtons, direction, segments, refreshButton, count, reset, list, message, drawn };
  }

  return {
    update(host: HTMLElement, next: ViewState) {
      state = next;
      if (view?.host !== host || next.phase === "denied") {
        if (next.phase === "denied") { filters = { ...defaults }; expanded.clear(); }
        view = mount(host);
      }
      render();
    },
    detach() { view = undefined; state = { phase: "loading", rows: [], actorId: "", refreshing: false }; },
    clear() {
      view?.host.replaceChildren(); view = undefined;
      state = { phase: "loading", rows: [], actorId: "", refreshing: false };
      filters = { ...defaults }; expanded.clear();
    },
  };
}
