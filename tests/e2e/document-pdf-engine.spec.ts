import { expect, test, type Page } from "@playwright/test";

// Chromium 141 (Playwright 1.56.1) lacks these newer methods. Exercise the
// compatibility boundary even when the developer's local Chromium is newer.
// The application supplies Mozilla's official legacy build, not a test shim.
test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    for (const prototype of [Map.prototype, WeakMap.prototype]) {
      Reflect.deleteProperty(prototype, "getOrInsert");
      Reflect.deleteProperty(prototype, "getOrInsertComputed");
    }
  });
});

// Structural software fixture generated in memory, never seeded in the product
// or uploaded to a remote service. Contains a real AcroForm widget and URI link.
function pdfFixture() {
  const contents = "BT /F1 16 Tf 60 780 Td (Document editing regression) Tj ET";
  const objects = [
    "<< /Type /Catalog /Pages 2 0 R /AcroForm 6 0 R >>",
    "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> /Annots [7 0 R 8 0 R] >>",
    `<< /Length ${contents.length} >>\nstream\n${contents}\nendstream`,
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
    "<< /Fields [7 0 R] /DA (/F1 14 Tf 0 g) /DR << /Font << /F1 5 0 R >> >> >>",
    "<< /Type /Annot /Subtype /Widget /FT /Tx /T (journal-note) /Rect [60 700 480 740] /V (Original) /DA (/F1 14 Tf 0 g) /P 3 0 R /F 4 >>",
    "<< /Type /Annot /Subtype /Link /Rect [60 640 300 680] /A << /S /URI /URI (https://document-external.invalid/) >> >>",
  ];
  let source = "%PDF-1.7\n";
  const offsets = [0];
  for (let i = 0; i < objects.length; i++) {
    offsets.push(source.length);
    source += `${i + 1} 0 obj\n${objects[i]}\nendobj\n`;
  }
  const start = source.length;
  source += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (const offset of offsets.slice(1)) source += `${String(offset).padStart(10, "0")} 00000 n \n`;
  source += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${start}\n%%EOF\n`;
  return Array.from(new TextEncoder().encode(source));
}

async function mount(page: Page, readOnly = false) {
  await page.route("**/pdf-engine-test", route => route.fulfill({
    contentType: "text/html",
    body: '<!doctype html><html lang="ko"><head><meta name="viewport" content="width=device-width,initial-scale=1"></head><body style="margin:0"><div id="editor"></div></body></html>',
  }));
  await page.goto("/pdf-engine-test");
  expect(await page.evaluate(() => typeof (Map.prototype as unknown as Record<string, unknown>).getOrInsertComputed)).toBe("undefined");
  await page.evaluate(async ({ data, readOnly }) => {
    const url = "/src/document-pdf-engine.ts";
    const { mountPdfEditor } = await import(url);
    const state = window as unknown as {
      engine: { export(): Promise<Uint8Array>; destroy(): void };
      changes: number;
    };
    state.changes = 0;
    state.engine = await mountPdfEditor(document.getElementById("editor")!, new Uint8Array(data), () => state.changes++, { readOnly });
  }, { data: pdfFixture(), readOnly });
  await expect(page.locator(".pdfViewer .page canvas").first()).toBeVisible();
}

test("PDF forms and page text annotations survive export and reopen; external document links stay blocked", async ({ page }) => {
  const external: string[] = [];
  page.on("request", request => {
    if (new URL(request.url()).origin !== "http://127.0.0.1:4180") external.push(request.url());
  });
  await mount(page);
  const field = page.locator('.annotationLayer input[name="journal-note"]');
  await expect(field).toHaveValue("Original");
  await field.fill("Updated actual document field");
  await page.getByRole("button", { name: "글상자", exact: true }).click();
  const editorLayer = page.locator(".annotationEditorLayer").first();
  const bounds = await editorLayer.boundingBox();
  expect(bounds).not.toBeNull();
  await editorLayer.click({ position: { x: bounds!.width * .2, y: bounds!.height * .4 } });
  const freeText = page.locator('.freeTextEditor [contenteditable="true"]').first();
  await expect(freeText).toBeVisible();
  await freeText.fill("교육일지 수정 확인");
  await page.getByRole("button", { name: "선택·양식 입력", exact: true }).click();
  const exported = await page.evaluate(async () => {
    const state = window as unknown as { engine: { export(): Promise<Uint8Array> }; changes: number };
    const data = await state.engine.export();
    // Use the already loaded matching PDF API, including its worker settings.
    const pdfjs = (globalThis as unknown as { pdfjsLib: typeof import("pdfjs-dist/legacy/build/pdf.mjs") }).pdfjsLib;
    const task = pdfjs.getDocument({ data: data.slice(), verbosity: 0 });
    const pdfDocument = await task.promise;
    const annotations = await (await pdfDocument.getPage(1)).getAnnotations();
    const values = annotations.map((annotation: Record<string, unknown>) => ({
      subtype: annotation.subtype,
      fieldName: annotation.fieldName,
      fieldValue: annotation.fieldValue,
      contents: annotation.contentsObj,
    }));
    await task.destroy();
    return { values, changes: state.changes, bytes: data.length };
  });
  expect(exported.changes).toBeGreaterThan(0);
  expect(exported.bytes).toBeGreaterThan(pdfFixture().length);
  expect(exported.values).toEqual(expect.arrayContaining([
    expect.objectContaining({ fieldName: "journal-note", fieldValue: "Updated actual document field" }),
    expect.objectContaining({ subtype: "FreeText", contents: expect.objectContaining({ str: "교육일지 수정 확인" }) }),
  ]));
  await page.locator('.annotationLayer .linkAnnotation a').click({ force: true });
  expect(page.url()).toBe("http://127.0.0.1:4180/pdf-engine-test");
  expect(external).toEqual([]);
  await page.evaluate(() => (window as unknown as { engine: { destroy(): void } }).engine.destroy());
  await expect(page.locator(".document-pdf-editor")).toHaveCount(0);
});

test("PDF read-only mode exposes no writable form or annotation tools and preserves original bytes", async ({ page }) => {
  await mount(page, true);
  await page.evaluate(() => (window as unknown as { engine: { setReadOnly(value: boolean): void } }).engine.setReadOnly(false));
  await expect(page.getByRole("button", { name: "글상자", exact: true })).toHaveCount(0);
  await expect(page.locator('.annotationLayer input[name="journal-note"]')).toHaveCount(0);
  await page.getByRole("button", { name: "확대", exact: true }).click();
  const exported = await page.evaluate(async () => Array.from(await (window as unknown as { engine: { export(): Promise<Uint8Array> } }).engine.export()));
  expect(exported).toEqual(pdfFixture());
});

test("PDF dynamic read-only locks edits and gestures while retaining draft bytes and usable viewing controls", async ({ page }) => {
  await mount(page);
  const field = page.locator('.annotationLayer input[name="journal-note"]');
  await field.fill("Draft retained across role change");
  await page.getByRole("button", { name: "글상자", exact: true }).click();
  const layer = page.locator(".annotationEditorLayer").first();
  const bounds = await layer.boundingBox();
  await layer.click({ position: { x: bounds!.width * .2, y: bounds!.height * .4 } });
  await page.locator('.freeTextEditor [contenteditable="true"]').first().fill("잠금 전 한글 주석");
  await page.evaluate(() => {
    const state = window as unknown as { engine: { setReadOnly(value: boolean): void }; bubbledDrops: number };
    state.engine.setReadOnly(true);
    state.bubbledDrops = 0;
    document.addEventListener("drop", () => state.bubbledDrops++);
  });
  await expect(page.getByRole("button", { name: "글상자", exact: true })).toBeDisabled();
  await expect(page.getByRole("button", { name: "실행 취소", exact: true })).toBeDisabled();
  const locked = await field.evaluate(input => {
    (input as HTMLInputElement).focus();
    return document.activeElement !== input;
  });
  expect(locked).toBe(true);
  await page.getByRole("button", { name: "확대", exact: true }).click();
  await page.getByRole("button", { name: "너비 맞춤", exact: true }).click();
  await page.locator(".document-pdf-viewport").focus();
  await page.keyboard.press("Control+z");
  const result = await page.evaluate(async () => {
    const state = window as unknown as { engine: { export(): Promise<Uint8Array> }; bubbledDrops: number };
    const viewport = document.querySelector(".document-pdf-viewport")!;
    const drop = new DragEvent("drop", { bubbles: true, cancelable: true, dataTransfer: new DataTransfer() });
    viewport.dispatchEvent(drop);
    const outsideDrop = new DragEvent("drop", { bubbles: true, cancelable: true, dataTransfer: new DataTransfer() });
    document.body.dispatchEvent(outsideDrop);
    const pdfjs = (globalThis as unknown as { pdfjsLib: typeof import("pdfjs-dist/legacy/build/pdf.mjs") }).pdfjsLib;
    const task = pdfjs.getDocument({ data: await state.engine.export(), verbosity: 0 });
    const pdfDocument = await task.promise;
    const annotations = await (await pdfDocument.getPage(1)).getAnnotations();
    const value = annotations.find((annotation: Record<string, unknown>) => annotation.fieldName === "journal-note").fieldValue;
    const text = annotations.find((annotation: Record<string, unknown>) => annotation.subtype === "FreeText").contentsObj.str;
    await task.destroy();
    return { value, text, dropPrevented: drop.defaultPrevented, outsideDropPrevented: outsideDrop.defaultPrevented, bubbledDrops: state.bubbledDrops };
  });
  expect(result).toEqual({ value: "Draft retained across role change", text: "잠금 전 한글 주석", dropPrevented: true, outsideDropPrevented: true, bubbledDrops: 0 });
  await page.evaluate(() => (window as unknown as { engine: { setReadOnly(value: boolean): void } }).engine.setReadOnly(false));
  await expect(page.getByRole("button", { name: "글상자", exact: true })).toBeEnabled();
  await field.fill("Editing resumed after reauthorization");
  await expect(field).toHaveValue("Editing resumed after reauthorization");
});

test("PDF mount aborted before loading leaves no private page nodes", async ({ page }) => {
  await page.route("**/pdf-abort-test", route => route.fulfill({ contentType: "text/html", body: '<div id="editor"></div>' }));
  await page.goto("/pdf-abort-test");
  const aborted = await page.evaluate(async data => {
    const url = "/src/document-pdf-engine.ts";
    const { mountPdfEditor } = await import(url);
    const controller = new AbortController();
    const task = mountPdfEditor(document.getElementById("editor")!, new Uint8Array(data), () => {}, { signal: controller.signal });
    controller.abort();
    try { await task; return false; } catch (error) { return (error as DOMException).name === "AbortError"; }
  }, pdfFixture());
  expect(aborted).toBe(true);
  await expect(page.locator(".document-pdf-editor")).toHaveCount(0);
});
