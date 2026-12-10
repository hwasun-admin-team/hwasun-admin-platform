import { useEffect, useState, type ReactNode } from "react";
import "./shared-duty-calendar-sidebar.css";

const panelIds = ["memo", "shared", "recurring"] as const;
type PanelId = typeof panelIds[number];
type SidebarLayout = { order: readonly PanelId[]; hidden: readonly PanelId[] };
const panelLabels: Record<PanelId, string> = { memo: "메모", shared: "공유 업무", recurring: "반복 업무" };
const defaultLayout: SidebarLayout = { order: panelIds, hidden: [] };
const settingVersion = 1;

function isPanelId(value: unknown): value is PanelId {
  return value === "memo" || value === "shared" || value === "recurring";
}

export function parseCalendarSidebarLayout(text: string | null): SidebarLayout {
  if (!text || text.length > 500) return defaultLayout;
  try {
    const value = JSON.parse(text) as { version?: unknown; order?: unknown; hidden?: unknown } | null;
    if (value?.version !== settingVersion || !Array.isArray(value.order) || !Array.isArray(value.hidden))
      return defaultLayout;
    const order = [...new Set(value.order.filter(isPanelId))];
    const hidden = [...new Set(value.hidden.filter(isPanelId))];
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
  const params = new URLSearchParams(search);
  return params.get("stageInbox") === "1" || !!params.get("stageHelp") || !!params.get("purchaseExecution");
}

export function CalendarSidebar({ dateStorageKey, panels, forceShared }: {
  dateStorageKey?: string;
  panels: Partial<Record<PanelId, ReactNode>>;
  forceShared: boolean;
}) {
  const key = dateStorageKey ? dateStorageKey + ":sidebar" : undefined;
  const [record, setRecord] = useState(() => ({ key, layout: readLayout(key), failed: false }));
  const layout = record.key === key ? record.layout : readLayout(key);
  const visibleIds = layout.order.filter(id => panels[id] != null);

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

  return <aside className="shared-duty-calendar-right shared-calendar-sidebar" aria-label="캘린더 사이드바">
    <details className="shared-calendar-sidebar-settings">
      <summary>사이드바 설정</summary>
      <fieldset>
        <legend>카드 표시와 순서</legend>
        {visibleIds.map((id, index) => <div className="shared-calendar-sidebar-setting" key={id}>
          <label><input type="checkbox" checked={!layout.hidden.includes(id)}
            onChange={event => update({ ...layout, hidden: event.currentTarget.checked
              ? layout.hidden.filter(item => item !== id) : [...layout.hidden, id] })} />{panelLabels[id]}</label>
          <button type="button" aria-label={panelLabels[id] + " 위로 이동"} disabled={!index} onClick={() => move(id, -1)}>위</button>
          <button type="button" aria-label={panelLabels[id] + " 아래로 이동"} disabled={index === visibleIds.length - 1}
            onClick={() => move(id, 1)}>아래</button>
        </div>)}
      </fieldset>
      <button type="button" onClick={() => update(defaultLayout, true)}>사이드바 기본값 복원</button>
      {record.key === key && record.failed && <p role="status">이 브라우저에 사이드바 설정을 저장하지 못했습니다.</p>}
    </details>
    {visibleIds.map(id => <div className="shared-calendar-sidebar-slot" key={id} data-calendar-sidebar-widget={id}
      hidden={layout.hidden.includes(id) && !(id === "shared" && forceShared)}>{panels[id]}</div>)}
  </aside>;
}
