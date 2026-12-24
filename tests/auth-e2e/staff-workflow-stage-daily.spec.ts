import { expect, test } from "@playwright/test";
import { seoulToday } from "../../src/directory-presentation";
import { dutyDateAdd } from "../../src/staff-duty-progress";
import { emptyDutyMetadata } from "../../src/shared-duty-metadata";
import { accessFixtureIds as ids } from "../account-access-route-fixture";
import { expandCalendarStage, openCalendarRecord, scenario, seedCase, seedStep, staffName } from "./staff-workflow-fixture";

test("새 띠의 단계 점을 매일 반복으로 지정하고 초안과 저장 요청을 비교한다", async ({page})=>{
  test.setTimeout(100_000);
  await scenario(page,"operator",[]);
  page.setDefaultTimeout(24_000);
  const create = "**/rest/v1/rpc/portal_staff_workflow_create_with_dot_plans_v1";
  // Stop at the local fixture boundary. No write is retried on an unconfirmed response.
  await page.route(create, route => route.fulfill({status:503,json:{message:"temporary offline"}}));
  await page.goto("/?view=common-staff-duties");
  await page.getByRole("button",{name:"이 날짜에 업무 등록"}).click();
  const editor = page.getByRole("dialog",{name:"새 업무",exact:true});
  await editor.getByRole("textbox",{name:"업무 명",exact:true}).fill("합성 운영 확인");
  await editor.getByRole("button",{name:/^진행 단계·점 업무/}).click();
  await editor.getByRole("button",{name:"새로 설계"}).click();
  await editor.getByRole("button",{name:/^1단계 펼치기/}).click();
  const plan = editor.locator("[data-workflow-stage-plan]").first();
  await plan.locator(":scope > summary").click();
  await plan.getByRole("button",{name:/1단계 .* 추가/}).click();
  await plan.getByRole("textbox",{name:/1단계 1번 .*명/}).fill("검토");
  await plan.getByText("점 업무 일정·협조",{exact:true}).click();
  await plan.getByLabel("일정 구분").selectOption("daily");
  const today = seoulToday();
  await expect(plan.getByLabel("시작일")).toHaveValue(today);
  await expect(plan.getByLabel("종료일 (포함)")).toHaveValue(today);
  await editor.getByRole("button",{name:"초안 적용",exact:true}).click();
  const preview = editor.locator(".duty-create-review");
  await preview.locator("summary").press("Enter");
  await expect(preview).toContainText("매일");
  const sent = page.waitForRequest(create);
  await editor.getByRole("button",{name:"저장",exact:true}).click();
  const command = (await sent).postDataJSON().p_command;
  const step = command.steps[0], dot = step.subtasks[0];
  expect(dot).toMatchObject({title:"검토",recurrence:"repeat",done:false});
  expect(command.dotPlans).toEqual([{stepKey:step.key,dotKey:dot.key,occurrenceOn:null,startOn:today,
    dueOn:today,assigneeId:null,note:"",daily:true}]);
  await expect(editor).toBeVisible();
});

test("기존 단계 점을 매일 반복으로 전환하고 어제와 오늘을 따로 완료·취소한다", async ({page})=>{
  const today = seoulToday(), yesterday = dutyDateAdd(today,-1), tomorrow = dutyDateAdd(today,1);
  const task = seedCase(false);
  const dot = {key:"review", title:"합성 로드맵 검토", important:false, done:false};
  task.steps[0].subtasks = [dot];
  task.dueOn = tomorrow;
  const days = [yesterday,today,tomorrow].map((date,i)=>({
    id: "98000000-0000-4000-8000-00000000001"+i, caseId:task.id, dutyId:task.dutyId, caseTitle:task.title,
    stepKey: seedStep.key, stepTitle: seedStep.title, dotKey: dot.key, dotTitle: dot.title,
    occurrenceOn:date,startOn:date,dueOn:date,daily:true,requesterId:task.assigneeId,requesterName:staffName,
    assigneeId:null,assigneeName:null,note:"",response:"",done:false,revision:1,checkedWithStage:false,
    canManage:true,canWork:true,metadata:emptyDutyMetadata,files:[],sharedFiles:[],
  }));
  let created = false;
  const writes:string[] = [];
  await scenario(page,"staff",[task],{
    flowRpc:route=>route.fulfill({json:{links:[],handoffs:[],recipients:[{id:ids.operator,name:"합성 협조자",team:"행정팀"}]}}),
    calendarOverrides:new Map([[task.dutyId,{visibility:"private",calendar:{
      startOn:yesterday,importance:"normal",color:null,recurring:false,
    }}]]),
    dotPlanRpc:async(route,rpc)=>{
      const {p_command:cmd,p_mode:mode}=route.request().postDataJSON();
      if (rpc==="portal_staff_workflow_dot_plans_v1")
        return route.fulfill({json:{rows:created && mode==="case" ? days : []}});
      if (cmd.op==="saveDaily") {
        expect(created).toBe(false);
        expect(cmd).toEqual({op:"saveDaily",caseId:task.id,stepKey:seedStep.key,dotKey:dot.key,
          expectedRevision:0,startOn:yesterday,dueOn:tomorrow,assigneeId:null,note:""});
        created=true;
        return route.fulfill({json:{id:days[0].id}});
      }
      const row = days.find(item=>item.id===cmd.id)!;
      expect(cmd).toEqual({op:"setDone",id:row.id,expectedRevision:row.revision,done:!row.done});
      row.revision++;
      row.done=cmd.done;
      writes.push(row.occurrenceOn);
      return route.fulfill({json:{id:row.id}});
    },
  });
  page.setDefaultTimeout(14_000);
  await page.setViewportSize({width:1149,height:909});
  const drawer = await openCalendarRecord(page,task.title);
  const stage = await expandCalendarStage(drawer,seedStep.key);
  await stage.getByRole("button",{name:"점 업무 더보기 · "+dot.title}).click();
  await stage.getByRole("menuitem",{name:"일정·매일 반복 · "+dot.title}).click();
  const editor = page.getByRole("dialog",{name:"점 업무 일정·협조"});
  await editor.getByLabel("일정 구분").selectOption("daily");
  await expect(editor.getByRole("status")).toContainText("매일 3회");
  await editor.getByLabel("시작일").fill(dutyDateAdd(yesterday,-1));
  await expect(editor.getByRole("button",{name:"매일 반복 저장"})).toBeDisabled();
  await editor.getByLabel("시작일").fill(yesterday);
  await editor.getByLabel("협조 담당자").selectOption(ids.operator);
  const message = editor.getByLabel("협조 요청 내용");
  await message.fill("합성 점검 요청");
  const send = editor.getByRole("button",{name:"매일 협조 요청"});
  const confirm = editor.getByRole("checkbox",{name:/합성 협조자님에게 날짜별 협조 3건/});
  await expect(send).toBeDisabled();
  await confirm.check();
  await expect(send).toBeEnabled();
  await message.fill("합성 점검 요청 변경");
  await expect(confirm).not.toBeChecked();
  await expect(send).toBeDisabled();
  await editor.getByLabel("협조 담당자").selectOption("");
  await editor.getByRole("button",{name:"매일 반복 저장"}).click();
  const controls = stage.getByRole("region",{name:dot.title+" 날짜별 완료"});
  await expect(controls).toBeVisible();
  await expect(stage.getByRole("button",{name:"점 업무 완료 · "+dot.title,exact:true})).toHaveCount(0);
  await page.setViewportSize({width:320,height:840});
  expect(await controls.evaluate(el=>el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(2);
  const select = controls.getByRole("combobox");
  await expect(select).toHaveValue(today);
  await select.selectOption(yesterday);
  await controls.getByRole("button",{name:dot.title+" · "+yesterday+" 완료"}).click();
  await expect(controls).toContainText("1/3일 완료");
  await select.selectOption(today);
  await controls.getByRole("button",{name:dot.title+" · "+today+" 완료",exact:true}).click();
  await expect(controls).toContainText("2/3일 완료");
  await controls.getByRole("button",{name:dot.title+" · "+today+" 완료 취소"}).click();
  await expect(controls).toContainText("1/3일 완료");
  await select.selectOption(tomorrow);
  await expect(controls.getByRole("button")).toBeDisabled();
  expect(days.map(day=>day.done)).toEqual([true,false,false]);
  expect(writes).toEqual([yesterday,today,today]);
  expect(task.status).toBe("open");
});
