import { expect, test } from "@playwright/test";
import { seoulToday } from "../../src/directory-presentation";
import { activeId, activeTitle, openCalendarRecord, scenario, seedCase, seedStep } from "./staff-workflow-fixture";

test("DOT editor keeps its native checks, palette and expense choices usable on narrow and wide screens", async ({ page }) => {
  const work = seedCase(false);
  work.dueOn = seoulToday();
  const { cases, commands } = await scenario(page, "staff", [work]);
  const drawer = await openCalendarRecord(page, activeTitle);
  const stage = drawer.locator('[data-workflow-step="' + seedStep.key + '"]');
  await stage.getByRole("button", { name: /점 업무 추가$/ }).click();
  const form = stage.locator("form.workflow-timeline-editor");
  const title = form.getByRole("textbox", { name: "점 업무명", exact: true });
  const important = form.getByRole("checkbox", { name: "중요 업무", exact: true });
  const save = form.getByRole("button", { name: "점 업무 저장", exact: true });
  const custom = form.getByLabel("점 업무 표시 색상", { exact: true });
  const blue = form.getByRole("button", { name: "파랑 색상", exact: true });
  await expect(title).toBeFocused();
  await expect(save).toBeDisabled();
  for (const width of [1149, 360, 320]) {
    await page.setViewportSize({ width, height: 909 });
    await expect(important).toBeVisible();
    await expect(important.locator("..")).toHaveCSS("flex-direction", "row");
    const size = await important.boundingBox();
    expect(size!.width).toBeLessThanOrEqual(20);
    expect(size!.height).toBeLessThanOrEqual(20);
    expect(await form.evaluate(el => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
  }
  await title.fill("교육 물품 구입 서류 확인");
  await title.press("Enter");
  await expect(form).toBeVisible();
  await page.emulateMedia({ forcedColors: "active" });
  await blue.press("Space");
  await expect(blue).toBeFocused();
  await expect(blue).toHaveAttribute("aria-pressed", "true");
  await expect(blue.locator("svg")).toBeVisible();
  await expect(custom).toHaveValue("#3f67ab");
  await blue.press("Tab");
  await expect(custom).toBeFocused();
  await expect(custom.locator("..")).toHaveCSS("outline-style", "solid");
  await custom.fill("#663399");
  await expect(blue).toHaveAttribute("aria-pressed", "false");
  await expect(form.getByText("#663399", { exact: true })).toBeVisible();
  await important.press("Space");
  await expect(important).toBeFocused();
  await expect(important).toBeChecked();
  await page.emulateMedia({ forcedColors: "none" });
  await form.getByText("점 업무 지출", { exact: true }).click();
  await form.getByLabel("지출 여부").selectOption("expense");
  await expect(save).toBeDisabled();
  await form.getByLabel("예산 출처").selectOption("교육청");
  await form.getByLabel("결제 방식").selectOption("카드");
  await form.getByLabel("준비할 자료", { exact: true }).fill("물품명세서");
  await form.getByText("점 업무 지출", { exact: true }).click();
  await expect(form.getByText("교육청 · 카드", { exact: true })).toBeVisible();
  expect(await form.evaluate(el => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
  expect(commands).toHaveLength(0);
  await save.press("Enter");
  await expect(form).toHaveCount(0);
  expect(cases.get(activeId)!.steps[0].subtasks).toMatchObject([{
    title: "교육 물품 구입 서류 확인", important: true, color: "#663399", evidenceHint: "물품명세서",
    expense: { budgetSource: "교육청", paymentMethod: "카드" },
  }]);
  await stage.getByRole("button", { name: /점 업무 더보기 · 교육 물품/ }).click();
  await page.getByRole("menuitem", { name: /점 업무 수정 · 교육 물품/ }).click();
  await expect(save).toBeDisabled();
  const done = form.getByRole("checkbox", { name: "완료", exact: true });
  await done.press("Space");
  await expect(done).toBeChecked();
  await expect(save).toBeEnabled();
  await form.getByRole("button", { name: "취소", exact: true }).click();
  expect(commands).toHaveLength(1);
  expect(cases.get(activeId)!.steps[0].subtasks![0].done).toBe(false);
});
