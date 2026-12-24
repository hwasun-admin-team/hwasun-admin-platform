import { expect, test } from "@playwright/test";
import { goTo, openWorkspacePicker } from "../ui-navigation";
test("domain route survives refresh and back; task drafts survive in-app navigation", async ({
  page,
}) => {
  await page.goto("/?view=education");
  await expect(
    page.getByRole("heading", { name: "교육운영", exact: true }),
  ).toBeVisible();
  await page.reload();
  await expect(
    page.getByRole("heading", { name: "교육운영", exact: true }),
  ).toBeVisible();
  await goTo(page, "로드맵");
  await page.locator('[data-open-task="T02"]').click();
  await page
    .locator('[data-task="T02"] [name=title]')
    .fill("unsaved navigation fixture");
  await goTo(page, "작업 보드");
  await page.goBack();
  await expect(page.locator('[data-task="T02"] [name=title]')).toHaveValue(
    "unsaved navigation fixture",
  );
  await expect(page.locator(".draft-notice")).toContainText("미저장 초안");
});
test("all domain actions lead to matching content without overflow", async ({
  page,
}) => {
  await page.goto("/");
  for (const [route, heading] of [
    ["관리 업무실", "전체 관리 업무실"],
    ["개발 업무실", "공동개발·서식"],
    ["결재 업무실", "내부행정"],
    ["교육 업무실", "교육운영"],
    ["물품 업무실", "물품·구매"],
    ["참여 업무실", "참여 안내 업무실"],
  ]) {
    await goTo(page, route);
    await expect(
      page.getByRole("heading", { name: heading, exact: true }),
    ).toBeVisible();
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
    ).toBe(true);
  }
  await expect(page.locator(".department-workspace")).toContainText(
    "실제 배정 아님",
  );
});

test("task search combines filters and keeps context when returning from workroom", async ({
  page,
}) => {
  await page.goto("/?view=tasks");
  await page.locator("#task-query").fill("교육일지 A4");
  await page.locator("#board-layout").selectOption("list");
  await expect(page.locator("#task-results")).toContainText("1개 표시");
  await page.locator('[data-open-task="T04"]').click();
  await page.goBack();
  await expect(page.locator("#task-query")).toHaveValue("교육일지 A4");
  await expect(page.locator("#board-layout")).toHaveValue("list");
  await page.locator("#blocked-filter").check();
  await expect(page.locator("#task-no-results")).toBeVisible();
  await page.locator("#reset-task-filters").click();
  await expect(page.locator("#task-query")).toHaveValue("");
  await expect(page.locator("#task-results")).toContainText("6개 표시");
});

test("opinion and reply drafts survive navigation; submitting clears only the saved draft", async ({
  page,
}) => {
  await page.goto("/?view=lesson-review");
  await page.locator("#lesson-summary").click();
  await page.locator("[name=description]").fill("draft fixture");
  await page.locator("[name=kind]").selectOption("오류");
  await goTo(page, "작업 보드");
  await page.goBack();
  await page.locator("#lesson-summary").click();
  await expect(page.locator("[name=description]")).toHaveValue("draft fixture");
  await expect(page.locator("[name=kind]")).toHaveValue("오류");
  await page.getByRole("button", { name: "의견 등록", exact: true }).click();
  await expect(
    page.getByRole("heading", { name: "draft fixture", exact: true }),
  ).toBeVisible();
  await page.locator('[data-reply="F-demo"] textarea').fill("reply fixture");
  await goTo(page, "작업 보드");
  await page.goBack();
  await expect(page.locator('[data-reply="F-demo"] textarea')).toHaveValue(
    "reply fixture",
  );
});
test("manager queues open corresponding task filters and exact decision or feedback card", async ({
  page,
}) => {
  await page.goto("/?view=dashboard");
  await page.locator('[data-task-queue="blocked"]').first().click();
  await expect(page.locator("#blocked-filter")).toBeChecked();
  await expect(page.locator("#task-results")).toContainText("1개 표시");
  await page.goBack();
  await page.locator('[data-open-feedback="F-demo"]').click();
  await expect(page.locator('[data-feedback-card="F-demo"]')).toBeFocused();
  await page.goBack();
  await page.locator("[data-open-decision]").first().click();
  await expect(page.locator("[data-decision-card]").first()).toBeFocused();
});

test("discard only removes unsaved task changes; save returns focus to the current workroom", async ({
  page,
}) => {
  await page.goto("/?view=roadmap");
  await page.locator('[data-open-task="T04"]').click();
  const title = page.locator('[data-task="T04"] [name=title]');
  await title.fill("discard me");
  await page.locator('[data-discard-task="T04"]').click();
  await expect(title).toHaveValue("교육일지 · 사진 · A4 출력 설계");
  await page.locator('[data-task="T04"] [name=status]').selectOption("검토");
  await page.locator('[data-task="T04"] button[type=submit]').click();
  await expect(
    page.locator('[data-task="T04"] button[type=submit]'),
  ).toBeFocused();
  await expect(page.locator("#main")).toHaveAttribute("aria-busy", "false");
});
test("mobile menu selection requires explicit activation and preserves keyboard focus", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/");
  const menu = await openWorkspacePicker(page);
  await menu.focus();
  await menu.press("ArrowDown");
  await expect(page).not.toHaveURL(/view=/);
  await expect(menu).toBeFocused();
  await menu.selectOption("작업 보드");
  await expect(
    page.getByRole("heading", { name: "담당자별 작업 보드", exact: true }),
  ).toHaveCount(0);
  await menu.press("Tab");
  await expect(page.locator("#workspace-go")).toBeFocused();
  await page.locator("#workspace-go").press("Enter");
  await expect(
    page.getByRole("heading", { name: "담당자별 작업 보드", exact: true }),
  ).toBeVisible();
});

test("feedback filters retain reply drafts and open the exact sample target", async ({
  page,
}) => {
  await page.goto("/");
  await goTo(page, "제안·검수");
  const reply = page.locator('[data-reply="F-demo"] textarea');
  await reply.fill("가상 필터 검증 초안");
  await page.locator("#feedback-query").fill("결과없는검색");
  await expect(page.locator("#feedback-empty")).toBeVisible();
  await expect(page.locator('[data-feedback-card="F-demo"]')).toBeHidden();
  await page.locator("#reset-feedback-filters").click();
  await expect(reply).toHaveValue("가상 필터 검증 초안");
  await page.locator("#feedback-version-filter").selectOption("sample-0.1");
  await page
    .locator('[data-feedback-card="F-demo"] [data-feedback-target]')
    .click();
  await expect(page.locator("#lesson-observation")).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  await expect(page.locator("#lesson-observation")).toBeFocused();
  await page.goBack();
  await expect(page.locator("#feedback-version-filter")).toHaveValue(
    "sample-0.1",
  );
  await expect(reply).toHaveValue("가상 필터 검증 초안");
});

test("successful feedback and decision actions preserve a useful keyboard position", async ({
  page,
}) => {
  await page.goto("/");
  await goTo(page, "제안·검수");
  await page.locator("#feedback-state-filter").selectOption("검수");
  await page.locator('[data-feedback-status="F-demo"]').selectOption("완료");
  await expect(page.locator("#feedback-count")).toBeFocused();
  await page.locator("#reset-feedback-filters").click();
  await page.locator('[data-feedback-status="F-demo"]').selectOption("검수");
  await expect(page.locator('[data-feedback-status="F-demo"]')).toBeFocused();
  await goTo(page, "결정사항");
  await page.locator('[data-decision="D01"]').click();
  await expect(page.locator('[data-decision="D01"]')).toBeFocused();
  await expect(page.locator('[data-decision="D01"]')).toHaveAccessibleName(
    /교육·예산 공통 항목과 첫 작업 확인/,
  );
});

test("brand returns home without discarding an in-app draft", async ({
  page,
}) => {
  await page.goto("/");
  await goTo(page, "로드맵");
  await page.locator('[data-open-task="T02"]').click();
  await page
    .locator('[data-task="T02"] [name=title]')
    .fill("brand navigation draft");
  await page.locator(".brand").click();
  await expect(page).toHaveURL(/view=home/);
  await page.goBack();
  await expect(page.locator('[data-task="T02"] [name=title]')).toHaveValue(
    "brand navigation draft",
  );
});

test("unfinished dashboard queues reset unrelated previous filters", async ({ page }) => {
  await page.goto("/?view=feedback");
  await page.locator("#feedback-query").fill("no matching fixture");
  await goTo(page, "책임자 대시보드");
  await page.locator('[data-feedback-queue="unfinished"]').click();
  await expect(page.locator("#feedback-query")).toHaveValue("");
  await expect(page.locator("#feedback-unfinished")).toBeChecked();
  await goTo(page, "작업 보드");
  await page.locator("#task-query").fill("no matching fixture");
  await goTo(page, "책임자 대시보드");
  await page.locator('[data-task-queue="unfinished"]').click();
  await expect(page.locator("#task-query")).toHaveValue("");
  await expect(page.locator("#unfinished-task-filter")).toBeChecked();
});

test("project outline opens actual start document with keyboard focus", async ({ page }) => {
  await page.goto("/?view=foundation");
  await expect(page.getByRole("heading", { name: "사업 설계 · start.md", exact: true })).toBeVisible();
  await page.getByRole("link", { name: "공통양식·전자결재", exact: true }).press("Enter");
  await expect(page).toHaveURL(/#start-templates$/);
  await expect(page.locator("#start-templates")).toHaveAttribute("open", "");
  await expect(page.locator("#start-templates > summary")).toBeFocused();
  await expect(page.getByRole("textbox", { name: "공통양식·전자결재 start.md 원문" })).toHaveValue(/웹 공동 편집·DB 저장은 아직 없습니다/);
  await page.reload();
  await expect(page.locator("#start-templates")).toHaveAttribute("open", "");
  await expect(page.getByRole("button", { name: "공통양식·전자결재 start.md 복사", exact: true })).toBeVisible();
});


test("preserved AI development guide supports direct URL and workspace navigation", async ({ page }) => {
  await page.goto("/?view=ai-development");
  await expect(page.getByRole("heading", { name: "AI 공동개발 시작", exact: true })).toBeVisible();
  await expect(page.locator(".development-start")).toContainText("AI 실행은 아직 연결되지 않았습니다");
  await page.reload();
  await expect(page.locator(".development-source")).toContainText("시작 브랜치: develop");
  await goTo(page, "작업 보드");
  await page.goBack();
  await expect(page.getByRole("heading", { name: "AI 공동개발 시작", exact: true })).toBeVisible();
  await page.locator('.development-start [data-go="제안·검수"]').first().click();
  await expect(page).toHaveURL(/view=feedback/);
});
