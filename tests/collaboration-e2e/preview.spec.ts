import { test, expect } from '@playwright/test';

test('개인 미리보기 안내·반복 펼침·뒤로가기와 DB 연결 차단', async ({ page }) => {
  const external: string[] = [];
  page.on('request', request => { if (!new URL(request.url()).hostname.match(/^(127\.0\.0\.1|localhost)$/)) external.push(request.url()); });
  await page.goto('/?view=ai-development');
  await expect(page.locator('.demo-banner')).toContainText('공동개발 미리보기 · DB 미연결');
  // A cold editor build must not turn this isolated preview into production auth mode.
  await expect(page.locator('#identity')).toBeVisible();
  await expect(page.locator('.account-state')).toHaveText('화면 미리보기');
  await expect(page.locator('#notice')).not.toContainText('승인된 개발 프로젝트 URL과 publishable 키');
  await expect(page.getByRole('heading', { name: 'AI 공동개발 시작', exact: true })).toBeVisible();
  const details = page.locator('details').filter({ has: page.getByText('설치 가능 · 내 컴퓨터의 Codex 앱/편집기', { exact: true }) });
  await details.locator('summary').click();
  await expect(details).toContainText('npm run dev:collab');
  await expect(details).toContainText('Annotate');
  await expect(details).toContainText('현재 연결·배포 완료를 뜻하지 않으며');
  await details.locator('summary').click();
  await details.locator('summary').click();
  await page.getByRole('button', { name: /1. 공용 작업 찾기/ }).click();
  await expect(page).toHaveURL(/view=tasks/);
  await page.goBack();
  await expect(page.getByRole('heading', { name: 'AI 공동개발 시작', exact: true })).toBeVisible();
  await page.reload();
  await expect(page.locator('#identity')).toBeVisible();
  await expect(page.locator('.account-state')).toHaveText('화면 미리보기');
  await expect(page.locator('#notice')).not.toContainText('승인된 개발 프로젝트 URL과 publishable 키');
  expect(external).toEqual([]);
});

test('문서 작업실은 빈 개인 보관함과 DB 미연결 표시를 유지', async ({ page }) => {
  const external: string[] = [];
  page.on('request', request => { if (!new URL(request.url()).hostname.match(/^(127\.0\.0\.1|localhost)$/)) external.push(request.url()); });
  await page.goto('/?view=education-journal');
  await expect(page.locator('.demo-banner')).toContainText('DB 미연결');
  if (await page.locator(".document-raw-files").count()) {
    await expect(page.locator(".document-raw-files")).not.toHaveAttribute("open", "");
    await page.locator(".document-raw-files > summary").click();
  }
  await expect(page.getByRole('heading', { name: '교육일지 작업실', exact: true })).toBeVisible();
  await expect(page.locator('.demo-banner')).toContainText('실제 개인정보를 입력하지 마세요.');
  await expect(page.locator('.account-state')).toHaveText('화면 미리보기');
  await expect(page.locator('#notice')).not.toContainText('승인된 개발 프로젝트 URL과 publishable 키');
  await expect(page.locator('#document-list')).toContainText('등록된 문서가 없습니다.');
  expect(external).toEqual([]);
});
