import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { inventoryEvidenceColumn } from "./inventory-evidence-parser";
import { ReceiptRegionExcerpt } from "./receipt-region-editor";
import { probeChoices, probeLabels, receiptProbeBatch, receiptProbeLimit, type inspectReceipt, type ReceiptProbeReader,
  type ReceiptProbeReading, type ReviewTarget } from "./receipt-inspection";
import "./receipt-inspection.css";

type Decision = { target: ReviewTarget; action: "choose" | "keep" | "hold" | "resume"; value?: string; reading?: ReceiptProbeReading };
type Props = {
  file: File; disabled: boolean; report: ReturnType<typeof inspectReceipt>; names: readonly string[];
  read?: ReceiptProbeReader; afterTable: boolean; saved: boolean; firstFailed: boolean;
  request?: { id: string };
  onTable?: () => void; onDecide: (decisions: readonly Decision[]) => void; onSave: () => void; onRestore: () => void;
};
export type ReceiptDecision = Decision;
type ReadState = { stamp: string; result?: ReceiptProbeReading; failed?: boolean };
const label = (target: ReviewTarget) => target.heading ? target.region?.page + "쪽 · " + probeLabels[target.field] + " 열" : (target.row + 1) + "행 " + probeLabels[target.field];

export function ReceiptInspectionPanel({ file, disabled, report, names, read, afterTable, saved, firstFailed,
  onTable, onDecide, onSave, onRestore, request }: Props) {
  const { targets, notices, needTable, count } = report;
  const [cache, setCache] = useState<Record<string, ReadState>>({});
  const [forced, setForced] = useState(false);
  const [expandedGroup, setExpandedGroup] = useState("");
  const [previews, setPreviews] = useState(new Set<string>());
  const previewReady = useCallback((key: string, ready: boolean) => {
    setPreviews(previous => {
      if (previous.has(key) === ready) return previous;
      const next = new Set(previous);
      if (ready) next.add(key);
      else next.delete(key);
      return next;
    });
  }, []);
  const [paused, setPaused] = useState(false);
  const [progress, setProgress] = useState("");
  const [selected, select] = useState("");
  const [more, setMore] = useState(false);
  // Offer the full table first when much of it is missing. For a few
  // uncertain cells or an accepted table, start with the source beside them.
  const [showChecks, setShowChecks] = useState(() => targets.some(t =>
    t.held || t.heading || t.badGlyph || t.otherReading || t.pdfReads || t.tableReading ||
    (read && (!needTable || afterTable || !onTable) && t.region && !t.fixed && !t.ambiguous)));
  useEffect(() => {
    if (!request) return;
    select(request.id);
    setForced(true);
    setShowChecks(true);
    const frame = requestAnimationFrame(() => document.getElementById("si-receipt-probes")?.focus());
    return () => cancelAnimationFrame(frame);
  }, [request]);
  const controller = useRef<AbortController | null>(null);
  const active = targets.filter(t => !t.held);
  const held = targets.filter(t => t.held);
  const sorted = [...active, ...held];
  const target = sorted.find(t => t.id === selected) ?? sorted[0];
  const eligible = active.filter(t => t.region && !t.fixed && !t.ambiguous && !t.pdfReads);
  const lookup = (item: ReviewTarget): ReadState | undefined => item.pdfReads
    ? { stamp: item.stamp, result: { id: item.id, reads: item.pdfReads } }
    : cache[item.id]?.stamp === item.stamp ? cache[item.id] : undefined;
  const unread = eligible.filter(t => !lookup(t));
  const next = receiptProbeBatch(eligible, unread, target, more);
  const waitForTable = !!onTable && needTable && !afterTable && !forced;
  const waiting = showChecks && !!read && !paused && !waitForTable && !disabled && !!next.length;
  const requestKey = waiting ? JSON.stringify(next.map(({ id, stamp, region, shortTitle }) => ({ id, stamp, region, shortTitle }))) : "";
  useEffect(() => {
    if (!requestKey || !read) { setProgress(""); return; }
    const items: { id: string; stamp: string; region: NonNullable<ReviewTarget["region"]>; shortTitle?: boolean }[] = JSON.parse(requestKey);
    const abort = controller.current = new AbortController();
    const current = () => !abort.signal.aborted && controller.current === abort;
    const finish = (results: ReceiptProbeReading[]) => {
      if (!current()) return;
      const records: Record<string, ReadState> = {};
      for (const item of items) {
        const result = results.find(value => value.id === item.id);
        records[item.id] = { stamp: item.stamp, result, failed: !result };
      }
      setMore(false);
      setCache(prior => ({ ...prior, ...records }));
      setProgress("");
    };
    setProgress("남은 칸을 원본에서 다시 읽고 있습니다.");
    void read(file, items.map(({ id, region, shortTitle }) => ({ id, region, ...(shortTitle ? { shortTitle } : {}) })), e => {
      if (current()) setProgress(e.status);
    }, abort.signal).then(finish, () => finish([]));
    return () => { abort.abort(); };
  }, [read, file, requestKey]);
  const result = target && lookup(target);
  const headingReads = target?.heading && result?.result?.id === target.id ? result.result.reads : [];
  const headingAgrees = headingReads.length === 2 && new Set(headingReads.map(r => r.mode)).size === 2 &&
    headingReads.every(r => r.clear && inventoryEvidenceColumn(r.raw) === target.field);
  const { candidates } = target ? probeChoices(target, result?.result) : { candidates: [] };
  const group: Decision[] = active.flatMap(item => {
    const reading = lookup(item)?.result;
    const choice = probeChoices(item, reading);
    return choice.unanimous && item.region ? [{ target: item, reading, action: "choose" as const, value: choice.candidates[0].value }] : [];
  }).slice(0, receiptProbeLimit);
  const groupId = JSON.stringify(group.map(d => d.target.stamp));
  const groupReady = expandedGroup === groupId && group.every(d => previews.has("batch/" + d.target.stamp));
  const imagePending = !!(target?.region || target?.source) && !previews.has(target.stamp);
  const position = sorted.indexOf(target);
  const unfound = !!target && !result && !target.fixed && !!target.region && !target.ambiguous;
  const reading = !!target && next.includes(target) && waiting;
  // Opening the comparison is an explicit request. Don't scroll on upload
  // or pull the user back if they move elsewhere before OCR finishes.
  const pair = useRef<HTMLDivElement>(null);
  const reveal = useRef("");
  useLayoutEffect(() => {
    if (!showChecks || !target || target.id !== reveal.current || !pair.current) return;
    const box = pair.current;
    box.scrollIntoView({ block: "center", behavior: "instant" });
    const cancel = () => { reveal.current = ""; };
    if (!waiting && !imagePending) {
      cancel();
      return;
    }
    const cancelOnInput = new AbortController();
    for (const event of ["pointerdown", "touchstart", "wheel", "keydown"]) {
      window.addEventListener(event, cancel, { capture: true, passive: true, signal: cancelOnInput.signal });
    }
    return () => cancelOnInput.abort();
  }, [showChecks, target?.id, waiting, imagePending]);
  function decide(action: Decision["action"], value?: string) {
    const next = sorted[position + 1] ?? sorted[0];
    onDecide([{ action, target, value, reading: result?.result }]);
    if (action !== "resume") select(next?.id ?? "");
  }
  return <section id="si-receipt-probes" tabIndex={-1} className="si-ocr-guide" aria-label="원본 판독과 품목 검수" data-needs-table={needTable}
    data-issues={count} data-pending={active.length} data-held={held.length}>
    <div className="si-ocr-step">
      {(!names.some(n => n.trim()) || firstFailed)
        ? <span>품목을 읽지 못했습니다. 품목표가 없으면 거래명세서나 주문 상세를 확인하세요.</span>
        : onTable && needTable && !afterTable && <span>확인할 행이 많습니다. 같은 원본에서 품목표 전체를 한 번 선택하세요.</span>}
      {onTable && <button type="button" id="si-read-table" className={needTable ? "si-primary" : undefined}
        disabled={disabled} onClick={onTable}>2차 · 품목표 한 번에 읽기</button>}
      {target && <button type="button" aria-expanded={showChecks} onClick={() => {
        reveal.current = showChecks ? "" : target.id;
        if (!showChecks) setForced(true);
        setShowChecks(value => !value);
      }}>
        {showChecks ? "대조 접기" : "원본 대조 " + targets.length + "건"}{held.length ? " · 보류 " + held.length : ""}
      </button>}
      <div className="si-ocr-stash">
        <button type="button" id="si-stash" disabled={disabled || !names.some(n => n.trim())} onClick={onSave}>이 창에 초안 저장</button>
        {saved && <button type="button" id="si-restore" disabled={disabled} onClick={onRestore}>저장한 초안 복원</button>}
      </div>
    </div>
    {!!notices.length && <ul className="si-ocr-notices">{notices.map(note => <li key={note}>{note}</li>)}</ul>}
    {target && showChecks && <section className="si-ocr-recheck" aria-label="3차 원본 대조" aria-busy={waiting}>
      <div className="si-ocr-step"><strong>3차 · 한 번 확인해 주세요</strong>
        <span>확인 {active.length}건 · 보류 {held.length}건</span></div>
      <div role="status">{waiting && (progress || "원본 대조 준비 중")}
        {waiting && <button type="button" onClick={() => { controller.current?.abort(); setPaused(true); }}>재판독 멈추기</button>}
        {!!read && !!unread.length && !waiting && (waitForTable || paused || !next.length) &&
          <button type="button" disabled={disabled} onClick={() => {
            if (waitForTable || paused) reveal.current = target.id;
            setForced(true); setPaused(false);
            if (!next.length) setMore(true); }}>{waitForTable ? "남은 칸만 먼저 대조" : paused ? "재판독 계속" : "다음 칸 재판독"}</button>}
      </div>
      {sorted.length > 1 && <nav className="si-ocr-jump" aria-label="확인 항목 이동">
        <button type="button" onClick={() => select(sorted[(position + sorted.length - 1) % sorted.length].id)}>이전</button>
        <select aria-label="확인할 원문 칸" value={target.id} onChange={e => select(e.currentTarget.value)}>
          {sorted.map(item => <option key={item.id} value={item.id}>{label(item)}{item.held ? " · 보류" : ""}</option>)}
        </select>
        <button type="button" onClick={() => select(sorted[(position + 1) % sorted.length].id)}>다음</button>
      </nav>}
      <div className="si-ocr-pair" ref={pair} key={target.id}>
        <div>
          <strong>{label(target)}{target.originalNumber ? " · 원문 " + target.originalNumber + "번" : ""}</strong>
          <p>{target.heading ? target.heading.rows.length + "행에 해당하는 제목" : names[target.row] || "물품명 미확인"} · {target.reason}</p>
          {(target.region || target.source) && <ReceiptRegionExcerpt file={file} region={(target.region ?? target.source)!} stamp={target.stamp} onReady={previewReady} />}
        </div>
        <div className="si-ocr-choice">
          {target.held ? <>
            <p>보류 중 · 원본을 다시 촬영하거나 다른 증빙과 대조하세요.</p>
            <button type="button" disabled={disabled} onClick={() => decide("resume")}>보류 해제 후 다시 확인</button>
          </> : <>
            {target.ambiguous && <p>열이 불분명해 인접한 칸의 값을 제안하지 않습니다.</p>}
            {result?.failed && <p>재판독을 마치지 못했습니다.
              <button type="button" disabled={disabled} onClick={() => setCache(old => { const copy = { ...old }; delete copy[target.id]; return copy; })}>이 칸 다시 읽기</button></p>}
            {!!headingReads.length && <p>{headingAgrees ? "두 방식에서 ‘" + probeLabels[target.field] + "’ 열로 일치했습니다." :
              "열 제목을 확실히 읽지 못했습니다. 원본에서 구분할 수 없으면 보류하세요."}</p>}
            {candidates.length > 1 && <p>판독 결과가 다릅니다. 원본과 맞는 후보만 선택하세요.</p>}
            {!reading && candidates.map(({ value, methods }) => <button key={value} disabled={disabled || imagePending} type="button"
              onClick={() => decide("choose", value)}><strong>{value}</strong> 확인 <small>{methods.join(" · ")}</small></button>)}
            {!reading && !candidates.length && !unfound && (!target.value || target.badGlyph) &&
              <p>판독 불가 · 원본을 다시 촬영하거나 다른 증빙을 확인하세요.</p>}
            {target.value && !target.badGlyph && !candidates.some(c => c.value === target.value) &&
              <button type="button" disabled={disabled || reading || imagePending} onClick={() => decide("keep")}>
                {target.heading ? "원문에서 ‘" + target.value + "’ 열 제목 확인" : "현재 값 ‘" + target.value + "’ 원본 대조 완료"}</button>}
            <button type="button" disabled={disabled} onClick={() => decide("hold")}>후보 제외 · 보류</button>
          </>}
        </div>
      </div>
      {group.length > 1 && <details key={groupId} className="si-ocr-batch"
        onToggle={event => setExpandedGroup(event.currentTarget.open ? groupId : "")}>
        <summary>같게 읽힌 글자 {group.length}칸 · 원본과 함께 보기</summary>
        <ul>{group.map(d => <li key={d.target.id}>
          <span>{label(d.target)} · {d.value}</span>
          {expandedGroup === groupId && <ReceiptRegionExcerpt file={file} region={d.target.region!}
            compact stamp={"batch/" + d.target.stamp} onReady={previewReady} />}
        </li>)}</ul>
        <button type="button" disabled={disabled || !groupReady || waiting}
          onClick={() => onDecide(group)}>일치한 글자 {group.length}칸 함께 확인</button>
      </details>}
    </section>}
  </section>;
}
