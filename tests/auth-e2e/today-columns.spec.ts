import { expect, test } from "@playwright/test";
import { seoulToday } from "../../src/directory-presentation";
import { emptyDutyMetadata } from "../../src/shared-duty-metadata";
import { defaultSharedDutyCalendar, type SharedDuty } from "../../src/shared-staff-duty-api";
import { dutyDateAdd } from "../../src/staff-duty-progress";
import { accessFixtureIds as ids } from "../account-access-route-fixture";
import { managerName, recordedAt, scenario, seedCase, seedStep, staffName, type Case } from "./staff-workflow-fixture";

const url = "/?view=common-staff-duties&dutyWindow=today";
const id = (n: number) => "98000000-0000-4000-8000-" + String(n).padStart(12, "0");
const duty = (n: number, title: string, dueOn: string | null, operator = false): Case => ({
  ...seedCase(false), id: id(n), dutyId: id(n), title, dueOn,
  assigneeId: operator ? ids.operator : ids.staff, assigneeName: operator ? managerName : staffName,
});

for (const width of [320, 1149]) {
  test("개인·공유·협조 일정을 한 번씩 표시하고 설정 없이 요청과 공유 업무를 연다 " + width, async ({ page }, testInfo) => {
    test.setTimeout(80_000);
    await page.setViewportSize({ width, height: width === 320 ? 780 : 909 });
    await page.emulateMedia({ reducedMotion: "reduce" });
    const today = seoulToday();
    const personal = duty(701, "개인 수업 자료 정리", dutyDateAdd(today, 1), true);
    const primary = duty(702, "팀 공개 강의실 점검", today, true);
    const joint = duty(703, "공동 담당 겨울방학 프로그램별 교구 대여 현황과 반납 예정일 확인", today);
    const viewer = duty(704, "교육팀 공개 수업 배치도", today);
    const late = duty(705, "이전 달 교구비 정산", dutyDateAdd(today, -1), true);
    const received = {
      id: id(706), caseId: viewer.id, dutyId: viewer.id, caseTitle: viewer.title, stepKey: seedStep.key,
      stepTitle: seedStep.title, dotKey: "room", dotTitle: "협조 요청 좌석 수 확인", occurrenceOn: null,
      startOn: today, dueOn: today, requesterId: ids.staff, requesterName: staffName,
      assigneeId: ids.operator, assigneeName: managerName, note: "배치도와 좌석 수를 대조해 주세요.\n예비 좌석은 별도로 표시해 주세요.", response: "좌석 자료 제출",
      done: false, revision: 1, canManage: false, canWork: true, metadata: emptyDutyMetadata, files: [], sharedFiles: [],
    };
    const sent = { ...received, id: id(707), caseId: primary.id, dutyId: primary.id, caseTitle: primary.title,
      dotKey: "supply", dotTitle: "보낸 협조 소모품 확인", requesterId: ids.operator, requesterName: managerName,
      assigneeId: ids.staff, assigneeName: staffName, canManage: true, canWork: false,
      note: "재고 수량을 확인해 주세요.", response: "재고가 충분합니다." };
    const detailReads: string[] = [];
    const original = { id: id(708), caseId: received.caseId, kind: "material", stepKey: received.stepKey,
      dotKey: received.dotKey, name: "좌석배치도.pdf", mime: "application/pdf", size: 32, sha256: "1".repeat(64),
      uploaderName: staffName, uploadedAt: recordedAt };
    const reply = { ...original, id: id(709), name: "좌석확인표.pdf", uploaderName: managerName, sha256: "2".repeat(64) };
    const { commands } = await scenario(page, "operator", [personal, primary, joint, viewer, late], {
      calendarOverrides: new Map<string, Partial<SharedDuty>>([
        [personal.id, { visibility: "private", assigneeName: managerName, calendar: { ...defaultSharedDutyCalendar, startOn: today } }],
        [primary.id, { visibility: "team", assigneeName: managerName }],
        [joint.id, { visibility: "private", assignmentRole: "coassignee", coAssignees: [{ id: ids.operator, name: managerName }] }],
        [viewer.id, { visibility: "team", assignmentRole: "viewer" }],
        [late.id, { visibility: "private", assigneeName: managerName }],
      ]),
      dotPlanRpc: (route, rpc) => {
        expect(rpc).toBe("portal_staff_workflow_dot_plans_v1");
        const { p_mode, p_plan_id } = route.request().postDataJSON();
        if (p_mode === "one") {
          detailReads.push(p_plan_id);
          const rows = [{ ...received, sharedFiles: [original], files: [reply] }, sent].filter(row => row.id === p_plan_id);
          return route.fulfill({ json: { rows } });
        }
        return route.fulfill({ json: { rows: [received, sent] } });
      },
    });
    await page.goto(url);
    const columns = page.locator(".today-columns");
    const mine = columns.locator("section.today-personal").getByRole("list", { name: "남은 업무", exact: true });
    const together = columns.locator("section.today-shared").getByRole("list", { name: "공유 업무 목록", exact: true });
    const coop = columns.locator("section.today-cooperation").getByRole("list", { name: "처리할 협조", exact: true });
    await expect(mine.getByRole("listitem")).toHaveCount(1);
    await expect(mine).toContainText(personal.title);
    await expect(together.getByRole("listitem")).toHaveCount(2);
    await expect(coop.getByRole("listitem")).toHaveCount(1);
    await expect(coop).toContainText(received.dotTitle);
    const note = coop.locator(".today-request-note");
    const preview = coop.locator("summary").filter({ hasText: "요청 내용" });
    await expect(preview).toBeVisible();
    await expect(note).toBeHidden();
    await preview.press("Enter");
    await expect(note).toBeVisible();
    await expect(note).toHaveText(received.note);
    await preview.press("Space");
    await expect(note).toBeHidden();
    await expect(together).not.toContainText(received.dotTitle);
    for (const title of [primary.title, joint.title]) await expect(together).toContainText(title);
    // A received DOT may name the parent as context, without making the entire duty mine.
    const titles = columns.locator(".today-list .today-name");
    await expect(titles).toHaveCount(4);
    await expect(titles.filter({ hasText: viewer.title })).toHaveCount(0);
    await expect(titles.filter({ hasText: sent.dotTitle })).toHaveCount(0);
    await expect(together.getByRole("link", { name: primary.title + " 업무 상세 (새 창)", exact: true })).toHaveText("업무 상세");
    await expect(together.getByRole("button", { name: primary.title + " 업무 완료", exact: true })).toBeEnabled();
    await expect(coop.getByRole("button", { name: received.dotTitle + " 협조 완료", exact: true })).toBeEnabled();
    await expect(together.getByRole("listitem").filter({hasText:joint.title}).locator(".today-finish")).toHaveCount(0);
    await expect(together).toContainText("대표 담당자만 완료");
    const readOnly = columns.locator(".tt-team");
    await expect(readOnly).toContainText("열람");
    await expect(readOnly.locator('a[href*="resultDuty=' + viewer.id + '"]')).toContainText(viewer.title);
    await expect(readOnly.getByRole("button", { name: /완료$/ })).toHaveCount(0);
    await expect(page.getByRole("group", { name: "추가 기능" })).toHaveCount(0);
    await expect(page.locator("section.today-late-preview")).toContainText(late.title);
    await expect(columns.locator(".today-late-preview")).toHaveCSS("border-top-color","rgb(194, 53, 98)");
    await expect(columns.locator(".tt-late-list .duty-late-badge").first()).toHaveCSS("color","rgb(148, 32, 68)");
    await expect(columns.locator(".today-cooperation")).toHaveCSS("border-top-color","rgb(183, 117, 37)");
    await expect(columns.locator(".today-shared")).toHaveCSS("border-top-color","rgb(59, 136, 114)");
    await expect(mine.locator(".today-point i")).toHaveCSS("background-color","rgb(194, 194, 194)");
    const inbox = page.getByRole("button", { name: "협조 요청 보기", exact: true });
    const shared = page.getByRole("button", { name: "공유 업무 보기", exact: true });
    await expect(inbox).toBeEnabled();
    await expect(shared).toBeEnabled();
    expect(await page.locator(".today-stream, .today-columns, .today-personal, .today-together, .today-late-preview")
      .evaluateAll(elements => elements.every(el => el.scrollWidth <= el.clientWidth + 1))).toBe(true);
    await page.screenshot({ path: testInfo.outputPath("today-columns-" + width + ".png") });

    const selected = mine.getByRole("button", { name: personal.title + " 완료" });
    await selected.click();
    await expect(selected).toHaveAttribute("aria-expanded","true");
    await inbox.press("Enter");
    const panel = page.locator(".tt-panel");
    await expect(panel).toHaveAttribute("data-view","inbox");
    await expect(panel).toHaveCSS("background-color","rgb(255, 249, 241)");
    await expect(panel.getByRole("heading",{name:"협조 업무"})).toBeVisible();
    await expect(panel.locator(".tt-track [aria-current]")).toContainText("담당자 완료");
    await expect(panel.getByRole("button",{name:received.dotTitle+" 완료"})).toBeEnabled();
    await expect(panel.locator('a[href*="dotAssignment=' + received.id + '"]')).toContainText(received.dotTitle);
    expect(detailReads).toEqual([]);
    const show = panel.getByRole("button", { name: "요청·답변 보기", exact: true });
    await show.click();
    const details = panel.locator(".calendar-cooperation-comparison");
    for (const text of [received.note, original.name, received.response, reply.name]) await expect(details).toContainText(text);
    await expect(panel).toContainText("직접 완료 필요");
    await page.screenshot({ path: testInfo.outputPath("today-request-" + width + ".png") });
    await panel.getByRole("button", { name: "보낸 요청", exact: true }).click();
    await expect(details).toHaveCount(0);
    await expect(panel.locator('a[href*="dotAssignment=' + sent.id + '"]')).toContainText(sent.dotTitle);
    await show.click();
    await expect(details).toContainText(sent.note);
    await expect(details).toContainText(sent.response);
    await expect(details).not.toContainText(original.name);
    expect(detailReads).toEqual([received.id, sent.id]);
    expect(page.context().pages()).toHaveLength(1);
    await page.keyboard.press("Escape");
    await expect(inbox).toBeFocused();
    await shared.click();
    await expect(panel).toHaveAttribute("data-view","shared");
    await expect(panel).toHaveCSS("background-color","rgb(241, 250, 246)");
    await expect(panel.locator('a[href*="resultDuty=' + viewer.id + '"]')).toContainText("팀 공유 · 열람 전용");
    await expect(panel.locator('a[href*="resultDuty=' + joint.id + '"]')).toContainText("대표 담당자가 전체 완료");
    await page.screenshot({ path: testInfo.outputPath("today-shared-" + width + ".png") });
    for (const row of [joint, viewer]) {
      await expect(panel.locator('a[href*="resultDuty=' + row.id + '"]')).toContainText(row.title);
    }
    await panel.getByRole("button", { name: "공동 담당 1", exact: true }).click();
    await expect(panel).toContainText(joint.title);
    await expect(panel).not.toContainText(viewer.title);
    await panel.getByRole("button", { name: "뒤로가기", exact: true }).click();
    await expect(shared).toBeFocused();
    await expect(selected).toHaveAttribute("aria-expanded","true");
    expect(commands).toEqual([]);
  });
}

test("기한 지난 업무는 직접 처리할 세 건을 우선 표시하고 체크 항목과 반복 회차를 정확히 연다", async ({ page, context }) => {
  test.setTimeout(90_000);
  await page.setViewportSize({ width: 320, height: 780 });
  const today = seoulToday();
  const date = (offset: number) => dutyDateAdd(today, offset);
  const primary = duty(711, "담당 수업 결과 보고", date(-5));
  const child = "교구 수량표 대조";
  const parent = duty(712, "교육실 비품 정리", null);
  const repeat = duty(713, "매일 출입문 점검", date(-2));
  const joint = duty(714, "공동 담당 자료 검토", date(-10), true);
  const viewer = duty(715, "다른 직원의 공개 업무", date(-11), true);
  const { commands } = await scenario(page, "staff", [primary, parent, repeat, joint, viewer], {
    browserContext: context,
    calendarOverrides: new Map<string, Partial<SharedDuty>>([
      [primary.id, { visibility: "private" }],
      [parent.id, { visibility: "private", structure: { section: "물품관리", workType: null, checklist: [
        { title: "교구함 정리", workType: null },
        { title: child, workType: null, schedule: { startOn: null, dueOn: date(-3), recurring: false } },
      ] } }],
      [repeat.id, { visibility: "private", calendar: { ...defaultSharedDutyCalendar, recurring: true, repeat: "daily" },
        datePresence: [{ date: date(-2), visible: false, childIndex: null }] }],
      [joint.id, { assignmentRole: "coassignee", assigneeName: managerName, coAssignees: [{ id: ids.staff, name: staffName }] }],
      [viewer.id, { assignmentRole: "viewer", assigneeName: managerName }],
    ]),
  });
  await page.goto(url);
  const preview = page.locator("section.today-late-preview");
  await expect(preview.locator("a[href*='resultDuty=']")).toHaveCount(3);
  await expect(preview).not.toContainText(joint.title);
  await expect(preview).not.toContainText(viewer.title);
  for (const [item, title, day, suffix] of [
    [primary, primary.title, date(-5), ""],
    [parent, child, date(-3), "&resultChild=1"],
    [repeat, repeat.title, date(-1), "&resultDate=" + date(-1)],
  ] as const) {
    const link = preview.locator('a[href="?view=common-staff-duties&resultDuty=' + item.id + suffix + '"]');
    await expect(link).toContainText(title);
    await expect(link).toHaveAttribute("target", "_blank");
    const next = context.waitForEvent("page");
    await link.click();
    const calendar = await next;
    const drawer = calendar.getByRole("dialog", { name: title, exact: true });
    await expect(drawer).toBeVisible();
    await expect(drawer.locator('.duty-detail-dates time[datetime="' + day + '"]').first()).toBeVisible();
    await expect(calendar).not.toHaveURL(/resultDuty|resultChild|resultDate/);
    await calendar.close();
    await page.bringToFront();
    await expect(preview).toBeVisible();
  }
  // A stale link must not silently open the entire parent or a different occurrence.
  for (const target of [parent.id + "&resultChild=99", repeat.id + "&resultDate=" + date(-2)]) {
    await page.goto("/?view=common-staff-duties&resultDuty=" + target);
    await expect(page.getByText(/해당 항목이나 회차를 찾을 수 없습니다/)).toBeVisible();
    await expect(page.getByRole("dialog")).toHaveCount(0);
    await expect(page).not.toHaveURL(/resultDuty|resultChild|resultDate/);
  }
  expect(commands).toEqual([]);
});
