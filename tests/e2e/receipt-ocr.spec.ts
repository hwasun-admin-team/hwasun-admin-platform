import { expect, test } from "@playwright/test";

// Synthetic receipt pixels only. No document/learner fixture is copied into the repository.
test("local Korean OCR and scanned PDF use same-origin assets and return editable proposals", async ({ page }, testInfo) => {
  test.skip(testInfo.project.name === "mobile", "The same browser OCR engine is exercised once; responsive editing has separate coverage.");
  test.setTimeout(60000);
  const external: string[] = [], assets: string[] = [];
  await page.goto("/?view=foundation-data");
  const origin = new URL(page.url()).origin;
  page.on("request", request => {
    const url = new URL(request.url());
    if (["http:", "https:"].includes(url.protocol) && url.origin !== origin) external.push(url.origin);
    if (url.pathname.startsWith("/receipt-ocr/")) assets.push(url.pathname);
  });
  const result = await page.evaluate(async () => {
    const { BrowserReceiptOCR } = await import("/src/receipt-ocr.ts" as string);
    const font = await new FontFace("ReceiptSynthetic", "url(/vendor/rhwp/rhwp-studio/public/fonts/NotoSansKR-Regular.woff2)").load(); (document.fonts as FontFaceSet & { add(font: FontFace): void }).add(font);
    const canvas = document.createElement("canvas"); canvas.width = 1500; canvas.height = 800;
    const c = canvas.getContext("2d")!; c.fillStyle = "#fff"; c.fillRect(0, 0, canvas.width, canvas.height); c.fillStyle = "#111"; c.font = "46px ReceiptSynthetic";
    ["영수증", "상호: 테스트 문구점", "2026-11-11", "품명          수량      단가      금액", "볼펜           10       1000      10000", "노트            2       2500       5000", "합계 15000"].forEach((line, index) => c.fillText(line, 50, 75 + index * 90));
    const image = await new Promise<Blob>(resolve => canvas.toBlob(value => resolve(value!), "image/png"));
    const jpeg = await new Promise<Blob>(resolve => canvas.toBlob(value => resolve(value!), "image/jpeg", .98));
    const bytes = new Uint8Array(await jpeg.arrayBuffer()), enc = new TextEncoder(), parts: Uint8Array[] = [], offsets = [0]; let length = 0;
    const append = (value: string | Uint8Array) => { const data = typeof value === "string" ? enc.encode(value) : value; parts.push(data); length += data.length; };
    const object = (id: number, body: string | Uint8Array) => { offsets[id] = length; append(`${id} 0 obj\n`); append(body); append("\nendobj\n"); };
    append("%PDF-1.4\n");
    object(1, "<< /Type /Catalog /Pages 2 0 R >>"); object(2, "<< /Type /Pages /Count 2 /Kids [3 0 R 6 0 R] >>");
    object(3, "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 750 400] /Resources << /XObject << /Im0 5 0 R >> >> /Contents 4 0 R >>");
    const content = "q 750 0 0 400 0 0 cm /Im0 Do Q"; object(4, `<< /Length ${content.length} >>\nstream\n${content}\nendstream`);
    offsets[5] = length; append(`5 0 obj\n<< /Type /XObject /Subtype /Image /Width 1500 /Height 800 /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${bytes.length} >>\nstream\n`); append(bytes); append("\nendstream\nendobj\n");
    // Keep a searchable page alongside the scanned original. Each source must
    // retain its own text coordinates in the same review, in page order.
    object(6, "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 750 400] /Resources << /Font << /F1 8 0 R >> >> /Contents 7 0 R >>");
    const note = "BT /F1 10 Tf 15 350 Td (Synthetic reference page for testing mixed image and searchable text receipts in the same review.) Tj ET";
    object(7, `<< /Length ${note.length} >>\nstream\n${note}\nendstream`);
    object(8, "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>");
    const xref = length; append("xref\n0 9\n0000000000 65535 f \n"); for (let i = 1; i <= 8; i++) append(`${String(offsets[i]).padStart(10, "0")} 00000 n \n`); append(`trailer\n<< /Size 9 /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF`);
    const pdf = new Blob(parts as BlobPart[], { type: "application/pdf" });
    const ocr = new BrowserReceiptOCR(), progress: number[] = [];
    const imageDraft = await ocr.recognize(new File([image], "synthetic.png", { type: "image/png" }), (p: { progress: number }) => progress.push(p.progress));
    const pdfDraft = await ocr.recognize(new File([pdf], "synthetic-scan.pdf", { type: "application/pdf" }), () => {});
    canvas.width = 0; canvas.height = 0;
    return { imageDraft, pdfDraft, progress };
  });
  expect(result.imageDraft.rawText).toContain("볼펜"); expect(result.imageDraft.rawText).toContain("노트");
  expect(result.imageDraft.date).toBe("2026-11-11"); expect(result.imageDraft.vendor).toContain("테스트");
  expect(result.imageDraft.lines.find((line: { name: string }) => line.name === "볼펜")).toBeTruthy();
  expect(result.pdfDraft.rawText).toContain("볼펜"); expect(result.pdfDraft.lines.length).toBeGreaterThan(0);
  expect(result.pdfDraft.layoutPages).toHaveLength(2);
  for (const draft of [result.pdfDraft, result.imageDraft]) {
    const scanned = draft.layoutPages[0];
    expect(scanned.page).toBe(1);
    expect(scanned.tokens.map((word: { text: string }) => word.text).join("")).toContain("볼펜");
    expect(scanned.tokens.some((word: { confidence?: number }) =>
      word.confidence !== undefined && word.confidence >= 0 && word.confidence <= 100)).toBe(true);
    expect(scanned.tokens.every((word: { x: number; y: number; width: number; height: number }) =>
      word.x >= 0 && word.y > 0 && word.width > 0 && word.height > 0 &&
      word.x + word.width <= scanned.width && word.y <= scanned.height)).toBe(true);
  }
  expect(result.pdfDraft.layoutPages[1]).toMatchObject({ page: 2, width: 750, height: 400 });
  expect(result.pdfDraft.layoutPages[1].tokens[0]).toMatchObject({ x: 15, y: 45, height: 10 });
  expect(result.progress.at(-1)).toBe(1); expect(result.imageDraft.warnings.join(" ")).toContain("등록 전 제안");
  expect(external).toEqual([]); expect(assets).toContain("/receipt-ocr/lang/kor.traineddata.gz"); expect(assets).toContain("/receipt-ocr/lang/eng.traineddata.gz");
  expect(assets.some(path => path.startsWith("/receipt-ocr/core/") && path.endsWith(".wasm.js"))).toBe(true);
  await expect.poll(() => page.workers().length).toBe(0);
});

test("OCR cancellation terminates its worker during language initialization and returns no draft", async ({ page }, testInfo) => {
  test.skip(testInfo.project.name === "mobile");
  await page.goto("/?view=foundation-data");
  const result = await page.evaluate(async () => {
    const { BrowserReceiptOCR } = await import("/src/receipt-ocr.ts" as string);
    const canvas = document.createElement("canvas"); canvas.width = 600; canvas.height = 150;
    const c = canvas.getContext("2d")!; c.fillStyle = "white"; c.fillRect(0,0,600,150); c.fillStyle = "black"; c.font = "40px sans-serif"; c.fillText("테스트 취소",20,80);
    const blob = await new Promise<Blob>(resolve => canvas.toBlob(value => resolve(value!), "image/png"));
    const lifetime = new AbortController(); let cancelled = false;
    try { await new BrowserReceiptOCR().recognize(new File([blob], "cancel.png", { type: "image/png" }), (p: { status: string }) => { if (p.status.includes("인식기")) { cancelled = true; lifetime.abort(); } }, lifetime.signal); return "unexpected draft"; }
    catch (error) { return cancelled && error instanceof DOMException ? error.name : "wrong error"; }
  });
  expect(result).toBe("AbortError"); await expect.poll(() => page.workers().length).toBe(0);
});

test("disguised image bytes are rejected before a worker or remote request is created", async ({ page }) => {
  await page.goto("/?view=foundation-data");
  const result = await page.evaluate(async () => {
    const { BrowserReceiptOCR } = await import("/src/receipt-ocr.ts" as string);
    try { await new BrowserReceiptOCR().recognize(new File(['<svg onload="alert(1)"/>'], "bad.png", { type: "image/png" }), () => {}); return "unexpected draft"; }
    catch (error) { return error instanceof Error ? error.message : "unknown error"; }
  });
  expect(result).toContain("인식하지 못했습니다"); expect(page.workers()).toHaveLength(0);
});

test("text PDF extraction avoids unnecessary OCR and rejects extra pages without partial proposals", async ({ page }, testInfo) => {
  test.skip(testInfo.project.name === "mobile");
  await page.goto("/?view=foundation-data");
  const ocrRequests: string[] = [];
  page.on("request", request => { if (new URL(request.url()).pathname.startsWith("/receipt-ocr/")) ocrRequests.push(request.url()); });
  const result = await page.evaluate(async () => {
    const { BrowserReceiptOCR } = await import("/src/receipt-ocr.ts" as string);
    const makePdf = (count: number) => {
      const encoder = new TextEncoder(), parts: Uint8Array[] = [], offsets = [0]; let length = 0;
      const append = (value: string) => { const bytes = encoder.encode(value); parts.push(bytes); length += bytes.length; };
      const object = (id: number, body: string) => { offsets[id] = length; append(`${id} 0 obj\n${body}\nendobj\n`); };
      append("%PDF-1.4\n"); object(1,"<< /Type /Catalog /Pages 2 0 R >>");
      object(2,`<< /Type /Pages /Count ${count} /Kids [${Array.from({length:count},(_,i)=>`${i+3} 0 R`).join(" ")}] >>`);
      const contentId = count+3, fontId = count+4;
      for(let i=0;i<count;i++) object(i+3,`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 600 800] /Resources << /Font << /F1 ${fontId} 0 R >> >> /Contents ${contentId} 0 R >>`);
      const lines = ["RECEIPT - SYNTHETIC DOCUMENT", "Merchant: Synthetic shop", "2026-11-11", "Item  Quantity  UnitPrice  Amount", "Pencils  2  1000  2000", "Notebooks  3  2500  7500", "Total 9500"];
      const content = "BT /F1 16 Tf\n" + lines.map((line,index)=>`1 0 0 1 40 ${750-index*36} Tm (${line}) Tj`).join("\n") + "\nET";
      object(contentId,`<< /Length ${content.length} >>\nstream\n${content}\nendstream`); object(fontId,"<< /Type /Font /Subtype /Type1 /BaseFont /Courier >>");
      const xref=length; append(`xref\n0 ${fontId+1}\n0000000000 65535 f \n`); for(let i=1;i<=fontId;i++) append(`${String(offsets[i]).padStart(10,"0")} 00000 n \n`); append(`trailer\n<< /Size ${fontId+1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF`);
      return new File(parts as BlobPart[],"synthetic-text.pdf",{type:"application/pdf"});
    };
    const service = new BrowserReceiptOCR(), draft = await service.recognize(makePdf(1),()=>{});
    let rejected = "";
    try { await service.recognize(makePdf(6),()=>{}); rejected="unexpected partial proposal"; } catch(error) { rejected=error instanceof Error ? error.message : "wrong error"; }
    return { draft, rejected };
  });
  expect(result.draft.lines.map((line: { name: string })=>line.name)).toEqual(["Pencils","Notebooks"]);
  expect(result.draft.lines[0].quantity).toBe(2); expect(result.draft.lines[0].unitPrice).toBe(1000);
  expect(result.rejected).toContain("5쪽 이내"); expect(ocrRequests).toEqual([]);
  await expect.poll(()=>page.workers().length).toBe(0);
});

test("a selected PDF region reads only the visible rectangle on the requested page", async ({ page }, testInfo) => {
  test.skip(testInfo.project.name === "mobile", "The same local renderer is used for each viewport.");
  const { PDFDocument, StandardFonts } = await import("pdf-lib");
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  doc.addPage([400, 400]).drawText("Unrelated first page", { x: 10, y: 250, font, size: 18 });
  const second = doc.addPage([400, 400]);
  second.drawText("Outside selection", { x: 15, y: 350, font, size: 18 });
  second.drawText("Item   Quantity   UnitPrice   Amount", { x: 15, y: 220, font, size: 15 });
  second.drawText("Pencils     2          500            1000", { x: 15, y: 190, font, size: 15 });
  const bytes = Array.from(await doc.save());
  await page.goto("/?view=foundation-data");
  const result = await page.evaluate(async fileBytes => {
    const { BrowserReceiptOCR, renderReceiptPreview } = await import("/src/receipt-ocr.ts" as string);
    const file = new File([new Uint8Array(fileBytes)], "printed-table.pdf", { type: "application/pdf" });
    const rendered = await renderReceiptPreview(file, 2);
    const pages = rendered.pageCount;
    rendered.canvas.width = rendered.canvas.height = 0;
    const service = new BrowserReceiptOCR();
    const region = { page: 2, x: .015, y: .38, width: .97, height: .22 };
    const draft = await service.recognizeRegion(file, region, () => {});
    const rejected = await Promise.all([{ ...region, page: 3 }, { ...region, width: 2 }].map(async invalid => {
      try { await service.recognizeRegion(file, invalid, () => {}); return false; }
      catch { return true; }
    }));
    return { pages, raw: draft.rawText, regionPage: draft.layoutPages[0].page, rejected };
  }, bytes);
  expect(result.pages).toBe(2);
  expect(result.regionPage).toBe(2);
  expect(result.raw).toMatch(/Pencils/i);
  expect(result.raw).not.toMatch(/Outside|Unrelated/i);
  expect(result.rejected).toEqual([true, true]);
  await expect.poll(() => page.workers().length).toBe(0);
});
