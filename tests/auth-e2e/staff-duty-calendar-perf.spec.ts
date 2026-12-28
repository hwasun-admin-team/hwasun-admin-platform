import { expect, test, type Request } from "@playwright/test";
import { accessFixtureIds as ids } from "../account-access-route-fixture";
import { seoulToday } from "../../src/directory-presentation";
import { activeTitle, openCalendarRecord, scenario, seedCase, seedStep, staffName } from "./staff-workflow-fixture";

test("calendar RPC profile for entry, copy review, drawer and a single DOT", async ({ page }) => {
  await page.setViewportSize({ width: 1149, height: 909 });
  const task = seedCase(false);
  task.dueOn = seoulToday();
  task.steps = [
    {
      ...seedStep,
      key: "prepare",
      title: "준비",
      subtasks: [
        { key: "first", title: "계획표 확인", done: false, important: false },
        { key: "second", title: "결과 정리", done: false, important: false },
      ],
    },
    { ...seedStep, key: "last", title: "마무리" },
  ];
  const { commands } = await scenario(page, "staff", [task], {
    calendarOverrides: new Map([
      [
        task.id,
        {
          visibility: "private" as const,
          assignedByMe: true,
          assignedByName: staffName,
          assignedAt: task.dueOn + "T00:00:00Z",
          calendar: { startOn: null, recurring: false, importance: "high" as const, color: null },
        },
      ],
    ]),
  });
  const agenda = page
    .locator(".shared-duty-calendar-agenda")
    .getByRole("button", { name: "업무 상세 보기 · " + activeTitle, exact: true });
  await expect(agenda).toBeVisible();
  // Do not count the tail of the login fixture as part of the measured reload.
  await page.waitForLoadState("networkidle");
  // Register on top of the isolated fixture, never forward a command to a server.
  const delay = 120;
  let requests: string[] = [];
  const pending = new Set<Request>();
  let last = 0;
  const finish = (request: Request) => {
    if (pending.delete(request)) last = Date.now();
  };
  page.on("requestfinished", finish);
  page.on("requestfailed", finish);
  await page.route("**/rest/v1/rpc/**", async (route) => {
    const request = route.request();
    if (request.method() !== "OPTIONS") {
      pending.add(request);
      requests.push(new URL(request.url()).pathname.split("/").pop()!);
      await new Promise((resolve) => setTimeout(resolve, delay));
    }
    await route.fallback();
  });
  async function measure(name: string, act: () => Promise<void>) {
    requests = [];
    const start = Date.now();
    await act();
    const ready = Date.now() - start;
    // Include traffic after the visible update without charging the quiet window to the user.
    await expect
      .poll(() => !pending.size && Date.now() - Math.max(last, start + ready) >= 650, { intervals: [40, 80, 100] })
      .toBe(true);
    const byRpc: Record<string, number> = {};
    for (const req of requests) byRpc[req] = (byRpc[req] ?? 0) + 1;
    console.log(
      "CALENDAR_PROFILE",
      JSON.stringify({ name, delay, ready, network: Math.max(0, last - start), count: requests.length, byRpc }),
    );
    return byRpc;
  }
  const rail = page.getByRole("complementary", { name: "자주 쓰는 업무", exact: true });
  const item = rail.locator(".shared-calendar-quick-item").filter({ hasText: activeTitle });
  const copyDate = rail.getByRole("button", { name: /에 복사$/ });
  const entry = await measure("entry", async () => {
    await page.reload({ waitUntil: "domcontentloaded" });
    await expect(agenda).toBeVisible();
    await expect(item).toBeEnabled();
  });
  expect(entry.portal_staff_workflow_dot_plans_v1).toBe(1);
  expect(entry.portal_staff_workflow_help_v1).toBe(1);
  const review = page.getByRole("dialog", { name: "업무 등록 확인" });
  const preview = await measure("preview", async () => {
    await item.click();
    await copyDate.click();
    await expect(review).toContainText("점 업무 2개");
    await expect(review.getByRole("button", { name: "새 업무 바로 등록" })).toBeEnabled();
  });
  expect(preview.portal_staff_workflow_get_v1).toBe(1);
  expect(preview.portal_staff_workflow_file_list_v1).toBe(1);
  expect(preview.portal_staff_workflow_stage_references_v1).toBe(1);
  await page.keyboard.press("Escape");
  await expect(review).toHaveCount(0);
  await expect(item).toBeFocused();
  const drawer = page.getByRole("dialog", { name: activeTitle, exact: true });
  const card = drawer.locator(".duty-next-action");
  const next = card.locator("button.duty-next-primary");
  const detail = await measure("drawer", async () => {
    await openCalendarRecord(page, activeTitle);
    await expect(card).toContainText("계획표 확인");
    await expect(next).toBeEnabled();
  });
  expect(detail.portal_staff_workflow_stage_references_v1).toBe(1);
  expect(commands).toEqual([]);
  const saved = await measure("dot", async () => {
    await next.press("Enter");
    await expect(card).toContainText("결과 정리");
    await expect(next).toBeEnabled();
  });
  expect(saved.portal_staff_workflow_command_v1).toBe(1);
  expect(saved.portal_staff_workflow_get_v1).toBe(1);
  // The validated next revision already contains the updated primary case.
  expect(saved.portal_staff_duty_list_v1 ?? 0).toBe(0);
  expect(saved.portal_staff_workflow_list_v1 ?? 0).toBe(0);
  expect(saved.portal_staff_stage_memo_previews_v1 ?? 0).toBe(0);
  for (const rpc of [
    "portal_staff_workflow_file_list_v1", "portal_staff_workflow_stage_references_v1",
    "portal_staff_workflow_procedure_list_v1", "portal_staff_duty_memo_read_v1",
    "portal_institution_calendar_read_v1", "portal_staff_duty_defaults_get_v1",
  ]) expect(saved[rpc] ?? 0, rpc).toBe(0);
  expect(commands).toHaveLength(1);
  await expect(next).toBeFocused();
  await expect(drawer).toBeVisible();

  // Keep this distinct from the four measured actions. A focus burst and a
  // sibling window's change notice must not replace the unsaved copy plan.
  await page.keyboard.press("Escape");
  await expect(drawer).toHaveCount(0);
  if (await item.getAttribute("aria-expanded") === "false") await item.click();
  await copyDate.click();
  await expect(review.locator(".copy-material-summary")).toContainText("자료 없음");
  const input = review.getByRole("textbox", { name: "1단계 점 업무 1 이름", exact: true });
  const draft = "합성 계획표 수정 초안";
  await review.getByRole("button",{name:"새 사본 구성 변경",exact:true}).press("Enter");
  await input.fill(draft);
  const refresh = await measure("draft-refresh", async () => {
    await page.evaluate(
      (key) => {
        window.dispatchEvent(new StorageEvent("storage", { key, newValue: "synthetic-revision" }));
        window.dispatchEvent(new Event("focus"));
        document.dispatchEvent(new Event("visibilitychange"));
        window.dispatchEvent(new Event("focus"));
      },
      "hwasun:calendar-changed:" + ids.project + ":" + ids.staff,
    );
  });
  await expect(input).toHaveValue(draft);
  await expect(input).toBeFocused();
  expect(refresh.portal_role_page_read_v5).toBe(1);
  expect(refresh.portal_staff_duty_list_v1 ?? 0).toBe(0);
  expect(refresh.portal_staff_workflow_get_v1 ?? 0).toBe(0);
  const resumed = await measure("after-close", async () => {
    await page.keyboard.press("Escape");
    await page.getByRole("button", { name:"변경 버리기", exact:true }).press("Enter");
    await expect(review).toHaveCount(0);
    await expect(item).toBeEnabled();
  });
  expect(resumed.portal_staff_duty_list_v1).toBe(1);
  expect(resumed.portal_staff_workflow_list_v1).toBe(1);
  expect(commands).toHaveLength(1);
});
