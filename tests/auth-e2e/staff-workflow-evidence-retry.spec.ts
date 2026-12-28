import { expect, test } from "@playwright/test";
import { seoulToday } from "../../src/directory-presentation";
import { activeId, activeTitle, openCalendarRecord, openCalendarTools, scenario, seedCase, seedStep } from "./staff-workflow-fixture";

for (const failed of ["files", "links"] as const) {
  test(`evidence recovers a failed ${failed} read without leaving the toolbox or repeating successful reads`, async ({ page }) => {
    await page.setViewportSize({ width: failed === "files" ? 320 : 1200, height: 810 });
    const work = seedCase(false);
    work.dueOn = seoulToday();
    const dot = { key: "proof", title: "수령 기록", evidenceHint: "수령 확인서", important: false, done: false };
    work.steps = [{ ...seedStep, subtasks: [dot] }];
    const { commands } = await scenario(page, "staff", [work]);
    const reads = { files: 0, links: 0 };
    let recovered = false;
    for (const key of ["files", "links"] as const) {
      const rpc = key === "files" ? "file_list" : "flow";
      await page.route(`**/rest/v1/rpc/portal_staff_workflow_${rpc}_v1`, route => {
        if (route.request().postDataJSON().p_case_id !== activeId) return route.fallback();
        reads[key]++;
        if (key === failed && !recovered)
          return route.fulfill({ status: 503, json: { code: "PGRST202", message: "synthetic read failure" } });
        return route.fallback();
      });
    }
    const drawer = await openCalendarRecord(page, activeTitle);
    const tools = await openCalendarTools(drawer);
    await drawer.locator('[data-duty-tool="evidence"]').click();
    const ledger = drawer.locator(".workflow-final-evidence");
    await expect(ledger.getByRole("alert")).toContainText(failed === "files" ? "증빙 파일 조회 실패" : "단계 연결 조회 실패");
    await expect(ledger.getByText(/캘린더 업무 연결/)).toHaveCount(0);
    await expect(ledger.getByRole("button", { name: dot.title + " 자료 요청" })).toHaveCount(0);
    await expect(ledger.locator("summary")).not.toContainText("원본 0건");
    const other = failed === "files" ? "links" : "files";
    await expect.poll(() => reads[other]).toBeGreaterThan(0);
    const before = { ...reads };
    recovered = true;
    await ledger.getByRole("button", { name: "증빙 다시 조회" }).press("Enter");
    await expect(ledger.locator("summary")).toContainText("원본 0건 · DOT 미첨부 1건");
    await expect(ledger).toContainText("캘린더 업무 연결 0건 · 열람 가능한 증빙 원본 0건");
    await expect(ledger.locator("summary")).toBeFocused();
    await expect(ledger.getByRole("alert")).toHaveCount(0);
    await expect(ledger.getByRole("button", { name: dot.title + " 자료 요청" })).toBeEnabled();
    await expect(tools).toHaveAttribute("aria-expanded", "true");
    expect(reads[failed]).toBe(before[failed] + 1);
    expect(reads[other]).toBe(before[other]);
    expect(commands).toEqual([]);
  });
}
