import { expect, test } from "@playwright/test";
import type { HrSnapshot, Trip } from "../../src/hr-model";
import type { LeaveSnapshot } from "../../src/leave-types";
import { chooseProject, goTo, revealAccount } from "../ui-navigation";
import { mockDocuments } from "./document-fixture";
import { actors, educationOrigin, projects } from "./education-shared-fixture";

// Synthetic HTTP responses exercise the real main shell and both repositories.
// No real accounts, documents, or database requests are used.
for (const mobile of [false, true]) {
  test(`hourly leave and trip keep separate routes, protect drafts, and hide revoked trip data (${mobile ? "mobile" : "desktop"})`, async ({
    page,
  }) => {
    if (mobile) await page.setViewportSize({ width: 390, height: 844 });
    const docs = await mockDocuments(page, "developer");
    const profile = {
      userId: actors.a,
      name: "SYNTHETIC_TRIP_EMPLOYEE",
      department: "SYNTHETIC_TRIP_TEAM",
      position: "SYNTHETIC_STAFF",
      hireDate: "2024-01-01",
      phone: "010-0000-0000",
      revision: 1,
    };
    const hr: HrSnapshot = {
      projectId: projects.first,
      actorId: actors.a,
      hr: true,
      admin: true,
      coordinator: false,
      profiles: [profile],
      directory: [
        {
          userId: profile.userId,
          name: profile.name,
          department: profile.department,
          position: profile.position,
        },
      ],
      grants: [],
      leaves: [],
      trips: [],
      roles: [],
    };
    const leave: LeaveSnapshot = {
      contractVersion: "leave-2",
      projectId: projects.first,
      actorId: actors.a,
      initialized: true,
      canInitialize: false,
      canManage: false,
      canReview: false,
      approvers: [],
      managerIds: [],
      profiles: [
        {
          userId: actors.a,
          displayName: "SYNTHETIC_LEAVE_EMPLOYEE",
          affiliation: "SYNTHETIC_LEAVE_TEAM",
          jobTitle: "SYNTHETIC_STAFF",
          hiredOn: profile.hireDate,
          defaultContact: "",
          verified: true,
          revision: 1,
        },
      ],
      grants: [],
      requests: [],
      events: [],
    };
    const hrReads: unknown[] = [],
      leaveReads: unknown[] = [],
      commands: Record<string, any>[] = [],
      errors: string[] = [];
    let holdRead = false,
      denyRead = false,
      releaseRead: (() => void) | undefined;
    page.on("pageerror", (error) => errors.push(error.message));
    await page.route(
      `${educationOrigin}/rest/v1/rpc/portal_account_entry`,
      (route) =>
        route.fulfill({
          contentType: "application/json",
          body: JSON.stringify({
            contractVersion: "account-access-1",
            actorId: actors.a,
            institutions: [],
            projects: [],
            requests: [],
          }),
        }),
    );
    await page.route(`${educationOrigin}/rest/v1/rpc/portal_staff_directory_read`, route => {
      expect(route.request().postDataJSON()).toMatchObject({ p_project_id: projects.first, p_expected_actor_id: actors.a });
      const staff = [actors.a, actors.b].map((userId, i) => ({
        id: i === 0 ? "b3000000-0000-4000-8000-000000000001" : "b3000000-0000-4000-8000-000000000002",
        accountUserId: userId, revision: 1, source: null, archivedAt: null, updatedAt: "2026-11-12T00:00:00Z", updatedBy: actors.a,
        data: { employeeNumber: `SYNTHETIC-${i}`, name: `ROSTER_ONLY_NAME_${i}`, department: "ROSTER_TEAM", position: "ROSTER_POSITION", status: "active",
          email: "", phone: "", notes: "", hireDate: null },
      }));
      return route.fulfill({ json: { contractVersion: "staff-directory-1", projectId: projects.first, actorId: actors.a, staff } });
    });
    await page.route(
      `${educationOrigin}/rest/v1/rpc/portal_leave_*`,
      async (route) => {
        expect(route.request().url()).toMatch(/portal_leave_read_v[34]/);
        const body = route.request().postDataJSON();
        expect(body.p_project_id).toBe(projects.first);
        expect(body.p_expected_actor_id).toBe(actors.a);
        leaveReads.push(body);
        return route.fulfill({
          contentType: "application/json",
          body: JSON.stringify(leave),
        });
      },
    );
    await page.route(
      `${educationOrigin}/rest/v1/rpc/portal_hr_*`,
      async (route) => {
        const body = route.request().postDataJSON();
        expect(body.p_project_id).toBe(projects.first);
        expect(body.p_expected_actor_id).toBe(actors.a);
        if (route.request().url().endsWith("portal_hr_read")) {
          hrReads.push(body);
          if (holdRead) {
            holdRead = false;
            await new Promise<void>((resolve) => {
              releaseRead = resolve;
            });
          }
          return route.fulfill({
            status: denyRead ? 403 : 200,
            contentType: "application/json",
            body: JSON.stringify(
              denyRead
                ? { code: "42501", message: "synthetic revoked HR permission" }
                : structuredClone(hr),
            ),
          });
        }
        expect(route.request().url()).toContain("portal_hr_command");
        const command = structuredClone(body.p_command);
        commands.push({ requestId: body.p_request_id, ...command });
        expect(command.type).toBe("trip");
        hr.trips.push({
          ...command.data,
          id: body.p_request_id,
          userId: actors.a,
          createdDate: "2026-11-12",
          attachments: [],
        } as Trip);
        return route.fulfill({
          contentType: "application/json",
          body: JSON.stringify({ saved: true }),
        });
      },
    );

    await page.goto("/?view=education-journal");
    await revealAccount(page);
    await page.getByLabel("이메일", { exact: true }).fill("a@example.invalid");
    await page
      .getByLabel("비밀번호", { exact: true })
      .fill("synthetic-document-fixture-password");
    await page.getByRole("button", { name: "로그인", exact: true }).click();
    await chooseProject(page, projects.first);
    await goTo(page, "연차·복무");
    const hourly = page.locator("#leave-workspace"),
      trip = page.locator("#hr-workspace");
    await expect(hourly).toContainText("SYNTHETIC_LEAVE_EMPLOYEE");
    await expect(hourly.locator("#leave-template")).toHaveValue("pdf");
    await expect(trip).toHaveCount(0);
    expect(leaveReads.length).toBeGreaterThan(0);
    expect(hrReads).toEqual([]);

    await goTo(page, "출장·복무");
    await expect(
      trip.getByRole("heading", { name: "출장 신청서", exact: true }),
    ).toBeVisible();
    await expect(trip.locator('[name="person"]')).toContainText(profile.name);
    await expect(trip.locator('[name="person"] option')).toHaveCount(2);
    await expect(trip.locator('[name="person"]')).not.toContainText("ROSTER_ONLY_NAME");
    await expect(trip).toContainText("직원 명부에만 등록된 직원");
    await trip.getByRole("button", { name: "출장 인사정보 관리" }).click();
    await expect(trip.getByRole("heading", { name: "계정별 인사정보" })).toBeVisible();
    await trip.getByRole("tab", { name: "신청서", exact: true }).click();
    await expect(
      trip.getByRole("tab", { name: "인사 설정", exact: true }),
    ).toHaveCount(0);
    await expect(trip.getByRole("tab")).toHaveText(["신청서", "결재요청", "출장 관리대장", "여비 신청"]);
    await expect(hourly).toHaveCount(0);
    hr.profiles = [];
    await trip.getByRole("button", { name: "새로고침", exact: true }).click();
    await expect(trip).toContainText("본인 계정의 출장 인사정보를 등록해야");
    await expect(trip.getByRole("button", { name: "결재 올리기" })).toBeDisabled();
    hr.profiles = [profile];
    await trip.getByRole("button", { name: "새로고침", exact: true }).click();
    await expect(trip.getByRole("button", { name: "결재 올리기" })).toBeEnabled();
    await trip
      .getByLabel("출장지", { exact: true })
      .fill("SYNTHETIC_DESTINATION");
    page.once("dialog", (dialog) => dialog.dismiss());
    await goTo(page, "연차·복무");
    await expect(trip).toBeVisible();
    await expect(trip.getByLabel("출장지", { exact: true })).toHaveValue(
      "SYNTHETIC_DESTINATION",
    );
    await expect(hourly).toHaveCount(0);
    expect(commands).toEqual([]);

    await trip
      .getByRole("combobox", { name: "성명", exact: true })
      .selectOption(actors.a);
    const editor = trip.getByRole("region", { name: "출장 신청서 입력 표" });
    const employeeRow = editor.locator("tbody tr").first();
    await expect(employeeRow.locator("td").nth(0)).toHaveText(profile.department);
    await expect(employeeRow.locator("td").nth(1)).toHaveText(profile.position);
    await employeeRow.getByLabel(/여비 지급 대상 여부/).selectOption("false");
    await trip
      .getByLabel("출장내용", { exact: true })
      .fill("SYNTHETIC_TRIP_CONTENT");
    await trip
      .getByLabel("출장 시작 일시", { exact: true })
      .fill("2026-11-12T09:00");
    await trip
      .getByLabel("출장 종료 일시", { exact: true })
      .fill("2026-11-12T17:00");
    await trip
      .getByRole("button", { name: "결재 올리기", exact: true })
      .click();
    await expect(trip.getByRole("tab", { name: "결재요청", exact: true })).toHaveAttribute("aria-selected", "true");
    await expect(trip.locator(".hr-request-list")).toContainText(
      "SYNTHETIC_TRIP_CONTENT",
    );
    expect(commands).toHaveLength(1);
    expect(commands[0].data.people).toEqual([
      {
        userId: profile.userId,
        name: profile.name,
        department: profile.department,
        position: profile.position,
        eligible: false,
      },
    ]);
    expect(commands[0].data.destination).toBe("SYNTHETIC_DESTINATION");
    expect(hr.leaves).toEqual([]);

    holdRead = true;
    const beforeRefresh = hrReads.length;
    await trip.getByRole("button", { name: "새로고침", exact: true }).click();
    await expect.poll(() => hrReads.length).toBeGreaterThan(beforeRefresh);
    await expect(trip).not.toContainText("SYNTHETIC_TRIP_CONTENT");
    await expect(trip).not.toContainText(profile.name);
    denyRead = true;
    releaseRead!();
    await expect(trip).toContainText(
      "인사·행정 권한 또는 프로젝트 참여를 확인하세요.",
    );
    await expect(trip).not.toContainText("SYNTHETIC_TRIP_CONTENT");
    await expect(trip).not.toContainText(profile.name);
    expect(commands).toHaveLength(1);
    expect(docs.portal.unexpected).toEqual([]);
    expect(docs.unexpected).toEqual([]);
    expect(errors).toEqual([]);
  });
}
