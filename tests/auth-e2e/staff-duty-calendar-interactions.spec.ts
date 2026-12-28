import { expect, test, type Page } from "@playwright/test";
import { seoulToday } from "../../src/directory-presentation";
import { scenario, seedCase, seedStep, staffName } from "./staff-workflow-fixture";

async function calendar(page: Page) {
  await page.setViewportSize({ width: 1149, height: 909 });
  const day = seoulToday();
  const task = { ...seedCase(false), title: "예산 계획 및 운영 관리", dueOn: day,
    steps: [{ ...seedStep, subtasks: [{ key: "proof", title: "예산안 검토", important: false, done: false }] }] };
  const { commands } = await scenario(page, "staff", [task], {
    calendarOverrides: new Map([[task.id, {
      visibility: "private" as const, assignedByName: staffName, assignedByMe: true,
      assignedAt: day + "T00:00:00Z", revision: 1,
      calendar: { startOn: null, recurring: false, importance: "high" as const, color: null },
    }]]),
  });
  const rail = page.getByRole("complementary", { name: "자주 쓰는 업무", exact: true });
  const item = rail.locator(".shared-calendar-quick-item").filter({ hasText: task.title });
  await expect(item).toBeEnabled();
  await expect(rail.getByRole("button", { name: /단계 불러오기/ })).toHaveCount(0);
  const copyDate = rail.getByRole("button", { name: /에 복사$/ });
  const reads: string[] = [];
  page.on("request", req => {
    if (req.method() !== "POST") return;
    const rpc = req.url().split("/").pop()!;
    if (/^portal_staff_workflow_(get|flow|file_list|stage_references)_v1$/.test(rpc))
      reads.push(rpc.slice("portal_staff_workflow_".length, -3));
  });
  return { task, commands, rail, item, copyDate, reads };
}

test("passing over a ribbon avoids timeline IO and favorite reuse previews material counts once", async ({ page }) => {
  const { task, commands, rail, item, reads } = await calendar(page);
  const ribbon = page.locator(".shared-duty-calendar-segment button").filter({ hasText: task.title });
  await ribbon.evaluate(async button => {
    const pointer = { pointerType: "mouse", bubbles: true };
    button.dispatchEvent(new PointerEvent("pointerover", pointer));
    await new Promise(resolve => setTimeout(resolve, 40));
    button.dispatchEvent(new PointerEvent("pointerout", pointer));
    // Cover both the initial dwell and the tooltip's own delayed timeline fetch.
    await new Promise(resolve => setTimeout(resolve, 400));
  });
  await expect(page.getByRole("tooltip")).toHaveCount(0);
  expect(reads).toEqual([]);
  await expect(rail.locator(".shared-calendar-quick-tools[hidden] button")).toHaveCount(0);
  await item.press("Enter");
  await rail.getByRole("button", { name: "더보기", exact: true }).press("Enter");
  await rail.getByRole("button", { name: "새 업무로 다시 등록" }).press("Enter");
  const review = page.getByRole("dialog", { name: "업무 등록 확인", exact: true });
  await expect(review.locator(".copy-material-summary")).toContainText("자료 없음");
  await review.getByRole("button", { name: "상세 설정 후 새 업무 등록", exact: true }).press("Enter");
  const editor = page.getByRole("dialog", { name: "새 업무", exact: true });
  await expect(editor).toContainText("점 업무 1개");
  await expect(editor.getByRole("textbox", { name: "업무 명", exact: true })).toHaveValue(task.title + " (1)");
  expect(reads.sort()).toEqual(["file_list", "flow", "get", "stage_references"]);
  expect(commands).toEqual([]);
});

test("explicit copy loads counts in parallel and retries only the counts without resetting the draft", async ({ page }) => {
  const { commands, item, copyDate, reads } = await calendar(page);
  let release!: () => void;
  const gate = new Promise<void>(resolve => { release = resolve; });
  await page.route("**/rest/v1/rpc/portal_staff_workflow_get_v1", async route => {
    await gate;
    await route.fallback();
  });
  await page.route("**/rest/v1/rpc/portal_staff_workflow_file_list_v1", route =>
    route.fulfill({ status: 503, json: { message: "synthetic list failure" } }), { times: 1 });
  await item.press("Enter");
  await copyDate.press("Enter");
  const review = page.getByRole("dialog", { name: "업무 등록 확인", exact: true });
  try {
    await expect.poll(() => [...reads].sort()).toEqual(["file_list", "flow", "get", "stage_references"]);
    await expect(review.locator(".copy-material-summary")).toHaveCount(0);
    await expect(review.getByRole("button", { name: "새 업무 바로 등록", exact: true })).toBeDisabled();
  } finally { release(); }
  await expect(review.locator(".copy-material-summary")).toContainText("자료 수를 확인하지 못했습니다");
  const field = review.getByRole("textbox", { name: "1단계 점 업무 1 이름", exact: true });
  const draft = "수정 중인 예산안 검토 및 이번 달 증빙 자료 취합";
  await review.getByRole("button",{name:"새 사본 구성 변경", exact:true}).press("Enter");
  await field.fill(draft);
  await review.getByRole("button", { name: "자료 다시 확인" }).press("Enter");
  await expect(review.locator(".copy-material-summary")).toContainText("자료 없음");
  await expect(field).toHaveValue(draft);
  expect(reads.sort()).toEqual(["file_list", "file_list", "flow", "get", "stage_references", "stage_references"]);
  await page.keyboard.press("Escape");
  await page.getByRole("button", { name:"변경 버리기", exact:true }).press("Enter");
  await expect(review).toHaveCount(0);
  await expect(item).toBeFocused();
  expect(commands).toEqual([]);
});

test("failed case access never publishes a material result or enables a copy", async ({ page }) => {
  const { commands, item, copyDate } = await calendar(page);
  await page.route("**/rest/v1/rpc/portal_staff_workflow_get_v1", route =>
    route.fulfill({ status: 403, json: { code: "42501" } }));
  await item.press("Enter");
  await copyDate.press("Enter");
  const review = page.getByRole("dialog", { name: "업무 등록 확인", exact: true });
  await expect(review.getByRole("button", { name: "다시 확인", exact: true })).toBeVisible();
  await expect(review.locator(".copy-material-summary, .favorite-row.fr-dot, .favorite-row.fr-stage")).toHaveCount(0);
  await expect(review.getByRole("button", { name: "새 업무 바로 등록", exact: true })).toBeDisabled();
  expect(commands).toEqual([]);
});
