import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { seoulToday } from "./directory-presentation";
import { dutyCalendarInterval } from "./shared-duty-calendar-layout";
import type { SharedDuty } from "./shared-staff-duty-api";
import type { Sticker } from "./shared-duty-calendar-memos";
import { WorkflowActionIcon } from "./workflow-action-button";

type NoteItem = {
  id: string;
  title: string;
  text: string;
  date: string;
  color: string;
  kind: "스티커" | "임시저장" | "날짜 메모" | "띠 업무" | "점 업무";
  target: Sticker | SharedDuty | string;
};

export function calendarNotes(stickers: readonly Sticker[], dates: ReadonlyMap<string, string>, tasks: readonly SharedDuty[]) {
  const items: NoteItem[] = [];
  for (const note of stickers) {
    items.push({ id: note.id, title: "", text: note.text || "이미지 메모", kind: note.content?.temporary ? "임시저장" : "스티커", color: note.color,
      date: seoulToday(new Date(note.createdAt)), target: note });
  }
  for (const [date, text] of dates) {
    items.push({ id: "day:" + date, title: date.replace(/^(\d+)-(\d+)-(\d+)$/, "$1년 $2월 $3일"),
      date, text, kind: "날짜 메모", color: "day", target: date });
  }
  for (const task of tasks) {
    const text = task.metadata?.memo;
    if (!text?.trim()) continue;
    const shape = dutyCalendarInterval(task)?.shape ?? (task.calendar?.importance === "low" ? "dot" : "bar");
    items.push({ id: "task:" + task.id, title: task.title, text, kind: shape === "dot" ? "점 업무" : "띠 업무",
      color: "day", date: task.calendar?.startOn ?? task.dueOn ?? "", target: task });
  }
  return items.sort((a, b) => b.date.localeCompare(a.date));
}

function readPins(key: string): string[] {
  try {
    const ids: unknown = JSON.parse(localStorage.getItem(key) ?? "[]");
    return Array.isArray(ids) ? [...new Set(ids.filter(id => typeof id === "string"))] : [];
  } catch { return []; }
}

export function useNotePins(key: string) {
  const [ids, setIds] = useState(() => readPins(key));
  const [temporary, setTemporary] = useState(false);
  useEffect(() => {
    function refresh(event: StorageEvent) {
      if (event.key === key || event.key === null) setIds(readPins(key));
    }
    window.addEventListener("storage", refresh);
    return () => window.removeEventListener("storage", refresh);
  }, [key]);
  function setPinned(id: string, pinned: boolean) {
    const others = (temporary ? ids : readPins(key)).filter(value => value !== id);
    const next = pinned ? [id, ...others] : others;
    try { localStorage.setItem(key, JSON.stringify(next)); setTemporary(false); }
    catch { setTemporary(true); }
    setIds(next);
  }
  return { ids, setPinned, temporary };
}

type Pins = ReturnType<typeof useNotePins>;
export function NotePin({ item, pins, disabled }: { item: NoteItem; pins: Pins; disabled?: boolean }) {
  const pinned = pins.ids.includes(item.id);
  const label = pinned ? "사이드바 고정 해제" : "사이드바에 고정";
  return <button className="duty-note-pin" type="button" disabled={disabled} aria-pressed={pinned}
    title={label} aria-label={label + " · " + (item.title || item.text.slice(0, 32))}
    onClick={() => pins.setPinned(item.id, !pinned)}>
    <svg viewBox="0 0 24 24" width="17" height="17" aria-hidden="true">
      <path d="M8 3h8l-1 6 3 4v2H6v-2l3-4-1-6Z M12 15v6" fill={pinned ? "currentColor" : "none"}
        stroke="currentColor" strokeWidth="1.7" strokeLinejoin="round" strokeLinecap="round" />
    </svg>
  </button>;
}

type CardProps = { item: NoteItem; pins: Pins; select: (item: NoteItem) => void; disabled?: boolean };
export function NoteCard({ item, pins, select, disabled, children }: CardProps & { children?: React.ReactNode }) {
  return <article className="duty-note-card" data-paper={item.color} aria-label={item.title || item.text.slice(0, 32)}>
    <div className="duty-note-top">
      <NotePin item={item} pins={pins} disabled={disabled} />
      <small>{item.kind}</small>
      {children ?? <time dateTime={item.date}>{item.date}</time>}
    </div>
    <button type="button" className="duty-note-open" disabled={disabled} onClick={() => select(item)}>
      {item.title && <strong>{item.title}</strong>}
      {typeof item.target !== "string" && "content" in item.target && !!item.target.content?.images.length &&
        <span className="duty-note-thumbs">{item.target.content.images.map((src, index) =>
          <img key={index} src={src} loading="lazy" alt="" />)}</span>}
      <span>{item.text}</span>
    </button>
  </article>;
}

type ListProps = Pick<CardProps, "pins" | "select"> & {
  items: NoteItem[];
  close: () => void;
  canRemove: (item: NoteItem) => boolean;
  remove: (item: NoteItem) => Promise<void>;
};

export function NoteList({ items, pins, select, close, canRemove, remove }: ListProps) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [query, setQuery] = useState("");
  const [options, setOptions] = useState<string | null>(null);
  const [confirm, setConfirm] = useState<NoteItem | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  useLayoutEffect(() => {
    const node = dialog.current!;
    node.showModal();
    node.querySelector("input")?.focus();
    return () => node.close();
  }, []);
  const results = items.filter(item => [item.title, item.kind, item.text, item.date].join(" ")
    .toLowerCase().includes(query.trim().toLowerCase()));

  function cancel() {
    if (saving) return;
    if (confirm) { setConfirm(null); setError(""); }
    else if (options) setOptions(null);
    else close();
  }

  async function deleteNote(item: NoteItem) {
    setSaving(true);
    setError("");
    try {
      await remove(item);
      setConfirm(null);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "삭제하지 못했습니다. 다시 시도해 주세요.");
    } finally {
      setSaving(false);
    }
  }

  return createPortal(<dialog className="duty-note-list" aria-label="메모 목록" ref={dialog}
    onCancel={event => { event.preventDefault(); cancel(); }}>
    <header><h2>메모 목록</h2>
      <button type="button" aria-label="목록 닫기" disabled={saving} onClick={close}><WorkflowActionIcon icon="close" /></button>
    </header>
    {pins.temporary && <p role="status">현재 창에서만 고정됩니다.</p>}
    {confirm ? <div className="duty-note-confirm">
      <strong>{confirm.title || confirm.text.slice(0, 60)}</strong>
      <p>{confirm.id.startsWith("task:") ? "이 업무의 메모 내용만 삭제할까요?" : "이 메모를 삭제할까요?"}</p>
      {error && <p role="alert">{error}</p>}
      <div><button type="button" disabled={saving} onClick={cancel}>취소</button>
        <button type="button" disabled={saving} onClick={() => void deleteNote(confirm)}>삭제 확인</button></div>
    </div> : <>
      <input type="search" aria-label="메모 검색" placeholder="업무명, 내용 또는 날짜 검색" value={query}
        onChange={event => { setOptions(null); setQuery(event.currentTarget.value); }} />
      <div className="duty-note-results">
        {!results.length && <p>{query.trim() ? "검색 결과가 없습니다." : "저장한 메모가 없습니다."}</p>}
        {results.map(item => <NoteCard key={item.id} item={item} pins={pins} select={select}>
          <button type="button" className="duty-note-more" aria-label="메모 더보기" aria-expanded={options === item.id}
            title="메모 더보기" onClick={() => setOptions(options === item.id ? null : item.id)}>
            {item.date && <time dateTime={item.date}>{item.date}</time>}
            <WorkflowActionIcon icon="more" />
          </button>
          {options === item.id && <div className="duty-note-popover">
            {canRemove(item) ? <button type="button" onClick={() => { setOptions(null); setConfirm(item); }}>
              <WorkflowActionIcon icon="trash" />메모 삭제</button> : <small>읽기 전용 메모</small>}
          </div>}
        </NoteCard>)}
      </div>
    </>}
  </dialog>, document.body);
}
