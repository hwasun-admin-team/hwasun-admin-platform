import { readFile } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import { expect, test, type Page } from "@playwright/test";
import { accessFixtureIds as ids } from "../account-access-route-fixture";
import { dutyDateAdd } from "../../src/staff-duty-progress";
import { db } from "../staff-workflow-db-fixture";
import { openAdditionalTools, openCalendarTools } from "./staff-workflow-fixture";
import { call, connect, createCase, day, names, node, seedMap, seedOriginal, step } from "./staff-workflow-map-fixture";
import { workflowSqlService } from "./staff-workflow-sql-route";

async function openRelations(page: Page, title: string, centerTrigger = false) {
  await page.locator(".shared-duty-calendar-agenda").getByRole("button", { name: "업무 상세 보기 · " + title, exact: true }).click();
  const drawer = page.getByRole("dialog", { name: title, exact: true });
  await openCalendarTools(drawer);
  await openAdditionalTools(drawer);
  const trigger = drawer.getByRole("button", { name: "상세정보 연동", exact: true });
  // Nearest-edge scrolling can clip the starting position by a fractional pixel.
  if (centerTrigger) await trigger.evaluate(button => button.scrollIntoView({ block: "center", inline: "nearest", behavior: "instant" }));
  else await trigger.scrollIntoViewIfNeeded();
  const scrollBefore = await drawer.evaluate(node => node.scrollTop);
  const anchor = () => trigger.evaluate(button => {
    const body = button.closest(".shared-duty-calendar-drawer-body")!;
    const rect = button.getBoundingClientRect(), container = body.getBoundingClientRect();
    return { scroll: body.scrollTop, maxScroll: body.scrollHeight - body.clientHeight,
      offset: rect.top - container.top, visible: rect.top >= container.top && rect.bottom <= container.bottom };
  });
  const position = await anchor();
  await trigger.click();
  const panel = page.getByRole("dialog", { name: "상세정보 연동", exact: true });
  await expect(panel.getByRole("region", { name: "업무 연결 관리" })).toBeVisible();
  return { panel, drawer, scrollBefore, position, anchor };
}

test("a saved calendar DOT links, moves, and detaches its own occurrence without creating a workflow", async ({ page }) => {
  test.setTimeout(100_000);
  const { extra, ledger } = await seedMap();
  try {
    await db.exec(await readFile("supabase/migrations/20261207092000_staff_duty_relation_history.sql", "utf8"));
    await page.setViewportSize({width:1149,height:540});
    const title = "일일 물품 확인";
    const { id } = await call<{id: string}>("portal_staff_duty_command_v1", randomUUID(), {
      op: "create", title, assigneeId: ids.staff, dueOn: day, visibility: "private",
      calendar: { startOn: day, importance: "low", recurring: true, repeat: "daily", color: null },
    });
    const otherDay = dutyDateAdd(day, 1);
    await call("portal_staff_workflow_flow_command_v1", randomUUID(), { op: "link", caseId: extra, stepKey: "run", dutyId: id,
      childIndex: null, occurrenceOn: otherDay, wholeCase: false });
    const table = () => db.query("select case_id,step_key,occurrence_on::text,whole_case from portal_private.staff_workflow_dot_links where duty_id=$1 and occurrence_on=$2", [id,day]);
    const service = workflowSqlService();
    await connect(page, "staff", service);
    await service.attachRpcs(page, ids.staff, ["portal_staff_duty_relation_history_v1", "portal_staff_workflow_procedure_list_v1"]);
    await page.goto("/?view=common-staff-duties");
    const { drawer, panel, scrollBefore, position, anchor } = await openRelations(page, title, true);
    expect(position.visible).toBe(true);
    const editor = panel.getByRole("region", { name: "업무 연결 관리" });
    await expect(panel.getByRole("button", { name: "업무 보관함 만들고 자료 추가" })).toBeVisible();
    await editor.getByRole("button", {name: "목표에 연결"}).click();
    await expect(editor.getByLabel("연결할 업무")).toHaveCount(0);
    await editor.getByLabel("목표 업무").selectOption(extra);
    await editor.getByLabel("연결할 단계").selectOption(step);
    await editor.getByRole("button", {name: "연결 저장", exact:true}).click();
    await expect(editor.getByRole("button", {name:"연결 변경"})).toBeVisible();
    expect((await table()).rows).toEqual([{case_id: extra, step_key: step, occurrence_on: day, whole_case: false}]);
    await editor.getByRole("button", {name:"연결 변경"}).click();
    await editor.getByLabel("목표 업무").selectOption(ledger);
    await editor.getByLabel("연결할 단계").selectOption("run");
    await editor.getByRole("button", {name:"변경 저장"}).click();
    await expect(editor.getByRole("button", {name:"연결 변경"})).toBeVisible();
    expect((await table()).rows).toEqual([{case_id: ledger, step_key:"run", occurrence_on: day, whole_case:false}]);
    await editor.getByRole("button", {name:"연결 해제",exact:true}).click();
    await page.getByRole("button",{name:"관계만 해제",exact:true}).click();
    await expect(editor.getByRole("button", {name:"연결 변경"})).toHaveCount(0);
    expect((await table()).rows).toEqual([]);
    expect((await db.query("select id from portal_private.staff_workflow_cases where id=$1", [id])).rows).toEqual([]);
    const history = panel.locator("details").filter({has:page.locator("summary",{hasText:"업무 연결 이력"})});
    await history.locator("summary").click();
    await expect(history.getByRole("listitem")).toHaveCount(3);
    await expect(history).toContainText("이동");
    await expect(history).not.toContainText(otherDay);
    await panel.getByRole("button", {name:"업무 보관함 만들고 자료 추가"}).click();
    const preview = page.getByRole("dialog", { name:"진행 단계 미리보기" });
    await expect(preview.getByRole("listitem")).toHaveText(["준비", "진행", "결과"]);
    await preview.getByRole("button", { name:"취소", exact:true }).click();
    expect((await db.query("select id from portal_private.staff_workflow_cases where id=$1", [id])).rows).toEqual([]);
    await panel.getByRole("button", {name:"업무 보관함 만들고 자료 추가"}).click();
    await preview.getByRole("button", { name:"단계 만들기" }).click();
    const evidence = page.getByRole("dialog",{name:"단계별 자료 추가",exact:true});
    await expect(evidence).toBeVisible();
    await evidence.getByRole("button",{name:"닫기",exact:true}).first().click();
    await expect(panel.getByRole("button",{name:"업무 보관함 열기"})).toBeVisible();
    await panel.getByRole("button", {name:"닫기", exact:true}).click();
    await expect(drawer.getByRole("button", {name:"상세정보 연동"})).toBeFocused();
    expect(await drawer.evaluate(node => node.scrollTop)).toBe(scrollBefore);
    // The new workflow moves the same opener into a potentially shorter toolbox.
    expect(position.scroll).toBeGreaterThan(0);
    const restored = await anchor();
    expect(restored.visible).toBe(true);
    const targetScroll = restored.scroll + restored.offset - position.offset;
    const reachableScroll = Math.max(0, Math.min(restored.maxScroll, targetScroll));
    expect(Math.abs(restored.scroll - reachableScroll)).toBeLessThanOrEqual(2);
  } finally {
    await page.goto("about:blank");
    await db.close();
  }
});

test("a calendar band keeps child links in their stage, and team readers see only permitted actions", async ({page, browser}) => {
  test.setTimeout(100_000);
  const {extra} = await seedMap();
  const reader = await browser.newContext();
  try {
    const title = "기관 합동 자료 정리";
    const shared = await createCase(title, false, "team");
    await call("portal_staff_workflow_flow_command_v1", randomUUID(), { op: "link", caseId: (await createCase("회차 보관용 업무")),
      stepKey: step, dutyId: shared, childIndex: null, occurrenceOn: day, wholeCase: false });
    const original = "기준표.txt";
    await seedOriginal(shared, original);
    const service = workflowSqlService();
    await connect(page, "staff", service);
    await page.goto("/?view=common-staff-duties");
    const {panel} = await openRelations(page, title);
    const evidence = panel.locator(".work-map-evidence");
    await evidence.locator("summary").click();
    await expect(evidence.getByRole("button",{name:original+" 원본 받기"})).toBeVisible();
    const editorRegion = panel.getByRole("region", {name:"업무 연결 관리"});
    const scope = panel.getByRole("combobox", {name:"연동 범위",exact:true});
    await expect(editorRegion.getByRole("button",{name:"연결 변경"})).toHaveCount(0);
    await scope.selectOption("occurrence");
    await expect(editorRegion.getByRole("button",{name:"연결 변경"})).toHaveCount(1);
    await scope.selectOption("whole");
    await panel.getByRole("combobox", {name:"진행 단계",exact:true}).selectOption("run");
    const editor = panel.getByRole("region", {name: "업무 연결 관리"});
    await editor.getByRole("button",{name:"이 단계에 업무 연결"}).click();
    await editor.getByLabel("연결할 업무").selectOption(extra + "//whole");
    await editor.getByRole("button",{name:"연결 저장",exact:true}).click();
    await expect(editor.getByRole("button", {name:"연결 변경"})).toBeVisible();
    expect((await db.query("select step_key,whole_case from portal_private.staff_workflow_dot_links where case_id=$1 and duty_id=$2", [shared, extra])).rows)
      .toEqual([{step_key:"run",whole_case:true}]);
    await panel.getByRole("combobox", {name:"진행 단계",exact:true}).selectOption(step);
    await expect(editor.getByRole("button", {name:"연결 변경"})).toHaveCount(0);
    await expect(panel.getByRole("button", {name: "업무 보관함 열기"})).toBeVisible();
    const other = await reader.newPage();
    await connect(other, "applicant", service);
    await other.goto("/?view=common-staff-duties");
    const team = other.getByRole("button", {name:"팀원 공유 업무",exact:true});
    if (await team.isVisible()) await team.click();
    const restricted = (await openRelations(other, title)).panel;
    await expect(restricted.getByRole("button", {name:/연결 변경|연결 해제|단계에 기존 업무 연결|이 단계에 업무 연결|제출 자료 추가/})).toHaveCount(0);
    await expect(restricted.getByText(names.extra,{exact:true})).toHaveCount(0);
  } finally {
    await reader.close();
    await page.goto("about:blank");
    await db.close();
  }
});

test("the whole band linked at registration stays editable before the band has its own timeline", async ({page}) => {
  test.setTimeout(100_000);
  const { extra, ledger } = await seedMap();
  try {
    await db.exec(await readFile("supabase/migrations/20261207092100_staff_duty_create_link.sql", "utf8"));
    const title = "월간 비품 대장 대조";
    const {id} = await call<{id:string}>("portal_staff_duty_create_link_v1", randomUUID(), {
      op: "create", title, assigneeId: ids.staff, dueOn: day, visibility: "private",
      calendar: {startOn:day,importance:"high",recurring:false,color:null},
      linkToStage: {caseId:extra,stepKey:step,expectedRevision:1,kind:"band"},
    }, false);
    await connect(page,"staff",workflowSqlService());
    await page.goto("/?view=common-staff-duties");
    const {panel} = await openRelations(page, title);
    const editor = panel.getByRole("region",{name:"업무 연결 관리"});
    await expect(editor).toContainText("업무 전체");
    const scope = panel.getByRole("combobox",{name:"연동 범위"});
    await scope.selectOption("occurrence");
    await expect(editor.getByRole("button",{name:"연결 변경"})).toHaveCount(0);
    await scope.selectOption("whole");
    await expect(panel.getByRole("combobox",{name:"진행 단계",exact:true})).toHaveCount(0);
    await editor.getByRole("button",{name:"연결 변경"}).click();
    await editor.getByLabel("목표 업무").selectOption(ledger);
    await editor.getByLabel("연결할 단계").selectOption("run");
    await editor.getByRole("button",{name:"변경 저장"}).click();
    await expect(editor).toContainText(names.ledger);
    expect((await db.query("select case_id,step_key,whole_case,occurrence_on from portal_private.staff_workflow_dot_links where duty_id=$1",[id])).rows)
      .toEqual([{case_id:ledger,step_key:"run",whole_case:true,occurrence_on:null}]);
    await editor.getByRole("button",{name:"연결 해제",exact:true}).click();
    await page.getByRole("button",{name:"관계만 해제",exact:true}).click();
    await expect(editor.getByRole("button",{name:"연결 변경"})).toHaveCount(0);
    expect((await db.query("select id from portal_private.staff_workflow_cases where id=$1",[id])).rows).toEqual([]);
    await page.goto("/?view=common-staff-duties&dutyPanel=map");
    const map = page.getByRole("region", {name:"공유 업무 지도",exact:true});
    const multi = map.getByRole("button",{name:"여러 개 선택",exact:true});
    if (await multi.getAttribute("aria-pressed") !== "true") await multi.click();
    await node(map, id).press("Enter");
    await node(map, ledger + "/stage:" + step).press("Enter");
    const pair = map.getByRole("region",{name:"선택한 카드 연결"});
    await pair.getByLabel("연결 범위").selectOption("whole");
    await pair.getByRole("button",{name:"이 단계에 업무 연결"}).click();
    await expect.poll(async () => (await db.query("select whole_case from portal_private.staff_workflow_dot_links where duty_id=$1",[id])).rows)
      .toEqual([{whole_case:true}]);
  } finally {
    await page.goto("about:blank");
    await db.close();
  }
});
