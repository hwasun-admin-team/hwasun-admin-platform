import { createContext, useContext, useRef, useEffect, useLayoutEffect, useState, type ReactNode, type RefObject } from "react";
import { createPortal } from "react-dom";
import "./shared-duty-calendar-sidebar.css";

const legacyPanelIds = ["memo", "shared", "recurring"] as const;
const panelIds = ["cooperation", ...legacyPanelIds] as const;
type PanelId = typeof panelIds[number];
type SidebarLayout = { order: readonly PanelId[]; hidden: readonly PanelId[] };
const panelLabels: Record<PanelId, string> = { cooperation: "협조함", memo: "메모", shared: "공유 업무", recurring: "반복 업무" };
const defaultLayout: SidebarLayout = { order: ["cooperation", "shared", "memo", "recurring"], hidden: [] };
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

const SettingsPanel = createContext<RefObject<HTMLDetailsElement | null> | null>(null);

function SidebarGear() {
  return <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinejoin="round">
    <path d="M10 2h4l.8 2.7 1.9 1.1 2.8-.6 2 3.5-2 2v2.6l2 2-2 3.5-2.8-.6-1.9 1.1L14 22h-4l-.8-2.7-1.9-1.1-2.8.6-2-3.5 2-2v-2.6l-2-2 2-3.5 2.8.6 1.9-1.1Z"/>
    <circle cx="12" cy="12" r="3.4"/>
  </svg>;
}

export function SidebarSettingsShortcut() {
  const settings = useContext(SettingsPanel);
  if (!settings) return null;
  return <button type="button" className="duty-sticker-settings" aria-label="사이드바 설정 열기" title="사이드바 설정"
    onClick={() => {
      const panel = settings.current;
      if (!panel) return;
      panel.open = true;
      panel.querySelector("summary")?.focus();
    }}><SidebarGear /></button>;
}

export function CalendarSidebar({ dateStorageKey, panels, forceShared, forceCooperation = false, summary, compactHost }: {
  summary?: (compact: boolean, cooperationVisible: boolean) => ReactNode;
  compactHost?: RefObject<HTMLDivElement | null>;
  dateStorageKey?: string;
  panels: Partial<Record<PanelId, ReactNode>>;
  forceShared: boolean;
  forceCooperation?: boolean;
}) {
  const settings = useRef<HTMLDetailsElement>(null);
  const key = dateStorageKey ? dateStorageKey + ":sidebar" : undefined;
  const [record, setRecord] = useState(() => ({ key, layout: readLayout(key), failed: false }));
  const layout = record.key === key ? record.layout : readLayout(key);
  const visibleIds = layout.order.filter(id => panels[id] != null);
  const cooperationVisible = visibleIds.includes("cooperation") && (forceCooperation || !layout.hidden.includes("cooperation"));
  const [host, setHost] = useState<HTMLDivElement | null>(null);
  useLayoutEffect(() => {
    const target = compactHost?.current;
    const container = target?.parentElement;
    if (!target || !container) return;
    const resize = new ResizeObserver(([entry]) => {
      if (entry.contentRect.width) setHost(entry.contentRect.width <= 720 ? target : null);
    });
    resize.observe(container);
    return () => resize.disconnect();
  }, [compactHost]);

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
    const summary = panel.querySelector("summary");
    if (summary?.getClientRects().length) summary.focus();
    else panel.parentElement?.querySelector<HTMLButtonElement>(".duty-sticker-settings")?.focus();
  }

  return <aside className="shared-duty-calendar-right shared-calendar-sidebar" aria-label="캘린더 사이드바">
    <details ref={settings} className="shared-calendar-sidebar-settings" onKeyDown={event => {
      if (event.key !== "Escape" || !event.currentTarget.open) return;
      event.preventDefault();
      event.stopPropagation();
      closeSettings(event.currentTarget);
    }}>
      <summary aria-label="사이드바 설정" title="사이드바 설정">
        <span>사이드바 설정</span>
        <SidebarGear />
      </summary>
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
      <button type="button" onClick={event => closeSettings(event.currentTarget.closest("details"))}>설정 닫기</button>
      {record.key === key && record.failed && <p role="status">이 브라우저에 사이드바 설정을 저장하지 못했습니다.</p>}
    </details>
    {visibleIds.map(id => {
      const forced = id === "shared" && forceShared || id === "cooperation" && forceCooperation;
      const hidden = layout.hidden.includes(id) && !forced;
      return <div className="shared-calendar-sidebar-slot" key={id} data-calendar-sidebar-widget={id}
        hidden={hidden}>
        {id === "shared" && !layout.hidden.includes(id) && summary &&
          (host ? createPortal(summary(true, cooperationVisible), host) : summary(false, cooperationVisible))}
        {id === "memo" ? <SettingsPanel.Provider value={settings}>{panels[id]}</SettingsPanel.Provider>
          : id === "cooperation" && hidden ? null : panels[id]}
      </div>;
    })}
  </aside>;
}
