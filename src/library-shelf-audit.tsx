import { useEffect, useId, useMemo, useRef, useState } from "react";
import type { SupabaseClient } from "@supabase/supabase-js";
import { downloadInventoryCsv } from "./inventory-csv";
import { LibraryScanner, parseLibraryQR } from "./library-field";
import { opsUUID } from "./operations-model";
import "./library-shelf-audit.css";

type Scope = { client: SupabaseClient; projectId: string; userId: string; active: () => boolean; onReadDenied: () => void };
type Action = "list" | "detail" | "start" | "scan" | "finish" | "catalog" | "loans";
const statusLabels = { confirmed: "확인 완료", unverified: "미확인", mismatch: "위치 불일치" } as const;
type Status = keyof typeof statusLabels;
type ReportFilter = Status | "review" | "";
type Session = { id: string; startedAt: string; closedAt: string | null };
type Observation = { id: string; serial: number; observed: string | null; observedAt: string | null; status: Status };
type Copy = Observation & { title: string; expected: string; loaned: boolean };
type Report = Session & { copies: Copy[] };
type ExportRow = { serial: number; title: string; location: string; condition: "ok" | "missing" | "damaged"; verified: boolean; loanedAt: string | null };
const formatter = new Intl.DateTimeFormat("ko-KR", { timeZone: "Asia/Seoul", dateStyle: "medium", timeStyle: "short" });
const time = (date: string | null) => date ? formatter.format(new Date(date)) : "";
const errors: Record<string, string> = {
  library_shelf_unknown_book: "조사를 시작할 때 대장에 들어 있던 도서의 QR을 읽어 주세요.",
  library_shelf_unknown_session: "이 기관에서 해당 서가 점검을 찾을 수 없습니다.",
  library_shelf_session_closed: "이미 마감한 점검입니다. 목록을 다시 열어 주세요.",
  library_shelf_invalid_location: "실제로 도서를 확인한 위치를 한 줄로 입력해 주세요.",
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
function optionalDate(value: unknown) { return value === null ? null : date(value); }
function flag(value: unknown): boolean { return typeof value === "boolean" ? value : invalid(); }
function serial(value: unknown): number {
  return typeof value === "number" && Number.isSafeInteger(value) && value > 0 ? value : invalid();
}
function rows<T>(value: unknown, parse: (value: unknown) => T): T[] { return Array.isArray(value) ? value.map(parse) : invalid(); }
function session(value: unknown): Session {
  const v = object(value);
  return { id: uuid(v.id), startedAt: date(v.startedAt), closedAt: optionalDate(v.closedAt) };
}
function observation(v: Record<string, unknown>): Observation {
  if (v.status !== "confirmed" && v.status !== "unverified" && v.status !== "mismatch") return invalid();
  return { id: uuid(v.id), serial: serial(v.serial), observed: v.observed === null ? null : strings(v.observed),
    observedAt: optionalDate(v.observedAt), status: v.status };
}
function report(value: Record<string, unknown>): Report {
  return { ...session(value), copies: rows(value.copies, copy => {
    const v = object(copy);
    return { ...observation(v), title: strings(v.title), expected: strings(v.expected), loaned: flag(v.loaned) };
  }) };
}
function exportRow(value: unknown): ExportRow {
  const v = object(value);
  if (v.condition !== "ok" && v.condition !== "missing" && v.condition !== "damaged") return invalid();
  return { serial: serial(v.serial), title: strings(v.title), location: strings(v.location), verified: flag(v.verified),
    condition: v.condition, loanedAt: optionalDate(v.loanedAt) };
}

async function load(scope: Scope, active: () => boolean, action: Action, input: {
  p_audit_id?: string; p_book_id?: string; p_location?: string;
} = {}) {
  const check = () => {
    if (!active()) throw new Error("계정·기관이 바뀌었습니다. 현재 기관에서 다시 열어 주세요.");
  };
  check();
  const { data, error } = await scope.client.rpc("portal_library_shelf_audit_v1", {
    p_project_id: scope.projectId, p_expected_actor_id: scope.userId, p_action: action, ...input,
  });
  check();
  if (error) {
    if (error.code === "42501") {
      if (action === "list" || action === "detail" || action === "catalog" || action === "loans") scope.onReadDenied();
      throw new Error("현재 기관의 도서 열람·점검 권한을 확인해 주세요.");
    }
    if (errors[error.message]) throw new Error(errors[error.message]);
    throw new Error("서버에서 처리 결과를 받지 못했습니다. 연결을 확인하고 같은 작업을 다시 시도해 주세요.");
  }
  return object(data);
}

const conditionLabels = { ok: "", missing: "분실 신고", damaged: "훼손" } as const;
const reportHeader = ["조사 시작", "마감", "소장번호", "도서명", "장부 위치", "확인 위치", "확인 일시", "점검 결과", "조사 시작 시 대출 중"];
const catalogueHeader = ["소장번호", "도서명", "보관 위치", "실물 확인", "상태", "대출 일시"];
const requiresReview = (copy: Copy) => copy.status !== "confirmed";

export function LibraryShelfAudit({ canWrite, ...scope }: Scope & { canWrite: boolean }) {
  const [sessions, setSessions] = useState<Session[]>([]);
  const [selected, setSelected] = useState("");
  const [currentReport, setCurrentReport] = useState<Report | null>(null);
  const [location, setLocation] = useState("");
  const [filter, setFilter] = useState<ReportFilter>("");
  const [shown, setShown] = useState(30);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  const pendingStart = useRef<string | null>(null);
  const mounted = useRef(false);
  const inFlight = useRef(false);
  const locationId = useId();
  const alive = () => mounted.current && scope.active();

  function showReport(next: Report) {
    setCurrentReport(next);
    setSelected(next.id);
    setFilter("");
    setShown(30);
  }

  async function run(task: () => Promise<void>) {
    if (inFlight.current || !alive()) return;
    inFlight.current = true; setBusy(true); setNotice(""); setError("");
    try { await task(); }
    catch (reason) { if (alive()) setError(reason instanceof Error ? reason.message : "서가 점검을 처리하지 못했습니다."); }
    finally { inFlight.current = false; if (alive()) setBusy(false); }
  }

  useEffect(() => {
    mounted.current = true;
    void run(async () => setSessions(rows((await load(scope, alive, "list")).sessions, session)));
    return () => { mounted.current = false; };
  }, []);

  function select(id: string) {
    setSelected(id); setCurrentReport(null);
    if (id) void run(async () => showReport(report(await load(scope, alive, "detail", { p_audit_id: id }))));
  }

  function start() {
    if (!canWrite) return;
    const id = pendingStart.current ??= crypto.randomUUID();
    void run(async () => {
      const next = report(await load(scope, alive, "start", { p_audit_id: id }));
      pendingStart.current = null;
      setSessions(previous => previous.some(row => row.id === next.id) ? previous : [next, ...previous]);
      showReport(next);
      setNotice("새 서가 점검을 시작했습니다.");
    });
  }

  async function scan(raw: string) {
    if (!canWrite || !currentReport || currentReport.closedAt || !location.trim()) return;
    const id = parseLibraryQR(raw, scope.projectId);
    await run(async () => {
      const next = observation(await load(scope, alive, "scan", { p_audit_id: currentReport.id, p_book_id: id, p_location: location.trim() }));
      if (next.id !== id || !next.observedAt || next.status === "unverified") invalid();
      setCurrentReport(previous => previous && { ...previous, copies: previous.copies.map(copy => copy.id === id ? { ...copy, ...next } : copy) });
      setNotice(`소장번호 ${next.serial} · ${statusLabels[next.status]}`);
    });
  }

  function finish() {
    if (!canWrite || !currentReport || currentReport.closedAt ||
      !window.confirm("이 점검을 마감할까요? 미확인 도서는 결과에 그대로 남습니다.")) return;
    void run(async () => {
      const next = report(await load(scope, alive, "finish", { p_audit_id: currentReport.id }));
      setSessions(previous => previous.map(entry => entry.id === next.id ? next : entry));
      showReport(next); setNotice("서가 점검 결과를 마감했습니다.");
    });
  }

  function exportCsv(kind: "detail" | "review" | "catalog" | "loans") {
    void run(async () => {
      if (kind === "detail" || kind === "review") {
        if (!currentReport) return;
        const fresh = report(await load(scope, alive, "detail", { p_audit_id: currentReport.id }));
        const copies = kind === "review" ? fresh.copies.filter(requiresReview) : fresh.copies;
        downloadInventoryCsv(kind === "review" ? "도서-서가점검-재확인.csv" : "도서-서가점검.csv", [reportHeader, ...copies.map(copy => [
          time(fresh.startedAt), time(fresh.closedAt), copy.serial, copy.title, copy.expected,
          copy.observed, time(copy.observedAt), statusLabels[copy.status], copy.loaned ? "예" : "아니오",
        ])]);
      } else {
        const list = rows((await load(scope, alive, kind)).rows, exportRow);
        downloadInventoryCsv(kind === "loans" ? "도서-대출중.csv" : "도서-장서목록.csv", [
          catalogueHeader, ...list.map(book => [book.serial, book.title, book.location, book.verified ? "확인" : "미확인",
            conditionLabels[book.condition] || (book.loanedAt ? "대출 중" : !book.location ? "위치 확인 필요" : book.verified ? "대출 가능" : "실물 미확인"),
            time(book.loanedAt)]),
        ]);
      }
    });
  }

  const { copies, counts, locationOptions, awaiting } = useMemo(() => {
    const copies = currentReport?.copies ?? [];
    const counts: Record<Status, number> = { confirmed: 0, unverified: 0, mismatch: 0 };
    const locations = new Set<string>();
    let awaiting = 0;
    for (const copy of copies) {
      counts[copy.status]++;
      if (copy.expected) locations.add(copy.expected);
      if (copy.loaned && copy.status === "unverified") awaiting++;
    }
    return { copies, counts, locationOptions: [...locations].sort(), awaiting };
  }, [currentReport]);
  const reviewCount = counts.unverified + counts.mismatch;
  const filtered = useMemo(() => filter === "review" ? copies.filter(requiresReview)
    : filter ? copies.filter(copy => copy.status === filter) : copies, [copies, filter]);
  const scanning = currentReport && !currentReport.closedAt && canWrite;
  return <section className="lb-audit" aria-label="서가 점검">
    <header className="lb-section-head"><div><h2>서가 점검</h2>
      <p>조사 시작 시점의 장부와 실물 위치를 대조합니다. 미확인 도서는 점검 결과에서 확인할 수 있습니다.</p></div>
      {canWrite && <button type="button" className="lb-primary" disabled={busy} onClick={start}>{pendingStart.current ? "점검 시작 다시 확인" : "새 점검 시작"}</button>}
    </header>
    <div className="lb-audit-controls">
      <label className="lb-field">저장된 점검<select value={selected} disabled={busy} onChange={e => select(e.target.value)}>
        <option value="">조사일로 선택</option>
        {sessions.map(item => <option value={item.id} key={item.id}>{time(item.startedAt)} · {item.closedAt ? "마감" : "진행 중"}</option>)}
      </select></label>
      <div className="lb-form-actions">
        <button type="button" disabled={busy} onClick={() => exportCsv("catalog")}>장서 목록 CSV</button>
        <button type="button" disabled={busy} onClick={() => exportCsv("loans")}>대출 중 목록 CSV</button>
        {selected && <button type="button" disabled={busy} onClick={() => select(selected)}>점검 다시 조회</button>}
      </div>
    </div>
    {currentReport && <>
      <div className="lb-detail lb-audit-controls">
        <div><strong>{time(currentReport.startedAt)} 조사</strong>
          <p>{currentReport.closedAt ? `${time(currentReport.closedAt)} 마감` : "진행 중"}</p></div>
        <div className="lb-form-actions">
          <button type="button" disabled={busy} onClick={() => exportCsv("detail")}>점검 결과 CSV</button>
          <button type="button" disabled={busy || !reviewCount} onClick={() => exportCsv("review")}>재확인 목록 CSV</button>
          {scanning && <button type="button" disabled={busy} onClick={finish}>점검 마감</button>}
        </div>
      </div>
      {scanning && <div className="lb-audit-scan">
        <label className="lb-field" htmlFor={locationId}>현재 서가 위치
          <input id={locationId} list={`${locationId}-locations`} value={location} maxLength={120} disabled={busy}
            placeholder="예시 · 자료실 A-2" onChange={e => setLocation(e.target.value)} />
          <datalist id={`${locationId}-locations`}>
            {locationOptions.map(name => <option value={name} key={name} />)}
          </datalist>
        </label>
        <LibraryScanner label="도서 QR" continuous disabled={!location.trim()} paused={busy} targetKey={currentReport.id} onScan={scan} />
      </div>}
      <div className="lb-form-actions" role="group" aria-label="점검 결과 필터">
        <button type="button" aria-pressed={!filter} onClick={() => { setFilter(""); setShown(30); }}>전체 {copies.length}권</button>
        <button type="button" aria-pressed={filter === "review"} onClick={() => { setFilter("review"); setShown(30); }}>재확인 {reviewCount}권</button>
        {(Object.keys(statusLabels) as Status[]).map(key => <button type="button" key={key} aria-pressed={filter === key}
          onClick={() => { setFilter(key); setShown(30); }}>{statusLabels[key]} {counts[key]}권</button>)}
      </div>
      {awaiting > 0 && <p>미확인 {counts.unverified}권 중 조사 시작 시 대출 중 {awaiting}권</p>}
      {filtered.length ? <>
        <ul className="lb-audit-copies">{filtered.slice(0, shown).map(copy => <li key={copy.id}>
          <div><strong>{copy.serial} · {copy.title}</strong>
            <small>장부 위치 {copy.expected || "미지정"} · 확인 위치 {copy.observed ?? "—"}{copy.loaned && " · 조사 시작 시 대출 중"}</small></div>
          <span className={`lb-status ${copy.status === "confirmed" ? "lb-available" : "lb-unverified"}`}>{statusLabels[copy.status]}</span>
        </li>)}</ul>
        {shown < filtered.length && <button type="button" onClick={() => setShown(count => count + 30)}>결과 더 보기</button>}
      </> : <p className="lb-empty">표시할 점검 결과가 없습니다.</p>}
    </>}
    {notice && <p className="lb-feedback" role="status">{notice}</p>}
    {error && <p className="lb-error" role="alert">{error}</p>}
  </section>;
}
