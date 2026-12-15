import { useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { seoulToday } from "./directory-presentation";
import { stickerColors, type Sticker, type useCalendarMemos } from "./shared-duty-calendar-memos";
import { WorkflowActionIcon } from "./workflow-action-button";
import "./shared-duty-stickers.css";

type Props = {
  memo: ReturnType<typeof useCalendarMemos>;
  openDay: (date: string, opener: HTMLButtonElement) => void;
};

function blankSticker(): Sticker {
  return { id: crypto.randomUUID(), text: "", color: "yellow", createdAt: new Date().toISOString(), revision: 0 };
}

function NoteList({ memo, select, close }: {
  memo: Props["memo"];
  select: (note: Sticker | string) => void;
  close: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [query, setQuery] = useState("");
  useLayoutEffect(() => {
    const node = dialog.current!;
    node.showModal();
    node.querySelector("input")?.focus();
    return () => node.close();
  }, []);
  const items = [
    ...(memo.stickers ?? []).map(note => ({ id: note.id, date: seoulToday(new Date(note.createdAt)),
      text: note.text, color: note.color, target: note as Sticker | string })),
    ...Array.from(memo.notes, ([date, text]) => ({ id: date, date, text, color: "day", target: date })),
  ].filter(item => (item.text + " " + item.date).toLowerCase().includes(query.trim().toLowerCase()))
    .sort((a, b) => b.date.localeCompare(a.date));

  return createPortal(<dialog className="duty-note-list" aria-label="메모 목록" ref={dialog}
    onCancel={event => { event.preventDefault(); close(); }}>
    <header><h2>메모 목록</h2>
      <button type="button" aria-label="목록 닫기" onClick={close}><WorkflowActionIcon icon="close" /></button>
    </header>
    <input type="search" aria-label="메모 검색" placeholder="내용 또는 날짜 검색" value={query}
      onChange={event => setQuery(event.currentTarget.value)} />
    <div className="duty-note-results">
      {!items.length && <p>{query.trim() ? "검색 결과가 없습니다." : "저장한 메모가 없습니다."}</p>}
      {items.map(item => <button key={item.id} type="button" data-paper={item.color} onClick={() => select(item.target)}>
        <span><small>{item.color === "day" ? "날짜 메모" : "스티커"}</small>
          <time dateTime={item.date}>{item.date}</time></span>
        <span>{item.text}</span>
      </button>)}
    </div>
  </dialog>, document.body);
}

export function CalendarStickers({ memo, openDay }: Props) {
  const scope = memo.scope!;
  const key = "hwasun:calendar-sticker:" + scope.projectId + ":" + scope.userId;
  const [draft, setDraft] = useState(() => {
    let pinned: string | null = null;
    try { pinned = localStorage.getItem(key); } catch { /* Use the newest note. */ }
    return memo.stickers?.find(note => note.id === pinned) ?? memo.stickers?.[0] ?? blankSticker();
  });
  const [panel, setPanel] = useState<"options" | "delete" | "list" | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const field = useRef<HTMLTextAreaElement>(null);
  const listButton = useRef<HTMLButtonElement>(null);
  const original = memo.stickers?.find(note => note.id === draft.id);
  const dirty = original ? draft.text !== original.text || draft.color !== original.color : !!draft.text.trim();
  const count = (memo.stickers?.length ?? 0) + memo.notes.size;
  const date = seoulToday(new Date(draft.createdAt));

  function show(note: Sticker) {
    setDraft(note);
    setPanel(null);
    setError("");
    if (note.revision) {
      try { localStorage.setItem(key, note.id); } catch { /* Selection lasts for this session. */ }
    }
  }

  async function commit(remove = false) {
    if (saving) return false;
    setSaving(true);
    setError("");
    try {
      const saved = await memo.saveSticker(draft, remove);
      show(saved ?? memo.stickers?.find(note => note.id !== draft.id) ?? blankSticker());
      return true;
    } catch (problem) {
      setError(problem instanceof Error ? problem.message : "저장하지 못했습니다. 다시 시도해 주세요.");
      return false;
    } finally {
      setSaving(false);
    }
  }

  async function switchNote(list: boolean) {
    if (dirty && (!draft.text.trim() || !await commit())) return;
    if (list) setPanel("list");
    else {
      show(blankSticker());
      requestAnimationFrame(() => field.current?.focus());
    }
  }

  const cannotSwitch = saving || (dirty && !draft.text.trim());
  return <section className="duty-sticker" data-paper={draft.color} aria-label="스티커 메모">
    <h4>
      <button type="button" aria-label="새 스티커 메모" title="새 스티커 메모" disabled={!memo.stickers || cannotSwitch}
        onClick={() => void switchNote(false)}><WorkflowActionIcon icon="add" /></button>
      스티커 메모
      <button type="button" aria-label="메모 색상 및 삭제" title="메모 색상 및 삭제" aria-expanded={panel === "options"}
        disabled={!memo.stickers || saving} onClick={() => setPanel(panel === "options" ? null : "options")}>
        <WorkflowActionIcon icon="more" />
      </button>
    </h4>
    {panel === "options" && <>
      <div className="duty-sticker-colors" role="group" aria-label="메모 색상">
        {(Object.keys(stickerColors) as Sticker["color"][]).map(color =>
          <button type="button" key={color} data-paper={color} aria-label={stickerColors[color]} title={stickerColors[color]}
            aria-pressed={draft.color === color} onClick={() => { setDraft({ ...draft, color }); setPanel(null); }}>
            {draft.color === color && <WorkflowActionIcon icon="check" />}
          </button>)}
      </div>
      {original && <button className="duty-sticker-delete" type="button" onClick={() => setPanel("delete")}>
        <WorkflowActionIcon icon="trash" />메모 삭제</button>}
    </>}
    {panel === "delete" && <div className="duty-sticker-confirm">
      <p>이 메모를 삭제할까요?</p>
      <button type="button" disabled={saving} onClick={() => setPanel(null)}>취소</button>
      <button type="button" disabled={saving} onClick={() => void commit(true)}>삭제 확인</button>
    </div>}
    {memo.stickers ? <textarea aria-label="스티커 메모 내용" ref={field} rows={5} maxLength={1000}
      disabled={saving || panel === "delete"} value={draft.text} placeholder="메모를 입력하세요"
      onChange={event => { setDraft({ ...draft, text: event.currentTarget.value }); setPanel(null); }} />
      : <p>스티커 저장 기능을 준비 중입니다.</p>}
    {error && <p role="alert">{error}</p>}
    {dirty && panel !== "delete" && <div className="duty-sticker-actions">
      <button type="button" disabled={saving} onClick={() => show(original ?? blankSticker())}>취소</button>
      <button type="button" disabled={saving || !draft.text.trim()} onClick={() => void commit()}>{saving ? "저장 중" : "저장"}</button>
    </div>}
    <div className="duty-sticker-bottom">
      <button type="button" ref={listButton} aria-haspopup="dialog" disabled={cannotSwitch || panel === "delete"}
        onClick={() => void switchNote(true)}><WorkflowActionIcon icon="checklist" />메모 목록 {count}</button>
      {original && <time title="작성일" dateTime={date}>{date.replaceAll("-", ".")}</time>}
    </div>
    {panel === "list" && <NoteList memo={memo} close={() => setPanel(null)} select={target => {
      setPanel(null);
      if (typeof target === "string") openDay(target, listButton.current!);
      else {
        show(target);
        requestAnimationFrame(() => field.current?.focus());
      }
    }} />}
  </section>;
}
