import { expect, test } from "@playwright/test";
import { accessFixtureIds as ids } from "../account-access-route-fixture";
import { scenario, seedCase, seedStep, type Case } from "./staff-workflow-fixture";
import { seoulToday } from "../../src/directory-presentation";
import { dutyDateAdd } from "../../src/staff-duty-progress";
import { defaultSharedDutyCalendar, type SharedDuty } from "../../src/shared-staff-duty-api";
import { emptyDutyMetadata } from "../../src/shared-duty-metadata";

const id = (index: number) => "98000000-0000-4000-8000-000000000" + String(600 + index);
const dot = (key: string, done: boolean) => ({ key, done, title: "합성 점검 " + key, important: false });
const date = (offset: number) => dutyDateAdd(seoulToday(), offset);
function entry(index: number, title: string, changes: Partial<Case> = {}): Case {
  return { ...seedCase(false), id: id(index), dutyId: id(index), title, dueOn: date(-3), ...changes };
}

test("기한이 지난 업무는 실제 내 담당과 미완료 회차만 모으고 단계와 점의 완료를 한 번에 확인한다", async ({ page }) => {
  const stages = entry(1, "단계 모두 완료", { steps: [{ ...seedStep, status: "done" }] });
  const dots = entry(2, "점 모두 완료", { steps: [{ ...seedStep, subtasks: [dot("d", true)] }] });
  const partial = entry(3, "일부 점 완료", { steps: [{ ...seedStep, subtasks: [dot("d", true), dot("unscheduled", false)] }] });
  const team = entry(4, "다른 사람의 공개 업무", { assigneeId: ids.operator });
  const joint = entry(5, "함께 맡은 업무", { assigneeId: ids.operator });
  const daily = entry(6, "회차별 확인", { steps: [{ ...seedStep, subtasks: [dot("d", false)] }] });
  const rows = [stages, dots, partial, team, joint, daily];
  const dailyPlan = {
    id: id(7), caseId: daily.id, dutyId: daily.dutyId, caseTitle: daily.title, stepKey: seedStep.key, stepTitle: seedStep.title,
    dotKey: "d", dotTitle: "회차 확인", occurrenceOn: date(-2), startOn: date(-2), dueOn: date(-2),
    requesterId: ids.staff, requesterName: "합성 개인", assigneeId: null, assigneeName: null, done: true, revision: 1,
    canManage: true, canWork: true, color: null, metadata: emptyDutyMetadata, note: "", response: "", files: [], sharedFiles: [],
  };
  const { commands } = await scenario(page, "staff", rows, {
    calendarOverrides: new Map<string, Partial<SharedDuty>>([
      [joint.id, { coAssignees: [{ id: ids.staff, name: "합성 공동 담당" }] }],
      [daily.id, { calendar: { ...defaultSharedDutyCalendar, recurring: true, repeat: "daily" },
        datePresence: [{ date: date(-1), visible: false, childIndex: null }] }],
    ]),
    dotPlanRpc: route => route.fulfill({json:{rows:[dailyPlan]}}),
  });
  let reads = 0;
  let offline = false;
  await page.route("**/rpc/portal_staff_calendar_progress_v1", route => {
    expect(route.request().postDataJSON()).toMatchObject({p_project_id: ids.project, p_expected_actor_id: ids.staff});
    reads++;
    if (offline) return route.fulfill({status:503, json:{message:"Unavailable"}});
    return route.fulfill({json:{links:[], cases:rows.map(row => ({
      ...row, section: "행정", startOn: null, completedAt: null, archiveClass: null, expenditure: null, purchaseLinked: false,
      recurring: row.id === daily.id, canEdit: row.assigneeId === ids.staff, materialCount: 0, rollupMaterialCount: 0,
      stages: row.steps.map(step => ({ ...step, position: 1, materialCount: 0,
        dots: (step.subtasks ?? []).map(value => ({...value,materialCount:0})) })),
    }))}});
  });
  await page.reload();
  const rail = page.locator(".shared-calendar-overdue-list");
  await expect(rail.locator(".calendar-overdue-row")).toHaveCount(3);
  await expect(rail).toHaveCSS("border-top-color","rgb(194, 53, 98)");
  await expect(rail.locator(":scope > summary")).toHaveCSS("color","rgb(148, 32, 68)");
  await expect(rail.locator(".calendar-overdue-meta .duty-late-badge").first()).toHaveCSS("color","rgb(148, 32, 68)");
  for (const row of [partial, joint, daily]) await expect(rail.getByRole("button", {name:row.title, exact:true})).toBeVisible();
  await expect(rail.getByRole("button", {name:daily.title, exact:true}).locator("time")).toHaveAttribute("datetime",date(-3));
  for (const row of [team, stages, dots]) await expect(rail.getByRole("button", {name:row.title, exact:true})).toHaveCount(0);
  expect(reads).toBe(1);
  offline = true;
  const refresh = page.getByRole("button", { name: "새로고침", exact: true });
  await refresh.click();
  const warning = page.getByText(/기한 지난 업무의 단계·점 업무 완료 상태를 확인하지 못했습니다/);
  await expect(warning).toBeVisible();
  await expect(rail.getByRole("button", {name:partial.title, exact:true})).toBeVisible();
  await expect(rail.getByRole("button", {name:team.title, exact:true})).toHaveCount(0);
  offline = false;
  await refresh.click();
  await expect(rail.locator(".calendar-overdue-row")).toHaveCount(3);
  await expect(warning).toHaveCount(0);
  expect(commands).toHaveLength(0);
});

test("기한 지난 업무는 펼치지 않고 회차별로 제외하며 새로고침 후에도 내 목록에 복원할 수 있다", async ({ page }) => {
  await page.setViewportSize({ width: 1149, height: 909 });
  const daily = entry(8, "반복 정산 확인", { dueOn: date(-2) });
  const { commands } = await scenario(page, "staff", [daily], {
    calendarOverrides: new Map<string, Partial<SharedDuty>>([[daily.id, { calendar: { ...defaultSharedDutyCalendar, recurring: true, repeat: "daily" } }]]),
  });
  const rail = page.locator(".shared-calendar-overdue-list");
  const button = (action: string, offset: number) =>
    rail.getByRole("button", { name: `${action} · ${daily.title} · ${date(offset)}`, exact: true });
  const first = button("내 목록에서 제외", -2);
  const second = button("내 목록에서 제외", -1);
  await expect(first).toBeVisible();
  await expect(second).toBeVisible();
  await first.press("Enter");
  await expect(rail.getByRole("button", { name: "제외 취소" })).toBeFocused();
  await expect(first).toHaveCount(0);
  await expect(second).toBeVisible();
  await expect(page.locator("[data-inbox-highlight]")).toHaveCount(0);
  await second.click();
  await expect(rail.locator(".calendar-overdue-row")).toHaveCount(0);
  await expect(rail.getByRole("status").locator("time")).toHaveAttribute("datetime", date(-1));
  await page.reload();
  await rail.getByText("제외한 업무 2건", { exact: true }).click();
  await button("내 목록에 복원", -2).click();
  await expect(first).toBeVisible();
  await expect(second).toHaveCount(0);
  await expect(rail.locator(".calendar-overdue-row")).toBeFocused();
  expect(commands).toHaveLength(0);
});

test("받은 협조 기간의 마감만 한 번 표시하고 점 업무에서 직접 완료한다", async ({page}) => {
  await page.setViewportSize({width: 360, height: 820});
  const received = {
    id: id(10), caseId: id(11), dutyId: id(11), caseTitle: "권한이 없는 상위 업무", stepKey: seedStep.key, stepTitle: seedStep.title,
    dotKey: "due", dotTitle: "받은 협조 마감", occurrenceOn: null, startOn: date(-5), dueOn: date(-2),
    requesterId: ids.operator, requesterName: "합성 요청자", assigneeId: ids.staff, assigneeName: "합성 담당",
    done: false, revision: 1, canManage: false, canWork: true, color: null, metadata: emptyDutyMetadata,
    note: "", response: "제출만 완료", files: [], sharedFiles: [],
  };
  const plans = [
    received,
    { ...received, id:id(12), dotKey:"display", dotTitle:"표시일만 있음", startOn:date(-2) },
    { ...received, id:id(13), dotKey:"sent", dotTitle:"보낸 요청", requesterId:ids.staff, assigneeId:ids.operator },
    { ...received, id:id(14), dotKey:"no", dotTitle:"열람 전용", canWork:false },
  ];
  let writes = 0;
  await scenario(page, "staff", [], { dotPlanRpc: (route, rpc) => {
    const body = route.request().postDataJSON();
    if (rpc === "portal_staff_workflow_dot_plan_command_v1") {
      expect(body.p_command).toMatchObject({op:"setDone", id:received.id, done:true});
      writes++;
      received.done = true;
      received.revision++;
      return route.fulfill({json:{id:received.id}});
    }
    return route.fulfill({json:{rows:plans.filter(item => !body.p_plan_id || item.id === body.p_plan_id)}});
  }});
  const rail = page.locator(".shared-calendar-overdue-list");
  const row = rail.getByRole("button", {name:received.dotTitle, exact:true});
  await expect(rail.locator(".calendar-overdue-row")).toHaveCount(1);
  await expect(row.locator(".duty-late-category")).toHaveText("협조");
  await expect(row.locator(".duty-late-badge")).toHaveText("2일 경과");
  await row.press("Enter");
  await rail.getByRole("button", {name:"업무 처리하기"}).click();
  const drawer = page.getByRole("dialog", {name:"점 업무 상세"});
  await expect(drawer.getByRole("heading", {name:received.dotTitle})).toBeVisible();
  await drawer.locator(".workflow-dot-detail[data-received] .dot-finish")
    .getByRole("button", {name:"해당 업무 완료", exact:true}).click();
  await expect(drawer).toContainText("점 업무를 완료했습니다.");
  await drawer.getByRole("button", {name:"닫기", exact:true}).click();
  await expect(rail).toHaveCount(0);
  expect(writes).toBe(1);
});
