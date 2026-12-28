import { useId, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { CalendarDrawerShell } from "./shared-duty-calendar-drawer-shell";
import { WorkflowActionIcon } from "./workflow-action-button";
import { RegistrationGuide, RegistrationTimeline } from "./shared-duty-registration-guide";
import "./shared-duty-editor.css";

export const editorLabels = {
  schedule: "일정·반복", people: "담당·협조·공유", stages: "진행 단계·점 업무·체크", parent: "체크리스트·상위 업무",
  budget: "지출·예산", classification: "분류·주관 팀·색상", notes: "메모·첨부",
} as const;
const icons = { schedule:"calendar", people:"help", stages:"checklist", parent:"parent", budget:"archive", classification:"settings", notes:"attach" } as const;
export type DutyEditorRow = { key: keyof typeof editorLabels; summary: string; fields: ReactNode; error?: string };
type Props = {
  title: "새 업무" | "업무 수정"; nameField: ReactNode; dates: string; dateNotice?: string; rows: DutyEditorRow[];
  shapeField?: ReactNode | ((open: (key: DutyEditorRow["key"], trigger: HTMLButtonElement) => void) => ReactNode);
  busy: boolean; canSave: boolean; error?: ReactNode; signature: string; onRestore: () => () => void;
  review?: ReactNode; initialDirty?: boolean; dutyTitle?: string; saveHint?: string; original?: boolean;
  onClose: () => void; onSave: () => void; wrap?: (content: ReactNode) => ReactNode;
  onCancelConfirmation?:()=>void; preset?: boolean; requested?: {key: DutyEditorRow["key"]}; confirmation?: ReactNode;
};

// Changes in an open setting belong to this draft. Both save buttons use the same form submission.
export function SharedDutyEditor(props: Props) {
  const id = useId();
  const [active, setActive] = useState<{ key: DutyEditorRow["key"]; signature: string; restore: () => void }>();
  const initial = useRef(props.signature);
  const opener = useRef<HTMLButtonElement | null>(null);
  const form = useRef<HTMLFormElement>(null);
  const start = useRef<HTMLButtonElement>(null);
  const [applied, setApplied] = useState<ReadonlySet<DutyEditorRow["key"]>>(new Set());
  const heading = useRef<HTMLHeadingElement>(null);
  const originalScroll = useRef(0);
  const composing = useRef(false);
  const registration = props.title === "새 업무" && !props.preset;
  const index = props.rows.findIndex(item => item.key === active?.key);
  const row = props.rows[index];
  const next = registration && row ? props.rows[index + 1] : undefined;
  const schedule = props.rows.find(item => item.key === "schedule");
  const saveFromSchedule = registration && row?.key === "schedule";
  // An unapplied edit may even match the original duty while differing from the last Apply.
  const unapplied = row && active?.signature !== props.signature;
  const label = (key: DutyEditorRow["key"]) => {
    if (props.title === "업무 수정") {
      if (key === "parent") return "상위 업무·연결 단계";
      if (key === "stages") return "진행 단계·점 업무";
    }
    return editorLabels[key];
  };
  const request = props.requested;
  function open(section: DutyEditorRow["key"], button?: HTMLButtonElement | null) {
    opener.current = button ?? form.current?.querySelector<HTMLButtonElement>(`[data-editor-row="${section}"]`) ?? null;
    originalScroll.current = form.current?.closest("dialog")?.scrollTop ?? 0;
    setActive({ key: section, signature: props.signature, restore: props.onRestore() });
  }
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
  // Direct links to budget or color also need the main row as their return target.
  useLayoutEffect(() => {
    if (request) open(request.key);
  }, [request]);
  function validSettings() {
    const pending = form.current?.querySelector<HTMLElement>(
      "[data-editor-pending] button, [data-editor-pending] input[data-parent-focus], [data-editor-pending][tabindex]");
    if (pending) { pending.focus(); return false; }
    return !row?.error && form.current?.reportValidity();
  }
  function applyCurrent() {
    if (composing.current || props.busy || props.confirmation || !validSettings()) return false;
    if (registration && row && unapplied) setApplied(current => new Set(current).add(row.key));
    return true;
  }
  function finish(accept: boolean) {
    if (accept && !applyCurrent()) return;
    if (!accept) active?.restore();
    setActive(undefined);
  }
  function backToDraft() {
    if (!saveFromSchedule || !unapplied) return finish(false);
    if (props.busy || props.confirmation || composing.current) return;
    // An invalid interval can stay in the local draft. It must never count as applied or be saved.
    if (row.error) {
      setApplied(current => {
        const next = new Set(current);
        next.delete("schedule");
        return next;
      });
    } else if (!applyCurrent()) return;
    setActive(undefined);
  }
  // A timeline jump applies just the open setting to the local draft. The new
  // setting gets its own restore point, so Cancel cannot undo previous steps.
  function move(key?: DutyEditorRow["key"], trigger?: HTMLButtonElement) {
    if (key === row?.key || composing.current || props.busy || props.confirmation) return;
    if (row && !applyCurrent()) {
      if (row.error) form.current?.querySelector<HTMLElement>(".duty-setting-error")?.focus();
      return;
    }
    if (key) open(key, trigger ?? start.current);
    else {
      opener.current = start.current;
      setActive(undefined);
    }
    originalScroll.current = 0;
  }
  function saveDraft() {
    if (composing.current || props.busy || props.confirmation || !props.canSave || !validSettings()) return;
    props.onSave();
  }
  const contents = <form ref={form} id={id} className="shared-duty-form duty-editor-form" data-registration={registration || undefined}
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
      {registration && <RegistrationTimeline rows={props.rows} current={row?.key} changed={!!unapplied}
        applied={applied} label={label} move={move} start={start} />}
      <div hidden={!!row} className="duty-editor-main">
        {props.nameField}
        {schedule && <button type="button" className="duty-editor-date"
          aria-label={`일정 변경 · ${props.dates}`} aria-description={registration ? schedule.summary : undefined}
          onClick={e => open("schedule",e.currentTarget)}>
          <WorkflowActionIcon icon="calendar" /><span>{props.dates}
            {registration && props.dates !== "날짜 미정" && <small>{schedule.summary}</small>}
          </span></button>}
        {registration && !row && schedule?.error && <p role="alert" className="duty-setting-error">일정을 확인하세요. {schedule.error}</p>}
        {props.dateNotice && <strong className="shared-calendar-holiday-name">{props.dateNotice}</strong>}
        {typeof props.shapeField === "function" ? props.shapeField(open) : props.shapeField}
        {registration && !row && props.review}
        <div className="duty-editor-rows">{props.rows.map(item => <button type="button" key={item.key}
          data-editor-row={item.key} aria-label={label(item.key)} aria-describedby={id + "-" + item.key} aria-expanded={false}
          onClick={e => open(item.key,e.currentTarget)}>
          <WorkflowActionIcon icon={icons[item.key]} /><span>{label(item.key)}</span><small id={id + "-" + item.key} title={item.summary}>{item.summary}</small><WorkflowActionIcon icon="expand" />
        </button>)}</div>
      </div>
      {row && <section className="duty-editor-section" key={row.key} aria-label={label(row.key) + " 설정"}>
        {registration ? <RegistrationGuide step={row.key} label={label(row.key)} heading={heading}
          dot={props.rows.some(item => item.key === "parent")} /> : <h3 tabIndex={-1} ref={heading}>{label(row.key)}</h3>}
        {row.key === "schedule" && props.dateNotice && <strong className="shared-calendar-holiday-name" aria-live="polite">{props.dateNotice}</strong>}
        {registration && row.key === "schedule" && <div className="duty-draft-status" aria-live="polite">
          <strong>{props.dates}</strong><span>뒤로 가면 초안 유지 · 취소 또는 Esc로 되돌리기</span>
        </div>}
        {row.fields}
        {registration && props.review}
        {row.error && <p className="duty-setting-error" tabIndex={-1} role="alert">{row.error}</p>}
        <div className="duty-editor-section-actions"><button type="button" onClick={() => finish(false)}>취소</button>
          <button type="button" disabled={!!row.error || props.busy} onClick={() => finish(true)}>{registration ? "초안 적용" : "적용"}</button>
          {registration && row.key === "schedule" && <button type="button" className="shared-duty-primary"
            disabled={!!row.error || props.busy || !props.canSave} onClick={saveDraft}>이 일정으로 저장</button>}
          {next && <button type="button" disabled={!!row.error || props.busy} aria-description={"생성 없이 다음 설정 · " + label(next.key)}
            onClick={() => move(next.key)}>
            {unapplied ? "적용 후 다음" : "건너뛰기"} <span aria-hidden="true">→</span>
          </button>}</div>
      </section>}
    </fieldset>
  </form>;
  return <CalendarDrawerShell title={props.title} taskDetail blocked={props.busy}
    onClose={props.confirmation ? () => props.onCancelConfirmation?.() : props.onClose}
    editorBack={row && !props.confirmation ? backToDraft : undefined}
    backKeepsDraft={registration && row?.key === "schedule"}
    dutyEditor={props.preset ? undefined : {
      isNew: registration, original: props.original, title: props.dutyTitle?.trim(), setting: row && label(row.key),
      focusTitle: !row && !props.dutyTitle?.trim()
        ? () => form.current?.querySelector<HTMLTextAreaElement>(".duty-editor-main textarea")?.focus()
        : undefined,
    }}
    draft={unapplied && !saveFromSchedule ? {dirty: true, label: label(row.key), saveHint: row.error} : {
      dirty: !props.confirmation && (!!unapplied || !!props.initialDirty || props.signature !== initial.current), label: props.original ? "원본 저장하고 닫기" : "저장하고 닫기",
      canSave: !props.preset && props.canSave && !row?.error, saveHint: row?.error || props.saveHint, save: saveDraft}}
    editorAction={!props.preset && (!row || saveFromSchedule) && <button type={saveFromSchedule ? "button" : "submit"} form={id}
      onClick={saveFromSchedule ? saveDraft : undefined}
      aria-description={registration ? "현재 초안으로 실제 업무를 등록합니다" : undefined}
      className="shared-duty-primary" disabled={!props.canSave || !!row?.error || props.busy || !!props.confirmation}>
      {props.original ? "원본 저장" : "저장"}</button>}>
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
