import { randomUUID } from "node:crypto";
import { expect, test, type Locator } from "@playwright/test";
import { workflowProcedures } from "../../src/staff-workflow-model";
import { db } from "../staff-workflow-db-fixture";
import { call, connect, names, node, seedMap, seedOriginal, step } from "./staff-workflow-map-fixture";
import { workflowSqlService } from "./staff-workflow-sql-route";

async function selectPair(map:Locator,first:string,second:string) {
  const multi=map.getByRole("button",{name:"여러 개 선택",exact:true});
  if (await multi.getAttribute("aria-pressed") !== "true") await multi.click();
  await node(map,first).press("Enter");
  await node(map,second).press("Enter");
  return map.getByRole("region",{name:"선택한 카드 연결"});
}

test("moves a native DOT with its original and links a closed case's precise DOT to another stage only after confirmation",async({page}) => {
  test.setTimeout(95000);
  try {
    const {extra,daily}=await seedMap();
    const next=workflowProcedures.general.steps[1].key;
    await call("portal_staff_workflow_command_v1",randomUUID(),{op:"editTimeline",action:"update",id:extra,
      expectedRevision:1,stepKey:step,title:workflowProcedures.general.steps[0].title,estimatedMinutes:null,
      subtasks:[{key:"moving",title:"검토 결과",important:false,done:false}]});
    const file=await seedOriginal(extra,"첨부 원본.txt","moving");
    const map=await connect(page,"staff",workflowSqlService());
    const stage=extra+"/stage:"+next, src=extra+"/stage:"+step+"/dot:moving";
    let panel=await selectPair(map,src,stage);
    await expect(node(map,src)).toHaveCount(1);
    await expect(panel).toContainText("기존 단계에서는 사라집니다.");
    await panel.getByRole("button",{name:"이 단계로 점 업무 이동"}).click();
    await expect(node(map,stage+"/dot:moving")).toHaveCount(1);
    await expect(node(map,src)).toHaveCount(0);
    expect((await db.query("select step_key,dot_key from portal_private.staff_workflow_files where id=$1",[file])).rows)
      .toEqual([{step_key:next,dot_key:"moving"}]);
    const external=daily+"/stage:"+step+"/dot:served";
    panel=await selectPair(map,stage,external);
    const reference=map.locator('path.work-map-line[data-parent-id="duty:'+stage+'"][data-child-id="duty:'+external+'"]');
    await expect(reference).toHaveCount(0);
    await expect(panel).toContainText("열람 권한도 그대로입니다");
    await panel.getByRole("button",{name:"이 단계에 원본 연결"}).click();
    await expect(reference).toHaveCount(1);
    await expect(node(map,external)).toHaveAttribute("data-title",names.dot);
    await page.reload();
    await expect(reference).toHaveCount(1);
    const edge=reference.locator("..").getByRole("button");
    await edge.press("Enter");
    await panel.getByRole("button",{name:"원본 연결 해제"}).click();
    await expect(reference).toHaveCount(0);
    await expect(node(map,external)).toHaveCount(1);
  } finally {await db.close();}
});

test("connects an existing calendar checklist child to a stage of the same duty and offers the existing pair editor for bands",async({page})=>{
  test.setTimeout(95000);
  try {
    const {extra,expense}=await seedMap();
    await call("portal_staff_duty_command_v1",randomUUID(),{op:"addSubtask",id:extra,title:"캘린더에서 만든 확인 업무",workType:null,expectedRevision:1,childKind:"dot"});
    const map=await connect(page,"staff",workflowSqlService());
    const stage=extra+"/stage:"+step, child=extra+"/child:0";
    let panel=await selectPair(map,stage,child);
    const line=map.locator('path.work-map-line[data-link-kind="recorded"][data-parent-id="duty:'+stage+'"][data-child-id="duty:'+child+'"]');
    await expect(line).toHaveCount(0);
    await panel.getByRole("button",{name:"이 단계에 업무 연결"}).click();
    await expect(line).toHaveCount(1);
    panel=await selectPair(map,extra,expense);
    await panel.getByRole("button",{name:"띠 업무 관계 설정"}).click();
    const bandEditor=map.getByRole("form",{name:"띠 업무 연결",exact:true});
    await expect(bandEditor.getByLabel("출발 띠 업무")).toHaveValue(extra);
    await expect(bandEditor.getByLabel("대상 띠 업무")).toHaveValue(expense);
    await bandEditor.getByRole("button",{name:"연결 저장"}).click();
    await expect(map.locator('path.work-map-line[data-link-kind="related"][data-parent-id="duty:'+extra+'"][data-child-id="duty:'+expense+'"]')).toHaveCount(1);
  } finally {await db.close();}
});
