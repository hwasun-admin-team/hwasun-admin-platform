import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { createCanvas, GlobalFonts } from "@napi-rs/canvas";
import { PDFDocument } from "pdf-lib";
import { expect, type Page } from "@playwright/test";
import type { FoundationMetadata } from "../../src/foundation-cloud-repository";
import { readReceiptPdf } from "../../server/receipt-pdf-reader";
import type { PdfReading, PdfReviewRequest, PdfRow } from "../../src/receipt-pdf-reader";
import type { EvidenceWindow } from "./inventory-evidence-harness";

export const plainRow: PdfRow = {
  page: 1, row: 1, ordinal: "1", name: "합성 색연필", spec: "빨강", quantity: 2, unit: null,
  unitPrice: 3000, lineAmount: 6000, uncertain: [], quote: "합성 색연필 빨강 2 3,000 6,000",
};
export const paperRow: PdfRow = {
  ...plainRow, page: 2, ordinal: "3", name: "합성 복사용지", spec: "5,000매/BOX", unit: "BOX",
  quote: "합성 복사용지 5,000매/BOX 2 BOX 3,000 6,000",
};

export function reading(...rows: PdfRow[]): PdfReading {
  return { kind: rows.length ? "items" : "payment_only", vendor: "합성 문구점",
    date: "2031-04-09", unread: 0, rows };
}

/** Image-only PDF. No hidden text, accounts, real documents, or remote fonts. */
export async function scanFixture(rows: PdfRow[], name = "합성-검수.pdf") {
  const font = await readFile(new URL("../../src/assets/inventory/NotoSansKR-Regular.ttf", import.meta.url));
  GlobalFonts.register(font, "ReceiptFixture");
  const pdf = await PDFDocument.create();
  for (let page = 1; page <= Math.max(1, ...rows.map(r => r.page)); page++) {
    const c = createCanvas(1200, 640), ctx = c.getContext("2d");
    ctx.fillStyle = "white"; ctx.fillRect(0, 0, c.width, c.height); ctx.fillStyle = "black";
    ctx.font = "32px ReceiptFixture";
    ctx.fillText(rows.length ? "합성 거래명세서" : "합성 카드 결제 전표", 40, 60);
    ctx.fillText("2031-04-09   합성 문구점", 40, 130);
    if (rows.length) {
      ctx.fillText("연번    품목명    규격    주문 수량    단위    단가    거래액", 40, 190);
      rows.filter(r => r.page === page).forEach((r, i) => ctx.fillText([r.ordinal, r.quote].join("     "), 40, 250 + 60 * i));
    } else ctx.fillText("카드 승인     결제 합계 6,000원", 40, 220);
    const png = await pdf.embedPng(c.toBuffer("image/png"));
    pdf.addPage([600, 320]).drawImage(png, { x: 0, y: 0, width: 600, height: 320 });
  }
  return { name, mimeType: "application/pdf", buffer: Buffer.from(await pdf.save()) };
}

type Identity = Omit<PdfReviewRequest, "pdf">;
type Bound = Window & {
  readSyntheticPdf: (input: Identity) => Promise<unknown>;
  receiptProbe: { clipboard: number; submits: number; fileChoices: number; clicks: number; pastes: number };
};
export async function mockPdfService(page: Page, file: Awaited<ReturnType<typeof scanFixture>>, data: PdfReading) {
  const calls: Identity[] = [];
  const control = { count: 0, fail: false, wait: false, release: () => {}, calls };
  const digest = createHash("sha256").update(file.buffer).digest("hex");
  await page.exposeFunction("readSyntheticPdf", async (identity: Identity) => {
    // The page passes only random IDs and a hash. The test server already owns the synthetic bytes.
    if (identity.digest !== digest || Object.keys(identity).length !== 3) throw new Error("wrong synthetic evidence");
    calls.push(identity);
    return readReceiptPdf({
      authorize: async () => ({ actorId: "fixture-actor", projectId: "fixture-project", mayReceive: true, mayTransferEvidence: true,
        retentionApproved: true, budgetApproved: true, model: "synthetic" }),
      reserve: async () => true,
      responses: { create: async input => {
        control.count++;
        const part = input.input[0].content[0];
        if (part.filename !== "evidence.pdf" || part.file_data !== "data:application/pdf;base64," + file.buffer.toString("base64"))
          throw new Error("unexpected PDF");
        if (control.wait) await new Promise<void>(resolve => { control.release = resolve; });
        if (control.fail) throw new Error("mock failure");
        return { status: "completed", output: [{ type: "message", role: "assistant", status: "completed",
          content: [{ type: "output_text", text: JSON.stringify(data) }] }] };
      } },
    }, { ...identity, pdf: new Blob([new Uint8Array(file.buffer)], { type: "application/pdf" }) }, new AbortController().signal);
  });
  await page.addInitScript(() => {
    const probe = (window as unknown as Bound).receiptProbe = { clipboard: 0, submits: 0, fileChoices: 0, clicks: 0, pastes: 0 };
    const touch = () => { probe.clipboard++; throw new Error("unexpected clipboard use"); };
    Object.defineProperty(navigator, "clipboard", { value: { readText: touch, writeText: touch }, configurable: true });
    document.addEventListener("change", event => {
      if (event.target instanceof HTMLInputElement && event.target.type === "file") probe.fileChoices++;
    }, true);
    document.addEventListener("click", event => {
      if (event.target instanceof Element && event.target.closest("#si-gpt-request-open")) probe.clicks++;
    }, true);
    document.addEventListener("paste", () => probe.pastes++, true);
    document.addEventListener("submit", () => probe.submits++, true);
  });
  return control;
}

export const probePdf = (page: Page) => page.evaluate(() => (window as unknown as Bound).receiptProbe);
export async function setReader(page: Page, local: "empty" | "complete" | "normal" = "empty") {
  await page.evaluate(async mode => {
    const h = (window as unknown as EvidenceWindow).evidenceHarness;
    const path = "/tests/document-support/receipt-browser-reader.ts";
    const { syntheticReader } = await import(/* @vite-ignore */ path);
    h.workspace.options.receiptPdfReader = syntheticReader();
    if (mode !== "normal") h.workspace.options.readEvidence = async file => {
      h.reads.push(file.name);
      if (mode === "empty") throw new Error("합성 내장 OCR · 추가 판독 필요");
      return { date: "2031-04-09", vendor: "합성 문구점", reference: "", warnings: [], rawText: "", lines: [
        { name: "합성 색연필", spec: "빨강", raw: "합성 색연필 빨강 2 3000 6000", category: "교육", categorySource: "explicit",
          categoryReason: "", unit: "", quantity: 2, unitPrice: 3000, acquisitionDate: "2031-04-09" },
      ] };
    };
    h.workspace.notify();
  }, local);
}

// Intercept all three archive steps. Verify the bytes and the immutable item linked by receive.
export async function mockReceiptArchive(page: Page, file: Awaited<ReturnType<typeof scanFixture>>,
  origin: string, projectId: string, actor: string, at: string) {
  type Prepared = { itemId: string; metadata: FoundationMetadata; id: string; path: string };
  let record: Prepared | undefined;
  const audit = { steps: [] as string[], itemId: "" };
  await page.route(origin + "/rest/v1/rpc/portal_foundation_command", route => {
    const body = route.request().postDataJSON();
    expect(body).toMatchObject({ p_project_id: projectId, p_expected_actor_id: actor });
    const id = body.p_request_id, cmd = body.p_command;
    audit.steps.push(cmd.type);
    if (cmd.type === "prepare") {
      expect(cmd).toMatchObject({ filename: file.name, mime: file.mimeType, size: file.buffer.length,
        sha256: createHash("sha256").update(file.buffer).digest("hex"),
        metadata: { documentKind: "evidence", bundleId: "operations", visibility: "operators" } });
      const path = [projectId, actor, cmd.itemId, id].join("/");
      record = { itemId: cmd.itemId, path, id, metadata: cmd.metadata };
      return route.fulfill({ json: { uploadId: id, path, committed: false } });
    }
    expect(cmd.type).toBe("commit");
    expect(id).toBe(record?.id);
    expect(audit.steps).toEqual(["prepare", "upload", "commit"]);
    audit.itemId = record!.itemId;
    return route.fulfill({ json: {
      id: audit.itemId, projectId, filename: file.name, mime: file.mimeType, size: file.buffer.length,
      revision: 1, originalVersionId: id, currentVersionId: id, metadata: record!.metadata,
      reviewState: "draft", submittedBy: null, approvedBy: null, approvedRevision: null,
      createdBy: actor, createdAt: at, updatedAt: at,
    } });
  });
  const path = "/storage/v1/object/hwasun-foundation/";
  await page.route(origin + path + "**", route => {
    expect(route.request().method()).toBe("POST");
    expect(new URL(route.request().url()).pathname).toBe(path + record?.path);
    expect(route.request().postDataBuffer()?.includes(file.buffer)).toBe(true);
    audit.steps.push("upload");
    return route.fulfill({ json: { Key: path + record!.path } });
  });
  return audit;
}
