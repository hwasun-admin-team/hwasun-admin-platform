import { expect, test, type Locator } from "@playwright/test";

const storageKey = "hwasun-budget-dev-v1";
const total = (category: Locator, label: string) =>
  category.locator("dl > div").filter({ hasText: label }).locator("dd");

test("budget approval leaves the balance unchanged; execution and cancellation survive reload and print separately", async ({ page }) => {
  await page.goto("/?view=budget-workspace");
  const workspace = page.locator(".budget-workspace");
  const category = page.locator(".budget-category-grid article").first();
  const request = page.locator('[data-budget-form="request"]');
  await expect(workspace).toContainText("공동 DB 저장이 아닙니다");
  await request.getByLabel("가상 품의 제목", { exact: true }).fill("가상 카드 검토");
  await request.getByLabel("가상 품의 날짜", { exact: true }).fill("2026-11-05");
  await request.getByLabel("가상 품의 금액 (원)", { exact: true }).fill("50000");
  await request.getByLabel("가상 지출 목적", { exact: true }).fill("가상 교육 카드 5묶음을 준비하는 검증 예시");
  await request.getByRole("button", { name: "가상 품의 초안 저장", exact: true }).click();
  await expect(page.locator("#budget-notice")).toContainText("가상 품의 초안을 저장했습니다");
  await workspace.getByRole("button", { name: "저장된 가상 초안 제출", exact: true }).click();
  await expect(page.locator("#budget-notice")).toContainText("제출 상태를 기록했습니다");
  await page.getByLabel("예산 체험 역할", { exact: true }).selectOption("검토자 체험");
  await workspace.getByRole("button", { name: "제출본 모의 승인", exact: true }).click();
  await expect(page.locator("#budget-notice")).toContainText("승인 상태를 기록했습니다");
  await expect(total(category, "승인 품의액")).toHaveText("50,000원");
  await expect(total(category, "가상 집행액")).toHaveText("0원");
  await expect(total(category, "가상 잔액")).toHaveText("100,000원");

  const execution = page.locator('[data-budget-form="execution"]');
  await execution.getByLabel("가상 집행일", { exact: true }).fill("2026-11-05");
  await execution.getByLabel("가상 집행액 (원)", { exact: true }).fill("20000");
  await execution.getByLabel("가상 집행 근거 참조", { exact: true }).fill("가상 집행 A");
  await execution.getByRole("button", { name: "가상 집행 기록 저장", exact: true }).click();
  await expect(total(category, "가상 집행액")).toHaveText("20,000원");
  await expect(total(category, "가상 잔액")).toHaveText("80,000원");

  const entry = page.locator(".budget-execution");
  await entry.getByText("이 가상 집행을 취소 기록으로 정정", { exact: true }).click();
  const cancellation = entry.locator('[data-budget-form="cancel"]');
  await cancellation.getByLabel("가상 취소일", { exact: true }).fill("2026-11-05");
  await cancellation.getByLabel("취소 사유", { exact: true }).fill("가상 수량 정정");
  await cancellation.getByRole("button", { name: "가상 집행 취소 기록 추가", exact: true }).click();
  await expect(entry).toContainText("가상 수량 정정");
  await expect(entry).toContainText("원본은 보존");
  await expect(total(category, "가상 집행액")).toHaveText("0원");
  await expect(total(category, "가상 잔액")).toHaveText("100,000원");
  await page.reload();
  await expect(page.getByRole("heading", { name: "가상 카드 검토 · 승인", exact: true })).toBeVisible();
  await expect(page.locator(".budget-execution")).toContainText("가상 수량 정정");
  await expect(total(category, "승인 품의액")).toHaveText("50,000원");
  await expect(total(category, "가상 잔액")).toHaveText("100,000원");
  const stored = await page.evaluate(key => JSON.parse(localStorage.getItem(key)!), storageKey);
  expect(stored.executions).toHaveLength(1);
  expect(stored.cancellations).toHaveLength(1);
  expect(stored.cancellations[0].executionId).toBe(stored.executions[0].id);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);

  await page.emulateMedia({ media: "print" });
  await expect(page.locator(".budget-print")).toBeVisible();
  await expect(page.locator(".budget-print")).toContainText("실제 증빙/승인/송금 아님");
  await expect(page.locator(".budget-print")).toContainText("가상 수량 정정");
  await expect(page.locator(".budget-workspace > header")).toBeHidden();
  await expect(page.locator("#budget-role")).toBeHidden();
  await expect(page.locator(".workspace-sidebar")).toBeHidden();
});

test("an unsaved budget draft survives list and role switches and is discarded only explicitly", async ({ page }) => {
  await page.goto("/?view=budget-workspace");
  const title = page.locator('[data-budget-form="request"]').getByLabel("가상 품의 제목", { exact: true });
  await title.fill("저장하지 않은 가상 편집");
  await expect(page.locator("#budget-draft-notice")).toContainText("미저장 편집");
  await page.getByRole("button", { name: "새 가상 품의 작성", exact: true }).click();
  await page.locator('[data-budget-select="REQ-DEMO"]').click();
  await expect(title).toHaveValue("저장하지 않은 가상 편집");
  await page.getByLabel("예산 체험 역할", { exact: true }).selectOption("검토자 체험");
  await page.getByLabel("예산 체험 역할", { exact: true }).selectOption("작성자 체험");
  await expect(title).toHaveValue("저장하지 않은 가상 편집");
  expect(await page.evaluate(key => localStorage.getItem(key), storageKey)).toBeNull();
  await page.getByRole("button", { name: "이 품의의 미저장 편집 지우기", exact: true }).click();
  await expect(title).toHaveValue("가상 색 카드 준비");
  await expect(page.locator("#budget-draft-notice")).toBeEmpty();
});

test("a browser storage write failure preserves the budget draft and never reports a successful save", async ({ page }) => {
  await page.addInitScript(() => {
    const original = Storage.prototype.setItem;
    Storage.prototype.setItem = function (key: string, value: string) {
      if (key === "hwasun-budget-dev-v1") throw new DOMException("가상 저장 공간이 부족합니다", "QuotaExceededError");
      return original.call(this, key, value);
    };
  });
  await page.goto("/?view=budget-workspace");
  const request = page.locator('[data-budget-form="request"]');
  await request.getByLabel("가상 품의 제목", { exact: true }).fill("저장 실패 후 유지할 가상 초안");
  await request.getByRole("button", { name: "가상 품의 초안 저장", exact: true }).click();
  await expect(page.locator("#budget-notice")).toContainText("가상 저장 공간이 부족합니다");
  await expect(page.locator("#budget-notice")).not.toContainText("가상 품의 초안을 저장했습니다");
  await expect(request.getByLabel("가상 품의 제목", { exact: true })).toHaveValue("저장 실패 후 유지할 가상 초안");
  await expect(page.locator("#budget-draft-notice")).toContainText("미저장 편집");
  expect(await page.evaluate(key => localStorage.getItem(key), storageKey)).toBeNull();
});

test("a reset in another tab exposes orphaned budget edits for copying and explicit discard without rewriting the reset", async ({ page, context }) => {
  await page.goto("/?view=budget-workspace");
  await page.getByRole("button", { name: "새 가상 품의 작성", exact: true }).click();
  const request = page.locator('[data-budget-form="request"]');
  await request.getByLabel("가상 품의 제목", { exact: true }).fill("다른 탭에서 초기화할 가상 품의");
  await request.getByLabel("가상 품의 날짜", { exact: true }).fill("2026-11-05");
  await request.getByLabel("가상 지출 목적", { exact: true }).fill("초기화 전 저장하는 가상 지출 목적");
  await request.getByRole("button", { name: "가상 품의 초안 저장", exact: true }).click();
  await expect(page.locator("#budget-notice")).toContainText("가상 품의 초안을 저장했습니다");
  const requestId = await page.locator('.budget-layout [data-budget-select][aria-pressed="true"]').getAttribute("data-budget-select");
  expect(requestId).not.toBe("REQ-DEMO");
  expect(requestId).not.toBeNull();
  await request.getByLabel("가상 품의 제목", { exact: true }).fill("초기화 뒤에도 보관할 미저장 제목");
  await request.getByLabel("가상 지출 목적", { exact: true }).fill("복구할 가상 초안 첫 줄\n둘째 줄 <가상 수량>");
  expect(await page.evaluate(() => { const event = new Event("beforeunload", { cancelable: true }); window.dispatchEvent(event); return event.defaultPrevented; })).toBe(true);

  const other = await context.newPage();
  await other.goto("/?view=budget-workspace");
  await other.getByRole("button", { name: "최신 저장 내용 다시 불러오기", exact: true }).click();
  await other.getByText("이 브라우저의 가상 예산 기록 초기화", { exact: true }).click();
  await other.getByLabel("가상 예산 기록과 미저장 편집을 지우는 데 동의합니다", { exact: true }).check();
  await other.getByRole("button", { name: "확인한 가상 예산 기록 초기화", exact: true }).click();
  await expect(other.locator("#budget-notice")).toContainText("초기 예시로 바꿨습니다");
  const reset = await other.evaluate(key => localStorage.getItem(key), storageKey);
  await page.getByRole("button", { name: "최신 저장 내용 다시 불러오기", exact: true }).click();

  const recovery = page.locator(".budget-orphan-drafts");
  const orphan = recovery.locator(`[data-budget-orphan="request:${requestId}"]`);
  await expect(orphan).toBeVisible();
  const text = orphan.getByLabel("보관된 미저장 편집", { exact: true });
  await expect(text).toHaveAttribute("readonly", "");
  await expect(text).toHaveValue(/초기화 뒤에도 보관할 미저장 제목/);
  await expect(text).toHaveValue(/복구할 가상 초안 첫 줄\n둘째 줄 <가상 수량>/);
  await expect(orphan.getByRole("button", { name: "이 미저장 편집 복사", exact: true })).toBeEnabled();
  expect(await page.evaluate(key => localStorage.getItem(key), storageKey)).toBe(reset);
  await orphan.getByRole("button", { name: "이 미저장 편집 명시적 폐기", exact: true }).click();
  await expect(recovery).toHaveCount(0);
  await expect(page.locator("#budget-draft-notice")).toBeEmpty();
  expect(await page.evaluate(key => localStorage.getItem(key), storageKey)).toBe(reset);
  expect(await page.evaluate(() => { const event = new Event("beforeunload", { cancelable: true }); window.dispatchEvent(event); return event.defaultPrevented; })).toBe(false);
  await other.close();
});
