import { expect, test, type Page } from "@playwright/test";
import { accessFixtureIds as ids } from "../account-access-route-fixture";
import { scenario, staffName } from "./staff-workflow-fixture";
import { backToToday, openTodaySection } from "./today-menu.fixture";

const scope = { p_project_id: ids.project, p_expected_actor_id: ids.staff };
const entries = [
  { kind: "duty", label: "띠 업무", title: "합성 교육 프로그램 운영 계획 및 강의실별 보조기기 점검" },
  { kind: "stage", label: "진행 단계", title: "합성 강의실 점검" },
  { kind: "dot", label: "점 업무", title: "합성 좌석표 제출" },
].map((entry, i) => ({ ...entry, id: "98000000-0000-4000-8000-00000000063" + i }));

async function openTrash(page: Page, trashAvailable: boolean) {
  const { commands } = await scenario(page, "staff", []);
  const calls = { duties: 0, lists: 0, restores: 0 };
  const deletedAt = Date.now() - 3_600_000;
  let items = entries.map(({ id, title, kind }) => ({
    id, title, kind, context: "합성 교육 운영",
    deletedAt: new Date(deletedAt).toISOString(),
    expiresAt: new Date(deletedAt + 3 * 86_400_000).toISOString(),
  }));
  let release!: () => void;
  const firstAttempt = new Promise<void>(resolve => { release = resolve; });
  await page.route("**/rest/v1/rpc/portal_staff_duty_list_v1", route => {
    expect(route.request().postDataJSON()).toMatchObject(scope);
    calls.duties++;
    return route.fulfill({ json: {
      trashAvailable, actorName: staffName, actorTeam: "교육팀", canManage: false, assignees: [], tasks: [],
    } });
  });
  await page.route("**/rest/v1/rpc/portal_staff_duty_trash_v1", route => {
    expect(route.request().postDataJSON()).toEqual(scope);
    calls.lists++;
    return route.fulfill({ json: { items } });
  });
  await page.route("**/rest/v1/rpc/portal_staff_duty_restore_v1", async route => {
    const { id } = entries[0];
    expect(route.request().postDataJSON()).toEqual({ ...scope, p_trash_id: id });
    if (++calls.restores === 1) {
      await firstAttempt;
      return route.fulfill({ status: 409, json: { code: "40001", message: "staff_trash_conflict" } });
    }
    items = items.filter(item => item.id !== id);
    return route.fulfill({ json: { id } });
  });
  await page.setViewportSize({ width: 320, height: 720 });
  await page.goto("/?view=common-staff-duties&dutyWindow=today");
  await openTodaySection(page, "임시 휴지통");
  await expect(page.getByText("제외한 업무가 없습니다.", { exact: true })).toBeVisible();
  expect(calls.duties).toBeGreaterThan(0);
  expect(calls.lists).toBe(0);
  return { calls, commands, release };
}

test("삭제한 업무를 조회할 수 없으면 제외한 업무만 열고 휴지통 요청은 보내지 않는다", async ({ page }) => {
  const { calls, commands } = await openTrash(page, false);
  await expect(page.getByRole("button", { name: "삭제한 업무", exact: true })).toHaveCount(0);
  await backToToday(page);
  expect([calls.lists, calls.restores]).toEqual([0, 0]);
  expect(commands).toEqual([]);
});

test("320px에서 삭제 탭을 열어 종류별로 찾고 복원 오류 후 한 번만 재시도한다", async ({ page }, info) => {
  const { calls, commands, release } = await openTrash(page, true);
  const tabs = page.getByRole("group", { name: "임시 휴지통 구분" });
  const excluded = tabs.getByRole("button", { name: /제외한 업무/ });
  await expect(excluded).toHaveAttribute("aria-pressed", "true");
  await tabs.getByRole("button", { name: "삭제한 업무" }).click();
  const deleted = page.locator(".shared-duty-trash");
  const rows = deleted.getByRole("listitem");
  await expect(rows).toHaveCount(3);
  expect(calls.lists).toBe(1);
  const filters = deleted.getByRole("group", { name: "삭제한 업무 종류" });
  for (const { label, title } of entries) {
    await filters.getByRole("button", { name: label, exact: true }).click();
    await expect(rows).toHaveCount(1);
    await expect(rows).toContainText(title);
  }
  await filters.getByRole("button", { name: "전체", exact: true }).click();
  await expect(rows).toHaveCount(3);
  expect(await page.locator(".tt-results").evaluate(el => el.scrollWidth <= el.clientWidth &&
    el.getBoundingClientRect().right <= innerWidth)).toBe(true);
  await page.screenshot({ path: info.outputPath("today-trash-320.png") });

  const restore = deleted.getByRole("button", { name: entries[0].title + " 복원", exact: true });
  const back = page.getByRole("button", { name: "뒤로가기", exact: true });
  try {
    await restore.click();
    await expect.poll(() => calls.restores).toBe(1);
    await expect(restore).toBeDisabled();
    await expect(excluded).toBeDisabled();
    await expect(back).toBeDisabled();
    await restore.evaluate(button => (button as HTMLButtonElement).click());
    await page.getByRole("heading", { name: "임시 휴지통", exact: true }).press("Escape");
    await expect(deleted).toBeVisible();
    expect(calls.restores).toBe(1);
  } finally {
    release();
  }
  await expect(deleted.getByRole("alert")).toContainText("원래 업무 구성이 바뀌어");
  await expect(rows).toHaveCount(3);
  await expect(back).toBeEnabled();
  const previousReads = calls.duties;
  await restore.click();
  await expect(deleted.getByRole("status")).toContainText("복원했습니다.");
  await expect(rows).toHaveCount(2);
  await expect(restore).toHaveCount(0);
  await expect.poll(() => calls.duties).toBeGreaterThan(previousReads);
  expect(calls.lists).toBeGreaterThanOrEqual(2);
  expect(calls.restores).toBe(2);
  await backToToday(page);
  expect(commands).toEqual([]);
});
