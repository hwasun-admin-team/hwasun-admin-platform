import { useEffect, useState } from "react";
import { relationActions, relationKinds, type DutyRelationEndpoint, type DutyRelationFilter, type DutyRelationView, type DutyRelationHistoryApi } from "./duty-relation-history-api";
import "./shared-duty-disclosure.css";
import "./duty-relation-history.css";

type Props = DutyRelationFilter & { api: DutyRelationHistoryApi; dutyId: string; revisionKey?: string | number };
type Page = Awaited<ReturnType<DutyRelationHistoryApi["list"]>>;
const time = new Intl.DateTimeFormat("ko-KR", { dateStyle: "medium", timeStyle: "short", timeZone: "Asia/Seoul" });

function Endpoint({ edge }: { edge: DutyRelationEndpoint }) {
  const source = [edge.sourceTitle, edge.sourceStepTitle ?? edge.sourceStepKey, edge.dotTitle ?? edge.dotKey,
    edge.childTitle ?? (edge.childIndex === null ? null : `체크 항목 ${edge.childIndex + 1}`), edge.occurrenceOn];
  const target = [edge.targetTitle, edge.targetStepTitle ?? edge.targetStepKey];
  return <span className="duty-relation-path">{source.filter(Boolean).join(" › ")} → {target.filter(Boolean).join(" › ")}</span>;
}

function RelationPages({ api, dutyId, childIndex, occurrenceOn }: Props) {
  const [view, setView] = useState<DutyRelationView>("history");
  const [cursors, setCursors] = useState<(string | null)[]>([null]);
  const [reload, setReload] = useState(0);
  const cursor = cursors.at(-1) ?? null;
  const [result, setResult] = useState<{ page?: Page; error?: string; api: DutyRelationHistoryApi; view: DutyRelationView; cursor: string | null; reload: number }>();
  useEffect(() => {
    let current = true;
    void api.list(dutyId, view, cursor, { childIndex, occurrenceOn }).then(page => {
      if (current) setResult({ page, view, cursor, reload, api });
    }).catch((error: unknown) => {
      if (current) setResult({ error: error instanceof Error ? error.message : "업무 연결을 확인하지 못했습니다.", view, cursor, reload, api });
    });
    return () => { current = false; };
  }, [api, dutyId, view, childIndex, occurrenceOn, cursor, reload]);
  const loaded = result?.view === view && result.api === api && result.cursor === cursor && result.reload === reload ? result : undefined;
  const page = loaded?.page;
  return <div className="duty-relation-content">
    <div className="duty-relation-tools" role="group" aria-label="업무 연결 조회 기준">
      {(["history", "current"] as const).map(option => <button type="button" key={option} aria-pressed={view === option} onClick={() => {
        setView(option); setCursors([null]);
      }}>{option === "history" ? "변경 이력" : "현재 연결"}</button>)}
      <button type="button" aria-label="연결 정보 새로고침" onClick={() => { setCursors([null]); setReload(value => value + 1); }}>새로고침</button>
    </div>
    {!loaded ? <p role="status">연결 정보를 불러오는 중입니다.</p> : loaded.error ? <p role="alert">{loaded.error}</p> :
      page && (page.items.length ? <ol className="duty-relation-events">
        {page.items.map(item => <li key={item.cursor}>
          <strong>{relationKinds[item.kind]} · {relationActions[item.action]}</strong>
          {item.occurredAt && <small><time dateTime={item.occurredAt}>{time.format(new Date(item.occurredAt))}</time> · {item.actorName ?? "작업자 정보 없음"}</small>}
          {item.action === "moved" && item.previous && <span>이전 <Endpoint edge={item.previous} /></span>}
          {(item.following ?? item.previous) && <span>{item.action === "moved" && "변경 후 "}<Endpoint edge={(item.following ?? item.previous)!} /></span>}
        </li>)}
      </ol> : <p>{view === "history" ? "기록된 변경이 없습니다. 기존 관계는 현재 연결에서 확인할 수 있습니다." : "현재 연결된 업무가 없습니다."}</p>)}
    {(cursors.length > 1 || page?.nextCursor) && <div className="duty-relation-tools" role="group" aria-label="연결 목록 페이지">
      <button type="button" disabled={cursors.length === 1} onClick={() => setCursors(values => values.slice(0, -1))}>이전 페이지</button>
      <span>{cursors.length}쪽</span>
      <button type="button" disabled={!page?.nextCursor} onClick={() => {
        if (page?.nextCursor) setCursors(values => [...values, page.nextCursor]);
      }}>다음 페이지</button>
    </div>}
  </div>;
}

export function DutyRelationHistory(props: Props) {
  const [open, setOpen] = useState(false);
  return <details className="duty-relation-history duty-disclosure" onToggle={event => setOpen(event.currentTarget.open)}>
    <summary>업무 연결 이력</summary>
    {open && <RelationPages key={JSON.stringify({ dutyId: props.dutyId, childIndex: props.childIndex, occurrenceOn: props.occurrenceOn, revision: props.revisionKey })} {...props} />}
  </details>;
}
