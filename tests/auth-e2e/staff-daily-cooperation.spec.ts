import { test, expect } from "@playwright/test";
import { emptyDutyMetadata } from "../../src/shared-duty-metadata";
import { accessFixtureIds as ids } from "../account-access-route-fixture";
import { activeId, managerName, scenario, seedStep, staffName } from "./staff-workflow-fixture";

for (const received of [true, false]) {
  test((received ? "수신자" : "요청자") + "가 매일 배정된 협조 한 날짜만 완료·취소한다", async ({ page }, info) => {
    await page.setViewportSize({ width: received ? 320 : 1149, height: 909 });
    await page.clock.setFixedTime(new Date("2026-12-23T03:00:00Z"));
    const plans = ["2026-12-22", "2026-12-23", "2026-12-24"].map((day, index) => ({
      id: "a1300000-0000-4000-8000-00000000000" + index, caseId: activeId, dutyId: activeId,
      caseTitle: "교육 운영", stepKey: seedStep.key, stepTitle: seedStep.title, dotKey: "inspect", dotTitle: "매일 점검",
      occurrenceOn: day, startOn: day, dueOn: day, daily: true,
      requesterId: received ? ids.operator : ids.staff, requesterName: received ? managerName : staffName,
      assigneeId: (received ? ids.staff : ids.operator) as string | null, assigneeName: received ? staffName : managerName,
      note: "확인해주세요.", response: "", revision: 1, done: index === 0,
      completedAt: index === 0 ? "2026-12-22T14:59:59Z" : null,
      canWork: true, canManage: !received, metadata: emptyDutyMetadata, files: [], sharedFiles: [],
    }));
    const writes: string[] = [];
    await scenario(page, "staff", [], {
      dotPlanRpc: async (route, rpc) => {
        const { p_plan_id, p_command } = route.request().postDataJSON();
        if (rpc.endsWith("command_v1")) {
          const today = plans[1];
          expect(p_command.id).toBe(today.id);
          expect(p_command.expectedRevision).toBe(today.revision);
          if (p_command.op === "setDone") today.done = p_command.done;
          else if (p_command.op === "cancel") today.assigneeId = null;
          else throw new Error("unexpected command");
          writes.push(p_command.op);
          today.revision++;
          return route.fulfill({ json: { id: today.id } });
        }
        return route.fulfill({ json: { rows: plans.filter(p => (!p_plan_id || p.id === p_plan_id) && (p.assigneeId || !received)) } });
      },
    });
    const box = page.getByRole("group", { name: "협조함", exact: true });
    const tab = (name: string) => box.getByRole("button", { name, exact: true });
    const filter = tab(received ? "받은 요청 필터" : "보낸 요청 필터");
    if (!received) await tab("보낸 요청").click();
    await expect(filter).toHaveAttribute("aria-expanded", "false");
    await filter.click();
    await expect(tab(received ? "처리할 1건" : "진행 중 1건")).toHaveAttribute("aria-pressed", "true");
    await expect(tab("전체 2건")).toBeVisible();
    await expect(tab("완료 1건")).toBeVisible();
    await tab("완료 1건").press("Escape");
    await expect(filter).toBeFocused();
    await tab("매일 점검 · 2026-12-23").press("Enter");
    await page.getByRole("region", {name: "협조 요청 상세"}).getByRole("button", {name: "요청 열기"}).click();
    const dialog = page.getByRole("dialog", { name: "점 업무 상세", exact: true });
    const action = (name: string) => dialog.getByRole("button", { name, exact: true });
    const cancel = action("협조 배정 취소");
    await expect(dialog).toContainText("2026-12-23 하루만 처리");
    await expect(action("일정 변경")).toHaveCount(0);
    if (received) {
      await dialog.getByLabel("수행 내용").fill("미제출");
      await expect(cancel).toHaveCount(0);
      await expect(action("일정 조정")).toHaveCount(0);
      await dialog.getByText("담당 조정",{exact:true}).click();
      await expect(action("담당자 변경")).toBeVisible();
      await expect(action("처리 어려움")).toHaveCount(0);
      await expect(action(received?"해당 업무 완료":"점 업무 완료")).toBeDisabled();
      await dialog.getByLabel("수행 내용").clear();
    }
    await action(received?"해당 업무 완료":"점 업무 완료").click();
    await expect(action(received?"완료 취소":"점 업무 완료 취소")).toBeEnabled();
    if (!received) await expect(cancel).toBeDisabled();
    await action(received?"완료 취소":"점 업무 완료 취소").click();
    await expect(dialog.getByText(/점 업무가 변경되었습니다/)).toHaveCount(0);
    if (received) {
      await expect(cancel).toHaveCount(0);
      await expect(dialog).toContainText("이 날짜에 대해서만 요청합니다.");
    } else {
      await cancel.click();
      await expect(dialog).toContainText("다른 날짜의 배정·완료 기록은 유지됩니다.");
    }
    expect(await dialog.evaluate(element => element.scrollWidth <= element.clientWidth + 1)).toBe(true);
    await dialog.screenshot({path: info.outputPath(received ? "daily-received.png" : "daily-sent.png")});
    if (!received) {
      await action("배정 취소 확인").click();
      await expect(action("배정 취소 확인")).toHaveCount(0);
      await expect(cancel).toHaveCount(0);
    }
    await action("닫기").click();
    await expect(dialog).toBeHidden();
    expect(writes).toEqual(received ? ["setDone", "setDone"] : ["setDone", "setDone", "cancel"]);
    await filter.click();
    await expect(tab(received ? "전체 2건" : "전체 1건")).toBeVisible();
    await page.reload();
    await expect(tab("받은 요청")).toHaveAttribute("aria-pressed", "true");
    if (!received) await tab("보낸 요청").click();
    await filter.click();
    await tab("완료 1건").click();
    await expect(tab("매일 점검 · 2026-12-22")).toContainText("2026.12.22");
    expect(plans[0].assigneeId).not.toBeNull();
    expect(plans[2].assigneeId).not.toBeNull();
  });
}
