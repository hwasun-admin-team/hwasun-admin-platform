import { expect, test } from "@playwright/test";
import { seoulToday } from "../../src/directory-presentation";
import type { StaffWorkflowFile } from "../../src/staff-workflow-files-api";
import {
  activeId,
  activeTitle,
  openCalendarRecord,
  recordedAt,
  scenario,
  seedCase,
  seedStep,
  staffName,
} from "./staff-workflow-fixture";

const preparation = "안전 장비 점검표에서 전원과 비상 연락망을 확인하고 장비별 점검 결과를 자료함 앞표지에 함께 기록합니다.";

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
  test(`calendar detail measures applicable required stages and discloses authorized originals at ${width}px`, async ({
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
    await scenario(page, "staff", [task], {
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
    const drawer = await openCalendarRecord(page, activeTitle);
    const overview = drawer.locator(".duty-detail-overview");
    const ring = overview.getByRole("progressbar", { name: "필수 단계 진행률" });
    await expect(ring).toHaveAttribute("aria-valuenow", "50");
    await expect(overview).toContainText("필수 1/2단계 완료");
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
    const stage = drawer.locator('[data-workflow-step="run"]');
    const summary = drawer.getByRole("region", { name: "업무 진행 요약" });
    const showStage = summary.getByRole("button", { name: "현재 단계 열기 · 진행", exact: true });
    await showStage.click();
    const collapse = stage.getByRole("button", { name: "진행 단계 접기", exact: true });
    await expect(collapse).toBeFocused();
    await collapse.click();
    const clip = stage.getByRole("button", { name: "진행 첨부파일 3개", exact: true });
    await expect(clip).toBeVisible();
    await expect(stage.getByRole("button", { name: files[0].name + " 다운로드" })).toBeHidden();
    await clip.focus();
    await clip.press("Enter");
    await expect(stage.getByRole("button", { name: files[0].name + " 다운로드" })).toBeVisible();
    const shelf = stage.getByRole("region", { name: "진행 단계 자료함" });
    await expect(shelf.getByRole("region", { name: "점 업무 · 계약 확인" }).getByRole("button", { name: /다운로드$/ })).toHaveCount(2);
    await shelf.getByRole("combobox", {name:"자료 위치"}).selectOption({ label:"점 업무 · 계약 확인" });
    await expect(shelf.getByRole("region", { name:"단계 공통 자료" })).toHaveCount(0);
    await expect(stage.getByRole("button", { name: "진행 진행 자료 파일 선택", exact: true })).toBeVisible();
    await clip.click();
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
    await expect(ring).toHaveAttribute("aria-valuenow", "100");
    await expect(drawer.getByRole("button", { name: "업무 상태 · 진행 중" })).toBeVisible();
    await stage.getByRole("button", { name: "진행 단계 완료 취소", exact: true }).click();
    await expect(ring).toHaveAttribute("aria-valuenow", "50");
    await page.reload();
    await openCalendarRecord(page, activeTitle);
    await expect(ring).toHaveAttribute("aria-valuenow", "50");
  });

test("unavailable files reveal no paperclips and an empty stage denominator keeps the duty status", async ({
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
  await expect(overview).toContainText("적용할 필수 단계 없음");
  await expect(overview.getByRole("progressbar")).toHaveCount(0);
  await expect(overview.getByText("진행 중", { exact: true })).toBeVisible();
  const stage = drawer.locator('[data-workflow-step="run"]');
  await stage.getByRole("button", { name: "선택 단계 단계 펼치기" }).click();
  await expect(stage.locator(".workflow-stage-attachments")).toHaveCount(0);
  await expect(stage.locator(".workflow-dot-material-summary")).not.toContainText("첨부파일");
  await expect(drawer.getByText("자료 1.txt", { exact: true })).toHaveCount(0);
});
