import { expect, test } from "@playwright/test";
import { loginAccessActor } from "../account-access-route-fixture";
import { workflowFixture } from "../workflow-fixture";
import { goTo } from "../ui-navigation";

test("활동 시간을 한 번에 대조하고 겹치는 행을 바로 고친다. 코드와 날짜는 출력하지 않는다", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 640 });
  const fixture = await workflowFixture(page);
  const transferred: string[] = [];
  page.on("request", request => {
    if ((request.url() + request.postData()).includes("GH-2731")) transferred.push(request.method());
  });
  await loginAccessActor(page, "operator");
  await goTo(page, "자원봉사");
  const card = page.locator(".time-review");
  await card.locator("summary").press("Enter");
  const area = card.getByRole("textbox");
  const status = card.getByRole("status");
  const preview = card.getByRole("button", { name: "대조표 미리보기" });
  const rows = [
    "GH-2731\t2025-04-30\t확인\t09:00\t11:00\t15",
    "GH-2731\t2025-04-30\t확인\t10:59\t12:00\t0",
    "GH-2731\t2025-04-30\t예정\t10:00\t14:00\t0",
    "GH-2731\t2025-04-29\t확인\t09:00\t10:00\t0",
  ];
  await area.focus();
  await page.keyboard.insertText(rows.join("\n"));
  await expect(status).toContainText("1줄 60분 · 2줄 보류 · 1줄 제외");
  await card.getByRole("button", { name: /^2번째 줄.*겹칩니다/ }).press("Enter");
  await expect(area).toBeFocused();
  rows[1] = rows[1].replace("10:59", "11:00");
  await page.keyboard.insertText(rows[1]);
  await expect(area).toHaveValue(rows.join("\n"));
  await expect(status).toContainText("3줄 225분 · 0줄 보류 · 1줄 제외");
  await preview.press("Enter");
  const dialog = page.getByRole("dialog", { name: "대조표 미리보기" });
  const sheet = dialog.frameLocator("iframe");
  await expect(sheet.locator("footer")).toContainText("3줄 225분 · 0줄 보류 · 1줄 제외");
  await expect(sheet.locator("body")).not.toContainText(/GH-2731|2025-04|09:00/);
  await expect(sheet.locator("a,input,textarea,button,script,img,form")).toHaveCount(0);
  await expect(sheet.locator("tbody tr")).toHaveCount(4);
  await page.keyboard.press("Escape");
  await expect(preview).toBeFocused();
  await area.fill(["", rows[0], "\t\t\t\t\t", rows[1].replace("11:00", "10:59")].join("\n"));
  await expect(status).toContainText("2줄 보류");
  await card.getByRole("button", { name: /^4번째 줄.*2번째 줄/ }).click();
  await expect(area).toBeFocused();
  await page.keyboard.insertText(rows[1]);
  await expect(area).toHaveValue(["", rows[0], "\t\t\t\t\t", rows[1]].join("\n"));
  await expect(status).toContainText("합산 2줄 165분");
  await area.fill(rows[0].slice(0, -2));
  await expect(status).toContainText("합산할 시간 없음");
  await expect(preview).toBeHidden();
  await card.getByRole("button", { name: "입력 지우기" }).click();
  await expect(area).toBeFocused();
  await expect(area).toHaveValue("");
  await card.getByRole("button", { name: "예시로 보기" }).click();
  await expect(status).toContainText("예시");
  await expect(status).toBeFocused();
  await goTo(page, "시설·안전");
  await expect(card).toHaveCount(0);
  await page.goBack();
  await card.locator("summary").press("Enter");
  await expect(area).toHaveValue("");
  await expect(status).toHaveText("");
  expect([fixture.mutations, fixture.files, fixture.policy.commands, transferred]).toEqual([[], [], [], []]);
});
