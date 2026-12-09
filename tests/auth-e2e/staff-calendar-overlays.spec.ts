import { expect, test } from "@playwright/test";
import { seoulToday } from "../../src/directory-presentation";
import { accessFixtureIds as ids } from "../account-access-route-fixture";
import { scenario } from "./staff-workflow-fixture";

test("전체 업무에서만 학사·연차·출장을 표시하고 인사 원문은 숨긴다", async ({ page }) => {
  const date = seoulToday();
  const title = "합성 학사 참고 일정";
  const stamp = date + "T01:00:00Z";
  const leaveReason = "SYNTHETIC_LEAVE_PRIVATE_REASON";
  const applicant = "SYNTHETIC_PRIVATE_APPLICANT";
  const destination = "SYNTHETIC_PRIVATE_TRIP_DESTINATION";
  await page.addInitScript(({ date, title }) => {
    localStorage.setItem("hwasun-academic-schedule-v1", JSON.stringify({
      schema: 1, revision: 1, events: [{ id: "academic-overlay", start: date, end: date, text: title, color: "#213b36", category: "event", academic: true }],
      notes: {}, teachingDays: {},
    }));
  }, { date, title });
  await page.route("**/rest/v1/rpc/portal_leave_read_v4", route => {
    expect(route.request().postDataJSON()).toMatchObject({ p_project_id: ids.project, p_expected_actor_id: ids.operator });
    return route.fulfill({ json: {
      contractVersion: "leave-2", projectId: ids.project, actorId: ids.operator,
      initialized: true, canInitialize: false, canManage: false, canReview: false, approvers: [], managerIds: [], profiles: [], grants: [], events: [],
      requests: [{
        id: "82000000-0000-4000-8000-000000000001", userId: ids.operator,
        applicant: { displayName: applicant, affiliation: "합성 소속", jobTitle: "합성 직위", hiredOn: "2024-01-01" },
        form: { kind: "annual", reason: leaveReason, contact: "010-0000-0000", startTime: "", endTime: "", appliedOn: date, grantId: null },
        allocations: [{ date, units: 4 }], units: 4, status: "approved", cancellationFrom: null, revision: 1,
        submittedAt: stamp, decidedBy: ids.staff, decidedAt: stamp, decisionNote: "", createdAt: stamp, updatedAt: stamp,
        approval: { stage: "legacy", viceApproverId: null, directorApproverId: null, author: null, vice: null, director: null },
      }],
    } });
  });
  await page.route("**/rest/v1/rpc/portal_hr_read", route => {
    expect(route.request().postDataJSON()).toMatchObject({ p_project_id: ids.project, p_expected_actor_id: ids.operator });
    return route.fulfill({ json: {
      projectId: ids.project, actorId: ids.operator, hr: false, admin: true, coordinator: false,
      profiles: [], directory: [], grants: [], leaves: [], roles: [],
      trips: [{
        id: "83000000-0000-4000-8000-000000000001", userId: ids.operator, people: [], content: "합성 출장 원문",
        destination, start: date + "T09:00", end: date + "T16:00", notes: "합성 메모", createdDate: date, attachments: [],
      }],
    } });
  });

  await scenario(page, "operator", [], { browserContext: page.context() });
  const calendar = page.getByRole("region", { name: "업무 캘린더", exact: true });
  const scope = calendar.getByRole("group", { name: "보기 범위" });
  const overlays = calendar.getByRole("region", { name: "선택한 날짜의 참고 일정" });
  await expect(overlays).toHaveCount(0);
  await scope.getByRole("button", { name: "전체 업무", exact: true }).click();
  await expect(overlays.getByText(title, { exact: true })).toBeVisible();
  await expect(overlays.getByText("연차", { exact: true }).first()).toBeVisible();
  await expect(overlays.getByText("출장", { exact: true })).toBeVisible();
  const markup = await calendar.innerHTML();
  for (const privateText of [leaveReason, applicant, destination, "010-0000-0000", "합성 출장 원문", "합성 메모"]) {
    expect(markup).not.toContain(privateText);
  }
  await scope.getByRole("button", { name: "내 업무", exact: true }).click();
  await expect(overlays).toHaveCount(0);
  await expect(calendar.getByText(title, { exact: true })).toHaveCount(0);
});
