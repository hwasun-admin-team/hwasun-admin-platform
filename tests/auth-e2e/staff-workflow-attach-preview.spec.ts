import { randomUUID } from "node:crypto";
import { expect, test } from "@playwright/test";
import { accessFixtureIds as ids } from "../account-access-route-fixture";
import { db } from "../staff-workflow-db-fixture";
import { openCalendarRecord } from "./staff-workflow-fixture";
import { call, connect, day, installMapRegistration, node, seedMap } from "./staff-workflow-map-fixture";
import { workflowSqlService } from "./staff-workflow-sql-route";

test("업무 지도와 캘린더에서 단계 확인 전에는 기록하지 않고 선택한 업무에만 한 번 연결한다", async ({page}, info) => {
  test.setTimeout(90_000);
  try {
    await seedMap();
    const title = "정기회의준비자료와부서별보완사항확인".repeat(3);
    const create = (name: string) => call<{id: string}>("portal_staff_duty_command_v1", randomUUID(), {
      op: "create", title: name, assigneeId: ids.staff, visibility: "private", dueOn: day,
      calendar: { startOn: day, importance: "high", recurring: false, color: null },
    });
    const {id} = await create(title);
    const other = await create("다른 일정");
    const service = workflowSqlService();
    const map = await connect(page, "staff", service);
    await service.attachRpcs(page, ids.staff, ["portal_staff_workflow_procedure_list_v1"]);
    const writes: string[] = [];
    page.on("request", request => {
      if (request.method() === "POST" && request.url().endsWith("/portal_staff_workflow_command_v1")) {
        writes.push(request.postDataJSON().p_command.dutyId);
      }
    });
    const preview = page.getByRole("dialog", {name:"진행 단계 미리보기", exact:true});
    await node(map, id).press("Enter");
    const start = map.getByRole("button", {name:"진행 타임라인 시작"});
    await start.press("Enter");
    await expect(preview.getByRole("listitem")).toHaveText(["준비", "진행", "결과"]);
    await page.keyboard.press("Escape");
    await expect(start).toBeFocused();
    expect(writes).toEqual([]);
    await page.setViewportSize({width:320, height:680});
    await page.goto("/?view=common-staff-duties");
    const drawer = await openCalendarRecord(page, title);
    const trigger = drawer.getByRole("button", {name:"진행 단계 연결",exact:true});
    await trigger.press("Enter");
    await expect(preview).toContainText(title);
    await expect(preview).toContainText("기본 절차 · 3단계");
    await expect(preview.getByRole("listitem")).toHaveText(["준비", "진행", "결과"]);
    expect(await preview.evaluate(el => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
    await preview.screenshot({path: info.outputPath("attach-320.png")});
    await preview.getByRole("button", {name:"취소", exact:true}).press("Enter");
    await expect(trigger).toBeFocused();
    expect(writes).toEqual([]);
    const steps = async () => (await db.query(
      "select case_id, title from portal_private.staff_workflow_steps where case_id in ($1,$2) order by position", [id,other.id])).rows;
    expect(await steps()).toEqual([]);
    await trigger.click();
    await preview.getByRole("button", {name:"단계 만들기"}).click();
    await expect(drawer.locator(".workflow-calendar-case")).toBeVisible();
    await expect(drawer.getByRole("button",{name:"빈 단계 되돌리기"})).toHaveCount(0);
    expect(writes).toEqual([id]);
    expect(await steps()).toEqual(["준비", "진행", "결과"].map(title => ({case_id:id,title})));
  } finally {
    await page.goto("about:blank");
    await db.close();
  }
});

for (const [section, description] of [
  ["기타", "분류별 표준 절차가 있으면 미리 본 판본과 단계가 캘린더 업무에 저장된다"],
  ["예산·회계", "접근할 수 없는 분류는 단계명을 노출하거나 기본 절차로 단정하지 않는다"],
] as const) test(description, async ({page}) => {
  test.setTimeout(90_000);
  const title = "월별 정산 확인";
  const service = workflowSqlService();
  try {
    await seedMap();
    await installMapRegistration();
    await db.query("insert into auth.users values ($1)", [ids.operator]);
    await db.query("insert into public.portal_memberships values ($1,$2,'coordinator')", [ids.project,ids.operator]);
    await db.query("insert into public.portal_foundation_operators values ($1,$2,true)", [ids.project,ids.operator]);
    const plan = await service.run<{id: string}>(ids.operator,
      "select public.portal_staff_workflow_map_procedure_save_v1($1,$2,$3) result", [ids.project,ids.operator,{
        section, middleTitle: title, boardTaskId: null, expectedRevision: 0, category: "general",
        steps: [{key: "review", title: "지출 증빙 대조", requirement: "required"}],
      }]);
    const {id} = await call<{id: string}>("portal_staff_duty_command_v1", randomUUID(), {
      op: "create", title, assigneeId: ids.staff, visibility: "private", dueOn: day,
      structure: { section, workType: "primary", checklist: [] },
      calendar: { startOn: day, importance: "high", recurring: false, color: null },
    });
    await connect(page, "staff", service);
    await service.attachRpcs(page, ids.staff, ["portal_staff_workflow_procedure_list_v1"]);
    await page.goto("/?view=common-staff-duties");
    const drawer = await openCalendarRecord(page, title);
    await drawer.getByRole("button", {name:"진행 단계 연결", exact:true}).click();
    const preview = page.getByRole("dialog", {name:"진행 단계 미리보기"});
    if (section === "예산·회계") {
      await expect(preview).toContainText("기본 절차 예시");
      await expect(preview).toContainText("표준 절차를 확인할 수 없습니다");
      await expect(preview).not.toContainText("지출 증빙 대조");
      await preview.getByRole("button", {name:"취소", exact:true}).click();
      expect((await db.query("select id from portal_private.staff_workflow_cases where id=$1", [id])).rows).toEqual([]);
      return;
    }
    await expect(preview).toContainText("표준 절차 1판 · 1단계");
    await expect(preview.getByRole("listitem")).toHaveText(["지출 증빙 대조"]);
    await preview.getByRole("button", {name:"단계 만들기"}).click();
    await expect(drawer.locator(".workflow-calendar-case")).toBeVisible();
    expect((await db.query(
      "select c.template_id, c.template_revision, s.title from portal_private.staff_workflow_cases c " +
      "join portal_private.staff_workflow_steps s on s.case_id=c.id where c.id=$1", [id])).rows)
      .toEqual([{template_id:plan.id,template_revision:1,title:"지출 증빙 대조"}]);
  } finally {
    await page.goto("about:blank");
    await db.close();
  }
});
