import { expect, test, type Page } from "@playwright/test";
import { dutyFixture } from "../staff-duty-fixture";
import { dutyStorageKey } from "../../src/staff-duty-storage";
import type { DutyPlan } from "../../src/staff-duty-model";
import { chooseProject, goTo } from "../ui-navigation";
import { mockDocuments } from "./document-fixture";
import { actors, educationOrigin, projects } from "./education-shared-fixture";

const owner = "education", deputy = "educator";
const oldDay = "2027-01-06", day = "2027-01-07";
const task = "synthetic-duty-review", title = "합성 일정 점검";
const tip = "합성 파일에서 수량을 확인";
const instructions = "합성 내역을 대조한 뒤 완료하세요.";
const handoff = "합성 인계 자료의 항목을 대조하세요.";
const scope = { userId: actors.a, projectId: projects.first };
const key = dutyStorageKey(scope);

async function readPlan(page: Page): Promise<DutyPlan> {
  return page.evaluate(storageKey => JSON.parse(localStorage.getItem(storageKey)!).plan, key);
}

async function role(page: Page, roleId: string) {
  await page.locator("#dp-view-personal").click();
  await page.locator(`[data-ds-role="${roleId}"]`).click();
  await page.locator("#ds-date").fill(day);
}

for (const mobile of [false, true]) {
  test(`authenticated duty calendar, instructions and approved cover persist only in their scoped plan (${mobile ? "mobile" : "desktop"})`, async ({ page }) => {
    test.setTimeout(60000);
    await page.setViewportSize(mobile ? { width: 390, height: 844 } : { width: 1108, height: 891 });
    const docs = await mockDocuments(page, "coordinator");
    // This actor can open the HR workspace in both institutions.
    docs.portal.setPersonalPages(actors.a, projects.second, ["people-staff"]);
    const errors: string[] = [], reads: string[] = [];
    page.on("pageerror", error => errors.push(error.message));
    await page.route(`${educationOrigin}/rest/v1/rpc/portal_account_entry`, route => route.fulfill({
      json: { contractVersion: "account-access-1", actorId: actors.a, institutions: [], projects: [], requests: [] },
    }));
    await page.route(`${educationOrigin}/rest/v1/rpc/portal_staff_directory_read`, route => {
      const body = route.request().postDataJSON();
      expect(body.p_expected_actor_id).toBe(actors.a);
      expect([projects.first, projects.second]).toContain(body.p_project_id);
      reads.push(body.p_project_id);
      return route.fulfill({ json: { contractVersion: "staff-directory-1", actorId: actors.a, projectId: body.p_project_id, staff: [] } });
    });
    await page.goto("/");
    const plan = dutyFixture({ id: task, title, roleId: owner, workType: "primary", schedule: { kind: "dates", dates: [oldDay] } });
    await page.evaluate(({ key, scope, plan }) => {
      localStorage.setItem(key, JSON.stringify({ storageVersion: 2, ...scope, revision: "synthetic-initial", plan }));
    }, { key, scope, plan });
    // The overview also contains a login form; enter the actual account route.
    await page.locator('.account-nav [data-go="내 계정"]').click();
    await expect(page).toHaveURL(/[?&]view=account(?:[&#]|$)/);
    await page.getByLabel("이메일", { exact: true }).fill("a@example.invalid");
    await page.getByLabel("비밀번호", { exact: true }).fill("synthetic-document-fixture-password");
    await page.getByRole("button", { name: "로그인", exact: true }).click();
    // The login panel remains while sign-in and membership refresh are pending.
    await expect(page.locator("#account-connection-number")).toHaveText(actors.a);
    await expect(page.locator("#logout")).toBeEnabled();
    await chooseProject(page, projects.first);
    await goTo(page, "직원·업무분장");
    await role(page, owner);

    const popup = page.locator("dialog.dc-duty-popup");
    const bar = (date: string) => page.locator(`[data-dc-occurrence][data-dc-event-date="${date}"]`).filter({ hasText: title }).first();
    await bar(oldDay).press("Enter");
    await expect(popup).toBeVisible();
    await expect(popup.getByRole("heading", { name: title, exact: true })).toBeVisible();
    await popup.locator("[data-popup-toggle-tip]").click();
    await popup.locator("[data-popup-tip]").fill(tip);
    await popup.locator("[data-popup-save-tip]").click();
    await expect(popup.locator("[data-popup-tips]")).toContainText(tip);
    await popup.locator("[data-popup-dates]").click();
    const workDay = page.locator(`#dc-selected-details [data-dc-move-date="${oldDay}"]`);
    await expect(workDay).toBeFocused();
    await workDay.press("Enter");
    const dateEdit = page.locator("[data-dc-date-editor]");
    await dateEdit.locator("[data-dc-new-date]").fill(day);
    await dateEdit.getByRole("button", { name: "변경 저장" }).click();
    await expect.poll(async () => (await readPlan(page)).tasks[0].schedule).toEqual({ kind: "dates", dates: [day] });
    await expect(bar(oldDay)).toHaveCount(0);
    await expect(bar(day)).toBeVisible();

    await page.locator("#dp-view-admin").click();
    await page.locator("#ds-date").fill(day);
    await page.locator("#ds-instruct-task").click();
    await page.locator("#dp-instruction-task").selectOption(task);
    await page.locator("#dp-instruction-by").selectOption("director");
    await page.locator("#dp-instruction-message").fill(instructions);
    await page.locator("#dp-dialog-form button[type=submit]").click();
    await expect.poll(async () => (await readPlan(page)).instructions.map(row => row.message)).toEqual([instructions]);
    await role(page, owner);
    await expect(page.locator(".ds-instructions")).toContainText(instructions);
    await page.locator("[data-ds-ack-instruction]").click();
    await expect.poll(async () => !!(await readPlan(page)).instructions[0]?.acknowledgedAt).toBe(true);
    await bar(day).click();
    await expect(popup.locator("[data-popup-details]")).toContainText(instructions);
    await expect(popup.locator("[data-popup-tips]")).toContainText(tip);
    await popup.locator("[data-popup-close]").click();

    await page.locator("[data-dh-panel] > summary").click();
    const proposal = page.locator("[data-dh-proposal]");
    await proposal.locator("[name=start]").fill(day);
    await proposal.locator("[name=end]").fill(day);
    const unit = proposal.locator("select[name=unit]");
    const candidate = unit.locator(`option[data-task-id="${task}"]`);
    await expect(candidate).toHaveCount(1);
    await unit.selectOption(await candidate.getAttribute("value") as string);
    await expect(proposal.locator("[data-dh-candidate-tips]")).toContainText(tip);
    await proposal.locator("[name=deputy]").selectOption(deputy);
    await proposal.locator("[name=instructions]").fill(handoff);
    await proposal.locator("button[type=submit]").click();
    await expect.poll(async () => (await readPlan(page)).handoffs?.[0]?.status).toBe("pending");
    await role(page, deputy);
    await expect(page.locator("[data-dh-action=complete]")).toHaveCount(0);
    await page.locator("#dp-view-admin").click();
    await page.locator("#ds-date").fill(day);
    await page.locator("[data-dh-manager]").selectOption("director");
    await page.locator("[data-dh-action=approved]").click();
    await expect.poll(async () => (await readPlan(page)).handoffs?.[0]?.status).toBe("approved");
    await role(page, deputy);
    const received = page.locator("[data-dh-id]").filter({ hasText: handoff });
    await received.locator("[data-dh-action=read]").click();
    await received.locator("[data-dh-action=complete]").click();
    await expect.poll(async () => (await readPlan(page)).progress.at(-1)).toMatchObject({ taskId: task, roleId: owner, byRoleId: deputy, done: true });
    const completed = await readPlan(page);
    expect(completed.progress.at(-1)?.handoffId).toBe(completed.handoffs![0].id);
    expect(completed.tasks[0].roleId).toBe(owner);

    await page.reload();
    // Multiple authorized institutions require a new choice after reload.
    await chooseProject(page, projects.first);
    await goTo(page, "직원·업무분장");
    await role(page, deputy);
    await expect(page.locator("[data-dh-action=undo]")).toBeVisible();
    await role(page, owner);
    await bar(day).click();
    await expect(popup).toContainText(tip);
    await expect(popup).toContainText(handoff);
    await expect(popup.locator("[data-popup-complete]")).toBeChecked();
    await popup.locator("[data-popup-close]").click();
    await chooseProject(page, projects.second);
    await goTo(page, "직원·업무분장");
    await expect(page.locator("#staff-duty-workspace")).toBeVisible();
    await expect(page.locator("#staff-duty-workspace")).not.toContainText(title);
    await expect(page.locator(".dc-duty-popup")).toHaveCount(0);
    await page.locator("#dp-view-admin").click();
    await expect(page.locator("#staff-duty-workspace")).not.toContainText(handoff);
    await expect(page.locator("#staff-duty-workspace")).not.toContainText(instructions);
    expect(reads).toContain(projects.second);
    expect(await readPlan(page)).toEqual(completed);
    expect(errors).toEqual([]);
    expect(docs.portal.unexpected).toEqual([]);
    expect(docs.unexpected).toEqual([]);
  });
}
