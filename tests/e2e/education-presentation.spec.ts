import { test, expect } from "@playwright/test";
test("curriculum dashboard, grouping and morning-afternoon labels",async({page})=>{
 await page.goto('/?view=curriculum',{waitUntil:'networkidle'});
 await expect(page.locator('.oe-curriculum-dashboard')).toBeVisible();
 await expect(page.locator('.oe-area-legend li')).toHaveCount(7);
 await expect(page.locator('.oe-day-stat')).toHaveCount(5);
 await expect(page.locator('#oe-search')).toHaveAttribute('placeholder','과목명·분야·강사 검색');
 await expect(page.locator('.oe-special-divider')).toHaveCount(1);
 const groups=await page.locator('.oe-program-table tbody tr').evaluateAll(rows=>rows.map(row=>({divider:row.classList.contains('oe-special-divider'),text:row.textContent||''})));
 const index=groups.findIndex(row=>row.divider); expect(index).toBeGreaterThan(0); expect(groups.slice(index+1).every(row=>row.text.includes('화순장애인평생교육원'))).toBe(true);
 await expect(page.locator('.oe-time-band').first()).toHaveText('오전');
 expect(await page.locator('.oe-provenance').evaluate(e=>!!(e.compareDocumentPosition(document.querySelector('.oe-program-table')!)&Node.DOCUMENT_POSITION_PRECEDING))).toBe(true);
 expect(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth)).toBe(false);
});
test("journal preview locks metadata, limits paste, keeps four 80x40 photos and hides administrator printing",async({page})=>{
 await page.goto('/?view=education-journal',{waitUntil:'networkidle'});
 await expect(page.locator('#structured-journal h1')).toHaveText('교육일지');
 await page.locator('#sj-program').selectOption({index:1});
 await expect(page.locator('.sj-preview-viewport .sj-session')).toHaveCount(2);
 await expect(page.locator('.sj-preview-viewport .sj-photo')).toHaveCount(4);
 const photo=await page.locator('.sj-preview-viewport .sj-photo').first().evaluate(e=>({width:getComputedStyle(e).width,height:getComputedStyle(e).height}));
 expect(Math.abs(parseFloat(photo.width)-80*96/25.4)).toBeLessThan(.1);expect(Math.abs(parseFloat(photo.height)-40*96/25.4)).toBeLessThan(.1);
 await expect(page.locator('.sj-meta input')).toHaveCount(0);
 const content=page.locator('[data-sj-field=content]').first();await content.fill('SYNTHETIC JOURNAL');await content.fill('a\nb\nc\nd\ne\nf\ng');await expect(content).toHaveValue('SYNTHETIC JOURNAL');
 await expect(page.getByRole('button',{name:'교육일지 제출 · 서버 연결 준비'})).toBeDisabled();
 await expect(page.locator('[data-sj-print]')).toHaveCount(0);
 expect(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth)).toBe(false);
});

test("journal administrator prints the selected course in three A4 formats", async ({ page }) => {
 await page.goto('/?view=education-journal', { waitUntil: 'networkidle' });
 await page.evaluate(async () => {
  const { StructuredJournal } = await import(/* @vite-ignore */ String('/src/structured-journal.ts'));
  const { sourcePrograms } = await import(/* @vite-ignore */ String('/src/operations-model.ts'));
  const program = { ...sourcePrograms()[0], title: 'SYNTHETIC COURSE', sessionDates: [], notes: '학기 계획 강의 수: 2강' };
  const journal = new StructuredJournal(() => ({
   key: 'synthetic-admin-print', preview: false, canPrint: true, canManagePhotos: false,
   programs: [{ id: 'synthetic-course', data: program }],
  }));
  journal.mount(document.querySelector('#structured-journal')!);
  window.print = () => { document.body.dataset.requestedPrintMode = document.body.dataset.sjPrint; };
 });
 await page.getByLabel('1강 교육 내용').fill('SYNTHETIC JOURNAL');
 const { getDocument } = await import('pdfjs-dist/legacy/build/pdf.mjs');
 const formats = [
  { name: '현재 A4 인쇄·PDF 저장', mode: 'single', pages: 1 },
  { name: '표지·목차 포함 인쇄', mode: 'bundle', pages: 2 },
  { name: '6쪽 모아찍기', mode: 'six', pages: 1 },
 ];
 for (const { name, mode, pages } of formats) {
  await page.getByRole('button', { name, exact: true }).click();
  await expect(page.locator('body')).toHaveAttribute('data-requested-print-mode', mode);
  await page.emulateMedia({ media: 'print' });
  const bytes = await page.pdf({ preferCSSPageSize: true, printBackground: true });
  const loading = getDocument({ data: new Uint8Array(bytes) });
  try {
   const pdf = await loading.promise;
   expect(pdf.numPages).toBe(pages);
   const texts = [];
   for (let number = 1; number <= pages; number++) {
    const printedPage = await pdf.getPage(number);
    expect(Math.abs(printedPage.view[2] - 210 * 72 / 25.4)).toBeLessThan(1);
    expect(Math.abs(printedPage.view[3] - 297 * 72 / 25.4)).toBeLessThan(1);
    const text = await printedPage.getTextContent();
    texts.push(text.items.map(item => 'str' in item ? item.str : '').join(''));
   }
   for (const text of texts) expect(text).toContain('SYNTHETIC COURSE');
   expect(texts.at(-1)).toContain('SYNTHETIC JOURNAL');
  } finally {
   await loading.destroy();
  }
  await page.emulateMedia({ media: 'screen' });
 }
 expect(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth)).toBe(false);
});
test("journal context changes discard private drafts and photo editing is not offered to a teacher",async({page})=>{
 await page.goto('/',{waitUntil:'networkidle'});
 await page.evaluate(async()=>{
  const url='/src/structured-journal.ts', modelURL='/src/operations-model.ts';
  const {StructuredJournal}=await import(/* @vite-ignore */url);const {sourcePrograms}=await import(/* @vite-ignore */modelURL);
  let key='synthetic-actor-one';const root=document.createElement('section');root.id='structured-journal';document.body.replaceChildren(root);
  const journal=new StructuredJournal(()=>({key,preview:false,programs:[{id:'synthetic-program',data:sourcePrograms()[0]}],canManagePhotos:false}));journal.mount(root);
  (window as unknown as {changeJournalContext:()=>void}).changeJournalContext=()=>{key='synthetic-actor-two';journal.refreshContext();};
 });
 await page.locator('#sj-program').selectOption('synthetic-program');await page.locator('[data-sj-field=content]').first().fill('SYNTHETIC PRIVATE DRAFT');
 await expect(page.locator('[data-sj-photo-input]')).toHaveCount(0);
 await page.evaluate(()=>(window as unknown as {changeJournalContext:()=>void}).changeJournalContext());
 await expect(page.locator('#sj-program')).toHaveValue('synthetic-program');await page.locator('#sj-program').selectOption('synthetic-program');await expect(page.locator('[data-sj-field=content]').first()).toHaveValue('');
});
