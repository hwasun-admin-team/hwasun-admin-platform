import { test, expect } from "@playwright/test";
test.beforeEach(async ({ page }) => {
  await page.goto("/");
});
test("계획 저장은 진행표, 대시보드, 재조회에 반영", async ({ page }) => {
  await page.getByRole("button", { name: "로드맵", exact: true }).click();
  await page.locator('[data-open-task="T02"]').click();
  const task = page.locator('[data-task="T02"]');
  await task.getByLabel("작업명").fill("새 검수 작업");
  await task
    .getByRole("combobox", { name: "상태", exact: true })
    .selectOption("완료");
  await task.getByRole("button", { name: "계획 저장" }).click();
  await expect(
    page.getByRole("progressbar", { name: "01 공동제작 기반 완료율" }),
  ).toHaveAttribute("value", "100");
  await page
    .getByRole("button", { name: "책임자 대시보드", exact: true })
    .click();
  await expect(
    page.getByRole("cell", { name: "새 검수 작업", exact: true }),
  ).toBeVisible();
  await page.reload();
  await page.getByRole("button", { name: "로드맵", exact: true }).click();
  await expect(
    page.locator('[data-task="T02"]').getByLabel("작업명"),
  ).toHaveValue("새 검수 작업");
});
test("위치 의견 취소, 반복, 중복 방지, 이전 버전 재검수", async ({ page }) => {
  const sample = async () => {
    await page.getByRole("button", { name: "샘플 검토", exact: true }).click();
    await page.locator("#lesson-summary").click();
  };
  await sample();
  await page.getByLabel("의견", { exact: true }).fill("취소할 의견");
  await page.getByRole("button", { name: "취소", exact: true }).click();
  await expect(page.locator("#lesson-summary")).toBeFocused();
  await expect(page.locator("#feedback-form")).toHaveCount(0);
  await page.locator("#lesson-summary").click();
  await page.getByLabel("의견", { exact: true }).fill("글씨를 크게 해주세요");
  await page.getByRole("button", { name: "의견 등록", exact: true }).click();
  await expect(
    page.getByRole("heading", { name: "글씨를 크게 해주세요" }),
  ).toHaveCount(1);
  await sample();
  await page.getByLabel("의견", { exact: true }).fill("글씨를 크게 해주세요");
  await page.getByRole("button", { name: "의견 등록", exact: true }).click();
  await expect(page.getByRole("status")).toContainText("이미 등록");
  await page.getByLabel("의견", { exact: true }).fill("표 제목도 확인해주세요");
  await page.getByRole("button", { name: "의견 등록", exact: true }).click();
  await expect(
    page.getByRole("heading", { name: "표 제목도 확인해주세요" }),
  ).toBeVisible();
  const old = page
    .locator("article")
    .filter({ hasText: "관찰 기록의 설명을 더 쉽게" });
  await expect(old).toContainText("이전 화면의 의견");
  await old
    .getByRole("button", { name: "현재 버전 재확인: 통과", exact: true })
    .click();
  await expect(old).toContainText("검수 결과: 통과 · sample-0.2");
});
test("모바일 넘침 없음, 키보드 선택과 담당자 필터", async ({ page }) => {
  await page.keyboard.press("Tab");
  await expect(page.getByRole("link", { name: "본문 바로가기" })).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(page.locator("#main")).toBeFocused();
  await page.getByRole("button", { name: "샘플 검토", exact: true }).click();
  await page.locator("#lesson-summary").focus();
  await page.keyboard.press("Enter");
  await expect(page.getByLabel("의견", { exact: true })).toBeFocused();
  for (const name of [
    "안내",
    "로드맵",
    "작업 보드",
    "샘플 검토",
    "제안·검수",
    "결정사항",
    "책임자 대시보드",
  ]) {
    await page.getByRole("button", { name, exact: true }).click();
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
    ).toBe(true);
  }
  await page.getByLabel("체험 이름").selectOption("개발 참여자 1");
  await page.getByRole("button", { name: "작업 보드", exact: true }).click();
  await page.locator("#owner-filter").selectOption("개발 참여자 1");
  await expect(page.locator(".work:visible")).toHaveCount(1);
  await page.getByRole("button", { name: "안내", exact: true }).click();
  await page.screenshot({
    path: `test-results/portal-${test.info().project.name}.png`,
    fullPage: true,
  });
});
test("손상된 저장자료는 읽기 전용이며 기존 자료 보존", async ({ page }) => {
  await page.evaluate(() =>
    localStorage.setItem("hwasun-portal-demo-v1", "broken"),
  );
  await page.reload();
  await expect(page.getByRole("status")).toContainText("읽기 전용");
  await page.getByRole("button", { name: "로드맵", exact: true }).click();
  await page.locator('[data-open-task="T01"]').click();
  await page.locator('[data-task="T01"]').getByRole("button").click();
  await expect(page.getByRole("status")).toContainText("저장 불가");
  expect(
    await page.evaluate(() => localStorage.getItem("hwasun-portal-demo-v1")),
  ).toBe("broken");
});

test("빠른 중복 클릭, HTML 입력, 저장 실패에서 내용 유지", async ({ page }) => {
  await page.getByRole("button", { name: "샘플 검토", exact: true }).click();
  await page.locator("#lesson-summary").click();
  await page
    .getByLabel("의견", { exact: true })
    .fill("<img src=x onerror=alert(1)>");
  await page.evaluate(() => {
    const button = document.querySelector<HTMLButtonElement>(
      "#feedback-form button[type=submit]",
    )!;
    button.click();
    button.click();
  });
  await expect(
    page.getByRole("heading", { name: "<img src=x onerror=alert(1)>" }),
  ).toHaveCount(1);
  await expect(page.locator("main img")).toHaveCount(0);
  await page.getByRole("button", { name: "샘플 검토", exact: true }).click();
  await page.locator("#lesson-summary").click();
  await page
    .getByLabel("의견", { exact: true })
    .fill("실패해도 남아야 할 의견");
  await page.evaluate(() => {
    Storage.prototype.setItem = () => {
      throw new Error("quota");
    };
  });
  await page.getByRole("button", { name: "의견 등록", exact: true }).click();
  await expect(page.getByRole("status")).toContainText("임시저장에 실패");
  await expect(page.getByLabel("의견", { exact: true })).toHaveValue(
    "실패해도 남아야 할 의견",
  );
});
