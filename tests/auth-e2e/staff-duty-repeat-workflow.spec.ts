import { expect, test } from "@playwright/test";
import { seoulToday } from "../../src/directory-presentation";
import { dutyDateAdd } from "../../src/staff-duty-progress";
import type { WorkflowCreate } from "../../src/staff-workflow-model";
import type { SharedDuty } from "../../src/shared-staff-duty-api";
import { accessFixtureIds as ids } from "../account-access-route-fixture";
import { activeId, scenario, seedCase, seedStep, staffName } from "./staff-workflow-fixture";

for (const path of ["add", "edit", "alternate", "again", "suggestion"] as const) {
  test("달력에서 이전 단계와 점 업무를 불러와 새 업무로 저장 · " + path, async ({page}) => {
    await page.setViewportSize({width:1149,height:909});
    const today=seoulToday(), dueOn=dutyDateAdd(today,-3);
    const dot={key:"proof",title:"점검표 확인",evidenceHint:"수업 점검표",done:true,important:true};
    const work={...seedCase(false),title:"합성 교육 기록",dueOn,category:"general" as const,basisVersion:"general-v1",
      steps:[{...seedStep,status:"done" as const,note:"이전 회차 대화",subtasks:[dot]}]};
    const repeat = path==="add" || path==="edit";
    const original:SharedDuty = { id:activeId,title:work.title,dueOn,assigneeId:ids.staff,assigneeName:staffName,
      assignedAt:dueOn+"T00:00:00Z",assignedByName:staffName,assignedByMe:true,visibility:"private",revision:3,
      structure:{section:"교육운영",workType:null,checklist:[]},completedAt:null,completedByName:null,
      calendar:{startOn:null,recurring:repeat,importance:"low",color:null} };
    const fixture=await scenario(page,"staff",[work],{calendarOverrides:new Map([[activeId,original]])});
    const tasks=[original];
    const bareId="98000000-0000-4000-8000-000000000990";
    if (path==="alternate") {
      tasks.push({...original,id:bareId,assignedAt:today+"T00:00:00Z",dueOn:today});
      await page.route("**/rpc/portal_staff_duty_list_v1",route=>route.fulfill({json:{
        canManage:false,actorName:staffName,actorTeam:"교육팀",assignees:[],tasks}}));
      await page.reload();
    }
    const writes:WorkflowCreate[]=[];
    await page.route("**/rpc/portal_staff_calendar_copy_v1",route=>{
      const body=route.request().postDataJSON();
      expect(body).toMatchObject({p_source_id:activeId,p_source_revision:work.revision,p_expected_actor_id:ids.staff});
      writes.push(body.p_command);
      return route.fulfill({json:{id:"98000000-0000-4000-8000-000000000992",revision:1}});
    });
    const rail=page.getByRole("complementary",{name:repeat?"반복 업무":"자주 쓰는 업무",exact:true});
    if (path==="suggestion") {
      await page.locator('[data-shared-calendar-date="'+today+'"]').click();
      await page.getByRole("button",{name:"점 일정 등록",exact:true}).click();
      const picker = page.getByRole("combobox",{name:"다시 등록할 점 업무"});
      await picker.selectOption({label:work.title+" · 교육운영"});
    } else if (repeat) {
      const expand=rail.getByRole("button",{name:"반복 업무",exact:true});
      if (await expand.getAttribute("aria-expanded")==="false") await expand.click();
      await rail.getByRole("button",{name:(path==="edit"?"수정 후 사용 · ":today+"에 추가 · ")+work.title,exact:true}).click();
    } else {
      await rail.locator(".shared-calendar-quick-item").filter({hasText:work.title}).press("Enter");
      await rail.getByRole("button",{name:path==="again"?"새 업무로 다시 등록":/일에 복사$/}).click();
      if (path==="again") {
        const settings=page.getByRole("dialog",{name:"업무 등록 확인",exact:true})
          .getByRole("button",{name:"상세 설정",exact:true});
        await expect(settings).toBeEnabled();
        await settings.press("Enter");
      }
    }
    if (path==="edit" || path==="again" || path==="suggestion") {
      const editor=page.getByRole("dialog",{name:"새 업무",exact:true});
      await expect(editor).toContainText("점 업무 1개");
      await editor.getByRole("button",{name:"저장",exact:true}).click();
    } else {
      const review=page.getByRole("dialog",{name:"업무 등록 확인",exact:true});
      if (path==="alternate") {
        await expect(review.getByRole("button",{name:new RegExp(dueOn+".*진행 단계 포함")})).toHaveAttribute("aria-pressed","true");
        await review.getByRole("button",{name:/단계 없음/}).click();
        await expect(review.locator(".calendar-copy-outline")).toHaveCount(0);
        await review.getByRole("button",{name:new RegExp(dueOn+".*진행 단계 포함")}).click();
      }
      await expect(review).toContainText("점 업무 1개");
      expect(writes).toHaveLength(0);
      await review.getByRole("button",{name:path==="add"?"그대로 등록":"등록",exact:true}).click();
    }
    await expect.poll(()=>writes.length).toBe(1);
    const title = path==="again" || path==="alternate" ? work.title+" (1)" : work.title;
    expect(writes[0].task).toMatchObject({title,visibility:"private",dueOn:today,assigneeId:ids.staff,calendar:{recurring:false}});
    expect(writes[0].steps[0]).toMatchObject({key:seedStep.key,title:seedStep.title,subtasks:[{...dot,done:false}]});
    expect(JSON.stringify(writes)).not.toContain("이전 회차 대화");
    expect(fixture.commands).toEqual([]);
  });
}
