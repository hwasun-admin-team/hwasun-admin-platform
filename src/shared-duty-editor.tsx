import { useId, useLayoutEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import { CalendarDrawerShell } from "./shared-duty-calendar-drawer-shell";
import { WorkflowActionIcon } from "./workflow-action-button";
import "./shared-duty-editor.css";

export const editorLabels = {
  schedule: "일정·반복", people: "담당·협조·공유", stages: "진행 단계·점 업무", parent: "상위 업무·연결 단계",
  budget: "지출·예산", classification: "분류·주관 팀·색상", notes: "메모·첨부",
} as const;
const icons = { schedule:"calendar", people:"help", stages:"checklist", parent:"parent", budget:"archive", classification:"settings", notes:"attach" } as const;
export type DutyEditorRow = { key: keyof typeof editorLabels; summary: string; fields: ReactNode; error?: string };
type Props = {
  title: "새 업무" | "업무 수정"; nameField: ReactNode; shapeField?: ReactNode; dates: string; rows: DutyEditorRow[];
  busy: boolean; canSave: boolean; error?: ReactNode; signature: string; onRestore: () => () => void;
  onClose: () => void; onSave: (event: FormEvent<HTMLFormElement>) => void; wrap?: (content: ReactNode) => ReactNode;
  onCancelConfirmation?:()=>void; preset?: boolean; requested?: {key: DutyEditorRow["key"]}; confirmation?: ReactNode;
};

// Changes in an open setting belong to this draft. Only the header submit writes the duty.
export function SharedDutyEditor(props: Props) {
  const id = useId();
  const [active, setActive] = useState<DutyEditorRow["key"]>();
  const [discard, setDiscard] = useState(false);
  const initial = useRef(props.signature);
  const restore = useRef<() => void>(undefined);
  const opener = useRef<HTMLButtonElement | null>(null);
  const form = useRef<HTMLFormElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const keep = useRef<HTMLButtonElement>(null);
  const originalScroll = useRef(0);
  const composing = useRef(false);
  const row = props.rows.find(item => item.key === active);
  const request = props.requested;
  function open(section: DutyEditorRow["key"], button?: HTMLButtonElement | null) {
    restore.current = props.onRestore();
    opener.current = button ?? form.current?.querySelector<HTMLButtonElement>(`[data-editor-row="${section}"]`) ?? null;
    originalScroll.current = form.current?.closest("dialog")?.scrollTop ?? 0;
    setActive(section);
  }
  useLayoutEffect(() => {
    if (request) open(request.key);
  }, [request]);
  useLayoutEffect(() => {
    if (active) {
      heading.current?.focus({ preventScroll: true });
      form.current?.closest("dialog")?.scrollTo({ top: 0 });
    } else if (opener.current) {
      form.current?.closest("dialog")?.scrollTo({ top: originalScroll.current });
      opener.current.focus({ preventScroll: true });
      opener.current = null;
    }
  }, [active]);
  useLayoutEffect(() => { if (discard) keep.current?.focus(); }, [discard]);
  function finish(accept: boolean) {
    if (accept && (row?.error || !form.current?.reportValidity())) return;
    if (!accept) restore.current?.();
    restore.current = undefined;
    setActive(undefined);
  }
  function close() {
    if (props.busy || composing.current) return;
    if (props.confirmation) props.onCancelConfirmation?.();
    else if (row) finish(false);
    else if (discard) setDiscard(false);
    else if (props.signature !== initial.current) setDiscard(true);
    else props.onClose();
  }
  const contents = <form ref={form} id={id} className="shared-duty-form duty-editor-form"
    onCompositionStart={() => { composing.current = true; }} onCompositionEnd={() => { composing.current = false; }}
    onKeyDown={e => { if (e.key === "Enter" && (e.nativeEvent.isComposing || composing.current)) e.stopPropagation(); }}
    onSubmit={e => { e.preventDefault(); if (!composing.current && !props.busy && !discard && !props.confirmation) {
      if (row) finish(true); else if (props.canSave) props.onSave(e);
    } }}>
    {props.error}
    {discard && <section role="alertdialog" aria-label="작성 중인 변경" className="duty-editor-confirm">
      <p>저장하지 않은 변경을 버리고 닫을까요?</p>
      <button type="button" ref={keep} onClick={() => setDiscard(false)}>계속 작성</button>
      <button type="button" onClick={props.onClose}>변경 버리기</button>
    </section>}
    {props.confirmation}
    <fieldset disabled={props.busy || discard || !!props.confirmation} aria-label="업무 기본 설정">
      <div hidden={!!row} className="duty-editor-main">
        {props.nameField}
        {props.rows.some(item => item.key === "schedule") && <button type="button" className="duty-editor-date"
          aria-label={`일정 변경 · ${props.dates}`} onClick={e => open("schedule",e.currentTarget)}>
          <WorkflowActionIcon icon="calendar" />{props.dates}</button>}
        {props.shapeField}
        <div className="duty-editor-rows">{props.rows.map(item => <button type="button" key={item.key}
          data-editor-row={item.key} aria-label={editorLabels[item.key]} aria-describedby={id + "-" + item.key} aria-expanded={false}
          onClick={e => open(item.key,e.currentTarget)}>
          <WorkflowActionIcon icon={icons[item.key]} /><span>{editorLabels[item.key]}</span><small id={id + "-" + item.key} title={item.summary}>{item.summary}</small><WorkflowActionIcon icon="expand" />
        </button>)}</div>
      </div>
      {row && <section className="duty-editor-section" aria-label={editorLabels[row.key] + " 설정"}>
        <h3 tabIndex={-1} ref={heading}>{editorLabels[row.key]}</h3>
        {row.fields}
        {row.error && <p role="alert">{row.error}</p>}
        <div className="duty-editor-section-actions"><button type="button" onClick={() => finish(false)}>취소</button>
          <button type="button" disabled={!!row.error || props.busy} onClick={() => finish(true)}>적용</button></div>
      </section>}
    </fieldset>
  </form>;
  return <CalendarDrawerShell title={props.title} taskDetail onClose={close} onEscape={close} blocked={props.busy}
    editorAction={!props.preset && <button type="submit" form={id} className="shared-duty-primary" disabled={!props.canSave || !!row || props.busy || discard || !!props.confirmation}>저장</button>}>
    {props.wrap ? props.wrap(contents) : contents}
  </CalendarDrawerShell>;
}

export function dutyDateSummary(start?: string | null, end?: string | null) {
  const fmt = (date: string) => date.slice(5).replace(/^(\d\d)-(\d\d)$/, (_, m, d) => Number(m) + "월 " + Number(d) + "일");
  return start && end && start !== end ? fmt(start) + " – " + fmt(end) : start || end ? fmt((start || end)!) : "날짜 미정";
}
export function DutyShapeField({ value, disabled, onChange }: { value: "bar" | "dot"; disabled?: boolean; onChange?: (shape: "bar" | "dot") => void }) {
  return <div className="shared-duty-register-shapes" role="group" aria-label="캘린더 표시 방식">
    {(["bar","dot"] as const).map(shape => <button type="button" key={shape} disabled={disabled || !onChange}
      aria-pressed={value === shape} onClick={() => onChange?.(shape)}>{shape === "bar" ? "띠 업무" : "점 업무"}</button>)}
  </div>;
}
