import { expect, type Page } from "@playwright/test";
import { accessFixtureIds as ids } from "../account-access-route-fixture";
import type { DotMessage, Receipt } from "../../src/work-receipts";
import { staffName, managerName } from "./staff-workflow-fixture";

export async function mockDotReceipt(page:Page,plan:{id:string;dotTitle:string;assigneeId:string;requesterId:string;occurrenceOn?:string|null},actorId:string) {
  const sender=actorId===plan.requesterId;
  const row:Receipt={kind:"dot", id:plan.id,date:plan.occurrenceOn??null,title:plan.dotTitle,
    requesterId:plan.requesterId,recipientId:plan.assigneeId,requesterName:managerName,recipientName:staffName,
    stageName:"진행",parentTitle:"겨울 학기 준비",startDate:null,dueDate:null,seenAt:null,decidedAt:null,
    decision:null,remindAt:null,alert:null,alertAt:null,canDefer:!sender,done:false,canNudge:false,canRespond:!sender,
    canMessage:true,canViewThread:true,turnAt:"2026-12-22T01:00:00Z",revision:0};
  const actions:string[]=[], messages:DotMessage[]=[];
  const controls={row,actions,messages,failNext:false};
  await page.route("**/rest/v1/rpc/portal_staff_work_receipts_v1",async route=>{
    const {p_actor_id,p_project_id,p_command:c}=route.request().postDataJSON();
    expect([p_actor_id,p_project_id]).toEqual([actorId,ids.project]);
    if(c.op==="inbox")return route.fulfill({json:{rows:sender?[]:[row],fromDate:"2026-11-24",toDate:"2026-12-23",nextDate:null}});
    if(c.op!=="list"){
      expect(c).toMatchObject({kind:"dot",id:row.id,recipientId:row.recipientId,date:row.date,expectedTurnAt:row.turnAt});
      if(c.op==="thread")return route.fulfill({json:{messages}});
      expect(c.expectedRevision).toEqual(row.revision);
      if(controls.failNext && c.op==="message"){controls.failNext=false;return route.fulfill({status:400,json:{code:"40001"}});}
      const now=new Date().toISOString();
      actions.push(c.op);
      if(c.op==="beginDifficulty"){
        row.alert=null;row.alertAt=null;row.remindAt=null;
        row.difficultyAt=new Date(Date.now()+10800000).toISOString();
      }else if(c.op==="message"){
        expect(c.messageId).toMatch(/^[a-f0-9-]{36}$/i);
        if(!messages.some(m=>m.id===c.messageId)){
          messages.push({id:c.messageId,body:c.body,authorId:actorId,authorName:sender?managerName:staffName,sentAt:now,kind:sender?"reply":"question"});
          if(!sender){row.decision="question";row.seenAt??=now;row.decidedAt=now;row.difficultyAt=null;}
          row.lastMessageAt=now;row.revision++;
        }
      }else{
        expect(c.op).toBe("respond");row.revision++;row.seenAt??=now;row.decision=c.decision??null;
        if(row.decision){row.decidedAt=now;row.difficultyAt=null;}
      }
    }
    return route.fulfill({json:{rows:[row]}});
  });
  return controls;
}
