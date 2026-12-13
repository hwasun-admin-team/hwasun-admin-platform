import { expect, test } from "@playwright/test";
import type { InventoryEvidenceTableRow } from "../../src/inventory-evidence-parser";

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

test("an unavailable OCR worker reports a startup failure separately from an unreadable file", async ({ page }, testInfo) => {
  test.skip(testInfo.project.name === "mobile", "The desktop and mobile workspaces use the same OCR worker.");
  await page.route("**/receipt-ocr/worker.min.js", route => route.fulfill({ status: 404, body: "" }));
  await page.goto("/?view=foundation-data");
  const result = await page.evaluate(async () => {
    const { BrowserReceiptOCR } = await import("/src/receipt-ocr.ts" as string);
    const canvas = document.createElement("canvas");
    canvas.width = 500;
    canvas.height = 150;
    const context = canvas.getContext("2d")!;
    context.fillStyle = "white";
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.fillStyle = "black";
    context.font = "30px sans-serif";
    context.fillText("SYNTHETIC ITEM  2  250", 18, 54);
    const blob = await new Promise<Blob>(resolve => canvas.toBlob(value => resolve(value!), "image/png"));
    try {
      await new BrowserReceiptOCR().recognize(new File([blob], "synthetic.png", { type: "image/png" }), () => {});
      return "";
    } catch (error) {
      return (error as Error).message;
    }
  });
  expect(result).toContain("문서 인식기를 시작하지 못했습니다");
  await expect.poll(() => page.workers().length).toBe(0);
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

test("a tight PNG selection excludes the adjoining text, second price and blank field", async ({ page }, testInfo) => {
  test.skip(testInfo.project.name === "mobile", "Uses the same local worker on mobile.");
  await page.goto("/");
  const result = await page.evaluate(async () => {
    const { BrowserReceiptOCR } = await import("/src/receipt-ocr.ts" as string);
    const { createInventoryRegionReader } = await import("/src/inventory-evidence-reader.ts" as string);
    const canvas = document.createElement("canvas");
    canvas.width = 640; canvas.height = 190;
    const ctx = canvas.getContext("2d")!;
    ctx.fillStyle = "white"; ctx.fillRect(0, 0, 640, 190);
    ctx.fillStyle = "black"; ctx.font = "bold 36px sans-serif";
    const x = 60, right = Math.ceil(x + ctx.measureText("INSIDE").width) + 2;
    ctx.fillText("INSIDE", x, 58); ctx.fillText("EXTERNAL", right + 1, 58);
    ctx.fillText("47", x, 110); ctx.fillText("982", 116, 110);
    const file = new File([await new Promise<Blob>(resolve => canvas.toBlob(blob => resolve(blob!)))], "tiny-gap.png", {type: "image/png"});
    const crop = (l: number, t: number, r: number, b: number) => ({ page: 1, x: l / 640, y: t / 190, width: (r - l) / 640, height: (b - t) / 190 });
    const ocr = new BrowserReceiptOCR();
    const word = await ocr.recognizeCellRegion(file, crop(58, 25, right, 61), () => {});
    const qty = await ocr.recognizeCellRegion(file, crop(58, 78, 113, 114), () => {});
    const read = createInventoryRegionReader(ocr);
    const raw = await read(file, crop(58, 25, right, 62), () => {});
    const blank = crop(94, 127, 214, 155);
    const emptyText = await ocr.recognizeCellRegion(file, blank, () => {});
    let emptyError = "";
    try { await read(file, blank, () => {}); } catch (error) { emptyError = (error as Error).message; }
    return { word, qty, raw: raw.sourceTables?.[0].rows, count: raw.lines.length, emptyText, emptyError };
  });
  expect(result.word).toBe("INSIDE");
  expect(result.qty).toBe("47");
  expect(result.raw?.map(({ row, page, cells }: InventoryEvidenceTableRow) => ({ row, page, cells }))).toEqual([{ row: 1, page: 1, cells: ["INSIDE"] }]);
  const visual = result.raw?.[0]?.visualLine;
  expect(Number.isFinite(visual?.baseline)).toBe(true);
  expect(visual?.height).toBeGreaterThan(0);
  expect(result.count).toBe(0);
  expect(result.emptyText).toBe("");
  expect(result.emptyError).toContain("읽을 글자");
});

test("a rotated PDF crop box reads the selected page's visible quantity without the neighboring value or invisible text", async ({ page }, testInfo) => {
  test.skip(testInfo.project.name === "mobile", "Uses the same local PDF renderer on mobile.");
  const { PDFDocument, StandardFonts, degrees } = await import("pdf-lib");
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.HelveticaBold);
  doc.addPage([460, 300]).drawText("FIRST99", { x: 90, y: 170, size: 26, font });
  const second = doc.addPage([460, 300]);
  second.setCropBox(10, 20, 440, 260); second.setRotation(degrees(90));
  second.drawText("47", { x: 190, y: 120, size: 24, font, rotate: degrees(90) });
  second.drawText("982", { x: 190, y: 152, size: 24, font, rotate: degrees(90) });
  second.drawText("GHOST", { x: 190, y: 120, size: 20, font, rotate: degrees(90), opacity: 0 });
  await page.goto("/");
  const result = await page.evaluate(async bytes => {
    const { BrowserReceiptOCR } = await import("/src/receipt-ocr.ts" as string);
    const { createInventoryRegionReader } = await import("/src/inventory-evidence-reader.ts" as string);
    const file = new File([new Uint8Array(bytes)], "rotated-crop.pdf", { type: "application/pdf" });
    const region = { page: 2, x: 98/260, y: 156/440, width: 32/260, height: 30/440 };
    const ocr = new BrowserReceiptOCR();
    const cell = await ocr.recognizeCellRegion(file, region, () => {});
    const printed = await createInventoryRegionReader(ocr)(file, region, () => {});
    return { cell, rows: printed.sourceTables?.[0].rows };
  }, Array.from(await doc.save()));
  expect(result.cell).toBe("47");
  expect(result.rows?.map(({ row, page, cells }: InventoryEvidenceTableRow) => ({ row, page, cells }))).toEqual([{ page: 2, row: 1, cells: ["47"] }]);
  const visual = result.rows?.[0]?.visualLine;
  expect(Number.isFinite(visual?.baseline)).toBe(true);
  expect(visual?.height).toBeGreaterThan(0);
});

test("photo framing and row excerpts reuse their own file while preserving original crop pixels", async ({ page }) => {
  await page.goto("/?view=foundation-data");
  const readings = await page.evaluate(async () => {
    const { renderReceiptPreview, retainReceiptPreview } = await import("/src/receipt-image.ts" as string);
    const { receiptPhotoFrame } = await import("/src/receipt-photo-frame.ts" as string);
    async function photo(ink: string) {
      const source = document.createElement("canvas");
      source.width = 400; source.height = 400;
      const ctx = source.getContext("2d")!;
      ctx.fillStyle = "#886634"; ctx.fillRect(0, 0, 400, 400);
      ctx.fillStyle = "#f6f4ef"; ctx.fillRect(80, 30, 240, 340);
      ctx.fillStyle = ink; ctx.fillRect(120, 100, 40, 12);
      const blob = await new Promise<Blob>(resolve => source.toBlob(value => resolve(value!)));
      const file = new File([blob], "upload.png", { type: "image/png" });
      let decodes = 0;
      file.arrayBuffer = () => { decodes++; return blob.arrayBuffer(); };
      const release = retainReceiptPreview(file);
      try {
        const [preview, row] = await Promise.all([
          renderReceiptPreview(file, 1), renderReceiptPreview(file, 1, undefined, { x: .3, y: .25, width: .1, height: .03 }),
        ]);
        const frame = receiptPhotoFrame(preview.canvas);
        const read = Array.from(row.canvas.getContext("2d")!.getImageData(10, 5, 1, 1).data);
        preview.canvas.width = row.canvas.width = 0;
        return { frame, read, decodes };
      } finally { release(); }
    }
    // Both files have the same filename and pixel dimensions.
    return Promise.all([photo("#151515"), photo("#2233cc")]);
  });
  for (const { frame, decodes } of readings) {
    expect(decodes).toBe(1);
    expect(frame.x).toBeGreaterThan(.12);
    expect(frame.x).toBeLessThan(.20);
    expect(frame.x + frame.width).toBeGreaterThan(.80);
    expect(frame.height).toBeLessThan(1);
  }
  expect(readings.map(r => r.read)).toEqual([[21, 21, 21, 255], [34, 51, 204, 255]]);
});

test("phone JPEG selections match the displayed page in every EXIF orientation and OCR reads the chosen item", async ({ page }, testInfo) => {
  test.skip(testInfo.project.name === "mobile", "Exercises the shared browser image decoder and OCR worker.");
  test.setTimeout(60000);
  await page.goto("/?view=foundation-data");
  const result = await page.evaluate(async () => {
    const { BrowserReceiptOCR, renderReceiptPreview } = await import("/src/receipt-ocr.ts" as string);
    const upright = document.createElement("canvas");
    upright.width = 320; upright.height = 640;
    const ctx = upright.getContext("2d")!;
    const background = ctx.createLinearGradient(0, 0, upright.width, upright.height);
    background.addColorStop(0, "#aaccee"); background.addColorStop(1, "#ffaa88");
    ctx.fillStyle = background; ctx.fillRect(0, 0, upright.width, upright.height);
    ctx.fillStyle = "white"; ctx.fillRect(15, 90, 280, 110);
    ctx.fillStyle = "#111"; ctx.font = "32px Arial";
    ctx.fillText("PENCIL", 26, 148);
    ctx.fillText("TOTAL 5800", 30, 458);
    // Store the sensor image sideways. Orientation 6 displays it upright again.
    const sensor = document.createElement("canvas");
    sensor.width = upright.height; sensor.height = upright.width;
    const sensorCtx = sensor.getContext("2d")!;
    sensorCtx.translate(0, sensor.height); sensorCtx.rotate(-Math.PI / 2);
    sensorCtx.drawImage(upright, 0, 0);
    const jpeg = await new Promise<Blob>(resolve => sensor.toBlob(value => resolve(value!), "image/jpeg", 1));
    const mismatches: number[] = [];
    let text = "";
    for (let orientation = 1; orientation <= 8; orientation++) {
      const exif = new Uint8Array([
        0xff, 0xe1, 0, 34, 69, 120, 105, 102, 0, 0, 73, 73, 42, 0, 8, 0, 0, 0,
        1, 0, 18, 1, 3, 0, 1, 0, 0, 0, orientation, 0, 0, 0, 0, 0, 0, 0,
      ]);
      const file = new File([jpeg.slice(0, 2), exif, jpeg.slice(2)], "camera.jpg", { type: "image/jpeg" });
      const { canvas: full } = await renderReceiptPreview(file, 1);
      const region = { page: 1, x: 19.75 / full.width, y: 113.75 / full.height, width: 175.5 / full.width, height: 46.5 / full.height };
      const { canvas: crop, sourceRegion } = await renderReceiptPreview(file, 1, undefined, region);
      const expected = full.getContext("2d")!.getImageData(20, 114, 175, 46).data;
      const actual = crop.getContext("2d")!.getImageData(0, 0, crop.width, crop.height).data;
      if (sourceRegion.x !== 20 / full.width || sourceRegion.y !== 114 / full.height ||
          sourceRegion.width !== 175 / full.width || sourceRegion.height !== 46 / full.height ||
          actual.length !== expected.length || actual.some((value: number, i: number) => value !== expected[i])) mismatches.push(orientation);
      if (orientation === 6) text = await new BrowserReceiptOCR().recognizeCellRegion(file, region, () => {});
      full.width = crop.width = 0;
    }
    return { mismatches, text };
  });
  expect(result.mismatches).toEqual([]);
  expect(result.text).toBe("PENCIL");
});
