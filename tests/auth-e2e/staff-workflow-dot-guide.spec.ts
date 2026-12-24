import { test, expect } from "@playwright/test";
import { seoulToday } from "../../src/directory-presentation";
import { scenario, seedCase, openCalendarRecord } from "./staff-workflow-fixture";

for (const width of [320, 1149]) {
  test("점 업무 사용법에서 선택 기준을 확인하고 원래 초안으로 돌아간다 · " + width, async ({ page }, info) => {
    await page.setViewportSize({ width, height: 909 });
    const prior = seedCase(true);
    prior.title = "지난달 강사비 지급";
    prior.steps[0].subtasks = [{ key: "signature", title: "강사 서명 확인", important: false, done: true }];
    const work = seedCase(false);
    work.dueOn = seoulToday();
    const { commands } = await scenario(page, "staff", [work, prior]);
    await page.route("**/rest/v1/rpc/portal_staff_workflow_map_v2", route => route.fulfill({ json: {
      cases: [work, prior].map(row => ({
        ...row, startOn: null, section: "공통 업무", expenditure: false, archiveClass: null,
        completedAt: null, purchaseLinked: false, recurring: false, canEdit: true, materialCount: 0, rollupMaterialCount: 0,
        stages: row.steps.map((step, i) => ({
          ...step, position: i + 1, materialCount: 0, dots: (step.subtasks ?? []).map(dot => ({ ...dot, materialCount: 0 })),
        })),
      })), links: [],
    } }));
    const drawer = await openCalendarRecord(page, work.title);
    const stage = drawer.locator('[data-workflow-step="' + work.steps[0].key + '"]');
    await stage.getByRole("button", { name: /점 업무 추가$/ }).click();
    const form = stage.locator("form.workflow-timeline-editor");
    const trigger = form.getByRole("button", { name: "점 업무 사용법", exact: true });
    const guide = form.getByRole("region", { name: "점 업무 선택 가이드" });
    const title = form.getByRole("textbox", { name: "점 업무명", exact: true });
    await expect(title).toBeFocused();
    await title.fill("새 서식 검토");
    await trigger.press("Enter");
    await expect(trigger).toHaveAttribute("aria-expanded", "true");
    await expect(guide).toBeVisible();
    await expect(guide.locator("dt")).toHaveText(["직접 입력", "기존 업무 복사", "원본 연결"]);
    await expect(guide.locator("dd")).toContainText(["점 업무명", "미완료", "완료 여부"]);
    await expect(guide).not.toContainText("강사 서명");
    await expect(guide).toContainText("알림");
    expect(await form.evaluate(el => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
    await form.screenshot({ path: info.outputPath("guide-" + width + ".png") });
    await trigger.press("Tab");
    const dismiss = guide.getByRole("button", { name: "사용법 닫기" });
    await expect(dismiss).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(guide).toBeHidden();
    await expect(trigger).toBeFocused();
    await expect(title).toHaveValue("새 서식 검토");
    await title.clear();
    await form.getByRole("button", { name: "기존 업무 복사", exact: true }).click();
    const finder = page.getByRole("dialog", { name: "복사할 점 업무 찾기" });
    await finder.getByRole("button", { name: /강사 서명 확인/ }).click();
    await expect(title).toHaveValue("강사 서명 확인");
    await title.fill("이번 달 서명 확인");
    const grouped = form.getByRole("switch", { name: /같은 업무로 묶기/ });
    await grouped.uncheck();
    await trigger.click();
    await dismiss.click();
    await expect(trigger).toBeFocused();
    await expect(grouped).not.toBeChecked();
    await expect(title).toHaveValue("이번 달 서명 확인");
    await expect(form.getByRole("button", { name: "수정해서 복사" })).toBeEnabled();
    await form.screenshot({ path: info.outputPath("copy-guide-" + width + ".png") });
    await trigger.click();
    const reselect = form.getByRole("button", { name: "다시 선택" });
    await reselect.click();
    await expect(finder).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(reselect).toBeFocused();
    await expect(trigger).toHaveAttribute("aria-expanded", "false");
    await expect(title).toHaveValue("이번 달 서명 확인");
    await expect(grouped).not.toBeChecked();
    expect(commands).toHaveLength(0);
  });
}
