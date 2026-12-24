import { expect, test } from "@playwright/test";
import { seoulToday } from "../../src/directory-presentation";
import { emptyDutyMetadata } from "../../src/shared-duty-metadata";
import type { StaffWorkflowFile } from "../../src/staff-workflow-files-api";
import {
  activeId,
  activeTitle,
  earlierId,
  openCalendarRecord,
  openDotMaterials,
  recordedAt,
  scenario,
  seedCase,
  seedStep,
  staffName,
} from "./staff-workflow-fixture";

const preparation = "안전 장비 점검표에서 전원과 비상 연락망을 확인하고 장비별 점검 결과를 자료함 앞표지에 함께 기록합니다.";

test("the repeating DOT stage targets only the selected day and explains an individual check", async ({ page }) => {
  const today = seoulToday();
  const task = seedCase(false);
  task.dueOn = today;
  task.steps = [{ ...seedStep, title: "준비", status: "active",
    subtasks: [{ key: "one", title: "일일 확인", important: false, done: false, recurrence: "repeat" }] }];
  const writes: unknown[] = [];
  const plan = {
    id: "98000000-0000-4000-8000-000000000099", caseId: task.id, dutyId: task.dutyId,
    caseTitle: task.title, stepKey: seedStep.key, stepTitle: "준비", dotKey: "one", dotTitle: "일일 확인",
    occurrenceOn: today, startOn: null, dueOn: null, requesterId: task.assigneeId, requesterName: staffName,
    assigneeId: null, assigneeName: null, note: "", response: "", done: true, revision: 2, checkedWithStage: false,
    canManage: true, canWork: true, metadata: emptyDutyMetadata, files: [], sharedFiles: [],
  };
  const { commands } = await scenario(page, "staff", [task], {
    calendarOverrides: new Map([[task.dutyId, { visibility: "private",
      calendar: { startOn: today, importance: "low", color: null, recurring: true, repeat: "daily" },
    }]]),
    dotPlanRpc: async (route, rpc) => {
      const args = route.request().postDataJSON();
      if (rpc === "portal_staff_workflow_dot_plans_v1") return route.fulfill({ json: { rows: args.p_mode === "case" ? [plan] : [] } });
      writes.push(args.p_command);
      plan.done = args.p_command.done;
      plan.checkedWithStage = args.p_command.op === "setStageDone" && plan.done;
      plan.revision++;
      await route.fulfill({ json: { id: args.p_command.id ?? task.id } });
    },
  });
  const drawer = await openCalendarRecord(page, task.title);
  const stage = drawer.locator("[data-workflow-step='" + seedStep.key + "']");
  await expect(stage).toHaveAttribute("data-stage-status", "done");
  const expand = stage.getByRole("button", { name: "준비 단계 펼치기" });
  if (await expand.isVisible()) await expand.click();
  const undo = stage.getByRole("button", { name: "준비 단계 완료 취소", exact: true });
  await undo.click();
  await expect(stage.getByText(/개별 완료했습니다/)).toBeVisible();
  expect(writes).toHaveLength(0);
  await stage.getByRole("button", { name: "점 업무 완료 취소 · 일일 확인", exact: true }).click();
  await expect(stage).toHaveAttribute("data-stage-status", "active");
  await stage.getByRole("button", { name: "준비 단계 완료", exact: true }).click();
  await expect(stage).toHaveAttribute("data-stage-status", "done");
  await undo.click();
  await expect(stage).toHaveAttribute("data-stage-status", "active");
  expect(writes).toMatchObject([{ op: "setDone", done: false },
    { op: "setStageDone", caseId: task.id, occurrenceOn: today, done: true, revisions: { [plan.id]: 3 } },
    { op: "setStageDone", caseId: task.id, occurrenceOn: today, done: false, revisions: { [plan.id]: 4 } }]);
  expect(commands).toHaveLength(0);
});

test("a selected PDF is saved before the stage with no premature completion or duplicate upload", async ({ page }) => {
  const task = seedCase(false);
  task.dueOn = seoulToday();
  task.steps = [{ ...seedStep, title: "준비", status: "active",
    subtasks: [{ key: "evidence", title: "증빙 확인", important: false, done: false }] }];
  const pdf = { name: "합성 증빙.pdf", mimeType: "application/pdf", buffer: Buffer.from("%PDF-1.4\n합성 점검표\n%%EOF") };
  const { commands, files } = await scenario(page, "staff", [task], { uploadFiles: [pdf] });
  const drawer = await openCalendarRecord(page, task.title);
  const stage = drawer.locator("[data-workflow-step='" + seedStep.key + "']");
  const dot = stage.locator('[data-workflow-subtask="evidence"]');
  await openDotMaterials(dot);
  await dot.locator('input[type="file"]').setInputFiles(pdf);
  const complete = stage.getByRole("button", { name: "준비 단계 완료", exact: true });
  await complete.click();
  await expect(stage.getByRole("button", { name: "먼저 저장" })).toBeEnabled();
  expect(commands).toHaveLength(0);
  expect(files).toHaveLength(0);
  await stage.getByRole("button", { name: "먼저 저장" }).click();
  await expect.poll(() => files.map(file => file.name)).toEqual([pdf.name]);
  await expect(stage.getByRole("button", { name: "먼저 저장" })).toHaveCount(0);
  await complete.click();
  await expect(stage.getByRole("button", { name: "점 업무 완료 취소 · 증빙 확인", exact: true })).toBeVisible();
  expect(files).toMatchObject([{ name: pdf.name, stepKey: seedStep.key, dotKey: "evidence" }]);
  expect(commands).toMatchObject([{ op: "step", status: "done" }]);
});

test("a pending DOT can be saved before completing its optional stage without losing the edit", async ({ page }) => {
  const task = seedCase(false);
  task.dueOn = seoulToday();
  task.steps = [{ ...seedStep, status: "active", requirement: "optional" }];
  const { commands } = await scenario(page, "staff", [task]);
  const drawer = await openCalendarRecord(page, task.title);
  const stage = drawer.locator("[data-workflow-step='" + seedStep.key + "']");
  await stage.getByRole("button", { name: seedStep.title + " 점 업무 추가" }).click();
  const editor = stage.locator(".workflow-timeline-editor");
  await editor.locator('input[type="text"][required]').first().fill("수령증 확인");
  const complete = stage.getByRole("button", { name: seedStep.title + " 단계 완료", exact: true });
  await complete.click();
  await expect(stage.getByText("작성 중인 내용을 먼저 저장하세요.")).toBeVisible();
  expect(commands).toHaveLength(0);
  await stage.getByRole("button", { name: "먼저 저장", exact: true }).click();
  await expect(editor).toHaveCount(0);
  await expect(stage.getByRole("button", { name: "점 업무 완료 · 수령증 확인", exact: true })).toBeVisible();
  await complete.click();
  await expect(stage.getByRole("button", { name: "점 업무 완료 취소 · 수령증 확인", exact: true })).toBeVisible();
  expect(commands).toMatchObject([{ op: "editTimeline" }, { op: "step", expectedRevision: 2, status: "done" }]);
});

function original(index: number, dotKey?: string): StaffWorkflowFile {
  return {
    id: `98000000-0000-4000-8000-00000000000${index}`,
    caseId: activeId,
    kind: "material",
    stepKey: "run",
    dotKey,
    name: `자료 ${index}.txt`,
    size: 1,
    mime: "text/plain",
    sha256: "a".repeat(64),
    uploadedAt: recordedAt,
    uploaderName: staffName,
  };
}

for (const width of [360, 1109])
  test(`calendar detail shows the progress and exact material context at ${width}px`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 901 });
    const task = seedCase(false);
    task.dueOn = seoulToday();
    task.steps = [
      { ...seedStep, key: "prepare", title: "준비", status: "done" },
      {
        ...seedStep,
        key: "run",
        title: "진행",
        status: "active",
        subtasks: [
          { key: "contract", title: "계약 확인", done: true, important: true },
          { key: "inspection", title: "장비 점검", done: false, important: false, evidenceHint: preparation },
        ],
      },
      { ...seedStep, key: "optional", requirement: "optional", status: "pending" },
      { ...seedStep, key: "exception", status: "skipped" },
    ];
    const files = [original(1), original(2, "contract"), original(3, "contract")];
    const { commands } = await scenario(page, "staff", [task], {
      files,
      calendarOverrides: new Map([
        [
          task.dutyId,
          {
            visibility: "team",
            structure: { section: "공통 업무", workType: null, checklist: [] },
            calendar: { startOn: task.dueOn, startTime: "09:30", endTime: "11:45", importance: "normal", color: null, recurring: false },
            metadata: {
              leadTeam: "교육팀",
              expenditure: true,
              paymentMethod: "카드",
              budgetSource: "지자체",
              amount: 120000,
              memo: "",
            },
          },
        ],
      ]),
    });
    const prior = { ...original(4, "contract"), caseId: earlierId, name: "이전 계약 점검.pdf", mime: "application/pdf" };
    await page.route("**/rest/v1/rpc/portal_staff_workflow_material_library_v1", route => {
      expect(route.request().postDataJSON()).toMatchObject({ p_dot_key: "contract", p_dot_title: "계약 확인" });
      return route.fulfill({ json: { sections: [], items: [{ file: prior, caseTitle: "합성 이전 업무", originalCaseTitle: "합성 이전 업무",
        section: "공통 업무", stepTitle: "진행", dotTitle: "계약 확인", sameDot: true }], hasMore: false } });
    });
    const drawer = await openCalendarRecord(page, activeTitle);
    const overview = drawer.locator(".duty-detail-overview");
    const ring = overview.getByRole("progressbar", { name: "업무 진행률" });
    await expect(ring).toHaveAttribute("aria-valuenow", "50");
    await expect(overview).toContainText("2/4개 완료");
    await expect(overview).toContainText("교육팀");
    await expect(overview).toContainText("09:30–11:45");
    await expect(overview).toContainText("지자체 · 카드 · 120,000원");
    const heading = drawer.getByRole("heading", { name: activeTitle, exact: true });
    const category = drawer.locator(".shared-duty-drawer-category");
    await expect(category.getByText("대분류", { exact: true })).toHaveCSS("font-weight", "700");
    await expect(category.locator("[data-common]")).toHaveText("공통 업무");
    await expect(drawer.locator("[data-calendar-share-mark=drawer]")).toHaveText("팀 공유");
    const headingBounds = (await heading.boundingBox())!;
    const categoryBounds = (await category.boundingBox())!;
    const factsBounds = (await overview.locator(".duty-detail-overview-body").boundingBox())!;
    const ringBounds = (await ring.boundingBox())!;
    expect(Math.abs(headingBounds.x - categoryBounds.x)).toBeLessThanOrEqual(1);
    expect(factsBounds.width).toBeGreaterThanOrEqual(categoryBounds.width);
    expect(ringBounds.x + ringBounds.width).toBeLessThan(factsBounds.x);
    expect(ringBounds.y).toBeLessThan(factsBounds.y + factsBounds.height);
    expect(await drawer.evaluate((node) => node.scrollWidth <= node.clientWidth)).toBe(true);
    const toolbox = drawer.getByRole("button", { name: "업무 도구", exact: true });
    await toolbox.click();
    await expect(toolbox).toHaveAttribute("aria-expanded", "true");
    const taskTools = drawer.getByRole("region", { name: "업무 도구 선택", exact: true }).locator(".duty-toolbox-grid");
    await expect(taskTools).toHaveCount(1);
    await expect(drawer.getByRole("group", { name: "추가 도구", exact: true })).toHaveCount(0);
    await expect(taskTools.getByRole("button", { name: "업무 원본 첨부", exact: true })).toBeVisible();
    const extraTools = taskTools.getByRole("button", { name: "추가 기능", exact: true });
    await expect(extraTools).toHaveAttribute("aria-expanded", "false");
    await expect(taskTools.getByRole("button", { name: "지출·예산 변경", exact: true }).getByText("지출·예산", { exact: true })).toBeVisible();
    await expect(taskTools.getByRole("button", { name: "지출·증빙", exact: true })).toBeVisible();
    const color = taskTools.getByRole("button", { name: "색상 변경", exact: true });
    const links = taskTools.getByRole("button", { name: "단계 연결", exact: true });
    await expect(color).toBeHidden();
    await expect(links).toBeHidden();
    expect(await taskTools.evaluate(node => node.scrollWidth <= node.clientWidth)).toBe(true);
    await extraTools.click();
    await expect(extraTools).toHaveAttribute("aria-expanded", "true");
    await expect(links).toBeVisible();
    const colorCaption = color.getByText("색상", { exact: true });
    await expect(colorCaption).toBeVisible();
    expect(await colorCaption.evaluate(node => Number.parseFloat(getComputedStyle(node).fontSize))).toBeGreaterThanOrEqual(12);
    expect((await color.boundingBox())!.height).toBeGreaterThanOrEqual(44);
    await expect(taskTools.getByRole("button", { name: "지출·예산 변경", exact: true }).getByText("지출·예산", { exact: true })).toBeVisible();
    expect(await taskTools.evaluate(node => node.scrollWidth <= node.clientWidth)).toBe(true);
    await toolbox.click();
    await expect(toolbox).toHaveAttribute("aria-expanded", "false");
    await expect(drawer.getByRole("button", { name: "색상 변경", exact: true })).toHaveCount(0);
    const stage = drawer.locator('[data-workflow-step="run"]');
    const stageTools = stage.getByRole("group", { name: "진행 단계 도구", exact: true });
    await expect(stageTools.getByRole("button", { name: "단계 메모·참고 자료", exact: true }).locator(".workflow-action-caption")).toHaveText("메모·참고");
    await expect(stageTools.getByRole("button", { name: "진행 단계 완료", exact: true }).locator(".workflow-action-caption")).toHaveText("단계 완료");
    const summary = drawer.getByRole("region", { name: "업무 진행 요약" });
    const companion = drawer.getByRole("complementary", { name: "진행 요약도" });
    await expect(summary).toBeVisible();
    await expect(drawer.getByRole("button", { name: "진행 요약도", exact: true })).toHaveCount(0);
    await expect(drawer.getByRole("button", { name: /현재 단계 열기/ })).toHaveCount(0);
    await expect(summary.getByRole("list", { name: "진행 단계 순서" }).locator('[aria-current="step"]')).toContainText("진행");
    await expect(summary.getByRole("button", { name: "단계로 이동 · 준비", exact: true })).toHaveCount(0);
    await expect(summary.getByRole("button", { name: "점 업무로 이동 · 계약 확인", exact: true })).toHaveCount(0);
    await expect(summary).toContainText(preparation);
    const companionBounds = (await companion.boundingBox())!;
    const primaryBounds = (await heading.boundingBox())!;
    if (width > 900) expect(companionBounds.x + companionBounds.width).toBeLessThan(primaryBounds.x);
    else {
      expect(companionBounds.width).toBeLessThanOrEqual(width + 1);
      expect(await drawer.evaluate(node => node.scrollWidth <= node.clientWidth)).toBe(true);
    }
    const collapse = stage.getByRole("button", { name: "진행 단계 접기", exact: true });
    await expect(collapse).toBeVisible();
    await summary.getByRole("button", { name: "단계로 이동 · 진행", exact: true }).click();
    await expect(collapse).toBeFocused();
    await expect(stage).toHaveAttribute("aria-current", "step");
    await summary.getByRole("button", { name: "점 업무로 이동 · 장비 점검", exact: true }).click();
    await expect(stage.locator('[data-workflow-subtask="inspection"]')).toBeFocused();
    await expect(companion).toBeVisible();
    const more = stage.getByRole("button", { name: "진행 단계 더보기", exact: true });
    const stageInfo = stage.getByRole("button", { name: "단계 정보 · 진행", exact: true });
    await expect(stageInfo).toBeHidden();
    await more.click();
    await stageInfo.click();
    await expect(stageInfo).toBeHidden();
    const stageCompanion = drawer.getByRole("complementary", { name: "단계 정보" });
    await expect(stageCompanion.getByRole("region", { name: "현재 자료" })).toContainText(files[0].name);
    await stageCompanion.getByRole("button", { name: "보조 정보 닫기" }).click();
    await expect(more).toBeFocused();
    const dotInfo = stage.getByRole("button", { name: "점 업무 정보 · 계약 확인", exact: true });
    await dotInfo.click();
    const dotCompanion = drawer.getByRole("complementary", { name: "점 업무 정보" });
    await expect(dotCompanion.getByRole("region", { name: "현재 자료" })).toContainText(files[1].name);
    await expect(dotCompanion.getByRole("region", { name: "현재 자료" })).not.toContainText(files[0].name);
    await expect(dotCompanion.getByRole("region", { name: "관련 단계 자료" })).toContainText(files[0].name);
    await dotCompanion.getByText("이전 자료 찾기", { exact: true }).click();
    await expect(dotCompanion.getByText(prior.name, { exact: true })).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(dotCompanion).toHaveCount(0);
    await expect(companion).toBeVisible();
    await expect(dotInfo).toBeFocused();
    await collapse.click();
    const expand = stage.getByRole("button", { name: "진행 단계 펼치기", exact: true });
    await expand.press("Enter");
    await expect(stageCompanion).toBeVisible();
    await expect(collapse).toBeFocused();
    await collapse.press("Enter");
    await expect(stageCompanion).toHaveCount(0);
    const clip = stage.getByRole("button", { name: "진행 첨부파일 3개", exact: true });
    await more.press("Enter");
    await expect(clip).toBeVisible();
    await expect(stage.getByRole("button", { name: files[0].name + " 다운로드" })).toBeHidden();
    await clip.focus();
    await clip.press("Enter");
    await expect(clip).toBeHidden();
    await expect(stage.getByRole("button", { name: files[0].name + " 다운로드" })).toBeVisible();
    const shelf = stage.getByRole("region", { name: "진행 단계 자료함" });
    await expect(shelf.getByRole("region", { name: "점 업무 · 계약 확인" }).getByRole("button", { name: /다운로드$/ })).toHaveCount(2);
    await shelf.getByRole("combobox", {name:"자료 위치"}).selectOption({ label:"점 업무 · 계약 확인" });
    await expect(shelf.getByRole("region", { name:"단계 공통 자료" })).toHaveCount(0);
    await expect(stage.getByRole("button", { name: "진행 진행 자료 파일 선택", exact: true })).toBeVisible();
    await shelf.getByRole("button", { name: "진행 자료함 닫기", exact: true }).click();
    await expect(more).toBeFocused();
    const dot = stage.locator('[data-workflow-subtask="contract"] .workflow-dot-materials');
    const inspection = stage.locator('[data-workflow-subtask="inspection"]');
    const hint = inspection.locator(".workflow-dot-materials");
    await expect(dot.locator(":scope > summary")).toContainText("첨부파일 2개");
    const shownPreparation = inspection.getByText("[자료] " + preparation, { exact: true });
    await expect(shownPreparation).toBeVisible();
    await expect(shownPreparation).toHaveCSS("white-space", "normal");
    expect(await shownPreparation.evaluate(node => node.scrollWidth - node.clientWidth)).toBeLessThanOrEqual(1);
    await expect(inspection).not.toContainText("일회성");
    await expect(hint.locator(":scope > summary")).toBeHidden();
    await expect(inspection.locator(".workflow-dot-color")).toHaveCSS("background-color", "rgb(0, 0, 0)");
    await expect(stage.locator('[data-workflow-subtask="contract"] .workflow-dot-preparation')).toHaveCount(0);
    await expect(dot.getByRole("button", { name: files[1].name + " 다운로드" })).toBeHidden();
    await dot.locator(":scope > summary").press("Enter");
    await expect(dot.getByRole("button", { name: files[1].name + " 다운로드" })).toBeVisible();
    await dot.locator(":scope > summary").press("Space");
    const toggle = stage.getByRole("button", { name: "진행 단계 완료", exact: true });
    await toggle.click();
    await expect(ring).toHaveAttribute("aria-valuenow", "75");
    await expect(stage.getByRole("button", { name: "점 업무 완료 취소 · 장비 점검", exact: true })).toHaveAttribute("aria-pressed", "true");
    await expect(drawer.getByRole("button", { name: "업무 상태 · 진행 중" })).toBeVisible();
    await stage.getByRole("button", { name: "진행 단계 완료 취소", exact: true }).click();
    await expect(ring).toHaveAttribute("aria-valuenow", "50");
    const summaryComplete = summary.getByRole("button", { name: "점 업무 완료 · 장비 점검 · 진행 요약도", exact: true });
    const summaryUndo = summary.getByRole("button", { name: "점 업무 완료 취소 · 장비 점검 · 진행 요약도", exact: true });
    const timelineUndo = stage.getByRole("button", { name: "점 업무 완료 취소 · 장비 점검", exact: true });
    const dotWrites = () => commands.filter(command => command.op === "editTimeline" && command.action === "update" && command.stepKey === "run");
    const writesBefore = dotWrites().length;
    await expect(summaryComplete).toHaveAttribute("aria-pressed", "false");
    await summaryComplete.press("Space");
    await expect(summaryUndo).toHaveAttribute("aria-pressed", "true");
    await expect(timelineUndo).toHaveAttribute("aria-pressed", "true");
    await expect(ring).toHaveAttribute("aria-valuenow", "75");
    expect(dotWrites()).toHaveLength(writesBefore + 1);

    await timelineUndo.click();
    await expect(summaryComplete).toHaveAttribute("aria-pressed", "false");
    await expect(ring).toHaveAttribute("aria-valuenow", "50");
    expect(dotWrites()).toHaveLength(writesBefore + 2);

    await summaryComplete.click();
    await expect(timelineUndo).toHaveAttribute("aria-pressed", "true");
    await expect(ring).toHaveAttribute("aria-valuenow", "75");
    expect(dotWrites()).toHaveLength(writesBefore + 3);
    await page.reload();
    await openCalendarRecord(page, activeTitle);
    await expect(ring).toHaveAttribute("aria-valuenow", "75");
  });

test("an optional DOT counts in progress and unavailable files stay hidden in its companion", async ({
  page,
}) => {
  const task = seedCase(false);
  task.dueOn = seoulToday();
  task.steps = [
    {
      ...seedStep,
      key: "run",
      title: "선택 단계",
      requirement: "optional",
      status: "pending",
      subtasks: [{ key: "support", title: "도움 요청", important: false, done: true, evidenceHint: "자료 확인 요청" }],
    },
  ];
  await scenario(page, "staff", [task], { files: [original(1), original(2, "support")] });
  await page.route("**/rest/v1/rpc/portal_staff_workflow_file_list_v1", (route) =>
    route.fulfill({ status: 403, json: { code: "42501" } }),
  );
  const drawer = await openCalendarRecord(page, activeTitle);
  const overview = drawer.locator(".duty-detail-overview");
  await expect(overview).toContainText("1/1개 완료");
  await expect(overview.getByRole("progressbar", { name: "업무 진행률" })).toHaveAttribute("aria-valuenow", "100");
  const stage = drawer.locator('[data-workflow-step="run"]');
  await expect(stage.getByRole("button", { name: "선택 단계 단계 접기" })).toBeVisible();
  await expect(drawer.getByRole("region", { name: "업무 진행 요약" })).not.toContainText("첨부파일");
  const more = stage.getByRole("button", { name: "선택 단계 단계 더보기", exact: true });
  await more.click();
  await expect(stage.getByRole("button", { name: "단계 정보 · 선택 단계", exact: true })).toBeVisible();
  await expect(stage.locator(".workflow-stage-attachments")).toHaveCount(0);
  await expect(stage.getByRole("button", { name: /첨부파일 \d+개/ })).toHaveCount(0);
  await more.click();
  await expect(stage.locator(".workflow-dot-material-summary")).not.toContainText("첨부파일");
  await stage.getByRole("button", { name: "점 업무 정보 · 도움 요청", exact: true }).click();
  await expect(drawer.getByRole("complementary", { name: "점 업무 정보" }).getByRole("alert")).toBeVisible();
  await expect(drawer.getByText("자료 1.txt", { exact: true })).toHaveCount(0);
});

test("calendar detail recommends current work and earlier unfinished DOTs without overriding a manual collapse", async ({ page }) => {
  const task = seedCase(false);
  task.dueOn = seoulToday();
  task.steps = [
    { ...seedStep, key: "prepare", title: "준비 작업", status: "done",
      subtasks: [{ key: "carry", title: "남은 사전 점검", done: false, important: true }] },
    { ...seedStep, key: "run", title: "진행 작업", status: "active",
      subtasks: [{ key: "now", title: "지금 할 점검", done: false, important: false }] },
    { ...seedStep, key: "result", title: "후속 작업", status: "pending",
      subtasks: [{ key: "later", title: "다음에 할 점검", done: false, important: false }] },
  ];
  await scenario(page, "staff", [task]);
  const drawer = await openCalendarRecord(page, activeTitle);
  const summary = drawer.getByRole("region", { name: "업무 진행 요약" });
  const carry = summary.getByRole("button", { name: "점 업무로 이동 · 남은 사전 점검", exact: true });
  const now = summary.getByRole("button", { name: "점 업무로 이동 · 지금 할 점검", exact: true });
  const expandPrepare = drawer.getByRole("button", { name: "준비 작업 단계 펼치기", exact: true });
  await expect(carry).toBeVisible();
  await expect(summary.getByRole("button", { name: "점 업무로 이동 · 다음에 할 점검", exact: true })).toBeVisible();
  await expect(drawer.getByRole("button", { name: "진행 작업 단계 접기", exact: true })).toBeVisible();
  await expect(drawer.getByRole("button", { name: "후속 작업 단계 펼치기", exact: true })).toBeVisible();
  const completeCarry = drawer.getByRole("button", { name: "점 업무 완료 · 남은 사전 점검", exact: true });
  const undoCarry = drawer.getByRole("button", { name: "점 업무 완료 취소 · 남은 사전 점검", exact: true });
  await completeCarry.click();
  await expect(carry).toHaveCount(0);
  await expect(undoCarry).toBeEnabled();
  await expect(undoCarry).toBeFocused();
  await undoCarry.click();
  await expect(carry).toBeVisible();
  await expect(completeCarry).toBeFocused();
  await drawer.getByRole("button", { name: "준비 작업 단계 접기", exact: true }).click();
  await expect(expandPrepare).toBeVisible();
  await now.click();
  await drawer.getByRole("button", { name: "점 업무 완료 · 지금 할 점검", exact: true }).click();
  await expect(now).toHaveCount(0);
  await expect(expandPrepare).toBeVisible();
  await carry.click();
  await expect(drawer.locator('[data-workflow-subtask="carry"]')).toBeFocused();
});
