import { openLegacyWorkroom } from "../ui-navigation";
import { expect, test, type Page } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { initSync, HwpDocument } from '@rhwp/core';

// Structural software fixtures exist in test memory only. No records or template
// files are seeded in the product or sent to any remote service.
(globalThis as unknown as { measureTextWidth(font: string, text: string): number }).measureTextWidth = (_font, text) => [...text].length * 7;
initSync({ module: readFileSync('node_modules/@rhwp/core/rhwp_bg.wasm') });
const original = '서식 편집 검증';
const added = ' 저장 검증';

function fixture(format: 'hwp' | 'hwpx'): number[] {
  const document = HwpDocument.createEmpty();
  document.createBlankDocument();
  document.insertText(0, 0, 0, original);
  const bytes = format === 'hwp' ? document.exportHwp() : document.exportHwpx();
  document.free();
  return Array.from(bytes);
}

function textFrom(bytes: number[]): string {
  const document = new HwpDocument(new Uint8Array(bytes));
  try { return document.getTextFileText(); } finally { document.free(); }
}

async function mount(page: Page, format: 'hwp' | 'hwpx', readOnly = false) {
  await page.route('**/hangul-engine-test', route => route.fulfill({
    contentType: 'text/html',
    body: '<!doctype html><html lang="ko"><head><meta name="viewport" content="width=device-width,initial-scale=1"></head><body style="margin:0"><div id="editor" style="height:820px;width:100%"></div></body></html>',
  }));
  await page.goto('/hangul-engine-test');
  await page.evaluate(async ({ data, format, readOnly }) => {
    const url = '/src/document-hangul-engine.ts';
    const { mountHangulEditor } = await import(url);
    const state = window as unknown as {
      engine: { export(): Promise<Uint8Array>; markSaved(): Promise<void>; destroy(): void; setReadOnly(value: boolean): void };
      changes: number;
    };
    state.changes = 0;
    state.engine = await mountHangulEditor(document.getElementById('editor')!, new Uint8Array(data), `fixture.${format}`, () => state.changes++, { readOnly });
  }, { data: fixture(format), format, readOnly });
  await expect(page.frameLocator('iframe').locator('[aria-label="문서 편집 입력"]')).toHaveCount(1);
}

test('workroom shows a full portrait HWP page when first opened', async ({ page }) => {
  await page.goto('/?view=education-journal');
  await openLegacyWorkroom(page);
  await page.locator('#document-upload').setInputFiles({
    name: 'fixture.hwp',
    mimeType: 'application/x-hwp',
    buffer: Buffer.from(fixture('hwp')),
  });
  const iframe = page.locator('#document-canvas > iframe');
  await expect(iframe).toBeVisible();
  const viewport = page.viewportSize()!;
  expect((await iframe.boundingBox())!.height).toBeGreaterThan(viewport.height - 48);

  const editor = iframe.contentFrame();
  const paper = editor.locator('.document-page-canvas').first();
  await expect(paper).toBeVisible();
  const scrollArea = editor.locator('#scroll-container');
  await expect.poll(async () => {
    const pageBox = (await paper.boundingBox())!;
    const scrollBox = (await scrollArea.boundingBox())!;
    return pageBox.y >= scrollBox.y - 1
      && pageBox.y + pageBox.height <= scrollBox.y + scrollBox.height + 1
      && Math.abs(pageBox.width / pageBox.height - 210 / 297) < 0.02;
  }).toBe(true);
});

for (const format of ['hwp', 'hwpx'] as const) {
  test(`${format.toUpperCase()} ordinary document typing survives export and independent reopen without external transfers or persistent document backups`, async ({ page }, testInfo) => {
    const external: string[] = [];
    const errors: string[] = [];
    const expectedOrigin = new URL(testInfo.project.use.baseURL!).origin;
    page.on('request', request => {
      if (new URL(request.url()).origin !== expectedOrigin) external.push(request.url());
    });
    page.on('pageerror', error => errors.push(error.message));
    await mount(page, format);
    const frame = page.frameLocator('iframe');
    await frame.locator('[aria-label="문서 편집 입력"]').focus();
    await page.keyboard.press('Control+End');
    await page.keyboard.insertText(added);
    const result = await page.evaluate(async () => {
      const state = window as unknown as { engine: { export(): Promise<Uint8Array> }; changes: number };
      return { data: Array.from(await state.engine.export()), changes: state.changes };
    });
    expect(result.changes).toBeGreaterThan(0);
    expect(textFrom(result.data)).toContain(original);
    expect(textFrom(result.data)).toContain(added);
    const databases = await frame.locator('body').evaluate(async () => (await indexedDB.databases()).map(db => db.name));
    expect(databases).not.toEqual(expect.arrayContaining(['rhwpStudioAutosave']));
    expect(databases).not.toEqual(expect.arrayContaining(['rhwpStudioRecent']));
    expect(databases).not.toEqual(expect.arrayContaining(['rhwpStudioDocHistory']));
    expect(external).toEqual([]);
    expect(errors).toEqual([]);
    await page.evaluate(async () => {
      const state = window as unknown as { engine: { markSaved(): Promise<void>; destroy(): void } };
      await state.engine.markSaved();
      state.engine.destroy();
    });
    await expect(page.locator('iframe')).toHaveCount(0);
  });
}

test('Hangul read-only mode blocks typing while retaining viewport zoom and scrolling', async ({ page }) => {
  await mount(page, 'hwpx', true);
  const frame = page.frameLocator('iframe');
  await frame.locator('[aria-label="문서 편집 입력"]').focus();
  await page.keyboard.insertText('수정 금지');
  await frame.locator('#sb-zoom-display').click();
  await frame.locator('.zoom-dialog input[name="zoom-choice"][value="preset:150"]').check();
  await frame.locator('.zoom-dialog .dialog-btn-primary').click();
  await expect(frame.locator('#sb-zoom-val')).toHaveText('150%');
  const scrollable = await frame.locator('#scroll-container').evaluate(element => {
    (element as HTMLElement).style.maxHeight = '180px';
    element.scrollTop = 80;
    return element.scrollTop > 0;
  });
  expect(scrollable).toBe(true);
  const result = await page.evaluate(async () => {
    const state = window as unknown as { engine: { export(): Promise<Uint8Array>; destroy(): void }; changes: number };
    const data = Array.from(await state.engine.export());
    state.engine.destroy();
    return { data, changes: state.changes };
  });
  expect(textFrom(result.data)).toContain(original);
  expect(textFrom(result.data)).not.toContain('수정 금지');
  expect(result.changes).toBe(0);
});

test('Hangul mount cancellation removes a pending private iframe', async ({ page }) => {
  await page.route('**/hangul-abort-test', route => route.fulfill({ contentType: 'text/html', body: '<div id="editor"></div>' }));
  await page.goto('/hangul-abort-test');
  const aborted = await page.evaluate(async data => {
    const url = '/src/document-hangul-engine.ts';
    const { mountHangulEditor } = await import(url);
    const controller = new AbortController();
    const pending = mountHangulEditor(document.getElementById('editor')!, new Uint8Array(data), 'fixture.hwpx', () => {}, { signal: controller.signal });
    controller.abort();
    try { await pending; return false; } catch (error) { return (error as DOMException).name === 'AbortError'; }
  }, fixture('hwpx'));
  expect(aborted).toBe(true);
  await expect(page.locator('iframe')).toHaveCount(0);
});
