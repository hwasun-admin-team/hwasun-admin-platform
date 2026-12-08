import { expect, test, type Locator, type Page } from "@playwright/test";
import { seoulToday } from "../../src/directory-presentation";
import { activeId, activeTitle, expandCalendarStage, openCalendarRecord, scenario, seedCase } from "./staff-workflow-fixture";
import { enterSetting } from "./staff-duty-editor-helper";

async function backdrop(page: Page, drawer: Locator) {
  const box = await drawer.boundingBox();
  expect(box?.x).toBeGreaterThan(10);
  await page.mouse.click(box!.x - 6, box!.y + 45);
}

test("registration keeps clean backdrop inert, preserves changed fields, and saves only on explicit choice", async ({ page }) => {
  await scenario(page, "staff", []);
  const writes: string[] = [];
  await page.route("**/rest/v1/rpc/portal_staff_duty_command_v1", async route => {
    const command = route.request().postDataJSON().p_command;
    writes.push(command.title);
    await route.fulfill({ json: { id: activeId, revision: 1 } });
  });
  await page.getByRole("button", { name: "이 날짜에 업무 등록", exact: true }).click();
  const drawer = page.getByRole("dialog", { name: "새 업무", exact: true });
  const confirm = drawer.getByRole("alertdialog", { name: "작성 중인 변경" });
  await backdrop(page, drawer);
  await expect(drawer).toBeVisible();
  await expect(confirm).toHaveCount(0);
  const name = drawer.getByRole("textbox", { name: "업무 명" });
  await name.fill("합성 요청 초안");
  let allowPolicy!: () => void;
  const gate = new Promise<void>(resolve => { allowPolicy = resolve; });
  await page.route("**/rest/v1/rpc/portal_role_page_read_v5", async route => { await gate; await route.fallback(); }, {times: 1});
  const readPolicy = page.waitForRequest("**/rest/v1/rpc/portal_role_page_read_v5");
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  await readPolicy;
  await expect(page.locator(".shared-duty-calendar-drawer.workflow-permission-check")).toHaveAttribute("inert", "");
  allowPolicy();
  await expect(name).toHaveValue("합성 요청 초안");
  const pageExitBlocked = await page.evaluate(() => !window.dispatchEvent(new Event("beforeunload", { cancelable: true })));
  expect(pageExitBlocked).toBe(true);
  await backdrop(page, drawer);
  await expect(confirm.getByRole("button", { name: "계속 작성" })).toBeFocused();
  await confirm.getByRole("button", { name: "계속 작성" }).click();
  await expect(name).toHaveValue("합성 요청 초안");
  await enterSetting(drawer, "notes");
  await drawer.getByLabel("업무 메모").fill("합성 메모");
  await backdrop(page, drawer);
  expect(writes).toEqual([]);
  await confirm.getByRole("button", { name: "저장하고 닫기" }).click();
  await expect(drawer).toHaveCount(0);
  expect(writes).toEqual(["합성 요청 초안"]);
});

test("editing a period from the detail drawer preserves the selection through failure and retries once", async ({ page }) => {
  const record = seedCase(false);
  record.dueOn = seoulToday();
  await scenario(page, "staff", [record]);
  const requests: unknown[] = [];
  await page.route("**/rest/v1/rpc/portal_staff_duty_command_v1", async route => {
    const body = route.request().postDataJSON();
    requests.push(body.p_request_id);
    expect(body.p_command.op).toBe("setSchedule");
    await route.fulfill(requests.length === 1 ? { status: 503, json: { message: "temporarily unavailable" } } :
      { json: { id: record.dutyId, revision: 2 } });
  });
  const drawer = await openCalendarRecord(page, activeTitle);
  await drawer.getByRole("button", { name: "일정 설정" }).click();
  const end = drawer.getByLabel("마감일", { exact: true });
  await end.fill("2040-05-07");
  await page.keyboard.press("Escape");
  const confirm = drawer.getByRole("alertdialog", { name: "작성 중인 변경" });
  await expect(confirm).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(confirm).toHaveCount(0);
  await expect(end).toHaveValue("2040-05-07");
  await backdrop(page, drawer);
  await confirm.getByRole("button", { name: "저장하고 닫기" }).click();
  const retry = drawer.getByRole("button", { name: "같은 요청 다시 보내기" });
  await expect(retry).toBeVisible();
  await expect(end).toHaveValue("2040-05-07");
  await retry.click();
  await expect(end).toHaveCount(0);
  expect(requests).toHaveLength(2);
  expect(requests[1]).toBe(requests[0]);
});

test("leaving a changed timeline DOT lets the author discard without writing", async ({ page }) => {
  const record = seedCase(false);
  record.dueOn = seoulToday();
  const { commands } = await scenario(page, "staff", [record]);
  const drawer = await openCalendarRecord(page, activeTitle);
  const stage = await expandCalendarStage(drawer, "prior-custom");
  await stage.getByRole("button", { name: /점 업무 추가/ }).click();
  const editor = stage.locator(".workflow-timeline-editor");
  await editor.locator('input[type="text"], input:not([type])').first().fill("합성 점 업무");
  await page.evaluate(() => {
    history.pushState(null, "", "?view=home");
    window.dispatchEvent(new PopStateEvent("popstate"));
  });
  await expect(page).toHaveURL(/view=common-staff-duties/);
  await drawer.getByRole("button", { name: "변경 버리기", exact: true }).click();
  await expect(drawer).toHaveCount(0);
  expect(commands).toHaveLength(0);
});
