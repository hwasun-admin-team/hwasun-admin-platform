import { test, expect } from '@playwright/test';

test('edits a colored monthly plan, preserves it after reload and shares academic entries with the annual view', async ({ page }) => {
  await page.goto('/?view=monthly-planner');
  await page.locator('#schedule-month').selectOption('8');
  await page.getByRole('button', { name: '2026-08-05 일정 추가', exact: true }).click();
  await page.getByLabel('행사·계획 내용', { exact: true }).fill('합성 검증 일정');
  await page.getByRole('button', { name: '보라 글자색', exact: true }).click();
  await page.getByLabel('연간 학사일정에도 표시', { exact: true }).check();
  await page.getByRole('button', { name: '이 브라우저에 저장', exact: true }).click();
  await expect(page.locator('.schedule-status')).toContainText('저장했습니다');
  await page.reload();
  await page.locator('#schedule-month').selectOption('8');
  const plan = page.locator('.schedule-entry').filter({ hasText: '합성 검증 일정' });
  await expect(plan).toHaveCSS('color', 'rgb(126, 34, 206)');
  await page.locator('.area-tabs').getByRole('button', { name: '학사일정', exact: true }).click();
  await expect(page.locator('.schedule-month-events').getByRole('button', { name: /합성 검증 일정/ })).toBeVisible();
  await expect(page.locator('.schedule-storage')).toContainText('공동 공유·다른 기기 동기화는 제공하지 않습니다');
});

test('rejects stale-tab writes and preserves the losing draft for backup', async ({ page, context }) => {
  await page.goto('/?view=monthly-planner');
  const other = await context.newPage(); await other.goto('/?view=monthly-planner');
  await page.getByRole('button', { name: '＋ 일정 추가', exact: true }).click();
  await page.getByLabel('행사·계획 내용', { exact: true }).fill('먼저 저장한 합성 일정');
  await page.getByRole('button', { name: '이 브라우저에 저장', exact: true }).click();
  await expect(page.locator('.schedule-status')).toContainText('저장했습니다');
  await other.getByRole('button', { name: '＋ 일정 추가', exact: true }).click();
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
  await page.getByRole('button', { name: '메모 편집', exact: true }).click();
  await page.getByLabel('비고 · 다음 달 주요행사', { exact: true }).fill('다음 달 합성 검증 메모');
  await page.getByRole('button', { name: '이 브라우저에 저장', exact: true }).click();
  await page.reload();
  await expect(page.locator('.schedule-remarks')).toContainText('다음 달 합성 검증 메모');
  await page.getByRole('button', { name: '＋ 일정 추가', exact: true }).click();
  await page.getByLabel('행사·계획 내용', { exact: true }).fill('날짜 검사');
  await page.getByLabel('시작일', { exact: true }).fill('2026-08-05');
  await page.getByLabel('종료일', { exact: true }).fill('2026-08-04');
  await page.getByRole('button', { name: '이 브라우저에 저장', exact: true }).click();
  await expect(page.locator('.schedule-dialog-status')).toContainText('날짜');
  await expect(page.locator('dialog')).toBeVisible();
});
