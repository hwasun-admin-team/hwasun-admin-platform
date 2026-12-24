import { useEffect, useRef, useState } from "react";
import { CalendarDrawerShell } from "./shared-duty-calendar-drawer-shell";
import { calendarDrawerAccessRestored } from "./shared-duty-drawer-events";
import type { DutyTrashApi, DutyTrashItem, DutyTrashKind } from "./shared-duty-trash-api";
import "./shared-duty-trash.css";

const kinds: Record<DutyTrashKind, string> = { duty: "띠 업무", stage: "진행 단계", dot: "점 업무" };
const time = new Intl.DateTimeFormat("ko-KR", { dateStyle: "medium", timeStyle: "short", timeZone: "Asia/Seoul" });
const errorText = (error: unknown) => error instanceof Error ? error.message : "휴지통을 확인하지 못했습니다.";

export function SharedDutyTrash({ api, onClose, restored }: {
  api: DutyTrashApi; onClose: () => void; restored: (item: DutyTrashItem) => void;
}) {
  const [pending, setPending] = useState(false);
  return <CalendarDrawerShell title="업무 휴지통" taskDetail blocked={pending} onClose={onClose}>
    <DutyTrashContents api={api} restored={restored} onPending={setPending}/>
  </CalendarDrawerShell>;
}

export function DutyTrashContents({ api, restored, onPending, disabled = false }: {
  api: DutyTrashApi; restored: (item: DutyTrashItem) => void;
  onPending: (value: boolean) => void; disabled?: boolean;
}) {
  const [filter, setFilter] = useState<DutyTrashKind | "all">("all");
  const [version, setVersion] = useState(0);
  const [load, setLoad] = useState<{ api: DutyTrashApi; version: number; items: DutyTrashItem[]; error?: string }>();
  const [pending, setPending] = useState<string | null>(null);
  const [reply, setReply] = useState<{ error: boolean; text: string }>();
  const working = useRef(false);
  const status = useRef<HTMLParagraphElement>(null);
  const current = load?.api === api && load.version === version ? load : undefined;

  useEffect(() => {
    let mounted = true;
    void api.list().then(items => {
      if (mounted) setLoad({ api, version, items });
    }).catch(error => {
      if (mounted) setLoad({ api, version, items: [], error: errorText(error) });
    });
    return () => { mounted = false; };
  }, [api, version]);

  useEffect(() => {
    const next = current?.items.reduce((earliest, item) => Math.min(earliest, Date.parse(item.expiresAt)), Infinity);
    if (pending || next === undefined || !Number.isFinite(next)) return;
    const timer = window.setTimeout(() => setVersion(value => value + 1), Math.max(10000, next - Date.now() + 1000));
    return () => window.clearTimeout(timer);
  }, [current, pending]);

  useEffect(() => {
    const recheck = () => { if (!working.current) setVersion(value => value + 1); };
    window.addEventListener(calendarDrawerAccessRestored, recheck);
    return () => window.removeEventListener(calendarDrawerAccessRestored, recheck);
  }, []);

  async function restore(item: DutyTrashItem) {
    if (disabled || working.current) return;
    working.current = true;
    onPending(true);
    setPending(item.id);
    setReply(undefined);
    try {
      await api.restore(item.id);
      setReply({ error: false, text: "‘" + item.title + "’ 업무를 복원했습니다." });
      restored(item);
      setVersion(value => value + 1);
      requestAnimationFrame(() => status.current?.focus());
    } catch (error) {
      setReply({ error: true, text: errorText(error) });
    } finally {
      working.current = false;
      setPending(null);
      onPending(false);
    }
  }

  const rows = current?.items.filter(item => filter === "all" || item.kind === filter);
  return <div className="shared-duty-trash" aria-busy={pending !== null || !current}>
      <p className="shared-duty-trash-intro">내가 삭제한 업무만 표시됩니다. 삭제 후 3일 동안 원래 위치로 복원할 수 있습니다.</p>
      <div className="shared-duty-trash-tools">
        <div role="group" aria-label="삭제한 업무 종류">
          <button type="button" aria-pressed={filter === "all"} disabled={pending !== null} onClick={() => setFilter("all")}>전체</button>
          {(Object.entries(kinds) as [DutyTrashKind, string][]).map(([kind, label]) =>
            <button type="button" key={kind} aria-pressed={filter === kind} disabled={pending !== null} onClick={() => setFilter(kind)}>{label}</button>)}
        </div>
        <button type="button" disabled={!!pending} onClick={() => { setReply(undefined); setVersion(value => value + 1); }}>새로고침</button>
      </div>
      {reply && <p ref={status} className="shared-duty-trash-feedback" role={reply.error ? "alert" : "status"} tabIndex={-1}>{reply.text}</p>}
      {!current ? <p role={reply ? undefined : "status"}>삭제한 업무를 불러오고 있습니다.</p> : current.error ?
        <p className="shared-duty-trash-feedback" role="alert">{current.error}</p> : rows?.length ?
        <ul className="shared-duty-trash-items">{rows.map(item => <li key={item.id}>
          <div className="shared-duty-trash-row">
            <div><span className="shared-duty-trash-kind">{kinds[item.kind]}</span><h3>{item.title}</h3></div>
            <button type="button" disabled={disabled || pending !== null}
              aria-label={item.title + " 복원"} onClick={() => void restore(item)}>{pending === item.id ? "복원 중" : "복원"}</button>
          </div>
          {item.context && <p className="shared-duty-trash-context">{item.context}</p>}
          <dl><div><dt>삭제 시각</dt><dd><time dateTime={item.deletedAt}>{time.format(new Date(item.deletedAt))}</time></dd></div>
            <div><dt>자동 삭제</dt><dd><time dateTime={item.expiresAt}>{time.format(new Date(item.expiresAt))}</time></dd></div></dl>
        </li>)}</ul> : <p className="shared-duty-trash-empty">휴지통에 {filter === "all" ? "업무가" : kinds[filter] + "가"} 없습니다.</p>}
    </div>;
}
