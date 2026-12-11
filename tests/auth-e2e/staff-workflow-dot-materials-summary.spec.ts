import { createHash } from "node:crypto";
import { expect, test } from "@playwright/test";
import { seoulToday } from "../../src/directory-presentation";
import type { StaffWorkflowFile } from "../../src/staff-workflow-files-api";
import { activeId, activeTitle, expandCalendarStage, openCalendarRecord, recordedAt, scenario, seedCase, seedStep, staffName } from "./staff-workflow-fixture";

const source: StaffWorkflowFile = {
  id:"98000000-0000-4000-8000-000000000041",caseId:activeId,kind:"material",stepKey:seedStep.key,
  dotKey:"file",name:"증빙.txt",size:3,mime:"text/plain",sha256:"a".repeat(64),uploadedAt:recordedAt,uploaderName:staffName,
};

function workWithDots() {
  const work = seedCase(false);
  work.dueOn = seoulToday();
  const dot = {done:false, important:false};
  work.steps[0].subtasks = [
    {...dot,key:"empty",title:"간단 점검",recurrence:"once"},
    {...dot,key:"repeat",title:"정기 점검",recurrence:"repeat"},
    {...dot,key:"hint",title:"수량 확인",evidenceHint:"확인서 원본"},
    {...dot,key:"file",title:"구입 증빙"},
  ];
  return work;
}

test("an empty one-off DOT stays on one line and its keyboard materials action returns focus", async ({page}) => {
  await scenario(page,"staff",[workWithDots()],{files:[source]});
  const drawer = await openCalendarRecord(page,activeTitle);
  const stage = await expandCalendarStage(drawer,seedStep.key);
  const dot = stage.locator('[data-workflow-subtask="empty"]');
  const summary = dot.locator(".workflow-dot-materials > summary");
  const more = dot.getByRole("button", {name:"점 업무 더보기 · 간단 점검"});
  const repeat = stage.locator('[data-workflow-subtask="repeat"]');
  const hint = stage.locator('[data-workflow-subtask="hint"]');
  const filed = stage.locator('[data-workflow-subtask="file"]');
  for(const width of [360,1109]) {
    await page.setViewportSize({width,height:901});
    await expect(summary).toBeHidden();
    await expect(more).toBeVisible();
    expect(await dot.evaluate(el => getComputedStyle(el).gridTemplateRows.trim().split(/\s+/).length)).toBe(1);
    await expect(dot.getByText("[자료]", {exact:true})).toHaveCount(0);
    await expect(repeat.getByText("반복", {exact:true})).toBeVisible();
    await expect(repeat.locator(".workflow-dot-materials > summary")).toBeHidden();
    await expect(hint.locator(".workflow-dot-preparation")).toBeVisible();
    await expect(hint.locator(".workflow-dot-preparation")).toHaveText("[자료] 확인서 원본");
    await expect(hint.locator(".workflow-dot-materials > summary")).toBeHidden();
    await expect(filed.locator(".workflow-dot-materials > summary")).toBeVisible();
    await expect(filed.locator(".workflow-dot-materials > summary")).toContainText("첨부파일 1개");
  }
  await more.press("Enter");
  const option = dot.getByRole("menuitem",{name:"점 업무 자료 열기 · 간단 점검"});
  await option.press("Enter");
  await expect(summary).toBeFocused();
  await expect(dot.getByText("제출된 자료가 없습니다.",{exact:true})).toBeVisible();
  await expect(dot.getByLabel("간단 점검 제출 자료 파일",{exact:true})).toBeAttached();
  await summary.press("Space");
  await expect(summary).toBeHidden();
  await expect(more).toBeFocused();
});

test("DOT expense opens after move and saves each combination independently with an optional subject", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const { commands, cases } = await scenario(page, "staff", [workWithDots()]);
  const drawer = await openCalendarRecord(page, activeTitle);
  const stage = await expandCalendarStage(drawer, seedStep.key);
  const first = stage.locator('[data-workflow-subtask="empty"]');
  const second = stage.locator('[data-workflow-subtask="repeat"]');
  const more = first.getByRole("button", { name: "점 업무 더보기 · 간단 점검" });
  await more.press("Enter");
  const menu = first.getByRole("menu", { name: "점 업무 도구 · 간단 점검", exact: true });
  const moveName = "점 업무 이동 · 간단 점검";
  const expenseName = "지출 방법 · 간단 점검";
  const expense = menu.getByRole("menuitem", { name: expenseName, exact: true });
  await expect(menu.getByRole("menuitem", { name: moveName, exact: true })).toBeVisible();
  await expect(expense).toBeVisible();
  const orderedNames = await menu.getByRole("menuitem").evaluateAll(items => items.map(item => item.getAttribute("aria-label")));
  const moveIndex = orderedNames.indexOf(moveName);
  expect(moveIndex).toBeGreaterThanOrEqual(0);
  expect(orderedNames[moveIndex + 1]).toBe(expenseName);
  await expense.press("Enter");
  const form = first.getByRole("form", { name: "지출 방법", exact: true });
  await expect(form.getByLabel("예산 출처")).toBeFocused();
  const save = form.getByRole("button", { name: "지출 방법 저장", exact: true });
  await form.getByLabel("예산 출처").selectOption("교육청");
  await expect(save).toBeDisabled();
  await form.getByLabel("결제 방식").selectOption("카드");
  await save.click();
  await expect(first.getByText("교육청 카드", { exact: true })).toBeVisible();

  await second.getByRole("button", { name: "점 업무 더보기 · 정기 점검" }).click();
  await second.getByRole("menuitem", { name: "지출 방법 · 정기 점검" }).click();
  const secondForm = second.getByRole("form", { name: "지출 방법", exact: true });
  await secondForm.getByLabel("예산 출처").selectOption("지자체");
  await secondForm.getByLabel("결제 방식").selectOption("계좌이체");
  await secondForm.getByLabel("지출과목 (선택)").fill("  차량 임차  ");
  await secondForm.getByRole("button", { name: "지출 방법 저장", exact: true }).click();
  await expect(second.getByText("지자체 계좌이체 · 차량 임차", { exact: true })).toBeVisible();
  await expect(first.getByText("교육청 카드", { exact: true })).toBeVisible();
  expect(commands.at(-1)).toMatchObject({
    op: "editTimeline", action: "update", stepKey: seedStep.key,
    subtasks: [
      expect.objectContaining({ key: "empty", expense: { budgetSource: "교육청", paymentMethod: "카드" } }),
      expect.objectContaining({ key: "repeat", expense: { budgetSource: "지자체", paymentMethod: "계좌이체", subject: "차량 임차" } }),
      expect.objectContaining({ key: "hint", evidenceHint: "확인서 원본" }),
      expect.objectContaining({ key: "file" }),
    ],
  });
  await drawer.getByRole("button", { name: "닫기", exact: true }).click();
  const agendaEntry = page.locator(`.shared-duty-calendar-agenda [data-agenda-task="${activeId}"]`);
  await expect(agendaEntry).toContainText("교육청·카드, 지자체·계좌이체");
  await expect(agendaEntry).not.toContainText("차량 임차");
  await page.reload();
  const reopenedDrawer = await openCalendarRecord(page, activeTitle);
  const reopened = await expandCalendarStage(reopenedDrawer, seedStep.key);
  await expect(reopened.getByText("교육청 카드", { exact: true })).toBeVisible();
  await expect(reopened.getByText("지자체 계좌이체 · 차량 임차", { exact: true })).toBeVisible();
  const changed = reopened.locator('[data-workflow-subtask="repeat"]');
  await changed.getByRole("button", { name: "점 업무 더보기 · 정기 점검" }).click();
  await changed.getByRole("menuitem", { name: "지출 방법 · 정기 점검" }).click();
  const changedMode = changed.getByLabel("지출 여부");
  await expect(changedMode.locator('option[value="inherit"]')).toHaveCount(0);
  await changedMode.selectOption("none");
  await changed.getByRole("button", { name: "지출 방법 저장", exact: true }).click();
  await expect(changed.getByText("지자체 계좌이체 · 차량 임차", { exact: true })).toHaveCount(0);
  expect(commands.at(-1)).toMatchObject({
    subtasks: expect.arrayContaining([expect.objectContaining({ key: "repeat", expense: null })]),
  });
  const deleted = reopened.locator('[data-workflow-subtask="empty"]');
  await deleted.getByRole("button", { name: "점 업무 더보기 · 간단 점검" }).click();
  await deleted.getByRole("menuitem", { name: "지출 방법 · 간단 점검" }).click();
  await deleted.getByLabel("결제 방식").selectOption("계좌이체");
  const current = cases.get(activeId)!;
  current.steps[0].subtasks = current.steps[0].subtasks?.filter(dot => dot.key !== "empty");
  current.revision++;
  await deleted.getByRole("button", { name: "지출 방법 저장", exact: true }).click();
  await reopenedDrawer.getByRole("button", { name: "미저장 입력 취소" }).click();
  await expect(deleted).toHaveCount(0);
  await reopenedDrawer.getByRole("button", { name: "닫기", exact: true }).click();
  await expect(reopenedDrawer).toBeHidden();
});

test("a teammate can open an authorized original directly while an empty DOT has no materials action", async ({page}) => {
  await scenario(page,"applicant",[workWithDots()],{files:[source]});
  await page.goto("/?view=common-staff-duties&dutyCase=" + activeId);
  const dot = page.locator('[data-workflow-subtask="empty"]');
  const saved = page.locator('[data-workflow-subtask="file"]');
  await expect(saved.locator(".workflow-dot-materials > summary")).toContainText("첨부파일 1개");
  await expect(dot.getByText("간단 점검",{exact:true})).toBeVisible();
  await expect(dot.locator(".workflow-dot-materials, .workflow-dot-readonly-info")).toHaveCount(0);
  await expect(dot.getByRole("button",{name:/점 업무 더보기/})).toHaveCount(0);
  await saved.locator(".workflow-dot-materials > summary").press("Enter");
  await expect(saved.getByRole("button",{name:"증빙.txt 다운로드",exact:true})).toBeVisible();
  await expect(saved.locator('input[type="file"]')).toHaveCount(0);
});


test("opening a DOT rechecks revoked files and downloading rechecks its exact position", async ({page}) => {
  const bytes = Buffer.from("123");
  const moved = { ...source, sha256: createHash("sha256").update(bytes).digest("hex") };
  const revoked = { ...moved, id: "98000000-0000-4000-8000-000000000042", name: "철회된 증빙.txt" };
  const files = [moved, revoked];
  await scenario(page, "applicant", [workWithDots()], {files});
  await page.goto("/?view=common-staff-duties&dutyCase=" + activeId);
  const dot = page.locator('[data-workflow-subtask="file"]');
  const summary = dot.locator(".workflow-dot-materials > summary");
  await expect(summary).toContainText("첨부파일 2개");
  await expect(dot.getByText(revoked.name, {exact:true})).toHaveCount(0);
  files.pop(); // The owner withdraws this reader's access before expansion.
  await summary.press("Enter");
  await expect(summary).toContainText("첨부파일 1개");
  await expect(dot.getByText(revoked.name, {exact:true})).toHaveCount(0);
  let transfers = 0, downloads = 0;
  page.on("download", () => downloads++);
  await page.route("**/storage/v1/object/**", async route => {
    transfers++;
    moved.dotKey = "repeat"; // Still readable, but now associated with a different DOT in the same stage.
    await route.fulfill({body:bytes, contentType:"text/plain"});
  });
  await dot.getByRole("button", {name:moved.name + " 다운로드"}).click();
  const newLocation = page.locator('[data-workflow-subtask="repeat"] .workflow-dot-materials > summary');
  await expect(newLocation).toContainText("첨부파일 1개");
  await expect(dot.getByRole("button", {name:moved.name + " 다운로드"})).toHaveCount(0);
  expect(transfers).toBe(1);
  expect(downloads).toBe(0);
  await newLocation.press("Enter");
  const newDot = page.locator('[data-workflow-subtask="repeat"]');
  await Promise.all([page.waitForEvent("download"), newDot.getByRole("button", {name:moved.name + " 다운로드"}).click()]);
  expect(transfers).toBe(2);
});

test("a later DOT expansion uses a fresh list even when an earlier permission check is pending", async ({page}) => {
  const prior = { ...source, id:"98000000-0000-4000-8000-000000000043", dotKey:"repeat" };
  const files = [prior, source];
  await scenario(page, "applicant", [workWithDots()], {files});
  await page.goto("/?view=common-staff-duties&dutyCase=" + activeId);
  const first = page.locator('[data-workflow-subtask="repeat"] .workflow-dot-materials');
  const second = page.locator('[data-workflow-subtask="file"] .workflow-dot-materials');
  await expect(second.locator("summary")).toContainText("첨부파일 1개");
  let calls = 0, releaseOld!: () => void, releaseNew!: () => void;
  const oldResponse = new Promise<void>(resolve => { releaseOld = resolve; });
  const newResponse = new Promise<void>(resolve => { releaseNew = resolve; });
  await page.route("**/rpc/portal_staff_workflow_file_list_v1", async route => {
    const snapshot = [...files];
    await (++calls === 1 ? oldResponse : newResponse);
    await route.fulfill({json:snapshot});
  });
  await first.locator("summary").press("Enter");
  await expect.poll(() => calls).toBe(1);
  files.pop();
  await second.locator("summary").press("Enter");
  await expect.poll(() => calls).toBe(2);
  releaseOld();
  await expect(second.locator("summary")).toContainText("자료 확인 중");
  await expect(second.getByText(source.name, {exact:true})).toHaveCount(0);
  releaseNew();
  await expect(second.locator("summary")).toContainText("자료 없음");
  await expect(first.locator("summary")).toContainText("첨부파일 1개");
  await expect(second.getByText(source.name, {exact:true})).toHaveCount(0);
});

test("a DOT preserves pending uploads and original visibility edits when its summary is pressed", async ({page}) => {
  const upload = { name:"검토 자료.txt", mimeType:"text/plain", buffer:Buffer.from("test") };
  const file = { ...source, canManageAccess:true, visibilityMode:"private" as const };
  const files: StaffWorkflowFile[] = [file];
  await scenario(page, "staff", [workWithDots()], {files, uploadFiles:[upload]});
  const policy = {visibility:"private", canManage:true, revision:0, recipientIds:[]};
  await page.route("**/rpc/portal_staff_evidence_access_v1", async route => {
    const request = route.request().postDataJSON();
    if (request.p_action === "set") { policy.visibility = request.p_visibility; policy.revision++; }
    await route.fulfill({json:policy});
  });
  const drawer = await openCalendarRecord(page, activeTitle);
  const stage = await expandCalendarStage(drawer,seedStep.key);
  const dot = stage.locator('[data-workflow-subtask="file"] .workflow-dot-materials');
  const summary = dot.locator(":scope > summary");
  await summary.press("Enter");
  const change = dot.getByRole("button", {name:source.name + " 공개 범위 변경 · 비공개"});
  await change.click();
  await dot.getByRole("radio", {name:"기관 전체 공개"}).check();
  await summary.press("Space");
  await expect(dot).toHaveJSProperty("open",true);
  await expect(dot.getByRole("radio", {name:"기관 전체 공개"})).toBeChecked();
  await drawer.getByRole("button", {name:"닫기",exact:true}).click();
  const leave = drawer.getByRole("alertdialog", {name:"작성 중인 변경"});
  await expect(leave.getByRole("button", {name:source.name + " 공개 범위 저장"})).toBeEnabled();
  await leave.getByRole("button", {name:"계속 작성"}).click();
  await dot.getByRole("button", {name:"변경 취소"}).click();
  expect(policy.revision).toBe(0);
  await dot.getByLabel("구입 증빙 제출 자료 파일", {exact:true}).setInputFiles(upload);
  await summary.press("Enter");
  await expect(dot).toHaveJSProperty("open",true);
  await expect(dot.getByText(upload.name, {exact:true})).toBeVisible();
  await drawer.getByRole("button", {name:"닫기",exact:true}).click();
  await leave.getByRole("button", {name:"점 업무 자료 저장"}).click();
  await expect(drawer).toHaveCount(0);
  expect(policy.revision).toBe(0);
  expect(files.filter(entry => entry.name === upload.name)).toMatchObject([{stepKey:seedStep.key, dotKey:"file"}]);
});
