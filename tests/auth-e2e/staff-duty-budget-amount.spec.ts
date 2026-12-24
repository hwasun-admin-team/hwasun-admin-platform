import { expect, test } from "@playwright/test";
import { seoulToday } from "../../src/directory-presentation";
import { applySetting } from "./staff-duty-editor-helper";
import { openCalendarRecord, openCalendarTools, scenario, seedCase } from "./staff-workflow-fixture";

test("a saved duty's budget amount keeps the caret, validates pasted won and reads the amount above the field", async ({ page, context }) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  const record = { ...seedCase(false), dueOn: seoulToday() };
  await scenario(page, "staff", [record]);
  const detail = await openCalendarRecord(page, record.title);
  await openCalendarTools(detail);
  await detail.getByRole("button", { name: "지출·예산 변경", exact: true }).click();
  const form = page.getByRole("dialog", { name: "업무 수정", exact: true });
  await form.getByLabel("지출 여부").selectOption("true");
  const amount = form.getByRole("textbox", { name: "금액(원, 선택)", exact: true });
  const cursor = (position: number) => amount.evaluate((el: HTMLInputElement, n) => el.setSelectionRange(n, n), position);
  const paste = async (text: string) => {
    await page.evaluate(text => navigator.clipboard.writeText(text), text);
    await amount.press("ControlOrMeta+a");
    await amount.press("ControlOrMeta+v");
  };
  await expect(amount).toHaveValue("");
  await amount.pressSequentially("9450000");
  await expect(amount).toHaveValue("9,450,000");
  await expect(amount).toHaveAccessibleDescription("금구백사십오만원");
  const hint = await form.getByText("금구백사십오만원", { exact: true }).boundingBox();
  expect(hint!.y + hint!.height).toBeLessThanOrEqual((await amount.boundingBox())!.y);
  await cursor(2);
  await amount.press("Backspace");
  await expect(amount).toHaveValue("450,000");
  await cursor(3);
  await amount.press("Delete");
  await expect(amount).toHaveValue("45,000");
  await cursor(2);
  await amount.press("9");
  await expect(amount).toHaveValue("459,000");
  expect(await amount.evaluate((el: HTMLInputElement) => el.selectionStart)).toBe(3);
  await paste("9,007,199,254,740,991");
  await expect(amount).toHaveAccessibleDescription("금구천칠조천구백구십이억오천사백칠십사만구백구십일원");
  await paste("9,007,199,254,740,992");
  await expect(amount).toHaveAttribute("aria-invalid", "true");
  await applySetting(form);
  await expect(amount).toBeFocused();
  for (const bad of ["1,50", "945원", "-5", "1.20"]) {
    await paste(bad);
    await expect(amount).toHaveValue(bad);
    await expect(amount).toHaveAttribute("aria-invalid", "true");
  }
  await paste("0");
  await expect(amount).toHaveAccessibleDescription("금영원");
  await amount.fill("");
  await expect(amount).toHaveAccessibleDescription("");
  await applySetting(form);
  await expect(form.getByRole("button", { name: "지출·예산", exact: true })).not.toContainText("0원");
});
