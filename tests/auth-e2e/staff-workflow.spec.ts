import { enterSetting, applySetting } from "./staff-duty-editor-helper";
import { readFile } from "node:fs/promises";
import type { StaffWorkflowFile } from "../../src/staff-workflow-files-api";
import type { WorkflowFlowCommand, WorkflowFlowLink, WorkflowHandoff } from "../../src/staff-workflow-flow";
import { defaultSharedDutyCalendar, type SharedDuty } from "../../src/shared-staff-duty-api";
import { expect, test, type Page, type Route } from "@playwright/test";
import { join } from "node:path";
import { seoulToday } from "../../src/directory-presentation";
import { accessFixtureIds as ids } from "../account-access-route-fixture";
import { activeId, activeTitle, earlierId, earlierNote, earlierTitle, finalFile, managerName, material, expandCalendarStage, openCalendarRecord, openCalendarRelations, openDotMaterials,
  openCalendarTool, openArchiveInbox, recordedAt, scenario, seedCase, seedStep, staffName } from "./staff-workflow-fixture";

const archive = (page: Page) => page.getByRole("region", { name: "공유 업무 보관함", exact: true });
const detail = (page: Page) => page.getByRole("region", { name: "업무 진행과 증빙", exact: true });

async function screenshot(page: Page, filename: string) {
  const dir = process.env.STAFF_WORKFLOW_SCREENSHOTS;
  if (dir) await page.screenshot({ path: join(dir, filename) });
}

async function registerGoal(page: Page, title: string) {
  await page.getByRole("button", { name: "이 날짜에 업무 등록" }).click();
  await page.getByRole("textbox", { name: "업무 명", exact: true }).fill(title);
  await enterSetting(page,"stages");
  await page.getByRole("button", { name: "새로 설계", exact: true }).click();
  await expect(page.getByRole("combobox", { name: "업무 종류", exact: true })).toHaveValue("general");
  await applySetting(page);
  await page.getByRole("button", { name: "저장" }).click();
}

test("goal first: a new ribbon reuses one historical DOT and saves new evidence against its new identity", async ({ page }) => {
  const previous = seedCase(true);
  previous.category = "general";
  previous.title = "합성 지난 분기 안전 점검";
  const previousDot = { key: "old-safety-check", title: "대피 안내도 확인", done: true, important: true, color: "#3f67ab", recurrence: "repeat" as const, evidenceHint: "확인한 안내도" };
  previous.steps[0].subtasks = [previousDot, { key: "old-inspection", title: "완료 공지 작성", done: true, important: false }];
  const goalTitle = "합성 행사 시설 점검";
  const { cases, commands, files } = await scenario(page, "staff", [previous]);
  await registerGoal(page, goalTitle);
  let drawer = await openCalendarRecord(page, goalTitle);
  expect(cases.get(activeId)?.steps.map(({ title, requirement }) => [title, requirement])).toEqual([
    ["준비", "required"], ["진행", "required"], ["결과", "required"],
  ]);
  const stage = drawer.locator('[data-workflow-step="run"]');
  await stage.getByRole("button", { name: "점 업무 추가" }).click();
  await stage.getByRole("button", { name: "기존 업무 복사" }).click();
  const finder = page.getByRole("dialog", {name:"복사할 점 업무 찾기"});
  await finder.getByRole("button", {name: /합성 지난 분기 안전 점검/}).click();
  await finder.getByRole("button", {name: /대피 안내도 확인/}).click();
  await expect(stage.getByRole("switch", {name:/보관함에서 같은 업무로 묶기/})).toBeChecked();
  await expect(stage.getByRole("button", {name:"그대로 복사"})).toBeEnabled();
  await stage.getByText("세부 설정 · 선택", {exact:true}).click();
  await expect(stage.getByLabel("점 업무명", { exact: true })).toHaveValue(previousDot.title);
  await expect(stage.getByLabel("점 업무 구분", {exact:true})).toHaveValue("repeat");
  await expect(stage.getByLabel("점 업무 표시 색상", {exact:true})).toHaveValue("#3f67ab");
  await stage.getByLabel("점 업무 구분", {exact:true}).selectOption("once");
  await stage.getByLabel("점 업무 표시 색상", {exact:true}).fill("#27745d");
  await expect(stage.getByLabel("준비할 자료", { exact: true })).toHaveValue(previousDot.evidenceHint);
  await stage.getByLabel("준비할 자료", { exact: true }).fill("이번 분기 안내도");
  await stage.getByRole("button", { name: "수정해서 복사", exact: true }).click();
  const dot = stage.locator("[data-workflow-subtask]").filter({ hasText: previousDot.title });
  await expect(dot).toBeVisible();
  const key = await dot.getAttribute("data-workflow-subtask");
  expect(key).toBeTruthy();
  expect(key).not.toBe(previousDot.key);
  const saved = cases.get(activeId)!.steps.find(step => step.key === "run")!.subtasks!;
  expect(saved).toEqual([{ key, title: previousDot.title, done: false, important: true, color: "#27745d", recurrence: "once", evidenceHint: "이번 분기 안내도" }]);
  expect(cases.get(earlierId)!.steps[0].subtasks![0]).toEqual(previousDot);
  await openDotMaterials(dot);
  await dot.getByLabel(previousDot.title + " 제출 자료 파일", { exact: true }).setInputFiles(material);
  await dot.getByRole("button", { name: "점 업무 자료 저장" }).click();
  await expect.poll(() => files).toMatchObject([{ caseId: activeId, stepKey: "run", dotKey: key, name: material.name }]);
  await page.reload();
  drawer = await openCalendarRecord(page, goalTitle);
  await expandCalendarStage(drawer, "run");
  const restored = drawer.locator(`[data-workflow-subtask="${key}"]`);
  await expect(restored.getByRole("img", { name: "중요 점 업무", exact: true })).toBeVisible();
  await openDotMaterials(restored);
  await expect(restored.getByRole("button", { name: material.name + " 다운로드" })).toBeVisible();
  await drawer.getByRole("button", { name: "단계 추가", exact: true }).click();
  const nextStage = drawer.getByRole("group", { name: "단계 추가", exact: true });
  await nextStage.getByText("지난 업무에서 가져오기", { exact: true }).click();
  await nextStage.getByRole("combobox", { name: "지난 업무", exact: true }).selectOption(earlierId);
  await nextStage.getByRole("combobox", { name: "가져올 단계", exact: true }).selectOption(seedStep.key);
  await nextStage.getByRole("checkbox", { name: previousDot.title, exact: false }).uncheck();
  await nextStage.getByRole("button", { name: "작성 중인 단계에 적용" }).click();
  await nextStage.getByRole("textbox", { name: "단계 제목" }).fill("이번 분기 결과 공유");
  await drawer.getByRole("button", { name: "단계 저장", exact: true }).click();
  await expect(drawer.getByRole("heading", { name: "이번 분기 결과 공유" })).toBeVisible();
  expect(cases.get(activeId)!.steps.at(-1)).toMatchObject({ status: "pending", subtasks: [
    { title: "완료 공지 작성", done: false },
  ] });
  expect(commands.map(command => command.op)).toEqual(["create", "editTimeline", "editTimeline"]);
});

test("an open DOT can be reused without files or with a deliberate subset of original references", async ({ page }) => {
  const open = seedCase(false);
  open.dueOn = seoulToday();
  open.steps[0].subtasks = [{key:"seed-dot", title:"제출물 확인", done:false, important:true}];
  const original: StaffWorkflowFile = {
    id:"98000000-0000-4000-8000-000000000170", caseId:activeId, stepKey:seedStep.key, dotKey:"seed-dot", kind:"material",
    name:"original.txt", mime:"text/plain", size:12, sha256:"a".repeat(64), uploaderName:staffName, uploadedAt:recordedAt,
  };
  const linked = {...original, id:"98000000-0000-4000-8000-000000000171", name:"reference.txt", originalCaseId:earlierId,
    originalFileId:"98000000-0000-4000-8000-000000000172"};
  const {commands} = await scenario(page, "staff", [open], {files:[original,linked]});
  const drawer = await openCalendarRecord(page, open.title);
  const stage = drawer.locator('[data-workflow-step="' + seedStep.key + '"]');
  for (const include of [false,true]) {
    await stage.getByRole("button", {name:"점 업무 추가"}).click();
    await expect(stage.getByLabel("점 업무명", {exact:true})).toBeFocused();
    const mapLink = stage.getByRole("button", {name:"원본 연결",exact:true});
    await expect(mapLink).toBeVisible();
    const title = stage.getByLabel("점 업무명", {exact:true});
    await title.fill("작성 중인 점 업무");
    await mapLink.click();
    await stage.getByRole("button", { name: "계속 작성" }).click();
    await expect(title).toHaveValue("작성 중인 점 업무");
    await title.clear();
    await stage.getByRole("button", {name:"기존 업무 복사"}).click();
    const finder = page.getByRole("dialog", {name:"복사할 점 업무 찾기"});
    await finder.getByRole("searchbox", {name:"원본 업무 검색"}).fill(open.title);
    await finder.locator(".dot-copy-results button").first().click();
    await finder.getByRole("button", {name:/^제출물 확인/}).click();
    await stage.locator(".dot-copy-files > summary").click();
    const materials = stage.getByRole("group", {name:/함께 연결할 원본 자료/});
    await expect(materials.getByRole("checkbox", {name:original.name})).not.toBeChecked();
    await expect(materials.getByRole("checkbox", {name:linked.name})).not.toBeChecked();
    if (include) await materials.getByRole("checkbox", {name:linked.name}).check();
    const newTitle = include ? "자료와 함께 확인" : "업무만 확인";
    await stage.getByLabel("점 업무명", {exact:true}).fill(newTitle);
    const response = page.waitForResponse(res => res.url().endsWith("/rpc/" +
      (include ? "portal_staff_workflow_reuse_dot_v1" : "portal_staff_workflow_command_v1")));
    await stage.getByRole("button", {name:"수정해서 복사",exact:true}).click();
    expect((await response).ok()).toBe(true);
    const stored = stage.locator("[data-workflow-subtask]").filter({hasText:newTitle});
    await expect(stored).toBeVisible();
    const last = commands.at(-1);
    if (include) expect(last).toMatchObject({reuseMaterials:{dotKey:await stored.getAttribute("data-workflow-subtask"),
      files:[{sourceCaseId:earlierId,fileId:linked.originalFileId}]}});
    else expect(last).not.toHaveProperty("reuseMaterials");
  }
});

test("DOT first: a completed record with evidence joins a later goal and the next worker receives its handoff", async ({ page, browser }) => {
  const source = seedCase(true);
  source.title = "합성 장서 표지 확인";
  source.category = "general";
  source.dueOn = seoulToday();
  const original = structuredClone(source);
  const sourceFile: StaffWorkflowFile = {
    id: "98000000-0000-4000-8000-000000000084", caseId: earlierId, stepKey: seedStep.key,
    kind: "material", name: "synthetic-cover-check.txt", mime: "text/plain", size: 12,
    sha256: "a".repeat(64), uploaderName: staffName, uploadedAt: recordedAt,
  };
  const goalTitle = "합성 도서 인계", stepKey = "run";
  const links: WorkflowFlowLink[] = [], handoffs: WorkflowHandoff[] = [];
  const flowCommands: WorkflowFlowCommand[] = [];
  const recipient = { id: ids.operator, name: managerName, team: null };
  const calendarOverrides = new Map<string, Partial<SharedDuty>>([[earlierId,
    { visibility: "private", calendar: { ...defaultSharedDutyCalendar, importance: "low" } }]]);
  async function flowRpc(route: Route, rpc: string, actorId: string) {
    const body = route.request().postDataJSON();
    if (rpc === "portal_staff_workflow_flow_v1") {
      const inbox = !body.p_case_id && !body.p_duty_id;
      return route.fulfill({ json: {
        links: links.filter(link => link.caseId === body.p_case_id || link.dutyId === body.p_duty_id),
        handoffs: handoffs.filter(item => inbox ? item.recipientId === actorId : item.caseId === body.p_case_id),
        recipients: actorId === ids.staff && body.p_case_id === activeId ? [recipient] : [],
      } });
    }
    expect(body.p_request_id).toMatch(/^[\da-f-]{36}$/);
    const command = body.p_command as WorkflowFlowCommand;
    flowCommands.push(command);
    if (command.op === "link") {
      expect(links).toHaveLength(0);
      expect(command).toMatchObject({ caseId: activeId, stepKey, dutyId: earlierId, childIndex: null,
        occurrenceOn: seoulToday(), fileIds: [sourceFile.id] });
      links.push({ id: body.p_request_id, caseId: activeId, caseTitle: goalTitle, stepKey, stepTitle: "진행",
        dutyId: earlierId, childIndex: null, occurrenceOn: command.occurrenceOn, title: source.title, completedAt: recordedAt,
        linkedAt: recordedAt, sourceCaseId: earlierId, hasWorkflow: true, canShareFiles: true, files: [sourceFile] });
      return route.fulfill({ json: { id: body.p_request_id } });
    }
    if (command.op === "send") {
      expect(actorId).toBe(ids.staff);
      expect(command).toMatchObject({ caseId: activeId, stepKey, recipientId: ids.operator, fileIds: [sourceFile.id] });
      handoffs.push({ id: body.p_request_id, caseId: activeId, caseTitle: goalTitle, stepKey, stepTitle: links[0].stepTitle,
        senderId: ids.staff, senderName: staffName, recipientId: ids.operator, recipientName: managerName,
        note: command.note, state: "sent", sentAt: recordedAt, respondedAt: null, responseNote: "", files: [sourceFile] });
      return route.fulfill({ json: { id: body.p_request_id } });
    }
    if (command.op === "accept") {
      const handoff = handoffs.find(item => item.id === command.handoffId)!;
      expect(actorId).toBe(handoff.recipientId);
      Object.assign(handoff, { state: "accepted", respondedAt: recordedAt, responseNote: command.note });
      return route.fulfill({ json: { id: handoff.id } });
    }
    throw new Error("Unexpected command " + command.op);
  }
  const options = { files: [sourceFile], calendarOverrides, flowRpc };
  const { cases, commands } = await scenario(page, "staff", [source], options);
  await registerGoal(page, goalTitle);
  let drawer = await openCalendarRecord(page, source.title);
  await openCalendarTool(drawer, "최종업무 연결");
  await drawer.getByRole("button", { name: "최종업무에 연결", exact: true }).click();
  await drawer.getByRole("combobox", { name: "최종업무", exact: true }).selectOption(activeId);
  await drawer.getByRole("combobox", { name: "연결할 단계", exact: true }).selectOption(stepKey);
  await drawer.getByRole("checkbox", { name: sourceFile.name }).check();
  await drawer.getByRole("button", { name: "단계에 연결", exact: true }).click();
  await expect.poll(() => links.length).toBe(1);
  await page.reload();
  drawer = await openCalendarRelations(page, await openCalendarRecord(page, goalTitle));
  const linked = drawer.locator(`[data-flow-linked-stage="${stepKey}"]`).getByRole("listitem")
    .filter({ has: page.getByText(source.title, { exact: true }) });
  await expect(linked.getByText("수행 완료", { exact: true })).toBeVisible();
  await linked.getByText("원본 자료 1건", { exact: true }).click();
  await expect(linked.getByRole("button", { name: sourceFile.name + " 다운로드" })).toBeVisible();
  await drawer.getByRole("button", { name: "캘린더 점 업무 연결", exact: true }).click();
  await drawer.getByRole("combobox", { name: "연결할 단계", exact: true }).selectOption(stepKey);
  await drawer.getByRole("combobox", { name: "연결할 점 업무", exact: true }).selectOption({ label: source.title + " · " + seoulToday() + " · 완료" });
  await expect(drawer.getByRole("button", { name: "단계에 연결", exact: true })).toBeDisabled();
  await drawer.locator("form").filter({ has: page.getByRole("combobox", { name: "연결할 점 업무", exact: true }) }).getByRole("button", { name: "취소" }).click();
  await expect(drawer.getByRole("button", { name: "단계 인계", exact: true })).toHaveCount(0);
  await drawer.getByRole("button", { name: "닫기", exact: true }).click();
  await page.getByRole("dialog", { name: goalTitle, exact: true }).getByRole("button", { name: "보관함·인계", exact: true }).click();
  drawer = archive(page).getByRole("region", { name: "단계 연결과 인계", exact: true });
  await drawer.getByRole("button", { name: "단계 인계", exact: true }).click();
  await drawer.getByRole("combobox", { name: "인계할 단계", exact: true }).selectOption(stepKey);
  await drawer.getByRole("combobox", { name: "받는 담당자", exact: true }).selectOption(ids.operator);
  await drawer.getByLabel("인계 메모", { exact: true }).fill("합성 표지 확인 결과를 검토해 주세요.");
  await drawer.getByRole("checkbox", { name: sourceFile.name }).check();
  await drawer.getByRole("button", { name: "인계 보내기" }).click();
  await expect.poll(() => handoffs.length).toBe(1);

  const receiver = await browser.newContext();
  try {
    const second = await receiver.newPage();
    await scenario(second, "operator", [...cases.values()], options);
    const inbox = await openArchiveInbox(second);
    await expect(inbox.getByText(goalTitle, { exact: true })).toBeVisible();
    await inbox.getByRole("button", { name: "접수", exact: true }).click();
    await expect.poll(() => handoffs[0].state).toBe("accepted");
  } finally {
    await receiver.close();
  }
  await page.reload();
  await expect(archive(page).getByText("접수 완료", { exact: true })).toBeVisible();
  await page.getByRole("tab", { name: "내 캘린더", exact: true }).click();
  drawer = await openCalendarRelations(page, await openCalendarRecord(page, goalTitle));
  await expect(drawer.getByRole("list", { name: "단계 인계 이력" })).toHaveCount(0);
  await expect(drawer.getByText("접수 완료", { exact: true })).toHaveCount(0);
  await drawer.getByText("다음 작업 초안", { exact: true }).click();
  await drawer.getByText("초안 내보내기", { exact: true }).click();
  const [download] = await Promise.all([
    page.waitForEvent("download"),
    drawer.getByRole("button", { name: "JSON 받기", exact: true }).click(),
  ]);
  const json = await readFile((await download.path())!, "utf8");
  expect(JSON.parse(json)).toMatchObject({ caseId: activeId, format: "hwasun.workflow-next-work.v1",
    stages: expect.arrayContaining([expect.objectContaining({ stepKey, dots: [
      expect.objectContaining({ dutyId: earlierId, done: true, linkedMaterialCount: 1 }),
    ] })]) });
  for (const privateLabel of [goalTitle, source.title, sourceFile.name, staffName]) expect(json).not.toContain(privateLabel);
  expect(flowCommands.map(command => command.op)).toEqual(["link", "send", "accept"]);
  expect(commands.map(command => command.op)).toEqual(["create"]);
  expect(cases.get(earlierId)).toEqual(original);
  expect(options.files).toEqual([sourceFile]);
});

for (const selected of ["perform_dot", "review_material"] as const) {
  test(`the next work draft opens the exact ${selected} DOT without saving a change`, async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    const work = { ...seedCase(false), dueOn: seoulToday() };
    const review = selected === "review_material";
    const normal = { key:"prep-note", title:"참고 메모 확인", important:false, done:review };
    const target = { key:"next-critical", title:"검수 사진 확인", important:true, done:review, evidenceHint:"서명이 보이는 검수 사진" };
    work.steps = [{ ...seedStep, status:"active", subtasks:[normal, target] }];
    const { commands } = await scenario(page, "staff", [work]);
    const calendarDrawer = await openCalendarRecord(page, work.title);
    const relations = await openCalendarRelations(page, calendarDrawer);
    await relations.getByText("다음 작업 초안", {exact:true}).click();
    await expect(relations.getByText("자료 안내 · " + target.evidenceHint, {exact:true})).toBeVisible();
    await expect(relations.getByRole("button", {name:"JSON 받기",exact:true})).toBeHidden();
    await relations.getByRole("button", {name:review ? "자료를 확인할 점 업무로 이동" : "다음 점 업무로 이동", exact:true}).click();
    await expect(relations).toBeHidden();
    const stage = calendarDrawer.locator('[data-workflow-step="' + seedStep.key + '"]');
    await expect(stage.locator('[data-workflow-subtask="' + target.key + '"]')).toBeFocused();
    await expect(stage.locator('[data-workflow-subtask="' + normal.key + '"]')).not.toBeFocused();
    expect(commands).toEqual([]);
  });
}

for (const [mode, label] of [["repeat", "그대로 반복"], ["adapt", "수정 후 사용"], ["new", "새로 설계"]] as const) {
  test(`staff create an independent ${mode} case from the mobile calendar`, async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    const { commands } = await scenario(page, "staff", [seedCase(true)]);
    await page.getByRole("button", { name: "이 날짜에 업무 등록" }).click();
    await enterSetting(page,"schedule");
    await expect(page.getByLabel("마감일", { exact: true })).toHaveValue(seoulToday());
    await applySetting(page);
    await page.getByRole("textbox", { name: "업무 명", exact: true }).fill(activeTitle);
    await enterSetting(page,"stages");
    const modePicker = page.getByRole("group", { name: "업무 시작 방식" });
    const choice = modePicker.getByRole("button", { name: new RegExp(label) });
    await choice.press("Enter");
    await expect(choice).toHaveAttribute("aria-pressed", "true");
    await page.getByRole("combobox", { name: "업무 종류", exact: true }).selectOption("inspection");
    await page.getByRole("spinbutton", { name: "보관 연도" }).fill("2027");
    const submit = page.getByRole("button", { name: "저장" });
    const source = page.getByRole("button", { name: new RegExp(earlierTitle) });
    if (mode === "new") {
      await expect(source).toHaveCount(0);
    } else {
      await expect(page.locator(".duty-editor-section-actions").getByRole("button", { name: "초안 적용", exact: true })).toBeDisabled();
      await source.click();
    }
    const sequence = page.getByRole("region", { name: "진행 순서" });
    await expect(sequence.getByText("수량·규격·상태 확인", { exact: true })).toBeVisible();
    if (mode === "adapt") {
      await sequence.getByRole("button", { name: /^1단계 펼치기/ }).click();
      await sequence.getByLabel("단계 1", { exact: true }).fill("합성 이번 회차 추가 확인");
    }
    if (mode === "repeat") {
      await modePicker.scrollIntoViewIfNeeded();
      await screenshot(page, "staff-workflow-mobile-start.png");
    }
    await applySetting(page);
    await submit.click();
    const calendar = page.getByRole("region", { name: "업무 캘린더", exact: true });
    await expect(calendar.locator(`[data-shared-calendar-date="${seoulToday()}"]`)).toHaveAttribute("aria-pressed", "true");
    await calendar.getByRole("button", { name: "업무 메뉴 · " + activeTitle, exact: true }).click();
    await page.getByRole("group", { name: "업무 작업 선택", exact: true }).getByRole("button", { name: "업무 보관함", exact: true }).click();
    const screen = detail(page);
    await expect(screen.getByRole("heading", { name: activeTitle, exact: true })).toBeVisible();
    const timeline = screen.getByRole("region", { name: "진행 타임라인" });
    await expect(timeline.getByText(earlierNote)).toHaveCount(0);
    await expect(timeline.locator('[data-status]:not([data-status="pending"])')).toHaveCount(0);
    await expect(timeline.locator('[data-status="pending"]').first()).toBeVisible();
    const prior = screen.getByRole("region", { name: "지난 완료 사례" });
    if (mode === "new") await expect(prior.getByRole("button", { name: "지난 사례 열기" })).toHaveCount(0);
    else await expect(prior.getByText(earlierTitle, { exact: true })).toBeVisible();
    expect(commands).toHaveLength(1);
    const create = commands[0];
    expect(create).toMatchObject({ op: "create", mode, year: 2027, basisVersion: "inspection-v1",
      task: { title: activeTitle, dueOn: seoulToday(), assigneeId: ids.staff },
      sourceCaseId: mode === "new" ? null : earlierId });
    if (!("steps" in create)) throw new Error("Expected a workflow creation");
    for (const step of create.steps) expect(Object.keys(step).sort()).toEqual(["key", "requirement", "title"]);
    const copied = create.steps.find(step => step.key === seedStep.key);
    if (mode === "new") expect(copied).toBeUndefined();
    else expect(copied?.title).toBe(mode === "repeat" ? seedStep.title : "합성 이번 회차 추가 확인");
    expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(1);
  });
}

async function openActive(page: Page) {
  await page.getByRole("tab", { name: "공유 업무 보관함", exact: true }).click();
  await archive(page).getByRole("button", { name: new RegExp(activeTitle) }).press("Enter");
  const screen = detail(page);
  await expect(screen.getByRole("heading", { name: activeTitle, exact: true })).toBeVisible();
  return screen;
}

test("assignee saves mid-step evidence and distinguishes completed work from final inspection evidence", async ({ page }) => {
  await page.setViewportSize({ width: 1108, height: 891 });
  const { commands, files } = await scenario(page, "staff", [seedCase(false)]);
  const screen = await openActive(page);
  const step = screen.locator('[data-workflow-step="prior-custom"]');
  await step.getByRole("button", { name: /단계 상태 ·/ }).click();
  await step.getByRole("button", { name: "진행 상태 변경", exact:true }).click();
  await step.getByRole("combobox", { name: "상태", exact: true }).selectOption("waiting");
  await expect(step.getByRole("button", { name: "중간 저장" })).toBeDisabled();
  await step.getByLabel("진행 사유").fill("합성 거래명세서 확인 대기");
  await step.getByLabel("재확인일").fill("2027-02-05");
  await step.getByRole("button", { name: "중간 저장" }).click();
  await expect(step.getByText("재확인일 2027-02-05")).toBeVisible();
  await expect(step.locator("[data-status]")).toHaveText("자료 대기");
  await step.getByText("진행 자료 추가", { exact: true }).click();
  await step.getByLabel("진행 자료 파일", { exact: true }).setInputFiles(material);
  await step.getByRole("button", { name: "진행 자료 저장" }).click();
  const materials = screen.getByRole("region", { name: "진행 자료", exact: true });
  await materials.locator("summary").filter({ hasText: "단계 자료 · " + seedStep.title }).click();
  await expect(materials.getByText(material.name, { exact: true })).toBeVisible();
  expect(files[0]).toMatchObject({ kind: "material", stepKey: seedStep.key });
  await step.scrollIntoViewIfNeeded();
  await screenshot(page, "staff-workflow-desktop-timeline.png");
  await step.getByRole("button", { name: /단계 상태 ·/ }).click();
  await step.getByRole("button", { name: "진행 상태 변경", exact:true }).click();
  await step.getByRole("combobox", { name: "상태", exact: true }).selectOption("done");
  await step.getByLabel("진행 사유").fill("합성 자료 대조 완료");
  await step.getByRole("button", { name: "중간 저장" }).click();
  await expect(step.locator("[data-status]")).toHaveText("완료");
  await screen.getByText(/처리 이력 \d+건/).click();
  await expect(screen.getByText("진행 전 → 자료 대기", { exact: true })).toBeVisible();
  await expect(screen.getByText("자료 대기 → 완료", { exact: true })).toBeVisible();

  const finish = screen.getByRole("region", { name: "업무 마무리" });
  await finish.getByLabel("마무리 내용").fill("검수 결과 확인");
  const finalize = finish.getByRole("button", { name: "증빙 정리 완료", exact: true });
  await expect(finalize).toBeDisabled();
  await finish.getByRole("button", { name: "업무 수행 완료" }).click();
  await expect(finish.getByText("업무 수행", { exact: true }).locator("..").locator("dd")).toContainText("완료");
  await expect(finish.getByText("증빙 정리", { exact: true }).locator("..").locator("dd")).toHaveText("정리 중");
  await expect(finalize).toBeDisabled();
  await screen.getByLabel("확정 결과 파일", { exact: true }).setInputFiles(finalFile);
  await screen.getByRole("button", { name: "확정 결과 저장" }).click();
  await expect(screen.getByRole("region", { name: "확정 결과", exact: true }).getByText(finalFile.name)).toBeVisible();
  await expect(finalize).toBeEnabled();
  await finalize.click();
  await expect(finish.getByText("증빙 정리", { exact: true }).locator("..").locator("dd")).toHaveText("완료");
  expect(commands.map(c => c.op)).toEqual(["step", "step", "complete", "finish"]);
  expect(files[1]).toMatchObject({ kind: "final", stepKey: null });
});

for (const [actor, name] of [["operator", "manager"], ["applicant", "unassigned teammate"]] as const) {
  test(`${name} sees only the appropriate controls on a team-shared case`, async ({ page }) => {
    const { commands } = await scenario(page, actor, [seedCase(false)]);
    const screen = await openActive(page);
    const step = screen.locator('[data-workflow-step="prior-custom"]');
    const badge = step.getByRole("button",{name:/단계 상태 ·/});
    if (actor === "operator") await badge.press("Enter");
    else await expect(badge).toHaveCount(0);
    await expect(step.getByRole("button", { name: "진행 상태 변경" })).toHaveCount(0);
    await expect(screen.getByRole("button", { name: "업무 수행 완료" })).toHaveCount(0);
    await expect(screen.getByRole("button", { name: "증빙 정리 완료", exact: true })).toHaveCount(0);
    await expect(screen.getByLabel("확정 결과 파일")).toHaveCount(0);
    const approve = step.getByRole("button", { name: "예외 승인", exact: true });
    if (actor === "applicant") {
      await expect(approve).toHaveCount(0);
      expect(commands).toEqual([]);
      return;
    }
    await approve.press("Enter");
    const save = step.getByRole("button", { name: "예외 승인 저장" });
    await expect(save).toBeDisabled();
    await step.getByLabel("예외 승인 근거").fill("합성 대체 검수 결과 확인");
    await save.click();
    await expect(step.locator("[data-status]")).toHaveText("이번 회차만 생략");
    expect(commands).toEqual([{ op: "approveSkip", id: activeId, stepKey: seedStep.key, expectedRevision: 1,
      note: "합성 대체 검수 결과 확인" }]);
  });
}

test("a stale step retains its draft until the assignee opens the newer record", async ({ page }) => {
  const row = seedCase(false);
  row.dueOn = seoulToday();
  const { commands } = await scenario(page, "staff", [row]);
  await page.getByRole("button", { name: "목록·완료 체크", exact: true }).click();
  await page.getByRole("region", { name: "오늘", exact: true }).getByRole("button", { name: "업무 보관함 · " + row.title, exact: true }).click();
  await expect(page).toHaveURL(url => url.searchParams.get("dutyCase") === row.id);
  const step = detail(page).locator('[data-workflow-step="prior-custom"]');
  await step.getByRole("button", { name: /단계 상태 ·/ }).click();
  await step.getByRole("button", { name: "진행 상태 변경", exact:true }).click();
  const memo = step.getByRole("textbox", { name: "진행 사유" });
  const status = step.getByRole("combobox", { name: "상태" });
  const save = step.getByRole("button", { name: "중간 저장" });
  await status.selectOption("waiting");
  await memo.fill("합성 내 검수 초안");

  // Another authorized browser has already recorded an update on the mocked server.
  row.revision++;
  row.steps[0] = { ...row.steps[0], status: "active", note: "합성 최신 검수 기록" };
  await save.click();
  await expect(step.getByRole("alert")).toContainText("다른 저장으로 단계 기록이 바뀌었습니다");
  await expect(save).toBeDisabled();
  await expect(memo).toHaveValue("합성 내 검수 초안");
  await expect(status).toHaveValue("waiting");
  expect(commands).toHaveLength(1);
  expect(commands[0]).toMatchObject({ expectedRevision: 1, status: "waiting" });
  expect(row.steps[0].note).toBe("합성 최신 검수 기록");

  await step.getByRole("button", { name: "최신 기록으로 다시 편집" }).press("Enter");
  await expect(memo).toHaveValue("합성 최신 검수 기록");
  await expect(status).toHaveValue("active");
  await status.selectOption("done");
  await memo.fill("합성 최신 기록 재확인 완료");
  await save.click();
  await expect(step.locator("[data-status]")).toHaveText("완료");
  expect(commands).toHaveLength(2);
  expect(commands[1]).toMatchObject({ expectedRevision: 2, status: "done" });
  expect(row.revision).toBe(3);
  await page.reload();
  await expect(detail(page).getByRole("heading", { name: row.title, exact: true })).toBeVisible();
  await expect(step.getByText("합성 최신 기록 재확인 완료", { exact: true })).toBeVisible();
  expect(commands).toHaveLength(2);
});

test("mobile field fits its Korean category and the keyboard file picker announces the selected name", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const current = seedCase(false);
  Object.assign(current.steps[0], { status: "waiting", note: "합성 거래명세서 확인 대기", followUpOn: "2027-02-05" });
  const { files } = await scenario(page, "staff", [current, seedCase(true)]);
  await page.getByRole("button", { name: "내 업무 등록", exact: true }).click();
  await page.getByRole("textbox", { name: "업무 명", exact: true }).fill(activeTitle);
  await enterSetting(page,"stages");
  const modes = page.getByRole("group", { name: "업무 시작 방식" });
  await modes.getByRole("button", { name: /그대로 반복/ }).click();
  const category = page.getByRole("combobox", { name: "업무 종류", exact: true });
  await category.selectOption("inspection");
  await page.getByRole("spinbutton", { name: "보관 연도" }).fill("2027");
  await page.getByRole("button", { name: new RegExp(earlierTitle) }).click();
  await expect(page.getByRole("region", { name: "진행 순서" })).toBeVisible();
  const lockedCategory = page.locator(".sw-composer-board-type strong");
  await expect(lockedCategory).toHaveText("납품 물품검수");
  expect(await lockedCategory.evaluate(el => el.scrollWidth <= el.clientWidth + 1)).toBe(true);
  await modes.scrollIntoViewIfNeeded();
  await screenshot(page, "staff-workflow-mobile-start.png");
  const registration = page.getByRole("dialog", { name: "새 업무", exact: true });
  await registration.getByRole("button", { name: "취소", exact: true }).click();
  await registration.getByRole("button", { name: "닫기", exact: true }).click();
  await registration.getByRole("button", { name: "저장 없이 닫기", exact: true }).click();
  await expect(registration).toHaveCount(0);

  const screen = await openActive(page);
  const step = screen.locator('[data-workflow-step="prior-custom"]');
  await step.getByText("진행 자료 추가", { exact: true }).click();
  const picker = step.getByRole("button", { name: "진행 자료 파일 선택", exact: true });
  const save = step.getByRole("button", { name: "진행 자료 저장" });
  await expect(picker).toHaveText("파일 선택");
  await expect(picker).toHaveAccessibleDescription("선택한 파일 없음");
  await expect(save).toBeDisabled();
  async function selectMaterial() {
    const [dialog] = await Promise.all([page.waitForEvent("filechooser"), picker.press("Enter")]);
    await dialog.setFiles(material);
  }
  await selectMaterial();
  await expect(step.locator('[aria-live="polite"]')).toHaveText(material.name);
  await expect(picker).toHaveAccessibleDescription(material.name);
  await expect(save).toBeEnabled();
  await step.getByRole("button", { name: "선택 취소" }).press("Space");
  await expect(picker).toHaveAccessibleDescription("선택한 파일 없음");
  await expect(save).toBeDisabled();
  expect(files).toHaveLength(0);

  const drop = step.locator(".workflow-file-drop").filter({has:page.getByRole("button", {name:"진행 자료 파일 선택", exact:true})});
  for (const count of [2, 1]) {
    await drop.evaluate((el, { count, bytes, name }) => {
      const dataTransfer = new DataTransfer();
      for (let i = 0; i < count; i++) dataTransfer.items.add(new File([new Uint8Array(bytes)], name, { type:"text/plain" }));
      el.dispatchEvent(new DragEvent("drop", { bubbles:true, cancelable:true, dataTransfer }));
    }, { count, bytes:Array.from(material.buffer), name:material.name });
    if (count === 2) {
      await expect(drop.getByRole("alert")).toContainText("한 개씩");
      await expect(save).toBeDisabled();
    }
  }
  await expect(picker).toHaveAccessibleDescription(material.name);
  expect(files).toHaveLength(0);
  await save.press("Enter");
  await expect(step.getByRole("button", { name: material.name + " 다운로드" })).toBeVisible();
  await expect(picker).toHaveAccessibleDescription("선택한 파일 없음");
  expect(files.map(file => file.name)).toEqual([material.name]);
  await page.setViewportSize({ width: 1108, height: 891 });
  await step.scrollIntoViewIfNeeded();
  await screenshot(page, "staff-workflow-desktop-timeline.png");
});
