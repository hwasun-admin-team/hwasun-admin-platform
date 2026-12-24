import { CalendarSettingsIcon } from "./calendar-settings-icon";
import { useRef, useEffect, useLayoutEffect, useState, useSyncExternalStore, type ReactNode } from "react";
import { CalendarHelpScope } from "./calendar-panel-help";
import { cooperationFilters, useCooperationPreferences } from "./calendar-cooperation-preferences";
import { helpPopupPreferenceIsTemporary, helpPopupsMuted, setHelpPopupsMuted, watchHelpPopupPreference, type HelpPopupScope } from "./staff-help-popup-preference";
import "./shared-duty-calendar-sidebar.css";

const legacyPanelIds = ["memo", "shared", "recurring"] as const;
const panelIds = ["memo", "cooperation", "shared", "recurring"] as const;
type PanelId = typeof panelIds[number];
type SidebarLayout = { order: readonly PanelId[]; hidden: readonly PanelId[] };
const panelLabels: Record<PanelId, string> = { cooperation: "협조함", memo: "메모", shared: "공유 업무", recurring: "반복 업무" };
const defaultLayout: SidebarLayout = { order: panelIds, hidden: [] };
const settingVersion = 2;

function isPanelId(value: unknown): value is PanelId {
  return value === "cooperation" || value === "memo" || value === "shared" || value === "recurring";
}

export function parseCalendarSidebarLayout(text: string | null): SidebarLayout {
  if (!text || text.length > 500) return defaultLayout;
  try {
    const value = JSON.parse(text) as { version?: unknown; order?: unknown; hidden?: unknown } | null;
    if (!value || (value.version !== 1 && value.version !== settingVersion) ||
      !Array.isArray(value.order) || !Array.isArray(value.hidden)) return defaultLayout;
    const order = [...new Set(value.order.filter(isPanelId))];
    const hidden = [...new Set(value.hidden.filter(isPanelId))];
    if (value.version === 1) {
      const legacyOrder = [...order.filter(id => id !== "cooperation"), ...legacyPanelIds.filter(id => !order.includes(id))];
      const legacyHidden = hidden.filter(id => id !== "cooperation");
      return {
        order: legacyOrder.flatMap<PanelId>(id => id === "shared" ? ["cooperation", id] : [id]),
        hidden: legacyHidden,
      };
    }
    return { order: [...order, ...panelIds.filter(id => !order.includes(id))], hidden };
  } catch {
    return defaultLayout;
  }
}

function readLayout(key?: string): SidebarLayout {
  if (!key) return defaultLayout;
  try { return parseCalendarSidebarLayout(window.localStorage.getItem(key)); }
  catch { return defaultLayout; }
}

export function calendarSharedInboxRequested(search: string): boolean {
  return calendarCooperationInboxRequested(search);
}

export function calendarCooperationInboxRequested(search: string): boolean {
  const params = new URLSearchParams(search);
  return params.get("stageInbox") === "1" || !!params.get("stageHelp");
}

function SidebarSwitch({ label, on, change }: { label: string; on: boolean; change: (on: boolean) => void }) {
  return <label className="shared-calendar-sidebar-switch">
    <input type="checkbox" role="switch" checked={on} onChange={event => change(event.currentTarget.checked)} />
    {label}
  </label>;
}

function CooperationSettings({ scope }: { scope: HelpPopupScope }) {
  const { filter, preview, setFilter, setPreview, failed } = useCooperationPreferences(scope.projectId, scope.userId);
  const muted = useSyncExternalStore(changed => watchHelpPopupPreference(scope, changed),
    () => helpPopupsMuted(scope), () => false);
  return <fieldset className="shared-calendar-inbox-settings">
    <legend>협조함 설정</legend>
    <SidebarSwitch label="팝업 알림" on={!muted} change={on => setHelpPopupsMuted(scope, !on)} />
    <SidebarSwitch label="요청 말풍선" on={preview} change={setPreview} />
    <label className="shared-calendar-inbox-filter">완료 상태
      <select value={filter} onChange={event => setFilter(event.currentTarget.value)}>
        {Object.entries(cooperationFilters).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
      </select>
    </label>
    {(failed || helpPopupPreferenceIsTemporary(scope)) && <p role="status">설정을 저장하지 못해 현재 창에만 적용했습니다.</p>}
  </fieldset>;
}

export function CalendarSidebar({ dateStorageKey, panels, forceShared, forceCooperation = false, summary, cooperationScope, extraSettings }: {
  summary?: (compact: boolean, cooperationVisible: boolean) => ReactNode;
  extraSettings?: ReactNode;
  cooperationScope?: HelpPopupScope;
  dateStorageKey?: string;
  panels: Partial<Record<PanelId, ReactNode>>;
  forceShared: boolean;
  forceCooperation?: boolean;
}) {
  const sidebar = useRef<HTMLElement>(null);
  const key = dateStorageKey ? dateStorageKey + ":sidebar" : undefined;
  const [record, setRecord] = useState(() => ({ key, layout: readLayout(key), failed: false }));
  const layout = record.key === key ? record.layout : readLayout(key);
  const visibleIds = layout.order.filter(id => panels[id] != null);
  const cooperationVisible = visibleIds.includes("cooperation") && (forceCooperation || !layout.hidden.includes("cooperation"));
  const [compact, setCompact] = useState(false);
  useLayoutEffect(() => {
    const container = sidebar.current?.parentElement;
    if (!container) return;
    const resize = new ResizeObserver(([entry]) => {
      if (entry.contentRect.width) setCompact(entry.contentRect.width <= 720);
    });
    resize.observe(container);
    return () => resize.disconnect();
  }, [key]);

  useEffect(() => {
    const refresh = () => setRecord({ key, layout: readLayout(key), failed: false });
    if (record.key !== key) refresh();
    if (!key) return;
    const onStorage = (event: StorageEvent) => {
      if (event.key === key || event.key === null) refresh();
    };
    window.addEventListener("storage", onStorage);
    return () => window.removeEventListener("storage", onStorage);
  }, [key, record.key]);

  function update(next: SidebarLayout, restore = false) {
    let failed = false;
    if (key) try {
      if (restore) window.localStorage.removeItem(key);
      else window.localStorage.setItem(key, JSON.stringify({ version: settingVersion, ...next }));
    } catch { failed = true; }
    setRecord({ key, layout: next, failed });
  }

  function move(id: PanelId, direction: -1 | 1) {
    const target = visibleIds[visibleIds.indexOf(id) + direction];
    if (!target) return;
    const order = layout.order.map(item => item === id ? target : item === target ? id : item);
    update({ ...layout, order });
  }

  function closeSettings(panel: HTMLDetailsElement | null) {
    if (!panel) return;
    panel.open = false;
    panel.querySelector("summary")?.focus();
  }

  return <CalendarHelpScope key={key}><aside ref={sidebar} className="shared-duty-calendar-right shared-calendar-sidebar" aria-label="캘린더 사이드바">
    <details className="shared-calendar-sidebar-settings" onKeyDown={event => {
      if (event.key !== "Escape" || !event.currentTarget.open) return;
      event.preventDefault();
      event.stopPropagation();
      closeSettings(event.currentTarget);
    }}>
      <summary aria-label="사이드바 설정" title="사이드바 설정">
        <span>사이드바 설정</span>
        <CalendarSettingsIcon />
      </summary>
      {cooperationScope && visibleIds.includes("cooperation") && <CooperationSettings scope={cooperationScope} />}
      <fieldset>
        <legend>카드 표시와 순서</legend>
        {visibleIds.map((id, index) => <div className="shared-calendar-sidebar-setting" key={id}>
          <SidebarSwitch label={panelLabels[id]} on={!layout.hidden.includes(id)}
            change={on => update({ ...layout, hidden: on ? layout.hidden.filter(item => item !== id) : [...layout.hidden, id] })} />
          <button type="button" aria-label={panelLabels[id] + " 위로 이동"} disabled={!index} onClick={() => move(id, -1)}>위</button>
          <button type="button" aria-label={panelLabels[id] + " 아래로 이동"} disabled={index === visibleIds.length - 1}
            onClick={() => move(id, 1)}>아래</button>
        </div>)}
      </fieldset>
      {extraSettings}
      <button type="button" onClick={() => update(defaultLayout, true)}>카드 배치 초기화</button>
      <button type="button" onClick={event => closeSettings(event.currentTarget.closest("details"))}>설정 닫기</button>
      {record.key === key && record.failed && <p role="status">이 브라우저에 사이드바 설정을 저장하지 못했습니다.</p>}
    </details>
    {visibleIds.map(id => {
      const forced = id === "shared" && forceShared || id === "cooperation" && forceCooperation;
      const hidden = layout.hidden.includes(id) && !forced;
      return <div className="shared-calendar-sidebar-slot" key={id} data-calendar-sidebar-widget={id}
        hidden={hidden}>
        {id === "shared" && !layout.hidden.includes(id) && summary?.(compact, cooperationVisible)}
        {id === "cooperation" && hidden ? null : panels[id]}
      </div>;
    })}
  </aside></CalendarHelpScope>;
}
