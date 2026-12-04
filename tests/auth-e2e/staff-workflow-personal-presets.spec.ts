import { randomUUID } from "node:crypto";
import { expect, test } from "@playwright/test";
import { db } from "../staff-workflow-db-fixture";
import { scenario } from "./staff-workflow-fixture";
import { accessFixtureIds as actors } from "../account-access-route-fixture";
import { call, names, seedMap, step } from "./staff-workflow-map-fixture";
import { workflowSqlService } from "./staff-workflow-sql-route";

test("loads a private preset in regular registration, edits its name, and adds work for this run without rewriting the preset", async ({page}) => {
  test.setTimeout(90000);
  page.setDefaultTimeout(12000);
  try {
    const {daily,ledger,extra} = await seedMap();
    const dot = "duty:"+daily+"/stage:"+step+"/dot:served";
    const id = randomUUID();
    const reassigned = randomUUID();
    await call("portal_staff_workflow_map_preset_save_v1",randomUUID(),id,0,{title:"식사 준비",nodeIds:[dot]});
    await call("portal_staff_workflow_map_preset_save_v1",randomUUID(),reassigned,0,{title:"정산 담당",nodeIds:["duty:"+extra]});
    await scenario(page,"staff",[]);
    await workflowSqlService().attachRpcs(page,actors.staff,[
      "portal_staff_duty_list_v1","portal_staff_workflow_list_v1","portal_staff_workflow_get_v1",
      "portal_staff_workflow_map_presets_v1","portal_staff_workflow_map_preset_save_v1","portal_staff_workflow_map_register_v1",
      "portal_staff_workflow_map_v2"
    ]);
    await page.reload();
    await page.getByRole("button",{name:"이 날짜에 업무 등록",exact:true}).click();
    const form = page.getByRole("dialog",{name:"새 업무 등록",exact:true});
    await form.getByRole("button",{name:"내 프리셋으로 등록"}).click();
    const picker = form.getByRole("region",{name:"개인 업무 프리셋"});
    await picker.getByRole("combobox",{name:"프리셋 선택",exact:true}).selectOption(id);
    await picker.locator("summary").filter({hasText:"프리셋 관리"}).click();
    await picker.getByRole("button",{name:"이름 변경",exact:true}).click();
    await picker.getByLabel("프리셋 이름",{exact:true}).fill("월별 식사 준비");
    await picker.getByRole("button",{name:"프리셋 저장",exact:true}).click();
    await expect(picker.getByRole("option",{name:"월별 식사 준비"})).toBeAttached();
    await picker.getByRole("button",{name:"프리셋 불러오기",exact:true}).click();
    await form.locator("summary").filter({hasText:"이번 등록에 업무 추가"}).click();
    await form.getByLabel("업무 찾기",{exact:true}).fill(names.ledger);
    await form.getByRole("combobox",{name:"추가 업무",exact:true}).selectOption("duty:"+ledger);
    await form.getByRole("button",{name:"선택에 추가",exact:true}).click();

    const registration = form.getByRole("form",{name:"캘린더 등록 기간"});
    await expect(registration.getByRole("listitem")).toHaveCount(2);
    await form.getByRole("button",{name:"직접 등록",exact:true}).click();
    await expect(form.getByRole("textbox",{name:"하위업무 1",exact:true})).toBeVisible();
    await form.getByRole("button",{name:"내 프리셋으로 등록"}).click();
    await expect(registration.getByRole("listitem")).toHaveCount(2);
    await registration.getByRole("button",{name:names.ledger+" 선택 해제"}).click();
    await expect(registration.getByRole("listitem")).toHaveCount(1);
    await form.getByRole("combobox",{name:"추가 업무",exact:true}).selectOption("duty:"+ledger);
    await form.getByRole("button",{name:"선택에 추가",exact:true}).click();
    await registration.getByRole("button",{name:"이번 주",exact:true}).click();
    await registration.getByLabel("기준일").fill("2028-02-15");
    const [response] = await Promise.all([page.waitForResponse(r=>r.url().endsWith("/portal_staff_workflow_map_register_v1")),
      registration.getByRole("button",{name:"캘린더에 등록",exact:true}).click()]);
    expect(await response.json()).toMatchObject({startOn:"2028-02-14",dueOn:"2028-02-20",created:expect.arrayContaining([
      expect.objectContaining({nodeId:dot}),expect.objectContaining({nodeId:"duty:"+ledger})
    ])});
    await expect(registration.getByRole("button",{name:"등록 완료",exact:true})).toBeDisabled();
    await form.getByLabel("업무 찾기",{exact:true}).fill(names.extra);
    await form.getByRole("combobox",{name:"추가 업무",exact:true}).selectOption("duty:"+extra);
    await form.getByRole("button",{name:"선택에 추가",exact:true}).click();
    const [additional] = await Promise.all([page.waitForResponse(r=>r.url().endsWith("/portal_staff_workflow_map_register_v1")),
      registration.getByRole("button",{name:"추가 업무 등록",exact:true}).click()]);
    expect((await additional.json()).created.map((item:{nodeId:string})=>item.nodeId)).toEqual(["duty:"+extra]);
    const list = await call<{presets:{id:string;title:string;revision:number;nodeIds:string[]}[]}>("portal_staff_workflow_map_presets_v1");
    expect(list.presets).toContainEqual(expect.objectContaining({id,title:"월별 식사 준비",revision:2,nodeIds:[dot]}));
    // Revoke the fixture source after the picker has loaded. Applying must use the freshly authorized members.
    await picker.getByRole("combobox",{name:"프리셋 선택",exact:true}).selectOption(reassigned);
    await db.query("update portal_private.staff_duty_tasks set assignee_id=$3,shared_team=null where project_id=$1 and id=$2",
      [actors.project,extra,actors.applicant]);
    await picker.getByRole("button",{name:"프리셋 불러오기",exact:true}).click();
    await expect(picker.getByRole("status")).toContainText("사용할 수 없는 업무 1개");
    await expect(registration.getByRole("listitem")).toHaveCount(0);
  } finally { await db.close(); }
});
