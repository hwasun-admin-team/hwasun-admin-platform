import { expect, test, type Locator } from "@playwright/test";
import { seoulToday } from "../../src/directory-presentation";
import { dutyDateAdd } from "../../src/staff-duty-progress";
import { type SharedDuty } from "../../src/shared-staff-duty-api";
import { emptyDutyMetadata } from "../../src/shared-duty-metadata";
import { accessFixtureIds as ids } from "../account-access-route-fixture";
import { managerName, recordedAt, scenario, seedCase, seedStep, staffName } from "./staff-workflow-fixture";

const peer = { id: "91000000-0000-4000-8000-000000000010", name: "합성 교육팀 동료", team: "교육팀" };
const external = { id: ids.applicant, name: "합성 타팀 동료", team: "행정팀" };
const uuid = (n: number) => "98000000-0000-4000-8000-0000000000" + n;

for (const width of [360, 1149]) {
  test("받은 업무에서 날짜 미정 공동 담당 업무의 현재 단계, 인계, 협조로 바로 이동 " + width, async ({ page }) => {
    await page.setViewportSize({ width, height: 840 });
    const today = seoulToday();
    const assigned = { ...seedCase(false), assigneeId: peer.id, assigneeName: peer.name, title: "공동 검토 자료",
      assignmentRole: "coassignee" as const, coAssignees: [{ id: ids.staff, name: staffName }],
      steps: [{ ...seedStep, title: "도착 확인", status: "done" as const },
        { ...seedStep, key: "verify", title: "자료 대조", status: "active" as const }] };
    const duty: SharedDuty = { ...assigned, visibility: "private", assignedAt: recordedAt, assignedByName: peer.name,
      structure: null, completedAt: null, completedByName: null };
    const others: SharedDuty[] = Array.from({ length: 5 }, (_, i) => ({ ...duty, id: uuid(i + 70),
      visibility: "team", assignmentRole: "viewer", coAssignees: [], title: "팀 공동 자료 " + i, dueOn: dutyDateAdd(today, i + 1) }));
    await page.route("**/rest/v1/rpc/portal_staff_duty_list_v1", route => route.fulfill({ json: {
      canManage: false, actorName: staffName, actorTeam: peer.team, assignees: [peer], tasks: [...others, duty],
    } }));
    await page.route("**/rest/v1/rpc/portal_staff_workflow_get_v1", route => {
      expect(route.request().postDataJSON().p_case_id).toBe(assigned.id);
      return route.fulfill({ json: { case: assigned, history: [], canManage: false, canEdit: false, workCompletedAt: null } });
    });
    const { commands } = await scenario(page, "staff", [assigned], { browserContext: page.context(), staffRole: "education-lead" });
    const card = page.locator(".calendar-shared-summary");
    await expect(card).toBeVisible();
    if (width < 720) await card.getByRole("button", { name: /^공유 업무/ }).click();
    await expect(card).not.toContainText(duty.title);
    const inbox = card.getByRole("button", { name: /받은 업무 6/ });
    await inbox.click();
    const search = card.getByRole("searchbox", { name: "받은 업무 검색" });
    await expect(card.getByRole("listitem").first()).toContainText(duty.title);
    await expect(card).toContainText("일정과 진행 상황을 함께 봅니다.");
    const role = card.getByRole("combobox", { name: "공유 유형" });
    await role.selectOption("team");
    await expect(card.getByRole("listitem")).toHaveCount(5);
    await expect(card).not.toContainText(duty.title);
    await role.selectOption("assigned");
    await expect(card.getByRole("listitem")).toHaveCount(1);
    await search.fill("미확인");
    await expect(card).toContainText("검색 결과가 없습니다.");
    await search.fill("ㄱㄷ ㄱㅌ");
    await expect(card.getByRole("listitem")).toHaveCount(1);
    const open = card.getByRole("button").filter({ hasText: duty.title });
    await expect(open).toContainText("공동 담당");
    await expect(open).toContainText("진행 단계");
    expect(await card.evaluate(el => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
    await open.press("Enter");
    const dialog = page.getByRole("dialog", { name: duty.title });
    const stage = dialog.locator('[data-workflow-step="verify"] .workflow-stage-toggle');
    await expect(stage).toBeFocused();
    await expect(stage).toHaveAttribute("aria-expanded", "true");
    await expect(stage).toBeInViewport();
    await expect(dialog.getByRole("button", { name: "업무 상태 · 진행 중" })).toHaveCount(0);
    await page.keyboard.press("Escape");
    await expect(open).toBeFocused();
    await expect(inbox).toHaveAttribute("aria-pressed", "true");
    await expect(search).toHaveValue("ㄱㄷ ㄱㅌ");
    await card.getByRole("button", { name: "단계 인계" }).click();
    const handoffs = page.locator(".workflow-flow-inbox-toggle");
    await expect(handoffs).toBeFocused();
    await expect(handoffs).toHaveAttribute("aria-expanded", "true");
    await card.getByRole("button", { name: "협조 요청" }).click();
    const cooperation = page.locator(".calendar-cooperation-inbox");
    await expect(cooperation).toContainText("요청에 답변하거나 자료를 제출합니다.");
    await expect(cooperation.locator("summary").first()).toBeFocused();
    await expect(cooperation.getByRole("button", { name: "받은 요청", exact: true })).toHaveAttribute("aria-pressed", "true");
    await expect(cooperation.getByRole("combobox")).toHaveValue("open");
    await expect(page.locator('[data-shared-calendar-date="' + today + '"]')).toHaveAttribute("aria-pressed", "true");
    expect(commands).toEqual([]);
  });
}

for (const [width, actor, lead] of [
  [320, "staff", false], [360, "staff", true], [390, "operator", false],
  [720, "staff", true], [1440, "staff", true], [1280, "operator", false],
] as const) {
  const phone = width < 500;
  test.describe("선택일 공유 업무 " + width, () => {
    test.use({ viewport: { width, height: phone ? 780 : width === 720 ? 450 : 900 }, isMobile: phone, hasTouch: phone });
    test("담당·공유·협조를 분리하고 열었던 날짜, 범위, 초점으로 돌아온다", async ({ page }) => {
      const manager = actor === "operator";
      const today = seoulToday();
      const next = dutyDateAdd(today, 1);
      const own = { ...seedCase(false), assigneeId: ids[actor], assigneeName: manager ? managerName : staffName,
        title: "자료 검수", dueOn: next, steps: [{ ...seedStep, title: "준비", status: "done" as const },
          { ...seedStep, title: "수량 검토", key: "check", status: "active" as const }] };
      const calendar = { startOn: today, color: null, recurring: false, importance: "normal" as const };
      const base: SharedDuty = { id: own.dutyId, title: own.title, assigneeId: own.assigneeId,
        assigneeName: own.assigneeName, assignedAt: recordedAt, assignedByName: managerName,
        dueOn: next, visibility: "private", calendar, completedAt: null, completedByName: null, structure: null };
      const shared: SharedDuty = { ...base, id: uuid(61), assigneeId: peer.id, assigneeName: peer.name,
        title: "공유 교구 점검", visibility: "team", dueOn: today };
      const tomorrow: SharedDuty = { ...shared, id: uuid(62), title: "내일 수량 확인", dueOn: next,
        calendar: { ...calendar, startOn: next } };
      const outside = { ...shared, id: uuid(63), assigneeId: external.id, assigneeName: external.name, title: "타팀 행사" };
      const tasks: SharedDuty[] = [base, shared, tomorrow,
        { ...shared, id: uuid(64), title: "완료된 업무", completedAt: recordedAt, completedByName: peer.name },
        { ...base, id: uuid(65), title: "담당자만 보는 업무", sharedByStageHelp: true },
        { ...shared, id: uuid(66), title: "달력에서 뺀 업무", datePresence: [{ date: today, visible: false, childIndex: null }] },
        ...(manager ? [outside, { ...outside, id: uuid(67), title: "타팀 개인", visibility: "private" as const }] : [])];
      const views: string[] = [];
      await page.route("**/rest/v1/rpc/portal_staff_duty_list_v1", route => {
        const args = route.request().postDataJSON();
        expect(args).toMatchObject({ p_expected_actor_id: ids[actor], p_project_id: ids.project, p_view: manager ? "institution" : "mine" });
        views.push(args.p_view);
        return route.fulfill({ json: { canManage: manager, actorName: own.assigneeName,
          actorTeam: manager ? null : "교육팀", assignees: [peer, ...(manager ? [external] : [])], tasks } });
      });
      const dot = { id: uuid(68), dutyId: own.dutyId, caseId: own.id, caseTitle: own.title,
        stepKey: "check", stepTitle: "수량 검토", dotKey: "photo", dotTitle: "사진 협조", occurrenceOn: null,
        startOn: null, dueOn: today, requesterId: peer.id, requesterName: peer.name,
        assigneeId: ids[actor], assigneeName: own.assigneeName, note: "", response: "", done: false, revision: 1,
        canManage: false, canWork: true, metadata: emptyDutyMetadata, files: [], sharedFiles: [] };
      const { commands } = await scenario(page, actor, [own], {
        browserContext: page.context(), staffRole: lead ? "education-lead" : "education",
        dotPlanRpc: route => route.fulfill({ json: { rows: [dot] } }),
      });
      const cal = page.getByRole("region", { name: "업무 캘린더", exact: true });
      const box = cal.getByRole("region", { name: "선택일 공유 업무", exact: true });
      const toggle = box.getByRole("button", { name: /^공유 업무/ });
      const press = (target: Locator) => phone ? target.tap() : target.press("Enter");
      const mine = cal.getByRole("button", { name: "내 업무", exact: true });
      const day = (date: string) => cal.locator('[data-shared-calendar-date="' + date + '"]');
      const show = (name: string) => page.getByRole("dialog", { name, exact: true });
      const tabs = page.getByRole("tablist", { name: "통합 업무분장 화면", exact: true });
      const calendarTab = tabs.getByRole("tab", { name: "내 캘린더" });
      const board = tabs.getByRole("tab", { name: "업무분장표" });
      await expect(calendarTab).toHaveAttribute("aria-selected", "true");
      expect((await board.boundingBox())!.x).toBeGreaterThan((await calendarTab.boundingBox())!.x);
      await expect(mine).toHaveAttribute("aria-pressed", "true");
      await expect(cal.locator(".calendar-cooperation-count")).toHaveText("처리 필요 1");
      await expect(box.locator(".calendar-shared-count")).toHaveText(manager ? "2건" : "1건");
      const enter = cal.getByRole("button", { name: "캘린더 전체보기", exact: true });
      if (phone) {
        // Tap the original viewport. Locator.tap() would scroll a covered button into view.
        await expect(enter).toBeEnabled();
        const toolbar = cal.locator(".shared-duty-calendar-toolbar");
        const exposed = (button: Locator) => button.evaluate(el => {
          const r = el.getBoundingClientRect();
          return [r.top + 2, r.top + r.height / 2, r.bottom - 2]
            .every(y => el.contains(document.elementFromPoint(r.left + r.width / 2, y)));
        });
        await page.evaluate(() => document.fonts.ready.then(() => undefined));
        const target = await enter.boundingBox();
        expect(target!.height).toBeGreaterThanOrEqual(44);
        expect(target!.width).toBeGreaterThanOrEqual(44);
        await expect.poll(() => exposed(enter)).toBe(true);
        expect(await page.evaluate(() => scrollY)).toBe(0);
        await page.touchscreen.tap(target!.x + target!.width / 2, target!.y + target!.height / 2);
        const leave = cal.getByRole("button", { name: "캘린더 전체보기 종료", exact: true });
        await expect(leave).toBeFocused();
        await page.keyboard.press("Escape");
        await expect(enter).toBeFocused();
        await expect.poll(() => page.evaluate(() => scrollY)).toBe(0);
        for (const name of ["이전 달", "다음 달", "오늘", "월간", "주간", "인쇄", "캘린더 새 창"]) {
          const next = toolbar.getByRole(name === "캘린더 새 창" ? "link" : "button", { name, exact: true });
          await page.keyboard.press("Tab");
          await expect(next).toBeFocused();
          await expect.poll(() => exposed(next)).toBe(true);
        }
      } else if (width >= 1280) {
        await cal.getByRole("button", { name: "주간", exact: true }).focus();
        await page.keyboard.press("Tab");
        await expect(enter).toBeFocused();
      }
      if (width <= 720) {
        await expect(toggle).toHaveAttribute("aria-expanded", "false");
        expect((await toggle.boundingBox())!.height).toBeGreaterThanOrEqual(44);
        if (phone) {
          const filter = (await cal.locator(".shared-calendar-signal-filters > summary").boundingBox())!;
          expect(Math.abs((await toggle.boundingBox())!.y - filter.y)).toBeLessThan(10);
        }
        expect((await box.boundingBox())!.y).toBeLessThan((await cal.locator(".shared-duty-calendar-board").boundingBox())!.y);
        await press(toggle);
        await expect(toggle).toHaveAttribute("aria-expanded", "true");
      } else {
        await expect(toggle).toHaveCount(0);
        const main = (await cal.locator(".shared-duty-calendar-board").boundingBox())!;
        expect((await box.boundingBox())!.x).toBeGreaterThanOrEqual(main.x + main.width);
      }
      await expect(box).not.toContainText(/사진 협조|담당자만 보는 업무|완료된 업무|달력에서 뺀 업무|내일 수량 확인|타팀 개인/);
      await expect(box.getByText(outside.title, { exact: true })).toHaveCount(Number(manager));
      if (!manager) await expect(page.getByText(outside.title, { exact: true })).toHaveCount(0);
      if (lead || manager) await expect(cal.locator(".shared-duty-calendar-agenda")).not.toContainText(shared.title);
      const row = box.getByRole("button").filter({ hasText: shared.title });
      await expect(row).toContainText("오늘 마감");
      await expect(row).toContainText(peer.name);
      await row.evaluate(el => el.scrollIntoView({ block: "center", behavior: "instant" }));
      await row.focus();
      const initial = await page.evaluate(() => scrollY);
      expect(initial).toBeGreaterThan(0);
      await press(row);
      const detail = show(shared.title);
      await expect(detail).toBeVisible();
      await expect(detail.getByRole("button", { name: "기본 정보 변경", exact: true })).toHaveCount(Number(manager));
      await expect(detail.getByRole("button", { name: "완료", exact: true })).toHaveCount(0);
      if (phone) await detail.getByRole("button", { name: "닫기", exact: true }).tap();
      else await page.keyboard.press("Escape");
      await expect(row).toBeFocused();
      await expect.poll(() => page.evaluate(() => scrollY)).toBe(initial);
      await expect(mine).toHaveAttribute("aria-pressed", "true");
      await day(today).press("ArrowRight");
      await expect(day(next)).toHaveAttribute("aria-pressed", "true");
      await expect(box.getByRole("listitem")).toHaveCount(1);
      const second = box.getByRole("button").filter({ hasText: tomorrow.title });
      await press(second);
      await expect(show(tomorrow.title)).toBeVisible();
      await page.keyboard.press("Escape");
      await expect(second).toBeFocused();
      await expect(day(next)).toHaveAttribute("aria-pressed", "true");
      if (width <= 720) {
        await press(toggle);
        await expect(second).toBeHidden();
      }
      const firstBand = cal.locator(".shared-duty-calendar-segment .shared-duty-calendar-preview").filter({ hasText: own.title }).first();
      await press(firstBand);
      const personal = show(own.title);
      const jump = personal.getByRole("button", { name: "수량 검토 단계로 이동", exact: true });
      await expect(jump).toBeEnabled();
      expect((await jump.boundingBox())!.height).toBeGreaterThanOrEqual(44);
      await press(jump);
      const stage = personal.locator('[data-workflow-step="check"]');
      await expect(stage.locator(".workflow-stage-toggle")).toBeFocused();
      await expect(stage).toBeInViewport();
      await expect(personal.getByRole("button", { name: "기본 정보 변경", exact: true })).toBeEnabled();
      expect(await personal.evaluate(el => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
      await page.keyboard.press("Escape");
      await expect(day(next)).toHaveAttribute("aria-pressed", "true");
      expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(1);
      expect(views).toEqual([manager ? "institution" : "mine"]);
      expect(commands).toEqual([]);
    });
  });
}
