import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import type { StaffWorkflowFile } from "../../src/staff-workflow-files-api";
import type { WorkflowCommand, WorkflowDetails, WorkflowStep } from "../../src/staff-workflow-model";
import type { WorkflowFlowCommand, WorkflowFlowLink, WorkflowHandoff } from "../../src/staff-workflow-flow";
import { defaultSharedDutyCalendar, type SharedDuty, type SharedDutyCommand } from "../../src/shared-staff-duty-api";
import { expect, test, type Page, type Route } from "@playwright/test";
import { join } from "node:path";
import { seoulToday } from "../../src/directory-presentation";
import { staffDutyView } from "../../src/staff-duty-access";
import { accessFixtureIds as ids, loginAccessActor } from "../account-access-route-fixture";
import { rolePageRouteService } from "../role-page-route-fixture";

const earlierId = "98000000-0000-4000-8000-000000000081";
const activeId = "98000000-0000-4000-8000-000000000082";
const recordedAt = "2026-11-30T02:01:00Z";
const earlierNote = "합성 지난 회차에서만 기록한 메모";
const earlierTitle = "합성 지난 회차 점검";
const activeTitle = "합성 올해 점검";
const staffName = "합성 담당자";
const managerName = "합성 관리자";
const archive = (page: Page) => page.getByRole("region", { name: "공유 업무 보관함", exact: true });
const detail = (page: Page) => page.getByRole("region", { name: "업무 진행과 증빙", exact: true });

type Case = WorkflowDetails["case"];
type Entry = WorkflowDetails["history"][number];
const seedStep: WorkflowStep = { key: "prior-custom", title: "합성 자료 확인", requirement: "required", status: "pending", note: "", followUpOn: null };
const material = { name: "synthetic-delivery.txt", mimeType: "text/plain", buffer: Buffer.from("Demo delivery records: 4 packages.") };
const finalFile = { name: "synthetic-result.txt", mimeType: "text/plain", buffer: Buffer.from("Demo inspection outcome: accepted 4 packages.") };

function seedCase(closed: boolean): Case {
  const id = closed ? earlierId : activeId;
  return {
    id, dutyId: id, title: closed ? earlierTitle : activeTitle, assigneeId: ids.staff, assigneeName: staffName,
    dueOn: null, year: closed ? 2025 : 2026, category: "inspection", mode: "new",
    basisVersion: "inspection-v1", sourceCaseId: null, status: closed ? "closed" : "open", revision: 1,
    steps: [{ ...seedStep, status: closed ? "done" : "pending", note: closed ? earlierNote : "" }],
    outcome: closed ? "합성 지난 회차 정리" : "",
  };
}

async function scenario(page: Page, actor: "operator" | "staff" | "applicant", initial: Case[],
  options: {
    calendarOverrides?: ReadonlyMap<string, Partial<SharedDuty>>;
    files?: StaffWorkflowFile[];
    flowRpc?: (route: Route, rpc: string, actorId: string) => Promise<void>;
  } = {}) {
  const service = rolePageRouteService("education", true);
  await service.attach(page);
  const manager = actor === "operator", owner = actor === "staff";
  const actorName = manager ? managerName : owner ? staffName : "합성 동료";
  const commands: (WorkflowCommand | SharedDutyCommand)[] = [];
  const files: StaffWorkflowFile[] = options.files ?? [];
  const stagedFiles = new Map<string, StaffWorkflowFile>();
  const cases = new Map(initial.map(row => [row.id, row]));
  const histories = new Map<string, Entry[]>();
  const workComplete = new Set(initial.filter(row => row.status === "closed").map(row => row.dutyId));
  const people = [{ id: ids.operator, name: managerName, team: null }, { id: ids.staff, name: staffName, team: "교육팀" }];
  function record(id: string, action: string, stepKey: string | null, note: string, previousStatus: Entry["previousStatus"] = null, resultingStatus: Entry["resultingStatus"] = null) {
    const history = histories.get(id) ?? [];
    history.push({ action, actorName, recordedAt, stepKey, note, previousStatus, resultingStatus });
    histories.set(id, history);
  }
  await page.route("**/storage/v1/object/hwasun-staff-workflow/**", async route => {
    const id = new URL(route.request().url()).pathname.split("/").pop()!;
    expect(stagedFiles.has(id)).toBe(true);
    expect(route.request().method()).toBe("POST");
    return route.fulfill({ json: { Id: id, Key: [ids.project, activeId, id].join("/") } });
  });
  await page.route("**/rest/v1/rpc/portal_staff_*", async route => {
    const rpc = new URL(route.request().url()).pathname.split("/").pop();
    const body = route.request().postDataJSON();
    expect(body).toMatchObject({ p_expected_actor_id: ids[actor], p_project_id: ids.project });
    const visible = [...cases.values()].filter(row => owner || manager || row.status === "open");
    const duty = (c: Case) => ({
      id: c.dutyId, title: c.title, assigneeId: c.assigneeId, assigneeName: staffName, assignedAt: recordedAt,
      dueOn: c.dueOn, visibility: "team", assignedByName: managerName, structure: null,
      completedAt: workComplete.has(c.dutyId) ? recordedAt : null, completedByName: workComplete.has(c.dutyId) ? staffName : null,
      ...options.calendarOverrides?.get(c.dutyId),
    });
    switch (rpc) {
      case "portal_staff_workflow_flow_v1":
      case "portal_staff_workflow_flow_command_v1":
        if (options.flowRpc) return options.flowRpc(route, rpc, ids[actor]);
        if (rpc.endsWith("command_v1")) throw new Error("Unexpected workflow link or handoff write");
        return route.fulfill({ json: { links: [], handoffs: [], recipients: [] } });
      case "portal_staff_duty_list_v1":
        return route.fulfill({ json: { canManage: manager, actorName, actorTeam: "교육팀",
          assignees: manager ? people : [], tasks: visible.map(duty) } });
      case "portal_staff_workflow_list_v1":
        return route.fulfill({ json: { cases: visible.map(({ steps, outcome, ...summary }) => summary) } });
      case "portal_staff_workflow_get_v1": {
        const row = visible.find(c => c.id === body.p_case_id);
        if (!row) return route.fulfill({ status: 403, json: { code: "42501" } });
        return route.fulfill({ json: { case: row, history: histories.get(row.id) ?? [],
          canManage: manager, canEdit: owner && row.status === "open", workCompletedAt: workComplete.has(row.dutyId) ? recordedAt : null } });
      }
      case "portal_staff_workflow_file_list_v1":
        return route.fulfill({ json: files.filter(file => file.caseId === body.p_case_id) });
      case "portal_staff_workflow_dot_file_prepare_v1":
      case "portal_staff_workflow_file_prepare_v1": {
        const forDot = rpc === "portal_staff_workflow_dot_file_prepare_v1";
        const file = forDot || body.p_kind === "material" ? material : finalFile;
        expect(body).toMatchObject({ p_case_id: activeId, p_name: file.name, p_mime: file.mimeType,
          p_sha256: createHash("sha256").update(file.buffer).digest("hex"), p_size: file.buffer.length });
        stagedFiles.set(body.p_file_id, {
          id: body.p_file_id, caseId: body.p_case_id, kind: forDot ? "material" : body.p_kind, stepKey: body.p_step_key,
          ...(forDot ? { dotKey: body.p_dot_key } : {}),
          name: body.p_name, mime: body.p_mime, size: body.p_size, sha256: body.p_sha256, uploadedAt: recordedAt, uploaderName: actorName,
        });
        return route.fulfill({ json: { path: [ids.project, activeId, body.p_file_id].join("/"), file: null } });
      }
      case "portal_staff_workflow_file_commit_v1": {
        const file = stagedFiles.get(body.p_file_id)!;
        files.push(file);
        return route.fulfill({ json: file });
      }
      case "portal_staff_duty_command_v1":
      case "portal_staff_workflow_command_v1": {
        expect(body.p_request_id).toMatch(/^[0-9a-f-]{36}$/i);
        const command = body.p_command;
        commands.push(command);
        if (command.op === "create") {
          const row = { ...seedCase(false), ...command,
            title: command.task.title, dueOn: command.task.dueOn, assigneeId: command.task.assigneeId,
            steps: command.steps.map((step: Pick<WorkflowStep, "key" | "title" | "requirement">) => (
              { ...step, status: "pending", note: "", followUpOn: null }
            )) };
          cases.set(row.id, row);
          return route.fulfill({ json: { id: row.id, revision: row.revision } });
        }
        const row = cases.get(command.id)!;
        if (rpc === "portal_staff_duty_command_v1" && command.op === "complete") {
          workComplete.add(command.id);
          return route.fulfill({ json: { id: command.id } });
        }
        if (command.expectedRevision !== row.revision) {
          return route.fulfill({ status: 409, json: { code: "40001", message: "staff_workflow_revision_conflict" } });
        }
        if (command.op === "step") {
          const step = row.steps.find(s => s.key === command.stepKey)!;
          record(row.id, command.op, step.key, command.note, step.status, command.status);
          Object.assign(step, { status: command.status, note: command.note, followUpOn: command.followUpOn });
        } else if (command.op === "approveSkip") {
          const step = row.steps.find(s => s.key === command.stepKey)!;
          record(row.id, command.op, step.key, command.note, step.status, "skipped");
          Object.assign(step, { status: "skipped", note: command.note });
        } else if (command.op === "editTimeline") {
          const changes = { title: command.title, estimatedMinutes: command.estimatedMinutes, subtasks: command.subtasks };
          if (command.action === "add") {
            row.steps.push({ key: command.stepKey, status: "pending", requirement: "optional", note: "", followUpOn: null, ...changes });
          } else if (command.action === "update") {
            Object.assign(row.steps.find(step => step.key === command.stepKey)!, changes);
          } else {
            row.steps = row.steps.filter(step => step.key !== command.stepKey);
          }
        } else {
          expect(command.op).toBe("finish");
          record(row.id, command.op, null, command.outcome);
          row.status = "closed";
          row.outcome = command.outcome;
        }
        row.revision++;
        return route.fulfill({ json: { id: row.id, revision: row.revision } });
      }
      default: return route.fallback();
    }
  });
  await loginAccessActor(page, actor);
  await page.goto("/?view=" + staffDutyView);
  await expect(page.getByRole("region", { name: "업무 캘린더" })).toBeVisible();
  return { commands, files, cases };
}

async function screenshot(page: Page, filename: string) {
  const dir = process.env.STAFF_WORKFLOW_SCREENSHOTS;
  if (dir) await page.screenshot({ path: join(dir, filename) });
}

async function openCalendarRecord(page: Page, title: string) {
  await page.locator(".shared-duty-calendar-agenda").getByRole("button", { name: "업무 상세 보기 · " + title, exact: true }).click();
  const drawer = page.getByRole("dialog", { name: title, exact: true });
  await expect(drawer).toBeVisible();
  return drawer;
}

async function registerGoal(page: Page, title: string) {
  await page.getByRole("button", { name: "이 날짜에 업무 등록" }).click();
  await page.getByRole("textbox", { name: "업무명", exact: true }).fill(title);
  await page.getByRole("button", { name: "단계와 점 업무 계획", exact: true }).click();
  await expect(page.getByRole("combobox", { name: "업무 종류", exact: true })).toHaveValue("general");
  await page.getByRole("button", { name: "업무 등록 및 보관함 만들기" }).click();
}

test("goal first: a new ribbon reuses one historical DOT and saves new evidence against its new identity", async ({ page }) => {
  const previous = seedCase(true);
  previous.category = "general";
  previous.title = "합성 지난 분기 안전 점검";
  const previousDot = { key: "old-safety-check", title: "대피 안내도 확인", done: true, important: true, evidenceHint: "확인한 안내도" };
  previous.steps[0].subtasks = [previousDot, { key: "old-inspection", title: "완료 공지 작성", done: true, important: false }];
  const goalTitle = "합성 분기 시설 점검";
  const { cases, commands, files } = await scenario(page, "staff", [previous]);
  await registerGoal(page, goalTitle);
  let drawer = await openCalendarRecord(page, goalTitle);
  const stage = drawer.locator('[data-workflow-step="run"]');
  await stage.getByRole("button", { name: "점 업무 추가" }).click();
  await stage.getByText("지난 업무에서 가져오기", { exact: true }).click();
  await stage.getByRole("combobox", { name: "지난 업무", exact: true }).selectOption(earlierId);
  await stage.getByRole("combobox", { name: "가져올 단계", exact: true }).selectOption(seedStep.key);
  await stage.getByRole("combobox", { name: "가져올 점 업무", exact: true }).selectOption(previousDot.key);
  await stage.getByRole("button", { name: "작성 중인 점 업무에 적용" }).click();
  await expect(stage.getByLabel("점 업무명", { exact: true })).toHaveValue(previousDot.title);
  await expect(stage.getByLabel("준비할 자료", { exact: true })).toHaveValue(previousDot.evidenceHint);
  await stage.getByLabel("준비할 자료", { exact: true }).fill("이번 분기 안내도");
  await stage.getByRole("button", { name: "점 업무 저장", exact: true }).click();
  const dot = stage.locator("[data-workflow-subtask]").filter({ hasText: previousDot.title });
  await expect(dot).toBeVisible();
  const key = await dot.getAttribute("data-workflow-subtask");
  expect(key).toBeTruthy();
  expect(key).not.toBe(previousDot.key);
  const saved = cases.get(activeId)!.steps.find(step => step.key === "run")!.subtasks!;
  expect(saved).toEqual([{ key, title: previousDot.title, done: false, important: true, evidenceHint: "이번 분기 안내도" }]);
  expect(cases.get(earlierId)!.steps[0].subtasks![0]).toEqual(previousDot);
  await dot.locator("summary").filter({ hasText: "제출 자료" }).click();
  await dot.getByLabel(previousDot.title + " 제출 자료 파일", { exact: true }).setInputFiles(material);
  await dot.getByRole("button", { name: "점 업무 자료 저장" }).click();
  await expect.poll(() => files).toMatchObject([{ caseId: activeId, stepKey: "run", dotKey: key, name: material.name }]);
  await page.reload();
  drawer = await openCalendarRecord(page, goalTitle);
  const restored = drawer.locator(`[data-workflow-subtask="${key}"]`);
  await restored.locator("summary").filter({ hasText: "제출 자료" }).click();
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
      links.push({ id: body.p_request_id, caseId: activeId, caseTitle: goalTitle, stepKey, stepTitle: "업무 진행과 중간 기록 저장",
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
  await drawer.getByRole("button", { name: "상위 업무에 연결", exact: true }).click();
  await drawer.getByRole("combobox", { name: "상위 업무", exact: true }).selectOption(activeId);
  await drawer.getByRole("combobox", { name: "연결할 단계", exact: true }).selectOption(stepKey);
  await drawer.getByRole("checkbox", { name: sourceFile.name }).check();
  await drawer.getByRole("button", { name: "단계에 연결", exact: true }).click();
  await expect.poll(() => links.length).toBe(1);
  await page.reload();
  drawer = await openCalendarRecord(page, goalTitle);
  const linked = drawer.getByRole("listitem").filter({ has: page.getByText(source.title, { exact: true }) });
  await expect(linked.getByText("수행 완료", { exact: true })).toBeVisible();
  await linked.getByText("원본 자료 1건", { exact: true }).click();
  await expect(linked.getByRole("button", { name: sourceFile.name + " 다운로드" })).toBeVisible();
  await drawer.getByRole("button", { name: "기존 DOT 연결", exact: true }).click();
  await drawer.getByRole("combobox", { name: "연결할 단계", exact: true }).selectOption(stepKey);
  await drawer.getByRole("combobox", { name: "연결할 DOT", exact: true }).selectOption({ label: source.title + " · " + seoulToday() + " · 완료" });
  await expect(drawer.getByRole("button", { name: "단계에 연결", exact: true })).toBeDisabled();
  await drawer.locator("form").filter({ has: page.getByRole("combobox", { name: "연결할 DOT", exact: true }) }).getByRole("button", { name: "취소" }).click();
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
    const inbox = second.getByRole("region", { name: "받은 업무 인계" });
    await expect(inbox.getByText(goalTitle, { exact: true })).toBeVisible();
    await inbox.getByRole("button", { name: "접수", exact: true }).click();
    await expect.poll(() => handoffs[0].state).toBe("accepted");
  } finally {
    await receiver.close();
  }
  await page.reload();
  drawer = await openCalendarRecord(page, goalTitle);
  await expect(drawer.getByText("접수 완료", { exact: true })).toBeVisible();
  await drawer.getByText("다음 작업 초안", { exact: true }).click();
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

for (const [mode, label] of [["repeat", "같은 업무 반복"], ["adapt", "비슷한 업무에서 시작"], ["new", "새 업무로 시작"]] as const) {
  test(`staff create an independent ${mode} case from the mobile calendar`, async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    const { commands } = await scenario(page, "staff", [seedCase(true)]);
    await page.getByRole("button", { name: "이 날짜에 업무 등록" }).click();
    await expect(page.getByLabel("마감일", { exact: true })).toHaveValue(seoulToday());
    await page.getByRole("textbox", { name: "업무명", exact: true }).fill(activeTitle);
    await page.getByText("진행 절차", { exact: true }).click();
    const modePicker = page.getByRole("group", { name: "업무 시작 방식" });
    const choice = modePicker.getByRole("button", { name: new RegExp(label) });
    await choice.press("Enter");
    await expect(choice).toHaveAttribute("aria-pressed", "true");
    await page.getByRole("combobox", { name: "업무 종류", exact: true }).selectOption("inspection");
    await page.getByRole("spinbutton", { name: "보관 연도" }).fill("2027");
    const submit = page.getByRole("button", { name: "업무 등록 및 보관함 만들기" });
    const source = page.getByRole("combobox", { name: "지난 완료 사례" });
    if (mode === "new") {
      await expect(source).toHaveCount(0);
    } else {
      await expect(submit).toBeDisabled();
      await source.selectOption(earlierId);
    }
    const sequence = page.getByRole("region", { name: "진행 순서" });
    await expect(sequence.getByText("수량·규격·상태 확인", { exact: true })).toBeVisible();
    if (mode === "adapt") await sequence.getByLabel("단계 1", { exact: true }).fill("합성 이번 회차 추가 확인");
    if (mode === "repeat") {
      await modePicker.scrollIntoViewIfNeeded();
      await screenshot(page, "staff-workflow-mobile-start.png");
    }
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
  await page.getByRole("button", { name: "공유 업무 보관함", exact: true }).click();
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
  await step.getByRole("button", { name: "단계 기록" }).click();
  await step.getByRole("combobox", { name: "상태", exact: true }).selectOption("waiting");
  await expect(step.getByRole("button", { name: "중간 저장" })).toBeDisabled();
  await step.getByLabel("단계 메모·사유").fill("합성 거래명세서 확인 대기");
  await step.getByLabel("재확인일").fill("2027-02-05");
  await step.getByRole("button", { name: "중간 저장" }).click();
  await expect(step.getByText("재확인일 2027-02-05")).toBeVisible();
  await expect(step.locator("[data-status]")).toHaveText("자료 대기");
  await step.getByText("진행 자료 추가", { exact: true }).click();
  await step.getByLabel("진행 자료 파일", { exact: true }).setInputFiles(material);
  await step.getByRole("button", { name: "진행 자료 저장" }).click();
  await expect(screen.getByRole("region", { name: "진행 자료", exact: true }).getByText(material.name)).toBeVisible();
  expect(files[0]).toMatchObject({ kind: "material", stepKey: seedStep.key });
  await step.scrollIntoViewIfNeeded();
  await screenshot(page, "staff-workflow-desktop-timeline.png");
  await step.getByRole("button", { name: "단계 기록" }).click();
  await step.getByRole("combobox", { name: "상태", exact: true }).selectOption("done");
  await step.getByLabel("단계 메모·사유").fill("합성 자료 대조 완료");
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
    await expect(step.getByRole("button", { name: "단계 기록" })).toHaveCount(0);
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
  await step.getByRole("button", { name: "단계 기록" }).click();
  const memo = step.getByRole("textbox", { name: "단계 메모·사유" });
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
  await page.getByRole("textbox", { name: "업무명", exact: true }).fill(activeTitle);
  await page.getByText("진행 절차", { exact: true }).click();
  const modes = page.getByRole("group", { name: "업무 시작 방식" });
  await modes.getByRole("button", { name: /같은 업무 반복/ }).click();
  const category = page.getByRole("combobox", { name: "업무 종류", exact: true });
  await category.selectOption("inspection");
  await page.getByRole("spinbutton", { name: "보관 연도" }).fill("2027");
  await page.getByRole("combobox", { name: "지난 완료 사례" }).selectOption(earlierId);
  await expect(page.getByRole("region", { name: "진행 순서" })).toBeVisible();
  const textFits = await category.evaluate((select: HTMLSelectElement) => {
    const style = getComputedStyle(select);
    const meter = document.createElement("canvas").getContext("2d")!;
    meter.font = [style.fontWeight, style.fontSize, style.fontFamily].join(" ");
    const width = meter.measureText(select.selectedOptions[0].label).width;
    const contentWidth = select.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight);
    return width + 16 <= contentWidth; // Allow space for Chromium's native select arrow.
  });
  expect(textFits).toBe(true);
  await modes.scrollIntoViewIfNeeded();
  await screenshot(page, "staff-workflow-mobile-start.png");
  await page.getByRole("button", { name: "취소", exact: true }).click();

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

  await selectMaterial();
  await save.press("Enter");
  await expect(step.getByRole("button", { name: material.name + " 다운로드" })).toBeVisible();
  await expect(picker).toHaveAccessibleDescription("선택한 파일 없음");
  expect(files.map(file => file.name)).toEqual([material.name]);
  await page.setViewportSize({ width: 1108, height: 891 });
  await step.scrollIntoViewIfNeeded();
  await screenshot(page, "staff-workflow-desktop-timeline.png");
});
