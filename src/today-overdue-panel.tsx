import { useId, useLayoutEffect, useRef, useState } from "react";
import { DutyLateBadge, LateCategoryLabel } from "./duty-late-badge";
import { overdueDays } from "./calendar-overdue-list";
import { DutyTrashContents } from "./shared-duty-trash";
import type { DutyTrashApi } from "./shared-duty-trash-api";
import type { useTodayOverdue } from "./today-overdue";

type Overdue = ReturnType<typeof useTodayOverdue>;
type Row = Overdue["rows"][number];

function ConfirmExclusion({ row, today, cancel, confirm, disabled }: {
  row: Row; today: string; cancel: () => void; confirm: () => void; disabled: boolean;
}) {
  const modal = useRef<HTMLDialogElement>(null);
  const id = useId();
  useLayoutEffect(() => {
    const dialog = modal.current!;
    dialog.showModal();
    return () => dialog.close();
  }, []);
  return <dialog className="to-exclude" ref={modal} role="alertdialog" aria-labelledby={id}
    aria-describedby={id+"-info"} onCancel={event=>{event.preventDefault(); cancel();}}
    onKeyDown={event=>{if (event.key==="Escape") event.stopPropagation();}}>
    <h3 id={id}>목록에서 제거하시겠습니까?</h3>
    <div id={id+"-info"}>
      <div className="to-details"><strong>{row.title}</strong>
        <span>{row.context}</span>
        <b>{row.dueOn} 마감 · {overdueDays(row.dueOn,today)}일 경과</b>
      </div>
      <p>오늘의 업무와 내 캘린더의 ‘기한 지난 업무’에서 이 마감일만 숨깁니다. 이 기기에만 적용됩니다.</p>
      <p>원래 업무와 담당자는 그대로입니다. 메뉴 → 업무 관리 → 임시 휴지통에서 복원할 수 있습니다.</p>
    </div>
    <div className="to-actions">
      <button type="button" onClick={cancel}><span aria-hidden="true">×</span> 취소</button>
      <button type="button" disabled={disabled} onClick={confirm}><span aria-hidden="true">○</span> 제거</button>
    </div>
  </dialog>;
}

export function OverdueList({ overdue, rows, today, disabled }: {
  overdue: Overdue; rows: Row[]; today: string; disabled: boolean;
}) {
  const [choice, setChoice] = useState<Row>();
  const [failed, setFailed] = useState(false);
  const panel = useRef<HTMLDivElement>(null);
  const focusAfter = useRef<number | null>(null);
  const current = rows.find(row => row.key === choice?.key && row.title === choice.title && row.context === choice.context);
  useLayoutEffect(() => {
    if (choice && !current) setChoice(undefined);
    if (focusAfter.current === null) return;
    const links = panel.current!.querySelectorAll<HTMLAnchorElement>("a");
    (links[Math.min(focusAfter.current, links.length - 1)] ?? panel.current)?.focus();
    focusAfter.current = null;
  });
  function exclude(row: Row) {
    if (disabled) return;
    const saved = overdue.setExcluded(row.key, true);
    setChoice(undefined);
    setFailed(!saved);
    if (saved) focusAfter.current = rows.indexOf(row);
  }
  return <div className="to-list" ref={panel} tabIndex={-1}>
    {!!rows.length && <ol className="tt-late-list">
      {rows.map(row=><li key={row.key}>
        <a href={row.href} data-late-key={row.key} target="_blank" rel="noopener noreferrer">
          <span><strong><i className="tt-late-marker" data-shape={row.shape} aria-hidden="true"
            style={{backgroundColor:row.color ?? undefined}}/>{row.title}</strong>
            <small className="tt-late-meta">
              <time dateTime={row.dueOn}>{row.dueOn.slice(5).replace("-","/")} 마감</time>
              <LateCategoryLabel category={row.category} joint={row.joint}/>
              <DutyLateBadge days={overdueDays(row.dueOn,today)}/>
            </small>
          </span>
          <span>{row.href.includes("&dotAssignment=") ? "요청 열기" : "업무 열기"}</span>
        </a>
        <button type="button" disabled={disabled} aria-haspopup="dialog" className="to-minus"
          aria-label={"목록에서 제외 · "+row.title+" · "+row.dueOn} title="기한 지난 업무에서 제외"
          onClick={()=>setChoice(row)}>제외</button>
      </li>)}
    </ol>}
    {failed && <p className="today-warning" role="alert">이 기기에 저장하지 못해 목록을 유지했습니다. 브라우저의 저장 설정을 확인하세요.</p>}
    {current && <ConfirmExclusion row={current} today={today} disabled={disabled}
      cancel={()=>setChoice(undefined)} confirm={()=>exclude(current)}/>}
  </div>;
}

export type TodayTrashSource = { api: DutyTrashApi; restored: () => void };
const excludedGroups = [
  ["mine", "내 업무"], ["cooperation", "협조 업무"], ["shared", "공유 업무"],
] as const;

export function TodayTrash({ overdue, trash, disabled, onPending, refresh }: {
  overdue: Overdue; trash?: TodayTrashSource; disabled: boolean;
  onPending: (value: boolean) => void; refresh: () => void;
}) {
  const [deleted, setDeleted] = useState(false);
  const [pending, setPending] = useState(false);
  const [saved, setSaved] = useState<boolean>();
  const result = useRef<HTMLParagraphElement>(null);
  const { excluded, loading, failed } = overdue;
  const label = "제외한 업무" + (loading || failed ? "" : " " + excluded.length + "건");
  function restore(row: Row) {
    if (disabled) return;
    setSaved(overdue.setExcluded(row.key, false));
    requestAnimationFrame(() => result.current?.focus());
  }
  return <div className="to-trash">
    {trash ? <div className="to-tabs" role="group" aria-label="임시 휴지통 구분">
      <button type="button" disabled={pending} aria-pressed={!deleted} onClick={()=>setDeleted(false)}>{label}</button>
      <button type="button" disabled={pending} aria-pressed={deleted}
        onClick={()=>{setDeleted(true);setSaved(undefined);}}>삭제한 업무</button>
    </div> : <h3>{label}</h3>}
    {trash && deleted ? <DutyTrashContents api={trash.api} restored={trash.restored} disabled={disabled}
      onPending={busy=>{setPending(busy);onPending(busy);}}/> : <>
      <p className="to-hint">최근 13일 안에 마감된 미완료 업무 중 이 기기에서 숨긴 항목입니다. 복원하면 선택한 항목이 ‘기한 지난 업무’에 다시 표시됩니다.</p>
      {saved !== undefined && <p tabIndex={-1} ref={result} className={saved ? "today-success" : "today-warning"}
        role={saved ? "status" : "alert"}>{saved ? "기한 지난 업무에 복원했습니다." : "복원하지 못했습니다. 브라우저의 저장 설정을 확인하세요."}</p>}
      {loading && <p role="status">완료 상태를 확인하고 있습니다.</p>}
      {failed && <p role="alert" className="today-warning">일부 완료 상태를 확인하지 못했습니다.
        <button type="button" disabled={disabled} onClick={refresh}>다시 조회</button></p>}
      {!loading && !failed && !excluded.length && <p className="to-empty">제외한 업무가 없습니다.</p>}
      {excludedGroups.map(([key, title]) => {
        const rows = excluded.filter(row => (row.category ?? (row.joint ? "shared" : "mine")) === key);
        return rows.length ? <section key={key} className="to-group" aria-label={title}>
          <h3>{title} <span>{rows.length}건</span></h3>
          <ol>{rows.map(row=><li key={row.key}>
            <div><strong>{row.title}</strong>
              <small><time dateTime={row.dueOn}>{row.dueOn}</time> 마감{row.context !== title && " · " + row.context}</small>
            </div>
            <button type="button" disabled={disabled} aria-label={"복원 · "+row.title+" · "+row.dueOn}
              onClick={()=>restore(row)}>복원</button>
          </li>)}</ol>
        </section> : null;
      })}
    </>}
  </div>;
}
