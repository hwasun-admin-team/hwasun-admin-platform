import { test, expect, type Page } from '@playwright/test';

async function expectDates(page: Page, start: string, end: string) {
  await expect(page.locator('.schedule-dialog [name=start]')).toHaveValue(start);
  await expect(page.locator('.schedule-dialog [name=end]')).toHaveValue(end);
}

test('edits a colored monthly plan, preserves it after reload and shares academic entries with the annual view', async ({ page }) => {
  await page.goto('/?view=monthly-planner');
  await page.locator('#schedule-year').fill('2026');
  await page.locator('#schedule-year').blur();
  await page.locator('#schedule-month').selectOption('8');
  await expect(page.locator('.schedule-month-events').getByText('교육원 시설 개선', {exact:true})).toHaveCount(1);
  await page.locator('.schedule-day[data-date="2026-08-05"]').click();
  await page.locator('.schedule-info').getByRole('button', { name: '하루 일정 등록', exact: true }).click();
  await expectDates(page, '2026-08-05', '2026-08-05');
  await page.getByLabel('행사·계획 내용', { exact: true }).fill('합성 검증 일정');
  await page.getByRole('button', { name: '보라 글자색', exact: true }).click();
  await page.getByLabel('연간 학사일정에도 표시', { exact: true }).check();
  await page.getByRole('button', { name: '이 브라우저에 저장', exact: true }).click();
  await expect(page.locator('.portal-status-toast').filter({hasText:'저장했습니다'})).toContainText('저장했습니다');
  await page.reload();
  await page.locator('#schedule-year').fill('2026');
  await page.locator('#schedule-year').blur();
  await page.locator('#schedule-month').selectOption('8');
  const plan = page.locator('.schedule-entry').filter({ hasText: '합성 검증 일정' });
  await expect(plan.locator('.schedule-name')).toHaveCSS('color', 'rgb(126, 34, 206)');
  await page.getByRole('button', { name: '연간', exact: true }).click();
  await expect(page.locator('.schedule-month-events').getByRole('button', { name: /합성 검증 일정/ })).toBeVisible();
  await expect(page.locator('.schedule-storage,.admin-breadcrumb,.admin-environment-note')).toHaveCount(0);
  await expect(page.locator('.admin-tabs').getByText('월중행사표')).toHaveCount(0);
  await page.getByRole('button', { name: '8월 일정 펼치기', exact: true }).click();
  await expect(page.locator('#schedule-month')).toHaveValue('8');
});

test('starts a period on an empty leap day, picks next month and keeps a shifted draft on cancel', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 720 });
  await page.goto('/?view=academic-schedule&date=2028-02-15');
  await page.locator('.schedule-day[data-date="2028-02-29"]').click();
  await page.locator('.schedule-info').getByRole('button', { name: '기간 일정 등록', exact: true }).click();
  const picker = page.getByRole('dialog', { name: '날짜 선택', exact: true });
  await picker.getByRole('button', { name: '다음 달' }).click();
  await picker.locator('[data-picker-day="2028-03-03"]').click();
  await picker.getByRole('button', { name: '적용', exact: true }).click();
  await expectDates(page, '2028-02-29', '2028-03-03');
  await page.getByRole('button', { name: '한 주 뒤', exact: true }).click();
  const title = page.getByLabel('행사·계획 내용', { exact: true });
  await title.fill('기간 일정 보존 확인');
  await page.getByRole('button', { name: '취소', exact: true }).click();
  await page.getByRole('button', { name: '계속 작성', exact: true }).click();
  await expect(title).toHaveValue('기간 일정 보존 확인');
  await expectDates(page, '2028-03-07', '2028-03-10');
  await page.getByRole('button', { name: '취소', exact: true }).click();
  await page.getByRole('button', { name: '저장하고 닫기', exact: true }).click();
  await expect(page.locator('.schedule-dialog')).toHaveCount(0);
  await page.goto('/?view=academic-schedule&date=2028-03-10');
  await page.locator('button.schedule-entry').filter({ hasText: '기간 일정 보존 확인' }).click();
  await expectDates(page, '2028-03-07', '2028-03-10');
});

test('copies an edited plan to a new date and saves both entries independently', async ({ page }) => {
  await page.goto('/?view=academic-schedule&date=2028-02-15');
  const title = page.getByLabel('행사·계획 내용', { exact: true });
  const save = page.getByRole('button', { name: '이 브라우저에 저장', exact: true });
  await page.locator('.schedule-info').getByRole('button', { name: '하루 일정 등록', exact: true }).click();
  await title.fill('체험 활동');
  await save.click();
  await page.locator('button.schedule-entry').filter({ hasText: '체험 활동' }).click();
  await title.fill('체험 활동 수정');
  await page.getByRole('button', { name: '하루 뒤', exact: true }).click();
  await save.click();
  await page.locator('button.schedule-entry').filter({ hasText: '체험 활동 수정' }).click();
  await expectDates(page, '2028-02-16', '2028-02-16');
  await page.getByRole('button', { name: '다른 날짜에 복사', exact: true }).click();
  const picker = page.getByRole('dialog', { name: '날짜 선택', exact: true });
  await picker.locator('[data-picker-day="2028-02-23"]').click();
  await picker.getByRole('button', { name: '적용', exact: true }).click();
  await expectDates(page, '2028-02-23', '2028-02-23');
  await expect(title).toHaveValue('체험 활동 수정');
  await title.fill('체험 활동 복사본');
  await save.click();
  await expect(page.locator('.schedule-dialog')).toHaveCount(0);
  await page.goto('/?view=academic-schedule&date=2028-02-16');
  const entries = page.locator('button.schedule-entry');
  await expect(entries).toHaveText([/체험 활동 수정/]);
  await page.locator('.schedule-day[data-date="2028-02-23"]').click();
  await expect(entries).toHaveText([/체험 활동 복사본/]);
});

test('previews, cancels and confirms a reverse keyboard selection', async ({ page }) => {
  await page.goto('/?view=academic-schedule&date=2028-02-17');
  const start = page.locator('.schedule-day[data-date="2028-02-17"]');
  await start.press('Shift+ArrowLeft');
  await page.keyboard.press('Shift+ArrowLeft');
  await expect(page.locator('.schedule-day[data-range-preview]')).toHaveCount(3);
  await page.keyboard.press('Escape');
  await expect(start).toBeFocused();
  await expect(page.locator('.schedule-day[data-range-preview]')).toHaveCount(0);
  await page.keyboard.press('Shift+ArrowUp');
  await page.keyboard.press('Enter');
  await expectDates(page, '2028-02-10', '2028-02-17');
});

test('dragging backwards across the calendar opens one editor with the ordered dates', async ({ page, isMobile }) => {
  test.skip(isMobile, 'Touch scrolling is native on mobile');
  await page.goto('/?view=academic-schedule&date=2028-02-18');
  const from = page.locator('.schedule-day[data-date="2028-02-18"]');
  const to = page.locator('.schedule-day[data-date="2028-02-16"]');
  await from.hover();
  const target = await to.boundingBox();
  if (!target) throw new Error('The end date is not visible');
  await page.mouse.down();
  await page.mouse.move(target.x + target.width / 2, target.y + target.height / 2, { steps: 6 });
  await expect(page.locator('.schedule-day[data-range-preview]')).toHaveCount(3);
  await page.mouse.up();
  await expectDates(page, '2028-02-16', '2028-02-18');
  await expect(page.locator('.schedule-day[data-range-preview]')).toHaveCount(0);
});

test('rejects stale-tab writes and preserves the losing draft for backup', async ({ page, context }) => {
  await page.goto('/?view=monthly-planner');
  const other = await context.newPage(); await other.goto('/?view=monthly-planner');
  await page.getByRole('button', { name: '일정 등록', exact: true }).click();
  await page.getByLabel('행사·계획 내용', { exact: true }).fill('먼저 저장한 합성 일정');
  await page.getByRole('button', { name: '이 브라우저에 저장', exact: true }).click();
  await expect(page.locator('.portal-status-toast').filter({hasText:'저장했습니다'})).toContainText('저장했습니다');
  await other.getByRole('button', { name: '일정 등록', exact: true }).click();
  await other.getByLabel('행사·계획 내용', { exact: true }).fill('뒤늦은 합성 편집');
  await other.getByRole('button', { name: '이 브라우저에 저장', exact: true }).click();
  await expect(other.locator('.schedule-dialog-status')).toContainText('다른 탭에서 먼저 저장');
  await expect(other.getByLabel('행사·계획 내용', { exact: true })).toHaveValue('뒤늦은 합성 편집');
  const download = other.waitForEvent('download');
  await other.getByRole('button', { name: '편집 포함 백업', exact: true }).click();
  expect((await download).suggestedFilename()).toContain('백업.json');
});

test('edits monthly remarks and rejects inverted date ranges without closing the editor', async ({ page }) => {
  await page.goto('/?view=monthly-planner');
  await page.locator('#schedule-year').fill('2026');
  await page.locator('#schedule-year').blur();
  await page.locator('#schedule-month').selectOption('12');
  await page.getByRole('button', { name: '메모 편집', exact: true }).click();
  const remarks = page.getByLabel('비고 · 다음 달 주요행사', { exact: true });
  await expect(remarks).toHaveValue(/1학기 수업일수/);
  await remarks.fill('다음 달 합성 검증 메모');
  await page.getByRole('button', { name: '이 브라우저에 저장', exact: true }).click();
  await expect(page.locator('.portal-status-toast').filter({hasText:'저장했습니다'})).toContainText('저장했습니다');
  await page.reload();
  await page.locator('#schedule-year').fill('2026');
  await page.locator('#schedule-year').blur();
  await page.locator('#schedule-month').selectOption('12');
  await expect(page.locator('.schedule-remarks')).toContainText('다음 달 합성 검증 메모');
  await page.getByRole('button', { name: '일정 등록', exact: true }).click();
  await page.getByLabel('행사·계획 내용', { exact: true }).fill('날짜 검사');
  await page.getByLabel('시작일', { exact: true }).fill('2026-08-05');
  await page.getByLabel('종료일', { exact: true }).fill('2026-08-04');
  await page.getByRole('button', { name: '이 브라우저에 저장', exact: true }).click();
  await expect(page.locator('.schedule-dialog-status')).toContainText('날짜');
  await expect(page.locator('dialog')).toBeVisible();
});

test('locks editable fields while a queued save waits for another tab and retains the submitted text', async ({ page }) => {
  await page.goto('/?view=monthly-planner');
  await page.evaluate(async () => {
    let release!: () => void;
    const pending = new Promise<void>(resolve => { release = resolve; });
    const hold = new Promise<void>(resolve => {
      void navigator.locks.request('hwasun-academic-schedule-v1', async () => {
        resolve();
        await pending;
      });
    });
    (window as Window & { releaseScheduleTestLock?: () => void }).releaseScheduleTestLock = release;
    await hold;
  });
  await page.getByRole('button', { name: '일정 등록', exact: true }).click();
  const text = page.getByLabel('행사·계획 내용', { exact: true });
  await text.fill('대기 중에도 보존할 합성 일정');
  await page.getByRole('button', { name: '이 브라우저에 저장', exact: true }).click();
  await expect(page.locator('#academic-schedule')).toHaveAttribute('aria-busy', 'true');
  await expect(text).toBeDisabled();
  await expect(page.getByLabel('시작일', { exact: true })).toBeDisabled();
  await expect(page.getByLabel('분류', { exact: true })).toBeDisabled();
  await expect(page.getByLabel('연간 학사일정에도 표시', { exact: true })).toBeDisabled();
  await expect(page.locator('#schedule-year')).toBeDisabled();
  await expect(page.locator('dialog')).toBeVisible();
  await page.evaluate(() => {
    const testWindow = window as Window & { releaseScheduleTestLock?: () => void };
    testWindow.releaseScheduleTestLock?.();
    delete testWindow.releaseScheduleTestLock;
  });
  await expect(page.locator('.portal-status-toast').filter({hasText:'저장했습니다'})).toContainText('저장했습니다');
  await expect(page.locator('dialog')).toHaveCount(0);
  await expect(page.locator('#schedule-year')).toBeEnabled();
  await page.reload();
  await expect(page.locator('.schedule-entry').filter({ hasText: '대기 중에도 보존할 합성 일정' })).toBeVisible();
});


test('prints annual and monthly calendars on named A4 landscape pages without navigation', async ({ page }, testInfo) => {
  for (const view of ['academic-schedule', 'monthly-planner']) {
    await page.goto(`/?view=${view}`);
    await expect(page.locator('#academic-schedule')).toBeVisible();
    if (view === 'academic-schedule') await page.getByRole('button', {name:'연간', exact:true}).click();
    await page.emulateMedia({ media: 'print' });
    await expect(page.locator('.admin-tabs')).toBeHidden();
    await expect(page.locator('#admin-sidebar')).toBeHidden();
    const bytes = await page.pdf({ preferCSSPageSize: true, printBackground: true, path: testInfo.outputPath(`${view}-landscape.pdf`) });
    const pdf = bytes.toString('latin1');
    expect(pdf.startsWith('%PDF-')).toBe(true);
    const pages = [...pdf.matchAll(/\/MediaBox\s*\[\s*0\s+0\s+([\d.]+)\s+([\d.]+)\s*\]/g)];
    expect(pages.length).toBeGreaterThan(0);
    for (const media of pages) {
      expect(Number(media[1])).toBeGreaterThan(Number(media[2]));
      expect(Number(media[1])).toBeCloseTo(842, -1);
      expect(Number(media[2])).toBeCloseTo(595, -1);
    }
    await page.emulateMedia({ media: 'screen' });
  }
});


test('monthly calendar keeps all seven columns, long names and editing reachable on narrow screens', async ({ page }, testInfo) => {
  await page.goto('/?view=academic-schedule&date=2026-12-25');
  await expect(page.getByRole('button', { name: '월간', exact: true })).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('.schedule-month-events')).toContainText('성탄절');
  await page.getByRole('button', { name: '한 달 보기', exact: true }).click();
  await expect(page.locator('.schedule-month-events')).toContainText('겨울 방학');
  for (const width of [320, 390, 1149, 1440]) {
    await page.setViewportSize({width, height: 844});
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
    const last = await page.locator('.schedule-day').nth(6).boundingBox();
    expect(last!.x + last!.width).toBeLessThanOrEqual(width);
    await page.screenshot({path:testInfo.outputPath('calendar-' + width + '.png')});
  }
  await page.setViewportSize({width:320, height:720});
  const day = page.locator('.schedule-day[data-date="2026-12-25"]');
  await day.press('Enter');
  await page.locator('.schedule-info').getByRole('button', {name:'하루 일정 등록',exact:true}).click();
  await expect(page.getByLabel('시작일')).toHaveValue('2026-12-25');
  await page.getByLabel('행사·계획 내용').fill('모바일 학사일정 확인'.repeat(50));
  const modal = page.getByRole('dialog');
  expect(await modal.evaluate(node => node.scrollWidth - node.clientWidth)).toBeLessThanOrEqual(1);
  await modal.getByRole('button', {name:'이 브라우저에 저장'}).click();
  await expect(page.locator('.schedule-month-events')).toContainText('모바일 학사일정 확인');
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320);
});
