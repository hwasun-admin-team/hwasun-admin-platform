import { describe, expect, it, vi } from "vitest";
import { PDFDocument } from "pdf-lib";
import { readReceiptPdf } from "../server/receipt-pdf-reader";
import {
  parsePdfReading, pdfDigest, preflightPdf, readPdfUntil, verifiedPdfPreview,
  type PdfReading, type PdfRow, type PdfReviewRequest,
} from "../src/receipt-pdf-reader";
import { reconcilePdfRows } from "../src/receipt-pdf-reconcile";
import { receiptUnitResolver } from "../src/receipt-review-unit";
import type { InventoryReceiptLine } from "../src/inventory-receipt";

const source: PdfRow = {
  page: 1, row: 1, ordinal: "7", quote: "합성 공책 A5 2 3,000 6,000", name: "합성 공책", spec: "A5",
  quantity: 2, unit: null, unitPrice: 3000, lineAmount: 6000, uncertain: [],
};
const result = (row: Partial<PdfRow> = {}): PdfReading => ({
  kind: "items", date: "2031-04-09", vendor: "합성상점", unread: 0, rows: [{ ...source, ...row }],
});
const response = (data: unknown) => ({ status: "completed", output: [{ type: "message", status: "completed",
  role: "assistant", content: [{ type: "output_text", text: JSON.stringify(data) }] }] });
const approved = {
  actorId: "synthetic", projectId: "pilot", mayReceive: true, mayTransferEvidence: true,
  budgetApproved: true, retentionApproved: true, model: "approved-mock",
};
function server() {
  return { authorize: vi.fn(async () => ({ ...approved })), reserve: vi.fn(async () => true),
    responses: { create: vi.fn(async (_input: unknown, _options: unknown): Promise<unknown> => response(result())) } };
}
async function sample(pages = 1) {
  const file = await PDFDocument.create();
  for (let i = 0; i < pages; i++) file.addPage().drawText("Synthetic data only");
  return new File([new Uint8Array(await file.save())], "PRIVATE_SYNTHETIC.pdf", { type: "application/pdf" });
}
async function request(pages = 1): Promise<PdfReviewRequest> {
  const pdf = await sample(pages);
  return { pdf, documentId: crypto.randomUUID(), requestId: crypto.randomUUID(), digest: await pdfDigest(pdf) };
}
const signal = () => new AbortController().signal;

describe("institutional PDF reader · in-memory fixtures only", () => {
  it("uses a single unnamed PDF, a strict schema and no persistence or tools", async () => {
    const s = server(), input = await request(2);
    const result = await readReceiptPdf(s, input, signal());
    expect(s.responses.create).toHaveBeenCalledTimes(1);
    const [payload, options] = s.responses.create.mock.calls[0];
    expect(options).toMatchObject({ maxRetries: 0 });
    expect(payload).toMatchObject({ model: approved.model, store: false, tools: [],
      text: { format: { type: "json_schema", strict: true, schema: { additionalProperties: false } } },
      input: [{ role: "user", content: [{ type: "input_file", filename: "evidence.pdf",
        file_data: "data:application/pdf;base64," + Buffer.from(await input.pdf.arrayBuffer()).toString("base64") }] }] });
    for (const text of ["PRIVATE_SYNTHETIC", input.requestId, input.digest, input.documentId])
      expect(JSON.stringify(payload)).not.toContain(text);
    expect(result).toMatchObject({ pages: 2, digest: input.digest });
    expect(verifiedPdfPreview(result, input).preview.lines[0].evidence?.source).toEqual({ page: 1, row: 1, printedNumber: "7" });
    expect(() => verifiedPdfPreview({ ...result, requestId: crypto.randomUUID() }, input)).toThrow();
  });
  it.each(["mayReceive", "mayTransferEvidence", "budgetApproved", "retentionApproved"])("denies absent %s before a model call", async flag => {
    const s = server();
    s.authorize.mockResolvedValue({ ...approved, [flag]: false });
    await expect(readReceiptPdf(s, await request(), signal())).rejects.toMatchObject({ code: "access" });
    expect(s.responses.create).not.toHaveBeenCalled();
  });
  it("rejects duplicate or out-of-budget work and changed scopes", async () => {
    const s = server(), r = await request();
    s.reserve.mockResolvedValueOnce(false);
    await expect(readReceiptPdf(s, r, signal())).rejects.toMatchObject({ code: "access" });
    s.authorize.mockResolvedValueOnce(approved).mockResolvedValueOnce({ ...approved, projectId: "other" });
    await expect(readReceiptPdf(s, r, signal())).rejects.toMatchObject({ code: "access" });
    expect(s.responses.create).not.toHaveBeenCalled();
    s.authorize.mockResolvedValueOnce(approved).mockResolvedValueOnce(approved).mockResolvedValueOnce({ ...approved, mayReceive: false });
    await expect(readReceiptPdf(s, r, signal())).rejects.toMatchObject({ code: "access" });
    expect(s.responses.create).toHaveBeenCalledTimes(1);
  });
  it("rejects wrong type, bytes, oversized, invalid page count or digest", async () => {
    const s = server(), r = await request();
    const big = new File(["%PDF-1.7", new Uint8Array(20 * 1024 * 1024), "%%EOF"], "wide.pdf");
    for (const pdf of [new File(["not a PDF"], "false.pdf"), new File([r.pdf], "bad.pdf", { type: "image/jpeg" }),
      new File([r.pdf], "test.exe"), big, await sample(6)])
      await expect(preflightPdf(pdf)).rejects.toMatchObject({ code: "file" });
    await expect(readReceiptPdf(s, { ...r, digest: "a".repeat(64) }, signal())).rejects.toMatchObject({ code: "file" });
    await expect(readReceiptPdf(s, await request(6), signal())).rejects.toMatchObject({ code: "file" });
    expect(s.responses.create).not.toHaveBeenCalled();
  });
  it("fails closed on refusal, incomplete output, commands, extra fields and malformed source anchors", async () => {
    const s = server(), r = await request();
    for (const value of [{ ...response(result()), status: "incomplete" }, { status: "completed", output: [{ type: "function_call" }] },
      { status: "completed", output: [{ type: "message", content: [{ type: "refusal" }] }] },
      response({ ...result(), confirmed: true }), response(result({ page: 2 })), response(result({ quote: "https://example.invalid" }))]) {
      s.responses.create.mockResolvedValueOnce(value);
      await expect(readReceiptPdf(s, r, signal())).rejects.toMatchObject({ code: "result" });
    }
  });
  it("does not accept action text, duplicate rows, totals or non-evidence numbers", () => {
    for (const name of ["=제출()", "카드 결제", "승인금액", "체크카드 결제", "연락처", "거래일시", "과세금액", "총계", "https://example.invalid", "010-1234-5678"]) {
      expect(() => parsePdfReading(result({ name, quote: name }), 1)).toThrow();
    }
    expect(() => parsePdfReading({ ...result(), rows: [source, source] }, 1)).toThrow();
    expect(parsePdfReading(result({ quantity: 22, lineAmount: null }), 1).rows[0].quantity).toBeNull();
    expect(parsePdfReading(result({ unitPrice: 2 }), 1).rows[0].quantity).toBeNull();
    expect(parsePdfReading(result({ uncertain: ["unitPrice", "quantity"] }), 1).rows[0])
      .toMatchObject({ unitPrice: null, quantity: null, lineAmount: 6000 });
  });
  it("does not promote a pack size, embedded unit, product code or repeated amount to a count", () => {
    const paper = { name: "복사용지", spec: "5,000매/BOX", unit: "BOX", quote: "복사용지 5,000매/BOX 2 BOX 3,000 6,000" };
    const check = (row: Partial<PdfRow>) => parsePdfReading(result(row), 1).rows[0];
    expect(check(paper)).toMatchObject({ quantity: 2, unit: "BOX", uncertain: [] });
    expect(check({ ...paper, unit: "매", quantity: 5000, lineAmount: null }))
      .toMatchObject({ quantity: null, unit: null, uncertain: ["quantity", "unit"] });
    expect(check({ ...paper, quote: "복사용지 5,000매/BOX 2매 3,000 6,000" }).unit).toBeNull();
    expect(check({ quantity: 5, lineAmount: null }).quantity).toBeNull();
    expect(check({ quantity: 7, quote: "7 합성 공책 A5 2 3,000 6,000", lineAmount: null }).quantity).toBeNull();
    expect(check({ quantity: 3000, lineAmount: null })).toMatchObject({ quantity: null, unitPrice: null });
    expect(check({ unit: "6,000" })).toMatchObject({ unit: null, uncertain: ["unit"] });
  });
  it("leaves delayed and aborted responses unused", async () => {
    const req = await request(), controller = new AbortController();
    const service = { mode: "synthetic" as const, service: "mock", read: () => new Promise(() => {}) };
    vi.useFakeTimers();
    try {
      const pending = expect(readPdfUntil(service, req, 1, controller.signal)).rejects.toMatchObject({ code: "timeout" });
      await vi.advanceTimersByTimeAsync(60_001);
      await pending;
      const cancelled = readPdfUntil(service, req, 1, controller.signal);
      controller.abort();
      await expect(cancelled).rejects.toThrow();
    } finally { vi.useRealTimers(); }
  });
  it("keeps a previous BOX unit and numeric values out of a different product on the same row", async () => {
    const req = await request();
    const reply = await readReceiptPdf(server(), req, signal());
    for (const changed of [{ name: "합성 파일" }, { spec: "B4" }, { ordinal: "9" }]) {
      const { preview } = verifiedPdfPreview(reply, req);
      const local = structuredClone(preview);
      const prior = local.lines[0];
      prior.unit = "BOX";
      if (changed.name) prior.name = changed.name;
      if (changed.spec) prior.spec = changed.spec;
      if (changed.ordinal) prior.evidence!.source.printedNumber = changed.ordinal;
      const notes = reconcilePdfRows(preview, local, 0);
      const line = preview.lines[0];
      expect(line).toMatchObject({ unit: "", quantity: null, unitPrice: null, evidence: { lineAmount: null } });
      expect(receiptUnitResolver([])(line)).toMatchObject({ unit: "", concern: expect.stringContaining("확인") });
      expect(notes.some(note => note.text.includes("1쪽 1행"))).toBe(true);
      expect(prior).toMatchObject({ unit: "BOX", quantity: 2, unitPrice: 3000 });
    }
  });
  it("cannot release a disputed local number or a unit by replacing the draft", async () => {
    const req = await request();
    const reply = await readReceiptPdf(server(), req, signal());
    const { preview } = verifiedPdfPreview(reply, req), local = structuredClone(preview);
    local.lines[0].quantity = 3;
    local.lines[0].evidence!.unconfirmedFields = ["unitPrice", "unit"];
    const notes = reconcilePdfRows(preview, local, 0);
    expect(preview.lines[0]).toMatchObject({ quantity: null, unitPrice: null, unit: "" });
    expect(notes[0].fields).toEqual(expect.arrayContaining(["unit", "quantity", "unitPrice"]));
    expect(local.lines[0].quantity).toBe(3);
  });
});

const base: InventoryReceiptLine = { name: "합성 공책", spec: "A5", quantity: 2, unitPrice: 3000, category: "",
  categorySource: "missing", categoryReason: "", raw: "", unit: "", acquisitionDate: "" };
describe("review units", () => {
  it("suggests 개 only for genuinely absent units", () => {
    expect(receiptUnitResolver([])(base)).toEqual({ unit: "개", suggested: true });
    for (const unit of ["BOX", "팩", "권"]) {
      expect(receiptUnitResolver([])({ ...base, unit })).toEqual({ unit });
      expect(receiptUnitResolver([{ ...base, unit }])(base)).toEqual({ unit, catalog: true });
    }
    for (const unit of ["6,000", "6,000원", "미확인", "?"])
      expect(receiptUnitResolver([])({ ...base, unit })).toMatchObject({ unit: "", concern: expect.stringContaining("확인") });
    expect(receiptUnitResolver([])({ ...base, raw: "펜 20개/BOX 2 3000" })).toMatchObject({ unit: "", concern: expect.any(String) });
    for (const spec of ["5000매/BOX", "2팩", "6개입", "3권 세트", "1 BOX"])
      expect(receiptUnitResolver([])({ ...base, spec })).toMatchObject({ unit: "", concern: expect.stringContaining("확인") });
  });
  it("separates a printed pack size from a received count, holding contradictory units", () => {
    const paper = { ...base, name: "합성 복사용지", spec: "5,000매/BOX", unit: "BOX" };
    const choose = receiptUnitResolver([paper]);
    expect(choose({ ...paper, unit: "" })).toEqual({ unit: "BOX", catalog: true });
    const packed = { ...base, spec: "6개입" };
    expect(receiptUnitResolver([{ ...packed, unit: "팩" }])(packed)).toMatchObject({
      unit: "팩", catalog: true, concern: expect.stringContaining("확인 필요"),
    });
    expect(choose(paper)).toEqual({ unit: "BOX" });
    expect(choose({ ...paper, unit: "매" })).toMatchObject({ unit: "매", concern: expect.stringContaining("확인") });
    expect(receiptUnitResolver([{ ...base, unit: "권" }, { ...base, unit: "묶음" }])(base).unit).toBe("");
    expect(receiptUnitResolver([{ ...base, unit: "팩" }])({ ...base, unit: "권" }).concern).toContain("대장");
  });
});
