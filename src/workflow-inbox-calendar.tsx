import { createContext, useContext, useEffect, useState, type RefObject } from "react";
import { opsDate, opsUUID } from "./operations-model";
import "./workflow-inbox-calendar.css";

type Dates = Record<string, string>;
const emptyDates: Dates = {};

function readDates(prefix: string): Dates {
  const dates: Dates = {};
  for (let i = 0; i < localStorage.length; i++) {
    const key = localStorage.key(i);
    if (!key?.startsWith(prefix)) continue;
    const id = key.slice(prefix.length), day = localStorage.getItem(key);
    if (opsUUID(id) && opsDate(day)) dates[id] = day;
  }
  return dates;
}

export function useInboxFollowUps(scope?: string) {
  const key = scope && scope + ":personal-dot-followup:";
  const [saved, setSaved] = useState<{ key: string; dates: Dates }>();
  useEffect(() => {
    if (!key) return;
    const prefix = key;
    function load() {
      try { setSaved({ key: prefix, dates: readDates(prefix) }); }
      catch { setSaved(undefined); }
    }
    function changed(event: StorageEvent) { if (event.key === null || event.key.startsWith(prefix)) load(); }
    load();
    window.addEventListener("storage", changed);
    return () => window.removeEventListener("storage", changed);
  }, [key]);
  function save(id: string, day: string): boolean {
    if (!key || !opsUUID(id) || day && !opsDate(day)) return false;
    try {
      if (day) localStorage.setItem(key + id, day);
      else localStorage.removeItem(key + id);
      setSaved({ key, dates: readDates(key) });
      return true;
    } catch { return false; }
  }
  return { dates: saved && saved.key === key ? saved.dates : emptyDates, save };
}

export type InboxCalendar = {
  showReceived?: RefObject<(() => void) | null>;
  showHandoffs?: RefObject<(() => void) | null>;
  target: (kind: "dot" | "duty", id: string) => { date: string; reveal: (fallback?: () => void) => void } | undefined;
  followUpTarget: (id: string, date: string) => (() => void) | undefined;
  followUps: ReturnType<typeof useInboxFollowUps>;
  detailHost?: HTMLDivElement | null;
};
export const InboxCalendarContext = createContext<InboxCalendar | null>(null);

export function InboxFollowUp({ id }: { id: string }) {
  const calendar = useContext(InboxCalendarContext);
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState("");
  const [notice, setNotice] = useState("");
  if (!calendar) return null;
  const day = calendar.followUps.dates[id];
  const locate = day ? calendar.followUpTarget(id, day) : undefined;
  function save(value: string) {
    if (!calendar?.followUps.save(id, value)) {
      setNotice("이 브라우저에 후속 날짜를 저장하지 못했습니다. 저장 권한과 날짜를 확인해 주세요.");
      return;
    }
    setEditing(false);
    setNotice(value ? "내 후속 날짜를 저장했습니다." : "내 후속 날짜를 지웠습니다.");
  }
  return <div className="workflow-inbox-followup">
    {!editing ? <>{locate && <button type="button" onClick={locate}>내 후속일 {day}</button>}
      <button type="button" onClick={() => { setDraft(day ?? ""); setNotice(""); setEditing(true); }}>
      {locate ? "후속일 변경" : day ? "내 후속일 " + day + " 변경" : "내 후속일 지정"}
    </button></> : <form onSubmit={event => { event.preventDefault(); if (opsDate(draft)) save(draft); }}>
      <label>내 후속일<input type="date" min="1900-01-01" max="2200-12-31" required value={draft}
        onChange={event => setDraft(event.currentTarget.value)} /></label>
      <small>이 기기의 내 캘린더에만 표시됩니다.</small>
      <div><button type="submit" disabled={!opsDate(draft)}>후속일 저장</button>
        {day && <button type="button" onClick={() => save("")}>후속일 지우기</button>}
        <button type="button" onClick={() => { setEditing(false); setNotice(""); }}>취소</button></div>
    </form>}
    {notice && <p role="status">{notice}</p>}
  </div>;
}
