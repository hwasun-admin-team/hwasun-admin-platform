import type { SupabaseClient } from "@supabase/supabase-js";
import { describe, expect, it, vi } from "vitest";
import { createReaderReportApi, reportPageSize, type ReportLoan, type ReportReader, type ReportReaderPage } from "../src/library-api";

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const scope = { projectId: id(1), userId: id(2) };
const period = { from: "2026-01-01", asOf: "2026-12-16" };
const reader = (i: number): ReportReader => ({
  borrowerId: id(1000 + i), name: `합성 이용자 ${i}`, loanCount: 3, activeCount: 1, returnedCount: 2,
  reviewCount: 1, firstLoanDate: "2026-03-01", lastLoanDate: "2026-12-14", annualLoans: 3, latestTitle: "시험용 도서",
});
const loan = (i: number): ReportLoan => ({
  // A copy can be borrowed again. Only the loan ID must be unique.
  loanId: id(2000 + i), bookId: id(3000 + i % 10), bookNumber: i % 10 ? String(i % 10) : null,
  title: `합성 도서 ${i % 10}`, author: "", kdcClassification: i % 2 ? "813" : null,
  loanedAt: new Date(Date.UTC(2026, 11, 14 - i)).toISOString(),
  returnedAt: i ? new Date(Date.UTC(2026, 11, 15 - i)).toISOString() : null,
  dueDate: new Date(Date.UTC(2026, 11, 21 - i)).toISOString().slice(0, 10), hasReview: i % 2 === 1,
});
const readers = Array.from({ length: 205 }, (_, i) => reader(i));
const loans = Array.from({ length: 200 }, (_, i) => loan(i));

function report(reply: (offset: number) => unknown, active = () => true) {
  const rpc = vi.fn(async (_name: string, args: { p_query: { offset: number } }) => reply(args.p_query.offset));
  const api = createReaderReportApi({ rpc } as unknown as SupabaseClient, scope, active);
  return { api, rpc };
}

describe("createReaderReportApi", () => {
  const page = (offset: number, total = readers.length): ReportReaderPage => ({
    readers: readers.slice(offset, Math.min(total, offset + 25)), total,
    totalLoans: total * 3, totalActive: total, totalReviews: total,
  });

  it.each([0, 25, 200])("requests just one scoped reader page at offset %i and keeps the full filtered totals", async offset => {
    const expected = page(offset);
    const { api, rpc } = report(() => ({ data: {
      ...expected, contact: "비공개", readers: expected.readers.map(entry => ({ ...entry, review: "후기 원문" })),
    } }));
    expect(reportPageSize).toBe(25);
    await expect(api.readerPage(period, "합성", offset)).resolves.toStrictEqual(expected);
    expect(rpc.mock.calls).toEqual([["portal_library_reader_report_v1", {
      p_project_id: scope.projectId, p_expected_actor_id: scope.userId,
      p_query: { ...period, search: "합성", kind: "readers", limit: 25, offset },
    }]]);
  });

  it("accepts an empty first page and a trailing year longer than the selected period", async () => {
    const { api, rpc } = report(() => ({ data: page(0, 0) }));
    await expect(api.readerPage({ asOf: period.asOf }, "", 0)).resolves.toEqual(page(0, 0));
    expect(rpc.mock.calls[0][1].p_query).not.toHaveProperty("from");
    const single = { ...page(0, 1), readers: [{ ...reader(0), annualLoans: 9 }] };
    await expect(report(() => ({ data: single })).api.readerPage(period, "", 0)).resolves.toEqual(single);
  });

  it("rejects invalid page ranges before sending any query", async () => {
    const { api, rpc } = report(() => ({}));
    for (const offset of [-1, 0.5, Number.NaN, Number.POSITIVE_INFINITY, 2147483648]) {
      await expect(api.readerPage(period, "", offset)).rejects.toMatchObject({ code: "invalid" });
    }
    for (const from of ["2026-02-29", "2026-12-17"]) {
      await expect(api.readerPage({ ...period, from }, "", 0)).rejects.toMatchObject({ code: "invalid" });
    }
    await expect(api.readerPage(period, "가".repeat(101), 0)).rejects.toMatchObject({ code: "invalid" });
    expect(rpc).not.toHaveBeenCalled();
  });

  it("discards short, oversized, repeated and vanished pages", async () => {
    for (const batch of [readers.slice(0, 24), readers.slice(0, 26), [...readers.slice(0, 24), readers[0]]]) {
      const { api } = report(() => ({ data: { ...page(0), readers: batch } }));
      await expect(api.readerPage(period, "", 0)).rejects.toMatchObject({ code: "conflict" });
    }
    const { api } = report(() => ({ data: page(25, 25) }));
    await expect(api.readerPage(period, "", 25)).rejects.toMatchObject({ code: "conflict" });
  });

  it("rejects missing or impossible full totals and out-of-period reader dates", async () => {
    for (const data of [
      { ...page(0), totalLoans: undefined }, { ...page(0), totalActive: "205" }, { ...page(0), totalReviews: -1 },
      { ...page(0, 1), totalLoans: 4 }, { ...page(0, 1), totalActive: 2 }, { ...page(0, 1), totalReviews: 0 },
      { ...page(0, 26), totalLoans: 75 }, { ...page(0, 26), totalActive: 27, totalReviews: 27 },
      { ...page(0, 1), readers: [{ ...reader(0), firstLoanDate: "2025-12-31" }] },
      { ...page(0, 1), readers: [{ ...reader(0), lastLoanDate: "2026-12-17" }] },
      { ...page(0, 1), readers: [{ ...reader(0), lastLoanDate: "2026-02-28" }] },
    ]) {
      await expect(report(() => ({ data })).api.readerPage(period, "", 0)).rejects.toMatchObject({ code: "unavailable" });
    }
  });

  it("withholds a page after a permission error or a change of account", async () => {
    const denied = report(() => ({ error: { code: "42501", message: "비공개" } }));
    await expect(denied.api.readerPage(period, "", 0)).rejects.toMatchObject({
      code: "access", message: expect.not.stringContaining("비공개"),
    });
    let active = true;
    const changed = report(() => { active = false; return { data: page(0) }; }, () => active);
    await expect(changed.api.readerPage(period, "", 0)).rejects.toMatchObject({ code: "access" });
  });

  it("returns the full reader list in order and scopes every page to the same project, actor, period and search", async () => {
    const { api, rpc } = report(offset => ({ data: {
      total: readers.length, readers: readers.slice(offset, offset + 100).map(entry => ({
        ...entry, review: "후기 원문", contact: "비공개 연락처", institutionNumber: "내부 번호",
      })),
    } }));
    expect(await api.readers(period, "합성")).toStrictEqual(readers);
    expect(rpc.mock.calls).toEqual([0, 100, 200].map(offset => ["portal_library_reader_report_v1", {
      p_project_id: scope.projectId, p_expected_actor_id: scope.userId,
      p_query: { ...period, search: "합성", kind: "readers", limit: 100, offset },
    }]));
  });

  it("keeps repeat loans and review flags, strips private text and stops at an exact page boundary", async () => {
    const { api, rpc } = report(offset => ({ data: {
      total: loans.length, loans: loans.slice(offset, offset + 100).map(entry => ({
        ...entry, author: null, review: "후기 원문", note: "담당자 메모", borrowerName: "대여자 이름",
      })),
    } }));
    const { borrowerId } = readers[0];
    expect(await api.loans({ asOf: period.asOf }, borrowerId)).toStrictEqual(loans);
    expect(rpc.mock.calls).toEqual([0, 100].map(offset => ["portal_library_reader_report_v1", {
      p_project_id: scope.projectId, p_expected_actor_id: scope.userId,
      p_query: { asOf: period.asOf, borrowerId, kind: "loans", limit: 100, offset },
    }]));
  });

  it("accepts an empty result without another request", async () => {
    const { api, rpc } = report(() => ({ data: { total: 0, readers: [] } }));
    await expect(api.readers(period, "")).resolves.toEqual([]);
    expect(rpc).toHaveBeenCalledTimes(1);
  });

  it.each(["duplicate", "changed total", "short page"])("rejects the entire report on a second-page %s", async problem => {
    const { api, rpc } = report(offset => {
      const batch = readers.slice(offset, offset + 100);
      if (offset && problem === "duplicate") batch[0] = { ...batch[0], borrowerId: readers[2].borrowerId };
      if (offset && problem === "short page") batch.pop();
      const total = offset && problem === "changed total" ? readers.length + 1 : readers.length;
      return { data: { total, readers: batch } };
    });
    await expect(api.readers(period, "")).rejects.toMatchObject({ code: "conflict" });
    expect(rpc).toHaveBeenCalledTimes(2);
  });

  it("rejects duplicate loan IDs even within the first page", async () => {
    const { api } = report(() => ({ data: { total: 2, loans: [loans[0], { ...loans[1], loanId: loans[0].loanId }] } }));
    await expect(api.loans(period, readers[0].borrowerId)).rejects.toMatchObject({ code: "conflict" });
  });

  it("rejects inconsistent totals, impossible review counts, invalid timestamps and reviews on active loans", async () => {
    for (const fields of [{ returnedCount: 1 }, { reviewCount: 3 }, { firstLoanDate: "invalid" }]) {
      const { api } = report(() => ({ data: { total: 1, readers: [{ ...readers[0], ...fields }] } }));
      await expect(api.readers(period, "")).rejects.toMatchObject({ code: "unavailable" });
    }
    for (const fields of [{ hasReview: true }, { loanedAt: "invalid" }, { returnedAt: "invalid" }, { dueDate: "invalid" }]) {
      const { api } = report(() => ({ data: { total: 1, loans: [{ ...loans[0], ...fields }] } }));
      await expect(api.loans(period, readers[0].borrowerId)).rejects.toMatchObject({ code: "unavailable" });
    }
  });

  it("neither starts with a stale session nor releases a final page received after an account change", async () => {
    let active = false;
    const { api, rpc } = report(offset => {
      if (offset === 100) active = false;
      return { data: { total: loans.length, loans: loans.slice(offset, offset + 100) } };
    }, () => active);
    await expect(api.readers(period, "")).rejects.toMatchObject({ code: "access" });
    expect(rpc).not.toHaveBeenCalled();
    active = true;
    await expect(api.loans(period, readers[0].borrowerId)).rejects.toMatchObject({ code: "access" });
    expect(rpc).toHaveBeenCalledTimes(2);
  });

  it.each(["42501", "28000"])("discards previous pages and hides the raw RPC error on %s", async code => {
    const message = "합성 서버 응답 원문";
    const { api, rpc } = report(offset => offset
      ? { data: null, error: { code, message } }
      : { data: { total: readers.length, readers: readers.slice(0, 100) } });
    await expect(api.readers(period, "")).rejects.toMatchObject({
      code: "access", message: expect.not.stringContaining(message),
    });
    expect(rpc).toHaveBeenCalledTimes(2);
  });
});
