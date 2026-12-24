import { expect, test, type Page } from "@playwright/test";
import { seoulToday } from "../../src/directory-presentation";
import { scenario, seedCase } from "./staff-workflow-fixture";

const policy = "**/rest/v1/rpc/portal_role_page_read_v5";

function pinState(page: Page) {
  return page.evaluate(() => {
    const pip = (window as Window & { documentPictureInPicture?: { window: Window | null } }).documentPictureInPicture?.window;
    if (!pip || pip.closed) return null;
    const host = pip.document.querySelector<HTMLElement>(".today-pin-root");
    if (!host) return { empty: true };
    return {
      confirming: host.querySelector(".today-save")?.textContent === "반복 종료 및 완료",
      done: host.querySelector("progress")?.value,
      inert: host.inert,
      visibility: pip.getComputedStyle(host).visibility,
    };
  });
}

const visible = { confirming: true, done: 0, inert: false, visibility: "visible" };

async function setup(calendar: Page, fromCalendar: boolean) {
  const task = { ...seedCase(false), title: "합성 고정창 권한 확인", dueOn: seoulToday() };
  const context = calendar.context();
  const { commands } = await scenario(calendar, "staff", [task], {
    browserContext: context,
    calendarOverrides: new Map([[task.dutyId, { visibility: "private",
      calendar: { importance: "normal", color: null, startOn: task.dueOn, recurring: true, repeat: "daily" },
    }]]),
  });
  await context.route("**/rest/v1/rpc/portal_staff_workflow_list_v1", route => route.fulfill({ json: { cases: [] } }));
  let page = calendar;
  if (fromCalendar) {
    const opened = context.waitForEvent("page");
    await calendar.getByRole("link", { name: "오늘의 업무", exact: true }).click();
    page = await opened;
    await expect(page).toHaveURL(/[?&]dutyWindow=today(?:&|$)/);
  } else {
    await page.goto("/?view=common-staff-duties&dutyWindow=today");
  }
  test.skip(!await page.evaluate(() => "documentPictureInPicture" in window), "Document PiP 미지원");
  await page.getByRole("button", { name: task.title + " 완료", exact: true }).click();
  await expect(page.getByRole("button", { name: "반복 종료 및 완료", exact: true })).toBeVisible();
  await page.getByRole("button", { name: "항상 위에 고정", exact: true }).click();
  await expect.poll(() => pinState(page)).toEqual(visible);
  return { page, commands, task };
}

async function holdRequest(page: Page, url: string) {
  let resume!: () => void;
  const gate = new Promise<void>(resolve => { resume = resolve; });
  // Keep the gate on the same route chain as scenario(), without delaying the opener.
  await page.context().route(url, async (route, request) => {
    if (request.frame().page() === page) await gate;
    await route.fallback();
  });
  return { resume, started: page.waitForRequest(url) };
}

for (const fromCalendar of [true, false]) {
  test("독립 창으로 돌아오면 권한 재확인 중 고정 창을 가리고, 거부 시 닫는다 · " + (fromCalendar ? "캘린더에서 열기" : "주소로 진입"), async ({ page: calendar }) => {
    const { page, commands } = await setup(calendar, fromCalendar);
    const { resume, started } = await holdRequest(page, policy);
    await page.evaluate(() => window.dispatchEvent(new Event("focus")));
    try {
      await started;
      await expect.poll(() => pinState(page)).toEqual({ ...visible, inert: true, visibility: "hidden" });
    } finally { resume(); }
    await expect.poll(() => pinState(page)).toEqual(visible);

    await page.context().route(policy, (route, request) => request.frame().page() === page
      ? route.fulfill({ status: 403, json: { code: "42501" } })
      : route.fallback());
    await page.evaluate(() => window.dispatchEvent(new Event("focus")));
    await expect.poll(() => pinState(page)).toBeNull();
    await expect(page.locator(".today-pin-root")).toHaveCount(0);
    expect(commands).toHaveLength(0);
  });
}

test("완료 응답이 권한 재확인 중에 도착해도 재승인 후 한 번만 완료된다", async ({ page: calendar }) => {
  const { page, commands, task } = await setup(calendar, true);
  const write = await holdRequest(page, "**/rest/v1/rpc/portal_staff_duty_command_v1");
  await page.evaluate(() => {
    const pip = (window as Window & { documentPictureInPicture?: { window: Window | null } }).documentPictureInPicture?.window;
    if (!pip || pip.closed) throw new Error("고정 창이 닫혔습니다.");
    pip.document.querySelector<HTMLButtonElement>(".today-save")!.click();
  });
  const request = await write.started;
  const verify = await holdRequest(page, policy);
  try {
    await page.evaluate(() => window.dispatchEvent(new Event("focus")));
    await verify.started;
    await expect.poll(() => pinState(page)).toMatchObject({ inert: true });
    write.resume();
    await (await request.response())!.finished();
  } finally {
    write.resume();
    verify.resume();
  }
  await expect.poll(() => pinState(page)).toMatchObject({ inert: false, done: 1, visibility: "visible" });
  expect(commands).toEqual([expect.objectContaining({ op: "complete", id: task.dutyId })]);
});
