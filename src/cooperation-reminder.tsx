import { useCallback, useEffect, useRef, useState } from "react";
import { reminderChanged, type ReminderApi, type StaffReminder } from "./staff-request-reminders";

const emptyReminders: StaffReminder[] = [];
type Reminders = { api: ReminderApi; rows: StaffReminder[]; failed: boolean };
const timestamp = new Intl.DateTimeFormat("ko-KR", {
  month:"numeric", day:"numeric", hour:"2-digit", minute:"2-digit", timeZone:"Asia/Seoul",
});

export function useRequestReminders(api: ReminderApi, enabled: boolean, revision: number) {
  const [data, setData] = useState<Reminders>();
  const [version, setVersion] = useState(0);
  const refresh = useCallback(() => setVersion(v => v + 1), []);
  useEffect(() => {
    if (!enabled) return;
    window.addEventListener(reminderChanged, refresh);
    return () => window.removeEventListener(reminderChanged, refresh);
  }, [enabled, refresh]);
  useEffect(() => {
    if (!enabled) return;
    let current = true;
    void api.list().then(rows => {
      if (current) setData({ api, rows, failed:false });
    }, () => {
      if (current) setData({ api, rows:[], failed:true });
    });
    return () => { current=false; };
  }, [enabled, api, version, revision]);
  return { api, rows:enabled && data?.api===api ? data.rows : emptyReminders, failed:data?.api===api && data.failed, refresh };
}

export function ReminderControl({ row, api }: { row: StaffReminder; api: ReminderApi }) {
  const [confirm,setConfirm] = useState(false);
  const [sent,setSent] = useState(false);
  const [busy,setBusy] = useState(false);
  const [error,setError] = useState("");
  const lock = useRef(false);
  async function send() {
    if (lock.current) return;
    lock.current=true;
    setBusy(true);
    setError("");
    try {
      await api.remind(row);
      setSent(true);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "재요청을 보내지 못했습니다.");
    } finally {
      setBusy(false);
      lock.current=false;
    }
  }
  if (row.remindedAt || sent) return <p className="coop-reminder-mark" role="status">
    {row.direction==="sent" ? "재요청 보냄" : "우선 처리 · 재요청"}
    {row.remindedAt && <time dateTime={row.remindedAt}> · {timestamp.format(new Date(row.remindedAt))}</time>}
  </p>;
  if (!row.canRemind || row.direction!=="sent") return null;
  return <div className="coop-remind">
    {confirm ? <>
      <p><strong>{row.person}</strong>님에게 이 요청을 우선 처리하도록 한 번 더 알릴까요?</p>
      <button type="button" disabled={busy} onClick={()=>{setConfirm(false);setError("");}}>취소</button>
      <button className="coop-send" type="button" disabled={busy} onClick={send}>{busy ? "보내는 중…" : "재요청 보내기"}</button>
    </> : <button type="button" onClick={()=>setConfirm(true)}>재요청</button>}
    {error && <p role="alert">{error}</p>}
  </div>;
}
