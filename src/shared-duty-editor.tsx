import { useId, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { CalendarDrawerShell } from "./shared-duty-calendar-drawer-shell";
import { WorkflowActionIcon } from "./workflow-action-button";
import { RegistrationHelp, RegistrationSteps } from "./shared-duty-registration-guide";
import "./shared-duty-editor.css";

export const editorLabels = {
  schedule: "일정·반복", people: "담당·협조·공유", stages: "진행 단계·세부 할 일", parent: "세부 할 일·상위 업무",
  budget: "지출·예산", classification: "분류·주관 팀·색상", notes: "메모·첨부",
} as const;
const icons = { schedule:"calendar", people:"help", stages:"checklist", parent:"parent", budget:"archive", classification:"settings", notes:"attach" } as const;
export type DutyEditorRow = { key: keyof typeof editorLabels; summary: string; fields: ReactNode; error?: string };
type Props = {
  title: "새 업무" | "업무 수정"; nameField: ReactNode; shapeField?: ReactNode; dates: string; rows: DutyEditorRow[];
  busy: boolean; canSave: boolean; error?: ReactNode; signature: string; onRestore: () => () => void;
  onClose: () => void; onSave: () => void; wrap?: (content: ReactNode) => ReactNode;
  onCancelConfirmation?:()=>void; preset?: boolean; requested?: {key: DutyEditorRow["key"]}; confirmation?: ReactNode;
};

// Changes in an open setting belong to this draft. Only the header submit writes the duty.
export function SharedDutyEditor(props: Props) {
  const id = useId();
  const [active, setActive] = useState<DutyEditorRow["key"]>();
  const initial = useRef(props.signature);
  const restore = useRef<() => void>(undefined);
  const opener = useRef<HTMLButtonElement | null>(null);
  const form = useRef<HTMLFormElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const originalScroll = useRef(0);
  const composing = useRef(false);
  const row = props.rows.find(item => item.key === active);
  const label = (key: DutyEditorRow["key"]) => {
    if (props.title === "업무 수정") {
      if (key === "stages") return "진행 단계·점 업무";
      if (key === "parent") return "상위 업무·연결 단계";
    }
    return editorLabels[key];
  };
  const isNew = props.title === "새 업무";
  const next = isNew && row ? props.rows[props.rows.indexOf(row) + 1] : undefined;
  const request = props.requested;
  function open(section: DutyEditorRow["key"], button?: HTMLButtonElement | null) {
    restore.current = props.onRestore();
    if (!row) {
      opener.current = button ?? form.current?.querySelector<HTMLButtonElement>(`[data-editor-row="${section}"]`) ?? null;
      originalScroll.current = form.current?.closest("dialog")?.scrollTop ?? 0;
    }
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
  function validSettings() {
    const pending = form.current?.querySelector<HTMLElement>(
      "[data-editor-pending] button, [data-editor-pending] input[data-parent-focus], [data-editor-pending][tabindex]");
    if (pending) { pending.focus(); return false; }
    return !row?.error && form.current?.reportValidity();
  }
  function finish(accept: boolean) {
    if (accept && !validSettings()) return;
    if (!accept) restore.current?.();
    restore.current = undefined;
    setActive(undefined);
  }
  // Moving between sections applies only this draft. Escape still rolls back just the open section.
  function move(key?: DutyEditorRow["key"], button?: HTMLButtonElement) {
    if (key === active || props.busy || props.confirmation || composing.current) return;
    if (!key) { finish(true); return; }
    if (!row || validSettings()) open(key, button);
  }
  function escape() {
    if (props.confirmation) props.onCancelConfirmation?.();
    else if (row && props.signature === initial.current) finish(false);
    else props.onClose();
  }
  function saveDraft() {
    if (composing.current || props.busy || props.confirmation || !props.canSave || !validSettings()) return;
    props.onSave();
  }
  const contents = <form ref={form} id={id} className="shared-duty-form duty-editor-form" data-registration={isNew || undefined}
    onCompositionStart={() => { composing.current = true; }} onCompositionEnd={() => { composing.current = false; }}
    onKeyDown={event => {
      // Date pickers inside the form use a separate native dialog through a React portal.
      if (event.defaultPrevented || !event.currentTarget.contains(event.target as Node)) return;
      if (event.nativeEvent.isComposing || composing.current || event.nativeEvent.keyCode === 229) {
        if (event.key === "Enter") event.stopPropagation();
        return;
      }
      if (event.key === "Escape" && row && !props.busy && !props.confirmation) {
        event.preventDefault();
        event.stopPropagation();
        finish(false);
      }
    }}
    onSubmit={e => { e.preventDefault(); if (!composing.current && !props.busy && !props.confirmation) {
      if (row) finish(true); else saveDraft();
    } }}>
    {props.error}
    {props.confirmation}
    <fieldset disabled={props.busy || !!props.confirmation} aria-label="업무 기본 설정">
      {isNew && <RegistrationSteps rows={props.rows} active={active} label={label} select={move} />}
      <div hidden={!!row} className="duty-editor-main">
        {props.nameField}
        {props.rows.some(item => item.key === "schedule") && <button type="button" className="duty-editor-date"
          aria-label={`일정 변경 · ${props.dates}`} onClick={e => open("schedule",e.currentTarget)}>
          <WorkflowActionIcon icon="calendar" />{props.dates}</button>}
        {props.shapeField}
        <div className="duty-editor-rows">{props.rows.map(item => <button type="button" key={item.key}
          data-editor-row={item.key} aria-label={label(item.key)} aria-describedby={id + "-" + item.key} aria-expanded={false}
          onClick={e => open(item.key,e.currentTarget)}>
          <WorkflowActionIcon icon={icons[item.key]} /><span>{label(item.key)}</span><small id={id + "-" + item.key} title={item.summary}>{item.summary}</small><WorkflowActionIcon icon="expand" />
        </button>)}</div>
      </div>
      {row && <section key={row.key} className="duty-editor-section" aria-label={label(row.key) + " 설정"}>
        <h3 tabIndex={-1} ref={heading}>{label(row.key)}</h3>
        {isNew && <RegistrationHelp section={row.key} />}
        {row.fields}
        {row.error && <p role="alert">{row.error}</p>}
        <div className="duty-editor-section-actions"><button type="button" onClick={() => finish(false)}>취소</button>
          <button type="button" disabled={!!row.error || props.busy} onClick={() => finish(true)}>적용</button>
          {next && <button type="button" disabled={!!row.error || props.busy} onClick={() => move(next.key)}>
            다음<span className="duty-next-label"> · {label(next.key).split("·")[0]}</span><span aria-hidden="true"> →</span>
          </button>}</div>
      </section>}
    </fieldset>
  </form>;
  return <CalendarDrawerShell title={props.title} taskDetail onClose={props.confirmation ? escape : props.onClose} onEscape={escape} blocked={props.busy}
    draft={{dirty: !props.confirmation && props.signature !== initial.current, label: "저장하고 닫기",
      canSave: !props.preset && props.canSave && !row?.error, save: saveDraft}}
    editorBack={isNew && row && !props.confirmation && !props.preset ? () => move() : undefined}
    editorAction={!props.preset && <button type="submit" form={id} className="shared-duty-primary" disabled={!props.canSave || !!row || props.busy || !!props.confirmation}>저장</button>}>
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
