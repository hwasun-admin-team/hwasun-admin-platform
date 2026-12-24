import { useEffect, useMemo, useState } from "react";
import { calendarAccessHeld, calendarDrawerAccessRestored } from "./shared-duty-drawer-events";
import type { StaffStageMemoApi, StageMemoPreview } from "./staff-workflow-stage-memos-api";
import { WorkflowActionIcon } from "./workflow-action-button";
import "./staff-stage-memo-previews.css";

type Results = Map<string, StageMemoPreview[]>;
const empty: Results = new Map();

// Never copy snippets into the shared task, browser storage or the print view.
export function useStageMemoPreviews(api: StaffStageMemoApi | undefined, ids: readonly string[], source: unknown) {
  const key = useMemo(() => [...new Set(ids)].sort().join(","), [ids]);
  const [loaded, setLoaded] = useState<{ api: StaffStageMemoApi; key: string; source: unknown; rows: Results }>();
  useEffect(() => {
    if (!api || !key) { setLoaded(undefined); return; }
    const cases = key.split(",");
    let sequence = 0;
    let resume: number | undefined;
    const refresh = (resuming = false) => {
      window.clearTimeout(resume);
      const request = ++sequence;
      // Drop excerpts immediately even when focus and visibilitychange are
      // batched. An older response must not revive a revoked memo.
      setLoaded(undefined);
      if (document.hidden) return;
      const read = () => !calendarAccessHeld() && void api.previews(cases).then(rows => {
        if (request === sequence) setLoaded({ api, key, source, rows });
      }).catch(() => { /* An unavailable preview must never expose stale text or block the calendar. */ });
      if (resuming) resume = window.setTimeout(read, 32);
      else read();
    };
    const refreshVisible = () => refresh(true);
    refresh();
    const unsubscribe = api.subscribe(id => { if (cases.includes(id)) refresh(); });
    window.addEventListener(calendarDrawerAccessRestored, refreshVisible);
    window.addEventListener("focus", refreshVisible);
    document.addEventListener("visibilitychange", refreshVisible);
    return () => {
      sequence++;
      window.clearTimeout(resume);
      unsubscribe();
      window.removeEventListener(calendarDrawerAccessRestored, refreshVisible);
      window.removeEventListener("focus", refreshVisible);
      document.removeEventListener("visibilitychange", refreshVisible);
    };
  }, [api, key, source]);
  return loaded && loaded.api === api && loaded.key === key && loaded.source === source ? loaded.rows : empty;
}

export function memoCount(rows?: StageMemoPreview[]) {
  return rows?.reduce((sum, row) => sum + row.count, 0) ?? 0;
}

export function CalendarMemoPreview({ rows }: { rows?: StageMemoPreview[] }) {
  if (!rows?.length) return null;
  const latest = rows[0];
  return <div className="calendar-stage-memo-preview">
    <div><WorkflowActionIcon icon="memo" /><strong>{latest.title} · {latest.shared ? "공유" : "나만 보기"}</strong>
      <span>메모 {memoCount(rows)}건</span></div>
    <p>{latest.excerpt}{[...latest.excerpt].length === 96 ? "…" : ""}</p>
  </div>;
}
