import { createDutySearch } from "./shared-duty-search";
import { stageHelpCaseHref, stageHelpHref, stageHelpLabel, stageHelpTargetLabel } from "./staff-workflow-help-address";
import type { StageHelpRequest } from "./staff-workflow-stage-help-api";
import "./staff-workflow-help-notification-list.css";

type ViewState = {
  phase: "loading" | "ready" | "error" | "denied";
  rows: readonly StageHelpRequest[];
  actorId: string;
  refreshing: boolean;
};

const statusLabels = { all: "전체", attention: "처리 필요", resolved: "확인 완료" } as const;
const directions = { all: "전체 요청", received: "받은 요청", sent: "보낸 요청" } as const;
const orderLabels = { attention: "처리할 알림 먼저", newest: "최근 변경순", oldest: "오래된 변경순" } as const;
const defaults = { status: "all", direction: "all", order: "attention", query: "" } as const;
const labels = Object.entries(statusLabels) as [keyof typeof statusLabels, string][];
const date = new Intl.DateTimeFormat("ko-KR", { timeZone: "Asia/Seoul", dateStyle: "medium", timeStyle: "short" });

export function stageHelpNeedsAction(row: StageHelpRequest, actorId: string) {
  return row.state === "requested" && row.canAnswer && row.recipientId === actorId ||
    row.state === "answered" && row.canResolve && row.senderId === actorId;
}

function activity(row: StageHelpRequest) {
  return Math.max(...[row.requestedAt, row.answeredAt, row.resolvedAt, row.lastRecalledAt].map(value => value ? Date.parse(value) : 0));
}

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

function card(row: StageHelpRequest, actorId: string, expanded: Set<string>) {
  const item = element("li", "item");
  const article = element("article", "card");
  const received = row.recipientId === actorId;
  const needsAction = stageHelpNeedsAction(row, actorId);
  if (needsAction) article.dataset.attention = "true";
  const header = element("header", "card-header");
  const identity = element("div", "identity");
  const title = element("h2", "title", row.caseTitle);
  title.id = "stage-notification-job-" + row.id;
  article.setAttribute("aria-labelledby", title.id);
  const context = element("p", "context");
  context.id = "stage-notification-context-" + row.id;
  context.append(element("span", "step", row.stepTitle), element("span", "target", stageHelpTargetLabel(row)));
  identity.append(title, context);
  const badges = element("div", "badges");
  const status = element("span", "badge", stageHelpLabel[row.state]);
  status.dataset.state = row.state;
  badges.append(element("span", "direction", received ? directions.received : directions.sent), status);
  header.append(identity, badges);

  const excerpts = element("div", "excerpts");
  const note = row.note.trim(), requestedMaterial = row.material?.trim();
  if (note && requestedMaterial && requestedMaterial !== note) {
    const material = element("p", "material");
    material.append(element("strong", "material-label", "요청 자료"), requestedMaterial);
    excerpts.append(material);
  }
  excerpts.append(excerpt("요청 본문", note || requestedMaterial || "본문 미입력", row.id + ":note", expanded));
  if (row.state !== "requested" && row.response.trim()) excerpts.append(excerpt("답변 본문", row.response, row.id + ":response", expanded));

  const footer = element("div", "card-footer");
  const meta = element("dl", "meta");
  const changedAt = new Date(activity(row));
  const time = element("time", "time", date.format(changedAt));
  time.dateTime = changedAt.toISOString();
  for (const [term, value] of [["요청자", row.senderName], ["자료 담당", row.recipientName], ["마지막 변경", time]] as const) {
    const group = element("div", "meta-field");
    const detail = element("dd", "meta-value");
    detail.append(value);
    group.append(element("dt", "meta-label", term), detail);
    meta.append(group);
  }
  const actions = element("div", "actions");
  if (row.canOpenCase) {
    const origin = element("a", "action", "업무에서 보기");
    origin.href = stageHelpCaseHref(row);
    origin.target = "_blank";
    origin.rel = "noopener";
    origin.setAttribute("aria-label", "업무에서 보기 · " + row.caseTitle);
    origin.setAttribute("aria-describedby", context.id);
    affixFocus(origin, row.id + ":origin");
    actions.append(origin);
  }
  const action = needsAction ? received ? "답변하기" : "답변 확인" : "요청 열기";
  const link = element("a", "action", action);
  link.classList.add("is-primary");
  link.href = stageHelpHref(row.id);
  if (received && row.state === "requested") link.dataset.receivedRequest = "true";
  link.setAttribute("aria-label", `${action} · ${row.caseTitle}`);
  link.setAttribute("aria-describedby", context.id);
  affixFocus(link, row.id + ":request");
  actions.append(link);
  footer.append(meta, actions);
  article.append(header, excerpts, footer);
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
    const { segments, refreshButton, count, reset, list, message, drawn } = view;
    const needsAction = (row: StageHelpRequest) => stageHelpNeedsAction(row, state.actorId);
    const matches = createDutySearch(filters.query);
    const inRange = state.rows.filter(row => (filters.direction === "all" ||
      (filters.direction === "received" ? row.recipientId === state.actorId : row.senderId === state.actorId)) &&
      (!matches || matches(row.caseTitle, row.stepTitle, stageHelpTargetLabel(row), row.note, row.material,
        row.state !== "requested" ? row.response : null, row.senderName, row.recipientName)));
    const buckets = { all: inRange, attention: inRange.filter(needsAction), resolved: inRange.filter(row => row.state === "resolved") };
    const displayed = buckets[filters.status].sort((a, b) =>
      (filters.order === "attention" ? Number(needsAction(b)) - Number(needsAction(a)) : 0) ||
      (filters.order === "oldest" ? activity(a) - activity(b) : activity(b) - activity(a)) || a.id.localeCompare(b.id));
    for (const [key, control] of segments) {
      const label = statusLabels[key] + (state.phase === "ready" ? ` ${buckets[key].length}건` : "");
      if (control.textContent !== label) control.textContent = label;
      control.setAttribute("aria-pressed", String(filters.status === key));
    }
    const hasFilters = filters.status !== defaults.status || filters.direction !== defaults.direction || !!filters.query.trim() || filters.order !== defaults.order;
    const result = state.phase === "ready" ? `조회된 알림 ${state.rows.length}건 중 ${displayed.length}건 표시` : "";
    if (count.textContent !== result) count.textContent = result;
    refreshButton.textContent = state.refreshing ? "조회 중" : state.phase === "error" ? "다시 조회" : "새로고침";
    refreshButton.setAttribute("aria-disabled", String(state.refreshing));
    view.controls.hidden = state.phase === "denied";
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
    const ids = list.hidden ? [] : displayed.map(row => row.id);
    if (drawn.rows === state.rows && drawn.ids.length === ids.length && ids.every((id, index) => id === drawn.ids[index])) return;
    view.drawn = { rows: state.rows, ids };
    list.replaceChildren(...(list.hidden ? [] : displayed.map(row => card(row, state.actorId, expanded))));
    if (focusKey) {
      const replacement = Array.from(list.querySelectorAll<HTMLElement>("[data-stage-notification-focus]")).find(node => node.dataset.stageNotificationFocus === focusKey);
      (replacement ?? (message.hidden ? count : message)).focus({ preventScroll: true });
    }
  }

  function mount(host: HTMLElement) {
    const controls = element("section", "controls");
    controls.setAttribute("aria-label", "알림 검색과 필터");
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
    controls.append(toolbar, fields);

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
    const list = element("ul", "list");
    const message = element("p", "empty"); message.tabIndex = -1;
    host.replaceChildren(controls, results, message, list);
    const drawn: { rows: readonly StageHelpRequest[] | undefined; ids: string[] } = { rows: undefined, ids: [] };
    return { host, controls, segments, refreshButton, count, reset, list, message, drawn };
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
