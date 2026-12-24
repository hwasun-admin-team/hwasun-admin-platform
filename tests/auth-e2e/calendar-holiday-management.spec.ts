import { expect, test, type Page, type Route } from "@playwright/test";
import { accessFixtureIds as ids, loginAccessActor } from "../account-access-route-fixture";
import { rolePageRouteService } from "../role-page-route-fixture";
import { scenario, seedCase } from "./staff-workflow-fixture";

const date = "2028-12-25";
const changedName = "합성 공휴일 정정";
const event = { id: "holiday-event", start: date, end: date, source: "academic", kind: "event", revision: 3, title: "성탄절 발표회" };
const timestamp = "2028-12-24T18:00:00Z";
const year = {
  year: 2028, provider: "kasi-mirror", status: "ok", checkedAt: timestamp, updatedAt: timestamp,
  days: {
    "2028-01-01": ["신정"], "2028-01-26": ["설 연휴"], "2028-01-27": ["설날"], "2028-01-28": ["설 연휴"],
    "2028-03-01": ["삼일절"], "2028-04-12": ["국회의원선거일"], "2028-05-01": ["노동절"],
    "2028-05-02": ["부처님오신날"], "2028-05-05": ["어린이날"], "2028-06-06": ["현충일"],
    "2028-07-17": ["제헌절"], "2028-08-15": ["광복절"], "2028-10-02": ["추석 연휴"],
    "2028-10-03": ["개천절", "추석"], "2028-10-04": ["추석 연휴"], "2028-10-05": ["대체공휴일"],
    "2028-10-09": ["한글날"], [date]: ["성탄절"],
  },
};

type Override = { date: string; revision: number; active: boolean; title: string | null };

async function calendar(page: Page, actor: "operator" | "staff", conflict = false) {
  const canManage = actor === "operator";
  const writes: unknown[] = [];
  let override: Override | undefined = canManage ? undefined : { date, title: changedName, revision: 1, active: true };
  const institutionRpc = async (route: Route) => {
    const rpc = new URL(route.request().url()).pathname.split("/").pop();
    const body = route.request().postDataJSON();
    expect(body).toMatchObject({ p_project_id: ids.project, p_expected_actor_id: ids[actor] });
    if (rpc === "portal_institution_calendar_read_v1") {
      return route.fulfill({ json: {
        projectId: ids.project, actorId: ids[actor], canManage, events: [event],
        holidayData: { years: [year], overrides: override ? [override] : [] },
      } });
    }
    // Keep every write in this fixture. A normal calendar event must never be changed.
    expect(rpc).toBe("portal_institution_calendar_holiday_save_v1");
    expect(canManage).toBe(true);
    writes.push(body);
    const revision = override?.revision ?? 0;
    if (conflict || body.p_expected_revision !== revision) {
      return route.fulfill({ status: 409, json: { code: "40001", message: "다른 관리자가 정정했습니다." } });
    }
    override = { date, revision: revision + 1, title: body.p_title, active: body.p_action !== "reset" };
    return route.fulfill({ json: override });
  };
  let commands: unknown[] = [];
  if (canManage) {
    ({ commands } = await scenario(page, actor, [seedCase(false)], { institutionRpc }));
  } else {
    const service = rolePageRouteService("education");
    service.extras.set(ids.staff, ["academic-schedule"]);
    await service.attach(page);
    await page.route("**/rest/v1/rpc/portal_institution_calendar_*", institutionRpc);
    await loginAccessActor(page, actor);
  }
  await page.goto("/?view=academic-schedule&date=" + date);
  const schedule = page.locator("#academic-schedule");
  const entries = schedule.locator(".planner-month .schedule-month-events .schedule-name");
  await expect(entries.filter({ hasText: event.title })).toBeVisible();
  const manager = schedule.locator(".calendar-holiday-admin");
  const summary = manager.locator("summary").filter({ hasText: "공휴일 관리" });
  const open = async () => {
    await expect(summary).toBeVisible();
    const field = manager.getByLabel("공휴일 날짜", { exact: true });
    if (!await field.isVisible()) await summary.press("Enter");
    await expect(field).toHaveValue(date);
  };
  const save = manager.getByRole("button", { name: "정정 저장", exact: true });
  const name = manager.getByLabel("공휴일 이름", { exact: true });
  return { schedule, entries, manager, open, name, save, writes, commands };
}

test("a manager corrects, excludes and restores a holiday while the separate academic event stays intact", async ({ page }, info) => {
  await page.setViewportSize({ width: 320, height: 780 });
  const { entries, manager, open, name, save, writes, commands } = await calendar(page, "operator");
  await expect(entries.filter({ hasText: /^성탄절$/ })).toHaveCount(1);
  await expect(manager.locator("summary")).toContainText("갱신 정상");
  const steps = [
    { action: "set", label: "공휴일 지정", title: changedName, result: [changedName, event.title] },
    { action: "exclude", label: "공휴일 제외", title: null, result: [event.title] },
    { action: "reset", label: "자동 기준 복원", title: null, result: ["성탄절", event.title] },
  ];
  for (const [revision, step] of steps.entries()) {
    await open();
    await manager.getByRole("radio", { name: step.label, exact: true }).check();
    if (step.title) {
      await name.fill(step.title);
      await manager.scrollIntoViewIfNeeded();
      expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(1);
      await page.screenshot({ path: info.outputPath("holiday-correction-320.png") });
    }
    await save.click();
    await expect(entries).toHaveText(step.result);
    expect(writes).toHaveLength(revision + 1);
    expect(writes[revision]).toMatchObject({
      p_project_id: ids.project, p_expected_actor_id: ids.operator, p_date: date,
      p_action: step.action, p_title: step.title, p_expected_revision: revision,
    });
  }
  expect(commands).toEqual([]);
});

test("a stale holiday correction keeps its draft and leaves the displayed holiday untouched", async ({ page }) => {
  const { entries, manager, open, name, save, writes, commands } = await calendar(page, "operator", true);
  await open();
  await manager.getByRole("radio", { name: "공휴일 지정", exact: true }).check();
  await name.fill(changedName);
  await save.click();
  await expect(manager.getByRole("alert")).toHaveText(/.+/);
  await expect(name).toHaveValue(changedName);
  await expect(entries).toHaveText(["성탄절", event.title]);
  expect(writes).toHaveLength(1);
  expect(commands).toEqual([]);
});

test("staff can see an effective holiday correction without receiving its management controls", async ({ page }) => {
  const { schedule, entries, writes } = await calendar(page, "staff");
  await expect(entries).toHaveText([changedName, event.title]);
  await expect(schedule.locator("summary").filter({ hasText: "공휴일 관리" })).toHaveCount(0);
  await expect(schedule.getByRole("button", { name: "정정 저장", includeHidden: true })).toHaveCount(0);
  expect(writes).toEqual([]);
});
