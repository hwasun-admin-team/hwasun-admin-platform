import { expect, test, type Page } from "@playwright/test";
import { seoulToday } from "../../src/directory-presentation";
import { defaultSharedDutyCalendar, type SharedDuty } from "../../src/shared-staff-duty-api";
import type { WorkflowCreate } from "../../src/staff-workflow-model";
import type { StageHelpCommand, StageHelpRequest } from "../../src/staff-workflow-stage-help-api";
import { accessFixtureIds as ids } from "../account-access-route-fixture";
import { activeId, managerName, openCalendarRecord, scenario, seedCase, seedStep, staffName } from "./staff-workflow-fixture";

const copyId = "98000000-0000-4000-8000-000000000987";
const month = seoulToday().slice(0, 8), sourceDay = month + "11", targetDay = month + "25";
const completedDot = { key:"prior-check", title:"합성 정산서 대조", important:true, done:true, evidenceHint:"원본 정산서" };
const work = { ...seedCase(false), title: "합성 정기 정산", dueOn: sourceDay, category:"general" as const, basisVersion:"general-v1",
  steps:[{...seedStep,status:"done" as const, note:"지난 정산 내역", subtasks:[completedDot]}] };
const copyTitle = work.title + " (1)";
const prior: StageHelpRequest = {
  id: "98000000-0000-4000-8000-000000000988", caseId: activeId, caseTitle: work.title,
  stepKey: seedStep.key, stepTitle: seedStep.title, senderId: ids.staff, senderName: staffName,
  recipientId: ids.operator, recipientName: managerName, material: "합성 정산서", note: "정산 자료를 확인해 주세요.",
  state: "answered", canPostMessage: true, response: "합성 과거 답변", requestedAt: month + "11T01:00:00Z", answeredAt: month + "11T03:00:00Z",
  resolvedAt: null, resolverName: null, canAnswer: false, canResolve: true, canOpenCase: true,
  files: [{ id: "98000000-0000-4000-8000-000000000989", caseId: activeId, kind: "material",
    stepKey: seedStep.key, name: "prior-only.txt", mime: "text/plain", size: 20, sha256: "a".repeat(64),
    uploadedAt: month + "11T02:00:00Z", uploaderName: managerName }],
};

async function copyWithHistory(page: Page, eligible = true, multiple = false, variant: "direct"|"inline"|"form" = "direct", reviewRequests = true) {
  await page.setViewportSize({ width: 1149, height: 909 });
  const original: SharedDuty = {
    id: activeId, title: work.title, dueOn: sourceDay, assignedAt: month + "08T02:00:00Z",
    assignedByName: staffName, assignedByMe: true, assigneeId: ids.staff, assigneeName: staffName, visibility: "team",
    revision: 1, completedAt: null, completedByName: null, structure: null,
    calendar: { ...defaultSharedDutyCalendar, importance: "low", bandScope: "education" },
  };
  const tasks = [original], writes: string[] = [], requests: StageHelpCommand[] = [];
  const reads = new Set<string>();
  const incoming = { ...prior, id: "98000000-0000-4000-8000-000000000990", senderId: ids.operator, senderName: managerName,
    recipientId: ids.staff, recipientName: staffName, note: "합성 다른 직원이 보낸 요청", files: [], canResolve: false };
  await page.route("**/rpc/portal_staff_duty_defaults_get_v1", route =>
    route.fulfill({ json: { role: "education", boardRoleId: "educator", overrides: [] } }));
  await page.route("**/rpc/portal_staff_duty_board_get_v1", route => route.fulfill({ json: { board: null } }));
  const fixture = await scenario(page, "staff", [work], {
    calendarOverrides: new Map([[activeId, original]]),
    helpAlertsRpc: route => route.fulfill({ json: { count: 0, alerts: [] } }),
    helpRpc: async (route, rpc) => {
      const body = route.request().postDataJSON();
      if (rpc === "portal_staff_workflow_help_count_v1") return route.fulfill({ json: 0 });
      if (rpc === "portal_staff_workflow_help_ack_v1") {
        writes.push("ack");
        return route.fulfill({ json: true });
      }
      if (rpc === "portal_staff_workflow_help_v1") {
        if (tasks.length === 2 && body.p_case_id === activeId) reads.add("prior-help");
        if (body.p_help_id === prior.id) reads.add("thread");
        if (tasks.length === 2 && !body.p_case_id && !body.p_help_id) reads.add("inbox");
        const rows = [incoming, prior];
        if (multiple) rows.push({ ...prior, id: "98000000-0000-4000-8000-000000000992", note: "추가 내역도 확인해 주세요." });
        return route.fulfill({ json: rows.filter(row =>
          (!body.p_case_id || body.p_case_id === row.caseId) && (!body.p_help_id || body.p_help_id === row.id)) });
      }
      expect(rpc).toBe("portal_staff_workflow_help_command_v1");
      writes.push("help");
      requests.push(body.p_command);
      return route.fulfill({ json: { id: "98000000-0000-4000-8000-000000000991" } });
    },
    dotPlanRpc: async (route, rpc) => {
      expect(rpc).toBe("portal_staff_workflow_dot_plans_v1");
      if (tasks.length === 2 && route.request().postDataJSON().p_mode === "mine") reads.add("plans");
      return route.fulfill({ json: { rows: [] } });
    },
    flowRpc: async (route, rpc) => {
      expect(rpc).toBe("portal_staff_workflow_flow_v1");
      const fresh = route.request().postDataJSON().p_case_id === copyId;
      if (fresh) reads.add("recipients");
      const recipients = fresh && eligible ? [{ id: ids.operator, name: managerName, team: "행정팀" }] : [];
      return route.fulfill({ json: { links: [], handoffs: [], recipients } });
    },
  });
  await page.route("**/rpc/portal_staff_duty_list_v1", route => route.fulfill({ json: {
    canManage: false, actorName: staffName, actorTeam: "교육팀", assignees: [], tasks,
  } }));
  await page.route("**/rpc/portal_staff_calendar_copy_v1", async route => {
    const body = route.request().postDataJSON();
    expect(body).toMatchObject({p_source_id:activeId,p_source_revision:work.revision,p_expected_actor_id:ids.staff,p_project_id:ids.project});
    const command: WorkflowCreate = body.p_command;
    expect(command.op).toBe("create");
    writes.push(command.op);
    expect(command.task).toMatchObject({ assigneeId: ids.staff, title: copyTitle, dueOn: targetDay, visibility: "private",
      metadata:{leadTeam:"교육팀"}, calendar: { importance: "low", bandScope: "education", color:"#fff8aa", recurring: false }, structure: { checklist: [] } });
    for (const key of ["coAssigneeIds", "referenceFiles", "linkToStage", "boardSource"]) expect(command.task).not.toHaveProperty(key);
    expect(command.steps[0]).toMatchObject({key:seedStep.key,title:variant==="direct"?seedStep.title:"바꾼 준비 단계",subtasks:[{...completedDot,
      ...(variant!=="direct" && {title:"바꾼 정산서",evidenceHint:"새 정산 자료"}),done:false}]});
    expect(command.steps[0]).not.toHaveProperty("note");
    for (const hidden of [prior.note,prior.response,prior.files[0].name]) expect(JSON.stringify(command)).not.toContain(hidden);
    tasks.push({ ...command.task, id: copyId, assignedAt: original.assignedAt, assignedByName: staffName, assignedByMe: true,
      assigneeName: staffName, structure: command.task.structure ?? null, completedAt: null, completedByName: null, revision: 1 });
    fixture.cases.set(copyId, { ...seedCase(false), id: copyId, dutyId: copyId, title: command.task.title, dueOn: targetDay,
      category: command.category, year: command.year, basisVersion: command.basisVersion,
      steps: command.steps.map(step => ({ ...step, status: "pending", note: "", followUpOn: null })) });
    return route.fulfill({ json: { id: copyId, revision: 1 } });
  });
  await page.route("**/rpc/portal_staff_calendar_origin_v1", route =>
    route.fulfill({json:{sourceId:route.request().postDataJSON().p_case_id === copyId ? activeId : null}}));
  await page.route("**/rpc/portal_staff_workflow_help_messages_v1", async route => {
    // The calendar independently prefetches message counts for visible inbox items.
    if (route.request().postDataJSON().p_help_id !== prior.id) return route.fulfill({ json: [] });
    reads.add("messages");
    return route.fulfill({json:[{id:"98000000-0000-4000-8000-000000000995",helpId:prior.id,senderId:ids.operator,
      senderName:managerName,body:"보관함 원본 대화",fileId:null,createdAt:month+"11T02:30:00Z"}]});
  });
  for (const rpc of ["portal_staff_duty_command_v1","portal_staff_workflow_command_v1"]) {
    await page.route("**/rpc/" + rpc, async route => {
      writes.push(route.request().postDataJSON().p_command.op);
      throw new Error("Unexpected separate duty or workflow write");
    });
  }
  await page.route("**/rpc/portal_staff_workflow_get_v1", async route => {
    const id = route.request().postDataJSON().p_case_id;
    if (id === copyId) reads.add("case");
    if (id === activeId && tasks.length === 2) return route.fulfill({json:{case:work,canEdit:true,canManage:false,workCompletedAt:null,
      history:[{action:"step",stepKey:seedStep.key,note:"합성 처리 내역",recordedAt:month+"11T04:00:00Z",actorName:staffName,
        previousStatus:"active",resultingStatus:"done",completedDots:[completedDot.key]}]}});

    return route.fallback();
  });

  const rail = page.getByRole("complementary", { name: "자주 쓰는 업무" });
  await page.locator('[data-shared-calendar-date="' + targetDay + '"]').click();
  await rail.locator(".shared-calendar-quick-item").filter({ hasText: work.title }).press("Enter");
  await rail.getByRole("button", { name: /에 복사$/ }).click();
  const review = page.getByRole("dialog", { name: "업무 등록 확인" });
  await expect(review.locator("time")).toHaveAttribute("datetime", targetDay);
  await expect(review.getByRole("heading", { name: copyTitle, exact: true })).toBeVisible();
  if (variant!=="direct") {
    if (variant==="inline") await page.setViewportSize({width:320,height:720});
    await review.getByRole("button",{name:"새 사본 구성 변경",exact:true}).press("Enter");
    await review.getByLabel("1단계 이름",{exact:true}).fill("바꾼 준비 단계");
    await review.getByLabel("1단계 점 업무 1 이름",{exact:true}).fill("바꾼 정산서");
    await review.getByRole("button",{name:"1단계 점 업무 1 자료",exact:true}).press("Enter");
    await review.getByLabel("1단계 점 업무 1 자료 안내",{exact:true}).fill("새 정산 자료");
    expect(await review.evaluate(node=>node.scrollWidth-node.clientWidth)).toBeLessThanOrEqual(1);
  }
  if (variant==="form") {
    await review.getByRole("button",{name:"상세 설정 후 새 업무 등록"}).click();
    const form = page.getByRole("dialog",{name:"새 업무",exact:true});
    await form.getByRole("button",{name:"저장",exact:true}).click();
  } else await review.getByRole("button", { name: "새 업무 바로 등록" }).click();
  const drawer = page.getByRole("dialog", { name: "이전 협조 요청" });
  const banner=page.getByRole("region",{name:"복사한 업무"});
  await expect(banner).toBeVisible();
  await expect(drawer).toHaveCount(0);
  await expect(banner.getByRole("button",{name:"복사한 업무 열기"})).toBeVisible();
  expect(await banner.evaluate(node=>node.scrollWidth-node.clientWidth)).toBeLessThanOrEqual(1);
  if (!reviewRequests) return {drawer,writes,requests,reads};
  await banner.getByRole("button",{name:/이전 협조 요청 .*건/}).click();
  await expect(drawer.getByRole("button", { name: "이전 요청 검토" })).toBeVisible();
  await expect(drawer).toContainText(prior.note);
  for (const hidden of [incoming.note, prior.response, prior.files[0].name]) await expect(drawer).not.toContainText(hidden);
  expect(reads.has("inbox")).toBe(true);
  expect(reads.has("plans")).toBe(true);
  expect(reads.has("recipients")).toBe(false);
  expect(reads.has("case")).toBe(false);
  expect(writes).toEqual(["create"]);
  return { drawer, writes, requests, reads };
}

for (const variant of ["inline","form"] as const) {
  test("이름과 자료 안내를 변경해도 원본 단계와 점 업무의 연결 키를 유지한다 · "+variant, async({page})=>{
    const {writes}=await copyWithHistory(page,true,false,variant);
    expect(writes).toEqual(["create"]);
  });
}

test("등록 직후 원본 요청을 보내지 않고 복사한 업무의 다음 단계로 이동한다", async ({page})=>{
  const {writes}=await copyWithHistory(page,true,false,"direct",false);
  await page.getByRole("button",{name:"복사한 업무 열기"}).press("Enter");
  const detail=page.getByRole("dialog",{name:copyTitle,exact:true});
  await expect(detail.getByRole("group",{name:"다음 할 일"})).toBeVisible();
  await expect(detail.getByRole("button",{name:"업무 도구",exact:true})).toBeVisible();
  await expect(detail.locator(".calendar-copy-history")).toBeVisible();
  expect(writes).toEqual(["create"]);
});

test("점 업무 복사만 유지하면 이전 협조 요청을 보내거나 새 진행 단계를 만들지 않는다", async ({ page }) => {
  const { drawer, writes } = await copyWithHistory(page);
  await drawer.getByRole("button", { name: "복사만 유지" }).click();
  await expect(drawer).toHaveCount(0);
  expect(writes).toEqual(["create"]);
});

test("복사한 업무의 보관함에서 이전 단계와 협조 대화를 읽기 전용으로 조회한다", async ({page}) => {
  const {drawer,writes,reads} = await copyWithHistory(page);
  await drawer.getByRole("button", {name:"복사만 유지"}).click();
  await expect(drawer).toHaveCount(0);
  await page.locator('[data-shared-calendar-date="' + targetDay + '"]').click();
  const detail = await openCalendarRecord(page, copyTitle);
  const archive = detail.locator(".calendar-copy-history");
  await expect(archive).toBeVisible();
  await expect(archive).not.toContainText(prior.note);
  expect(reads.has("prior-help")).toBe(false);
  await archive.getByText("과거 기록 보관함").click();
  await archive.getByText(/단계와 점 업무 · 1\/1단계 완료/).click();
  await expect(archive.getByText("완료 · " + completedDot.title)).toBeVisible();
  await archive.getByText(/처리 이력 1건/).click();
  await expect(archive.getByText("합성 처리 내역")).toBeVisible();
  await archive.getByText(/이전 대화와 협조 기록 2건/).click();
  expect(reads.has("thread")).toBe(false);
  await archive.locator("summary").filter({hasText:staffName+" → "+managerName}).click();
  for (const text of [prior.note,prior.response,"보관함 원본 대화",prior.files[0].name]) await expect(archive.getByText(text)).toBeVisible();
  await expect(archive.getByRole("textbox")).toHaveCount(0);
  expect(reads.has("thread")).toBe(true);
  expect(reads.has("messages")).toBe(true);
  expect(writes).toEqual(["create"]);
});

test("복사한 점 업무에서 단계를 다시 고르고 명시적으로 보낼 때만 새 협조 요청을 전송한다", async ({ page }) => {
  const { drawer, writes, requests, reads } = await copyWithHistory(page);
  await drawer.getByRole("button", { name: "이전 요청 검토" }).click();
  const stage = drawer.getByRole("combobox", { name: "요청 단계" });
  await expect(stage).toHaveValue(seedStep.key);
  await stage.selectOption("run");
  await expect(drawer.getByRole("button", { name: managerName + " 제외" })).toBeVisible();
  await expect(drawer.getByRole("textbox", { name: "요청할 자료" })).toHaveValue(prior.material!);
  const message = drawer.getByRole("textbox", { name: "요청 내용" });
  await expect(message).toHaveValue(prior.note);
  expect(reads.has("case")).toBe(true);
  expect(reads.has("recipients")).toBe(true);
  expect(writes).toEqual(["create"]);
  const note = "25일 정산 자료를 확인해 주세요.";
  await message.fill(note);
  await drawer.getByRole("button", { name: "요청 보내기" }).click();
  await expect(drawer).toHaveCount(0);
  expect(writes).toEqual(["create", "help"]);
  expect(requests).toEqual([{ op: "request", caseId: copyId, stepKey: "run", recipientId: ids.operator, material: prior.material, note }]);
});

test("여러 요청 중 하나를 보낸 뒤 나머지 요청은 보내지 않고 마칠 수 있다", async ({ page }) => {
  const { drawer, writes, requests } = await copyWithHistory(page, true, true);
  await drawer.getByRole("combobox", { name: "검토할 요청" }).selectOption({ index: 1 });
  await drawer.getByRole("button", { name: "이전 요청 검토" }).click();
  await drawer.getByRole("combobox", { name: "요청 단계" }).selectOption("run");
  await expect(drawer.getByRole("button", { name: managerName + " 제외" })).toBeVisible();
  await drawer.getByRole("button", { name: "요청 보내기" }).click();
  await expect(drawer).toContainText("남은 요청도 검토할까요?");
  await expect(drawer).toContainText(prior.note);
  await drawer.getByRole("button", { name: "검토 마치기" }).click();
  await expect(drawer).toHaveCount(0);
  expect(writes).toEqual(["create", "help"]);
  expect(requests[0]).toMatchObject({ caseId: copyId, note: "추가 내역도 확인해 주세요." });
});

test("이전 수신자가 현재 권한 목록에 없으면 자동 선택과 전송을 막는다", async ({ page }) => {
  const { drawer, writes, reads } = await copyWithHistory(page, false);
  await drawer.getByRole("button", { name: "이전 요청 검토" }).click();
  await drawer.getByRole("combobox", { name: "요청 단계" }).selectOption("run");
  await expect(drawer).toContainText("이전 담당자는 현재 선택할 수 없습니다");
  await expect(drawer.getByRole("button", { name: "요청 보내기" })).toBeDisabled();
  expect(reads.has("recipients")).toBe(true);
  expect(writes).toEqual(["create"]);
});
