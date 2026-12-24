import { expect, test } from "@playwright/test";
import { seoulToday } from "../../src/directory-presentation";
import type { StaffWorkflowFile } from "../../src/staff-workflow-files-api";
import type { WorkflowFlowLink } from "../../src/staff-workflow-flow";
import { activeId, earlierId, expandCalendarStage, openCalendarRecord, recordedAt, scenario, seedCase, seedStep, staffName } from "./staff-workflow-fixture";

const day = seoulToday();
const memoRpc = "**/rest/v1/rpc/portal_staff_stage_memo_previews_v1";
function material(id: string, name: string, caseId = activeId, dotKey: string | null = null): StaffWorkflowFile {
  return { id, name, caseId, kind: "material", stepKey: seedStep.key, dotKey, mime: "text/plain", size: 1,
    sha256: "a".repeat(64), uploadedAt: recordedAt, uploaderName: staffName };
}

test("ribbon preview shows the full ordered timeline, attachment counts for stages, DOTs and linked originals, and rechecks on focus", async ({ page }) => {
  await page.setViewportSize({ width: 1109, height: 901 });
  const record = seedCase(false);
  record.dueOn = day;
  record.steps = [{ ...seedStep, status: "done", subtasks: [{ key: "check", title: "합성 접수 확인", done: true, important: true }] },
    ...Array.from({ length: 15 }, (_, i) => ({ ...seedStep, key: "step-" + i, title: "합성 계획 단계 " + (i + 2),
      status: i === 0 ? "waiting" as const : "pending" as const })),
  ];
  const direct = material("98000000-0000-4000-8000-000000000095", "직접-단계.txt");
  const dotFile = material("98000000-0000-4000-8000-000000000096", "직접-DOT.txt", activeId, "check");
  const linkedFile = material("98000000-0000-4000-8000-000000000097", "연결-선택자료.txt", earlierId);
  const link: WorkflowFlowLink = { id: "98000000-0000-4000-8000-000000000098", caseId: activeId, caseTitle: record.title,
    stepKey: "step-0", stepTitle: record.steps[1].title, dutyId: earlierId, title: "합성 이전 회차 DOT", childIndex: null,
    occurrenceOn: day, linkedAt: recordedAt, completedAt: recordedAt, hasWorkflow: true, sourceCaseId: earlierId, canShareFiles: false, files: [linkedFile] };
  const requests: string[] = [];
  page.on("request", req => requests.push(new URL(req.url()).pathname));
  const { cases } = await scenario(page, "staff", [record], { files: [direct, dotFile],
    flowRpc: async route => route.fulfill({ json: { links: route.request().postDataJSON().p_case_id === activeId ? [link] : [], handoffs: [], recipients: [] } }) });
  const band = page.locator('.shared-duty-calendar-segment button').filter({ hasText: record.title });
  const tooltip = page.getByRole("tooltip");
  await band.hover();
  await expect(tooltip).toContainText("현재 2단계");
  await expect(tooltip).toContainText("완료 1/16단계");
  await expect(tooltip).toContainText("DOT 2건");
  await expect(tooltip.getByRole("list", { name: "진행 단계", exact: true }).locator(":scope > li")).toHaveCount(16);
  const first = tooltip.locator(".calendar-timeline-stages > li").first();
  await expect(first.locator(":scope > .calendar-timeline-files")).toHaveAccessibleName("첨부파일 1개");
  await expect(tooltip).not.toContainText(direct.name);
  await expect(first.locator(".calendar-timeline-dots .calendar-timeline-files")).toHaveAccessibleName("첨부파일 1개");
  await expect(tooltip).not.toContainText(dotFile.name);
  const current = tooltip.locator('[aria-current="step"]');
  await expect(current).toContainText(link.title);
  await expect(current.locator(".calendar-timeline-dots .calendar-timeline-files")).toHaveAccessibleName("첨부파일 1개");
  await expect(tooltip).not.toContainText(linkedFile.name);
  await expect(tooltip).not.toContainText("담당자");
  await tooltip.hover();
  await page.mouse.wheel(0, 1600);
  await expect.poll(() => tooltip.evaluate(node => node.scrollTop)).toBeGreaterThan(0);
  await expect(tooltip).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(tooltip).toHaveCount(0);
  const stored = cases.get(activeId)!;
  stored.steps[0].subtasks!.push({ key: "new-dot", title: "저장한 새 DOT", done: false, important: false });
  await band.focus();
  await expect(tooltip).toContainText("DOT 3건");
  await expect(tooltip).toContainText("저장한 새 DOT");
  await band.press("PageDown");
  await expect.poll(() => tooltip.evaluate(node => node.scrollTop)).toBeGreaterThan(0);
  expect(requests.some(path => path.includes("/storage/v1/object/"))).toBe(false);
  await band.press("Enter");
  await expect(page.getByRole("dialog", { name: record.title, exact: true })).toBeVisible();
  await expect(tooltip).toHaveCount(0);
});

test("private stage memos appear on the ribbon, agenda and stage tool and clear on window focus", async ({ page }) => {
  await page.setViewportSize({ width: 1109, height: 901 });
  const record = seedCase(false);
  record.dueOn = day;
  const preview = { caseId: activeId, stepKey: seedStep.key, title: seedStep.title, count: 2,
    shared: false, excerpt: "합성 개인 메모 · 접수 후 원본 대조" };
  let visible = true;
  const requests: string[][] = [];
  const { commands } = await scenario(page, "staff", [record], {
    memoPreviewsRpc: async route => {
      requests.push(route.request().postDataJSON().p_case_ids);
      await route.fulfill({ json: { previews: visible ? [preview] : [] } });
    },
  });

  const band = page.locator(".shared-duty-calendar-segment button").filter({ hasText: record.title });
  const mark = band.locator(".calendar-stage-memo-mark");
  const agendaMemo = page.locator(`[data-agenda-task="${record.dutyId}"] .calendar-stage-memo-preview`);
  const tooltip = page.getByRole("tooltip");
  const tooltipMemo = tooltip.locator(".calendar-stage-memo-preview");
  await expect(mark).toBeVisible();
  expect(requests[0]).toEqual([activeId]);
  await expect(agendaMemo).toBeVisible();
  await expect(agendaMemo).toContainText("메모 2건");
  await expect(agendaMemo).toContainText(preview.excerpt);
  await band.hover();
  await expect(tooltipMemo).toBeVisible();
  await expect(tooltipMemo).toContainText("나만 보기");
  await expect(tooltipMemo).toContainText(preview.excerpt);
  await page.keyboard.press("Escape");

  const drawer = await openCalendarRecord(page, record.title);
  const stage = await expandCalendarStage(drawer, seedStep.key);
  const memo = stage.locator(".workflow-stage-actions").getByRole("button", { name: "단계 메모·참고 자료", exact: true });
  await expect(memo).toHaveClass(/workflow-action-labelled/);
  await expect(memo).toHaveText("메모·참고 " + preview.count);
  await page.keyboard.press("Escape");
  await expect(drawer).toHaveCount(0);

  await band.hover();
  await expect(tooltipMemo).toContainText(preview.excerpt);
  visible = false;
  const refreshed = page.waitForResponse(memoRpc);
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  await refreshed;
  await expect(mark).toHaveCount(0);
  await expect(agendaMemo).toHaveCount(0);
  await expect(tooltipMemo).toHaveCount(0);
  await expect(page.getByText(preview.excerpt, { exact: false })).toHaveCount(0);
  expect(commands).toEqual([]);
});

test("an older shared memo response cannot restore excerpts after access is denied", async ({ page }) => {
  const record = seedCase(false);
  record.dueOn = day;
  const preview = { caseId: activeId, stepKey: seedStep.key, title: seedStep.title, count: 1,
    shared: true, excerpt: "합성 공유 메모 · 원본 확인" };
  let mode: "allowed" | "delayed" | "denied" = "allowed";
  let delayed = false;
  let release!: () => void;
  const pending = new Promise<void>(resolve => { release = resolve; });
  await scenario(page, "staff", [record], {
    memoPreviewsRpc: async route => {
      if (mode === "denied") return route.fulfill({ status: 403, json: { code: "42501" } });
      if (mode === "delayed") {
        delayed = true;
        await pending;
      }
      await route.fulfill({ json: { previews: [preview] } });
    },
  });
  const agendaMemo = page.locator(".shared-duty-calendar-agenda .calendar-stage-memo-preview");
  await expect(agendaMemo).toContainText(seedStep.title + " · 공유");
  await expect(agendaMemo).toContainText(preview.excerpt);
  mode = "delayed";
  const started = page.waitForRequest(memoRpc);
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  const first = await started;
  try {
    await expect.poll(() => delayed).toBe(true);
    await expect(agendaMemo).toHaveCount(0);
    mode = "denied";
    const denied = page.waitForResponse(memoRpc);
    await page.evaluate(() => window.dispatchEvent(new Event("focus")));
    expect((await denied).status()).toBe(403);
  } finally {
    release();
  }
  const late = await first.response();
  expect(late?.status()).toBe(200);
  await late?.finished();
  await page.locator(".shared-duty-calendar-segment button").filter({ hasText: record.title }).hover();
  await expect(page.getByRole("tooltip")).toContainText(seedStep.title);
  await expect(page.locator(".calendar-stage-memo-mark, .calendar-stage-memo-preview")).toHaveCount(0);
  await expect(page.getByText(preview.excerpt, { exact: false })).toHaveCount(0);
});

test("a late or forbidden preview cannot show the previous case or start reading its attachments", async ({ page }) => {
  const first = seedCase(false), second = seedCase(true);
  first.dueOn = day; second.dueOn = day; second.status = "open";
  await scenario(page, "staff", [first, second]);
  const reads: string[] = [];
  page.on("request", req => {
    if (req.url().endsWith("/portal_staff_workflow_file_list_v1") || req.url().endsWith("/portal_staff_workflow_flow_v1")) {
      reads.push(String(req.postDataJSON()?.p_case_id));
    }
  });
  let release!: () => void;
  const wait = new Promise<void>(resolve => { release = resolve; });
  let pending = false;
  await page.route("**/rest/v1/rpc/portal_staff_workflow_get_v1", async route => {
    if (route.request().postDataJSON().p_case_id === activeId) {
      pending = true;
      await wait;
      return route.fulfill({ status: 403, json: { code: "42501" } });
    }
    return route.fallback();
  });
  const ribbons = page.locator(".shared-duty-calendar-segment button");
  await ribbons.filter({ hasText: first.title }).hover();
  await expect.poll(() => pending).toBe(true);
  await ribbons.filter({ hasText: second.title }).hover();
  const tooltip = page.getByRole("tooltip");
  await expect(tooltip).toContainText(second.title);
  await expect(tooltip).toContainText("완료 1/1단계");
  release();
  await expect(tooltip).toContainText(second.title);
  await ribbons.filter({ hasText: first.title }).hover();
  await expect(tooltip).toContainText("진행 타임라인을 확인할 수 없습니다.");
  expect(reads).not.toContain(activeId);
});
