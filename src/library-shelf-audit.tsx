import { useEffect, useId, useMemo, useRef, useState } from "react";
import { useResultNotice } from "./status-toast-view";
import type { SupabaseClient } from "@supabase/supabase-js";
import { FieldWorkflowGuide } from "./field-workflow-guide";
import { downloadInventoryCsv } from "./inventory-csv";
import { compareLibraryBookNumbers, LibraryError, libraryBookNumber } from "./library-api";
import type { LibraryApi, LibraryCommand } from "./library-api";
import { LibraryScanner, parseLibraryQR } from "./library-field";
import { LibraryShelfAuditCopyDialog } from "./library-shelf-audit-copy";
import { opsUUID } from "./operations-model";
import "./library-shelf-audit.css";

type Scope = { client: SupabaseClient; projectId: string; userId: string; active: () => boolean; onReadDenied: () => void };
type Action = "list" | "detail" | "start" | "scan" | "pause" | "resume" | "submit" | "approve" | "edit" | "catalog" | "loans";
type Transition = "pause" | "resume" | "submit" | "approve";
const statusLabels = { confirmed: "확인 완료", unverified: "미확인", mismatch: "위치 불일치" } as const;
type Status = keyof typeof statusLabels;
type ReportFilter = Status | "review" | "on-shelf" | "loaned-at-start" | "";
type Session = {
  id: string; startedAt: string; closedAt: string | null; pausedAt: string | null; submittedAt: string | null;
  approvedAt: string | null; startedByName: string | null; submittedByName: string | null; approvedByName: string | null;
};
type Observation = { id: string; serial: number; bookNumber?: string; observed: string | null; observedAt: string | null;
  observedByName: string | null; status: Status };
export type ShelfAuditCopy = Observation & { title: string; expected: string; loaned: boolean; note: string | null; noteByName: string | null; noteAt: string | null };
export type ShelfAuditScanResult = { recorded: boolean; observed: string; sequenceComplete: boolean };
type Report = Session & { copies: ShelfAuditCopy[]; lastLocation: string | null; inspectorNames: string[]; canApprove: boolean };
type ExportRow = { serial: number; bookNumber?: string; title: string; location: string; condition: "ok" | "missing" | "damaged";
  verified: boolean; loanedAt: string | null };
const formatter = new Intl.DateTimeFormat("ko-KR", { timeZone: "Asia/Seoul", dateStyle: "medium", timeStyle: "short" });
const time = (date: string | null) => date ? formatter.format(new Date(date)) : "";
const stateLabel = (entry: Session) => entry.approvedAt ? "승인 완료" : entry.closedAt ? "마감" :
  entry.submittedAt ? "승인 대기" : entry.pausedAt ? "일시중지" : "진행 중";
const errors: Record<string, string> = {
  library_shelf_unknown_book: "조사 시작 시점의 대장에 있던 책을 선택해 주세요.",
  library_shelf_unknown_session: "이 기관에서 해당 서가 점검을 찾을 수 없습니다.",
  library_shelf_session_closed: "이미 마감한 점검입니다. 목록을 다시 열어 주세요.",
  library_shelf_session_paused: "일시중지된 점검입니다. 이어서 진행한 뒤 다시 시도해 주세요.",
  library_shelf_session_submitted: "승인 대기 중인 점검입니다. 목록을 다시 열어 주세요.",
  library_shelf_not_submitted: "제출된 점검 결과를 다시 확인해 주세요.",
  library_shelf_not_paused: "점검 상태가 바뀌었습니다. 목록을 다시 열어 주세요.",
  library_shelf_invalid_location: "실제로 도서를 확인한 위치를 한 줄로 입력해 주세요.",
  library_shelf_barcode_mismatch: "이 책에 등록된 바코드와 다릅니다. 도서 번호와 실물 바코드를 확인해 주세요.",
  library_revision_conflict: "다른 담당자가 도서 정보를 변경했습니다. 다시 열어 최신 정보를 확인해 주세요.",
};

function invalid(): never { throw new Error("서가 점검 응답을 확인하지 못했습니다. 목록을 다시 열어 주세요."); }
function object(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : invalid();
}
function strings(value: unknown): string { return typeof value === "string" ? value : invalid(); }
function uuid(value: unknown): string { return opsUUID(value) ? value : invalid(); }
function date(value: unknown): string {
  return typeof value === "string" && Number.isFinite(Date.parse(value)) ? value : invalid();
}
function optionalDate(value: unknown) { return value == null ? null : date(value); }
function optionalText(value: unknown) { return value == null ? null : strings(value); }
function flag(value: unknown): boolean { return typeof value === "boolean" ? value : invalid(); }
function serial(value: unknown): number {
  return typeof value === "number" && Number.isSafeInteger(value) && value > 0 ? value : invalid();
}
function rows<T>(value: unknown, parse: (value: unknown) => T): T[] { return Array.isArray(value) ? value.map(parse) : invalid(); }
function session(value: unknown): Session {
  const v = object(value);
  return { id: uuid(v.id), startedAt: date(v.startedAt), closedAt: optionalDate(v.closedAt),
    pausedAt: optionalDate(v.pausedAt), submittedAt: optionalDate(v.submittedAt), approvedAt: optionalDate(v.approvedAt),
    startedByName: optionalText(v.startedByName), submittedByName: optionalText(v.submittedByName), approvedByName: optionalText(v.approvedByName) };
}
function observation(v: Record<string, unknown>): Observation {
  if (v.status !== "confirmed" && v.status !== "unverified" && v.status !== "mismatch") return invalid();
  return { id: uuid(v.id), serial: serial(v.serial), bookNumber: optionalText(v.bookNumber) ?? undefined,
    observed: v.observed === null ? null : strings(v.observed),
    observedAt: optionalDate(v.observedAt), observedByName: optionalText(v.observedByName), status: v.status };
}
function auditCopy(value: unknown): ShelfAuditCopy {
  const v = object(value);
  return { ...observation(v), title: strings(v.title), expected: strings(v.expected), loaned: flag(v.loaned),
    note: optionalText(v.note), noteByName: optionalText(v.noteByName), noteAt: optionalDate(v.noteAt) };
}
function report(value: Record<string, unknown>): Report {
  return { ...session(value), copies: rows(value.copies, auditCopy).sort(compareLibraryBookNumbers), lastLocation: optionalText(value.lastLocation),
    inspectorNames: rows(value.inspectorNames ?? [], strings), canApprove: flag(value.canApprove ?? false) };
}
function exportRow(value: unknown): ExportRow {
  const v = object(value);
  if (v.condition !== "ok" && v.condition !== "missing" && v.condition !== "damaged") return invalid();
  return { serial: serial(v.serial), bookNumber: optionalText(v.bookNumber) ?? undefined, title: strings(v.title), location: strings(v.location), verified: flag(v.verified),
    condition: v.condition, loanedAt: optionalDate(v.loanedAt) };
}

async function load(scope: Scope, active: () => boolean, action: Action, input: {
  p_audit_id?: string; p_book_id?: string; p_location?: string; p_payload?: Record<string, unknown>;
} = {}) {
  const check = () => {
    if (!active()) throw new Error("계정·기관이 바뀌었습니다. 현재 기관에서 다시 열어 주세요.");
  };
  check();
  const { data, error } = await scope.client.rpc("portal_library_shelf_audit_v2", {
    p_project_id: scope.projectId, p_expected_actor_id: scope.userId, p_action: action, ...input,
  });
  check();
  if (error) {
    if (error.code === "42501") {
      if (action === "list" || action === "detail" || action === "catalog" || action === "loans") scope.onReadDenied();
      throw new LibraryError("access", "현재 기관의 도서 열람·점검 권한을 확인해 주세요.");
    }
    if (error.message === "library_shared_barcode") throw new LibraryError("shared_barcode", "등록된 도서에 같은 바코드가 있습니다.");
    const message = errors[error.message];
    if (message) throw new LibraryError(error.code === "40001" ? "conflict" : "invalid", message);
    if (error.code === "22023" || error.code === "23514") throw new LibraryError("invalid", "입력한 위치·도서 정보·점검 메모를 확인해 주세요.");
    if (error.code === "40001" || error.code === "23505") throw new LibraryError("conflict", "점검 또는 도서 상태가 바뀌었습니다. 다시 조회해 주세요.");
    throw new LibraryError("unavailable", "서버에서 처리 결과를 받지 못했습니다. 연결을 확인하고 같은 작업을 다시 시도해 주세요.");
  }
  return object(data);
}

const conditionLabels = { ok: "", missing: "분실 신고", damaged: "훼손" } as const;
const reportHeader = ["조사 시작", "마감", "도서 번호", "도서명", "장부 위치", "확인 위치", "확인 일시", "점검 결과", "조사 시작 시 대여 중",
  "확인자", "최종 수정 메모", "수정자", "수정 일시", "제출자", "승인자", "승인 일시"];
const catalogueHeader = ["도서 번호", "도서명", "보관 위치", "실물 확인", "상태", "대여 일시"];
const requiresReview = (copy: ShelfAuditCopy) => copy.status !== "confirmed";
const needsShelfCheck = (copy: ShelfAuditCopy) => copy.status === "unverified" && !copy.loaned;
const wasOnLoan = (copy: ShelfAuditCopy) => copy.status === "unverified" && copy.loaned;

export function LibraryShelfAudit({ api, canWrite, ...scope }: Scope & { api: LibraryApi; canWrite: boolean }) {
  const [sessions, setSessions] = useState<Session[]>([]);
  const [selected, setSelected] = useState("");
  const [currentReport, setCurrentReport] = useState<Report | null>(null);
  const [location, setLocation] = useState("");
  const [openCopy, setOpenCopy] = useState<string | null>(null);
  const [filter, setFilter] = useState<ReportFilter>("");
  const [shown, setShown] = useState(30);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice, toastMode] = useResultNotice();
  const [error, setError] = useState("");
  const pendingStart = useRef<string | null>(null);
  const pendingTransition = useRef<{ auditId: string; action: Transition; requestId: string; location?: string } | null>(null);
  const mounted = useRef(false);
  const inFlight = useRef(false);
  const resultsHeading = useRef<HTMLHeadingElement>(null);
  const locationId = useId();
  const alive = () => mounted.current && scope.active();

  function showReport(next: Report) {
    setCurrentReport(next);
    setSelected(next.id);
    setLocation(next.lastLocation ?? "");
    setOpenCopy(null);
    setFilter("");
    setShown(30);
  }
  function rememberSession(next: Report) {
    const entry = session(next);
    setSessions(previous => previous.some(row => row.id === entry.id)
      ? previous.map(row => row.id === entry.id ? entry : row) : [entry, ...previous]);
  }

  async function transact<T>(task: () => Promise<T>) {
    if (inFlight.current || !alive()) throw new LibraryError("conflict", "앞서 시작한 작업을 마친 뒤 다시 시도해 주세요.");
    inFlight.current = true; setBusy(true); setNotice(""); setError("");
    try { return await task(); }
    finally { inFlight.current = false; if (alive()) setBusy(false); }
  }
  function run(task: () => Promise<void>) {
    if (!inFlight.current && alive()) void transact(task).catch(reason => {
      if (alive()) setError(reason instanceof Error ? reason.message : "서가 점검을 처리하지 못했습니다.");
    });
  }

  useEffect(() => {
    mounted.current = true;
    run(async () => {
      const list = rows((await load(scope, alive, "list")).sessions, session);
      setSessions(list);
      const unfinished = list.find(entry => !entry.closedAt);
      if (unfinished) showReport(report(await load(scope, alive, "detail", { p_audit_id: unfinished.id })));
    });
    return () => { mounted.current = false; };
  }, []);

  function select(id: string) {
    setSelected(id); setCurrentReport(null); setOpenCopy(null);
    if (id) run(async () => showReport(report(await load(scope, alive, "detail", { p_audit_id: id }))));
  }

  function refreshReport() {
    if (!currentReport) {
      select(selected);
      return;
    }
    const { id, lastLocation } = currentReport;
    run(async () => {
      const next = report(await load(scope, alive, "detail", { p_audit_id: id }));
      if (next.id !== id) invalid();
      rememberSession(next);
      setCurrentReport(next);
      setLocation(entered => entered === (lastLocation ?? "") ? next.lastLocation ?? "" : entered);
    });
  }

  function filterReport(next: ReportFilter) {
    setFilter(next);
    setShown(30);
  }

  function showExceptions(next: ReportFilter) {
    filterReport(next);
    resultsHeading.current?.focus();
  }

  function start() {
    if (!canWrite) return;
    const id = pendingStart.current ??= crypto.randomUUID();
    run(async () => {
      const next = report(await load(scope, alive, "start", { p_audit_id: id }));
      pendingStart.current = null;
      rememberSession(next);
      showReport(next);
      setNotice("새 서가 점검을 시작했습니다.", true);
    });
  }

  const scanning = !!(currentReport && !currentReport.closedAt && !currentReport.pausedAt && !currentReport.submittedAt && canWrite);
  async function scanCopy(id: string, barcode?: string, allowShared = false, requestId?: string): Promise<ShelfAuditScanResult> {
    if (!scanning || !currentReport || !location.trim()) throw new LibraryError("invalid", "현재 서가 위치를 확인하고 진행 중인 점검에서 다시 스캔해 주세요.");
    const actualLocation = location.trim();
    const index = currentReport.copies.findIndex(copy => copy.id === id);
    const prior = currentReport.copies[index];
    return transact(async () => {
      const next = observation(await load(scope, alive, "scan", { p_audit_id: currentReport.id, p_book_id: id, p_location: actualLocation,
        ...(barcode ? { p_payload: { barcode, allowShared, requestId } } : {}) }));
      const observed = next.observed;
      if (next.id !== id || !next.observedAt || observed === null || next.status === "unverified") invalid();
      const recorded = !prior?.observedAt && observed === actualLocation;
      const bookNumber = next.bookNumber ?? prior?.bookNumber;
      setCurrentReport(previous => previous && {
        ...previous,
        lastLocation: recorded ? observed : previous.lastLocation,
        copies: previous.copies.map(copy => copy.id === id ? { ...copy, ...next, bookNumber } : copy),
      });
      let sequenceComplete = false;
      if (barcode && recorded) {
        const nextCopy = currentReport.copies.slice(index + 1).find(needsShelfCheck)
          ?? currentReport.copies.slice(0, index).find(needsShelfCheck);
        if (nextCopy) setOpenCopy(nextCopy.id);
        else sequenceComplete = true;
      }
      const result = recorded ? statusLabels[next.status] : `이미 확인한 도서 · 기존 확인 위치 ${observed}`;
      setNotice(`도서 번호 ${libraryBookNumber({ serial: next.serial, bookNumber })} · ${result}`, recorded && next.status === "confirmed");
      return { recorded, observed, sequenceComplete };
    });
  }
  async function scanQR(raw: string) {
    const result = await scanCopy(parseLibraryQR(raw, scope.projectId));
    return result.recorded;
  }
  async function editCopy(id: string, note: string, command: LibraryCommand | undefined, requestId: string) {
    if (!scanning || !currentReport) throw new LibraryError("conflict", "진행 중인 점검에서 도서 정보를 수정할 수 있습니다.");
    await transact(async () => {
      const next = auditCopy(await load(scope, alive, "edit", { p_audit_id: currentReport.id, p_book_id: id,
        p_payload: { requestId, note, ...(command ? { command } : {}) } }));
      if (next.id !== id) invalid();
      setCurrentReport(previous => previous && { ...previous, copies: previous.copies.map(copy => copy.id === id ? next : copy) });
      setNotice(`도서 번호 ${libraryBookNumber(next)} 점검 메모${command ? "와 도서 정보" : ""}를 저장했습니다.`, true);
    });
  }

  function transition(action: Transition) {
    if (!canWrite || !currentReport || currentReport.closedAt || (action === "approve" && !currentReport.canApprove)) return;
    if (action === "submit" && !window.confirm("점검 결과를 승인 요청할까요? 미확인 도서는 결과에 그대로 남습니다.")) return;
    if (action === "approve" && !window.confirm("이 점검 결과를 승인하고 마감할까요?")) return;
    run(async () => {
      const previous = pendingTransition.current;
      const intent = previous?.auditId === currentReport.id && previous.action === action ? previous : {
        auditId: currentReport.id, action, requestId: crypto.randomUUID(), location: action === "pause" ? location.trim() || undefined : undefined,
      };
      pendingTransition.current = intent;
      let next: Report;
      try {
        next = report(await load(scope, alive, action, { p_audit_id: intent.auditId, p_payload: { requestId: intent.requestId },
          ...(intent.location ? { p_location: intent.location } : {}) }));
        if (next.id !== intent.auditId) invalid();
      } catch (reason) {
        if (reason instanceof LibraryError && reason.code !== "unavailable") pendingTransition.current = null;
        throw reason;
      }
      pendingTransition.current = null;
      rememberSession(next);
      showReport(next);
      setNotice({ pause: "점검을 일시중지했습니다. 저장된 점검에서 이어서 진행할 수 있습니다.",
        resume: "이전 기록에서 점검을 이어갑니다.", submit: "점검 결과를 제출했습니다.", approve: "점검 결과를 승인하고 마감했습니다." }[action], true);
    });
  }

  function exportCsv(kind: "detail" | "review" | "catalog" | "loans") {
    run(async () => {
      if (kind === "detail" || kind === "review") {
        if (!currentReport) return;
        const fresh = report(await load(scope, alive, "detail", { p_audit_id: currentReport.id }));
        const copies = kind === "review" ? fresh.copies.filter(requiresReview) : fresh.copies;
        downloadInventoryCsv(kind === "review" ? "도서-서가점검-재확인.csv" : "도서-서가점검.csv", [reportHeader, ...copies.map(copy => [
          time(fresh.startedAt), time(fresh.closedAt), libraryBookNumber(copy), copy.title, copy.expected,
          copy.observed, time(copy.observedAt), statusLabels[copy.status], copy.loaned ? "예" : "아니오",
          copy.observedByName, copy.note, copy.noteByName, time(copy.noteAt), fresh.submittedByName, fresh.approvedByName, time(fresh.approvedAt),
        ])]);
      } else {
        const list = rows((await load(scope, alive, kind)).rows, exportRow);
        downloadInventoryCsv(kind === "loans" ? "도서-대여중.csv" : "도서-장서목록.csv", [
          catalogueHeader, ...list.map(book => [libraryBookNumber(book), book.title, book.location, book.verified ? "확인" : "미확인",
            conditionLabels[book.condition] || (book.loanedAt ? "대여 중" : !book.location ? "위치 확인 필요" : book.verified ? "대여 가능" : "실물 미확인"),
            time(book.loanedAt)]),
        ]);
      }
    });
  }

  const { copies, counts, locationOptions, inspectors, awaiting } = useMemo(() => {
    const copies = currentReport?.copies ?? [];
    const counts: Record<Status, number> = { confirmed: 0, unverified: 0, mismatch: 0 };
    const locations = new Set<string>();
    const inspectors = new Set(currentReport?.inspectorNames);
    let awaiting = 0;
    for (const copy of copies) {
      counts[copy.status]++;
      if (copy.expected) locations.add(copy.expected);
      if (copy.observed) locations.add(copy.observed);
      if (copy.observedByName) inspectors.add(copy.observedByName);
      if (copy.noteByName) inspectors.add(copy.noteByName);
      if (wasOnLoan(copy)) awaiting++;
    }
    return { copies, counts, locationOptions: [...locations].sort(), inspectors: [...inspectors], awaiting };
  }, [currentReport]);
  const reviewCount = counts.unverified + counts.mismatch;
  const onShelfCount = counts.unverified - awaiting;
  const filtered = useMemo(() => filter === "review" ? copies.filter(requiresReview)
    : filter === "on-shelf" ? copies.filter(needsShelfCheck)
    : filter === "loaned-at-start" ? copies.filter(wasOnLoan)
    : filter ? copies.filter(copy => copy.status === filter) : copies, [copies, filter]);
  const nextUnverified = copies.find(needsShelfCheck);
  const selectedCopy = openCopy ? copies.find(copy => copy.id === openCopy) : undefined;
  function closeCopy(showReview: boolean) {
    setOpenCopy(null);
    if (!showReview) return;
    filterReport(reviewCount > 0 ? "review" : "");
    requestAnimationFrame(() => resultsHeading.current?.focus());
  }

  return <section className="lb-audit" aria-label="서가 점검">
    <header className="lb-section-head"><div><h2>서가 점검</h2>
      <p>도서의 실물과 보관 위치를 확인하고 결과를 제출합니다.</p></div>
      {canWrite && <button type="button" className="lb-primary" disabled={busy} onClick={start}>{pendingStart.current ? "점검 시작 다시 확인" : "새 점검 시작"}</button>}
    </header>
    <FieldWorkflowGuide guide="shelf" />
    <div className="lb-audit-controls">
      <label className="lb-field">저장된 점검<select value={selected} disabled={busy} onChange={e => select(e.target.value)}>
        <option value="">조사일로 선택</option>
        {sessions.map(item => <option value={item.id} key={item.id}>{time(item.startedAt)} · {stateLabel(item)}</option>)}
      </select></label>
      <div className="lb-form-actions">
        <button type="button" disabled={busy} onClick={() => exportCsv("catalog")}>장서 목록 CSV</button>
        <button type="button" disabled={busy} onClick={() => exportCsv("loans")}>대여 중 목록 CSV</button>
        {selected && <button type="button" disabled={busy} onClick={refreshReport}>점검 다시 조회</button>}
      </div>
    </div>
    {currentReport && <>
      <div className="lb-detail lb-audit-controls">
        <div><strong>{time(currentReport.startedAt)} 조사 · {stateLabel(currentReport)}</strong>
          {currentReport.startedByName && <p>시작 담당자 {currentReport.startedByName}</p>}
          {inspectors.length > 0 && <p>점검자 {inspectors.join(", ")}</p>}
          {currentReport.pausedAt && <p>{time(currentReport.pausedAt)} 일시중지</p>}
          {currentReport.submittedAt && <p>제출 {currentReport.submittedByName} · {time(currentReport.submittedAt)}</p>}
          {currentReport.approvedAt && <p>승인 {currentReport.approvedByName} · {time(currentReport.approvedAt)}</p>}
          {currentReport.closedAt && !currentReport.approvedAt && <p>{time(currentReport.closedAt)} 마감</p>}
        </div>
        <div className="lb-form-actions">
          <button type="button" disabled={busy} onClick={() => exportCsv("detail")}>점검 결과 CSV</button>
          <button type="button" disabled={busy || !reviewCount} onClick={() => exportCsv("review")}>재확인 목록 CSV</button>
          {scanning && <>
            <button type="button" disabled={busy} onClick={() => transition("pause")}>점검 일시중지</button>
            <button type="button" className="lb-primary" disabled={busy} onClick={() => transition("submit")}>점검 결과 제출</button>
          </>}
          {canWrite && !currentReport.closedAt && !currentReport.submittedAt && currentReport.pausedAt &&
            <button type="button" className="lb-primary" disabled={busy} onClick={() => transition("resume")}>점검 이어서 진행</button>}
          {canWrite && !currentReport.closedAt && currentReport.submittedAt && currentReport.canApprove &&
            <button type="button" className="lb-primary" disabled={busy} onClick={() => transition("approve")}>점검 승인</button>}
        </div>
      </div>
      <section className="lb-audit-progress" aria-label="이번 회차 점검 현황">
        <header><h3>이번 회차 점검</h3>
          <span>전체 {copies.length}권 중 실물 확인 {counts.confirmed + counts.mismatch}권</span></header>
        <div className="lb-audit-review-buttons" role="group" aria-label="재확인 유형">
          <button type="button" aria-pressed={filter === "on-shelf"} onClick={() => showExceptions("on-shelf")}>
            <span>현장 확인 대상</span><strong>{onShelfCount}권</strong>
          </button>
          <button type="button" aria-pressed={filter === "mismatch"} onClick={() => showExceptions("mismatch")}>
            <span>위치 불일치</span><strong>{counts.mismatch}권</strong>
          </button>
          <button type="button" aria-pressed={filter === "loaned-at-start"} onClick={() => showExceptions("loaned-at-start")}>
            <span>미확인 · 시작 시 대여 중</span><strong>{awaiting}권</strong>
          </button>
        </div>
      </section>
      {scanning && <div className="lb-audit-scan">
        <label className="lb-field" htmlFor={locationId}>현재 서가 위치
          <input id={locationId} list={`${locationId}-locations`} value={location} maxLength={120} disabled={busy}
            placeholder="예시 · 자료실 A-2" onChange={e => setLocation(e.target.value)} />
          <datalist id={`${locationId}-locations`}>
            {locationOptions.map(name => <option value={name} key={name} />)}
          </datalist>
        </label>
        <div className="lb-audit-barcode-entry">
          <button type="button" className="lb-primary" disabled={busy || !nextUnverified || !location.trim()}
            onClick={() => nextUnverified && setOpenCopy(nextUnverified.id)}>실물 바코드로 연속 점검</button>
          {nextUnverified ? <p>다음 도서 <strong>{libraryBookNumber(nextUnverified)} · {nextUnverified.title}</strong>
            {nextUnverified.expected && <> · 장부 위치 {nextUnverified.expected}</>}</p>
            : <p>연속 점검할 현장 미확인 도서가 없습니다.</p>}
        </div>
        <LibraryScanner label="도서 QR" continuous disabled={!location.trim() || !!selectedCopy} paused={busy} targetKey={currentReport.id} onScan={scanQR} />
      </div>}
      <h3 className="lb-audit-results-heading" ref={resultsHeading} tabIndex={-1}>점검 결과</h3>
      <div className="lb-form-actions" role="group" aria-label="점검 결과 필터">
        <button type="button" aria-pressed={!filter} onClick={() => filterReport("")}>전체 {copies.length}권</button>
        <button type="button" aria-pressed={filter === "review"} onClick={() => filterReport("review")}>재확인 {reviewCount}권</button>
        {(["confirmed", "unverified"] as const).map(key => <button type="button" key={key} aria-pressed={filter === key}
          onClick={() => filterReport(key)}>{statusLabels[key]} {counts[key]}권</button>)}
      </div>
      {awaiting > 0 && <p>미확인 {counts.unverified}권 중 조사 시작 시 대여 중 {awaiting}권</p>}
      {filtered.length ? <>
        <ul className="lb-audit-copies" aria-label="서가 점검 결과">{filtered.slice(0, shown).map(copy => <li key={copy.id}>
          <button type="button" className="lb-audit-copy-row" aria-label={`도서 번호 ${libraryBookNumber(copy)} ${copy.title}`} disabled={busy}
            onClick={() => setOpenCopy(copy.id)}>
            <span><strong>{libraryBookNumber(copy)} · {copy.title}</strong>
              <small>장부 위치 {copy.expected || "미지정"} · 확인 위치 {copy.observed ?? "—"}{copy.loaned && " · 조사 시작 시 대여 중"}</small>
              {copy.note && <small>점검 메모 · {copy.note}</small>}
            </span>
            <span className={`lb-status ${copy.status === "confirmed" ? "lb-available" : "lb-unverified"}`}>{statusLabels[copy.status]}</span>
          </button>
        </li>)}</ul>
        {shown < filtered.length && <button type="button" onClick={() => setShown(count => count + 30)}>결과 더 보기</button>}
      </> : <p className="lb-empty">표시할 점검 결과가 없습니다.</p>}
    </>}
    {notice && <p className="lb-feedback" role="status" data-status-toast={toastMode}>{notice}</p>}
    {error && <p className="lb-error" role="alert">{error}</p>}
    {selectedCopy && <LibraryShelfAuditCopyDialog copy={selectedCopy} api={api} editable={scanning} location={location}
      close={closeCopy} onScan={scanCopy} onEdit={editCopy} />}
  </section>;
}
