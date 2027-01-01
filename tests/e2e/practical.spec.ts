import { expect, test } from "@playwright/test";
import { goTo, openWorkspacePicker } from "../ui-navigation";

const areas = [
  ["budget", "예산 업무실", "예산·회계"],
  ["education", "교육 업무실", "교육운영"],
  ["instructors", "강사 업무실", "강사·지급"],
  ["meals", "급간식 업무실", "급간식"],
  ["approvals", "결재 업무실", "내부행정"],
  ["inventory", "물품 업무실", "물품·구매"],
  ["evaluation", "평가 업무실", "평가·성과"],
  ["development", "개발 업무실", "공동개발·서식"],
];
test("all practical areas expose scoped capabilities, timeline panels, active context and responsive layout", async ({
  page,
}) => {
  await page.goto("/");
  for (const [route, home, name] of areas) {
    await goTo(page, home);
    await expect(page).toHaveURL(new RegExp(`view=${route}`));
    await expect(
      page.getByRole("heading", { name, exact: true }),
    ).toBeVisible();
    await expect(page.locator(".workflow-track [role=tab]")).toHaveCount(5);
    await expect(
      page.locator(".workflow-track [aria-selected=true]"),
    ).toHaveCount(1);
    await expect(page.locator(".area-tabs [aria-current=page]")).toHaveText(
      "업무 흐름",
    );
    await expect(page.locator(".workflow-banner")).toContainText(
      "실제 완료 상태 아님",
    );
    await expect(page.locator(".pending-capabilities")).toContainText("미구현");
    await expect(page.locator(".pending-capabilities button")).toHaveCount(0);
    if (await page.locator("#admin-menu-toggle").isVisible())
      await expect(page.locator("#admin-sidebar #workspace-route")).toHaveValue(home);
    else
      await expect(
        page.locator(`.practical-nav > [data-go="${home}"]`),
      ).toHaveAttribute("aria-current", "page");
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
    ).toBe(true);
  }
});
test("workflow keyboard tabs change actual panel and survive refresh, direct URL and history", async ({
  page,
}) => {
  await page.goto("/?view=education#step-education-2");
  const tabs = page.locator(".workflow-track [role=tab]");
  await expect(tabs.nth(1)).toHaveAttribute("aria-selected", "true");
  await expect(page.getByRole("tabpanel")).toContainText("보관함에서 선택");
  await tabs.nth(1).focus();
  await page.keyboard.press("ArrowRight");
  await expect(tabs.nth(2)).toBeFocused();
  await expect(tabs.nth(2)).toHaveAttribute("aria-selected", "true");
  await expect(page.getByRole("tabpanel")).toContainText("문서 안에서 편집");
  await expect(page.getByRole("tabpanel")).toHaveAttribute(
    "aria-labelledby",
    "step-tab-education-3",
  );
  await page.locator(".skip").focus();
  await page.keyboard.press("Enter");
  await expect(page.locator("#main")).toBeFocused();
  await expect(page).toHaveURL(/#step-education-3$/);
  await page.reload();
  await expect(tabs.nth(2)).toHaveAttribute("aria-selected", "true");
  await page.goBack();
  await expect(tabs.nth(1)).toHaveAttribute("aria-selected", "true");
  await page.goForward();
  await expect(tabs.nth(2)).toHaveAttribute("aria-selected", "true");
  await tabs.nth(2).focus();
  await page.keyboard.press("End");
  await expect(tabs.nth(4)).toBeFocused();
  await page.reload();
  await expect(tabs.nth(4)).toHaveAttribute("aria-selected", "true");
  const bounds = await tabs.nth(4).evaluate(el => ({tab:el.getBoundingClientRect().right,strip:el.parentElement!.getBoundingClientRect().right}));
  expect(bounds.tab).toBeLessThanOrEqual(bounds.strip + 1);
  await tabs.nth(4).focus();
  await page.keyboard.press("Home");
  await expect(tabs.nth(0)).toBeFocused();
  expect(
    await tabs
      .nth(0)
      .evaluate(
        (el) =>
          getComputedStyle(el.querySelector("strong")!).textDecorationLine,
      ),
  ).toContain("underline");
});
test("legacy topics retain source-document links and travel exposes its disconnected form and protected settings", async ({
  page,
}) => {
  for (const [view, title, text] of [
    ["enrollment", "교육생·배정", "중도변경"],
    ["documents", "결재·공문", "재상신"],
  ]) {
    await page.goto(`/?view=${view}`);
    await expect(
      page.getByRole("heading", { name: title, exact: true, level: 1 }),
    ).toBeVisible();
    await expect(page.locator(".workflow-heading")).toContainText(text);
    await expect(page.locator(".area-tabs [aria-current=page]")).toHaveText(
      title,
    );
  }
  await page.locator("[data-workflow-start=templates]").click();
  await expect(page).toHaveURL(/view=foundation#start-templates/);
  await expect(page.locator("#start-templates")).toHaveAttribute("open", "");
  await expect(page.locator("#start-templates > summary")).toBeFocused();
  await expect(page.locator("[data-start-source=templates]")).toContainText(
    "상태:",
  );
  await page.goBack();
  await expect(
    page.getByRole("heading", { name: "결재·공문", exact: true }),
  ).toBeVisible();
  await page.goto("/?view=travel");
  const travel = page.getByRole("region", { name: "연차·출장 업무", exact: true });
  await expect(travel.getByRole("heading", { name: "출장 관리", exact: true, level: 1 })).toBeVisible();
  await expect(travel.getByRole("status").first()).toContainText(
    "DB 미연결 상태이며 신청·결재를 전송하지 않습니다.",
  );
  await expect(travel.getByRole("textbox", { name: "출장내용", exact: true })).toBeVisible();
  await expect(travel.getByRole("textbox", { name: "출장 시작 일시", exact: true })).toBeVisible();
  const employee = travel.getByRole("combobox", { name: "성명", exact: true });
  await expect(employee).toBeDisabled();
  await expect(employee.locator("option")).toHaveText(["로그인 후 선택"]);
  await expect(travel.getByLabel("출장 첨부 PDF 등록", { exact: true })).toBeVisible();
  await expect(travel.getByRole("button", { name: "결재 올리기", exact: true })).toBeDisabled();
  await expect(travel.getByRole("tab")).toHaveText(["신청서", "결재요청", "출장 관리대장", "여비 신청"]);
  await expect(travel.getByRole("button", { name: "출장 인사정보 관리", exact: true })).toHaveCount(0);
  await travel.getByRole("tab", { name: "출장 관리대장", exact: true }).click();
  await expect(travel).toContainText("행정 담당자의 권한을 확인한 뒤 전체 출장 내역을 관리할 수 있습니다.");
  await expect(travel.getByRole("table")).toHaveCount(0);
  await travel.getByRole("button", { name: "내 결재요청 보기", exact: true }).click();
  await expect(travel.getByRole("tab", { name: "결재요청", exact: true })).toHaveAttribute("aria-selected", "true");
  await expect(travel.getByRole("cell", { name: "제출한 출장 신청서가 없습니다.", exact: true })).toBeVisible();
  await expect(travel.getByRole("button", { name: "인사·행정 담당 초기화", exact: true })).toHaveCount(0);
  await expect(travel.locator("form")).toHaveCount(0);
});
test("director home separates unconnected business totals from working development and document tools", async ({
  page,
}) => {
  await page.goto("/");
  await expect(page.locator('.admin-dashboard')).toHaveAttribute("data-business-role", "director");
  await expect(page.getByRole("heading", { name: "오늘의 기관 운영", exact: true })).toBeVisible();
  await expect(page.locator(".admin-attendance-counts strong")).toHaveText(["조회 대기", "조회 대기"]);
  await expect(page.locator("[data-director-leave] [data-leave-value]")).toHaveText(["—", "—", "—"]);
  const summary = page.locator(".admin-director-summary");
  await expect(summary.locator(":scope > section > header h2")).toHaveText(["사업별 예산 현황", "개인 연차 현황"]);
  await expect(page.locator(".admin-data-caption")).toHaveCount(0);
  // A demo director label is not a verified current-institution staff membership.
  await expect(page.getByRole("link", { name: /오늘의 업무 체크리스트/ })).toHaveCount(0);
  await goTo(page, "AI 공동개발 시작");
  await expect(
    page.getByRole("heading", { name: "AI 공동개발 시작", exact: true }),
  ).toBeVisible();
  await goTo(page, "결재 업무실");
  await page.locator('.workflow-actions [data-go="전자결재 체험"]').click();
  await expect(page.locator(".approval-demo")).toBeVisible();
  await expect(page.locator(".area-tabs [aria-current=page]")).toHaveText(
    "전자결재 체험",
  );
});

test("mobile pending destination is cleared by document links, page links and history", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/?view=education");
  const menu = page.locator("#workspace-route");
  const pendingBudget = async () => {
    await openWorkspacePicker(page);
    await menu.selectOption("예산 업무실");
    await page.locator("#admin-menu-toggle").click();
    await expect(menu).toBeHidden();
    await expect(menu).toHaveValue("예산 업무실");
  };
  await pendingBudget();
  await page.locator("[data-workflow-start=templates]").click();
  await expect(page).toHaveURL(/view=foundation#start-templates/);
  await expect(menu).toHaveValue("사업 설계 · start.md");
  await expect(page.locator("#start-templates > summary")).toBeFocused();
  await pendingBudget();
  await page.goBack();
  await expect(page).toHaveURL(/view=education/);
  await expect(menu).toHaveValue("교육 업무실");
  // Reopening the mobile menu would push an overlay entry and discard Forward.
  await page.goForward();
  await expect(page).toHaveURL(/view=foundation#start-templates/);
  await expect(menu).toHaveValue("사업 설계 · start.md");
  await pendingBudget();
  await page.locator(".brand").click();
  await expect(menu).toHaveValue("안내");
  await pendingBudget();
  await page.locator('.admin-dashboard [data-go="시간표"]').first().click();
  await expect(menu).toHaveValue("시간표");
  await pendingBudget();
  await page.getByRole('button', { name: '전체 메뉴 열기' }).click();
  await page.getByRole('group', { name: '교육운영 하위 메뉴' }).getByRole('button', { name: '학기 준비' }).click();
  await expect(menu).toHaveValue("교육과정");
  await pendingBudget();
  await page.getByRole('button', { name: '전체 메뉴 열기' }).click();
  await page.getByRole('group', { name: '교육운영 하위 메뉴' }).getByRole('button', { name: '수업 운영' }).click();
  await page.locator('.admin-tabs [data-go="교육일지 작업실"]').click();
  await expect(menu).toHaveValue("교육일지 작업실");
});

test("role previews and preserved education and budget guides keep implementation boundaries explicit", async ({ page }) => {
  await page.goto("/");
  await expect(page.locator(".admin-role-tabs button")).toHaveCount(3);
  await page.locator('.admin-role-tabs [data-go="직원 대시보드"]').click();
  await expect(page.getByRole("heading", { name: "오늘의 교육 업무", exact: true })).toBeVisible();
  await expect(page.locator(".admin-view-options")).toContainText("계정 권한은 바뀌지 않습니다");
  await goTo(page, "교육 업무실");
  await expect(page).toHaveURL(/view=education/);
  await expect(page.locator(".capability-state")).toContainText("실무 데이터 미연결");
  await page.goBack();
  await expect(page.getByRole("heading", { name: "오늘의 교육 업무", exact: true })).toBeVisible();
  await goTo(page, "예산 업무실");
  await expect(page).toHaveURL(/view=budget/);
  await expect(page.locator(".pending-capabilities")).toContainText("미구현");
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});
