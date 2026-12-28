import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { expect,test,type Page } from "@playwright/test";
import { scenario,seedCase } from "./staff-workflow-fixture";
import { defaultSharedDutyCalendar, type SharedDuty } from "../../src/shared-staff-duty-api";
import { accessFixtureIds as ids } from "../account-access-route-fixture";
import { asActor, db, openStaffWorkflowDatabase, owner, project } from "../staff-workflow-db-fixture";

const date="2026-12-28";
const names=["회의 준비","업무 확인","자료 회수","회의 준비","교육청 물품 지원","중간 추가"];
const rows=names.map((title,i)=>{
  const id=randomUUID();
  return {...seedCase(false),id,dutyId:id,title,dueOn:date};
});
const calendarOverrides=new Map<string,Partial<SharedDuty>>(rows.map((row,i)=>[row.id,{
  structure:{section:"교육",checklist:[],workType:null},visibility:"private",
  calendar:{...defaultSharedDutyCalendar,importance:"high",startTime:"0"+(i+2)+":00",endTime:"17:00"}
}]));
const agenda=(page:Page)=>page.locator(".shared-duty-calendar-agenda");
const ordered=(page:Page)=>agenda(page).locator("[data-agenda-task]").evaluateAll(items=>items.map(n=>n.getAttribute("data-agenda-task")));
const move=(page:Page,id:number)=>agenda(page).locator('[data-agenda-task="'+rows[id].id+'"] .day-move');
const edit=(page:Page)=>agenda(page).getByRole("button",{name:/내 처리 순서 (정하기|변경)/});
const order=(...indexes:number[])=>indexes.map(i=>rows[i].id);

test("개인 처리 순서 · 5건, 같은 이름, 추가, 두 창 충돌, 재접속, 자동 정렬",async({page,browser})=>{
  test.setTimeout(105000);
  await openStaffWorkflowDatabase();
  await db.exec(readFileSync("supabase/migrations/20261228010309_staff_duty_day_orders.sql","utf8"));
  let jobs=Promise.resolve();
  async function open(p:Page,count=5) {
    await p.clock.setFixedTime(new Date(date+"T01:00:00Z"));
    const state=await scenario(p,"staff",rows.slice(0,count),{calendarOverrides});
    await p.route("**/rest/v1/rpc/portal_staff_duty_day_order_v1",async route=>{
      const body=route.request().postDataJSON();
      expect(body.p_project_id).toBe(ids.project);
      expect(body.p_expected_actor_id).toBe(ids.staff);
      jobs=jobs.then(async()=>{
        try {
          const result=await asActor(owner,"select public.portal_staff_duty_day_order_v1($1,$2,$3,$4,$5) result",
            [project,owner,body.p_day,body.p_expected_revision,body.p_keys]);
          await route.fulfill({json:result});
        } catch(e) {
          if (!String(e).includes("staff_day_order_conflict")) throw e;
          await route.fulfill({status:409,json:{code:"40001",message:"staff_day_order_conflict"}});
        }
      });
      await jobs;
    });
    await p.reload();
    await edit(p).click();
    await expect(move(p,4).locator(".day-grip")).toBeEnabled();
    return state;
  }
  const other=await browser.newPage({viewport:{width:360,height:844}});
  const later=await browser.newPage({viewport:{width:390,height:844}});
  try {
    await page.setViewportSize({width:320,height:820});
    const main=await open(page);
    const stale=await open(other);
    expect(await ordered(page)).toEqual(order(0,1,2,3,4));
    await move(page,4).getByText("맨 위").click();
    await expect.poll(()=>ordered(page)).toEqual(order(4,0,1,2,3));
    await move(other,1).getByText("맨 위").click();
    await expect(agenda(other).getByText(/다른 창에서 순서를/)).toBeVisible();
    await agenda(other).getByRole("button",{name:"다시 불러오기"}).click();
    await expect.poll(()=>ordered(other)).toEqual(order(4,0,1,2,3));
    await page.reload();
    await expect.poll(()=>ordered(page)).toEqual(order(4,0,1,2,3));
    const extra=await open(later,6);
    await move(later,5).locator(".day-grip").press("ArrowUp");
    await expect.poll(()=>ordered(later)).toEqual(order(4,0,1,2,5,3));
    await move(later,5).getByText("위",{exact:true}).click();
    await expect.poll(()=>ordered(later)).toEqual(order(4,0,1,5,2,3));
    await later.reload();
    await expect.poll(()=>ordered(later)).toEqual(order(4,0,1,5,2,3));
    await agenda(later).getByText("자동 정렬 복원").click();
    await expect.poll(()=>ordered(later)).toEqual(order(0,1,2,3,4,5));
    await edit(later).click();
    await move(later,1).locator(".day-grip").dragTo(move(later,0).locator(".day-grip"));
    await expect.poll(()=>ordered(later)).toEqual(order(1,0,2,3,4,5));
    await later.reload();
    await expect.poll(()=>ordered(later)).toEqual(order(1,0,2,3,4,5));
    for(const p of [page,other,later]) expect(await p.evaluate(()=>document.documentElement.scrollWidth-innerWidth)).toBeLessThanOrEqual(1);
    expect([...main.commands,...stale.commands,...extra.commands]).toEqual([]);
  } finally { await other.close(); await later.close(); await db.close(); }
});
