import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { inventoryEvidenceColumn } from "./inventory-evidence-parser";
import { ReceiptRegionExcerpt } from "./receipt-region-editor";
import { comparePrintedTitle } from "./receipt-printed-title";
import { firstBlankTitle, probeChoices, probeLabels, receiptProbeLimit, unreadTitle, type inspectReceipt, type ReceiptProbeReader,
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
  const [groupView, setGroupView] = useState<{ id: string; open: boolean }>();
  const guide = useRef<HTMLElement>(null);
  const pair = useRef<HTMLDivElement>(null);
  const batch = useRef<HTMLDetailsElement>(null);
  const [previews, setPreviews] = useState(new Set<string>());
  const [crop, setCrop] = useState<{ stamp: string; canvas: HTMLCanvasElement }>();
  const previewReady = useCallback((key: string, ready: boolean, canvas?: HTMLCanvasElement) => {
    if (!key.startsWith("batch/")) {
      if (ready && canvas) setCrop({ stamp: key, canvas });
      else setCrop(prior => prior?.stamp === key ? undefined : prior);
    }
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
  const [page, setPage] = useState(1);
  // A single blank title may be the only comparison needed on a clear photo.
  const [entryTitle] = useState(() =>
    read && !afterTable && !firstFailed && !request && /^image\/(?:jpeg|png|webp)$/iu.test(file.type)
      && typeof IntersectionObserver !== "undefined" ? firstBlankTitle(report, names) : undefined);
  const [showChecks, setShowChecks] = useState(() => !!entryTitle ||
    targets.some(t => t.held || t.heading || t.badGlyph || t.otherReading || t.pdfReads || t.tableReading));
  const handledJump = useRef<typeof request>(undefined);
  useEffect(() => {
    if (!request || handledJump.current === request) return;
    // The previous pair can survive until React commits the new selection.
    // Focus once after the selected control mounts.
    if (selected !== request.id || !showChecks) {
      select(request.id);
      setShowChecks(true);
      return;
    }
    handledJump.current = request;
    const element = pair.current ?? guide.current;
    element?.focus({ preventScroll: true });
    element?.scrollIntoView({ block: "center" });
  }, [request, selected, showChecks]);
  const controller = useRef<AbortController | null>(null);
  const active = targets.filter(t => !t.held);
  const held = targets.filter(t => t.held);
  const eligible = active.filter(t => t.region && !t.fixed && !t.ambiguous && !t.pdfReads);
  const lookup = (item: ReviewTarget): ReadState | undefined => item.pdfReads
    ? { stamp: item.stamp, result: { id: item.id, reads: item.pdfReads } }
    : cache[item.id]?.stamp === item.stamp ? cache[item.id] : undefined;
  const next = eligible.slice(0, page * receiptProbeLimit).filter(t => !lookup(t)).slice(0, receiptProbeLimit);
  const waitForTable = !!onTable && needTable && !afterTable && !forced;
  const waiting = showChecks && !!read && !paused && !waitForTable && !disabled && !!next.length;
  const requestKey = waiting ? JSON.stringify(next.map(({ id, stamp, region }) => ({ id, stamp, region }))) : "";
  useEffect(() => {
    if (!requestKey || !read) { setProgress(""); return; }
    const items: { id: string; stamp: string; region: NonNullable<ReviewTarget["region"]> }[] = JSON.parse(requestKey);
    const abort = controller.current = new AbortController();
    const current = () => !abort.signal.aborted && controller.current === abort;
    const finish = (results: ReceiptProbeReading[]) => {
      if (!current()) return;
      const records: Record<string, ReadState> = {};
      for (const item of items) {
        const result = results.find(value => value.id === item.id);
        records[item.id] = { stamp: item.stamp, result, failed: !result };
      }
      setCache(prior => ({ ...prior, ...records }));
      setProgress("");
    };
    setProgress("남은 칸을 원본에서 다시 읽고 있습니다.");
    void read(file, items.map(({ id, region }) => ({ id, region })), e => {
      if (current()) setProgress(e.status);
    }, abort.signal).then(finish, () => finish([]));
    return () => { abort.abort(); };
  }, [read, file, requestKey]);
  const group: Decision[] = active.flatMap(item => {
    const reading = lookup(item)?.result;
    const choice = probeChoices(item, reading);
    return choice.unanimous && item.region ? [{ target: item, reading, action: "choose" as const, value: choice.candidates[0].value }] : [];
  }).slice(0, receiptProbeLimit);
  const groupId = JSON.stringify(group.map(d => d.target.stamp));
  // Only pre-open a short comparison of unchanged PDF titles. Every crop still
  // has to load and the reviewer must explicitly agree before any decision.
  const brief = group.length >= 2 && group.length <= 3 && active.length <= receiptProbeLimit &&
    !held.length && active.every(t => t.field === "name" && t.pdfReads && t.region && !t.fixed) &&
    group.every(d => d.value === d.target.value);
  const groupOpen = groupView?.id === groupId ? groupView.open : brief;
  const groupReady = groupOpen && group.every(d => previews.has("batch/" + d.target.stamp));
  const sorted = brief && groupOpen
    ? [...active.filter(t => !group.some(d => d.target === t)), ...group.map(d => d.target), ...held]
    : [...active, ...held];
  const target = sorted.find(t => t.id === (selected || entryTitle)) ?? sorted[0];
  const result = target && lookup(target);
  // Removing the transient progress bar above the crop otherwise pulls
  // navigation behind the mobile header. Never take focus back from a user.
  const entered = !!(result && entryTitle && target?.id === entryTitle && !selected && !request && !paused);
  useLayoutEffect(() => {
    const element = pair.current;
    if (!entered || !element || document.activeElement !== element) return;
    const rect = element.getBoundingClientRect();
    if (rect.top < innerHeight && rect.bottom > 0) element.scrollIntoView({ block: "center" });
  }, [entered]);
  const headingReads = target?.heading && result?.result?.id === target.id ? result.result.reads : [];
  const headingAgrees = headingReads.length === 2 && new Set(headingReads.map(r => r.mode)).size === 2 &&
    headingReads.every(r => r.clear && inventoryEvidenceColumn(r.raw) === target.field);
  const { candidates } = target ? probeChoices(target, result?.result) : { candidates: [] };
  const onlyGroup = brief && groupOpen && sorted.length === group.length &&
    !group.some(d => d.target.id === request?.id);
  const imagePending = !!(target?.region || target?.source) && !previews.has(target.stamp);
  const position = sorted.indexOf(target);
  const unfound = !!target && !result && !target.fixed && !!target.region && !target.ambiguous;
  const reading = !!target && next.includes(target) && waiting;
  // Do not delay the other cells. Start only after both original reads have
  // failed to produce a name and its own picture is available to the reviewer.
  const readingForTitle = result?.result;
  const checkShape = showChecks && !disabled && target?.emptyTitle && !candidates.length &&
    readingForTitle && readingForTitle.glyph === undefined && unreadTitle(readingForTitle.reads) &&
    /^image\/(?:jpeg|png|webp)$/iu.test(file.type);
  const visibleTitle = checkShape && crop?.stamp === target.stamp ? crop.canvas : undefined;
  useEffect(() => {
    if (!visibleTitle || !readingForTitle) return;
    const abort = new AbortController();
    const { id } = readingForTitle;
    const start = () => {
      if (abort.signal.aborted) return;
      void comparePrintedTitle(visibleTitle, abort.signal).then(glyph => {
        if (abort.signal.aborted) return;
        setCache(prior => {
          const entry = prior[id];
          if (entry?.result !== readingForTitle) return prior;
          return { ...prior, [id]: { ...entry, result: { ...readingForTitle, glyph } } };
        });
      });
    };
    if (id === entryTitle) {
      // If the reviewer moved away during the read, do not run a comparison
      // on an offscreen crop. Changing document or cell cancels this work.
      const observer = new IntersectionObserver(entries => {
        if (!entries.some(entry => entry.isIntersecting && entry.intersectionRatio >= .5)) return;
        observer.disconnect();
        start();
      }, { threshold: .5 });
      observer.observe(visibleTitle);
      return () => { observer.disconnect(); abort.abort(); };
    }
    start();
    return () => abort.abort();
  }, [file, visibleTitle, readingForTitle, entryTitle]);
  // After an explicit decision the previous control can disappear. Do not
  // move focus if the file changed or the reviewer already went elsewhere.
  function focusAfterReview(from?: Element | null) {
    if (!entryTitle && !brief && !target?.emptyTitle && !held.length) return;
    requestAnimationFrame(() => {
      if (!guide.current?.isConnected || (document.activeElement !== document.body && document.activeElement !== from)) return;
      const next = pair.current ?? batch.current ?? document.getElementById("si-receipt-heading");
      next?.focus({ preventScroll: true });
      next?.scrollIntoView({ block: next === pair.current ? "center" : "start", inline: "nearest" });
    });
  }
  function confirmGroup() {
    if (disabled || !groupReady || waiting || !batch.current?.open) return;
    onDecide(group);
    focusAfterReview();
  }
  function decide(action: Decision["action"], value?: string) {
    // At the end of the active list, wrap to the next unresolved cell before
    // returning to held ones. Manual navigation still includes every hold.
    const adjacent = sorted[position + 1];
    const next = adjacent && !adjacent.held ? adjacent
      : sorted.find(item => !item.held && item !== target) ?? adjacent ?? sorted[0];
    onDecide([{ action, target, value, reading: result?.result }]);
    if (action !== "resume") select(next?.id ?? "");
    focusAfterReview();
  }
  const heldLabel = held.length ? " · 보류 " + held.length : "";
  const groupLabel = "같게 읽힌 글자 " + group.length + "칸";
  return <section id="si-receipt-probes" ref={guide} tabIndex={-1} className="si-ocr-guide" aria-label="원본 판독과 품목 검수" data-needs-table={needTable}
    data-issues={count} data-pending={active.length} data-held={held.length}>
    <div className="si-ocr-step">
      {(!names.length || firstFailed) && <span>품목이 보이는 영역을 선택하거나 직접 입력하세요.</span>}
      {onTable && <button type="button" id="si-read-table" className={needTable ? "si-primary" : undefined}
        disabled={disabled} onClick={onTable}>2차 · 선택 영역 재판독</button>}
      {target && <button type="button" data-disclosure="" aria-expanded={showChecks}
        aria-label={showChecks ? "대조 접기" + heldLabel : undefined} onClick={() => setShowChecks(value => !value)}>
        원본 대조 {targets.length}건{heldLabel}
      </button>}
      <div className="si-ocr-stash">
        <button type="button" id="si-stash" disabled={disabled || !names.some(n => n.trim())} onClick={onSave}>이 창에 초안 저장</button>
        {saved && <button type="button" id="si-restore" disabled={disabled} onClick={onRestore}>저장한 초안 복원</button>}
      </div>
    </div>
    {!!notices.length && <ul className="si-ocr-notices">{notices.map(note => <li key={note}>{note}</li>)}</ul>}
    {target && showChecks && <section className="si-ocr-recheck" aria-label="3차 원본 대조" aria-busy={waiting}>
      <div className="si-ocr-step"><strong>원본 대조</strong>
        <span>확인 {active.length}건 · 보류 {held.length}건</span></div>
      <div role="status">{waiting && (progress || "원본 대조 준비 중")}
        {waiting && <button type="button" onClick={() => { controller.current?.abort(); setPaused(true); }}>재판독 멈추기</button>}
        {!!read && !!eligible.length && !waiting && (waitForTable || paused || eligible.length > receiptProbeLimit * page) &&
          <button type="button" disabled={disabled} onClick={() => { setForced(true); setPaused(false);
            if (!next.length) setPage(n => n + 1); }}>{waitForTable ? "남은 칸만 먼저 대조" : paused ? "재판독 계속" : "다음 칸 재판독"}</button>}
      </div>
      {!onlyGroup && sorted.length > 1 && <nav className="si-ocr-jump" aria-label="확인 항목 이동">
        <button type="button" onClick={() => select(sorted[(position + sorted.length - 1) % sorted.length].id)}>이전</button>
        <select aria-label="확인할 원문 칸" value={target.id} onChange={e => select(e.currentTarget.value)}>
          {sorted.map(item => <option key={item.id} value={item.id}>{label(item)}{item.held ? " · 보류" : ""}</option>)}
        </select>
        <button type="button" onClick={() => select(sorted[(position + 1) % sorted.length].id)}>다음</button>
      </nav>}
      {!onlyGroup && <div className="si-ocr-pair" key={target.id} ref={pair} tabIndex={-1}
        role="group" aria-label={label(target) + " 원본 대조"}
        data-pdf-title-review={!disabled && brief} data-empty-title={target.emptyTitle}
        data-entry-title={!disabled && !!entryTitle && target.id === entryTitle && !selected}>
        <div>
          <strong>{label(target)}{target.originalNumber ? " · 원문 " + target.originalNumber + "번" : ""}</strong>
          {entryTitle && <small className="si-ocr-progress" role="status">{target.emptyTitle ? "빈 품명" : "원본 대조"} · 남은 {active.length}칸{held.length > 0 && " · 보류 " + held.length + "칸"}</small>}
          {!(entryTitle && target.emptyTitle) && <p>{target.heading ? target.heading.rows.length + "행에 해당하는 제목 · " :
            target.field === "name" && (target.badGlyph || target.emptyTitle) ? "" : (names[target.row] || "물품명 미확인") + " · "}{target.reason}</p>}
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
            {visibleTitle && <button type="button" disabled aria-busy="true">글자 모양 대조 중
              <small>원본과 직접 대조</small></button>}
            {!checkShape && !imagePending && !reading && !candidates.length && !unfound && (!target.value || target.badGlyph) &&
              <p>판독 불가 · 원본을 다시 촬영하거나 다른 증빙을 확인하세요.</p>}
            {target.value && !target.badGlyph && !candidates.some(c => c.value === target.value) &&
              <button type="button" disabled={disabled || reading || imagePending} onClick={() => decide("keep")}>
                {target.heading ? "원문에서 ‘" + target.value + "’ 열 제목 확인" : "현재 값 ‘" + target.value + "’ 원본 대조 완료"}</button>}
            <button type="button" disabled={disabled} onClick={() => decide("hold")}>후보 제외 · 보류</button>
          </>}
        </div>
      </div>}
      {group.length > 1 && <details ref={batch} key={groupId} tabIndex={-1} className="si-ocr-batch" data-brief={brief}
        open={groupOpen} onToggle={event => {
          if (event.currentTarget !== batch.current || event.currentTarget.open === groupOpen) return;
          setGroupView({ id: groupId, open: event.currentTarget.open });
          if (onlyGroup && !event.currentTarget.open) focusAfterReview(event.currentTarget.querySelector("summary"));
        }}>
        <summary aria-label={onlyGroup ? undefined : groupLabel + (groupOpen ? " · 원본 접기" : " · 원본과 함께 보기")}>
          {groupLabel} · {onlyGroup ? "한 칸씩 보기" : "원본"}
        </summary>
        <ul>{group.map(d => <li key={d.target.id}>
          <span>{label(d.target)} · {d.value}</span>
          {groupOpen && <ReceiptRegionExcerpt file={file} region={d.target.region!}
            compactLabel={brief ? label(d.target) : undefined} stamp={"batch/" + d.target.stamp} onReady={previewReady} />}
        </li>)}</ul>
        <button type="button" disabled={disabled || !groupReady || waiting}
          onClick={confirmGroup}>일치한 글자 {group.length}칸 함께 확인</button>
      </details>}
    </section>}
  </section>;
}
