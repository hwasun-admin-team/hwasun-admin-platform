import { useLayoutEffect, useMemo, useState } from "react";
import { createPortal, flushSync } from "react-dom";
import { institutionLogoUrl } from "./institution-brand";
import { meetingDuties, type MeetingDuty } from "./staff-workflow-map-meeting-model";
import type { WorkflowMapGraph } from "./staff-workflow-map";
import "./staff-workflow-map-meeting.css";

type Open = (id: string, opener: HTMLButtonElement) => void;
type Props = {
  graph: WorkflowMapGraph; ids: ReadonlySet<string>; context: string;
  readAt: number; today: string; active: () => boolean; disabled: boolean; onOpen: Open;
};
const format = new Intl.DateTimeFormat("sv-SE", {
  timeZone: "Asia/Seoul", year: "numeric", month: "2-digit", day: "2-digit",
  hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23",
});

function MeetingTable({ rows, onOpen, disabled }: {
  rows: readonly MeetingDuty[]; onOpen?: Open; disabled?: boolean;
}) {
  const open = (id: string, title: string) => onOpen
    ? <button type="button" aria-haspopup="dialog" disabled={disabled}
        onClick={event => onOpen(id, event.currentTarget)}>{title}</button>
    : title;
  return <table aria-label="회의용 업무 목록">
    <thead><tr>{["번호","업무명","담당","상태 · 현재 단계","마감","저장된 연결"].map(label =>
      <th key={label} scope="col">{label}</th>)}</tr></thead>
    <tbody>{rows.map(row => <tr key={row.id}>
      <td>{row.number}</td>
      <th scope="row">{open(row.id, row.title)}</th>
      <td data-field="담당">{row.assignee}</td>
      <td data-field="상태"><strong>{row.status}</strong>{row.stage && " · " + row.stage}</td>
      <td data-field="마감">{row.due}</td>
      <td data-field="연결">{row.links.length ? <ul>{row.links.map(link =>
        <li key={link.kind + link.id}>{open(link.id, link.kind + " " + link.number + ". " + link.title)}</li>)}</ul>
        : "표시할 연결 없음"}</td>
    </tr>)}</tbody>
  </table>;
}

export function WorkMapMeeting({ graph, ids, context, readAt, today, active, disabled, onOpen }: Props) {
  const [open, setOpen] = useState(false);
  const [printed, setPrinted] = useState<number>();
  const rows = useMemo(() => meetingDuties(graph, ids), [graph, ids]);
  const times = "기준일 " + today + " · 조회 " + format.format(readAt) + " (한국 시간)";
  const totals = "캘린더 업무 " + rows.length + "건 · 지도 묶음 순서";
  useLayoutEffect(() => {
    if (!printed) return;
    const clear = () => setPrinted(undefined);
    window.addEventListener("afterprint", clear);
    return () => window.removeEventListener("afterprint", clear);
  }, [printed]);

  return <details className="work-map-meeting" onToggle={event => setOpen(event.currentTarget.open)}>
    <summary>회의용 요약 <span>{rows.length}건</span></summary>
    {open && <div>
      <div className="work-map-meeting-actions">
        <p>현재 지도의 캘린더 업무 · 지도 묶음 순서</p>
        <button type="button" disabled={disabled || !rows.length} onClick={() => {
          if (disabled || !rows.length || !active()) return;
          flushSync(() => setPrinted(Date.now()));
          window.print();
        }}>요약 인쇄·PDF</button>
      </div>
      {rows.length > 0 && <p>{context}</p>}
      <p>{times}</p>
      {rows.length ? <>
        <p>제목을 누르면 캘린더 상세가 열립니다. 현재 목록 사이의 상하위 업무와 관련 업무만 표시합니다.</p>
        <div className="work-map-meeting-rows" role="region" aria-label="회의용 업무 표" tabIndex={0}>
          <MeetingTable rows={rows} disabled={disabled} onOpen={(id, opener) => {
            if (active() && !disabled && ids.has(id)) onOpen(id, opener);
          }} />
        </div>
      </> : <p role="status">현재 지도에서 열 수 있는 캘린더 업무가 없습니다.</p>}
    </div>}
    {printed && !disabled && open && rows.length > 0 && createPortal(
      <article className="work-map-meeting-print" lang="ko">
        <div className="work-map-meeting-letterhead">
          <h1>공유 업무 지도 · 회의용 요약</h1>
          <img src={institutionLogoUrl} alt="화순장애인평생교육원" width="1134" height="227" />
        </div>
        <p><strong>{totals}</strong> · {context}</p>
        <p>{times} · 인쇄 {format.format(printed)} (한국 시간)</p>
        <MeetingTable rows={rows} />
      </article>, document.body)}
  </details>;
}
