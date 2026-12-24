import { expect, test } from "@playwright/test";
import { seoulToday } from "../../src/directory-presentation";
import { emptyDutyMetadata } from "../../src/shared-duty-metadata";
import type { StaffWorkflowFile } from "../../src/staff-workflow-files-api";
import { activeId, earlierId, openCalendarRecord, recordedAt, scenario, seedCase, seedStep, staffName } from "./staff-workflow-fixture";

function progressCase() {
  const task = seedCase(false);
  task.dueOn = seoulToday();
  task.steps = [{ ...seedStep, status: "active", subtasks: [
    { key: "inspect", title: "합성 검수표 확인", important: false, done: false },
  ] }];
  return task;
}

function deferred() {
  let release!: () => void;
  const pending = new Promise<void>(resolve => { release = resolve; });
  return { pending, release };
}

test("자료함을 열 때만 지난 사례를 읽고 점·단계 완료 중 자료 검색과 단계 위치를 유지한다", async ({ page }) => {
  const task = progressCase();
  const previous = seedCase(true);
  const files: StaffWorkflowFile[] = [activeId, earlierId].map((caseId, index) => ({
    id: "98000000-0000-4000-8000-00000000009" + index,
    caseId, stepKey: seedStep.key, kind: "material", mime: "text/plain", sha256: "e".repeat(64), size: 1,
    name: index ? "합성 지난 서류.txt" : "합성 검수표.txt", uploadedAt: recordedAt, uploaderName: staffName,
  }));
  const { commands } = await scenario(page, "staff", [task, previous], { files });
  const reads: string[] = [];
  const slowFiles = deferred();
  const slowProgress = deferred();
  await page.route("**/rest/v1/rpc/portal_staff_workflow_*", async route => {
    const rpc = route.request().url().split("portal_staff_workflow_")[1];
    const args = route.request().postDataJSON();
    const caseId = args.p_case_id;
    if (caseId === activeId || caseId === earlierId) reads.push((caseId === activeId ? "" : "past:") + rpc);
    if (caseId === activeId && rpc === "file_list_v1") await slowFiles.pending;
    if (caseId === activeId && rpc === "get_v1" && commands.length) await slowProgress.pending;
    await route.fallback();
  });
  const drawer = await openCalendarRecord(page, task.title);
  const step = drawer.locator('[data-workflow-step="' + seedStep.key + '"]');
  const completeDot = step.getByRole("button", { name: "점 업무 완료 · 합성 검수표 확인", exact: true });
  await expect(completeDot).toBeEnabled();
  await expect.poll(() => reads.filter(rpc => rpc === "stage_references_v1").length).toBe(1);
  slowFiles.release();
  const shelfButton = step.getByRole("button", { name: seedStep.title + " 자료함 열기", exact: true });
  await expect(shelfButton).toBeEnabled();
  expect(reads.filter(rpc => rpc.startsWith("past:"))).toEqual([]);
  expect(reads.filter(rpc => rpc === "stage_references_v1")).toHaveLength(1);
  await shelfButton.click();
  const shelf = step.getByRole("region", { name: seedStep.title + " 단계 자료함" });
  await expect(shelf).toContainText("텍스트 문서 · 완료 사례 1건");
  expect(reads.filter(rpc => rpc.startsWith("past:")).sort()).toEqual(["past:file_list_v1", "past:get_v1"]);
  const search = shelf.getByRole("searchbox");
  await search.fill("검수");
  reads.length = 0;
  await completeDot.press("Enter");
  await expect.poll(() => reads.includes("get_v1")).toBe(true);
  await expect(completeDot).toBeDisabled();
  await expect(search).toHaveValue("검수");
  slowProgress.release();
  await expect(step.getByRole("button", { name: "점 업무 완료 취소 · 합성 검수표 확인", exact: true })).toBeEnabled();
  await step.getByRole("button", { name: seedStep.title + " 단계 완료", exact: true }).click();
  await expect(step.getByRole("button", { name: seedStep.title + " 단계 완료 취소", exact: true })).toBeEnabled();
  await expect(search).toHaveValue("검수");
  expect(commands).toMatchObject([{ op: "editTimeline", expectedRevision: 1 }, { op: "step", expectedRevision: 2 }]);
  expect(reads.filter(rpc => rpc === "get_v1")).toHaveLength(2);
  expect(reads.filter(rpc => rpc.startsWith("past:") || ["file_list_v1", "stage_references_v1", "flow_v1"].includes(rpc))).toEqual([]);
});

test("저장 응답이 없으면 같은 요청으로 재시도하고, 오래된 결과와 접근 거부는 새로 조회한다", async ({ page }) => {
  const task = progressCase();
  const oldCase = structuredClone(task);
  const { commands } = await scenario(page, "staff", [task]);
  const ids: string[] = [];
  await page.route("**/rest/v1/rpc/portal_staff_workflow_command_v1", route => {
    ids.push(route.request().postDataJSON().p_request_id);
    if (ids.length === 1) return route.fulfill({ status: 503, json: { message: "synthetic interrupted response" } });
    return route.fallback();
  });
  const drawer = await openCalendarRecord(page, task.title);
  const complete = drawer.getByRole("button", { name: "점 업무 완료 · 합성 검수표 확인", exact: true });
  await complete.click();
  await expect(drawer.getByRole("button", { name: "같은 요청 다시 보내기" })).toBeEnabled();
  await expect(complete).toBeDisabled();
  let reads = 0;
  await page.route("**/rest/v1/rpc/portal_staff_workflow_get_v1", route => {
    if (route.request().postDataJSON().p_case_id !== activeId) return route.fallback();
    reads++;
    if (reads === 1) return route.fulfill({ json: { case: oldCase, history: [], canEdit: true, canManage: false, workCompletedAt: null } });
    if (reads === 2) return route.fulfill({ status: 403, json: { code: "42501" } });
    return route.fallback();
  });
  await drawer.getByRole("button", { name: "같은 요청 다시 보내기" }).click();
  await expect(drawer.getByRole("alert").filter({ hasText: "저장한 진행 상태" })).toBeVisible();
  const refresh = drawer.getByRole("button", { name: "다시 조회", exact: true });
  await refresh.click();
  await expect(drawer.getByRole("alert").filter({ hasText: "현재 권한" })).toBeVisible();
  await expect(drawer.locator("[data-workflow-step]")).toHaveCount(0);
  await refresh.click();
  await expect(drawer.getByRole("button", { name: "점 업무 완료 취소 · 합성 검수표 확인", exact: true })).toBeEnabled();
  expect(ids).toEqual([ids[0], ids[0]]);
  expect(commands).toHaveLength(1);
});

test("반복 일정의 점 완료 확인만 실패하면 같은 회차만 다시 읽고 다시 저장하지 않는다", async ({page}) => {
  const task = progressCase();
  const today = task.dueOn!;
  const dot = task.steps[0].subtasks![0];
  dot.recurrence = "repeat";
  const plan = {
    id: "98000000-0000-4000-8000-000000000099", caseId: task.id, dutyId: task.dutyId,
    caseTitle: task.title, stepKey: seedStep.key, stepTitle: seedStep.title, dotKey: dot.key, dotTitle: dot.title,
    occurrenceOn: today, startOn: null, dueOn: null, requesterId: task.assigneeId, requesterName: staffName,
    assigneeId: null, assigneeName: null, note: "", response: "", done: false, revision: 1, checkedWithStage: false,
    canManage: true, canWork: true, metadata: emptyDutyMetadata, files: [], sharedFiles: [],
  };
  let reads = 0;
  let writes = 0;
  await scenario(page, "staff", [task], {
    calendarOverrides: new Map([[task.dutyId, { visibility: "private",
      calendar: { startOn: today, importance: "low", color: null, recurring: true, repeat: "daily" },
    }]]),
    dotPlanRpc: async (route, rpc) => {
      const body = route.request().postDataJSON();
      if (rpc === "portal_staff_workflow_dot_plans_v1") {
        if (body.p_mode !== "case") return route.fulfill({json:{rows:[]}});
        if (++reads === 2) return route.fulfill({status:503,json:{message:"temporary read failure"}});
        return route.fulfill({json:{rows:[plan]}});
      }
      expect(body.p_command).toMatchObject({op:"setDone", id:plan.id, done:true});
      writes++;
      plan.done = true;
      plan.revision++;
      await route.fulfill({json:{id:plan.id}});
    },
  });
  const drawer = await openCalendarRecord(page, task.title);
  const step = drawer.locator('[data-workflow-step="' + seedStep.key + '"]');
  const complete = step.getByRole("button", { name: "점 업무 완료 · " + dot.title, exact: true });
  await expect(complete).toBeEnabled();
  const redundant: string[] = [];
  page.on("request", req => {
    if (/portal_staff_workflow_(get|file_list|stage_references|flow)_v1$/.test(req.url())
      && req.postDataJSON().p_case_id === task.id) redundant.push(req.url());
  });
  await complete.click();
  await drawer.getByRole("button", { name:"회차 다시 조회" }).click();
  await expect(step.getByRole("button", {name:"점 업무 완료 취소 · " + dot.title, exact:true})).toBeEnabled();
  expect({reads,writes,redundant}).toEqual({reads:3,writes:1,redundant:[]});
});
