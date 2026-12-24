import { expect, test } from "@playwright/test";
import { editorSection as labels } from "./staff-duty-editor-helper";
import { activeId, scenario } from "./staff-workflow-fixture";

for (const [width, shape, fourth, title] of [
  [1149, "띠 업무", labels.stages, "현장 체험학습 운영"],
  [320, "점 업무", labels.parent, "버스 예약 확인하기"],
] as const) {
  test(`새 업무 · ${shape}는 제목만 입력해도 저장된다`, async ({ page }) => {
    await page.setViewportSize({ width, height: 810 });
    await scenario(page, width === 320 ? "staff" : "operator", []);
    const writes: unknown[] = [];
    await page.route("**/rest/v1/rpc/portal_staff_duty_command_v1", route => {
      writes.push(route.request().postDataJSON().p_command);
      return route.fulfill({ json: { id: activeId, revision: 1 } });
    });
    await page.getByRole("button", { name: "이 날짜에 업무 등록", exact: true }).click();
    const editor = page.getByRole("dialog", { name: "새 업무", exact: true });
    await expect(editor.getByText("업무명 필수 · 나머지 선택", { exact: true })).toBeVisible();
    await editor.getByRole("button", { name: shape, exact: true }).click();
    const save = editor.getByRole("button", { name: "저장", exact: true });
    await expect(save).toBeDisabled();
    await editor.getByRole("textbox", { name: "업무 명", exact: true }).fill(title);
    await save.click();
    await expect(editor).toHaveCount(0);
    expect(writes).toEqual([expect.objectContaining({ op: "create", title, visibility: "private",
      calendar: expect.objectContaining({ importance: shape === "띠 업무" ? "high" : "low" }),
    })]);
    expect(writes[0]).not.toHaveProperty("metadata");
  });

  test(`새 업무 등록 순서 · ${shape} 안내와 단계 이동은 저장 전 초안을 보존한다 (${width}px)`, async ({ page }, info) => {
    await page.setViewportSize({ width, height: 909 });
    const { commands } = await scenario(page, width === 320 ? "staff" : "operator", []);
    const writes: unknown[] = [];
    await page.route("**/rest/v1/rpc/portal_staff_duty_command_v1", route => {
      writes.push(route.request().postDataJSON().p_command);
      return route.fulfill({ json: { id: activeId, revision: 1 } });
    });
    await page.getByRole("button", { name: "이 날짜에 업무 등록", exact: true }).click();
    const editor = page.getByRole("dialog", { name: "새 업무", exact: true });
    const nav = editor.getByRole("navigation", { name: "새 업무 등록 순서" });
    const button = (name: string) => editor.getByRole("button", { name, exact: true });
    const name = editor.getByRole("textbox", { name: "업무 명", exact: true });
    const steps = ["기본", labels.classification, labels.schedule, fourth, labels.people, labels.budget, labels.notes];
    const step = (n: number) => nav.getByRole("button", { name: n + "단계 " + (n === 4 ? "구성 · " : "") + steps[n - 1], exact: true });
    const current = (n: number) => expect(step(n)).toHaveAttribute("aria-current", "step");
    const snapshot = (file: string) => page.screenshot({ path: info.outputPath(file), animations: "disabled" });

    await button(shape).click();
    await name.fill(title);
    await current(1);
    await expect(nav.getByRole("button")).toHaveCount(7);
    await page.evaluate(() => document.fonts.ready);
    expect(await nav.evaluate(el => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
    expect(await nav.getByRole("button").evaluateAll(buttons => Math.min(...buttons.map(button => button.clientWidth)))).toBeGreaterThanOrEqual(40);
    await snapshot("registration-steps.png");

    for (let n = 2; n <= 7; n++) {
      if (n !== 3) await step(n).click();
      await current(n);
      const help = steps[n - 1] + " 사용법";
      const guide = editor.getByRole("region", { name: help, exact: true });
      await button(help).press("Enter");
      await expect(guide).toBeVisible();
      const examples = guide.locator("button[aria-pressed]");
      await expect(examples).toHaveCount(2);
      if (n === 6) {
        await guide.getByRole("button", { name: "대절료 지급" }).click();
        await expect(guide).toContainText("지출 예정 금액");
        await expect(guide).toContainText("비워 두고");
      }
      await examples.nth(1).press("Enter");
      await expect(examples.nth(1)).toHaveAttribute("aria-pressed", "true");
      expect(await guide.evaluate(el => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
      if (n === 4) await snapshot("registration-connection.png");
      await examples.nth(1).press("Escape");
      await expect(guide).toBeHidden();
      await current(n);
      if (n === 2) await button("건너뛰기").click();
    }

    const memo = editor.getByRole("textbox", { name: "업무 메모" });
    await expect(memo).toHaveValue("");
    await memo.fill("오전 9시 정문 출발");
    await step(6).click();
    const expense = editor.getByRole("radio", { name: "지출 있음" });
    const amount = editor.getByRole("textbox", { name: "지출 예정 금액(원, 선택)", exact: true });
    await expect(expense).not.toBeChecked();
    await expect(amount).toHaveCount(0);
    await expense.check();
    await expect(amount).toHaveValue("");
    await amount.fill("9007199254740992");
    await button("적용 후 다음").click();
    await current(6);
    await expect(amount).toHaveAttribute("aria-invalid", "true");
    await expect(amount).toBeFocused();
    await amount.fill("350000");
    await expect(amount).toHaveValue("350,000");
    await expect(amount).toHaveAccessibleDescription("금삼십오만원");
    expect(await editor.evaluate(el => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
    await button("적용 후 다음").click();
    await current(7);
    await expect(memo).toHaveValue("오전 9시 정문 출발");
    await memo.fill("취소할 임시 메모");
    await button("취소").click();
    await current(1);
    await expect(name).toHaveValue(title);
    await expect(button(labels.budget)).toContainText("지출 있음 · 350,000원");
    await step(6).click();
    await expect(expense).toBeChecked();
    await expect(amount).toHaveValue("350,000");
    await editor.getByRole("radio", { name: "지출 없음" }).check();
    await expect(amount).toHaveCount(0);
    await expense.check();
    await expect(amount).toHaveValue("");
    await button("취소").click();
    await step(6).click();
    await expect(amount).toHaveValue("350,000");
    await step(7).click();
    await expect(memo).toHaveValue("오전 9시 정문 출발");
    await button("초안 적용").click();
    await current(1);
    await expect(button(shape)).toHaveAttribute("aria-pressed", "true");
    expect(commands).toEqual([]);
    expect(writes).toEqual([]);
    await button("저장").click();
    await expect(editor).toHaveCount(0);
    expect(writes).toEqual([expect.objectContaining({ title, metadata: {
      leadTeam: null, expenditure: true, budgetSource: null, paymentMethod: null, amount: 350000, memo: "오전 9시 정문 출발",
    } })]);
  });
}

test("잘못된 시간은 먼저 고치고 단계 이동은 마지막 저장까지 초안으로만 남긴다", async ({page}, info) => {
  await page.setViewportSize({ width: 390, height: 640 });
  await page.emulateMedia({ reducedMotion: "reduce" });
  await scenario(page, "staff", []);
  const writes: unknown[] = [];
  await page.route("**/rest/v1/rpc/portal_staff_duty_command_v1", async route => {
    writes.push(route.request().postDataJSON().p_command);
    await route.fulfill({json: { id: activeId, revision: 1 }});
  });
  await page.getByRole("button", { name: "이 날짜에 업무 등록", exact: true }).click();
  const editor = page.getByRole("dialog", { name: "새 업무", exact: true });
  const button = (name: string) => editor.getByRole("button", { name, exact: true });
  await button("점 업무").click();
  await button("업무 유형 사용법").click();
  await button("버스 예약 확인하기 입력").click();
  await button("3단계 일정·반복").click();
  const time = editor.getByRole("textbox", { name: "시작 시간" });
  await time.fill("2599");
  await button("7단계 메모·첨부").click();
  await expect(editor.getByRole("alert").filter({ hasText: "시작 시간" })).toBeFocused();
  await expect(time).toHaveValue("2599");
  await time.fill("1000");
  await button("일정·반복 사용법").click();
  expect(await editor.locator(".duty-setting-guide").evaluate(el => el.getAnimations({ subtree: true }).length)).toBe(0);
  await page.screenshot({ path: info.outputPath("registration-schedule.png") });
  await button("5단계 담당·협조·공유").click();
  await button("건너뛰기").click();
  await expect(button("6단계 지출·예산")).toHaveAttribute("aria-current", "step");
  await editor.getByRole("radio", {name: "지출 있음"}).check();
  await editor.getByRole("textbox", {name: "지출 예정 금액(원, 선택)"}).fill("50000");
  await editor.getByRole("radio", {name: "지출 없음"}).check();
  await button("적용 후 다음").click();
  await editor.getByRole("textbox", {name: "업무 메모"}).fill("정문 출발");
  await button("1단계 기본").click();
  expect(writes).toEqual([]);
  await button("저장").click();
  await expect(editor).toHaveCount(0);
  expect(writes).toEqual([expect.objectContaining({
    title: "버스 예약 확인하기", calendar: expect.objectContaining({ startTime: "10:00" }),
    metadata: expect.objectContaining({ expenditure: false, amount: null, memo: "정문 출발" }),
  })]);
});
