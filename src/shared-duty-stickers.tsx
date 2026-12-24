import { useLayoutEffect, useMemo, useRef, useState } from "react";
import { calendarNotes, NoteCard, NoteList, NotePin, useNotePins } from "./shared-duty-note-list";
import type { SharedDuty } from "./shared-staff-duty-api";
import { seoulToday } from "./directory-presentation";
import { stickerColors, type Sticker, type useCalendarMemos } from "./shared-duty-calendar-memos";
import { WorkflowActionIcon } from "./workflow-action-button";
import { StickerEditor } from "./shared-duty-sticker-editor";
import "./shared-duty-stickers.css";

type Props = {
  tasks: readonly SharedDuty[];
  openTask?: (id: string, childIndex: undefined, opener: HTMLElement) => void;
  canRemoveTaskMemo?: (task: SharedDuty) => boolean;
  removeTaskMemo?: (task: SharedDuty) => Promise<boolean>;
  memo: ReturnType<typeof useCalendarMemos>;
  openDay: (date: string, opener: HTMLButtonElement) => void;
};

function blankSticker(): Sticker {
  return { id: crypto.randomUUID(), text: "", color: "yellow", createdAt: new Date().toISOString(), revision: 0 };
}

export function CalendarStickers({ memo, openDay, tasks, openTask, canRemoveTaskMemo, removeTaskMemo }: Props) {
  const scope = memo.scope!;
  const key = "hwasun:calendar-sticker:" + scope.projectId + ":" + scope.userId;
  const [draft, setDraft] = useState(() => {
    let lastOpened: string | null = null;
    try { lastOpened = localStorage.getItem(key); } catch { /* Use the newest note. */ }
    return memo.stickers?.find(note => note.id === lastOpened) ?? memo.stickers?.[0] ?? blankSticker();
  });
  const [expanded, setExpanded] = useState(false);
  const [panel, setPanel] = useState<"options" | "delete" | "list" | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const field = useRef<HTMLDivElement>(null);
  const [reset, setReset] = useState(0);
  const listButton = useRef<HTMLButtonElement>(null);
  const original = memo.stickers?.find(note => note.id === draft.id);
  const hasContent = !!draft.text.trim() || !!draft.content?.images.length;
  const dirty = original ? draft.text !== original.text || draft.color !== original.color || draft.content !== original.content : hasContent;
  const tooLong = draft.text.length > 1000;
  const pins = useNotePins(key + ":pins");
  const items = useMemo(() => calendarNotes(memo.stickers ?? [], memo.notes, tasks), [memo.stickers, memo.notes, tasks]);
  const active = items.find(item => item.id === draft.id);
  const pinned = pins.ids.flatMap(id => items.find(item => item.id === id && (!expanded || id !== draft.id)) ?? []);
  const date = seoulToday(new Date(draft.createdAt));

  function show(note: Sticker) {
    setReset(n => n + 1);
    setDraft(note);
    setPanel(null);
    setError("");
    if (note.revision) {
      try { localStorage.setItem(key, note.id); } catch { /* Selection lasts for this session. */ }
    }
  }

  function select(item: typeof items[number]) {
    setPanel(null);
    const target = item.target;
    if (typeof target === "string") openDay(target, listButton.current!);
    else if ("assigneeId" in target) openTask?.(target.id, undefined, listButton.current!);
    else {
      setExpanded(true);
      show(target);
      requestAnimationFrame(() => field.current?.focus());
    }
  }

  async function removeItem(item: typeof items[number]) {
    const target = item.target;
    if (typeof target === "string") await memo.save(target, null, item.text);
    else if ("assigneeId" in target) {
      if (!await removeTaskMemo?.(target)) throw new Error("업무 메모를 삭제하지 못했습니다.");
      setPanel(null);
    } else {
      await memo.saveSticker(target, true);
      if (draft.id === target.id) show(memo.stickers?.find(note => note.id !== target.id) ?? blankSticker());
    }
    pins.setPinned(item.id, false);
  }

  async function commit(action: "save" | "remove" | "temporary" = "save") {
    if (saving) return false;
    setSaving(true);
    setError("");
    try {
      const content = draft.content ?? { blocks: [draft.text], images: [] };
      const saved = await memo.saveSticker({
        ...draft, content: { blocks: content.blocks, images: content.images, temporary: action === "temporary" },
      }, action === "remove");
      if (action === "remove") pins.setPinned(draft.id, false);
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
    if (dirty && (!hasContent || tooLong || !await commit())) return;
    if (list) setPanel("list");
    else {
      setExpanded(true);
      show(blankSticker());
      requestAnimationFrame(() => field.current?.focus());
    }
  }

  useLayoutEffect(() => {
    if (!expanded && !saving && !panel) return;
    memo.setEditingSticker(true);
    return () => memo.setEditingSticker(false);
  }, [memo.setEditingSticker, expanded, saving, panel]);

  const cannotSwitch = memo.blocked || saving || (dirty && (!hasContent || tooLong));

  async function closeEditor() {
    if (cannotSwitch || !expanded) return;
    if (dirty && !await commit("temporary")) return;
    if (!hasContent) show(blankSticker());
    setPanel(null);
    setError("");
    setExpanded(false);
    requestAnimationFrame(() => listButton.current?.focus());
  }

  function resume() {
    setExpanded(true);
    requestAnimationFrame(() => field.current?.focus());
  }
  return <><section className="duty-sticker" inert={memo.blocked && !expanded} data-paper={draft.color} aria-label="스티커 메모">
    <h4>
      <button type="button" aria-label="새 스티커 메모" title="새 스티커 메모" disabled={!memo.stickers || cannotSwitch}
        onClick={() => void switchNote(false)}><WorkflowActionIcon icon="add" /></button>
      <button type="button" className="duty-sticker-heading" data-disclosure="" aria-expanded={expanded}
        aria-label={expanded ? "스티커 메모 접기" : "스티커 메모 열기"}
        disabled={!memo.stickers || saving || (expanded && cannotSwitch)}
        onClick={() => expanded ? void closeEditor() : resume()}>스티커 메모</button>
      {expanded ? <button type="button" aria-label="메모 색상 및 삭제" title="메모 색상 및 삭제" aria-expanded={panel === "options"}
        disabled={!memo.stickers || saving} onClick={() => setPanel(panel === "options" ? null : "options")}>
        <WorkflowActionIcon icon="more" />
      </button> : <button type="button" ref={listButton} aria-label="메모 목록" title="메모 목록" aria-haspopup="dialog"
        onClick={() => void switchNote(true)}><WorkflowActionIcon icon="more" /></button>}
      {expanded && <button type="button" className="duty-sticker-close" title="임시저장 후 닫기" aria-label="임시저장 후 닫기"
        disabled={cannotSwitch} onClick={() => void closeEditor()}><WorkflowActionIcon icon="close" /></button>}
    </h4>
    {expanded && <>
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
      <button type="button" disabled={memo.blocked || saving} onClick={() => void commit("remove")}>삭제 확인</button>
    </div>}
    {memo.stickers ? <StickerEditor key={reset} draft={draft} field={field} disabled={saving || panel === "delete"}
      loading={setSaving} report={setError} onChange={next => { setDraft(next); setPanel(null); setError(""); }} />
      : <p>스티커 저장 기능을 준비 중입니다.</p>}
    {tooLong && <p role="alert">내용을 1,000자 이내로 줄여 주세요.</p>}
    {dirty && !hasContent && panel !== "delete" && <p>내용을 입력하거나 더보기에서 메모를 삭제해 주세요.</p>}
    {error && <p role="alert">{error}</p>}
    {(dirty || original?.content?.temporary) && panel !== "delete" && <div className="duty-sticker-actions">
      {dirty && <button type="button" disabled={saving} onClick={() => show(original ?? blankSticker())}>취소</button>}
      <button type="button" disabled={memo.blocked || saving || !hasContent || tooLong} onClick={() => void commit()}>{saving ? "저장 중" : "저장"}</button>
    </div>}
    <div className="duty-sticker-bottom">
      <button type="button" ref={listButton} aria-haspopup="dialog" disabled={cannotSwitch || panel === "delete"}
        onClick={() => void switchNote(true)}><WorkflowActionIcon icon="checklist" />메모 목록 {items.length}</button>
      {active && pins.ids.includes(active.id) && <NotePin item={active} pins={pins} />}
      {original && <time title="작성일" dateTime={date}>{date.replaceAll("-", ".")}</time>}
    </div>
    </>}
    {panel === "list" && <NoteList items={items} pins={pins} close={() => setPanel(null)} select={select}
      canRemove={({ target }) => typeof target === "string" || !("assigneeId" in target) ||
        !!removeTaskMemo && !target.completedAt && !!canRemoveTaskMemo?.(target)}
      remove={removeItem} />}
  </section>
  {pinned.length > 0 && <section className="duty-note-pinned" aria-label="고정한 메모">
    {pinned.map(item => <NoteCard key={item.id} item={item} pins={pins} disabled={cannotSwitch || panel === "delete"}
      select={async next => { if (!dirty || await commit()) select(next); }} />)}
  </section>}
  </>;
}
