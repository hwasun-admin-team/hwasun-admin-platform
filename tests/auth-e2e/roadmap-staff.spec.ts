import { randomUUID } from "node:crypto";
import { expect, test } from "@playwright/test";
import { accessFixtureIds as ids } from "../account-access-route-fixture";
import { setupRoadmapCalendarDatabase } from "../roadmap-calendar-db.fixture";
import { db } from "../staff-workflow-db-fixture";
import { scenario } from "./staff-workflow-fixture";
import { workflowSqlService } from "./staff-workflow-sql-route";

test("일반 직원이 기관 과제를 맡고 주별로 등록한 후 달력에서 점을 완료하고 취소한다", async ({page},info)=>{
  test.setTimeout(100_000);
  await page.setViewportSize({width:1149,height:909});
  await page.clock.setFixedTime(new Date("2026-12-21T01:00:00Z"));
  const {project,operator,staff}=ids;
  const title="캘린더 업무 등록 및 사용 테스트";
  const item={id:"guide-4",categoryId:"area-1",title,idea:"점 업무와 띠 업무 간의 연결 관계를 지도에서 확인합니다.",
    team:"",assigneeId:"",status:"구상",dueOn:"",priority:"우선"};
  await setupRoadmapCalendarDatabase();
  try{
    await db.query("insert into public.portal_projects values ($1)",[project]);
    await db.query("insert into auth.users values($1),($2)",[operator,staff]);
    await db.query("insert into public.portal_memberships values($1,$2,'coordinator')",[project,operator]);
    await db.query("insert into public.portal_foundation_operators values($1,$2,true)",[project,operator]);
    await db.query("insert into public.portal_operator_records values($1,$2,'담당 A','active')",[project,operator]);
    await db.query("insert into public.portal_access_accounts values($1,$2,'담당 B','staff','active',false)",[project,staff]);
    const service=workflowSqlService();
    await service.run(operator,"select public.portal_roadmap_sheet_v1($1,$2,0,$3) result",[project,operator,
      {categories:[{id:"area-1",title:"업무 관리"}],items:[item,{...item,id:"own",title:"다른 사람만 맡은 과제",assigneeId:operator},
        {...item,id:randomUUID(),team:"교육팀",title:"새 학기 강의실별 교구와 보조기기의 작동 상태 점검 기록 정리"}]}]);
    await scenario(page,"staff",[]);
    await service.attachRpcs(page,staff,["portal_roadmap_progress_v1","portal_roadmap_plan_create_v1","portal_roadmap_staff_v1",
      "portal_staff_duty_list_v1","portal_staff_workflow_list_v1","portal_staff_workflow_get_v1","portal_staff_workflow_dot_plans_v1"]);
    await page.getByRole("tab",{name:"1월 로드맵"}).click();
    const enter=page.getByRole("button",{name:"기관 과제 맡기"});
    await enter.click();
    const board=page.getByRole("region",{name:"기관 과제 선택"});
    const my=board.getByRole("button",{name:"내가 맡기"});
    await expect(my).toBeEnabled();
    await expect(board).not.toContainText("다른 사람만 맡은 과제");
    await board.screenshot({path:info.outputPath("staff.png")});
    await my.press("Enter");
    const form=board.getByRole("form",{name:"주차별 계획 작성"});
    await form.getByLabel("완료 기준").fill("등록 방법과 점검 결과를 한 장으로 정리한다.");
    for(const [i,label] of ["일정 대조","업무 지도 연결 확인","협조 알림 검증","한 장짜리 사용 안내서 정리"].entries()){
      await form.getByLabel((i+1)+"주차 할 일").fill(label);
    }
    await page.setViewportSize({width:320,height:800});
    expect(await page.evaluate(()=>document.documentElement.scrollWidth-innerWidth)).toBeLessThanOrEqual(1);
    await board.screenshot({path:info.outputPath("staff-plan-mobile.png")});
    await form.getByRole("button",{name:"내 캘린더에 등록"}).click();
    const link=board.getByRole("link",{name:/내 캘린더에서 열기/});
    await expect(link).toBeVisible();
    const href=await link.getAttribute("href");
    const result=await service.run<{rows:{id:string;caseId:string;revision:number}[]}>(staff,
      "select public.portal_staff_workflow_dot_plans_v1($1,$2,'mine') result",[project,staff]);
    const dots=result.rows;
    expect(dots).toHaveLength(4);
    expect(href).toContain(dots[0].caseId);
    const detail=board.getByRole("region",{name:"선택한 기관 과제"});
    await expect(detail).toContainText("점 업무 0/4 · 0%");
    for(const [index,done] of [true,false].entries()){
      await service.run(staff,"select public.portal_staff_workflow_dot_plan_command_v1($1,$2,$3,$4) result",
        [project,staff,randomUUID(),{op:"setDone",id:dots[0].id,done,expectedRevision:dots[0].revision+index}]);
      await page.evaluate(()=>window.dispatchEvent(new Event("focus")));
      await expect(detail).toContainText(done?"점 업무 1/4 · 25%":"점 업무 0/4 · 0%");
    }
    await page.reload();
    await expect(enter).toHaveAttribute("aria-pressed","true");
    await expect(link).toHaveAttribute("href",href!);
    await page.goto(href!);
    await expect(page.getByRole("dialog",{name:title,exact:true})).toBeVisible();
  }finally{ await db.close(); }
});
