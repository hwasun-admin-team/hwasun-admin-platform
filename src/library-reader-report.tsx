import { useMemo, useEffect, useLayoutEffect, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { createRoot } from "react-dom/client";
import type { SupabaseClient } from "@supabase/supabase-js";
import { createReaderReportApi, LibraryError, reportPageSize, type ReportReaderPage, type ReportLoan, type ReportPeriod, type ReportReader } from "./library-api";
import { LibraryIcon } from "./library-icons";
import { libraryKdcLabel, libraryKdcOtherPrefix } from "./library-kdc";
import { readerInsight } from "./library-reader-insight";
import { readerStats, reportDay } from "./library-reader-stats";
import institutionLogo from "./assets/institution-logo.png";
import "./library-reader-report.css";

type Filter = ReportPeriod & { search: string };
type Personal = { reader: ReportReader; loans: ReportLoan[] };
type Report = { filter: Filter; offset: number } & (
  | { page: ReportReaderPage; personal?: never }
  | { page?: never; personal: Personal }
);
type ReportProps = { client: SupabaseClient; projectId: string; userId: string; active: () => boolean; onDenied: () => void };
const periodText = ({ from, asOf }: ReportPeriod) => (from ?? "최초 대여일") + " ~ " + asOf;
const format = (n: number) => n.toLocaleString("ko-KR");

function Metrics({ items }: { items: [string, string][] }) {
  return <dl className="lr-metrics">{items.map(([name, value]) => <div key={name}>
    <dt>{name}</dt><dd>{value}</dd>
  </div>)}</dl>;
}

function Pager({ offset, size, total, change }: { offset: number; size: number; total: number; change: (offset: number) => void }) {
  if (total <= size) return null;
  return <div className="lr-pager">
    <button type="button" aria-label="이전 페이지" disabled={!offset} onClick={() => change(offset - size)}><LibraryIcon name="prev" /></button>
    <span aria-live="polite">{offset + 1}–{Math.min(total, offset + size)} / {format(total)}</span>
    <button type="button" aria-label="다음 페이지" disabled={offset + size >= total} onClick={() => change(offset + size)}><LibraryIcon name="next" /></button>
  </div>;
}

function Directory({ page, select, restore }: { page: ReportReaderPage; select?: (reader: ReportReader) => void; restore?: string }) {
  return <>
    <Metrics items={[["대여자", format(page.total) + "명"], ["전체 대여", format(page.totalLoans) + "건"],
      ["대여 중", format(page.totalActive) + "권"], ["후기 작성", format(page.totalReviews) + "건"]]} />
    <div className="lr-section-head"><h3>대여자 목록</h3>{select && <span>이름을 누르면 반납 기한과 대여 경향을 볼 수 있어요.</span>}</div>
    <table className="lr-table lr-readers" aria-label="대여자별 대여 현황">
      <thead><tr><th scope="col">대여자</th><th scope="col">최근 대여 도서</th><th scope="col">대여</th>
        <th scope="col">반납</th><th scope="col">대여 중</th><th scope="col">후기</th></tr></thead>
      <tbody>{page.readers.map(r => <tr key={r.borrowerId}>
        <th scope="row">{select ? <button type="button" className="lr-link" data-restore={restore === r.borrowerId || undefined} aria-label={r.name + " 대여 내역 보기"}
          onClick={() => select(r)}>{r.name}<LibraryIcon name="next" /></button> : r.name}</th>
        <td className="lr-title">{r.latestTitle}<small>{r.lastLoanDate}</small></td>
        <td data-col="대여">{r.loanCount}건</td><td data-col="반납">{r.returnedCount}건</td>
        <td data-col="대여 중">{r.activeCount}권</td><td data-col="후기">{r.reviewCount}건</td>
      </tr>)}</tbody>
    </table>
  </>;
}

const loanPageSize = 5;
const scopes = { all: "전체", active: "대여 중", late: "기한 지남", returned: "반납 완료" };
type Scope = keyof typeof scopes;
const overdue = (loan: ReportLoan, day: string) => !loan.returnedAt && loan.dueDate < day;
function History({ loans, asOf, printing }: { loans: ReportLoan[]; asOf: string; printing: boolean }) {
  const [scope, setScope] = useState<Scope>("all");
  const [offset, setOffset] = useState(0);
  const heading = useRef<HTMLHeadingElement>(null);
  const groups = useMemo(() => {
    const active = loans.filter(loan => !loan.returnedAt).sort((a, b) => a.dueDate.localeCompare(b.dueDate));
    const returned = loans.filter(loan => loan.returnedAt);
    return { all: [...active, ...returned], active, late: active.filter(loan => overdue(loan, asOf)), returned };
  }, [loans, asOf]);
  const rows = groups[scope];
  const visible = printing ? rows : rows.slice(offset, offset + loanPageSize);
  return <section className="lr-history">
    <div className="lr-section-head">
      <h3 ref={heading} tabIndex={-1}>대여·반납 내역</h3>
      {loans.length > 1 && <span>{scope === "returned" || !groups.active.length ? "최근 대여순" : "반납 기한이 빠른 책부터"}</span>}
    </div>
    {!printing && loans.length > 1 && <div role="group" aria-label="반납 상태별 보기" className="lr-scopes">
      {(Object.keys(scopes) as Scope[]).map(key => <button key={key} type="button" data-scope={key}
        aria-label={scopes[key] + " " + groups[key].length + "건"} aria-pressed={scope === key} disabled={!groups[key].length}
        onClick={() => { setScope(key); setOffset(0); }}>
        {scopes[key]} <b>{groups[key].length}</b>
      </button>)}
    </div>}
    <table className="lr-table lr-loans" aria-label="개인별 도서 대여 내역">
      <thead><tr><th scope="col">도서명 · 분류</th><th scope="col">대여일</th><th scope="col">반납 기한</th>
        <th scope="col">반납일</th><th scope="col">상태</th><th scope="col">후기</th></tr></thead>
      <tbody>{visible.map(loan => {
        const late = overdue(loan, asOf);
        const code = loan.kdcClassification;
        const field = code?.startsWith(libraryKdcOtherPrefix) ? "기타" : libraryKdcLabel(code) ?? "미분류";
        return <tr key={loan.loanId}>
          <th scope="row" className="lr-title">{loan.title}
            <small>{[loan.author, loan.bookNumber ? "번호 " + loan.bookNumber : null, field].filter(Boolean).join(" · ")}</small>
          </th>
          <td data-col="대여일">{reportDay(loan.loanedAt)}</td>
          <td><span className="lr-mobile-label" aria-hidden="true">반납 기한</span>{loan.dueDate}</td>
          <td data-col="반납일">{loan.returnedAt ? reportDay(loan.returnedAt) : "—"}</td>
          <td data-col="상태"><span className="lr-state" data-state={loan.returnedAt ? "returned" : late ? "late" : "active"}>
            {loan.returnedAt ? "반납 완료" : late ? "기한 지남" : loan.dueDate === asOf ? "기한 당일" : "대여 중"}</span>
            {late && <small>{(Date.parse(asOf) - Date.parse(loan.dueDate)) / 86_400_000}일 경과</small>}</td>
          <td data-col="후기">{loan.hasReview ? "작성" : loan.returnedAt ? "미작성" : "—"}</td>
        </tr>;
      })}</tbody>
    </table>
    {!printing && <Pager total={rows.length} size={loanPageSize} offset={offset} change={next => {
      setOffset(next); heading.current?.focus();
    }} />}
  </section>;
}

function PersonalReport({ personal: { loans }, period, printing }: { personal: Personal; period: ReportPeriod; printing: boolean }) {
  const stats = useMemo(() => readerStats(loans, period), [loans, period]);
  const insight = useMemo(() => loans.length >= 2 ? readerInsight(loans) : null, [loans]);
  const history = <History loans={loans} asOf={period.asOf} printing={printing} />;
  if (!insight) return <>{history}
    <p className="lr-help">조회 기간에 대여 기록이 한 건 있습니다. 두 건부터 통계를 볼 수 있습니다.</p>
  </>;
  const max = Math.max(1, ...stats.bars.map(bar => bar.count));
  return <>
    <Metrics items={[["월평균 대여", stats.average + "권"], ["대여한 달", stats.activeMonths + "개월"],
      ["같은 책 재대여", stats.repeat + "회"], ["후기 작성", stats.reviews + "건"]]} />
    {!printing && history}
    <section className="lr-insight">
      <div><h3>대여 경향</h3><span>{insight.predicted ? "다음 서가 제안" : "기록 요약"}</span></div>
      <strong>{insight.headline}</strong>
      {loans.length >= 3 && <p>{insight.description}</p>}
      {stats.frequentTitle ? <p>《{stats.frequentTitle[0]}》을 가장 많이 빌렸어요. 총 {stats.frequentTitle[1]}번이에요.</p>
        : stats.frequentAuthor && <p>{stats.frequentAuthor[0]} 작가의 책을 {stats.frequentAuthor[1]}번 빌렸어요.</p>}
      {printing && <small>전체 대여 {loans.length}건 · 반납 완료 {loans.length - stats.active}건 · 대여 중 {stats.active}권 중 기한 지남 {stats.overdue}권</small>}
      {loans.length === 2 && <small>월평균은 대여가 없는 달까지 포함해 {stats.months}개월로 계산합니다.</small>}
    </section>
    {loans.length >= 3 && <div className="lr-charts">
      <section><h3>월별 대여 <small>최근 {stats.bars.length}개월</small></h3>
        <ol className="lr-months">{stats.bars.map(bar =>
          <li key={bar.label} aria-label={bar.label + " " + bar.count + "권"} title={bar.label + " · " + bar.count + "권"}>
            <b>{bar.count}</b><i style={{ height: "max(2px, calc(var(--lr-bar-height, 66px) * " + bar.count / max + "))" }} /><span>{bar.month}월</span>
          </li>)}</ol>
        <small>월평균은 대여가 없는 달까지 포함해 {stats.months}개월로 계산합니다.</small>
      </section>
      <section><h3>대여 분야 <small>전체 {stats.groups.length}개 분야</small></h3>
        {stats.groups.length ? <ol className="lr-fields">{stats.groups.slice(0, 3).map(group => <li key={group.name}>
          <span>{group.name}</span><div><i style={{ width: group.count * 100 / loans.length + "%", backgroundColor: group.color }} /></div><b>{group.count}권</b>
        </li>)}</ol> : <p>분야가 등록된 책이 아직 없습니다.</p>}
        <small>전체 대여 중 상위 3개 분야 · 기타 및 미분류 {stats.unclassified}건</small>
      </section>
    </div>}
    {printing && history}
  </>;
}

type DirectoryActions = { select?: (reader: ReportReader) => void; restore?: string; change?: (offset: number) => void };
function ReportBody({ data, select, restore, change }: { data: Report } & DirectoryActions) {
  return <>
    {data.personal ? <PersonalReport personal={data.personal} period={data.filter} printing={!select} /> :
      <>
        <Directory page={data.page} select={select} restore={restore} />
        {change && <Pager total={data.page.total} size={reportPageSize} offset={data.offset} change={change} />}
      </>}
    <p className="lr-foot">이용 중인 교육생의 대여일 기준 · 취소 건 제외 · 후기는 작성 여부만 표시 · 대여는 완독을 뜻하지 않습니다.</p>
  </>;
}

const titleFor = (data: Report) => data.personal ? data.personal.reader.name + "님의 대여 기록" : "대여자별 현황";

function printReaderReport(data: Report) {
  const mount = document.createElement("article");
  mount.className = "lb-reader-print";
  mount.lang = "ko";
  document.body.append(mount);
  const root = createRoot(mount);
  let done = false;
  const clear = () => {
    if (done) return;
    done = true;
    window.removeEventListener("afterprint", clear);
    window.removeEventListener("pagehide", clear);
    mount.remove();
    queueMicrotask(() => root.unmount());
  };
  window.addEventListener("afterprint", clear, { once: true });
  window.addEventListener("pagehide", clear, { once: true });
  try {
    flushSync(() => root.render(<>
      <header><img src={institutionLogo} width="190" alt="화순장애인평생교육원" /><span>도서관리 · 내부용</span></header>
      <h1>{titleFor(data)}</h1>
      <p>{periodText(data.personal && !data.filter.from ? { ...data.filter, from: data.personal.reader.firstLoanDate } : data.filter)}{!data.personal && data.filter.search && " · 검색 결과"}</p>
      <ReportBody data={data} />
    </>));
    window.print();
    return clear;
  } catch { clear(); throw new Error("print"); }
}

function checkDetail(reader: ReportReader, loans: ReportLoan[]) {
  if (!loans.length || loans.length !== reader.loanCount ||
    loans.filter(l => l.hasReview).length !== reader.reviewCount ||
    loans.filter(l => !l.returnedAt).length !== reader.activeCount ||
    reportDay(loans[0].loanedAt) !== reader.lastLoanDate || loans[0].title !== reader.latestTitle ||
    reportDay(loans[loans.length - 1].loanedAt) !== reader.firstLoanDate) {
    throw new LibraryError("conflict", "조회 중 기록이 바뀌었습니다. 다시 조회해 주세요.");
  }
}

function fullDirectory(readers: ReportReader[]): ReportReaderPage {
  const sum = (field: "loanCount" | "activeCount" | "reviewCount") => readers.reduce((s, r) => s + r[field], 0);
  return { readers, total: readers.length, totalLoans: sum("loanCount"), totalActive: sum("activeCount"), totalReviews: sum("reviewCount") };
}

export function LibraryReaderReport({ client, projectId, userId, active, onDenied }: ReportProps) {
  const today = reportDay();
  const [form, setForm] = useState({ search: "", from: "", asOf: today });
  const [data, setData] = useState<Report | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const job = useRef(0);
  const paper = useRef<(() => void) | undefined>(undefined);
  const result = useRef<HTMLHeadingElement>(null);
  const filter: Filter = { search: form.search.trim(), asOf: form.asOf, ...(form.from ? { from: form.from } : {}) };
  const unapplied = data && (filter.search !== data.filter.search || filter.asOf !== data.filter.asOf || filter.from !== data.filter.from);
  const personal = data?.personal;

  const [restore, setRestore] = useState<string>();
  const focusNext = useRef(false);
  useLayoutEffect(() => {
    if (!focusNext.current || !data || busy) return;
    focusNext.current = false;
    const row = result.current?.closest(".lr-results")?.querySelector<HTMLButtonElement>("[data-restore=true]");
    (row ?? result.current)?.focus();
  }, [data, busy, restore]);

  async function load(query: Filter, offset = 0, reader?: ReportReader, print = false) {
    const request = ++job.current;
    const current = () => request === job.current && active();
    const api = createReaderReportApi(client, { projectId, userId }, current);
    paper.current?.();
    setBusy(true); setError("");
    if (!print) setData(null);
    const period = { asOf: query.asOf, ...(query.from ? { from: query.from } : {}) };
    const context = { filter: query, offset };
    try {
      let next: Report;
      if (reader) {
        // The selected row is enough for opening a report. Recheck identity and
        // the original page before printing, without walking the entire directory.
        if (print) {
          const page = await api.readerPage(period, query.search, offset);
          if (!current()) return;
          const id = reader.borrowerId;
          const fresh = page.readers.find(r => r.borrowerId === id);
          if (!fresh) {
            setData({ ...context, page });
            setError("대여자 목록이 변경되었습니다. 이름을 다시 선택해 주세요.");
            return;
          }
          reader = fresh;
        }
        const loans = await api.loans(period, reader.borrowerId);
        if (!current()) return;
        checkDetail(reader, loans);
        next = { ...context, personal: { reader, loans } };
      } else if (print) {
        const all = fullDirectory(await api.readers(period, query.search));
        if (!current()) return;
        const page = { ...all, readers: all.readers.slice(offset, offset + reportPageSize) };
        if (JSON.stringify(page) !== JSON.stringify(data?.page)) {
          setData(null);
          setError("대여자 목록이 변경되었습니다. 다시 조회한 뒤 출력해 주세요.");
          return;
        }
        paper.current = printReaderReport({ filter: query, offset: 0, page: all });
        return;
      } else {
        const page = await api.readerPage(period, query.search, offset);
        if (!current()) return;
        next = { ...context, page };
      }
      setData(next);
      if (print) {
        if (JSON.stringify(data?.personal) !== JSON.stringify(next.personal)) {
          setError("대여 기록이 바뀌었습니다. 최신 내용을 확인하고 다시 출력해 주세요.");
          return;
        }
        paper.current = printReaderReport(next);
      } else if (reader || data) {
        focusNext.current = true;
        setRestore(personal?.reader.borrowerId);
      }
    } catch (reason) {
      if (!current()) return;
      if (reason instanceof Error && reason.message === "print") {
        setError("인쇄 창을 열 수 없습니다. 인쇄 설정을 확인하고 다시 시도해 주세요.");
      } else {
        setData(null);
        if (reason instanceof LibraryError && reason.code === "access") {
          setForm({ search: "", from: "", asOf: today });
          onDenied();
          return;
        }
        setError(reason instanceof LibraryError ? reason.message : "대여 기록을 불러오지 못했습니다. 다시 조회해 주세요.");
      }
    } finally {
      if (current()) setBusy(false);
    }
  }
  useEffect(() => {
    void load({ search: "", asOf: reportDay() });
    return () => { job.current++; paper.current?.(); };
  }, [client, projectId, userId]);

  return <section className="lr-report" aria-label="관리자 대여 분석">
    {!personal && <>
      <form className="lr-query" onSubmit={event => {
        event.preventDefault();
        void load(filter);
      }}>
        <label>대여자 검색<input type="search" placeholder="이름으로 찾기" value={form.search} maxLength={100}
          disabled={busy} onChange={event => setForm({ ...form, search: event.target.value })} /></label>
        <label>시작일<input type="date" aria-describedby="lr-date-help" min="1900-01-01" max={form.asOf || today} value={form.from}
          disabled={busy} onChange={event => setForm({ ...form, from: event.target.value })} /></label>
        <label>기준일<input type="date" required min={form.from || "1900-01-01"} max={today} value={form.asOf}
          disabled={busy} onChange={event => setForm({ ...form, asOf: event.target.value })} /></label>
        <button type="submit" className="lb-primary" disabled={busy}><LibraryIcon name="search" />조회</button>
        <button type="button" disabled={busy} onClick={() => {
          setForm({ ...form, from: "", asOf: today }); void load({ asOf: today, search: filter.search });
        }}>전체 기간</button>
      </form>
      <p id="lr-date-help" className="lr-help">{unapplied ? "조회 버튼을 눌러 변경한 조건을 적용하세요." :
        "시작일을 비우면 첫 대여부터 조회합니다. 반납과 후기 작성 여부는 기준일 당시 기록입니다."}</p>
    </>}
    {busy && <p role="status" className="lr-help">대여 기록을 확인하고 있습니다.</p>}
    {error && <p role="alert" className="lb-error">{error}</p>}
    {data && !unapplied && <div className="lr-results" aria-busy={busy}>
      <div className="lr-head">
        <div>
          {personal && <button type="button" className="lr-link" disabled={busy} onClick={() => void load(data.filter, data.offset)}>
            <LibraryIcon name="prev" />목록으로</button>}
          <h2 ref={result} tabIndex={-1}>{titleFor(data)}</h2>
          <span>{periodText(personal && !data.filter.from ? { ...data.filter, from: personal.reader.firstLoanDate } : data.filter)}</span>
        </div>
        {(personal || !!data.page?.total) && <button type="button" className="lr-print" disabled={busy}
          onClick={() => void load(data.filter, data.offset, personal?.reader, true)}>
          <LibraryIcon name="print" />{personal ? "개인 보고서 출력" : "대여자 목록 출력"}
        </button>}
      </div>
      {personal || data.page?.total ? <ReportBody data={data} restore={restore} select={reader => {
        if (!busy) void load(data.filter, data.offset, reader);
      }} change={offset => { if (!busy) void load(data.filter, offset); }} /> :
        <p className="lb-empty">조건에 맞는 대여 기록이 없습니다. 이름이나 조회 기간을 확인하세요.</p>}
    </div>}
  </section>;
}
