import { expect, test } from "@playwright/test";
import { seoulToday } from "../../src/directory-presentation";
import type { SharedDuty } from "../../src/shared-staff-duty-api";
import { accessFixtureIds as ids } from "../account-access-route-fixture";
import { scenario, seedCase } from "./staff-workflow-fixture";

test("shared calendar includes only the already-visible parents of the account's stage requests", async ({ page }) => {
  const base = seedCase(false);
  const day = seoulToday();
  const linked = { ...base, dueOn: day, title: "자료 요청과 연결된 공동 업무" };
  const otherId = "98000000-0000-4000-8000-000000000097";
  const other = { ...base, id: otherId, dutyId: otherId, dueOn: day, title: "요청과 관계없는 개인 업무" };
  const overrides = new Map<string, Partial<SharedDuty>>([
    [linked.dutyId, { assigneeId: ids.operator, coAssignees: [{ id: ids.staff, name: "교육 담당" }],
      assignmentRole: "coassignee", visibility: "private", sharedByStageHelp: true }],
    [other.dutyId, { assigneeId: ids.staff, visibility: "private", sharedByStageHelp: false }],
  ]);
  await scenario(page, "staff", [linked, other], {
    calendarOverrides: overrides,
    helpRpc: async (route, rpc) => {
      if (rpc === "portal_staff_workflow_help_count_v1") {
        await route.fulfill({ json: 0 });
        return;
      }
      expect(rpc).toBe("portal_staff_workflow_help_v1");
      expect(route.request().postDataJSON()).toEqual({
        p_project_id: ids.project, p_expected_actor_id: ids.staff, p_case_id: null, p_help_id: null,
      });
      await route.fulfill({ json: [] });
    },
  });
  const calendar = page.getByRole("region", { name: "업무 캘린더", exact: true });
  const scope = calendar.getByRole("group", { name: "업무 범위", exact: true });
  const agenda = calendar.locator(".shared-duty-calendar-agenda");
  await expect(agenda.getByText(linked.title, { exact: true })).toBeVisible();
  await expect(agenda.getByText(other.title, { exact: true })).toBeVisible();
  await scope.getByRole("button", { name: "공유 업무", exact: true }).click();
  await expect(agenda.getByText(linked.title, { exact: true })).toBeVisible();
  await expect(agenda.getByText(other.title, { exact: true })).toHaveCount(0);
});
