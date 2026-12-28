import { test, expect } from "@playwright/test";
import { seoulToday } from "../../src/directory-presentation";
import { defaultSharedDutyCalendar, type SharedDuty } from "../../src/shared-staff-duty-api";
import type { StaffWorkflowFile } from "../../src/staff-workflow-files-api";
import type { WorkflowCreate } from "../../src/staff-workflow-model";
import { activeId, earlierId, material, scenario, seedCase, seedStep, staffName } from "./staff-workflow-fixture";

for (const editor of [false, true]) {
  test("자주 쓰는 업무에서 점 업무 자료를 새 사본에만 첨부 · " + (editor ? "상세 설정 후 새 업무 등록" : "즉시 복사 후 재시도"), async ({page}) => {
    const today = seoulToday();
    const source = { ...seedCase(false), id: earlierId, dutyId: earlierId, dueOn: today,
      steps: [{ ...seedStep, subtasks: [{ key: "proof", title: "검토 자료 확인", done: true, important: false }] }] };
    const base: Partial<SharedDuty> = { assignedAt: today + "T08:00:00+09:00", assignedByMe: true,
      assignedByName: staffName, visibility: "private", revision: 1,
      structure: { section: "교육운영", workType: null, checklist: [] },
      calendar: { ...defaultSharedDutyCalendar, importance: "high" } };
    const files: StaffWorkflowFile[] = [];
    const state = await scenario(page, "staff", [source], {
      files, calendarOverrides: new Map([[earlierId, base], [activeId, base]]),
    });
    const copies: WorkflowCreate[] = [];
    const attempts: string[] = [];
    await page.route("**/rpc/portal_staff_calendar_copy_v1", route => {
      const body = route.request().postDataJSON();
      expect(body.p_source_id).toBe(earlierId);
      const command: WorkflowCreate = body.p_command;
      copies.push(command);
      state.cases.set(activeId, { ...seedCase(false), title: command.task.title, dueOn: today,
        steps: command.steps.map(step => ({ ...step, status: "pending", note: "", followUpOn: null })) });
      return route.fulfill({ json: { id: activeId, revision: 1 } });
    });
    await page.route("**/rpc/portal_staff_workflow_dot_file_prepare_v1", route => {
      const body = route.request().postDataJSON();
      expect(body).toMatchObject({p_case_id:activeId, p_step_key:seedStep.key, p_dot_key:"proof"});
      attempts.push(body.p_file_id);
      if (!editor && attempts.length === 1) return route.fulfill({ status: 500, json: { message: "retry" } });
      return route.fallback();
    });
    const rail = page.getByRole("complementary", { name: "자주 쓰는 업무", exact: true });
    const expand = rail.getByRole("button", { name: "자주 쓰는 업무", exact: true });
    if (await expand.getAttribute("aria-expanded") === "false") await expand.click();
    const item = rail.locator('[data-calendar-quick-task="task:' + earlierId + '"]');
    await item.evaluate(el => el.scrollIntoView({block:"center", behavior:"instant"}));
    await item.press("Enter");
    await rail.locator(".quick-fan").getByRole("button", {name:/에 복사$/}).press("Enter");
    const review = page.getByRole("dialog", {name:"업무 등록 확인"});
    await review.getByRole("button",{name:"새 사본 구성 변경", exact:true}).press("Enter");
    await review.getByRole("button", {name:"1단계 점 업무 1 자료", exact:true}).press("Enter");
    await review.getByLabel("1단계 점 업무 1 새 파일", {exact:true}).setInputFiles(material);
    await expect(review).toContainText(material.name);
    expect(copies).toHaveLength(0);
    expect(attempts).toHaveLength(0);
    if (editor) {
      await review.getByRole("button", {name:"상세 설정 후 새 업무 등록", exact:true}).click();
      const form = page.getByRole("dialog", {name:"새 업무", exact:true});
      await form.getByText("점 업무 새 자료 1건", {exact:true}).click();
      await expect(form).toContainText(material.name);
      await form.getByRole("button", {name:"저장", exact:true}).click();
    } else {
      await review.getByRole("button", {name:"새 업무 바로 등록", exact:true}).click();
      await page.getByRole("button", {name:"남은 자료 다시 등록"}).click();
    }
    await expect(page.getByRole("region", {name:"복사한 업무"})).toBeVisible();
    expect(copies).toHaveLength(1);
    expect(copies[0]).not.toHaveProperty("favoriteUploads");
    expect(copies[0].task).not.toHaveProperty("favoriteUploads");
    expect(attempts).toHaveLength(editor ? 1 : 2);
    expect(new Set(attempts).size).toBe(1);
    expect(files).toMatchObject([{id:attempts[0], caseId:activeId, stepKey:seedStep.key, dotKey:"proof", name:material.name}]);
    expect(state.commands).toEqual([]);
  });
}

test("새 업무에서도 점 자료를 선택·취소할 수 있고 저장된 새 점에만 첨부한다",async({page})=>{
  const state=await scenario(page,"staff",[]);
  let saved:WorkflowCreate|undefined;
  const writes:string[]=[];
  await page.route("**/rpc/portal_staff_workflow_command_v1",route=>{
    const command:WorkflowCreate=route.request().postDataJSON().p_command;
    expect(command.op).toBe("create");
    expect(command.task).toMatchObject({visibility:"private",assigneeId:seedCase(false).assigneeId});
    expect(command.calendarCopy).toBeUndefined();
    expect(JSON.stringify(command)).not.toContain(material.name);
    saved=command;
    writes.push("create");
    state.cases.set(activeId,{...seedCase(false),title:command.task.title,dueOn:seoulToday(),
      steps:command.steps.map(step=>({...step,status:"pending",note:"",followUpOn:null}))});
    return route.fulfill({json:{id:activeId,revision:1}});
  });
  await page.route("**/rpc/portal_staff_workflow_dot_file_prepare_v1",route=>{
    const body=route.request().postDataJSON();
    expect(body).toMatchObject({p_case_id:activeId,p_step_key:saved!.steps[0].key,p_dot_key:saved!.steps[0].subtasks![0].key});
    writes.push("upload");
    return route.fallback();
  });
  await page.getByRole("button",{name:"이 날짜에 업무 등록",exact:true}).click();
  const editor=page.getByRole("dialog",{name:"새 업무",exact:true});
  await editor.getByRole("textbox",{name:"업무 명",exact:true}).fill("새 업무 테스트");
  await editor.getByRole("button",{name:/^진행 단계·점 업무/}).click();
  await editor.getByRole("button",{name:"새로 설계"}).click();
  await editor.getByRole("button",{name:/^1단계 펼치기/}).click();
  const plan=editor.locator("[data-workflow-stage-plan]").first();
  await plan.locator(":scope > summary").click();
  await plan.getByRole("button",{name:/1단계 .* 추가/}).click();
  await plan.getByRole("textbox",{name:/1단계 1번 .*명/}).fill("검토");
  const file=plan.getByLabel("1단계 점 업무 1 새 파일",{exact:true});
  await file.setInputFiles(material);
  await expect(plan).toContainText(material.name);
  await plan.getByRole("button",{name:"선택 취소",exact:true}).click();
  await expect(plan).not.toContainText(material.name);
  await file.setInputFiles(material);
  await expect(plan).toContainText(material.name);
  await editor.getByRole("button",{name:"초안 적용",exact:true}).click();
  expect(writes).toEqual([]);
  await editor.getByRole("button",{name:"저장",exact:true}).click();
  await expect.poll(()=>writes).toEqual(["create","upload"]);
  await expect(editor).toBeHidden();
});
